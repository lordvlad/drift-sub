// The route planner on real worlds (seeds 5, 1, 77): islands and shallows are avoided, routes cross the seam the short way, long routes work, time slices are short.   bun test tools/autopilot
import { describe, expect, test } from 'bun:test';

const store = new Map([['drift-lang', 'en']]);
globalThis.document ??= { documentElement: {} };
globalThis.navigator ??= { languages: ['en'] };
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
const nav = await import('../../src/nav.js');
const C = await import('../../src/climate.js');
const { createField } = await import('../../src/world.js');
const { Planner, toCanonical, unwrap, routeLength, PLAN } = await import('../../src/autopilot/route.js');
const { WORLD_P, HALF, frameShift, wrap } = await import('../../src/world-size.js');

const fields = {};
function worldOf(seed) {
  if (!fields[seed]) { nav.initNav(seed, false); C.initClimate(seed); const f = createField(seed); f.setProfile('lemon'); fields[seed] = { f, pl: new Planner({ heightAt: f.heightAt, featuresNear: f.featuresNear }) }; }
  return fields[seed];
}
const SOLID = ['bigreef', 'volcano', 'magma', 'cave', 'arch', 'wreck', 'garden', 'ruin', 'ruincity', 'iceberg', 'islet', 'volisland', 'cay', 'stacks', 'bridge', 'basalt', 'mushroom', 'terrace', 'mangrove'];

/** every 12 m along the route: the seabed and the distance to every solid place near it */
function audit(f, pts, relaxNear) {
  let worstH = -1e9, minGap = 1e9;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 12));
    for (let k = 0; k <= n; k++) {
      const x = ax + (bx - ax) * k / n, z = az + (bz - az) * k / n;
      if (Math.hypot(x - relaxNear[0], z - relaxNear[1]) < PLAN.relax + 5) continue;
      worstH = Math.max(worstH, f.heightAt(x, z));
      if (k % 4 === 0) for (const ft of f.featuresNear(x, z, 200)) if (SOLID.includes(ft.type)) minGap = Math.min(minGap, Math.hypot(ft.x - x, ft.z - z) - ft.r);
    }
  }
  return { worstH, minGap };
}
const target = (sx, tx) => tx + frameShift(tx, sx);

