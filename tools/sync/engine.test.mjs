import { describe, expect, test } from 'bun:test';
import { MemoryDriver } from '../../src/sync/driver.js';
import { encodeLine, decodeLine, parseLog, latin1, chunkHash, utf8, fromUtf8 } from '../../src/sync/codec.js';
import { classifyKey, KV_KEYS } from '../../src/sync/allowlist.js';
import { emptyState, applyOps, diffState, starsBitmap, readBitmap, encodeBundle, decodeBundle, stable, summarize } from '../../src/sync/state.js';
import { SyncEngine, LOG_RE, SNAP_RE } from '../../src/sync/engine.js';
import { device, dump, dataUrl, blobOf, tile, fakeLs } from './helpers.mjs';

const T0 = Date.now();

describe('log line codec', () => {
  test('checksum covers the payload; any change fails', () => {
    const { text } = encodeLine({ k: 'log', s: 3, o: [{ t: 'kv', k: 'a', v: 'ü€' }] });
    expect(text.endsWith('\n')).toBe(true);
    expect(/^[\x00-\x7f]*$/.test(text)).toBe(true);   // ASCII only: char offset == byte offset
    const d = decodeLine(text.trimEnd());
    expect(d.obj.o[0].v).toBe('ü€');
    expect(decodeLine(text.trimEnd().replace('"s":3', '"s":4'))).toBe(null);
  });
  test('torn last line is ignored, earlier lines survive', () => {
    const a = encodeLine({ k: 'log', s: 1, o: [] }).text, b = encodeLine({ k: 'log', s: 2, o: [] }).text;
    for (let cut = 1; cut < b.length - 1; cut += 7) {
      const r = parseLog(latin1(a + b.slice(0, cut)));
      expect(r.lines.map((l) => l.obj.s)).toEqual([1]);
    }
    expect(parseLog(latin1(a + b)).lines.map((l) => l.obj.s)).toEqual([1, 2]);
  });
  test('garbage between lines (a torn line followed by a later append) costs only that line', () => {
    const a = encodeLine({ k: 'log', s: 1, o: [] }).text, c = encodeLine({ k: 'log', s: 3, o: [] }).text;
    const r = parseLog(latin1(a + '{"k":"log","s":2,"o":[{"t"' + '\n' + c));
    expect(r.lines.map((l) => l.obj.s)).toEqual([1, 3]);
  });
});

