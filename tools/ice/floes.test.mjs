// Sea ice floes: the field (sizes, big pans, wrap), the outline polygon the shader draws, the collision maths and the real Sub rammed into them.   bun test tools/ice
import { describe, expect, test } from 'bun:test';

const store = new Map([['drift-lang', 'en']]);
globalThis.document ??= { documentElement: {}, createElement: () => ({ getContext: () => null, style: {} }) };
globalThis.navigator ??= { languages: ['en'] };
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };

const THREE = await import('three');
const nav = await import('../../src/nav.js');
const C = await import('../../src/climate.js');
const S = await import('../../src/seaice.js');
const { sea } = await import('../../src/sea.js');
const { Hull } = await import('../../src/hull.js');
const { Sub, EXTRA } = await import('../../src/sub.js');
const { floeGeometry } = await import('../../src/models/iceberg.js');
const { WORLD_P } = await import('../../src/world-size.js');
const { setSetting } = await import('../../src/settings.js');

const SEED = 5;
nav.initNav(SEED, false); C.initClimate(SEED);
S.FL.on = true; S.FL.seed = SEED; S.FL.exclude = null;
sea.update(0, { amp: 0, freq: 1, speed: 1, gust: 0 });   // a flat calm: plates at their height offset (0 - 4 cm)
const polar = C.zoneSpot('polar', -1, 0, 0), warm = C.zoneSpot('tropical', 0, 0, 0), ST = S.FLOE_STRIDE;
const list = (x, z, r) => { const a = new Float64Array(ST * 20000), n = S.floesIn(SEED, x, z, r, a); const out = []; for (let i = 0; i < n; i++) out.push(Array.from(a.subarray(i * ST, i * ST + ST))); return out; };
const T = 120000;

describe('the field', () => {
  const all = list(polar.x, polar.z, 1500);
  test('sizes: mostly small as before, a tail of medium floes (6-15 m) and rare pans (20-46 m)', () => {
    const small = all.filter((f) => f[2] <= 5.25), med = all.filter((f) => f[2] >= 6 && f[2] <= 15.01), pans = all.filter((f) => f[2] >= 20), other = all.length - small.length - med.length - pans.length;
    console.log(`floes within 1.5 km: ${all.length}  small ${small.length} (${(100 * small.length / all.length).toFixed(1)} %)  medium ${med.length}  pans ${pans.length}  radius max ${Math.max(...all.map((f) => f[2])).toFixed(1)} m  other ${other}`);
    expect(other).toBe(0);
    expect(small.length / all.length).toBeGreaterThan(0.85);
    expect(med.length).toBeGreaterThan(20);
    expect(pans.length).toBeGreaterThan(2);
    expect(Math.min(...all.map((f) => f[2]))).toBeGreaterThanOrEqual(1.6);
    expect(Math.max(...all.map((f) => f[2]))).toBeLessThanOrEqual(46.01);
  }, T);
  test('big floes never overlap each other and swallow the small plates under them', () => {
    const big = all.filter((f) => f[2] > 5.25);
    for (let i = 0; i < big.length; i++) for (let j = i + 1; j < big.length; j++) expect(Math.hypot(big[i][0] - big[j][0], big[i][1] - big[j][1])).toBeGreaterThanOrEqual(big[i][2] + big[j][2] + 2.99);
    const small = all.filter((f) => f[2] <= 5.25);
    for (const b of big) for (const s of small) if (Math.abs(b[0] - s[0]) < 60 && Math.abs(b[1] - s[1]) < 60) expect(Math.hypot(b[0] - s[0], b[1] - s[1])).toBeGreaterThanOrEqual(b[2] + s[2] + 0.79);
  }, T);
  test('a pure function of the seed and the cells: the same list one lap away (the frame is shifted) and in the other hemisphere nothing different in kind', () => {
    const a = list(polar.x, polar.z, 400).map((f) => [Math.round(f[0] * 100), Math.round(f[1] * 100), +f[2].toFixed(3)].join()).sort();
    const b = list(polar.x + WORLD_P, polar.z - WORLD_P, 400).map((f) => [Math.round((f[0] - WORLD_P) * 100), Math.round((f[1] + WORLD_P) * 100), +f[2].toFixed(3)].join()).sort();
    expect(a.length).toBeGreaterThan(50);
    expect(b).toEqual(a);
  }, T);
  test('none in the warm sea; the cover setting 0 removes them all and back again', () => {
    expect(list(warm.x, warm.z, 600).length).toBe(0);
    const n = list(polar.x, polar.z, 400).length;
    setSetting('surface.floes', 0); expect(list(polar.x, polar.z, 400).length).toBe(0);
    setSetting('surface.floes', 1); expect(list(polar.x, polar.z, 400).length).toBe(n);
  }, T);
  test('the exclusion (icebergs, shore) is honoured by every query', () => {
    const n = list(polar.x, polar.z, 300).length;
    S.FL.exclude = (x, z) => x < polar.x; const m = list(polar.x, polar.z, 300); S.FL.exclude = null;
    expect(m.length).toBeLessThan(n); for (const f of m) expect(f[0]).toBeGreaterThanOrEqual(polar.x);
  }, T);
});

