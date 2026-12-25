// fitCollider (src/templates.js): the collision sphere of a placed rock / coral head hugs the shape instead of bubbling above it.   bun test tools/hull
import { describe, expect, test } from 'bun:test';

globalThis.window = globalThis; globalThis.document = { createElement: () => ({ getContext: () => null, style: {} }), documentElement: {} }; globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.navigator ??= { languages: ['en'] };
const { fitCollider, FK } = await import('../../src/templates.js');
const { buildDecorTemplates } = await import('../../src/models/flora.js');
const T = buildDecorTemplates();

/** the template's vertices above the ground in world scale, relative to the ground at the origin: [x, u, z] */
function above(tpl, yo, gy, sx, sy, sz) {
  const out = [], P = tpl.pos;
  for (let i = 0; i < tpl.count * 3; i += 3) { const u = P[i + 1] * sy + yo - gy; if (u >= 0) out.push([P[i] * sx, u, P[i + 2] * sz]); }
  return out;
}
const fit = (k, tpl, yo, gy, sx, sy, sz) => { const l = []; fitCollider(l, k, tpl, 3, yo, -4, gy, sx, sy, sz); return { x: l[0], cy: l[1] - gy, z: l[2], r: l[3], k: l[4] }; };

describe('fitCollider', () => {
  test('rocks: the sphere meets the top, stays on the axis, hardness is passed through', () => {
    for (const tpl of T.rocks) for (const [s, sy, sz] of [[1.2, 1.2, 1.2], [2, 1.6, 2.4], [3, 3.6, 2.4], [6, 5, 6], [1.2 * 1.2, 0.75, 1.2 * 1.2]]) {
      const gy = 10, yo = gy - 0.22 * s, p = fit(1, tpl, yo, gy, s, sy, sz), pts = above(tpl, yo, gy, s, sy, sz);
      let top = 0, worst = 0; for (const [x, u, z] of pts) { top = Math.max(top, u); worst = Math.max(worst, Math.hypot(x, u - p.cy, z) - p.r); }
      expect(p.x).toBe(3); expect(p.z).toBe(-4); expect(p.k).toBe(1);
      expect(p.r).toBeLessThanOrEqual(1.04 * 1.5 * Math.max(s, sz) + 1e-9);
      expect(p.cy + p.r).toBeLessThan(top * 1.2 + 0.15); expect(p.cy + p.r).toBeGreaterThan(top * 0.8 - 0.15);   // the sphere's top is the rock's top (within 20% and 15 cm: no bubble above the stone)
      expect(worst).toBeLessThan(0.55 * p.r);   // the stone never sticks far out of its sphere (the worst vertex of a lumpy rock: median 0.2 r over the world's rocks)
    }
  });
  test('the old sphere (r 0.85 s, centre 0.2 s above the ground) was a bubble: its top stood far above the rock', () => {
    for (const tpl of T.rocks) { const s = 2, gy = 0, yo = -0.22 * s, top = Math.max(...above(tpl, yo, gy, s, s, s).map((v) => v[1])); expect(0.2 * s + 0.85 * s).toBeGreaterThan(top * 1.3); }
  });
  test('a coral dome (brain, star) is fitted too and keeps its hardness', () => {
    for (const k of [FK['brain-coral'], FK['star-coral']]) for (const tpl of T.flora[k]) {
      const s = 1.4, p = fit(0.6, tpl, 0, 0, s, s * 1.1, s), pts = above(tpl, 0, 0, s, s * 1.1, s), top = Math.max(...pts.map((v) => v[1]));
      expect(p.k).toBe(0.6); expect(p.cy + p.r).toBeLessThan(top * 1.25 + 0.05); expect(p.r).toBeLessThan(1.04 * 1.5 * s);
    }
  });
  test('a rock all but buried gets a small sphere on the ground, never NaN', () => {
    const l = []; fitCollider(l, 1, T.rocks[0], 0, -50, 0, 0, 1, 1, 1);
    expect(l.every(Number.isFinite)).toBe(true); expect(l[3]).toBeGreaterThan(0); expect(l[3]).toBeLessThan(1.5);
  });
  test('allocates nothing but the pushed numbers: the list grows by exactly one sphere', () => {
    const l = [9, 9, 9, 9, 9]; fitCollider(l, 1, T.rocks[1], 0, 0, 0, 0, 2, 2, 2); expect(l.length).toBe(10);
  });
});
