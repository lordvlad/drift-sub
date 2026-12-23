// The fitted hulls of the shipped models (src/subs.js, hull.js fitHull): how much of each model sticks out of its capsule(s) and by how far.   bun test tools/hull   (HULL_REPORT=1 prints the table)
import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';

globalThis.window = globalThis; globalThis.document = { createElement: () => ({ getContext: () => null, style: {} }), documentElement: {} }; globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.navigator ??= { languages: ['en'] };
const { createSubModel, createMiniModel, SUB_TYPES } = await import('../../src/subs.js');
const { Hull } = await import('../../src/hull.js');

/** vertices (model space) of the solid meshes: what fitHull measures */
function solid(group) {
  group.updateMatrixWorld(true); const inv = group.matrixWorld.clone().invert(), m = new THREE.Matrix4(), v = new THREE.Vector3(), out = [];
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.material.transparent || o.material.isMeshBasicMaterial) return;
    m.multiplyMatrices(inv, o.matrixWorld); const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m); out.push(v.x, v.y, v.z); }
  });
  return Float32Array.from(out);
}
/** distance of every vertex beyond the capsules (0 = inside), sorted */
function misses(vs, caps) {
  const out = new Float64Array(vs.length / 3);
  for (let i = 0; i < out.length; i++) {
    let best = 1e9;
    for (const [ax, ay, az, bx, by, bz, r] of caps) {
      const dx = bx - ax, dy = by - ay, dz = bz - az, l2 = dx * dx + dy * dy + dz * dz, x = vs[i * 3] - ax, y = vs[i * 3 + 1] - ay, z = vs[i * 3 + 2] - az;
      const t = l2 > 0 ? Math.max(0, Math.min(1, (x * dx + y * dy + z * dz) / l2)) : 0;
      best = Math.min(best, Math.hypot(x - dx * t, y - dy * t, z - dz * t) - r);
    }
    out[i] = Math.max(0, best);
  }
  return out.sort();
}
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(p / 100 * a.length))];
const boxOf = (vs) => { const b = new THREE.Box3(); const v = new THREE.Vector3(); for (let i = 0; i < vs.length; i += 3) b.expandByPoint(v.set(vs[i], vs[i + 1], vs[i + 2])); return b; };
/** share of a box that a union of capsules fills (Monte Carlo, fixed seed) */
function fill(caps, b, n = 40000) {
  let s = 99, hit = 0; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296, sz = b.getSize(new THREE.Vector3());
  for (let i = 0; i < n; i++) {
    const x = b.min.x + rnd() * sz.x, y = b.min.y + rnd() * sz.y, z = b.min.z + rnd() * sz.z;
    for (const [ax, ay, az, bx, by, bz, r] of caps) {
      const dx = bx - ax, dy = by - ay, dz = bz - az, l2 = dx * dx + dy * dy + dz * dz, px = x - ax, py = y - ay, pz = z - az, t = l2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / l2)) : 0;
      if (Math.hypot(px - dx * t, py - dy * t, pz - dz * t) < r) { hit++; break; }
    }
  }
  return hit / n;
}

const models = { ...Object.fromEntries(SUB_TYPES.map((t) => [t, createSubModel(t)])), mini: createMiniModel() };
const stats = {};
for (const [id, m] of Object.entries(models)) {
  const vs = solid(m.group), box = boxOf(vs), ms = misses(vs, m.hull.caps), size = box.getSize(new THREE.Vector3());
  stats[id] = { vs, box, size, share: ms.filter((x) => x > 1e-4).length / ms.length, p90: pct(ms, 90), p99: pct(ms, 99), p100: ms[ms.length - 1], vol: fill(m.hull.caps, box) };
}
if (process.env.HULL_REPORT) {
  for (const [id, m] of Object.entries(models)) {
    const s = stats[id], f = (x) => (x * 100).toFixed(1);
    console.log(`${id}: box ${s.size.x.toFixed(2)} x ${s.size.y.toFixed(2)} x ${s.size.z.toFixed(2)} m | ${m.hull.caps.map((c) => `capsule axis ${Math.hypot(c[3] - c[0], c[4] - c[1], c[5] - c[2]).toFixed(2)} r ${c[6].toFixed(2)}`).join(' + ')} | outside ${f(s.share)}% | miss cm p90 ${f(s.p90)} p99 ${f(s.p99)} p100 ${f(s.p100)} | capsule / box ${s.vol.toFixed(2)}`);
  }
}

