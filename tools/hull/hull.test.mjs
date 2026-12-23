// The collision capsule (src/hull.js): hit / support / reach against brute-force sampling, rotations, edge cases.   bun test tools/hull
import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { Ball, Hull, bump } from '../../src/hull.js';

let seed = 7;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const range = (a, b) => a + (b - a) * rnd();
const dir = () => { for (;;) { const x = range(-1, 1), y = range(-1, 1), z = range(-1, 1), l = Math.hypot(x, y, z); if (l > 0.1 && l <= 1) return [x / l, y / l, z / l]; } };

const E = new THREE.Euler(0, 0, 0, 'YXZ'), Q = new THREE.Quaternion();
/** the model-space point of a world offset from the hull centre (the inverse of place) */
const toModel = (h, x, y, z) => { const v = new THREE.Vector3(x, y, z).applyQuaternion(Q.copy(h.q).invert()); return v; };
/** distance from a model-space point (relative to the hull centre) to the capsule i: dense sampling of the segment */
function bruteDist(h, i, p, steps = 4000) {
  const [ax, ay, az, bx, by, bz] = h.caps[i], o = h.o; let best = 1e9;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps, x = ax + (bx - ax) * t - o.x, y = ay + (by - ay) * t - o.y, z = az + (bz - az) * t - o.z;
    best = Math.min(best, Math.hypot(p.x - x, p.y - y, p.z - z));
  }
  return best;
}
const inside = (h, p) => { for (let i = 0; i < h.n; i++) if (bruteDist(h, i, p, 600) < h.caps[i][6]) return true; return false; };

const LEMON = [[0.1, -0.2, -0.6, 0.1, -0.2, 0.9, 0.7]];
const MANTA = [[0, 0.02, -1.1, 0, 0.02, 0.8, 0.5], [-1, 0.02, 0.05, 1, 0.02, 0.05, 0.5]];
const pose = () => [range(-1.2, 1.2), range(-3, 3), range(-0.7, 0.7)];   // pitch, yaw, roll

