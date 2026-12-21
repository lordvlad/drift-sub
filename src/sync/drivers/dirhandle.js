/**
 * Drivers over a FileSystemDirectoryHandle (interface and error codes: src/sync/driver.js):
 *   DirHandleDriver  the shared implementation, works on any directory handle (a fake one in the unit script)
 *   FsaDriver        a folder the player picked with showDirectoryPicker (Chrome / Edge), the handle is remembered in IndexedDB
 *   OpfsDriver       the origin private file system (no picker, no permission), for browsers without showDirectoryPicker
 *
 * Nothing is ever rewritten in place: `create` writes a new file once, `append` reopens with keepExistingData and seeks to the end. Chrome writes
 * through a swap file that is committed on close(), so a cut-off write leaves the earlier bytes alone. No browser call happens at import time.
 */
import { fsError, codeOf, checkPath, splitPath } from '../driver.js';

const STEP = 4 * 1024 * 1024; // one write() call per 4 MiB slice: big images never go through the message channel in one piece

export class DirHandleDriver {
  constructor(handle, kind = 'fsa', name) {
    this.kind = kind; this.name = name || handle.name || 'folder'; this.handle = handle;
    this._chains = new Map(); // path -> promise: writes to one file run one after the other (two open writables would lose bytes)
  }

  /** run fn after every earlier write to the same path */
  _serial(path, fn) {
    const prev = this._chains.get(path) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => {});
    this._chains.set(path, tail);
    tail.then(() => { if (this._chains.get(path) === tail) this._chains.delete(path); });
    return next;
  }

  /** a missing entry is ENOENT, but a root that is gone itself (folder deleted / unplugged) is EUNAVAIL */
  async _missing(e, path) {
    try { await this.handle.values().next(); } catch (r) { return fsError(codeOf(r) === 'ENOENT' ? 'EUNAVAIL' : codeOf(r), 'folder unavailable', r); }
    return fsError('ENOENT', 'not found: ' + path, e);
  }
  /** NotFoundError -> null (absent), unless the root itself is gone */
  async _absent(e, what) { const x = await this._missing(e, what); if (x.code !== 'ENOENT') throw x; return null; }
  async _fail(e, path) {
    if (e && typeof e.code === 'string' && /^E[A-Z]+$/.test(e.code)) return e;
    if (e && e.name === 'NotFoundError') return this._missing(e, path);
    return fsError(codeOf(e), (e && e.message) || String(e), e);
  }

  /** the directory handle of '' or 'chunks'; null when it does not exist and `create` is false */
  async _dir(dir, create) {
    if (!dir) return this.handle;
    try { return await this.handle.getDirectoryHandle(dir, { create }); } catch (e) {
      if (!create && e && e.name === 'NotFoundError') return this._absent(e, dir);
      throw e;
    }
  }
  async _file(path, create) {
    const [d, n] = splitPath(path);
    const dir = await this._dir(d, create);
    if (!dir) return null;
    try { return await dir.getFileHandle(n, { create }); } catch (e) {
      if (!create && e && e.name === 'NotFoundError') return this._absent(e, path);
      throw e;
    }
  }

  async list(dir = '') {
    try {
      const d = await this._dir(dir, false);
      if (!d) return [];
      const files = [];
      for await (const h of d.values()) if (h.kind === 'file') files.push(h);
      const out = [];
      for (let i = 0; i < files.length; i += 8) {
        const got = await Promise.all(files.slice(i, i + 8).map((h) => h.getFile().then((f) => ({ name: h.name, size: f.size, mtime: f.lastModified }), (e) => {
          if (e && e.name === 'NotFoundError') return null; // deleted while listing
          throw e;
        })));
        for (const g of got) if (g) out.push(g);
      }
      return out;
    } catch (e) { throw await this._fail(e, dir); }
  }

  async read(path) {
    checkPath(path);
    try {
      const h = await this._file(path, false);
      if (!h) throw fsError('ENOENT', 'not found: ' + path);
      return new Uint8Array(await (await h.getFile()).arrayBuffer());
    } catch (e) { throw await this._fail(e, path); }
  }
  async readRange(path, a, b) {
    checkPath(path);
    try {
      const h = await this._file(path, false);
      if (!h) throw fsError('ENOENT', 'not found: ' + path);
      return new Uint8Array(await (await h.getFile()).slice(a, b).arrayBuffer());
    } catch (e) { throw await this._fail(e, path); }
  }

  async _write(w, bytes) {
    for (let i = 0; i < bytes.length || i === 0; i += STEP) await w.write(bytes.length <= STEP ? bytes : bytes.subarray(i, i + STEP));
  }

  async create(path, bytes) {
    checkPath(path);
    return this._serial(path, async () => {
      let made = false;
      try {
        if (await this._file(path, false)) throw fsError('EEXIST', 'exists: ' + path);
        const h = await this._file(path, true); made = true;
        const w = await h.createWritable();
        try { await this._write(w, bytes); await w.close(); } catch (e) { try { await w.abort(); } catch { /* already closed */ } throw e; }
      } catch (e) {
        // do not leave the empty placeholder behind: it would make the next create() report EEXIST for a file that has no content
        if (made) { const [d, n] = splitPath(path); try { await (await this._dir(d, false)).removeEntry(n); } catch { /* ignore */ } }
        throw await this._fail(e, path);
      }
    });
  }

  async append(path, bytes) {
    checkPath(path);
    return this._serial(path, async () => {
      try {
        const h = await this._file(path, true);
        const size = (await h.getFile()).size;
        const w = await h.createWritable({ keepExistingData: true });
        try { await w.seek(size); await this._write(w, bytes); await w.close(); } catch (e) { try { await w.abort(); } catch { /* already closed */ } throw e; }
      } catch (e) { throw await this._fail(e, path); }
    });
  }

  async exists(path) {
    checkPath(path);
    try { return !!(await this._file(path, false)); } catch (e) { throw await this._fail(e, path); }
  }

  async delete(path) {
    checkPath(path);
    return this._serial(path, async () => {
      try {
        const [d, n] = splitPath(path);
        const dir = await this._dir(d, false);
        if (!dir) return;
        try { await dir.removeEntry(n); } catch (e) { if (!e || e.name !== 'NotFoundError') throw e; await this._absent(e, path); }
      } catch (e) { throw await this._fail(e, path); }
    });
  }

  async persisted() {
    try { return !!this.handle.queryPermission && (await this.handle.queryPermission({ mode: 'readwrite' })) === 'granted'; } catch { return false; }
  }
}

