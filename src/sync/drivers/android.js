/**
 * Driver over the Android Storage Access Framework (interface and error codes: src/sync/driver.js). The folder is picked and held by the native
 * shell: android/src/com/github/lordvlad/drift/SyncBridge.java, exposed to the page as window.AndroidSync.
 *
 * Protocol: an async call takes a request id first and is answered through window.__driftSync.done(id, code, payload) (code '' = ok, else one of
 * the driver codes). Bytes move as base64 slices of at most 256 KiB raw through the synchronous readChunk / writePush calls, and the page yields to
 * the event loop between slices, so a 3 MB image never freezes the UI. A write is collected in a native session and committed by createFile /
 * appendFile: nothing is ever rewritten in place. appendSync is the one synchronous call (pagehide), for a small payload only.
 *
 * No window access at import time (the unit script imports this under bun with a fake bridge).
 */
import { fsError, codeOf, checkPath } from '../driver.js';

const SLICE = 256 * 1024;          // raw bytes per base64 slice, both directions (the bridge refuses more per call)
const SYNC_MAX = 64 * 1024;        // appendSync takes at most this many raw bytes
const MAX_WRITE = 48 * 1024 * 1024; // the bridge's session limit
const CODES = /^(ENOENT|EEXIST|EACCES|ENOSPC|EUNAVAIL|EIO)$/;

const bridge = () => (typeof window !== 'undefined' && window.AndroidSync) || null;
const need = () => { const b = bridge(); if (!b) throw fsError('EUNAVAIL', 'the Android bridge is missing'); return b; };
const fail = (e) => (e && typeof e.code === 'string' && CODES.test(e.code) ? e : fsError(codeOf(e), (e && e.message) || String(e), e));
const tick = () => new Promise((r) => setTimeout(r, 0)); // a macrotask: input and rendering run between two slices

// ---- request table: the native side answers through window.__driftSync.done ----
const pending = new Map();
let nextId = 1;
function done(id, code, payload) {
  const p = pending.get(id); if (!p) return;
  pending.delete(id);
  if (code) p.reject(fsError(CODES.test(code) ? code : 'EIO', String(payload || code)));
  else p.resolve(payload == null ? '' : String(payload));
}
/** window.__driftSync is (re)installed on every call: cheap, and a fresh window object (tests) never misses it */
function install() {
  const w = window;
  if (!w.__driftSync || w.__driftSync.done !== done) w.__driftSync = { done };
}
/** call bridge[method](id, ...args); resolves with the payload string */
function call(method, ...args) {
  return new Promise((resolve, reject) => {
    let id = 0;
    try {
      const b = need();
      if (typeof b[method] !== 'function') throw fsError('EUNAVAIL', 'the Android bridge has no ' + method);
      install();
      id = nextId++;
      pending.set(id, { resolve, reject });
      b[method](id, ...args);
    } catch (e) { pending.delete(id); reject(fail(e)); }
  });
}

// ---- base64 <-> bytes (8 KiB pieces: String.fromCharCode.apply has an argument limit) ----
function toB64(bytes, off, end) {
  let s = '';
  for (let i = off; i < end; i += 0x2000) s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 0x2000, end)));
  return btoa(s);
}
function fromB64(b64, out, off, want) {
  if (typeof b64 !== 'string') throw fsError('EIO', 'the read session is gone');
  const s = atob(b64);
  if (s.length !== want) throw fsError('EIO', 'short read slice');
  for (let i = 0; i < want; i++) out[off + i] = s.charCodeAt(i);
}

// ---- write staging: collect the bytes in a native session ----
function push(b, s, bytes, off, end) {
  if (!b.writePush(s, toB64(bytes, off, end))) throw fsError(bytes.length > MAX_WRITE ? 'ENOSPC' : 'EIO', bytes.length > MAX_WRITE ? 'too big for one write' : 'the native write session failed');
}
/** one slice: runs synchronously */
function stageSmall(b, bytes) {
  const s = b.writeBegin();
  try { if (bytes.length) push(b, s, bytes, 0, bytes.length); } catch (e) { b.writeAbort(s); throw e; }
  return s;
}
async function stageBig(b, bytes) {
  const s = b.writeBegin();
  try {
    for (let off = 0; off < bytes.length; off += SLICE) {
      if (off) await tick();
      push(b, s, bytes, off, Math.min(off + SLICE, bytes.length));
    }
  } catch (e) { b.writeAbort(s); throw e; }
  return s;
}

export class AndroidDriver {
  constructor(name) {
    this.kind = 'android'; this.name = name || 'folder';
    this._staging = null; // promise while a write is still being sliced into the bridge: later writes queue behind it (same order as the calls)
  }

