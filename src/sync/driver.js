/**
 * Storage drivers of the device sync (docs/sync-design.md). The sync engine (engine.js) only talks to this interface; a driver is one folder the player
 * picked (File System Access, the Android Storage Access Framework bridge) or an in-memory / OPFS folder (tests, zip import and export).
 *
 * Paths are flat names inside the folder, or `chunks/<name>` (exactly one level). All bytes are Uint8Array. Every method is async.
 *
 *   kind                      'memory' | 'fsa' | 'opfs' | 'android'
 *   name                      the folder's display name (shown in the sync dialog)
 *   list(dir = '')            [{ name, size, mtime }] of the FILES in the folder (dir '' or 'chunks'; names without the dir prefix); [] for a missing dir
 *   read(path)                the whole file; rejects with code ENOENT when it does not exist
 *   readRange(path, a, b)     optional: bytes [a, b) of the file (the engine falls back to read() + slice when a driver has none)
 *   create(path, bytes)       write a NEW file once; rejects with code EEXIST when it exists (never an in-place rewrite: nothing is ever truncated)
 *   append(path, bytes)       append to a file, creating it when it does not exist; earlier bytes are never touched ("wa" / keepExistingData + seek)
 *   exists(path)              boolean
 *   delete(path)              remove a file (no error when it is already gone)
 *   persisted()               true while the access survives a restart (a stored handle / persisted URI that is still granted)
 *   appendSync?(path, bytes)  optional, Android only: hands the bytes to native code in ONE synchronous call and returns true when they were queued
 *                             (used on pagehide, where an async write would be cut off)
 *   close?()                  release resources (optional)
 *
 * Errors carry `err.code`: ENOENT (missing file), EEXIST (create on an existing file), EACCES (permission revoked / folder not granted),
 * ENOSPC (quota or no space), EUNAVAIL (the folder is gone or unreachable: provider offline, SD card out, handle stale), EIO (anything else).
 * The engine maps them to calm messages and never retries in a tight loop.
 *
 * A driver module also exports the pick / restore entry points (not part of the instance interface):
 *   Driver.supported()        can this driver be used here
 *   Driver.pick()             ask the player for a folder (needs a user gesture) -> driver | null when cancelled
 *   Driver.restore()          the folder remembered from an earlier session -> driver | null (no permission prompt)
 *   driver.reconnect?()       re-ask for the permission of a remembered folder (needs a user gesture) -> boolean
 */

/** an Error with a driver error code */
export function fsError(code, message, cause) {
  const e = new Error(message || code); e.code = code; if (cause) e.cause = cause; return e;
}
/** map any thrown value (DOMException, native error text ...) to one of the driver codes */
export function codeOf(e) {
  if (e && typeof e.code === 'string' && /^E[A-Z]+$/.test(e.code)) return e.code;
  const n = e && (e.name || ''), m = String((e && e.message) || e || '');
  if (n === 'NotFoundError' || /not ?found|ENOENT|no such file/i.test(m)) return 'ENOENT';
  if (n === 'QuotaExceededError' || /quota|ENOSPC|no space|disk full/i.test(m)) return 'ENOSPC';
  if (n === 'NotAllowedError' || n === 'SecurityError' || /permission|EACCES|denied|not allowed/i.test(m)) return 'EACCES';
  if (n === 'NoModificationAllowedError' || n === 'InvalidStateError' || /unavailable|disconnected|stale|EUNAVAIL|not reachable/i.test(m)) return 'EUNAVAIL';
  return 'EIO';
}

/** allowed paths: `name` or `chunks/name`, name made of letters, digits, `.`, `_`, `-` */
export const PATH_RE = /^(?:chunks\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const checkPath = (p) => { if (!PATH_RE.test(p)) throw fsError('EIO', 'bad path: ' + p); return p; };
export const splitPath = (p) => { const i = p.indexOf('/'); return i < 0 ? ['', p] : [p.slice(0, i), p.slice(i + 1)]; };

/**
 * In-memory folder: the driver of the unit scripts and of the zip import / export, and the model every other driver is tested against.
 * `inject` simulates misbehaving providers: { gone: true } every call rejects EUNAVAIL, { denied: true } EACCES, { full: true } writes reject ENOSPC,
 * { ignoreAppend: true } an append silently does nothing, { truncateAppend: true } an append replaces the file ("w" instead of "wa"),
 * { failNext: n, code } the next n calls reject with `code`, { latency: ms } every call waits.
 */
export class MemoryDriver {
  constructor(name = 'memory', files) {
    this.kind = 'memory'; this.name = name; this.files = files || new Map(); this.inject = {}; this.stats = { reads: 0, writes: 0, appends: 0, bytesWritten: 0 }; this.clock = 1;
  }
  async _gate(write) {
    const i = this.inject;
    if (i.latency) await new Promise((r) => setTimeout(r, i.latency));
    if (i.gone) throw fsError('EUNAVAIL', 'folder unavailable');
    if (i.denied) throw fsError('EACCES', 'permission denied');
    if (i.failNext > 0) { i.failNext--; throw fsError(i.code || 'EIO', 'injected failure'); }
    if (write && i.full) throw fsError('ENOSPC', 'no space left');
  }
  async list(dir = '') {
    await this._gate(false);
    const out = [];
    for (const [p, f] of this.files) { const [d, n] = splitPath(p); if (d === dir) out.push({ name: n, size: f.bytes.length, mtime: f.mtime }); }
    return out;
  }
  async read(path) {
    await this._gate(false); checkPath(path); this.stats.reads++;
    const f = this.files.get(path); if (!f) throw fsError('ENOENT', 'not found: ' + path);
    return f.bytes.slice();
  }
  async readRange(path, a, b) { const x = await this.read(path); return x.slice(a, b); }
  async create(path, bytes) {
    await this._gate(true); checkPath(path);
    if (this.files.has(path)) throw fsError('EEXIST', 'exists: ' + path);
    this.files.set(path, { bytes: new Uint8Array(bytes), mtime: this.clock++ }); this.stats.writes++; this.stats.bytesWritten += bytes.length;
  }
  async append(path, bytes) {
    await this._gate(true); checkPath(path);
    this.stats.appends++; this.stats.bytesWritten += bytes.length;
    if (this.inject.ignoreAppend) return;
    const f = this.files.get(path);
    if (!f || this.inject.truncateAppend) { this.files.set(path, { bytes: new Uint8Array(bytes), mtime: this.clock++ }); return; }
    const n = new Uint8Array(f.bytes.length + bytes.length); n.set(f.bytes); n.set(bytes, f.bytes.length); f.bytes = n; f.mtime = this.clock++;
  }
  async exists(path) { await this._gate(false); return this.files.has(checkPath(path)); }
  async delete(path) { await this._gate(true); this.files.delete(checkPath(path)); }
  async persisted() { return !this.inject.gone && !this.inject.denied; }
  /** total bytes of every file (for the dialog's size line and the unit scripts) */
  get bytes() { let n = 0; for (const f of this.files.values()) n += f.bytes.length; return n; }
}
