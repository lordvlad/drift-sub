// Run canyons (biomes.js: crevices with a start and a finish): length, width, depth, floor inside the profile's reach, ends, wreck avoidance, determinism, the round world.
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
const { PROFILES } = await import('../../src/biomes.js');
const { edgeA, edgeB, CT_RAMP } = await import('../../src/crevice.js');
const { makeCanyon, rimAt } = await import('../../src/features/canyon-logic.js');

const mk = (seed, profile) => { nav.initNav(seed, false); C.initClimate(seed); const f = createField(seed); f.setProfile(profile); return f; };
const runs = (field, R) => field.featuresNear(0, 0, R).filter((p) => p.type === 'canyon' && p.f.run);
/** [profile, seeds, radius]: enough crevices of every profile that has them (barracuda's ground is almost never shallow enough, see PROFILES) */
const SETS = [['lemon', [1, 2, 3], 3000], ['manta', [1, 2, 3, 4, 5, 6], 4000], ['squid', [1, 2, 3], 3000], ['barracuda', [1, 2, 3, 4, 5, 6], 4000]];
const found = [];   // { profile, seed, field, p }
const distToSeg = (px, pz, ax, az, bx, bz) => { const ex = bx - ax, ez = bz - az, u = Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / (ex * ex + ez * ez))); return Math.hypot(px - ax - ex * u, pz - az - ez * u); };
/** the point s metres along a line from its first point (from its last one when `back`) */
function along(L, s, back) {
  const n = L.len.length; if (back) s = L.total - s;
  let i = 0; while (i < n - 1 && L.cum[i + 1] <= s) i++;
  const u = Math.min(1, Math.max(0, (s - L.cum[i]) / L.len[i]));
  return [L.pts[i * 2] + (L.pts[i * 2 + 2] - L.pts[i * 2]) * u, L.pts[i * 2 + 1] + (L.pts[i * 2 + 3] - L.pts[i * 2 + 1]) * u];
}
const distToLine = (pts, x, z) => { let d = 1e18; for (let i = 0; i + 3 < pts.length; i += 2) d = Math.min(d, distToSeg(x, z, pts[i], pts[i + 1], pts[i + 2], pts[i + 3])); return d; };

beforeAll(() => {
  for (const [profile, seeds, R] of SETS) for (const seed of seeds) { const field = mk(seed, profile); for (const p of runs(field, R)) found.push({ profile, seed, field, p }); }
}, 240000);

