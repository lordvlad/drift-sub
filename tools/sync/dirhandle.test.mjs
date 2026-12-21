import { describe, test, expect } from 'bun:test';
import { MemoryDriver } from '../../src/sync/driver.js';
import { DirHandleDriver, FsaDriver, OpfsDriver } from '../../src/sync/drivers/dirhandle.js';

// ---- a fake FileSystemDirectoryHandle that behaves like Chrome's: writes go to a swap buffer that close() commits ----
const dom = (name, msg) => { const e = new Error(msg || name); e.name = name; return e; };
class FakeWritable {
  constructor(file, keep, root) { this.file = file; this.root = root; this.buf = keep ? file.data.slice() : new Uint8Array(0); this.pos = 0; this.closed = false; }
  _open() { if (this.closed) throw new TypeError('writable is closed'); this.root.guard(); if (this.root.failWrites) throw dom(this.root.failWrites); }
  async write(d) {
    this._open();
    if (d && d.type === 'write') { if (d.position != null) this.pos = d.position; d = d.data; }
    if (d instanceof Blob) d = new Uint8Array(await d.arrayBuffer());
    if (!(d instanceof Uint8Array)) throw new TypeError('bad data');
    const need = this.pos + d.length;
    if (need > this.buf.length) { const n = new Uint8Array(need); n.set(this.buf); this.buf = n; }
    this.buf.set(d, this.pos); this.pos += d.length;
  }
  async seek(n) { this._open(); if (n > this.buf.length) { const b = new Uint8Array(n); b.set(this.buf); this.buf = b; } this.pos = n; }
  async close() { this._open(); this.file.data = this.buf; this.file.mtime = ++this.root.clock; this.closed = true; this.root.commits++; }
  async abort() { this.closed = true; }
}
class FakeFileHandle {
  constructor(name, root) { this.kind = 'file'; this.name = name; this.root = root; this.data = new Uint8Array(0); this.mtime = ++root.clock; }
  async getFile() { this.root.guard(); return new File([this.data.slice()], this.name, { lastModified: this.mtime }); }
  async createWritable(o = {}) { this.root.guard(); this.root.writables++; return new FakeWritable(this, !!o.keepExistingData, this.root); }
}
class FakeDirHandle {
  constructor(name, root) { this.kind = 'directory'; this.name = name; this.entries = new Map(); this.root = root || this; if (!root) { this.clock = 0; this.perm = 'granted'; this.gone = false; this.failWrites = null; this.commits = 0; this.writables = 0; } }
  guard() { const r = this.root; if (r.gone) throw dom('NotFoundError', 'A requested file or directory could not be found'); if (r.perm !== 'granted') throw dom('NotAllowedError', 'permission denied'); }
  async getFileHandle(name, { create = false } = {}) {
    this.guard();
    const e = this.entries.get(name);
    if (e) { if (e.kind !== 'file') throw dom('TypeMismatchError'); return e; }
    if (!create) throw dom('NotFoundError', 'not found');
    const f = new FakeFileHandle(name, this.root); this.entries.set(name, f); return f;
  }
  async getDirectoryHandle(name, { create = false } = {}) {
    this.guard();
    const e = this.entries.get(name);
    if (e) { if (e.kind !== 'directory') throw dom('TypeMismatchError'); return e; }
    if (!create) throw dom('NotFoundError', 'not found');
    const d = new FakeDirHandle(name, this.root); this.entries.set(name, d); return d;
  }
  async removeEntry(name) { this.guard(); if (!this.entries.delete(name)) throw dom('NotFoundError', 'not found'); }
  async *values() { this.guard(); for (const e of [...this.entries.values()]) yield e; }
  async queryPermission() { return this.root.perm; }
  async requestPermission() { this.root.perm = 'granted'; return 'granted'; }
}
const bytes = (s) => new TextEncoder().encode(s);
const text = (b) => new TextDecoder().decode(b);
const code = async (p) => { try { await p; } catch (e) { return e.code; } return 'none'; };