  static supported() {
    try { const b = bridge(); return !!b && typeof b.version === 'function' && b.version() >= 1; } catch { return false; }
  }
  /** needs a user gesture; null when the player cancels the system picker */
  static async pick() {
    const p = await call('pickFolder', false);
    return p ? new AndroidDriver(JSON.parse(p).name) : null;
  }
  /** the remembered folder, without any prompt; null when there is none (or its grant is gone) */
  static async restore() {
    try {
      const p = await call('restoreFolder');
      return p ? new AndroidDriver(JSON.parse(p).name) : null;
    } catch { return null; }
  }
  /** grant the remembered folder again: needs a user gesture */
  async reconnect() {
    try { return !!(await call('pickFolder', true)); } catch { return false; }
  }
  /** drop the remembered folder and its grant */
  async forget() { try { await call('forgetFolder'); } catch { /* nothing remembered */ } }

  async list(dir = '') {
    if (dir && dir !== 'chunks') throw fsError('EIO', 'bad dir: ' + dir);
    return JSON.parse((await call('list', dir)) || '[]').map(([name, size, mtime]) => ({ name, size, mtime }));
  }

  /** pull a read session (payload {"s","n"}) in slices and release it */
  async _pull(payload) {
    const { s, n } = JSON.parse(payload), b = need();
    try {
      const out = new Uint8Array(n);
      for (let off = 0; off < n; off += SLICE) {
        if (off) await tick();
        const len = Math.min(SLICE, n - off);
        fromB64(b.readChunk(s, off, len), out, off, len);
      }
      return out;
    } catch (e) { throw fail(e); } finally { try { b.readDone(s); } catch { /* the session expires natively */ } }
  }
  async read(path) { checkPath(path); return this._pull(await call('readFile', path)); }
  async readRange(path, a, b) {
    checkPath(path);
    return this._pull(await call('readRange', path, Math.max(0, Math.floor(a)), Math.min(Number.MAX_SAFE_INTEGER, Math.floor(b))));
  }

  /**
   * Hand the bytes to the bridge and commit. A payload of one slice with nothing being staged goes to the bridge synchronously (before the returned
   * promise is even awaited): appendSync() called right after lands behind it. Bigger payloads are sliced with event-loop yields in between and queue
   * behind each other; the replies of the committed writes are NOT awaited by the next write (the native worker keeps them in order).
   */
  _write(method, path, bytes) {
    let b;
    try { checkPath(path); b = need(); } catch (e) { return Promise.reject(e); }
    if (!this._staging && bytes.length <= SLICE) {
      let s;
      try { s = stageSmall(b, bytes); } catch (e) { return Promise.reject(fail(e)); }
      return call(method, path, s);
    }
    let sent;
    const step = (this._staging || Promise.resolve()).then(async () => {
      const s = bytes.length <= SLICE ? stageSmall(b, bytes) : await stageBig(b, bytes);
      sent = call(method, path, s);
    });
    const mark = step.then(() => {}, () => {});
    this._staging = mark;
    mark.then(() => { if (this._staging === mark) this._staging = null; });
    return step.then(() => sent, (e) => { throw fail(e); });
  }
  async create(path, bytes) { await this._write('createFile', path, bytes); }
  async append(path, bytes) { await this._write('appendFile', path, bytes); }

  async exists(path) { checkPath(path); return (await call('exists', path)) === '1'; }
  async delete(path) { checkPath(path); await call('deleteFile', path); }

  async persisted() {
    try { const b = bridge(); return !!b && typeof b.folderGranted === 'function' && b.folderGranted() === true; } catch { return false; }
  }

  /**
   * pagehide: ONE synchronous call, queued natively behind every write already handed to the bridge. false = not queued (too big, bridge without
   * the method, refused); the caller keeps the bytes for the next session.
   */
  appendSync(path, bytes) {
    try {
      checkPath(path);
      const b = bridge();
      if (!b || typeof b.appendSync !== 'function' || bytes.length > SYNC_MAX) return false;
      return b.appendSync(path, toB64(bytes, 0, bytes.length)) === true;
    } catch { return false; }
  }

  /** resolves when the native write queue is empty (or after `ms`): the engine checks a pagehide write only after this */
  async settled(ms = 4000) {
    const end = Date.now() + ms;
    for (;;) {
      let p = 0;
      try { const b = bridge(); p = b && typeof b.queueState === 'function' ? (JSON.parse(b.queueState()).pending | 0) : 0; } catch { p = 0; }
      if (p <= 0 || Date.now() >= end) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  close() { /* nothing held in the page: the native worker finishes what it was given */ }
}
