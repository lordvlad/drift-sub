import { describe, expect, test } from 'bun:test';
import { SpawnPlan, NCELL, CELL, FAST } from '../../src/spawnplan.js';
import { WORLD_P, HALF, wrap } from '../../src/world-size.js';

const T = 1.7e9;   // a fixed clock (s)
const make = (seed = 5) => {
  const plan = new SpawnPlan(seed, () => T);
  const a = plan.define('t.cell', { dens: 900, cap: 3, minD: 0, maxD: 150 });
  const b = plan.define('t.fast', { dens: 300, win: FAST, cap: 2, minD: 20, maxD: 150, test: (s, rng) => rng() < 0.6 });
  return { plan, a, b };
};
const sub = (x, z) => ({ pos: { x, z } });
/** every site a sub at (x, z) can claim from def d: [{ sid, x, z, r0 (first number of its stream) }] */
function drain(plan, d, x, z, rate = 3) {
  const s = sub(x, z), out = [];
  for (let s1; (s1 = plan.claim(d, s, rate));) out.push({ sid: s1.sid, x: s1.x, z: s1.z, r0: s1.rng ? s1.rng() : plan.rngOf(s1)() });
  return out;
}
const byId = (l) => new Map(l.map((s) => [s.sid, s]));

describe('spawn plan on the torus', () => {
  test('128 m cells divide the world', () => {
    expect(NCELL * CELL).toBe(WORLD_P);
  });

  for (const [name, dx, dz] of [['x', WORLD_P, 0], ['z', 0, WORLD_P], ['x and z', WORLD_P, WORLD_P], ['-x', -WORLD_P, 0], ['two laps', 2 * WORLD_P, -WORLD_P]]) {
    test(`the same sites one lap away (${name}), near the seam`, () => {
      for (const [x0, z0] of [[HALF - 60, 0], [0, HALF - 40], [HALF - 30, HALF - 90], [-HALF + 20, -HALF + 70], [10, 10]]) {
        for (const key of ['a', 'b']) {
          const A = make(), B = make();
          const l0 = drain(A.plan, A[key], x0, z0), l1 = drain(B.plan, B[key], x0 + dx, z0 + dz);
          expect(l0.length).toBeGreaterThan(8);
          expect(l1.map((s) => s.sid)).toEqual(l0.map((s) => s.sid));   // same canonical ids in the same order
          expect(new Set(l0.map((s) => s.sid)).size).toBe(l0.length);    // no duplicates
          const m = byId(l1);
          for (const s of l0) {
            const q = m.get(s.sid);
            expect(Math.abs(q.x - dx - s.x)).toBeLessThan(1e-6);
            expect(Math.abs(q.z - dz - s.z)).toBeLessThan(1e-6);
            expect(q.r0).toBe(s.r0);   // the same animal: the same stream
          }
        }
      }
    });
  }

  test('sites come back in the frame of the claiming sub', () => {
    const { plan, a } = make(), x0 = HALF - 60, z0 = 0, l = drain(plan, a, x0, z0);
    for (const s of l) expect(Math.hypot(s.x - x0, s.z - z0)).toBeLessThanOrEqual(150 + 1e-6);
    expect(l.some((s) => s.x > HALF)).toBe(true);   // sites beyond the seam carry frame coordinates past +HALF
    expect(l.some((s) => s.x < HALF)).toBe(true);
    const c = drain(make().plan, make().a, x0 + 3 * WORLD_P, z0 + 5 * WORLD_P);
    expect(c.every((s) => Math.hypot(s.x - x0 - 3 * WORLD_P, s.z - z0 - 5 * WORLD_P) <= 150 + 1e-6)).toBe(true);
  });

  test('the claimed state is shared by every frame copy', () => {
    const { plan, a, b } = make();
    for (const d of [a, b]) {
      const first = drain(plan, d, HALF - 60, 10);
      expect(first.length).toBeGreaterThan(10);
      expect(drain(plan, d, HALF - 60, 10)).toEqual([]);                        // claimed once
      expect(drain(plan, d, HALF - 60 + WORLD_P, 10)).toEqual([]);              // the copy one lap east: nothing again
      expect(drain(plan, d, HALF - 60, 10 - WORLD_P)).toEqual([]);              // one lap north
      expect(drain(plan, d, HALF - 60 - 2 * WORLD_P, 10 + WORLD_P)).toEqual([]);
    }
  });

  test('a site claimed in one frame and vacated can be claimed in another', () => {
    const { plan, a } = make();
    const s0 = plan.claim(a, sub(HALF - 60, 0), 3);
    expect(s0).not.toBe(null);
    const sid = s0.sid, wx = wrap(s0.x);
    plan.vacate(s0);
    // claim again from one lap east: the vacated site is fresh, in the new frame
    let found = null;
    for (let q; (q = plan.claim(a, sub(HALF - 60 + WORLD_P, 0), 3));) if (q.sid === sid + ':g1') found = q;
    expect(found).not.toBe(null);
    expect(Math.abs(wrap(found.x) - wx)).toBeLessThan(1e-6);
    expect(found.x).toBeGreaterThan(WORLD_P / 2);
  });

  test('follow and sweep: an animal at the frame of its site (or a lap away) still counts as at the site', () => {
    const { plan, a } = make();
    const s = plan.claim(a, sub(HALF - 60, 0), 3), o = { active: true, sid: s.sid, pos: { x: s.x + WORLD_P, z: s.z } };   // the animal is in the copy one lap away
    plan.follow(s, o);
    plan.sweep(1.5);
    expect(s.st).toBe(1);                // still used: it has not left the site
    o.pos.x += 100; plan.sweep(1.5);     // 100 m away from the site now (the short way round)
    expect(s.st).toBe(0);                // vacated
    expect(s.sid.endsWith(':g1')).toBe(true);
  });

  test('sitesNear lists the same sites in any lap', () => {
    const { plan } = make(), { plan: p2 } = make();
    const l0 = plan.sitesNear(HALF - 60, 30, 120), l1 = p2.sitesNear(HALF - 60 + WORLD_P, 30 - WORLD_P, 120);
    expect(l0.length).toBeGreaterThan(8);
    expect(l1.map((s) => s.id)).toEqual(l0.map((s) => s.id));
    for (let i = 0; i < l0.length; i++) { expect(Math.abs(l1[i].x - WORLD_P - l0[i].x)).toBeLessThan(1e-6); expect(Math.abs(l1[i].z + WORLD_P - l0[i].z)).toBeLessThan(1e-6); }
  });

  test('time windows are per canonical cell: another window gives other sites in every lap', () => {
    let t = T;
    const plan = new SpawnPlan(5, () => t), d = plan.define('t.w', { dens: 900, minD: 0, maxD: 150 });
    const w0 = drain(plan, d, 100, 100).map((s) => s.sid);
    t += 2000;
    const w1 = drain(plan, d, 100 + WORLD_P, 100).map((s) => s.sid);
    expect(w1.length).toBeGreaterThan(10);
    expect(w1.some((id) => w0.includes(id))).toBe(false);
  });

  test('entity sites are shared and keyed by canonical ids', () => {
    const { plan, a } = make();
    const e = plan.entity(a, 1234, 2);
    expect(plan.entity(a, 1234, 2)).toBe(e);
    plan.use(e);
    expect(plan.admit(plan.entity(a, 1234, 2), 3)).toBe(false);
  });

  test('cost of the canonical lookup in claim()', () => {
    // a claim that finds nothing walks the whole ring of cells: the cost that matters (every scan of every slot, twice a second)
    const run = (x0) => {
      const plan = new SpawnPlan(5, () => T), d = plan.define('t.p', { dens: 2, minD: 90, maxD: 140 }), s = sub(x0, 0);
      for (let k = 0; k < 300; k++) { s.pos.x = x0 + k * 3; plan.claim(d, s, 3); }   // warm (cells made, sites claimed)
      const t0 = performance.now();
      for (let k = 0; k < 1000; k++) { s.pos.x = x0 + (k % 100) * 0.3; s.pos.z = (k % 13) * 0.3; plan.claim(d, s, 0.001 + (k & 1) * 1e-9); }   // thinned away: nothing but the walk
      return performance.now() - t0;
    };
    const mid = run(1000), seam = run(HALF - 60), lap = run(HALF - 60 + 40 * WORLD_P);
    console.log(`claim walk: ${mid.toFixed(1)} ms / 1000 mid world, ${seam.toFixed(1)} at the seam, ${lap.toFixed(1)} forty laps out`);
    expect(seam).toBeLessThan(500);
  });
});