// ---- the same behavioural checks for the reference driver and the handle driver ----
function behaviour(label, make) {
  describe(label, () => {
    test('create once, then EEXIST; read back', async () => {
      const d = make();
      await d.create('a.json', bytes('hello'));
      expect(text(await d.read('a.json'))).toBe('hello');
      expect(await code(d.create('a.json', bytes('again')))).toBe('EEXIST');
      expect(text(await d.read('a.json'))).toBe('hello');
    });
    test('empty file', async () => {
      const d = make();
      await d.create('e.bin', new Uint8Array(0));
      expect((await d.read('e.bin')).length).toBe(0);
      expect(await d.exists('e.bin')).toBe(true);
    });
    test('append keeps earlier bytes, creates a missing file', async () => {
      const d = make();
      await d.append('log-a-1.jsonl', bytes('one\n'));
      await d.append('log-a-1.jsonl', bytes('two\n'));
      await d.append('log-a-1.jsonl', bytes('three\n'));
      expect(text(await d.read('log-a-1.jsonl'))).toBe('one\ntwo\nthree\n');
    });
    test('append after create', async () => {
      const d = make();
      await d.create('x.json', bytes('abc'));
      await d.append('x.json', bytes('def'));
      expect(text(await d.read('x.json'))).toBe('abcdef');
    });
    test('read / readRange of a missing file is ENOENT', async () => {
      const d = make();
      expect(await code(d.read('nope.json'))).toBe('ENOENT');
      expect(await code(d.read('chunks/nope.bin'))).toBe('ENOENT');
      expect(await d.exists('nope.json')).toBe(false);
      expect(await d.exists('chunks/nope.bin')).toBe(false);
    });
    test('list root vs chunks, missing dir is empty', async () => {
      const d = make();
      expect(await d.list('')).toEqual([]);
      expect(await d.list('chunks')).toEqual([]);
      await d.create('a.json', bytes('12345'));
      await d.create('chunks/h1.bin', bytes('xyz'));
      await d.append('chunks/h2.bin', bytes('q'));
      const root = await d.list(), chunks = await d.list('chunks');
      expect(root.map((f) => f.name)).toEqual(['a.json']);
      expect(root[0].size).toBe(5);
      expect(typeof root[0].mtime).toBe('number');
      expect(chunks.map((f) => f.name).sort()).toEqual(['h1.bin', 'h2.bin']);
      expect(chunks.find((f) => f.name === 'h1.bin').size).toBe(3);
    });
    test('readRange', async () => {
      const d = make();
      await d.create('r.bin', Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7]));
      expect([...(await d.readRange('r.bin', 2, 5))]).toEqual([2, 3, 4]);
      expect([...(await d.readRange('r.bin', 6, 100))]).toEqual([6, 7]);
      expect(await code(d.readRange('missing.bin', 0, 1))).toBe('ENOENT');
    });
    test('delete, also a missing file and a missing chunks dir', async () => {
      const d = make();
      await d.create('d.json', bytes('1'));
      await d.delete('d.json');
      expect(await d.exists('d.json')).toBe(false);
      await d.delete('d.json');
      await d.delete('chunks/none.bin');
      await d.create('d.json', bytes('2')); // free again
      expect(text(await d.read('d.json'))).toBe('2');
    });
    test('bad paths are rejected', async () => {
      const d = make();
      for (const p of ['../x', 'a/b.json', 'chunks/a/b', 'with space.json', '']) expect(await code(d.read(p))).toBe('EIO');
    });
    test('concurrent appends to one file all land, in order', async () => {
      const d = make();
      await Promise.all(Array.from({ length: 25 }, (_, i) => d.append('c.jsonl', bytes(i + ',\n'))));
      expect(text(await d.read('c.jsonl')).split('\n').filter(Boolean).map((s) => parseInt(s, 10))).toEqual(Array.from({ length: 25 }, (_, i) => i));
    });
    test('large blob (9 MB) create and append', async () => {
      const d = make();
      const big = new Uint8Array(9 * 1024 * 1024); for (let i = 0; i < big.length; i += 997) big[i] = i % 251;
      await d.create('chunks/big.bin', big);
      await d.append('chunks/big.bin', Uint8Array.from([9, 9]));
      const r = await d.read('chunks/big.bin');
      expect(r.length).toBe(big.length + 2);
      expect(r[997]).toBe(big[997]); expect(r[r.length - 1]).toBe(9); expect(r[big.length - 1]).toBe(big[big.length - 1]);
    });
  });
}
behaviour('MemoryDriver (reference)', () => new MemoryDriver());
behaviour('DirHandleDriver over a fake handle', () => new DirHandleDriver(new FakeDirHandle('DriftSync'), 'fsa'));