describe('chunk hashing', () => {
  test('content addressed: same bytes same name, 32 hex digits', async () => {
    const a = await chunkHash(utf8('hello')), b = await chunkHash(utf8('hello')), c = await chunkHash(utf8('hellp'));
    expect(a).toBe(b); expect(a).not.toBe(c); expect(a).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('allow list', () => {
  test('classification', () => {
    for (const k of ['drift-pearls', 'drift-fleet', 'drift-logbook', 'drift-commissions', 'drift-gallery', 'drift-seed', 'drift-pursuit', 'drift-canyon', 'drift-dance', 'drift-enc-hints']) expect(classifyKey(k, '5')).toBe('kv');
    for (const k of ['drift-bestiary', 'drift-enc-flora', 'drift-enc-wrecks', 'drift-enc-terrain']) expect(classifyKey(k, '5')).toBe('enc');
    expect(classifyKey('drift-beacons-5', '5')).toBe('kv'); expect(classifyKey('drift-regions-5', '5')).toBe('kv'); expect(classifyKey('drift-currents-5', '5')).toBe('kv'); expect(classifyKey('drift-currents--12', '-12')).toBe('kv');
    expect(classifyKey('drift-beacons-6', '5')).toBe(null);   // another seed
    expect(classifyKey('drift-currents-6', '5')).toBe(null);
    expect(classifyKey('drift-beacons-5', null)).toBe(null);
    for (const k of ['drift-lang', 'drift-sound', 'drift-debug', 'drift-debug-seen', 'drift-nav-size', 'drift-nav-rail', 'drift-cam-dist', 'drift-fs-dismissed', 'drift-wikiimg', 'drift-wikide', 'drift-map-layer', 'drift-map-track', 'drift-festive-note', 'drift-sync', 'other']) expect(classifyKey(k, '5')).toBe(null);
    expect(KV_KEYS.has('drift-lang')).toBe(false);
  });
});

describe('state ops', () => {
  test('diffState(a, b) applied to a gives b', () => {
    const a = emptyState(), b = emptyState();
    a.kv.x = '1'; a.kv.y = '2'; a.enc['drift-bestiary'] = { orca: { r: { t: 1, stars: 2 }, i: 'aa', ic: '1' }, gone: { r: { t: 2 }, i: '', ic: '' } };
    b.kv.x = '1'; b.kv.z = '3'; b.big.k = { h: 'ff', n: 99 }; b.enc['drift-bestiary'] = { orca: { r: { t: 1, stars: 3 }, i: 'bb', ic: '2' } };
    b.idb.album = { 1: { r: { t: 5 }, b: { full: { h: 'cc', t: 'image/jpeg', n: 3 } } } };
    b.tb[5] = { '0:0': ['dd', 2] }; b.tiles[5] = { '9:9': [1, 0, 'AAAA'] };
    const c = JSON.parse(JSON.stringify(a)); applyOps(c, diffState(a, b));
    // the op replay of a diff is equivalent except bundles folded: compare the parts a diff carries
    expect(c.kv).toEqual(b.kv); expect(c.big).toEqual(b.big); expect(c.enc).toEqual(b.enc); expect(c.idb).toEqual(b.idb); expect(c.tb).toEqual(b.tb); expect(c.tiles).toEqual(b.tiles);
  });
  test('encyclopedia bitmap: 2 bits per entry', () => {
    const map = { a: { r: { stars: 1 } }, b: { r: { stars: 3 } }, c: { r: { stars: 2 } }, d: { r: {} }, e: { r: { stars: 3 } } };
    const { ids, bm } = starsBitmap(map);
    expect(ids).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(atob(bm).length).toBe(2);   // 5 entries * 2 bits = 2 bytes
    expect(readBitmap({ ids, bm })).toEqual({ a: 1, b: 3, c: 2, d: 1, e: 3 });
  });
  test('tile bundle is deterministic and round trips', () => {
    const ts = [{ cx: 9, cz: -1, v: 1, z: 0, d: Uint8Array.from([1, 2]) }, { cx: 1, cz: 2, v: 1, z: 1, d: Uint8Array.from([9]) }];
    const a = encodeBundle(ts), b = encodeBundle(ts.slice().reverse());
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(decodeBundle(a).map((t) => [t.cx, t.cz, [...t.d]])).toEqual([[1, 2, [9]], [9, -1, [1, 2]]]);
    expect(decodeBundle(a.slice(0, a.length - 1))).toBe(null);
  });
});

const seedGame = async (d, { shots = 3 } = {}) => {
  d.ls.setItem('drift-seed', '777'); d.ls.setItem('drift-pearls', '1234'); d.ls.setItem('drift-fleet', JSON.stringify({ active: 'lemon', owned: ['lemon', 'orca'], items: {}, damage: {}, shared: [] }));
  d.ls.setItem('drift-beacons-777', JSON.stringify({ b: [{ id: 1, x: 3, z: 4 }], n: 2 })); d.ls.setItem('drift-beacons-5', 'other world');
  d.ls.setItem('drift-currents-777', '1:AQIAAAAB/w=='); d.ls.setItem('drift-currents-5', 'other world');   // discovered ocean currents of the kept seed (and of another one)
  d.ls.setItem('drift-lang', 'de'); d.ls.setItem('drift-sound', 'off');
  d.ls.setItem('drift-bestiary', JSON.stringify({ orca: { t: 1, frac: 0.4, img: dataUrl(1), stars: 3, istar: 3 }, shark: { t: 2, frac: 0.2, img: dataUrl(2), stars: 1, istar: 1 }, empty: { t: 3, frac: 0, img: '', stars: 1, istar: 1 } }));
  d.ls.setItem('drift-enc-flora', JSON.stringify({ kelp: { t: 5, frac: 0.3, img: dataUrl(3) } }));
  d.ls.setItem('drift-pursuit', JSON.stringify([{ id: 'p1', score: 9 }]));
  d.ls.setItem('drift-regions-777', 'x'.repeat(30000));   // a big value becomes a chunk
  for (let i = 0; i < shots; i++) d.idb.addShot({ t: 1000 + i, full: blobOf(10 + i, 2000), thumb: blobOf(20 + i, 200), meta: '12 m deep', value: 3, key: 'k' + i, species: ['orca'], up: 1 });
  d.idb.stores.gallery.set(1, { pid: 1, full: blobOf(40, 900), thumb: blobOf(41, 90) });
  d.idb.stores.pursuit.set('p1', { id: 'p1', blob: blobOf(50, 100) });
  for (let x = 0; x < 20; x++) for (let z = 0; z < 20; z++) d.idb.stores.tiles.set(`777:${x}:${z}`, tile(777, x, z, x * z));
  d.idb.stores.tiles.set('5:1:1', tile(5, 1, 1));
};
const NEW = 'abcdef01', OLD = '12345678';
const dumpSync = async (d) => dump(d);

describe('two devices on one folder', () => {
  test('first connection, restore on a second device: every allow-listed item equal', async () => {
    const folder = new MemoryDriver('shared');
    const A = device(folder, NEW); await seedGame(A);
    await A.engine.load();
    expect(A.engine.hasChain).toBe(false);
    await A.engine.publishLocal('first');
    expect(A.engine.seq).toBe(1);
    const names = (await folder.list('')).map((f) => f.name);
    expect(names.some((n) => SNAP_RE.test(n))).toBe(true);
    expect((await folder.list('chunks')).length).toBeGreaterThan(5);

    const B = device(folder, OLD); B.ls.setItem('drift-pearls', '3'); B.ls.setItem('drift-logbook', 'stale local');
    await B.engine.load();
    const { peers } = await B.engine.peers();
    expect(peers.length).toBe(1);
    await B.engine.adopt(peers[0], { wipe: true });
    const a = await dumpSync(A), b = await dumpSync(B);
    expect(B.ls.getItem('drift-logbook')).toBe(null);   // local extras are pruned by a restore
    expect(b.ls).toEqual(a.ls); expect(b.idb).toEqual(a.idb); expect(b.tiles).toEqual(a.tiles);   // allow-listed state only; the map of the kept seed only
    expect(B.ls.getItem('drift-beacons-5')).toBe(null); expect(B.ls.getItem('drift-currents-777')).toBe('1:AQIAAAAB/w=='); expect(B.ls.getItem('drift-currents-5')).toBe(null); expect(B.idb.stores.tiles.has('5:1:1')).toBe(false);
    expect(B.ls.getItem('drift-lang')).toBe(null);
    expect(B.engine.seq).toBe(1); expect(B.engine.base).toEqual({ [NEW]: 1 });
    // enc entries: picture back inline, identical string; empty picture stays ''
    const orca = JSON.parse(B.ls.getItem('drift-bestiary')).orca;
    expect(orca.img).toBe(dataUrl(1)); expect(JSON.parse(B.ls.getItem('drift-bestiary')).empty.img).toBe('');
  });

  test('log carries semantic ops, not whole values; pictures are chunks; unchanged keys write nothing', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); await seedGame(A); await A.engine.load(); await A.engine.publishLocal('first');
    const before = folder.files.size;
    // same value again: no op, no line
    expect((await A.engine.flush(['kv:drift-pearls', 'kv:drift-bestiary', 'all:album'])).lines).toBe(0);
    expect(folder.files.size).toBe(before);
    // a star more on one entry: one enc op without the image
    const m = JSON.parse(A.ls.getItem('drift-bestiary')); m.shark.stars = 2; A.ls.setItem('drift-bestiary', JSON.stringify(m));
    A.ls.setItem('drift-pearls', '1300');
    await A.engine.flush(['kv:drift-bestiary', 'kv:drift-pearls']);
    const log = fromUtf8(folder.files.get(`log-${NEW}-${A.engine.session}.jsonl`).bytes);
    const line = decodeLine(log.trim().split('\n').pop()).obj;
    expect(line.s).toBe(2);
    expect(line.o.map((o) => o.t + ':' + (o.id || o.k)).sort()).toEqual(['enc:shark', 'kv:drift-pearls']);
    expect(JSON.stringify(line)).not.toContain('base64');
    expect(line.o.find((o) => o.t === 'enc').i).toMatch(/^[0-9a-f]{32}$/);
    // a new photo: blobs are chunks first, the line references them
    const id = A.idb.addShot({ t: 5000, full: blobOf(99, 5000), thumb: blobOf(98, 500), meta: 'm', value: 1, key: 'new', species: [], up: 1 });
    await A.engine.flush([`i:album:${id}`]);
    expect([...folder.files.keys()].filter((n) => n.startsWith('chunks/')).length).toBeGreaterThan(8);
  });

  test('fast-forward: B continues, A pulls without a dialog; both ways, ending equal', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); await seedGame(A); await A.engine.load(); await A.engine.publishLocal('first');
    const B = device(folder, OLD); await B.engine.load();
    await B.engine.adopt((await B.engine.peers()).peers[0], { wipe: true });
    // B plays: pearls, a photo, a tile
    B.ls.setItem('drift-pearls', '2000'); const id = B.idb.addShot({ t: 9000, full: blobOf(77, 3000), thumb: blobOf(78, 300), meta: 'b', value: 2, key: 'kb', species: [], up: 1 });
    B.idb.stores.tiles.set('777:30:30', tile(777, 30, 30, 5));
    await B.engine.flush(['kv:drift-pearls', `i:album:${id}`, 'tile:777:30:30']);
    // A starts again: B is ahead and includes A's last state
    await A.engine.load();
    const r = await A.engine.peers(), plan = A.engine.assess(r.peers, false);
    expect(plan.kind).toBe('ff');
    await A.engine.adopt(plan.peer);
    expect(A.ls.getItem('drift-pearls')).toBe('2000');
    expect(await dumpSync(A)).toEqual(await dumpSync(B));
    // B sees A as adopt-only: nothing to pull
    expect(B.engine.assess((await B.engine.peers()).peers, false).kind).toBe('current');
    // A plays on, B pulls
    A.ls.setItem('drift-pearls', '2500'); await A.engine.flush(['kv:drift-pearls']);
    expect(B.engine.assess((await B.engine.peers()).peers, false).kind).toBe('ff');
  });

  test('a device that only restored does not count as changed: the source continuing is a fast-forward for it', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); await seedGame(A); await A.engine.load(); await A.engine.publishLocal('first');
    const B = device(folder, OLD); await B.engine.load(); await B.engine.adopt((await B.engine.peers()).peers[0], { wipe: true });
    A.ls.setItem('drift-pearls', '4321'); await A.engine.flush(['kv:drift-pearls']);
    await B.engine.load();   // a new session on B
    const plan = B.engine.assess((await B.engine.peers()).peers, false);
    expect(plan.kind).toBe('ff');
    await B.engine.adopt(plan.peer);
    expect(B.ls.getItem('drift-pearls')).toBe('4321');
  });

  test('split brain: both changed; keep this device / take the other, both ways', async () => {
    for (const keep of ['A', 'B']) {
      const folder = new MemoryDriver();
      const A = device(folder, NEW); await seedGame(A); await A.engine.load(); await A.engine.publishLocal('first');
      const B = device(folder, OLD); await B.engine.load(); await B.engine.adopt((await B.engine.peers()).peers[0], { wipe: true });
      A.ls.setItem('drift-pearls', '111'); await A.engine.flush(['kv:drift-pearls']);
      B.ls.setItem('drift-pearls', '222'); await B.engine.flush(['kv:drift-pearls']);
      // both start again
      await A.engine.load(); await B.engine.load();
      const pa = A.engine.assess((await A.engine.peers()).peers, false), pb = B.engine.assess((await B.engine.peers()).peers, false);
      expect(pa.kind).toBe('split'); expect(pb.kind).toBe('split');
      if (keep === 'A') {
        await A.engine.keepMine(pa.peers);   // A overwrites the folder
        expect(B.engine.assess((await B.engine.peers()).peers, false).kind).toBe('ff');
        await B.engine.load(); await B.engine.adopt(B.engine.assess((await B.engine.peers()).peers, false).peer);
        expect(B.ls.getItem('drift-pearls')).toBe('111');
      } else {
        await A.engine.adopt(pa.peer);       // A takes B's state
        expect(A.ls.getItem('drift-pearls')).toBe('222');
        expect(A.engine.assess((await A.engine.peers()).peers, false).kind).toBe('current');
        expect(B.engine.assess((await B.engine.peers()).peers, false).kind).toBe('current');   // A's newest is an adopt snapshot of B
      }
    }
  });

  test('local changes not flushed + a newer peer = split brain; dirty is what decides', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); await seedGame(A); await A.engine.load(); await A.engine.publishLocal('first');
    const B = device(folder, OLD); await B.engine.load(); await B.engine.adopt((await B.engine.peers()).peers[0], { wipe: true });
    B.ls.setItem('drift-pearls', '5'); await B.engine.flush(['kv:drift-pearls']);
    await A.engine.load();
    const peers = (await A.engine.peers()).peers;
    expect(A.engine.assess(peers, true).kind).toBe('split');
    expect(A.engine.assess(peers, false).kind).toBe('ff');
  });
});

