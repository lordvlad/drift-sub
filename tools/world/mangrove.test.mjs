// The mangrove coast (biomes-islands.js `mangrove`, landmarks-islands.js mangroveSites, mangrove.js, shore.js 'mud' spots, seamap kind): only in the tropical core, deterministic, periodic, never takes another island.   bun test tools/world
import { beforeAll, describe, expect, test } from 'bun:test';

const store = new Map([['drift-lang', 'en']]);
globalThis.document ??= { documentElement: {} };
globalThis.navigator ??= { languages: ['en'] };
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };

const { WORLD_P } = await import('../../src/world-size.js');
const nav = await import('../../src/nav.js');
const C = await import('../../src/climate.js');
const { createField } = await import('../../src/world.js');
const { mangroveAt, flatDepth, inFlat, isMud } = await import('../../src/mangrove.js');
const { mangroveSites } = await import('../../src/landmarks-islands.js');
const { shoreSpots, islandsNear } = await import('../../src/shore.js');
const { KIND, encode, decode, newTile } = await import('../../src/seamap-store.js');
const { setSetting } = await import('../../src/settings.js');

const SEED = 5;
const init = () => { nav.initNav(SEED, false); C.initClimate(SEED); };   // other test files set their own seed: every block starts over
init();
const make = (profile = 'lemon') => { const f = createField(SEED); f.setProfile(profile); return f; };
/** the mangrove coasts of a z band (x -3 .. 3 km): records by id */
function find(field, z0, z1) {
  const out = new Map();
  for (let z = z0; z < z1; z += 1024) for (let x = -3072; x < 3072; x += 1024) for (const f of field.featuresNear(x + 512, z + 512, 700)) if (f.type === 'mangrove') out.set(f.id, f);
  return [...out.values()];
}

describe('mangrove places', () => {
  let field, list;
  beforeAll(() => { init(); field = make(); list = find(field, -12000, 12000); }, 120000);
  test('a lemon world has them, only in the natural tropical zone', () => {
    expect(list.length).toBeGreaterThan(2);
    for (const f of list) { expect(C.tropicalNatural(f.x, f.z)).toBeGreaterThan(0.6); expect(f.f.isl).toBe(4); expect(f.f.rf).toBeGreaterThan(f.f.rho); }
  });
  test('none outside the tropics (a latitude band of the temperate and polar sea)', () => {
    const o = { w: {} };
    let checked = 0;
    for (let z = -40000; z < 40000; z += 1024) { C.climateAt(0, z, o); if (o.w.tropical > 0.05 || o.w.subtropical > 0.5) continue; checked++; expect(find(field, z, z + 1024).length).toBe(0); if (checked > 12) break; }
    expect(checked).toBeGreaterThan(5);
  }, 60000);
  test('the forced debug zone does not move them', () => {
    setSetting('world.climate', 'polar');
    const f2 = make(); const l2 = find(f2, -12000, 12000);
    setSetting('world.climate', 'auto');
    expect(l2.map((f) => f.id).sort()).toEqual(list.map((f) => f.id).sort());
  }, 60000);
  test('a fresh field makes the same coasts (determinism), a lap away the same coast', () => {
    const a = make(), l2 = find(a, -12000, 12000);
    expect(l2.map((f) => f.id + ':' + Math.round(f.x) + ':' + Math.round(f.z)).sort()).toEqual(list.map((f) => f.id + ':' + Math.round(f.x) + ':' + Math.round(f.z)).sort());
    const m = list[0], b = make(), lap = b.featuresNear(m.x + WORLD_P, m.z, 100).find((f) => f.type === 'mangrove');
    expect(lap).toBeTruthy(); expect(lap.id).toBe(m.id);
    for (const [dx, dz] of [[0, 0], [20, -10], [-35, 30], [60, 60]]) expect(Math.abs(b.heightAt(m.x + WORLD_P + dx, m.z + dz) - field.heightAt(m.x + dx, m.z + dz))).toBeLessThan(1e-6);
  }, 60000);
  test('the shape: a shallow flat of 0.2-3.2 m around mud banks, creeks deeper than 1.8 m, open water beyond', () => {
    for (const m of list.slice(0, 5)) {
      const f = m.f; let land = 0, flat = 0, deep = 0, n = 0;
      for (let dz = -f.rf; dz <= f.rf; dz += 4) for (let dx = -f.rf; dx <= f.rf; dx += 4) {
        const d = Math.hypot(dx, dz); if (d > f.rf * 0.9) continue; n++;
        const h = field.heightAt(f.x + dx, f.z + dz);
        if (h > 0.05) land++; else if (h > -3.3) flat++; else deep++;
      }
      expect(land / n).toBeGreaterThan(0.02); expect(land / n).toBeLessThan(0.5);
      expect(flat / n).toBeGreaterThan(0.5);
      expect(deep / n).toBeLessThan(0.05);
      expect(field.heightAt(f.x + f.rf + f.wob + 40, f.z)).toBeLessThan(-4.5);   // the rim drops into open water
      expect(mangroveAt(field, f.x, f.z)).toBeTruthy();
    }
  });
  test('helpers: the flat is water, the mud is dry, the biome weight and the map kind say mangrove', () => {
    const m = list[0], f = m.f, w = {};
    field.biomeAt(f.x + f.rho * 0.3, f.z, w);
    expect(w.mangrove).toBeGreaterThan(0.9);
    expect(KIND[KIND.length - 1]).toBe('mangrove');
    let sawMud = false, sawFlat = false;
    for (let dz = -f.rho; dz <= f.rho && !(sawMud && sawFlat); dz += 3) for (let dx = -f.rho; dx <= f.rho; dx += 3) {
      const x = f.x + dx, z = f.z + dz;
      if (isMud(field, x, z)) { sawMud = true; expect(field.heightAt(x, z)).toBeGreaterThan(0.03); }
      if (inFlat(field, f, x, z)) { sawFlat = true; expect(flatDepth(field, x, z)).toBeGreaterThan(0.04); }
    }
    expect(sawMud && sawFlat).toBe(true);
  });
  test('mud spots for the animals ashore: dry, flat, a way into the water', () => {
    let total = 0;
    for (const m of list.slice(0, 4)) {
      const isl = islandsNear(field, m.x, m.z, 10, ['mangrove'])[0]; expect(isl).toBeTruthy();
      const s = shoreSpots(field, isl, 'mud');
      total += s.length;
      for (const q of s) { expect(field.heightAt(q.x, q.z)).toBeGreaterThan(0.04); expect(q.path.length).toBeGreaterThanOrEqual(4); expect(field.heightAt(q.path[q.path.length - 2], q.path[q.path.length - 1])).toBeLessThan(-0.6); }
      expect(shoreSpots(field, isl, 'mud')).toBe(s);   // cached
    }
    expect(total).toBeGreaterThan(8);
  });
});