describe('DirHandleDriver specifics', () => {
  test('chunks dir is created lazily, only by a write', async () => {
    const h = new FakeDirHandle('r'), d = new DirHandleDriver(h);
    await d.list('chunks'); await d.exists('chunks/a.bin'); await d.read('a.json').catch(() => {}); await d.delete('chunks/a.bin');
    expect(h.entries.has('chunks')).toBe(false);
    await d.create('chunks/a.bin', bytes('1'));
    expect(h.entries.has('chunks')).toBe(true);
  });
  test('never rewrites in place: create writes via a fresh writable, append keeps data', async () => {
    const h = new FakeDirHandle('r'), d = new DirHandleDriver(h);
    await d.create('a.json', bytes('abcdef'));
    expect(await code(d.create('a.json', bytes('X')))).toBe('EEXIST');
    expect(h.writables).toBe(1); // the failed create did not even open a writable
    expect(text(await d.read('a.json'))).toBe('abcdef');
  });
  test('a failed create leaves no empty placeholder and can be retried', async () => {
    const h = new FakeDirHandle('r'), d = new DirHandleDriver(h);
    h.failWrites = 'QuotaExceededError';
    expect(await code(d.create('a.json', bytes('abc')))).toBe('ENOSPC');
    expect(h.entries.has('a.json')).toBe(false);
    h.failWrites = null;
    await d.create('a.json', bytes('abc'));
    expect(text(await d.read('a.json'))).toBe('abc');
  });
  test('a failed append keeps the earlier bytes', async () => {
    const h = new FakeDirHandle('r'), d = new DirHandleDriver(h);
    await d.append('l.jsonl', bytes('keep\n'));
    h.failWrites = 'NoModificationAllowedError';
    expect(await code(d.append('l.jsonl', bytes('lost\n')))).toBe('EUNAVAIL');
    h.failWrites = null;
    expect(text(await d.read('l.jsonl'))).toBe('keep\n');
    await d.append('l.jsonl', bytes('more\n'));
    expect(text(await d.read('l.jsonl'))).toBe('keep\nmore\n');
  });
  test('stale / removed root is EUNAVAIL, not ENOENT', async () => {
    const h = new FakeDirHandle('r'), d = new DirHandleDriver(h);
    await d.create('a.json', bytes('1'));
    h.gone = true;
    for (const f of [() => d.read('a.json'), () => d.list(), () => d.exists('a.json'), () => d.create('b.json', bytes('1')), () => d.append('a.json', bytes('1')), () => d.delete('a.json'), () => d.list('chunks')]) {
      expect(await code(f())).toBe('EUNAVAIL');
    }
  });
  test('permission lost is EACCES and persisted() follows queryPermission', async () => {
    const h = new FakeDirHandle('r'), d = new DirHandleDriver(h);
    await d.create('a.json', bytes('1'));
    expect(await d.persisted()).toBe(true);
    h.perm = 'prompt';
    expect(await d.persisted()).toBe(false);
    for (const f of [() => d.read('a.json'), () => d.list(), () => d.exists('a.json'), () => d.create('b.json', bytes('1')), () => d.append('a.json', bytes('1'))]) {
      expect(await code(f())).toBe('EACCES');
    }
  });
  test('a directory in the way of a file is EIO', async () => {
    const h = new FakeDirHandle('r'), d = new DirHandleDriver(h);
    await h.getDirectoryHandle('weird.json', { create: true });
    expect(await code(d.read('weird.json'))).toBe('EIO');
  });
  test('list skips sub directories of the root', async () => {
    const h = new FakeDirHandle('r'), d = new DirHandleDriver(h);
    await d.create('a.json', bytes('1')); await d.create('chunks/x.bin', bytes('1'));
    expect((await d.list()).map((f) => f.name)).toEqual(['a.json']);
  });
});