describe('islands and shallows', () => {
  for (const seed of [5, 1, 77]) {
    test(`seed ${seed}: a route chosen straight through an island goes round it, in water deep enough and clear of every solid place`, () => {
      const { f, pl } = worldOf(seed);
      const isl = f.findFeature(['volisland', 'cay', 'islet'], 0, 0, 14000); expect(isl).not.toBe(null);
      const sx = isl.x - 1700, sz = isl.z + 30, tx = isl.x + 1700, tz = isl.z - 20;
      const p = pl.run(sx, sz, tx, tz);
      expect(p.status).toBe('done');
      expect(p.len).toBeLessThan(p.straight * 1.25);
      expect(p.len).toBeGreaterThan(p.straight * 0.999);
      let md = 1e9; for (let i = 0; i + 3 < p.pts.length; i += 2) for (let t = 0; t <= 1; t += 0.02) md = Math.min(md, Math.hypot(p.pts[i] + (p.pts[i + 2] - p.pts[i]) * t - isl.x, p.pts[i + 1] + (p.pts[i + 3] - p.pts[i + 1]) * t - isl.z));
      expect(md).toBeGreaterThan(isl.r + 20);
      const a = audit(f, p.pts, [sx, sz]);
      expect(a.worstH).toBeLessThan(-12); expect(a.minGap).toBeGreaterThan(3);
      expect(p.pts[0]).toBe(sx); expect(p.pts[p.pts.length - 2]).toBe(tx);
    }, 120000);
  }
  test('a target in the shallows or on land ends at the nearest safe point and says how far short', () => {
    const { f, pl } = worldOf(5);
    const isl = f.findFeature(['volisland'], 0, 0, 14000);
    const p = pl.run(isl.x - 1500, isl.z, isl.x, isl.z);   // the island's own centre: land
    expect(p.status).toBe('done'); expect(p.shortStop).toBeGreaterThan(isl.r * 0.5); expect(p.shortStop).toBeLessThan(isl.r + 400);
    const last = [p.pts[p.pts.length - 2], p.pts[p.pts.length - 1]];
    expect(f.heightAt(last[0], last[1])).toBeLessThan(-12);
    expect(Math.hypot(last[0] - isl.x, last[1] - isl.z)).toBeCloseTo(p.shortStop, 3);
  }, 60000);
  test('no way: a start that is walled in by avoid circles fails with a reason, nothing is left running', () => {
    const { pl } = worldOf(5);
    const ring = []; for (let a = 0; a < 6.283; a += 0.12) ring.push([Math.cos(a) * 400, Math.sin(a) * 400, 90]);
    const p = pl.run(0, 0, 3000, 1000, ring);
    expect(p.status).toBe('fail'); expect(p.reason).toBe('blocked'); expect(pl.running).toBe(false);
  }, 60000);
  test('a closed spot (avoid circle) is respected by a new plan from the middle of the old one', () => {
    const { pl } = worldOf(5);
    const a = pl.run(0, 0, 4000, 0);
    const mid = [a.pts[Math.floor(a.pts.length / 4) * 2], a.pts[Math.floor(a.pts.length / 4) * 2 + 1]];
    const b = pl.run(0, 0, 4000, 0, [[mid[0], mid[1], 300]]);
    expect(b.status).toBe('done');
    for (let i = 0; i + 3 < b.pts.length; i += 2) for (let t = 0; t <= 1; t += 0.02) expect(Math.hypot(b.pts[i] + (b.pts[i + 2] - b.pts[i]) * t - mid[0], b.pts[i + 1] + (b.pts[i + 3] - b.pts[i + 1]) * t - mid[1])).toBeGreaterThan(299);
  }, 60000);
});

describe('after a contact', () => {
  test('the sub stands inside the avoid circle with the column 6 m ahead: the new route still gets out of it, on legs that stay 18 m clear of the column', () => {
    const { pl } = worldOf(5);
    const col = [0, 6], p = pl.run(0, 0, 0, 3000, [[col[0], col[1], 40, 18]]);
    expect(p.status).toBe('done');
    for (let i = 0; i + 3 < p.pts.length; i += 2) {
      const ax = p.pts[i], az = p.pts[i + 1], dx = p.pts[i + 2] - ax, dz = p.pts[i + 3] - az, L2 = dx * dx + dz * dz, t = Math.min(1, Math.max(0, ((col[0] - ax) * dx + (col[1] - az) * dz) / L2));
      if (t > 0) expect(Math.hypot(ax + dx * t - col[0], az + dz * t - col[1])).toBeGreaterThan(18);   // (the first leg starts 6 m from the column and moves away from it)
    }
    expect(p.len).toBeLessThan(3200);
  }, 60000);
});

