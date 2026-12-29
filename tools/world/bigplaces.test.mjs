// Big places (src/places-big.js, BIGMAKE in biomes-islands.js, makeBig in biomes-ice.js): promotion statistics and size ranges, determinism, the seam, the scan radius (a big footprint is found from everywhere it covers),
// `places.big` = 0 (no big place anywhere, every other place as before), the shore spots, the autopilot round a big island.   bun test tools/world
import { describe, expect, test } from 'bun:test';

const store = new Map([['drift-lang', 'en']]);
globalThis.document ??= { documentElement: {} };
globalThis.navigator ??= { languages: ['en'] };
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };

const nav = await import('../../src/nav.js');
const C = await import('../../src/climate.js');
const { createField } = await import('../../src/world.js');
const { setSetting } = await import('../../src/settings.js');
const { WORLD_P } = await import('../../src/world-size.js');
const { BIG_MAX_R, BIG_MAX_RAD } = await import('../../src/places-big.js');
const { shoreSpots } = await import('../../src/shore.js');
const { bergSpots, bergF } = await import('../../src/biomes-ice.js');
const { Planner } = await import('../../src/autopilot/route.js');

const SEED = 5;
const BK = 5;   // the promotion multiplier of these tests (places.big): the default odds make a big place every ~100 km2 of islands, five times that finds enough of them in a few km
setSetting('places.big', BK);
const init = () => { nav.initNav(SEED, false); C.initClimate(SEED); };
init();
const make = (profile = 'squid') => { const f = createField(SEED); f.setProfile(profile); return f; };
const ISL = ['islet', 'volisland', 'cay'];
const T = 240000;
const zones = () => ['tropical', 'subtropical', 'temperate'].map((z) => C.zoneSpot(z, 0, 0, 0)).concat([C.zoneSpot('polar', -1, 0, 0)]);
/** every place of the given types within `R` of the four zone spots (by id) */
function scan(field, types, R = 4500) {
  const out = new Map();
  for (const s of zones()) for (const q of field.featuresNear(s.x, s.z, R)) if (types.includes(q.type)) out.set(q.id, q);
  return [...out.values()];
}
/** distance of (x, z) to a polyline [x, z, x, z ...] */
function lineDist(p, x, z) { let b = 1e18; for (let i = 0; i + 3 < p.length; i += 2) { const ax = p[i], az = p[i + 1], ex = p[i + 2] - ax, ez = p[i + 3] - az, l2 = ex * ex + ez * ez; let t = l2 > 0 ? ((x - ax) * ex + (z - az) * ez) / l2 : 0; t = Math.max(0, Math.min(1, t)); b = Math.min(b, Math.hypot(x - ax - ex * t, z - az - ez * t)); } return b; }
const sig = (l) => JSON.stringify(l.map((q) => [q.type, q.id, Math.round(q.x), Math.round(q.z), Math.round(q.r), !!q.f.big]).sort());