describe('mangrove decor sites', () => {
  let field, m, f, x0, z0;
  beforeAll(() => { init(); field = make(); m = find(field, -12000, 12000)[0]; f = m.f; x0 = f.x - 70; z0 = f.z - 70; }, 120000);
  const sites = (a, b, c, d, only) => { const o = []; mangroveSites(f, field, a, b, c, d, (k, x, y, z, u, v, yaw) => o.push([k, +x.toFixed(4), +z.toFixed(4), +u.toFixed(4), +v.toFixed(4), +yaw.toFixed(4)].join()), only); return o.sort(); };
  test('trees, thickets, spikes and seagrass all occur; trees stand in at most 1.4 m of water', () => {
    const kinds = new Set(); let n = 0;
    mangroveSites(f, field, x0, z0, x0 + 140, z0 + 140, (k, x, y) => { kinds.add(k); n++; if (k === 0) { expect(y).toBeGreaterThan(-1.4); expect(y).toBeLessThan(1.5); } });
    expect([...kinds].sort()).toEqual([0, 1, 2, 3]);
    expect(n).toBeGreaterThan(80);
  });
  test('the sites of a window never depend on how it is cut into chunks (a chunk never needs its neighbour)', () => {
    const whole = sites(x0, z0, x0 + 128, z0 + 128), parts = [];
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) parts.push(...sites(x0 + i * 64, z0 + j * 64, x0 + i * 64 + 64, z0 + j * 64 + 64));
    expect(parts.sort()).toEqual(whole);
  });
  test('the trees alone (the far view) are the trees of the full set', () => {
    const all = sites(x0, z0, x0 + 128, z0 + 128).filter((s) => s.startsWith('0,'));
    expect(sites(x0, z0, x0 + 128, z0 + 128, 0)).toEqual(all);
  });
});

describe('seamap kind', () => {
  test('mangrove is the last kind; a record of a newer build with an unknown kind reads as open', () => {
    const t = newTile(1, 2); t.m = 1; t.k[0] = KIND.indexOf('mangrove'); t.k[1] = 99;
    const d = decode(encode(t), 1, 2);
    expect(KIND[d.k[0]]).toBe('mangrove'); expect(d.k[1]).toBe(0);
  });
});

describe('debug setting places.mangrove', () => {
  test('0 removes every mangrove coast and leaves the rest of the world as it was', () => {
    const f1 = make(), before = find(f1, -6000, 6000);
    expect(before.length).toBeGreaterThan(0);
    setSetting('places.mangrove', 0);
    try { const f2 = make(); expect(find(f2, -6000, 6000).length).toBe(0); }
    finally { setSetting('places.mangrove', 1); }
    expect(find(make(), -6000, 6000).map((f) => f.id).sort()).toEqual(before.map((f) => f.id).sort());
  }, 120000);
});