describe('the round world', () => {
  test('across the x seam the short way (2.6 km, not 77 km), canonical storage round trip', () => {
    const { f, pl } = worldOf(5);
    const sx = HALF - 1200, sz = 300, ct = [-HALF + 1400, 700];
    const tx = target(sx, ct[0]), tz = ct[1] + frameShift(ct[1], sz);
    expect(tx).toBeGreaterThan(HALF);
    const p = pl.run(sx, sz, tx, tz);
    expect(p.status).toBe('done'); expect(p.len).toBeLessThan(2900 * 1.25);
    const can = toCanonical(p.pts); expect(can.every((v) => v >= -HALF && v < HALF)).toBe(true);
    const back = unwrap(can, sx, sz, 0);
    for (let i = 0; i < back.length; i++) expect(Math.abs(back[i] - p.pts[i])).toBeLessThan(0.11);
    expect(Math.abs(routeLength(back) - p.len)).toBeLessThan(1);
    // the same route seen from a lap away
    const far = unwrap(can, sx + 2 * WORLD_P, sz - WORLD_P, 0); expect(Math.abs(far[0] - (sx + 2 * WORLD_P))).toBeLessThan(0.11);
    expect(audit(f, p.pts, [sx, sz]).worstH).toBeLessThan(-12);
  }, 120000);
  test('across the z seam and the corner of the map (both axes at once)', () => {
    const { pl } = worldOf(5);
    for (const [sx, sz, cx, cz] of [[300, HALF - 900, 500, -HALF + 1100], [HALF - 700, HALF - 800, -HALF + 900, -HALF + 700], [-HALF + 600, -HALF + 500, HALF - 900, HALF - 1000]]) {
      const tx = target(sx, cx), tz = target(sz, cz);
      const p = pl.run(sx, sz, tx, tz); expect(p.status).toBe('done');
      expect(p.straight).toBeLessThan(3500); expect(p.len).toBeLessThan(p.straight * 1.3 + 200);
    }
  }, 120000);
  test('long routes: 40 km across the sea work within the expansion budget and stay close to the straight line', () => {
    const { pl } = worldOf(5);
    const p = pl.run(-18000, -9000, 21000, 8000);
    expect(p.status).toBe('done'); expect(p.straight).toBeGreaterThan(40000);
    expect(p.len).toBeLessThan(p.straight * 1.25); expect(p.expansions).toBeLessThan(PLAN.maxExp);
    expect(p.pts.length).toBeLessThan(400);   // string pulled: a route of a few dozen vertices, not a staircase
  }, 240000);
});

describe('time slices', () => {
  test('slices follow the budget: once the world cells are generated (warm) every slice is a few ms; a cold 256 m place cell of the world generator (up to ~100 ms, paid once, the terrain would pay it too) is the only thing that is longer', () => {
    const { f, pl } = worldOf(1);
    const slices = (x0, z0, x1, z1) => { pl.begin(x0, z0, x1, z1); const ts = []; while (pl.running) { const t0 = performance.now(); pl.step(3); ts.push(performance.now() - t0); } return ts.sort((a, b) => a - b); };
    const cold = slices(3000, 3000, 14000, -2000), cpuCold = pl.plan.ms;
    slices(3000, 3000, 14000, -2000);   // (a second pass: the planner may reach cells the first one never did; they are made here)
    const warm = slices(3000, 3000, 14000, -2000);   // the same corridor again: every cell of the world is generated by now
    expect(pl.plan.status).toBe('done'); expect(warm.length).toBeGreaterThan(2);
    expect(warm[Math.floor(warm.length * 0.75)]).toBeLessThan(12); expect(warm[warm.length - 1]).toBeLessThan(150); expect(warm[warm.length >> 1]).toBeLessThan(4.5);   // (the upper quartile, not the single worst slice: the planner may still reach a place cell that was never made, up to ~100 ms)
    expect(pl.plan.ms).toBeLessThan(cpuCold);
    if (process.env.AP_REPORT) console.log(JSON.stringify({ coldSlices: cold.length, coldMedianMs: +cold[cold.length >> 1].toFixed(1), coldWorstMs: +cold[cold.length - 1].toFixed(1), coldCpuMs: +cpuCold.toFixed(0), warmSlices: warm.length, warmWorstMs: +warm[warm.length - 1].toFixed(1), warmCpuMs: +pl.plan.ms.toFixed(0), expansions: pl.plan.expansions, touched: pl.plan.touched, len: Math.round(pl.plan.len), straight: Math.round(pl.plan.straight) }));
  }, 120000);
  test('the same plan twice gives the same route (deterministic), and a finished planner can release its tables', () => {
    const { pl } = worldOf(5);
    const a = Array.from(pl.run(0, 0, 6000, 2000).pts), b = Array.from(pl.run(0, 0, 6000, 2000).pts);
    expect(b).toEqual(a);
    pl.release(); expect(pl.run(0, 0, 1000, 500).status).toBe('done');
  }, 60000);
});