describe('big places: promotion', () => {
  const field = make();
  const isles = scan(field, ISL), bergs = scan(field, ['iceberg']);
  const big = isles.filter((q) => q.f.big), bigB = bergs.filter((q) => q.f.big);
  test('a share of the islands and a few icebergs are big (here x5 the default), of at least two island kinds', () => {
    expect(isles.length).toBeGreaterThan(30);
    const share = big.length / isles.length;
    expect(share).toBeGreaterThan(0.03); expect(share).toBeLessThan(0.3);
    expect(new Set(big.map((q) => q.type)).size).toBeGreaterThanOrEqual(2);
    expect(bigB.length).toBeGreaterThan(0); expect(bigB.length).toBeLessThan(bergs.length * 0.7);
  }, T);
  test('sizes: islets 150-480 m, volcanoes 440-1,120 m, atolls 300-900 m, sand cays 140-340 m, bergs 150-620 m; the influence radius stays under BIG_MAX_R, the footprint under BIG_MAX_RAD', () => {
    for (const q of big) {
      const f = q.f;
      expect(f.R).toBeLessThanOrEqual(BIG_MAX_R); expect(q.r).toBeLessThanOrEqual(BIG_MAX_RAD);
      if (q.type === 'islet') { expect(f.rho).toBeGreaterThanOrEqual(75); expect(f.rho).toBeLessThanOrEqual(240); }
      else if (q.type === 'volisland') { expect(f.rho).toBeGreaterThanOrEqual(220); expect(f.rho).toBeLessThanOrEqual(560); expect(f.H).toBeGreaterThanOrEqual(120 * 0.5); expect(f.H).toBeLessThanOrEqual(300); expect(f.c2.length).toBe(6); }
      else if (f.ring) { expect(f.Rr).toBeGreaterThanOrEqual(150); expect(f.Rr + f.wd).toBeLessThanOrEqual(465); }
      else { expect(f.rho).toBeGreaterThanOrEqual(70); expect(f.rho).toBeLessThanOrEqual(170); }
    }
    for (const q of bigB) { expect(q.f.L).toBeGreaterThanOrEqual(149); expect(q.f.L).toBeLessThanOrEqual(621); expect(q.f.D).toBeGreaterThanOrEqual(30); expect(q.r).toBeLessThanOrEqual(BIG_MAX_RAD); }
  }, T);
  test('the median stays as it was: the ordinary islands and bergs are the same size distribution', () => {
    const med = (l, g) => { const a = l.map(g).sort((p, q) => p - q); return a[a.length >> 1]; };
    expect(med(isles.filter((q) => !q.f.big && q.type === 'volisland'), (q) => q.f.rho)).toBeLessThan(140);
    expect(med(bergs.filter((q) => !q.f.big), (q) => q.f.L)).toBeLessThan(80);
  }, T);
  test('a big island keeps its guarantees: no wreck, run canyon or other island inside its footprint (and 150 m beyond for a canyon), and ordinary places are gone from its influence disc', () => {
    for (const q of big) {
      for (const g of field.featuresNear(q.x, q.z, q.f.R + 50)) {
        if (g.id === q.id) continue;
        if (ISL.includes(g.type)) { expect(Math.hypot(g.x - q.x, g.z - q.z)).toBeGreaterThanOrEqual(q.r + g.r + 59); continue; }
        if (g.type === 'iceberg' || g.type === 'ruin' || g.type === 'ruincity' || g.type === 'mangrove') continue;
        if (g.f.run) { expect(lineDist(g.f.line.pts, q.x, q.z)).toBeGreaterThanOrEqual(q.r + 150); continue; }   // (a run canyon keeps the footprint and a 150 m skirt clear)
        if (g.type === 'wreck') { expect(Math.hypot(g.x - q.x, g.z - q.z)).toBeGreaterThanOrEqual(q.r + 150); continue; }
        if (g.f.line) continue;   // (line places are tested against the line, not the centre)
        expect(Math.hypot(g.x - q.x, g.z - q.z)).toBeGreaterThanOrEqual(q.f.R + g.r - 1);
      }
    }
  }, T);
  test('a big island is land: a summit or a shore above the waterline, and heightAt, islandAt and the clear radius agree', () => {
    for (const q of big) {
      const f = q.f, hc = field.heightAt(q.x, q.z);
      if (q.type === 'volisland') expect(hc).toBeGreaterThan(40);
      if (q.type === 'islet') expect(hc).toBeGreaterThan(10);
      expect(field.places.islandAt(q.x + f.R * 0.97 * Math.cos(1), q.z + f.R * 0.97 * Math.sin(1))?.id).toBe(q.id);
      expect(field.places.islandAt(q.x + (f.R + 5) * Math.cos(1), q.z + (f.R + 5) * Math.sin(1))?.id).not.toBe(q.id);
    }
  }, T);
});