describe('fitted hulls', () => {
  test('every model, the mini sub included, has a hull with its centre inside the capsules', () => {
    for (const m of Object.values(models)) {
      expect(m.hull).toBeInstanceOf(Hull); expect(m.hull.n).toBeGreaterThanOrEqual(1);
      expect(m.hull.reach(0, 1, 0) + m.hull.reach(0, -1, 0) + m.hull.reach(1, 0, 0) + m.hull.reach(0, 0, 1)).toBeGreaterThan(0);   // (reach is 0 only from outside the shape)
    }
  });
  test('the capsule follows the length: nose +z, radius between the half beam and half height, caps reach nose and tail', () => {
    for (const id of ['lemon', 'barracuda', 'squid', 'mini']) {
      const h = models[id].hull, s = stats[id], c = h.caps[0];
      expect(h.n).toBe(1); expect(c[0]).toBe(c[3]); expect(c[1]).toBe(c[4]);
      expect(c[2] + 0).toBeLessThanOrEqual(c[5]);
      expect(c[5] + c[6]).toBeCloseTo(s.box.max.z, 5); expect(c[2] - c[6]).toBeCloseTo(s.box.min.z, 5);
      expect(c[6]).toBeCloseTo((s.size.x + s.size.y) / 4, 5);
    }
  });
  test('nothing sticks out of a capsule by more than 35 cm, 99% by more than 30 cm; the mini by more than 6 cm', () => {
    for (const id of ['lemon', 'barracuda', 'squid']) { expect(stats[id].p100).toBeLessThan(0.35); expect(stats[id].p99).toBeLessThan(0.3); }
    expect(stats.mini.p100).toBeLessThan(0.06);
  });
  test('a capsule fills a sensible part of the model box (not a huge empty shell, not a sliver)', () => {
    for (const id of ['lemon', 'barracuda', 'squid', 'mini']) { expect(stats[id].vol).toBeGreaterThan(0.5); expect(stats[id].vol).toBeLessThan(0.8); }
  });
});

describe('the manta: one capsule or two', () => {
  const s = stats.manta, h = models.manta.hull, vs = s.vs, c0 = (r) => [[0, 0.07, s.box.min.z + r, 0, 0.07, Math.max(s.box.min.z + r, s.box.max.z - r), r]];
  test('no single capsule along the length fits: thin ones miss the wings by up to a metre, one that does not is a metre too fat above and below the wings', () => {
    expect(pct(misses(vs, c0(0.5)), 100)).toBeGreaterThan(0.8);   // slim body capsule: the wing tips are far outside
    const fat = 1.3, ms = misses(vs, c0(fat)); expect(pct(ms, 100)).toBeLessThan(0.35);   // wide enough for the wings ...
    expect(fat).toBeGreaterThan(2 * s.size.y);   // ... and then 1.3 m above and below a wing that is 0.63 m thick
  });
  test('the body capsule + the wing capsule hold every vertex within 25 cm (p99 within 20 cm) and stay close to the wing thickness', () => {
    expect(h.n).toBe(2); expect(s.p100).toBeLessThan(0.25); expect(s.p99).toBeLessThan(0.2);
    for (const c of h.caps) expect(c[6]).toBeLessThanOrEqual(0.55);   // at most ~25 cm above / below the wing surface
  });
});