describe('replay robustness', () => {
  const setup = async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); await seedGame(A, { shots: 1 }); await A.engine.load(); await A.engine.publishLocal('first');
    for (let i = 0; i < 4; i++) { A.ls.setItem('drift-pearls', String(2000 + i)); await A.engine.flush(['kv:drift-pearls']); }
    return { folder, A, file: `log-${NEW}-${A.engine.session}.jsonl` };
  };
  const reader = async (folder) => { const R = device(folder, OLD); const { peers } = await R.engine.peers(); return peers[0]; };

  test('torn last line: the chain ends at the last good seq, local data is untouched', async () => {
    const { folder, file } = await setup();
    const f = folder.files.get(file); f.bytes = f.bytes.slice(0, f.bytes.length - 20);
    const p = await reader(folder);
    expect(p.seq).toBe(4);   // snapshot seq 1, lines 2..5, the cut one (5) is dropped
    expect(p.state.kv['drift-pearls']).toBe('2002');
  });
  test('a missing seq stops the replay there; later lines are not applied', async () => {
    const { folder, file } = await setup();
    const text = fromUtf8(folder.files.get(file).bytes).split('\n').filter(Boolean);
    folder.files.get(file).bytes = latin1([text[0], text[2], text[3]].join('\n') + '\n');   // seq 3 missing
    const p = await reader(folder);
    expect(p.seq).toBe(2); expect(p.max).toBe(5); expect(p.state.kv['drift-pearls']).toBe('2000');
  });
  test('a conflicted-copy file and unrelated files are ignored', async () => {
    const { folder, file } = await setup();
    const bytes = folder.files.get(file).bytes;
    for (const n of [`log-${NEW}-deadbeef (conflicted copy).jsonl`, 'notes.txt', `snap-${NEW}-9.json.sync-conflict`]) folder.files.set(n, { bytes: bytes.slice(), mtime: 1 });
    const p = await reader(folder);
    expect(p.seq).toBe(5); expect(p.state.kv['drift-pearls']).toBe('2003');
  });
  test('a duplicate of a line (same file content under another session name) changes nothing', async () => {
    const { folder, file } = await setup();
    await folder.create(`log-${NEW}-0badc0de.jsonl`, folder.files.get(file).bytes);
    expect((await reader(folder)).seq).toBe(5);
  });
  test('corrupt newest snapshot falls back to the older one plus its lines', async () => {
    const { folder, A } = await setup();
    await A.engine.compact();   // snapshot at seq 5
    A.ls.setItem('drift-pearls', '3000'); await A.engine.flush(['kv:drift-pearls']);
    const name = `snap-${NEW}-5.json`; const f = folder.files.get(name); f.bytes = f.bytes.slice(0, 50);
    const p = await reader(folder);
    expect(p.snap.seq).toBe(1); expect(p.seq).toBe(6); expect(p.state.kv['drift-pearls']).toBe('3000');
  });
  test('compaction after N lines writes a snapshot; replay starts there', async () => {
    const { folder, A } = await setup();
    for (let i = 0; i < 60; i++) { A.ls.setItem('drift-pearls', String(5000 + i)); await A.engine.flush(['kv:drift-pearls']); }
    expect([...folder.files.keys()].filter((n) => SNAP_RE.test(n)).length).toBeGreaterThanOrEqual(2);
    const p = await reader(folder);
    expect(p.snap.sk).toBe('compact'); expect(p.lines).toBeLessThan(10); expect(p.state.kv['drift-pearls']).toBe('5059');
  });
  test('tile deltas fold into bundle chunks at a snapshot', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); await seedGame(A, { shots: 0 }); await A.engine.load(); await A.engine.publishLocal('first');
    A.idb.stores.tiles.set('777:40:40', tile(777, 40, 40, 1)); A.idb.stores.tiles.set('777:41:40', tile(777, 41, 40, 2));
    await A.engine.flush(['tile:777:40:40', 'tile:777:41:40']);
    expect(Object.keys(A.engine.known.tiles[777]).length).toBe(2);
    await A.engine.compact();
    expect(A.engine.known.tiles[777]).toEqual({});
    expect(A.engine.known.tb[777]['5:5'][1]).toBe(2);
    const p = await reader(folder);
    expect(summarize(p.state).tiles).toBe(summarize(A.engine.known).tiles);
  });
  test('the kept seed only: tiles and per-seed keys of other worlds never enter the folder', async () => {
    const { folder } = await setup();
    const p = await reader(folder);
    expect(Object.keys(p.state.tb)).toEqual(['777']); expect(p.state.kv['drift-beacons-5']).toBeUndefined(); expect(p.state.kv['drift-currents-5']).toBeUndefined(); expect(p.state.kv['drift-currents-777']).toBe('1:AQIAAAAB/w==');
  });
});

