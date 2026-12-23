// Terrain.collide / weedContact with a hull (src/terrain.js, src/hull.js): a sphere-shaped hull behaves exactly like the old sphere, a capsule touches where it should.   bun test tools/hull
import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';

globalThis.window = globalThis; globalThis.document = { createElement: () => ({ getContext: () => null, style: {} }), documentElement: {} }; globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.navigator ??= { languages: ['en'] };
const { Terrain } = await import('../../src/terrain.js');
const { Ball, Hull } = await import('../../src/hull.js');

let seed = 11;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, range = (a, b) => a + (b - a) * rnd();

/** a terrain with one chunk (0, 0) holding the given colliders / weeds */
function terrainWith(colliders, weeds = []) {
  const t = Object.create(Terrain.prototype); t.chunks = new Map(); t.impactK = 0;
  t.chunks.set(t.key(0, 0), { colliders, weeds: Float32Array.from(weeds) });
  return t;
}
/** the sphere collision of HEAD (before the hull): pushes pos out to exactly r + radius and cancels the inward velocity */
function oldCollide(colliders, pos, vel, radius) {
  let best = 0, k = 0;
  for (let i = 0; i < colliders.length; i += 5) {
    const ox = pos.x - colliders[i], oy = pos.y - colliders[i + 1], oz = pos.z - colliders[i + 2], minD = colliders[i + 3] + radius, d2 = ox * ox + oy * oy + oz * oz;
    if (d2 < minD * minD) {
      const d = Math.sqrt(d2) || 1e-4, nx = ox / d, ny = oy / d, nz = oz / d;
      pos.x = colliders[i] + nx * minD; pos.y = colliders[i + 1] + ny * minD; pos.z = colliders[i + 2] + nz * minD;
      const vn = vel.x * nx + vel.y * ny + vel.z * nz;
      if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; if (-vn > best) { best = -vn; k = colliders[i + 4]; } }
    }
  }
  return [best, k];
}

describe('Terrain.collide', () => {
  test('a sphere hull and a Ball do what the old sphere did (position, velocity, impact, hardness)', () => {
    for (let n = 0; n < 200; n++) {
      const cols = []; for (let i = 0; i < 6; i++) cols.push(range(-8, 8), range(-8, 8), range(-8, 8), range(0.5, 3), i % 2 ? 1 : 0.6);
      const r = range(0.2, 1.4), t = terrainWith(cols);
      for (const hull of [new Ball(r), new Hull([0, 0, 0], [[0, 0, 0, 0, 0, 0, r]]).place(new THREE.Vector3(), 0.3, 0.5, 0.1)]) {
        const p0 = new THREE.Vector3(range(-6, 6), range(-6, 6), range(-6, 6)), v0 = new THREE.Vector3(range(-4, 4), range(-4, 4), range(-4, 4));
        const pa = p0.clone(), va = v0.clone(), pb = p0.clone(), vb = v0.clone();
        const [bestA, kA] = oldCollide(cols, pa, va, r), bestB = t.collide(pb, vb, hull);
        expect(pb.distanceTo(pa)).toBeLessThan(1e-9); expect(vb.distanceTo(va)).toBeLessThan(1e-9); expect(bestB).toBeCloseTo(bestA, 9); if (bestA > 0) expect(t.impactK).toBe(kA);
      }
    }
  });
  test('a capsule hull stops against a rock at its own surface: nose-on and side-on', () => {
    const t = terrainWith([0, 0, 5, 2, 1]), hull = new Hull([0, 0, 0], [[0, 0, -1, 0, 0, 1, 0.5]]).place(new THREE.Vector3(), 0, 0, 0);   // nose tip 1.5 ahead of the centre; the rock's near surface at z = 3
    const pos = new THREE.Vector3(0, 0, 1.4), vel = new THREE.Vector3(0, 0, 3);
    expect(t.collide(pos, vel, hull)).toBe(0); expect(pos.z).toBe(1.4);
    pos.set(0, 0, 1.8);   // 0.3 into the rock
    const hit = t.collide(pos, vel, hull);
    expect(hit).toBeCloseTo(3, 9); expect(pos.z).toBeCloseTo(1.5, 9); expect(t.impactK).toBe(1);
    expect(vel.z).toBeCloseTo(3 - 3 * 1.15, 9);
    const side = new THREE.Vector3(2.1, 0, 5), v2 = new THREE.Vector3(-2, 0, 0);   // beside the body: 0.5 + 2 = 2.5 from the axis needed
    expect(t.collide(side, v2, hull)).toBeCloseTo(2, 9); expect(side.x).toBeCloseTo(2.5, 9);
  });
  test('hardness and strongest impact: the harder / faster of two touches is reported', () => {
    const t = terrainWith([3, 0, 0, 1, 0.6, -3, 0, 0, 1, 1]), hull = new Ball(0.5);
    const pos = new THREE.Vector3(2.0, 0, 0), vel = new THREE.Vector3(2, 0, 0);   // 0.5 into the first (coral)
    expect(t.collide(pos, vel, hull)).toBeCloseTo(2, 9); expect(t.impactK).toBe(0.6);
  });
  test('far colliders are skipped without touching hull.hit', () => {
    const t = terrainWith([100, 0, 0, 1, 1]); let called = 0; const hull = { max: 1, hit() { called++; return 0; } };
    t.collide(new THREE.Vector3(), new THREE.Vector3(), hull); expect(called).toBe(0);
  });
});

describe('Terrain.weedContact', () => {
  test('counts plants within the hull reach + 35 cm horizontally and within the plant\'s height band', () => {
    const weeds = [1.2, 0, 0, 2, 5, 0, 0, 2, 0, 0, 1.4, 2];   // x, y(base), z, height
    const t = terrainWith([], weeds), hull = new Hull([0, 0, 0], [[0, 0, -1, 0, 0, 1, 0.5]]).place(new THREE.Vector3(), 0, 0, 0);
    expect(t.weedContact(new THREE.Vector3(0, 1, 0), hull)).toBe(1);   // the plant at x = 1.2 is out of reach sideways (0.5 + 0.35 = 0.85), the one at z = 1.4 is inside the nose's (1.5 + 0.35)
    expect(t.weedContact(new THREE.Vector3(0.6, 1, 0), hull)).toBe(2);   // now x = 1.2 is 0.6 away
    expect(t.weedContact(new THREE.Vector3(0.6, 9, 0), hull)).toBe(0);   // above the plants
    expect(t.weedContact(new THREE.Vector3(1, 1, 0), new Ball(0.5))).toBe(1);
  });
});