describe('big places: determinism, the seam, the setting', () => {
  test('a pure function of the seed and the cell: the same list after the caches are dropped and in a fresh field', () => {
    const field = make();
    const a = sig(scan(field, [...ISL, 'iceberg'], 3000));
    field.places.resetCells();
    expect(sig(scan(field, [...ISL, 'iceberg'], 3000))).toBe(a);
    expect(sig(scan(make(), [...ISL, 'iceberg'], 3000))).toBe(a);
  }, T);
  test('a big place one lap away is the same place: id, shape and frame offset', () => {
    const field = make();
    const q = scan(field, [...ISL, 'iceberg'], 4500).find((p) => p.f.big);
    expect(q).toBeTruthy();
    const far = field.featuresNear(q.x + WORLD_P, q.z, 5).filter((p) => p.id === q.id);
    expect(far.length).toBe(1);
    expect(far[0].f.sx - q.f.sx).toBe(WORLD_P); expect(far[0].r).toBe(q.r);
    if (q.type !== 'iceberg') expect(Math.abs(far[0].f.R - q.f.R)).toBeLessThan(1e-6);
    // and heightAt a lap away is the same land
    const h0 = field.heightAt(q.x + q.r * 0.3, q.z), h1 = field.heightAt(q.x + q.r * 0.3 + WORLD_P, q.z);
    expect(Math.abs(h0 - h1)).toBeLessThan(1e-6);
  }, T);
  test('places.big = 0: no big place anywhere; every ordinary place that stays is the same, the others lie inside a big footprint; back again the same', () => {
    const field = make();
    const on = scan(field, [...ISL, 'iceberg'], 3500), bigs = on.filter((q) => q.f.big);
    expect(bigs.length).toBeGreaterThan(0);
    setSetting('places.big', 0);
    try {
      const off = scan(field, [...ISL, 'iceberg'], 3500);
      expect(off.filter((q) => q.f.big).length).toBe(0);
      const offIds = new Set(off.map((q) => q.id));
      for (const q of on) if (!q.f.big) expect(offIds.has(q.id)).toBe(true);   // an ordinary place of the default world exists without big places too
      const onIds = new Set(on.map((q) => q.id));
      for (const q of off) if (!onIds.has(q.id)) expect(bigs.some((b) => Math.hypot(b.x - q.x, b.z - q.z) < (b.f.R || b.r) + q.r + 400)).toBe(true);   // what went is inside a big place's reach
      const q0 = bigs.find((b) => b.type !== 'iceberg');
      // the world far from every big place is bit-identical: heights on a transect that stays clear
      const h = []; for (let i = 0; i < 40; i++) h.push(field.heightAt(q0.x + 4000 + i * 13, q0.z + 4000));
      setSetting('places.big', BK);
      const h2 = []; for (let i = 0; i < 40; i++) h2.push(field.heightAt(q0.x + 4000 + i * 13, q0.z + 4000));
      if (!bigs.some((b) => Math.hypot(b.x - q0.x - 4000, b.z - q0.z - 4000) < 1500)) expect(h2).toEqual(h);
    } finally { setSetting('places.big', BK); }
    expect(sig(scan(field, [...ISL, 'iceberg'], 3500))).toBe(sig(on));
  }, T);
});

describe('big places: the scan radius', () => {
  const field = make();
  const big = scan(field, [...ISL, 'iceberg'], 4500).filter((q) => q.f.big);
  test('featuresNear finds a big place from every point of its footprint (radius 0 and 40), at every bearing', () => {
    expect(big.length).toBeGreaterThan(2);
    for (const q of big) {
      for (let k = 0; k < 24; k++) {
        const a = k * 0.2618, u = k % 3 === 0 ? 0.97 : k % 3 === 1 ? 0.6 : 0.2;
        const x = q.x + Math.cos(a) * q.r * u, z = q.z + Math.sin(a) * q.r * u;
        expect(field.featuresNear(x, z, 0).some((p) => p.id === q.id)).toBe(true);
        expect(field.featuresNear(x + Math.cos(a) * (q.r * (1 - u) + 39), z + Math.sin(a) * (q.r * (1 - u) + 39), 40).some((p) => p.id === q.id)).toBe(true);
      }
    }
  }, T);
  test('transects across the world: no big place is missed by a one-cell-wide query walk (radius 100, every 128 m) when its footprint is crossed', () => {
    for (const q of big.slice(0, 4)) {
      let hit = 0, need = 0;
      for (let x = q.x - q.r - 300; x <= q.x + q.r + 300; x += 128) {
        const d = Math.abs(x - q.x); if (d > q.r - 5) continue;
        need++; if (field.featuresNear(x, q.z, 100).some((p) => p.id === q.id)) hit++;
      }
      expect(hit).toBe(need);
    }
  }, T);
  test('a wide query reaches big places far outside the block (radius 2.2 km, 5 km)', () => {
    const q = big.find((p) => p.type !== 'iceberg');
    for (const R of [2200, 5000]) {
      const x = q.x + q.r + R - 20, z = q.z;
      expect(field.featuresNear(x, z, R).some((p) => p.id === q.id)).toBe(true);
    }
  }, T);
  test('findFeature, islandAt and heightAt see the same island from the sea side of its skirt', () => {
    for (const q of big.filter((p) => p.type !== 'iceberg')) {
      const x = q.x + q.f.R * 0.9, z = q.z + 0.1;
      expect(field.places.islandAt(x, z)?.id).toBe(q.id);
      const found = field.findFeature(q.type, q.x + 3, q.z, 1500);   // (by centre, as before)
      expect(found && found.id).toBe(q.id);
    }
  }, T);
});