describe('FsaDriver / OpfsDriver', () => {
  const g = globalThis;
  test('importable and unsupported without a DOM', async () => {
    expect(FsaDriver.supported()).toBe(false);
    expect(OpfsDriver.supported()).toBe(false);
    expect(await FsaDriver.restore()).toBe(null); // no indexedDB: no remembered folder, no throw
    expect(await OpfsDriver.restore()).toBe(null);
  });
  test('FsaDriver: pick stores the handle, restore finds it, cancel is null, reconnect, forget', async () => {
    const store = new Map();
    const req = (r) => ({ result: r });
    g.indexedDB = { open() {
      const r = {}; setTimeout(() => {
        const db = {
          createObjectStore() {},
          close() {},
          transaction() {
            const tx = {}; setTimeout(() => tx.oncomplete && tx.oncomplete(), 0);
            tx.objectStore = () => ({ put: (v, k) => (store.set(k, v), req()), get: (k) => req(store.get(k)), delete: (k) => (store.delete(k), req()) });
            return tx;
          },
        };
        r.result = db; if (!store.has('__db')) { store.set('__db', 1); r.onupgradeneeded && r.onupgradeneeded(); } r.onsuccess && r.onsuccess();
      }, 0); return r;
    } };
    const h = new FakeDirHandle('Syncthing');
    let opts;
    g.showDirectoryPicker = async (o) => { opts = o; return h; };
    try {
      expect(FsaDriver.supported()).toBe(true);
      expect(await FsaDriver.restore()).toBe(null);
      const d = await FsaDriver.pick();
      expect(opts).toEqual({ mode: 'readwrite', id: 'drift-sync' });
      expect(d.kind).toBe('fsa'); expect(d.name).toBe('Syncthing');
      await d.create('a.json', bytes('1'));
      const r = await FsaDriver.restore();
      expect(r.handle).toBe(h);
      h.perm = 'prompt';
      expect(await r.persisted()).toBe(false);
      expect(await r.reconnect()).toBe(true);
      expect(await r.persisted()).toBe(true);
      await r.forget();
      expect(await FsaDriver.restore()).toBe(null);
      g.showDirectoryPicker = async () => { throw dom('AbortError'); };
      expect(await FsaDriver.pick()).toBe(null);
      g.showDirectoryPicker = async () => { throw dom('SecurityError'); };
      expect(await code(FsaDriver.pick())).toBe('EACCES');
    } finally { delete g.indexedDB; delete g.showDirectoryPicker; }
  });
  test('OpfsDriver: root/DriftSync, pick returns it, restore finds it afterwards', async () => {
    const root = new FakeDirHandle('');
    const saved = Object.getOwnPropertyDescriptor(g, 'navigator');
    Object.defineProperty(g, 'navigator', { value: { storage: { getDirectory: async () => root } }, configurable: true });
    try {
      expect(OpfsDriver.supported()).toBe(true);
      expect(await OpfsDriver.restore()).toBe(null);
      const d = await OpfsDriver.pick();
      expect(d.kind).toBe('opfs'); expect(d.name).toBe('DriftSync');
      await d.create('a.json', bytes('1'));
      expect(root.entries.get('DriftSync').entries.has('a.json')).toBe(true);
      expect(await d.persisted()).toBe(true);
      expect(await OpfsDriver.restore()).not.toBe(null);
    } finally { if (saved) Object.defineProperty(g, 'navigator', saved); else delete g.navigator; }
  });
});
