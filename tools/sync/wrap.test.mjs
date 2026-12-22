// The round world in the sync (world-size.js): map tiles travel under canonical indices in [-624, 624), a tile one lap away is the same tile, old saves load unchanged,
// the circumnavigation key merges field-wise, and a fully decided region table syncs.
import { describe, expect, test } from 'bun:test';
import { MemoryDriver } from '../../src/sync/driver.js';
import { classifyKey, seededKeys } from '../../src/sync/allowlist.js';
import { emptyState, applyOps, diffState, encodeBundle, decodeBundle, bundleKey, tileIdx, tileToWire, tileFromWire, pruneSeeds, WORLD_TILES } from '../../src/sync/state.js';
import { mergeCirc, mergeKv } from '../../src/sync/merge.js';
import { newTile, mergeTile, encode, decode, TOTAL_TILES, WORLD_TILES as STORE_TILES } from '../../src/seamap-store.js';
import { createRegions } from '../../src/regions.js';
import { device, dump, tile } from './helpers.mjs';

const NEW = 'abcdef01', OLD = '12345678';
const P = 79872, N = P / 64;

describe('canonical tile indices', () => {
  test('the world is 1248 tiles round, in both places that know it', () => {
    expect(N).toBe(1248); expect(WORLD_TILES).toBe(1248); expect(STORE_TILES).toBe(1248); expect(TOTAL_TILES).toBe(1557504);
  });
  test('tileIdx wraps into [-624, 624) and leaves the old world alone', () => {
    expect(tileIdx(623)).toBe(623); expect(tileIdx(-624)).toBe(-624); expect(tileIdx(624)).toBe(-624); expect(tileIdx(-625)).toBe(623);
    expect(tileIdx(623 + N)).toBe(623); expect(tileIdx(-624 - 2 * N)).toBe(-624); expect(tileIdx(0)).toBe(0);
    for (let i = -624; i < 624; i += 7) expect(tileIdx(i)).toBe(i);
  });
  test('bundles never straddle the seam and a frame copy has the bundle of its tile', () => {
    expect(bundleKey(623, 5)).toBe('77:0'); expect(bundleKey(-624, 5)).toBe('-78:0');
    expect(bundleKey(623 + N, 5 - N)).toBe(bundleKey(623, 5)); expect(bundleKey(-624 - N, 5)).toBe(bundleKey(-624, 5));
    expect(tileToWire({ cx: 700, cz: -700, v: 1, z: 0, d: new Uint8Array([1]) }).slice(0, 2)).toEqual([-548, 548]);
    expect(tileFromWire([-624 - N, 3 + N, 1, 0, 'AQ==']).cx).toBe(-624);
  });
});

describe('tile bundle round trip near the seam', () => {
  const rec = (cx, cz, n) => { const t = tile(777, cx, cz, n); return { cx, cz, v: t.v, z: t.z, d: t.d }; };
  test('tiles on both sides of the seam round trip with their canonical keys', () => {
    const list = [rec(623, 5, 1), rec(-624, 5, 2), rec(622, -624, 3), rec(-623, 623, 4), rec(0, 0, 5)];
    const out = decodeBundle(encodeBundle(list));
    expect(out.map((t) => [t.cx, t.cz])).toEqual(list.map((t) => [t.cx, t.cz]).sort((a, b) => a[0] - b[0] || a[1] - b[1]));
    for (const t of out) expect([...t.d]).toEqual([...list.find((l) => l.cx === t.cx && l.cz === t.cz).d]);
  });
  test('a tile written from the frame one lap away is the same tile (the canonical record wins a tie)', () => {
    const a = rec(623, 5, 1), frame = rec(623 + N, 5, 9), far = rec(-624 - N, 5 + 2 * N, 7);
    const out = decodeBundle(encodeBundle([frame, a, far]));
    expect(out.length).toBe(2);
    expect(out.find((t) => t.cx === 623 && t.cz === 5).d[0]).toBe(1);
    expect(out.find((t) => t.cx === -624 && t.cz === 5).d[0]).toBe(7);
    expect(encodeBundle([frame, a, far])).toEqual(encodeBundle([a, far, frame]));   // order does not matter: equal sets, equal bytes
    const only = decodeBundle(encodeBundle([frame]));   // no canonical record: the frame one becomes it
    expect(only.map((t) => [t.cx, t.cz, t.d[0]])).toEqual([[623, 5, 9]]);
  });
  test('a log delta from the frame x + P lands on the key of x', () => {
    const s = emptyState();
    applyOps(s, [{ t: 'tiles', s: 777, a: [[623, 5, 1, 0, 'AQ=='], [623 + N, 5, 1, 0, 'Ag==']] }]);
    expect(s.tiles[777]).toEqual({ '623:5': [1, 0, 'Ag=='] });   // one key, the later write wins
    applyOps(s, [{ t: 'tiles', s: 777, a: [[-625, 5 - N, 1, 0, 'Aw==']] }]);
    expect(Object.keys(s.tiles[777])).toEqual(['623:5']); expect(s.tiles[777]['623:5'][2]).toBe('Aw==');
  });
});