describe('hit', () => {
  for (const [name, caps, centre] of [['one capsule', LEMON, [0, 0, 0.15]], ['two capsules', MANTA, [0, 0.07, -0.15]], ['a sphere', [[0, 0, 0, 0, 0, 0, 0.5]], [0, 0, 0]]]) {
    test(`${name}: depth matches the brute-force distance to the segment, in a random pose`, () => {
      const h = new Hull(centre, caps);
      for (let k = 0; k < 300; k++) {
        const [pi, ya, ro] = pose(); h.place(new THREE.Vector3(range(-9, 9), range(-9, 9), range(-9, 9)), pi, ya, ro);
        const d = dir(), L = range(0, 2.5), r = range(0.05, 1.2), dx = d[0] * L, dy = d[1] * L, dz = d[2] * L;
        const m = toModel(h, dx, dy, dz);
        let want = 0; for (let i = 0; i < h.n; i++) want = Math.max(want, h.caps[i][6] + r - bruteDist(h, i, m));
        expect(h.hit(dx, dy, dz, r)).toBeCloseTo(want, 3);
      }
    });
    test(`${name}: moving the hull by depth * n puts it exactly in contact`, () => {
      const h = new Hull(centre, caps);
      for (let k = 0; k < 200; k++) {
        const [pi, ya, ro] = pose(); h.place(new THREE.Vector3(1, 2, 3), pi, ya, ro);
        const d = dir(), L = range(0, 1.6), r = range(0.05, 1), dx = d[0] * L, dy = d[1] * L, dz = d[2] * L, pen = h.hit(dx, dy, dz, r);
        if (pen === 0) continue;
        expect(Math.hypot(h.nx, h.ny, h.nz)).toBeCloseTo(1, 9);
        // the hull moves by n * pen: the obstacle's offset from the hull centre changes by -n * pen
        const ex = dx - h.nx * pen, ey = dy - h.ny * pen, ez = dz - h.nz * pen;
        const nx = h.nx, ny = h.ny, nz = h.nz;
        if (caps.length === 1) { expect(h.hit(ex, ey, ez, r)).toBeLessThan(2e-5); expect(h.hit(ex + nx * 0.01, ey + ny * 0.01, ez + nz * 0.01, r)).toBeGreaterThan(0); }   // 1 cm further in, touching again
        else expect(h.hit(ex, ey, ez, r)).toBeLessThan(pen);   // two capsules: one push may still leave the other overlapped, but it always gets better
      }
    });
  }
  test('the push points away from the obstacle: from its centre to the hull', () => {
    const h = new Hull([0, 0, 0], [[0, 0, -1, 0, 0, 1, 0.5]]).place(new THREE.Vector3(), 0, 0, 0);
    expect(h.hit(0, 0.8, 0, 0.5)).toBeCloseTo(0.2, 9);   // an obstacle above the hull: the hull goes down
    expect(h.nx + 0).toBe(0); expect(h.ny).toBe(-1); expect(h.nz + 0).toBe(0);
    expect(h.hit(0, 0, 1.9, 0.5)).toBeCloseTo(0.1, 9);   // past the nose cap
    expect(h.nz).toBeCloseTo(-1, 9);
    expect(h.hit(0, 0, 2.0, 0.5)).toBe(0);   // exactly touching is not a hit
  });
  test('an obstacle at NaN never moves the hull', () => {
    const h = new Hull([0, 0, 0], [[0, 0, -1, 0, 0, 1, 0.5]]).place(new THREE.Vector3(), 0, 0, 0);
    expect(h.hit(NaN, 0, 0, 1)).toBe(0); expect(h.hit(0, 0, 0, NaN)).toBe(0); expect(new Ball(1).hit(NaN, 0, 0, 1)).toBe(0);
    const pos = new THREE.Vector3(1, 2, 3), vel = new THREE.Vector3(); expect(bump(h, pos, vel, NaN, 0, 0, 1)).toBe(0); expect(pos.toArray()).toEqual([1, 2, 3]);
  });
  test('a sphere centre on the axis still gets a finite push (up), and an obstacle far away is clear', () => {
    const h = new Hull([0, 0, 0], [[0, 0, -1, 0, 0, 1, 0.5]]).place(new THREE.Vector3(), 0, 0, 0);
    expect(h.hit(0, 0, 0.3, 0.2)).toBeCloseTo(0.7, 9);
    expect([h.nx, h.ny, h.nz]).toEqual([0, 1, 0]);
    expect(h.hit(40, 0, 0, 5)).toBe(0);
  });
  test('the hull turns with pitch, yaw and roll (the nose is +z, pitch up = nose up, as Sub sets the model)', () => {
    const h = new Hull([0, 0, 0], [[0, 0, -1, 0, 0, 1, 0.2]]), p = new THREE.Vector3();
    h.place(p, 0.5, 0, 0);   // nose up: the +z tip rises
    const up = h.support(0, 1, 0); expect(up).toBeCloseTo(Math.sin(0.5) + 0.2, 9);
    expect(h.hit(0, Math.sin(0.5) + 0.2 - 0.05, Math.cos(0.5) * 1, 0.0)).toBeGreaterThan(0);   // a point on the raised nose
    expect(new Hull([0, 0, 0], [[0, 0, -1, 0, 0, 1, 0.2]]).place(p, 0, Math.PI / 2, 0).support(1, 0, 0)).toBeCloseTo(1.2, 9);   // yaw 90 degrees: the nose points along +x
    h.place(p, 0, 0, 1.0);   // roll does not move a body of revolution
    expect(h.support(0, 1, 0)).toBeCloseTo(0.2, 9);
    const w = new Hull([0, 0, 0], [[-1, 0, 0, 1, 0, 0, 0.2]]).place(p, 0, 0, Math.PI / 2);   // a wing capsule along x, rolled 90 degrees: stands up
    expect(w.support(0, 1, 0)).toBeCloseTo(1.2, 9);
  });
});