describe('failure cases', () => {
  test('folder disappears mid-flush: error, ids stay dirty, nothing lost, recovers on return', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); await seedGame(A, { shots: 1 }); await A.engine.load(); await A.engine.publishLocal('first');
    A.ls.setItem('drift-pearls', '42');
    folder.inject.gone = true;
    await expect(A.engine.flush(['kv:drift-pearls'])).rejects.toMatchObject({ code: 'EUNAVAIL' });
    expect(A.ls.getItem('drift-pearls')).toBe('42');
    folder.inject.gone = false;
    await A.engine.flush(['kv:drift-pearls']);
    const R = device(folder, OLD); expect((await R.engine.peers()).peers[0].state.kv['drift-pearls']).toBe('42');
  });
  test('quota and permission errors carry their codes', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); await seedGame(A, { shots: 0 }); await A.engine.load(); await A.engine.publishLocal('first');
    A.ls.setItem('drift-pearls', '1');
    folder.inject.full = true; await expect(A.engine.flush(['kv:drift-pearls'])).rejects.toMatchObject({ code: 'ENOSPC' }); folder.inject.full = false;
    folder.inject.denied = true; await expect(A.engine.flush(['kv:drift-pearls'])).rejects.toMatchObject({ code: 'EACCES' }); folder.inject.denied = false;
    await A.engine.flush(['kv:drift-pearls']);
  });
  test('a failed append never leaves a duplicate seq: the chain is re-read before the next write', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); await seedGame(A, { shots: 0 }); await A.engine.load(); await A.engine.publishLocal('first');
    A.ls.setItem('drift-pearls', '1'); folder.inject.failNext = 1; folder.inject.code = 'EIO';
    // the failing call is the first folder access of the flush (chunk listing happens on load); make the append itself fail
    folder.inject.failNext = 0;
    const orig = folder.append.bind(folder); let n = 0;
    folder.append = async (p, b) => { if (!n++) { await orig(p, b.slice(0, b.length >> 1)); throw Object.assign(new Error('cut'), { code: 'EIO' }); } return orig(p, b); };
    await expect(A.engine.flush(['kv:drift-pearls'])).rejects.toMatchObject({ code: 'EIO' });
    await A.engine.flush(['kv:drift-pearls']);
    const R = device(folder, OLD); const p = (await R.engine.peers()).peers[0];
    expect(p.seq).toBe(2); expect(p.state.kv['drift-pearls']).toBe('1');
  });
  test('provider that ignores or truncates appends: the probe falls back to one file per flush', async () => {
    for (const bad of ['ignoreAppend', 'truncateAppend']) {
      const folder = new MemoryDriver(); folder.inject[bad] = true;
      const A = device(folder, NEW);
      expect(await A.engine.probe()).toBe('files');
      expect([...folder.files.keys()].some((n) => n.startsWith('probe-'))).toBe(false);
      await seedGame(A, { shots: 0 }); await A.engine.load(); await A.engine.publishLocal('first');
      for (let i = 0; i < 3; i++) { A.ls.setItem('drift-pearls', 'p' + i); await A.engine.flush(['kv:drift-pearls']); }
      expect([...folder.files.keys()].filter((n) => LOG_RE.test(n)).length).toBe(3);
      const R = device(folder, OLD); const p = (await R.engine.peers()).peers[0];
      expect(p.seq).toBe(4); expect(p.state.kv['drift-pearls']).toBe('p2');
    }
    const good = new MemoryDriver(); expect(await device(good, NEW).engine.probe()).toBe('append');
  });
  test('probe rethrows an unreachable folder instead of guessing', async () => {
    const folder = new MemoryDriver(); folder.inject.gone = true;
    await expect(device(folder, NEW).engine.probe()).rejects.toMatchObject({ code: 'EUNAVAIL' });
  });
  test('missing chunk during a restore: the local data is not touched', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); await seedGame(A, { shots: 2 }); await A.engine.load(); await A.engine.publishLocal('first');
    const victim = [...folder.files.keys()].find((n) => n.startsWith('chunks/')); folder.files.delete(victim);
    const B = device(folder, OLD); B.ls.setItem('drift-pearls', '7'); await B.engine.load();
    await expect(B.engine.adopt((await B.engine.peers()).peers[0], { wipe: true })).rejects.toMatchObject({ code: 'ECORRUPT' });
    expect(B.ls.getItem('drift-pearls')).toBe('7');
  });
});