describe('tiles on two devices across the seam', () => {
  const seed = (d) => { d.ls.setItem('drift-seed', '777'); };
  test('restore: tiles at both sides of the seam come back byte for byte, old keys unchanged, no duplicate for a frame copy', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); seed(A);
    for (const [cx, cz, n] of [[623, 5, 1], [-624, 5, 2], [0, 0, 3], [-1, -1, 4], [100, -300, 5], [622, 623, 6], [-624, -624, 7]]) A.idb.stores.tiles.set(`777:${cx}:${cz}`, tile(777, cx, cz, n));
    // legacy: a record stored under a frame index (the endless world had them) next to its canonical one, and a frame-only record
    A.idb.stores.tiles.set(`777:${623 + N}:5`, tile(777, 623 + N, 5, 99));
    A.idb.stores.tiles.set(`777:${10 + N}:20`, tile(777, 10 + N, 20, 55));
    await A.engine.load(); await A.engine.publishLocal('first');
    const B = device(folder, OLD); await B.engine.load();
    await B.engine.adopt((await B.engine.peers()).peers[0], { wipe: true });
    const keys = [...B.idb.stores.tiles.keys()].sort();
    expect(keys).toEqual(['777:-1:-1', '777:-624:-624', '777:-624:5', '777:0:0', '777:100:-300', '777:10:20', '777:622:623', '777:623:5']);
    for (const k of keys.filter((k) => k !== '777:10:20' && k !== '777:623:5')) expect(B.idb.stores.tiles.get(k).d).toEqual(A.idb.stores.tiles.get(k).d);   // unchanged
    expect(B.idb.stores.tiles.get('777:623:5').d[0]).toBe(1);        // the canonical record, not the frame copy
    expect(B.idb.stores.tiles.get('777:10:20').d[0]).toBe(55);       // the frame-only record became the canonical tile
    expect(B.idb.stores.tiles.get('777:10:20').cx).toBe(10);
  });
  test('an incremental tile from the frame x + P reaches the other device under the key of x', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); seed(A); A.idb.stores.tiles.set('777:5:5', tile(777, 5, 5, 1));
    await A.engine.load(); await A.engine.publishLocal('first');
    const B = device(folder, OLD); await B.engine.load(); await B.engine.adopt((await B.engine.peers()).peers[0], { wipe: true });
    A.idb.stores.tiles.set(`777:${-624 - 1 + N}:9`, tile(777, -625 + N, 9, 42));   // 623 canonical: the sub came back to the seam one lap later
    A.idb.stores.tiles.set(`777:${3 + N}:9`, tile(777, 3 + N, 9, 43));
    await A.engine.flush([`tile:777:${-625 + N}:9`, `tile:777:${3 + N}:9`]);
    await B.engine.load();
    const plan = B.engine.assess((await B.engine.peers()).peers, false); expect(plan.kind).toBe('ff');
    await B.engine.adopt(plan.peer);
    expect(B.idb.stores.tiles.get('777:623:9').d[0]).toBe(42); expect(B.idb.stores.tiles.get('777:3:9').d[0]).toBe(43);
    expect([...B.idb.stores.tiles.keys()].some((k) => k.includes(String(N)))).toBe(false);
    expect(B.idb.stores.tiles.get('777:623:9').cx).toBe(623);
  });
  test('a legacy tile outside the canonical range survives the sync as its canonical tile (the folder state is canonical)', async () => {
    const s = emptyState();
    applyOps(s, [{ t: 'tiles', s: 5, a: [[700, -700, 1, 0, 'AQ==']] }]);
    expect(Object.keys(s.tiles[5])).toEqual(['-548:548']);
    expect(diffState(null, s)[0].a).toEqual([[-548, 548, 1, 0, 'AQ==']]);
  });
});