describe('support', () => {
  test('exact: never exceeded by a sampled surface point, and reached by one', () => {
    for (const [caps, centre] of [[LEMON, [0, 0, 0.15]], [MANTA, [0, 0.07, -0.15]]]) {
      const h = new Hull(centre, caps);
      for (let k = 0; k < 30; k++) {
        const [pi, ya, ro] = pose(); h.place(new THREE.Vector3(), pi, ya, ro);
        const n = dir(), want = h.support(n[0], n[1], n[2]); let top = -1e9;
        for (let i = 0; i < h.n; i++) {
          const [ax, ay, az, bx, by, bz, r] = caps[i];
          for (let s = 0; s <= 40; s++) for (let j = 0; j < 400; j++) {
            const t = s / 40, d = dir(), p = new THREE.Vector3(ax + (bx - ax) * t - h.o.x + d[0] * r, ay + (by - ay) * t - h.o.y + d[1] * r, az + (bz - az) * t - h.o.z + d[2] * r).applyQuaternion(h.q);
            top = Math.max(top, p.x * n[0] + p.y * n[1] + p.z * n[2]);
          }
        }
        expect(top).toBeLessThanOrEqual(want + 1e-9);
        expect(top).toBeGreaterThan(want - 0.02);
      }
    }
  });
  test('a huge sphere is a plane: at the support distance it touches, a centimetre closer it hits', () => {
    const h = new Hull([0, 0, 0.15], LEMON).place(new THREE.Vector3(), 0.4, 1.1, 0.3), R = 1e5;
    for (let k = 0; k < 60; k++) {
      const n = dir(), s = h.support(n[0], n[1], n[2]), f = (g) => g + R;
      expect(h.hit(n[0] * f(s - 0.01), n[1] * f(s - 0.01), n[2] * f(s - 0.01), R)).toBeGreaterThan(0.005);
      expect(h.hit(n[0] * f(s + 0.01), n[1] * f(s + 0.01), n[2] * f(s + 0.01), R)).toBe(0);
    }
  });
});

describe('reach', () => {
  test('matches a ray march through the union of the capsules', () => {
    for (const [caps, centre] of [[LEMON, [0, 0, 0.15]], [MANTA, [0, 0.07, -0.15]]]) {
      const h = new Hull(centre, caps);
      for (let k = 0; k < 120; k++) {
        const [pi, ya, ro] = pose(); h.place(new THREE.Vector3(2, 1, 0), pi, ya, ro);
        const d = dir(), L = range(0.2, 3), m = toModel(h, d[0], d[1], d[2]).normalize();
        // march outwards in model space, then bisect the last step
        let lo = 0, hi = 0; const at = (t) => ({ x: m.x * t, y: m.y * t, z: m.z * t });
        for (let t = 0.02; t < 6; t += 0.02) { if (inside(h, at(t))) lo = t; else if (lo > 0 && t - lo > 0.2) break; }
        hi = lo + 0.04; for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (inside(h, at(mid))) lo = mid; else hi = mid; }
        expect(h.reach(d[0] * L, d[1] * L, d[2] * L)).toBeCloseTo(lo, 1);   // exact for the single capsule; the union can have a notch, so the march is the reference to 5 cm
        expect(Math.abs(h.reach(d[0] * L, d[1] * L, d[2] * L) - lo)).toBeLessThan(0.05);
      }
    }
  });
  test('a sphere: the radius in every direction; a capsule: radius sideways, half length + radius along the axis', () => {
    const s = new Hull([0, 0, 0], [[0, 0, 0, 0, 0, 0, 0.7]]).place(new THREE.Vector3(), 0.3, 0.8, 0.1);
    for (let k = 0; k < 20; k++) { const d = dir(); expect(s.reach(d[0] * 3, d[1] * 3, d[2] * 3)).toBeCloseTo(0.7, 9); }
    const c = new Hull([0, 0, 0], [[0, 0, -1, 0, 0, 1, 0.5]]).place(new THREE.Vector3(), 0, 0, 0);
    expect(c.reach(1, 0, 0)).toBeCloseTo(0.5, 9); expect(c.reach(0, 5, 0)).toBeCloseTo(0.5, 9);
    expect(c.reach(0, 0, 1)).toBeCloseTo(1.5, 9); expect(c.reach(0, 0, -0.1)).toBeCloseTo(1.5, 9);
    expect(c.reach(0, 0, 0)).toBe(0);
  });
});

describe('max', () => {
  test('bounds every surface point', () => {
    for (const [caps, centre] of [[LEMON, [0, 0, 0.15]], [MANTA, [0, 0.07, -0.15]]]) {
      const h = new Hull(centre, caps);
      for (let k = 0; k < 200; k++) {
        const d = dir(), L = range(0, 4); expect(h.reach(d[0] * L, d[1] * L, d[2] * L)).toBeLessThanOrEqual(h.max + 1e-9);
      }
    }
  });
});

describe('place', () => {
  test('c = position + the rotated model-space centre', () => {
    const h = new Hull([0.2, 0.3, 0.5], LEMON), p = new THREE.Vector3(10, -20, 30);
    for (let k = 0; k < 20; k++) {
      const [pi, ya, ro] = pose(); h.place(p, pi, ya, ro);
      const want = new THREE.Vector3(0.2, 0.3, 0.5).applyQuaternion(Q.setFromEuler(E.set(-pi, ya, ro))).add(p);
      expect(h.c.distanceTo(want)).toBeLessThan(1e-9); expect(h.off.distanceTo(want.sub(p))).toBeLessThan(1e-9);
    }
  });
});