describe('final synchronous line and housekeeping', () => {
  test('finalLine writes kv in one synchronous call; unconfirmed writes are re-dirtied when missing', async () => {
    const folder = new MemoryDriver();
    const queued = [];
    folder.appendSync = (p, b) => { queued.push([p, b]); return true; };   // native queue stand-in: nothing lands until flushed
    const A = device(folder, NEW); await seedGame(A, { shots: 0 }); await A.engine.load(); await A.engine.publishLocal('first');
    A.ls.setItem('drift-pearls', '777'); A.idb.stores.gallery.set(2, { pid: 2, full: blobOf(1, 10), thumb: blobOf(2, 10) });
    const handled = A.engine.finalLine(['kv:drift-pearls', 'i:gallery:2']);
    expect(handled).toEqual(['kv:drift-pearls']);   // the record needs hashing: left for the next session
    expect(queued.length).toBe(1);
    // the native write is lost: the next async flush notices (reads the chain), brings the id back and writes it again
    await A.engine.flush([]);
    expect(A.engine.known.kv['drift-pearls']).toBe('777'); expect(A.engine.seq).toBe(2);
    expect((await device(folder, OLD).engine.peers()).peers[0].state.kv['drift-pearls']).toBe('777');
    // delivered case
    A.ls.setItem('drift-pearls', '888');
    queued.length = 0; A.engine.finalLine(['kv:drift-pearls']);
    await folder.append(...queued[0]);
    await A.engine.flush([]);
    expect(A.engine.known.kv['drift-pearls']).toBe('888');
  });
  test('gc deletes only own old files and chunks nothing refers to, after the grace period', async () => {
    const folder = new MemoryDriver(); folder.clock = T0;
    const A = device(folder, NEW); await seedGame(A, { shots: 1 }); await A.engine.load(); await A.engine.publishLocal('first');
    const stray = await chunkHash(utf8('stray')); await folder.create('chunks/' + stray + '.bin', utf8('stray'));
    await A.engine.compact(); await A.engine.compact().catch(() => {});
    expect(await folder.exists('chunks/' + stray + '.bin')).toBe(true);   // too young
    A.engine.now = () => T0 + 10 * 24 * 3600 * 1000;
    const r = await A.engine.gc();
    expect(r.deleted).toBeGreaterThan(0);
    expect(await folder.exists('chunks/' + stray + '.bin')).toBe(false);
    const p = (await device(folder, OLD).engine.peers()).peers[0];   // the state still replays: every referenced chunk survived
    await device(folder, OLD).local.apply([], {});
    expect(p.seq).toBeGreaterThan(0);
    for (const m of Object.values(p.state.enc)) for (const e of Object.values(m)) if (e.i) expect(await folder.exists('chunks/' + e.i + '.bin')).toBe(true);
  });
});