describe('tile storage helpers (seamap-store)', () => {
  test('mergeTile folds the cells and landmarks only the other tile has, canonical', () => {
    const into = newTile(623, 5), from = newTile(623 + N, 5);
    into.m = 0b11; into.h[0] = 5; into.k[0] = 1; from.m = 0b110; from.h[1] = 7; from.h[2] = 9; from.k[2] = 3;
    from.lm.push({ type: 'wreck', id: 'a', kind: undefined, x: 39900 + P, z: 320 }, { type: 'wreck', id: 'b', kind: 'k', x: -39930, z: 320 });
    into.lm.push({ type: 'wreck', id: 'b', kind: 'k', x: -39930, z: 320 });
    expect(mergeTile(into, from)).toBe(true);
    expect(into.m).toBe(0b111); expect(into.h[0]).toBe(5); expect(into.h[1]).toBe(0); expect(into.h[2]).toBe(9); expect(into.k[2]).toBe(3);
    expect(into.lm.length).toBe(2); expect(Math.round(into.lm[1].x)).toBe(39900);
    expect(mergeTile(into, from)).toBe(false);   // nothing new the second time
    const back = decode(encode(into), 623, 5);
    expect(back.m).toBe(0b111); expect(back.lm.map((l) => Math.round(l.x)).sort()).toEqual([-39930, 39900]);
  });
});