describe('big places: shore spots, icebergs, autopilot', () => {
  const field = make();
  const bigI = scan(field, ISL, 4500).filter((q) => q.f.big), bigB = scan(field, ['iceberg'], 4500).filter((q) => q.f.big);
  test('a big island has more haul-out spots than an ordinary one can have (14), computed once and cached', () => {
    const q = bigI.find((p) => p.type === 'volisland' || p.type === 'islet');
    for (let z = -q.f.R; z <= q.f.R; z += 40) for (let x = -q.f.R; x <= q.f.R; x += 40) field.heightAt(q.x + x, q.z + z);   // (the terrain lists of the island's cells are made)
    const t0 = performance.now(), s = shoreSpots(field, q.f, 'rock'), t1 = performance.now(), s2 = shoreSpots(field, q.f, 'rock');
    expect(s).toBe(s2); expect(s.length).toBeGreaterThan(14); expect(t1 - t0).toBeLessThan(1500);
    for (const p of s) expect(field.heightAt(p.x, p.z)).toBeGreaterThan(0.2);
  }, T);
  test('a big berg has far more ledge spots, all on dry ice, and its field is a solid body 150 m and more long', () => {
    const q = bigB[0], f = q.f;
    const sp = bergSpots(f, 2, 60);
    expect(sp.length).toBeGreaterThan(60);
    for (const p of sp.slice(0, 40)) { expect(p.y).toBeGreaterThan(0.3); expect(p.y).toBeLessThan(1.4); }
    expect(bergF(f, 0, f.h * 0.3, 0)).toBeLessThan(0); expect(bergF(f, f.a * 1.3 + 5, 0, 0)).toBeGreaterThan(0); expect(bergF(f, f.a * 0.8, -1, 0)).toBeLessThan(0.5 * f.q);
  }, T);
  test('the autopilot goes round a big island on its true footprint', () => {
    const q = bigI.find((p) => p.type === 'volisland') || bigI[0];
    const pl = new Planner({ heightAt: field.heightAt, featuresNear: field.featuresNear });
    const sx = q.x - q.f.R - 700, sz = q.z + 25, tx = q.x + q.f.R + 700, tz = q.z - 25;
    const p = pl.run(sx, sz, tx, tz);
    expect(p.status).toBe('done');
    expect(p.len).toBeLessThan(p.straight * 1.9);
    let md = 1e9, worst = -1e9;
    for (let i = 0; i + 3 < p.pts.length; i += 2) for (let t = 0; t <= 1; t += 0.05) {
      const x = p.pts[i] + (p.pts[i + 2] - p.pts[i]) * t, z = p.pts[i + 1] + (p.pts[i + 3] - p.pts[i + 1]) * t;
      md = Math.min(md, Math.hypot(x - q.x, z - q.z)); worst = Math.max(worst, field.heightAt(x, z));
    }
    expect(md).toBeGreaterThan(q.r + 20); expect(worst).toBeLessThan(-12);
  }, T);
});
