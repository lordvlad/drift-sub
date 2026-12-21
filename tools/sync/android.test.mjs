import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { AndroidDriver } from '../../src/sync/drivers/android.js';

// ---- a fake window.AndroidSync that follows the contract of SyncBridge.java on an in-memory folder ----
// async calls run on ONE worker in call order and answer through window.__driftSync.done on a later tick; readChunk / writePush are synchronous.
const SLICE = 256 * 1024;
const b64 = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.length).toString('base64');
const later = () => new Promise((r) => setTimeout(r, 0));
const PATH_RE = /^(?:chunks\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/;

function makeBridge() {
  const f = {
    files: new Map(),           // 'a.bin' | 'chunks/x' -> { bytes, mtime }
    folder: null,               // { name } the remembered folder
    pick: { name: 'Sync' },     // what the next picker returns: { name } | null (cancelled) | { error: code }
    grantedNow: true,
    reads: new Map(), writes: new Map(), nextSession: 1, clock: 1,
    inject: null,               // { code, n }: the next n worker jobs fail with this code
    calls: [], aborted: 0, maxSlice: 0, pushes: 0, chunksPulled: 0,
    pushFails: false, chunkFails: false, noAppendSync: false, appendSyncResult: undefined, version: 1,
    tail: Promise.resolve(), idle: () => f.tail,
  };
  const reply = (req, code, payload = '') => setTimeout(() => window.__driftSync.done(req, code, payload), 0);
  const job = (req, fn) => {
    f.tail = f.tail.then(later).then(() => {
      try {
        if (f.inject && f.inject.n > 0) { f.inject.n--; const e = f.inject; throw Object.assign(new Error('injected ' + e.code), { code: e.code }); }
        reply(req, '', fn());
      } catch (e) { reply(req, e.code || 'EIO', e.message); }
    });
  };
  const err = (code, m) => Object.assign(new Error(m || code), { code });
  const check = (p) => { if (!PATH_RE.test(p)) throw err('EIO', 'bad path: ' + p); };
  const put = (p, bytes, mode) => {
    const old = f.files.get(p);
    if (mode === 'a' && old) { const n = new Uint8Array(old.bytes.length + bytes.length); n.set(old.bytes); n.set(bytes, old.bytes.length); f.files.set(p, { bytes: n, mtime: f.clock++ }); }
    else f.files.set(p, { bytes, mtime: f.clock++ });
  };
  const session = (u8) => { const id = f.nextSession++; f.reads.set(id, u8); return id; };
  const api = {
    version: () => f.version,
    pickFolder(req, reconnect) {
      f.calls.push(['pickFolder', reconnect]);
      setTimeout(() => {
        const p = f.pick;
        if (!p) return window.__driftSync.done(req, '', '');
        if (p.error) return window.__driftSync.done(req, p.error, 'picker failed');
        if (reconnect && f.folder && f.folder.name !== p.name) return window.__driftSync.done(req, '', '');
        f.folder = { name: p.name }; f.grantedNow = true;
        window.__driftSync.done(req, '', JSON.stringify({ name: p.name }));
      }, 0);
    },
    restoreFolder(req) { job(req, () => (f.folder && f.grantedNow ? JSON.stringify({ name: f.folder.name }) : '')); },
    folderGranted: () => !!f.folder && f.grantedNow,
    forgetFolder(req) { job(req, () => { f.folder = null; return ''; }); },
    list(req, dir) {
      job(req, () => {
        if (dir !== '' && dir !== 'chunks') throw err('EIO', 'bad dir');
        const out = [];
        for (const [p, v] of f.files) { const i = p.indexOf('/'); if ((i < 0 ? '' : p.slice(0, i)) === dir) out.push([p.slice(i + 1), v.bytes.length, v.mtime]); }
        return JSON.stringify(out);
      });
    },
    readFile(req, path) { job(req, () => { check(path); const v = f.files.get(path); if (!v) throw err('ENOENT', 'not found: ' + path); return JSON.stringify({ s: session(v.bytes.slice()), n: v.bytes.length }); }); },
    readRange(req, path, a, b) {
      job(req, () => { check(path); const v = f.files.get(path); if (!v) throw err('ENOENT'); const s = v.bytes.slice(a, b); return JSON.stringify({ s: session(s), n: s.length }); });
    },
    readChunk(s, off, len) {
      f.chunksPulled++;
      const u = f.reads.get(s);
      if (!u || f.chunkFails) return null;
      return b64(u.subarray(off, off + Math.min(len, SLICE, u.length - off)));
    },
    readDone(s) { f.reads.delete(s); },
    writeBegin() { const id = f.nextSession++; f.writes.set(id, []); return id; },
    writePush(s, data) {
      f.pushes++;
      const w = f.writes.get(s);
      if (!w || f.pushFails) return false;
      const u = new Uint8Array(Buffer.from(data, 'base64'));
      f.maxSlice = Math.max(f.maxSlice, u.length);
      w.push(u); return true;
    },
    writeAbort(s) { f.aborted++; f.writes.delete(s); },
    createFile(req, path, s) {
      f.calls.push(['createFile', path]);
      const w = f.writes.get(s); f.writes.delete(s);
      if (!w) return reply(req, 'EIO', 'unknown write session');
      const bytes = concat(w);
      job(req, () => { check(path); if (f.files.has(path)) throw err('EEXIST', 'exists: ' + path); put(path, bytes, 'w'); return ''; });
    },
    appendFile(req, path, s) {
      f.calls.push(['appendFile', path]);
      const w = f.writes.get(s); f.writes.delete(s);
      if (!w) return reply(req, 'EIO', 'unknown write session');
      const bytes = concat(w);
      job(req, () => { check(path); put(path, bytes, 'a'); return ''; });
    },
    exists(req, path) { job(req, () => { check(path); return f.files.has(path) ? '1' : '0'; }); },
    deleteFile(req, path) { job(req, () => { check(path); f.files.delete(path); return ''; }); },
    appendSync(path, data) {
      f.calls.push(['appendSync', path]);
      if (f.appendSyncResult !== undefined) return f.appendSyncResult;
      if (!PATH_RE.test(path) || data.length > 90000 || !f.folder) return false;
      const bytes = new Uint8Array(Buffer.from(data, 'base64'));
      f.tail = f.tail.then(later).then(() => put(path, bytes, 'a'));
      return true;
    },
  };
  const concat = (parts) => { const n = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { n.set(p, o); o += p.length; } return n; };
  f.api = api;
  return f;
}

const enc = (s) => new TextEncoder().encode(s);
const dec = (u) => new TextDecoder().decode(u);
const text = (f, p) => dec(f.files.get(p).bytes);

let fake;
beforeEach(() => { fake = makeBridge(); globalThis.window = { AndroidSync: fake.api }; });
afterEach(() => { delete globalThis.window; });

const open = async () => { const d = await AndroidDriver.pick(); expect(d).not.toBeNull(); return d; };
const codeOfReject = async (p) => { try { await p; } catch (e) { return e.code; } return 'resolved'; };

describe('android driver: setup', () => {
  test('import is safe without a window, supported() needs the bridge', async () => {
    delete globalThis.window;
    expect(AndroidDriver.supported()).toBe(false);
    expect(await AndroidDriver.restore()).toBeNull();
    globalThis.window = { AndroidSync: { ...fake.api, version: () => 0 } };
    expect(AndroidDriver.supported()).toBe(false);
    globalThis.window = { AndroidSync: {} };
    expect(AndroidDriver.supported()).toBe(false);
    globalThis.window = { AndroidSync: fake.api };
    expect(AndroidDriver.supported()).toBe(true);
  });

  test('window.__driftSync is installed lazily on first use', async () => {
    expect(window.__driftSync).toBeUndefined();
    await AndroidDriver.pick();
    expect(typeof window.__driftSync.done).toBe('function');
  });

  test('pick returns a driver named after the folder, null when cancelled, rejects on a failure', async () => {
    const d = await AndroidDriver.pick();
    expect(d.kind).toBe('android'); expect(d.name).toBe('Sync');
    fake.pick = null;
    expect(await AndroidDriver.pick()).toBeNull();
    fake.pick = { error: 'EIO' };
    expect(await codeOfReject(AndroidDriver.pick())).toBe('EIO');
  });

  test('restore finds the remembered folder without a prompt, null when none or the grant is gone', async () => {
    expect(await AndroidDriver.restore()).toBeNull();
    await open();
    fake.calls.length = 0;
    const d = await AndroidDriver.restore();
    expect(d.name).toBe('Sync'); expect(fake.calls.filter((c) => c[0] === 'pickFolder')).toHaveLength(0);
    expect(await d.persisted()).toBe(true);
    fake.grantedNow = false;
    expect(await AndroidDriver.restore()).toBeNull();
    expect(await d.persisted()).toBe(false);
  });

  test('reconnect grants the remembered folder again; false when cancelled or another folder was picked', async () => {
    const d = await open();
    fake.grantedNow = false;
    expect(await d.reconnect()).toBe(true);
    expect(fake.calls.at(-1)).toEqual(['pickFolder', true]);
    expect(await d.persisted()).toBe(true);
    fake.pick = null; expect(await d.reconnect()).toBe(false);
    fake.pick = { name: 'Other' }; expect(await d.reconnect()).toBe(false);
    fake.pick = { error: 'EIO' }; expect(await d.reconnect()).toBe(false);
  });

  test('forget drops the folder', async () => {
    const d = await open();
    await d.forget();
    expect(await AndroidDriver.restore()).toBeNull();
    await d.forget(); // nothing remembered: still no error
  });
});

describe('android driver: files', () => {
  test('list: root files, chunks files, [] for an empty dir; names carry size and mtime', async () => {
    const d = await open();
    expect(await d.list()).toEqual([]);
    expect(await d.list('chunks')).toEqual([]);
    await d.create('a.bin', enc('hello'));
    await d.create('chunks/c1', enc('xyz'));
    await d.append('head.jsonl', enc('{}\n'));
    const root = (await d.list('')).sort((x, y) => x.name.localeCompare(y.name));
    expect(root.map((e) => [e.name, e.size])).toEqual([['a.bin', 5], ['head.jsonl', 3]]);
    expect(typeof root[0].mtime).toBe('number');
    expect((await d.list('chunks')).map((e) => [e.name, e.size])).toEqual([['c1', 3]]);
    expect(await codeOfReject(d.list('nope'))).toBe('EIO');
  });

  test('create writes once, EEXIST on a second create, content untouched', async () => {
    const d = await open();
    await d.create('a.bin', enc('one'));
    expect(await codeOfReject(d.create('a.bin', enc('two')))).toBe('EEXIST');
    expect(dec(await d.read('a.bin'))).toBe('one');
    await d.create('empty', new Uint8Array(0));
    expect((await d.read('empty')).length).toBe(0);
  });

  test('append creates a missing file and never touches earlier bytes', async () => {
    const d = await open();
    await d.append('j.jsonl', enc('a\n'));
    await d.append('j.jsonl', enc('b\n'));
    await d.append('chunks/x', enc('c'));
    expect(dec(await d.read('j.jsonl'))).toBe('a\nb\n');
    expect(dec(await d.read('chunks/x'))).toBe('c');
  });

  test('concurrent appends keep the call order, also with a big one in between', async () => {
    const d = await open();
    const big = new Uint8Array(700 * 1024).fill(66);
    await Promise.all([d.append('j', enc('1')), d.append('j', big), d.append('j', enc('3')), d.append('j', enc('4'))]);
    const got = await d.read('j');
    expect(got.length).toBe(1 + big.length + 2);
    expect(got[0]).toBe(49); expect(got[1]).toBe(66); expect(got[big.length]).toBe(66);
    expect(dec(got.subarray(big.length + 1))).toBe('34');
  });

  test('3 MB round trip in slices of at most 256 KiB, yielding to the event loop', async () => {
    const d = await open();
    const data = new Uint8Array(3 * 1024 * 1024);
    for (let i = 0; i < data.length; i++) data[i] = (i * 31 + (i >> 8)) & 255;
    let ticks = 0; const iv = setInterval(() => ticks++, 0);
    try {
      await d.create('chunks/big', data);
      expect(fake.pushes).toBe(12); expect(fake.maxSlice).toBeLessThanOrEqual(SLICE);
      const t1 = ticks;
      expect(t1).toBeGreaterThan(5);
      const back = await d.read('chunks/big');
      expect(fake.chunksPulled).toBe(12);
      expect(ticks - t1).toBeGreaterThan(5);
      expect(back.length).toBe(data.length);
      expect(Buffer.compare(Buffer.from(back), Buffer.from(data))).toBe(0);
    } finally { clearInterval(iv); }
    expect(fake.reads.size).toBe(0); expect(fake.writes.size).toBe(0);
  });

  test('a one-slice write does not wait for the event loop (handed to the bridge synchronously)', async () => {
    const d = await open();
    const p = d.append('j', enc('x'));
    expect(fake.calls.at(-1)).toEqual(['appendFile', 'j']);
    await p;
  });

  test('read of a missing file is ENOENT; sessions are released', async () => {
    const d = await open();
    expect(await codeOfReject(d.read('nope'))).toBe('ENOENT');
    expect(await codeOfReject(d.readRange('chunks/nope', 0, 4))).toBe('ENOENT');
    expect(fake.reads.size).toBe(0);
  });

  test('readRange returns [a, b), shorter at the end, and a big range crosses slices', async () => {
    const d = await open();
    await d.create('r', enc('0123456789'));
    expect(dec(await d.readRange('r', 2, 6))).toBe('2345');
    expect(dec(await d.readRange('r', 8, 100))).toBe('89');
    expect((await d.readRange('r', 20, 30)).length).toBe(0);
    const data = new Uint8Array(900 * 1024).map((_, i) => (i * 7) & 255);
    await d.create('bigr', data);
    const got = await d.readRange('bigr', 100, 100 + 600 * 1024);
    expect(Buffer.compare(Buffer.from(got), Buffer.from(data.subarray(100, 100 + 600 * 1024)))).toBe(0);
    expect(fake.reads.size).toBe(0);
  });

  test('delete: removes, and a missing file is no error; exists follows', async () => {
    const d = await open();
    await d.create('a', enc('1'));
    expect(await d.exists('a')).toBe(true);
    await d.delete('a');
    expect(await d.exists('a')).toBe(false);
    await d.delete('a');
    await d.delete('chunks/never');
    expect(await d.exists('chunks/never')).toBe(false);
  });

  test('bad paths are refused before the bridge is called', async () => {
    const d = await open();
    fake.calls.length = 0;
    for (const p of ['../x', 'a/b', '', '.hidden', 'chunks/a/b']) {
      expect(await codeOfReject(d.create(p, enc('x')))).toBe('EIO');
      expect(await codeOfReject(d.read(p))).toBe('EIO');
    }
    expect(fake.calls).toHaveLength(0);
  });
});

describe('android driver: appendSync', () => {
  test('lands after the async writes already queued', async () => {
    const d = await open();
    const ps = [d.append('j', enc('1')), d.append('j', enc('2')), d.append('j', enc('3'))];
    expect(d.appendSync('j', enc('S'))).toBe(true);
    const p4 = d.append('j', enc('4'));
    await Promise.all([...ps, p4]); await fake.idle();
    expect(text(fake, 'j')).toBe('123S4');
  });

  test('refuses more than 64 KB without calling the bridge, accepts exactly 64 KB', async () => {
    const d = await open();
    fake.calls.length = 0;
    expect(d.appendSync('j', new Uint8Array(64 * 1024 + 1))).toBe(false);
    expect(fake.calls).toHaveLength(0);
    expect(d.appendSync('j', new Uint8Array(64 * 1024).fill(97))).toBe(true);
    await fake.idle();
    expect(fake.files.get('j').bytes.length).toBe(64 * 1024);
  });

  test('false when the bridge has no appendSync, refuses, or throws; false for a bad path', async () => {
    const d = await open();
    expect(d.appendSync('../x', enc('a'))).toBe(false);
    fake.appendSyncResult = false;
    expect(d.appendSync('j', enc('a'))).toBe(false);
    fake.api.appendSync = () => { throw new Error('boom'); };
    expect(d.appendSync('j', enc('a'))).toBe(false);
    delete fake.api.appendSync;
    expect(d.appendSync('j', enc('a'))).toBe(false);
    delete globalThis.window;
    expect(d.appendSync('j', enc('a'))).toBe(false);
  });
});

describe('android driver: errors', () => {
  test('the bridge code becomes err.code', async () => {
    const d = await open();
    await d.create('a', enc('1'));
    for (const code of ['EACCES', 'ENOSPC', 'EUNAVAIL', 'EIO', 'ENOENT', 'EEXIST']) {
      fake.inject = { code, n: 1 }; expect(await codeOfReject(d.read('a'))).toBe(code);
      fake.inject = { code, n: 1 }; expect(await codeOfReject(d.list())).toBe(code);
      fake.inject = { code, n: 1 }; expect(await codeOfReject(d.append('a', enc('x')))).toBe(code);
      fake.inject = { code, n: 1 }; expect(await codeOfReject(d.create('n' + code, enc('x')))).toBe(code);
      fake.inject = { code, n: 1 }; expect(await codeOfReject(d.delete('a'))).toBe(code);
      fake.inject = { code, n: 1 }; expect(await codeOfReject(d.exists('a'))).toBe(code);
    }
    expect(text(fake, 'a')).toBe('1');
  });

  test('an unknown code from the bridge is EIO', async () => {
    const d = await open();
    fake.inject = { code: 'EWHATEVER', n: 1 };
    expect(await codeOfReject(d.list())).toBe('EIO');
  });

  test('a failing write slice aborts the session (EIO), a huge write is ENOSPC; nothing is committed', async () => {
    const d = await open();
    fake.pushFails = true;
    expect(await codeOfReject(d.create('a', new Uint8Array(1000 * 1024)))).toBe('EIO');
    expect(await codeOfReject(d.append('a', enc('x')))).toBe('EIO');
    expect(await codeOfReject(d.create('a', new Uint8Array(49 * 1024 * 1024)))).toBe('ENOSPC');
    expect(fake.aborted).toBe(3);
    expect(fake.calls.filter((c) => c[0] === 'createFile' || c[0] === 'appendFile')).toHaveLength(0);
    fake.pushFails = false;
    await d.create('a', enc('ok')); // a failed write queued before does not block later ones
    expect(text(fake, 'a')).toBe('ok');
  });

  test('a lost read session is EIO and still released', async () => {
    const d = await open();
    await d.create('a', enc('abc'));
    fake.chunkFails = true;
    expect(await codeOfReject(d.read('a'))).toBe('EIO');
    expect(fake.reads.size).toBe(0);
  });

  test('a throwing bridge call rejects with a code instead of hanging', async () => {
    const d = await open();
    fake.api.list = () => { throw new Error('boom'); };
    expect(await codeOfReject(d.list())).toBe('EIO');
    delete fake.api.list;
    expect(await codeOfReject(d.list())).toBe('EUNAVAIL');
    delete globalThis.window;
    expect(await codeOfReject(d.list())).toBe('EUNAVAIL');
    expect(await codeOfReject(d.create('a', enc('x')))).toBe('EUNAVAIL');
    expect(await d.persisted()).toBe(false);
  });
});

describe('android driver: never in place', () => {
  test('the driver source has no truncating mode', async () => {
    const src = await Bun.file(new URL('../../src/sync/drivers/android.js', import.meta.url)).text();
    expect(/['"`]r?wt['"`]/.test(src)).toBe(false);
    const java = await Bun.file(new URL('../../android/src/com/github/lordvlad/drift/SyncBridge.java', import.meta.url)).text();
    const code = java.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
    expect(/"r?wt"/.test(code)).toBe(false);
  });
});