describe('Ball', () => {
  test('is a sphere with the same interface', () => {
    const b = new Ball().set(0.5);
    expect(b.hit(0, 0.8, 0, 0.5)).toBeCloseTo(0.2, 9); expect(b.nx + 0).toBe(0); expect(b.ny).toBe(-1); expect(b.nz + 0).toBe(0);
    expect(b.hit(0, 0, 1, 0.5)).toBe(0); expect(b.reach(1, 2, 3)).toBe(0.5); expect(b.support(0, 1, 0)).toBe(0.5); expect(b.max).toBe(0.5);
    expect(b.hit(0, 0, 0, 0.1)).toBeCloseTo(0.6, 9); expect(b.ny).toBe(1);
  });
});

describe('bump', () => {
  test('pushes the hull centre out of a sphere and takes the inward speed off its velocity (relative to a moving sphere)', () => {
    const h = new Hull([0, 0, 0], [[0, 0, -1, 0, 0, 1, 0.5]]).place(new THREE.Vector3(), 0, 0, 0), pos = new THREE.Vector3(0, 0, 0), vel = new THREE.Vector3(0, 3, 0);
    expect(bump(h, pos, vel, 0, 0.8, 0, 0.5)).toBeCloseTo(3, 9);   // an obstacle above, the hull moves up into it at 3 m/s
    expect(pos.y).toBeCloseTo(-0.2, 9); expect(vel.y).toBeCloseTo(3 - 3 * 1.15, 9);
    vel.set(0, 3, 0); pos.set(0, 0, 0);
    expect(bump(h, pos, vel, 0, 0.8, 0, 0.5, 0, 3, 0)).toBe(0);   // the obstacle moves up with it: no impact, still pushed out
    expect(pos.y).toBeCloseTo(-0.2, 9); expect(vel.y).toBe(3);
    pos.set(0, 0, 0); expect(bump(h, pos, vel, 0, 9, 0, 0.5)).toBe(0); expect(pos.y).toBe(0);
  });
  test('works for a Ball and a translated hull centre', () => {
    const b = new Ball(0.5), pos = new THREE.Vector3(10, 5, 0), vel = new THREE.Vector3(1, 0, 0);
    expect(bump(b, pos, vel, 11, 5, 0, 0.5)).toBe(0);   // 1 m apart, radii sum 1.0: just touching
    pos.set(10.5, 5, 0); vel.set(1, 0, 0); expect(bump(b, pos, vel, 11, 5, 0, 0.5)).toBeCloseTo(1, 9); expect(pos.x).toBeCloseTo(10, 9);
  });
});

describe('sphere decomposition (icebergs)', () => {
  test('the spheres lie inside the capsules, cover their axes within 0.13 r, and turn with the hull', () => {
    const h = new Hull([0, 0.07, -0.15], MANTA);
    expect(h.ns).toBeGreaterThan(5);
    for (let k = 0; k < 20; k++) {
      const [pi, ya, ro] = pose(); h.place(new THREE.Vector3(), pi, ya, ro);
      for (let j = 0; j < h.ns; j++) {
        const x = h.sph[j * 3], y = h.sph[j * 3 + 1], z = h.sph[j * 3 + 2];
        expect(h.hit(x, y, z, 1e-6)).toBeGreaterThan(h.sr[j] - 1e-6);   // a sphere centre is on a capsule axis: depth = its radius
      }
      for (let c = 0; c < h.n; c++) for (let s = 0; s <= 20; s++) {   // every axis point is inside one of the spheres, up to the dip between two
        const t = s / 20, [ax, ay, az, bx, by, bz, r] = h.caps[c], p = toModel(h, 0, 0, 0).set(ax + (bx - ax) * t - h.o.x, ay + (by - ay) * t - h.o.y, az + (bz - az) * t - h.o.z).applyQuaternion(h.q);
        let near = 1e9; for (let j = 0; j < h.ns; j++) near = Math.min(near, Math.hypot(p.x - h.sph[j * 3], p.y - h.sph[j * 3 + 1], p.z - h.sph[j * 3 + 2]) - h.sr[j]);
        expect(near).toBeLessThan(0);
      }
    }
  });
  test('a sphere has one, a Ball too', () => { expect(new Hull([0, 0, 0], [[0, 0, 0, 0, 0, 0, 0.4]]).ns).toBe(1); expect(new Ball(0.3).ns).toBe(1); });
});