describe('drift-circ-<seed> key', () => {
  const doc = (nx, nz, ax, az, done) => JSON.stringify({ v: 1, nx, nz, ax, az, done });
  test('allow listed for the kept seed only, pruned for other seeds', () => {
    expect(classifyKey('drift-circ-5', '5')).toBe('kv'); expect(classifyKey('drift-circ--12', '-12')).toBe('kv');
    expect(classifyKey('drift-circ-6', '5')).toBe(null); expect(classifyKey('drift-circ-5', null)).toBe(null);
    expect(seededKeys(5)).toContain('drift-circ-5');
    const s = emptyState(); s.kv['drift-circ-5'] = 'x'; s.kv['drift-circ-6'] = 'y'; s.kv['drift-regions-6'] = 'z';
    expect(pruneSeeds(s, 5)).toBe(true); expect(Object.keys(s.kv)).toEqual(['drift-circ-5']);
  });
  test('merge: ax, az field-wise max, done the larger, nx / nz from the document that went further', () => {
    const a = doc(10, 20, 5000, 100, 0), b = doc(30, 40, 300, 9000, 2);
    expect(JSON.parse(mergeCirc(a, b))).toEqual({ v: 1, nx: 30, nz: 40, ax: 5000, az: 9000, done: 2 });
    expect(JSON.parse(mergeCirc(b, a))).toEqual({ v: 1, nx: 30, nz: 40, ax: 5000, az: 9000, done: 2 });   // symmetric when the sums differ
    expect(JSON.parse(mergeCirc(doc(1, 2, 70000, 0, 1), doc(3, 4, 10, 10, 0)))).toEqual({ v: 1, nx: 1, nz: 2, ax: 70000, az: 10, done: 1 });   // a non-zero done is never lost
    expect(JSON.parse(mergeCirc(doc(1, 2, 5, 5, 0), doc(3, 4, 5, 5, 0))).nx).toBe(1);   // a tie keeps the local position
    expect(mergeCirc(a, a)).toBe(JSON.stringify(JSON.parse(a)));
  });
  test('unreadable or foreign documents never throw: the readable side, else the remote value', () => {
    const a = doc(1, 2, 3, 4, 0);
    expect(mergeCirc('garbage', a)).toBe(a); expect(mergeCirc(a, 'garbage')).toBe(a); expect(mergeCirc('x', 'y')).toBe('y');
    expect(mergeCirc(JSON.stringify({ v: 2, ax: 1 }), a)).toBe(a);
    expect(mergeKv('drift-circ-5', null, a)).toBe(a); expect(mergeKv('drift-pearls', '5', '7')).toBe('7'); expect(mergeKv('drift-regions-5', 'a', 'b')).toBe('b');
  });
  test('a normal pull merges into the local value, a restore writes the remote one', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, NEW); A.ls.setItem('drift-seed', '777'); A.ls.setItem('drift-circ-777', doc(30, 40, 300, 9000, 2));
    await A.engine.load(); await A.engine.publishLocal('first');
    const B = device(folder, OLD); B.ls.setItem('drift-seed', '777'); B.ls.setItem('drift-circ-777', doc(10, 20, 5000, 100, 0));
    await B.engine.load();
    const peer = (await B.engine.peers()).peers[0];
    await B.engine.adopt(peer);   // not a restore: the local progress is kept where it is further
    expect(JSON.parse(B.ls.getItem('drift-circ-777'))).toEqual({ v: 1, nx: 30, nz: 40, ax: 5000, az: 9000, done: 2 });
    const C = device(folder, 'cccccc01'); C.ls.setItem('drift-seed', '777'); C.ls.setItem('drift-circ-777', doc(10, 20, 5000, 100, 0));
    await C.engine.load(); await C.engine.adopt((await C.engine.peers()).peers[0], { wipe: true });
    expect(C.ls.getItem('drift-circ-777')).toBe(doc(30, 40, 300, 9000, 2));   // restore = the other state as it is
  });
});

describe('a fully decided region table', () => {
  const profs = [0, 1, 2, 3].map((id) => ({ id }));
  /** a plausible world: four profiles in large blobs, plus a speckle of single cells */
  function fullTable(speckle) {
    const R = createRegions(profs, () => 0);
    let s = 12345; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let iz = -156; iz < 156; iz++) for (let ix = -156; ix < 156; ix++) {
      let id = ((ix + 156) >> 5) % 2 + 2 * (((iz + 156) >> 5) % 2);
      if (rnd() < speckle) id = (id + 1 + ((rnd() * 3) | 0)) % 4;
      R.active = profs[id]; R.cell(ix, iz);
    }
    return R;
  }
  test('97,344 cells export, import and sync (a chunk, equal on the other device)', async () => {
    const R = fullTable(0);
    expect(R.size).toBeGreaterThanOrEqual(312 * 312);
    const text = JSON.stringify(R.export());
    const R2 = createRegions(profs, () => 0); R2.import(JSON.parse(text));
    expect(JSON.stringify(R2.export())).toBe(text);
    const folder = new MemoryDriver();
    const A = device(folder, NEW); A.ls.setItem('drift-seed', '777'); A.ls.setItem('drift-regions-777', text);
    await A.engine.load(); await A.engine.publishLocal('first');
    const B = device(folder, OLD); await B.engine.load(); await B.engine.adopt((await B.engine.peers()).peers[0], { wipe: true });
    expect(B.ls.getItem('drift-regions-777')).toBe(text);
    expect((await dump(A)).ls).toEqual((await dump(B)).ls);
  });
});