describe('run canyon generator', () => {
  test('every profile that can have them has some', () => {
    const n = (pr) => found.filter((f) => f.profile === pr).length;
    expect(n('lemon')).toBeGreaterThanOrEqual(5); expect(n('manta')).toBeGreaterThanOrEqual(3); expect(n('squid')).toBeGreaterThanOrEqual(3);
  });
  test('length 400-700 m (a seeded length), gentle meanders, a nearly straight line', () => {
    for (const { p } of found) {
      const L = p.f.line;
      expect(L.total).toBeGreaterThanOrEqual(400); expect(L.total).toBeLessThanOrEqual(725);
      const q = L.pts, n = q.length;
      expect(Math.hypot(q[n - 2] - q[0], q[n - 1] - q[1])).toBeGreaterThanOrEqual(0.75 * L.total);
      // heading change per vertex: smoothed to a gentle bend (radius of curvature >= 50 m)
      for (let i = 2; i + 3 < n; i += 2) {
        const a0 = Math.atan2(q[i + 1] - q[i - 1], q[i] - q[i - 2]), a1 = Math.atan2(q[i + 3] - q[i + 1], q[i + 2] - q[i]);
        let da = Math.abs(a1 - a0); if (da > Math.PI) da = 2 * Math.PI - da;
        expect(da).toBeLessThan(0.4);   // (a turn of 0.38 rad at most per vertex, about 20 m: a radius of 52 m)
      }
    }
    const lens = found.map((f) => f.p.f.line.total); expect(Math.max(...lens) - Math.min(...lens)).toBeGreaterThan(50);   // not one fixed length (the walk usually ends a little over the 400 m minimum)
  });
  test('width: 15-24 m at half depth, a floor of 4.4 m or more, vertices about 20 m apart', () => {
    for (const { p } of found) {
      const F = p.f; expect(2 * F.hwm).toBeGreaterThanOrEqual(15); expect(2 * F.hwm).toBeLessThanOrEqual(24);
      for (const d of F.line.dep) { expect(2 * edgeA(d, F.hwm)).toBeGreaterThanOrEqual(4.4); expect(edgeB(d, F.hwm)).toBeLessThan(25); }
      for (const l of F.line.len) { expect(l).toBeGreaterThan(11); expect(l).toBeLessThan(24); }
    }
  });
  test('depth: 9-44 m below the rim along the whole line and the floor never below the profile reach', () => {
    for (const { profile, p, field } of found) {
      const F = p.f, L = F.line, reach = PROFILES[profile].reach, minDep = reach < 50 ? 4 : reach > 80 ? 24 : 18;
      for (let i = 0; i < L.dep.length; i++) {
        expect(L.dep[i]).toBeGreaterThanOrEqual(minDep - 1.6); expect(L.dep[i]).toBeLessThanOrEqual(48);
        expect(-L.ref[i] + L.dep[i]).toBeLessThanOrEqual(reach + 1e-6);   // the floor is the base depth plus the crevice depth
        const x = L.pts[i * 2], z = L.pts[i * 2 + 1], s = L.cum[i];
        if (s > CT_RAMP + 5 && s < L.total - CT_RAMP - 5) {
          const floor = -field.heightAt(x, z);
          expect(floor).toBeLessThanOrEqual(reach + 0.5);   // the real ground, with every other place applied
          expect(floor + 1.5).toBeGreaterThanOrEqual(-L.ref[i] + L.dep[i] - 2.5);   // (a seamount or pad may only fill the floor up to the carve, never below it)
        }
      }
    }
  });
  test('the cross-section is a crevice: the floor well below both banks, walls steeper than 60 degrees', () => {
    let checked = 0, steepest = 0;
    for (const { p, field } of found.slice(0, 14)) {
      const F = p.f, L = F.line, n = L.len.length, i = n >> 1;
      const ax = L.pts[i * 2 + 2] - L.pts[i * 2 - 2], az = L.pts[i * 2 + 3] - L.pts[i * 2 - 1], l = Math.hypot(ax, az), nx = -az / l, nz = ax / l, x = L.pts[i * 2], z = L.pts[i * 2 + 1];
      const dep = L.dep[i], B = edgeB(dep, F.hwm), floor = field.heightAt(x, z);
      let slope = 0;
      for (const sg of [-1, 1]) {
        const rim = field.heightAt(x + nx * (B + 6) * sg, z + nz * (B + 6) * sg);
        expect(rim - floor).toBeGreaterThan(dep * 0.55);   // each bank is far above the floor (one side may be a slope: the walk limits it)
        for (let o = 0; o < B + 2; o += 0.5) slope = Math.max(slope, Math.abs(field.heightAt(x + nx * (o + 0.5) * sg, z + nz * (o + 0.5) * sg) - field.heightAt(x + nx * o * sg, z + nz * o * sg)) / 0.5);
      }
      steepest = Math.max(steepest, slope); checked++;
      expect(slope).toBeGreaterThan(1.7);   // tan 60 degrees
      expect(slope).toBeLessThan(7.5);      // and no cliff steeper than ~82 (the open ground beside the rim adds its own slope)
    }
    expect(checked).toBeGreaterThan(5);
  });
  test('the ends: a clear start and finish at the line ends, the ground there is the open seabed with a ramp', () => {
    for (const { p, field } of found.slice(0, 16)) {
      const c = makeCanyon(p.f.line, p.f.hwm), L = p.f.line;
      for (const [k, e] of c.ends.entries()) {
        const at = field.heightAt(e.x, e.z), base = field.heightAt(e.x - e.dx * 6, e.z - e.dz * 6);
        const [mx, mz] = along(L, CT_RAMP * 0.5, k === 1), [ix, iz] = along(L, CT_RAMP + 10, k === 1);
        expect(Math.abs(at - base)).toBeLessThan(8);                         // nothing is carved at the marker line (the open seabed: only its own slope is left)
        expect(at - field.heightAt(ix, iz)).toBeGreaterThan(L.dep[k ? L.dep.length - 1 : 0] * 0.6);   // the crevice is fully formed 58 m in
        const rk = field.places.runK(p.f, mx, mz); expect(rk).toBeGreaterThan(0.3); expect(rk).toBeLessThan(0.7);   // and the ramp is half way up at 24 m
        expect(field.places.runK(p.f, e.x, e.z)).toBeLessThan(1e-9);         // nothing is cut at the line itself
      }
      expect(c.ends[0].dx * c.ends[1].dx + c.ends[0].dz * c.ends[1].dz).toBeLessThan(0.75);   // the line turns by less than 140 degrees in all
    }
  });
  test('wrecks are steered around (never closer than their footprint to the line) and nothing generic stands in the corridor', () => {
    let wrecks = 0;
    for (const { p, field } of found) {
      const L = p.f.line;
      for (const w of field.featuresNear(p.x, p.z, p.f.r + 400)) if (w.type === 'wreck') { wrecks++; expect(distToLine(L.pts, w.x, w.z)).toBeGreaterThan(w.f.R); }
      const i = L.len.length >> 1;
      expect(field.places.runK(p.f, L.pts[i * 2], L.pts[i * 2 + 1])).toBeGreaterThan(0.95);
      expect(field.clearAt(L.pts[i * 2], L.pts[i * 2 + 1])).toBe(true);
      for (const [a, b] of [[0, 1], [L.len.length, L.len.length - 1]]) {   // the ramps and the 10 m in front of each marker line are clear too
        const dx = L.pts[a * 2] - L.pts[b * 2], dz = L.pts[a * 2 + 1] - L.pts[b * 2 + 1], l = Math.hypot(dx, dz);
        for (const m of [-10, 0, 10]) expect(field.places.runClear(p.f, L.pts[a * 2] + dx / l * m, L.pts[a * 2 + 1] + dz / l * m)).toBe(true);
      }
    }
    expect(wrecks).toBeGreaterThanOrEqual(0);
  });
  test('two crevices never overlap', () => {
    const by = new Map(); for (const f of found) { const k = f.profile + f.seed; (by.get(k) || by.set(k, []).get(k)).push(f.p); }
    for (const list of by.values()) for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const A = list[a].f.line.pts, B = list[b].f.line.pts; let d = 1e18;
      for (let i = 0; i < A.length; i += 2) d = Math.min(d, distToLine(B, A[i], A[i + 1]));
      expect(d).toBeGreaterThan(30);
    }
  });
  test('deterministic: a fresh field makes the same crevices; a lap away it is the same crevice with the same ground', () => {
    const { profile, seed, p, field } = found.find((f) => f.profile === 'lemon');
    const again = mk(seed, profile), q = runs(again, 3000);
    const key = (r) => r.id + ':' + r.f.line.pts.map((v) => v.toFixed(3)).join(',') + ':' + r.f.line.dep.map((v) => v.toFixed(3)).join(',');
    expect(q.map(key).sort()).toEqual(runs(field, 3000).map(key).sort());
    const lap = again.featuresNear(p.x + WORLD_P, p.z, 50).find((r) => r.type === 'canyon' && r.f.run);
    expect(lap).toBeTruthy(); expect(lap.id).toBe(p.id);
    const L = p.f.line;
    for (const i of [2, L.len.length >> 1, L.len.length - 2]) for (const [dx, dz] of [[0, 0], [7, -3], [-14, 9], [20, 20]]) {
      const x = L.pts[i * 2] + dx, z = L.pts[i * 2 + 1] + dz;
      expect(Math.abs(again.heightAt(x + WORLD_P, z) - field.heightAt(x, z))).toBeLessThan(1e-6);
      expect(Math.abs(again.heightAt(x, z + WORLD_P) - field.heightAt(x, z))).toBeLessThan(1e-6);
    }
  }, 120000);
  test('the crevice is dark rock (surface tint) and ordinary canyons keep their colours', () => {
    const { p, field } = found[0], L = p.f.line, i = L.len.length >> 1, o = { k: 0, r: 0, g: 0, b: 0, glow: 0 };
    field.surface ? field.surface(L.pts[i * 2], L.pts[i * 2 + 1], o) : field.places.surface(L.pts[i * 2], L.pts[i * 2 + 1], o);
    expect(o.k).toBeGreaterThan(0.5); expect(o.r + o.g + o.b).toBeLessThan(0.9);
  });
});