const DB = 'drift-sync-handles', STORE = 'h', KEY = 'folder';
const idb = (mode, fn) => new Promise((resolve, reject) => {
  const open = indexedDB.open(DB, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE);
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result, tx = db.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); resolve(req && req.result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  };
});

/** a folder chosen with showDirectoryPicker, remembered across sessions */
export class FsaDriver extends DirHandleDriver {
  constructor(handle) { super(handle, 'fsa'); }
  static supported() { return typeof showDirectoryPicker === 'function'; }
  /** needs a user gesture; null when the player cancels */
  static async pick() {
    let handle;
    try { handle = await showDirectoryPicker({ mode: 'readwrite', id: 'drift-sync' }); } catch (e) {
      if (e && e.name === 'AbortError') return null;
      throw fsError(codeOf(e), (e && e.message) || String(e), e);
    }
    try { await idb('readwrite', (s) => s.put(handle, KEY)); } catch { /* works for this session; restore() will just find nothing */ }
    return new FsaDriver(handle);
  }
  /** the remembered folder, without any permission prompt (call reconnect() from a click when persisted() is false) */
  static async restore() {
    try {
      const handle = await idb('readonly', (s) => s.get(KEY));
      return handle && handle.kind === 'directory' ? new FsaDriver(handle) : null;
    } catch { return null; }
  }
  /** re-ask for the permission of the remembered folder: needs a user gesture */
  async reconnect() {
    try { return (await this.handle.requestPermission({ mode: 'readwrite' })) === 'granted'; } catch { return false; }
  }
  /** drop the remembered folder */
  async forget() { try { await idb('readwrite', (s) => s.delete(KEY)); } catch { /* nothing stored */ } }
}

/** origin private file system: DriftSync/ below the OPFS root, never prompts */
export class OpfsDriver extends DirHandleDriver {
  constructor(handle) { super(handle, 'opfs', 'DriftSync'); }
  static supported() { return typeof navigator !== 'undefined' && !!(navigator.storage && navigator.storage.getDirectory); }
  static async pick() {
    const root = await navigator.storage.getDirectory();
    return new OpfsDriver(await root.getDirectoryHandle('DriftSync', { create: true }));
  }
  /** the folder of an earlier session (null while nothing was ever stored there) */
  static async restore() {
    try {
      const root = await navigator.storage.getDirectory();
      return new OpfsDriver(await root.getDirectoryHandle('DriftSync'));
    } catch { return null; }
  }
  async persisted() { return true; }
}