describe('the outline', () => {
  test('floeEdge is the polygon of the drawn top face: zero at the geometry vertices, negative inside, positive outside', () => {
    for (const [r, yaw, a1, a2, a3] of [[3, 0.4, 1, 2, 3], [9, 5.1, 0.3, 4, 2], [30, 2.2, 5, 1, 0.5]]) {
      const N = S.floeN(r), big = r > S.BIG_R, cy = Math.cos(yaw), sy = Math.sin(yaw), g = floeGeometry(N), P = g.attributes.position;
      for (let i = 0; i < N; i++) {
        const k = 2 + 4 * i, th = (i / N) * Math.PI * 2, rr = S.rimR(th, a1, a2, a3, big) * r;
        expect(Math.hypot(P.getX(k) - 0.94 * Math.cos(th), P.getZ(k) - 0.94 * Math.sin(th))).toBeLessThan(1e-5);   // the geometry: the top rim vertex on the unit circle x 0.94
        const mx = 0.94 * rr * Math.cos(th), mz = 0.94 * rr * Math.sin(th), wx = mx * cy + mz * sy, wz = -mx * sy + mz * cy;   // the shader: pushed out by the rim, turned by -yaw
        expect(Math.abs(S.floeEdge(r, yaw, a1, a2, a3, wx, wz, 0.94))).toBeLessThan(1e-9);
        expect(S.floeEdge(r, yaw, a1, a2, a3, wx * 1.1, wz * 1.1, 0.94)).toBeGreaterThan(0);
        expect(S.floeEdge(r, yaw, a1, a2, a3, wx * 0.5, wz * 0.5, 0.94)).toBeLessThan(0);
      }
      const e = S.floeEdge(r, yaw, a1, a2, a3, 0, 0, 0.94); expect(e).toBeLessThan(-0.5 * r);
    }
  });
  test('thickness: 30 % above the waterline, 0.6-1.5 m for the plates, up to 2.2 m for a pan; a pan hardly moves with the swell', () => {
    for (const r of [1.6, 5, 12]) { const T = S.floeThick(r); expect(T).toBeGreaterThan(0.85); expect(T).toBeLessThan(1.6); }
    expect(S.floeThick(46)).toBeLessThanOrEqual(2.2);
    expect(S.floeDamp(3)).toBe(1); expect(S.floeDamp(40)).toBeLessThan(0.15);
  });
});

// ---------------------------------------------------------------------------------------------------- collision
const CAPS = [[0, 0, -1.5, 0, 0, 1.5, 0.8]];   // the test sub: a 3.8 m capsule of radius 0.8
const plate = () => list(polar.x, polar.z, 400).filter((f) => f[2] > 3.5 && f[2] < 5).sort((a, b) => Math.hypot(a[0] - polar.x, a[1] - polar.z) - Math.hypot(b[0] - polar.x, b[1] - polar.z))[0];
const hullAt = (pos, yaw = 0, pitch = 0) => new Hull([0, 0, 0], CAPS).place(pos, pitch, yaw, 0);

describe('collision maths (floeCollide)', () => {
  const f = plate(), [cx, cz, r, yaw, off, a1, a2, a3] = f, Tk = S.floeThick(r);
  const base = off;   // calm: the plane at its offset
  test('a plate was found near the polar spot', () => { expect(f).toBeTruthy(); });
  for (const v of [1, 3, 8]) {
    test(`head-on at ${v} m/s along the waterline: pushed out, the speed into the plate is cancelled, the impact is the closing speed`, () => {
      const hull = hullAt(new THREE.Vector3(0, 0, 0)), pos = new THREE.Vector3(cx + r * 1.6 + 5, base, cz), vel = new THREE.Vector3(-v, 0, 0);
      let hit = 0, steps = 0;
      for (; steps < 2000 && !hit; steps++) { pos.addScaledVector(vel, 1 / 120); hull.place(pos, 0, Math.PI / 2, 0); const c = hull.c.clone(); hit = S.floeCollide(c, vel, hull); pos.copy(c).sub(hull.off); }
      expect(hit).toBeGreaterThan(v * 0.85); expect(hit).toBeLessThan(v * 1.01);
      expect(vel.x).toBeGreaterThan(-0.4 * v);   // it bounces off (the edge normal is not exactly the line of approach)
      for (let k = 0; k < 20; k++) { hull.place(pos, 0, Math.PI / 2, 0); const c = hull.c.clone(); S.floeCollide(c, vel, hull); pos.copy(c).sub(hull.off); }
      for (let k = 0; k < hull.ns; k++) { const sx = pos.x + hull.sph[k * 3] - cx, sz = pos.z + hull.sph[k * 3 + 2] - cz; expect(S.floeEdge(r, yaw, a1, a2, a3, sx, sz, 0.96)).toBeGreaterThan(hull.sr[k] - 0.05); }   // out of the slab again
    });
  }
  test('rising into a plate from below at 3 m/s: pushed back down, impact = the rising speed', () => {
    const hull = hullAt(new THREE.Vector3(0, 0, 0)), pos = new THREE.Vector3(cx, -6, cz), vel = new THREE.Vector3(0, 3, 0); let hit = 0;
    for (let s = 0; s < 2000 && !hit; s++) { pos.addScaledVector(vel, 1 / 120); hull.place(pos, 0, 0, 0); const c = hull.c.clone(); hit = S.floeCollide(c, vel, hull); pos.copy(c).sub(hull.off); }
    expect(hit).toBeGreaterThan(2.5); expect(hit).toBeLessThan(3.05); expect(vel.y).toBeLessThanOrEqual(1e-9);
    expect(pos.y).toBeLessThan(-Tk * 0.7);   // the hull stays under the underside: bottom at -0.7 T
  });
  test('a gentle touch (0.4 m/s) reports its speed below the hurt threshold; a parked sub inside the contact distance is pushed out once and then stays put', () => {
    const hull = hullAt(new THREE.Vector3(0, 0, 0)), pos = new THREE.Vector3(cx + r * 1.6 + 2, base, cz), vel = new THREE.Vector3(-0.4, 0, 0); let hit = 0;
    for (let s = 0; s < 4000 && !hit; s++) { pos.addScaledVector(vel, 1 / 60); hull.place(pos, 0, Math.PI / 2, 0); const c = hull.c.clone(); hit = S.floeCollide(c, vel, hull); pos.copy(c).sub(hull.off); }
    expect(hit).toBeGreaterThan(0.3); expect(hit).toBeLessThan(S.ICE_MIN);
    vel.set(0, 0, 0); const p0 = pos.clone(); let moved = 0;
    for (let k = 0; k < 600; k++) { hull.place(pos, 0, Math.PI / 2, 0); const c = hull.c.clone(); S.floeCollide(c, vel, hull); const q = c.sub(hull.off); moved = Math.max(moved, q.distanceTo(pos)); pos.copy(q); }
    expect(moved).toBeLessThan(0.02);   // (settles in the first call)
    expect(pos.distanceTo(p0)).toBeLessThan(0.05);
  });
  test('far from the surface or the plates nothing is touched and nothing is computed', () => {
    const hull = hullAt(new THREE.Vector3(0, 0, 0)), pos = new THREE.Vector3(cx, -40, cz), vel = new THREE.Vector3(0, 1, 0);
    expect(S.floeCollide(pos, vel, hull)).toBe(0); expect(pos.y).toBe(-40);
    const away = new THREE.Vector3(cx + 3000, 0, cz); expect(S.floeCollide(away, vel, hull)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------- the real Sub
const { makeSub, makeWorld } = await import('../autopilot/harness.mjs');
const input = () => ({ thrust: 0, turn: 0, rise: 0, strafe: 0, boost: false, sens: 1, look: 0, takeLookX: () => 0, takeLookY: () => 0 });
const hookFloes = () => { EXTRA.floes = { collide: S.floeCollide, hit: S.HIT, min: S.ICE_MIN, k: S.ICE_K }; };

/** drive the real Sub at `v` m/s along `dir` (unit x, y, z) from `from` until it has touched something (or 6 s), the velocity held until then; returns { damage, hits, bumps, speedAfter, pos } */
function ram(from, dir, v, { hold = true, secs = 6, yaw = 0 } = {}) {
  const sub = makeSub('lemon'), w = makeWorld({ height: () => -80 }), inp = input();
  sub.pos.set(from[0], from[1], from[2]); sub.yaw = yaw; sub.vel.set(dir[0] * v, dir[1] * v, dir[2] * v);
  let t = 0;
  while (t < secs) {
    if (hold && sub.hitCount === 0 && sub.bumpN === 0) sub.vel.set(dir[0] * v, dir[1] * v, dir[2] * v);
    sub.update(1 / 60, inp, w.terrain, w.field, null); t += 1 / 60;
    if (sub.bumpN > 0 && t > 0.5) break;
  }
  return { damage: sub.damage, hits: sub.hitCount, bumps: sub.bumpN, vx: sub.vel.x, vy: sub.vel.y, pos: sub.pos.clone(), sub };
}
describe('the real Sub against a plate', () => {
  const f = plate(), [cx, cz, r] = f;
  const table = [];
  for (const [name, from, dir, yaw] of [
    ['side, floating', [cx + r * 1.6 + 5, -0.1, cz], [-1, 0, 0], -Math.PI / 2],
    ['from below', [cx, -7, cz], [0, 1, 0], 0],
  ]) for (const v of [1, 3, 8]) {
    test(`${name} at ${v} m/s: before (no collision) nothing, after a hit with damage rising with the speed`, () => {
      EXTRA.floes = null; const before = ram(from, dir, v, { yaw }); 
      hookFloes(); const after = ram(from, dir, v, { yaw });
      table.push(`${name.padEnd(15)} ${v} m/s  before: damage ${before.damage.toFixed(3)} hits ${before.hits} bumps ${before.bumps} | after: damage ${after.damage.toFixed(3)} hits ${after.hits} bumps ${after.bumps}`);
      expect(before.damage).toBe(0); expect(before.bumps).toBe(0);
      expect(after.bumps).toBeGreaterThan(0); expect(after.hits).toBeGreaterThan(0); expect(after.damage).toBeGreaterThan(0);
      if (v === 8) { expect(after.damage).toBeGreaterThan(0.1); expect(after.damage).toBeLessThan(0.45); }
      if (v === 1) expect(after.damage).toBeLessThan(0.03);
    }, T);
  }
  test('damage rises with the impact speed', () => {
    hookFloes(); const d = [1, 3, 8].map((v) => ram([cx + r * 1.6 + 5, -0.1, cz], [-1, 0, 0], v, { yaw: -Math.PI / 2 }).damage);
    console.log(['', ...table, `head-on damage 1 / 3 / 8 m/s: ${d.map((x) => x.toFixed(3)).join(' / ')}`].join('\n'));
    expect(d[0]).toBeLessThan(d[1]); expect(d[1]).toBeLessThan(d[2]);
    expect(d[2] / d[1]).toBeGreaterThan(2.5);
  }, T);
  test('a nudge at 0.5 m/s pushes the sub out without a hit (no damage, the engine keeps running)', () => {
    hookFloes(); const a = ram([cx + r * 1.6 + 4, -0.1, cz], [-1, 0, 0], 0.5, { yaw: -Math.PI / 2, secs: 14 });
    expect(a.hits).toBe(0); expect(a.damage).toBe(0);
  }, T);
  test('a floating sub parked against a plate: after the first contact it neither jitters nor creeps through', () => {
    hookFloes(); const sub = makeSub('lemon'), w = makeWorld({ height: () => -80 }), inp = input();
    sub.pos.set(cx + r * 1.6 + 1, -0.1, cz); sub.yaw = -Math.PI / 2; sub.vel.set(-1.5, 0, 0);
    for (let k = 0; k < 600; k++) sub.update(1 / 60, inp, w.terrain, w.field, null);
    const p = sub.pos.clone(); let dev = 0, bumps0 = sub.bumpN;
    inp.thrust = 0;
    for (let k = 0; k < 600; k++) { sub.update(1 / 60, inp, w.terrain, w.field, null); dev = Math.max(dev, sub.pos.distanceTo(p)); }
    expect(dev).toBeLessThan(0.15);
    expect(Math.hypot(sub.pos.x - cx, sub.pos.z - cz)).toBeGreaterThan(r * 0.6 + 0.5);   // not inside the plate
    EXTRA.floes = null;
  }, T);
});
