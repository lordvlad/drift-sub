// Navigation numerics on the round world: geographic labels (triangle-wave latitude, pole fold, longitude flip), coordinate round trips, short-way bearings and distances,
// canonical targets and buoys, and the round-the-world / pole messages of src/circ.js.   bun test tools/world
import { describe, expect, test } from 'bun:test';

// the nav model only needs a few browser globals at import time (i18n.js sets the document language, the rail switch reads localStorage)
const store = new Map([['drift-lang', 'en']]);
globalThis.document ??= { documentElement: {} };
globalThis.navigator ??= { languages: ['en'] };
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };

const { WORLD_P, HALF, wrap, dist: wdist } = await import('../../src/world-size.js');
const nav = await import('../../src/nav.js');
const circMod = await import('../../src/circ.js');

const D = 360 / WORLD_P, L = WORLD_P / 2;
nav.initNav(5, false);
const org = nav.navOrigin();
const lonWrap = (l) => l - 360 * Math.floor((l + 180) / 360);
/** an independent model of the labels: reduce the unfolded latitude into [-90, 270) and mirror what is above 90 */
function ref(x, z) {
  const phi = org.lat - z * D, p = ((phi + 90) % 360 + 360) % 360 - 90, over = p > 90;
  return { lat: over ? 180 - p : p, lon: lonWrap(org.lon + x * D + (over ? 180 : 0)) };
}
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
const lonNear = (a, b, e = 1e-9) => Math.abs(lonWrap(a - b)) <= e;
let seedN = 12345; const rnd = () => { seedN = (Math.imul(seedN, 1664525) + 1013904223) >>> 0; return seedN / 4294967296; };

describe('scale and origin', () => {
  test('1 degree is 222 m on both axes, a pole is a quarter lap from the equator', () => {
    expect(WORLD_P / 360).toBeCloseTo(221.87, 2);
    expect(nav.M_PER_DEG).toBe(WORLD_P / 360);
    expect(WORLD_P / 4).toBe(19968);
    const a = nav.toGeo(0, 0), b = nav.toGeo(nav.M_PER_DEG, 0), c = nav.toGeo(0, -nav.M_PER_DEG);
    expect(near(b.lon - a.lon, 1)).toBe(true);
    expect(near(c.lat - a.lat, 1)).toBe(true);   // north is -z
  });
  test('the origin latitude is within +-45 degrees and is a pure function of the seed', () => {
    for (const s of [0, 1, 5, 7, 99, 12345, -3, 2 ** 20]) {
      nav.initNav(s, false); const o = nav.navOrigin();
      expect(Math.abs(o.lat)).toBeLessThanOrEqual(45); expect(Math.abs(o.lon)).toBeLessThanOrEqual(180);
      nav.initNav(s, false); const o2 = nav.navOrigin(); expect(o2.lat).toBe(o.lat); expect(o2.lon).toBe(o.lon);
      expect(nav.toGeo(0, 0).lat).toBeCloseTo(o.lat, 9);
    }
    nav.initNav(5, false);
  });
});

describe('labels along a meridian: triangle wave and pole fold', () => {
  const zs = [0, L / 2, -L / 2, L, -L, 1.5 * L, -1.5 * L, 2 * L, -2 * L];
  test('table at z = 0, +-L/2, +-L, +-1.5 L, +-2 L (L = WORLD_P / 2)', () => {
    const rows = [];
    for (const z of zs) {
      const g = nav.toGeo(0, z), r = ref(0, z);
      rows.push(`z=${String(z).padStart(8)}  lat=${g.lat.toFixed(4).padStart(9)}  lon=${g.lon.toFixed(4).padStart(9)}   ${nav.fmtLat(g.lat)} ${nav.fmtLon(g.lon)}`);
      expect(near(g.lat, r.lat, 1e-7)).toBe(true); expect(lonNear(g.lon, r.lon, 1e-7)).toBe(true);
      expect(Math.abs(g.lat)).toBeLessThanOrEqual(90); expect(g.lon).toBeGreaterThanOrEqual(-180); expect(g.lon).toBeLessThan(180);
    }
    console.log(`origin ${org.lat.toFixed(4)}, ${org.lon.toFixed(4)}\n` + rows.join('\n'));
    // half a lap away: the other side of the globe (latitude mirrored, longitude + 180); a whole lap: the same label
    const z0 = nav.toGeo(0, 0), zh = nav.toGeo(0, L), zl = nav.toGeo(0, 2 * L);
    expect(near(zh.lat, -z0.lat, 1e-7)).toBe(true); expect(lonNear(zh.lon, z0.lon + 180, 1e-7)).toBe(true);
    expect(near(zl.lat, z0.lat, 1e-7)).toBe(true); expect(lonNear(zl.lon, z0.lon, 1e-7)).toBe(true);
  });
  test('over the pole the latitude falls again and the longitude jumps by 180 degrees', () => {
    const zp = (org.lat - 90) / D;   // the north pole line (z < 0: north)
    const a = nav.toGeo(100, zp + 50), b = nav.toGeo(100, zp), c = nav.toGeo(100, zp - 50), d = nav.toGeo(100, zp - 5000), e = nav.toGeo(100, zp + 5000);
    expect(near(b.lat, 90, 1e-7)).toBe(true);
    expect(a.lat).toBeLessThan(90); expect(near(a.lat, 90 - 50 * D, 1e-7)).toBe(true);
    expect(near(c.lat, a.lat, 1e-7)).toBe(true);                // the mirrored point shows the same latitude
    expect(lonNear(c.lon, a.lon + 180, 1e-7)).toBe(true);       // and the other half of the globe
    expect(near(d.lat, e.lat, 1e-7)).toBe(true); expect(lonNear(d.lon, e.lon + 180, 1e-7)).toBe(true);
    // the south pole too
    const zs = (org.lat + 90) / D, s1 = nav.toGeo(100, zs - 50), s2 = nav.toGeo(100, zs + 50);
    expect(near(s1.lat, s2.lat, 1e-7)).toBe(true); expect(lonNear(s2.lon, s1.lon + 180, 1e-7)).toBe(true);
    expect(near(s1.lat, -90 + 50 * D, 1e-7)).toBe(true);
  });
  test('latitude and longitude are periodic in WORLD_P and longitude stays in -180..180', () => {
    for (let i = 0; i < 400; i++) {
      const x = (rnd() - 0.5) * 8e5, z = (rnd() - 0.5) * 8e5, k = Math.floor((rnd() - 0.5) * 8), m = Math.floor((rnd() - 0.5) * 8);
      const g = nav.toGeo(x, z), h = nav.toGeo(x + k * WORLD_P, z + m * WORLD_P), r = ref(x, z);
      expect(near(g.lat, h.lat, 1e-6)).toBe(true); expect(lonNear(g.lon, h.lon, 1e-6)).toBe(true);
      expect(near(g.lat, r.lat, 1e-6)).toBe(true); expect(lonNear(g.lon, r.lon, 1e-6)).toBe(true);
      expect(g.lon).toBeGreaterThanOrEqual(-180); expect(g.lon).toBeLessThan(180);
    }
  });
});

describe('toGeo / fromGeo / parseCoords', () => {
  test('fromGeo(toGeo(p)) returns p when asked next to p, in every lap', () => {
    for (let i = 0; i < 600; i++) {
      const x = (rnd() - 0.5) * 6e5, z = (rnd() - 0.5) * 6e5, g = nav.toGeo(x, z);
      if (Math.abs(g.lat) > 89.99) continue;
      const p = nav.fromGeo(g.lat, g.lon, {}, x, z);
      expect(near(p.x, x, 1e-4)).toBe(true); expect(near(p.z, z, 1e-4)).toBe(true);
    }
  });
  test('fromGeo answers with a place that has the label, and no other lap of it is nearer', () => {
    for (let i = 0; i < 600; i++) {
      const x = (rnd() - 0.5) * WORLD_P, z = (rnd() - 0.5) * WORLD_P, g = nav.toGeo(x, z);
      if (Math.abs(g.lat) > 89.99) continue;
      const nx = x + (rnd() - 0.5) * 3e5, nz = z + (rnd() - 0.5) * 3e5, p = nav.fromGeo(g.lat, g.lon, {}, nx, nz), q = nav.toGeo(p.x, p.z);
      expect(near(q.lat, g.lat, 1e-6)).toBe(true); expect(lonNear(q.lon, g.lon, 1e-6)).toBe(true);
      const d0 = Math.hypot(p.x - nx, p.z - nz);
      for (const kx of [-1, 0, 1]) for (const kz of [-1, 0, 1]) expect(d0).toBeLessThanOrEqual(Math.hypot(p.x + kx * WORLD_P - nx, p.z + kz * WORLD_P - nz) + 1e-6);
    }
  });
  test('the two sides of the pole: the nearer one is chosen', () => {
    // m lies over the north pole line, s on the near side half a lap round: they carry the same label (same latitude, the longitude 180 apart on the ramp)
    const zp = (org.lat - 90) / D, x = 4000, m = { x, z: zp - 300 }, s = { x: x + HALF, z: zp + 300 };
    const gm = nav.toGeo(m.x, m.z), gs = nav.toGeo(s.x, s.z);
    expect(near(gm.lat, gs.lat, 1e-7)).toBe(true); expect(lonNear(gm.lon, gs.lon, 1e-7)).toBe(true);
    const atM = nav.fromGeo(gm.lat, gm.lon, {}, m.x + 10, m.z - 10), atS = nav.fromGeo(gm.lat, gm.lon, {}, s.x + 10, s.z + 10);
    expect(near(atM.x, m.x, 1e-3) && near(atM.z, m.z, 1e-3)).toBe(true);
    expect(near(atS.x, s.x, 1e-3) && near(atS.z, s.z, 1e-3)).toBe(true);
  });
  test('parseCoords(fmtPos(x, z)) comes back near the given frame position, in any lap', () => {
    for (let i = 0; i < 300; i++) {
      const x = (rnd() - 0.5) * 7e5, z = (rnd() - 0.5) * 7e5, f = nav.fmtPos(x, z), g = nav.toGeo(x, z);
      if (Math.abs(g.lat) > 89.9) continue;
      nav.setNear(x + (rnd() - 0.5) * 2000, z + (rnd() - 0.5) * 2000);
      const p = nav.parseCoords(f.lat + ' ' + f.lon);
      expect(p).not.toBe(null);
      expect(wdist(p.x, p.z, x, z)).toBeLessThan(0.2);   // 0.01 arc minutes = 3.7 cm
      expect(Math.hypot(p.x - x, p.z - z)).toBeLessThan(0.2);   // in the frame of the player, not a lap away
    }
    nav.setNear(0, 0);
  });
  test('parseCoords takes the usual spellings and refuses nonsense', () => {
    nav.setNear(0, 0);
    const a = nav.parseCoords('12 34.52 N 045 12.31 E'), b = nav.parseCoords('12°34,52′N 45°12,31′E'), c = nav.parseCoords('12.5754 N 45.2052 E'), d = nav.parseCoords('12.5754 45.2052');
    for (const p of [a, b, c, d]) expect(p).not.toBe(null);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.5); expect(Math.hypot(a.x - c.x, a.z - c.z)).toBeLessThan(5); expect(Math.hypot(c.x - d.x, c.z - d.z)).toBeLessThan(1e-6);
    expect(nav.parseCoords('91 N 10 E')).toBe(null); expect(nav.parseCoords('10 N 181 E')).toBe(null); expect(nav.parseCoords('hello')).toBe(null);
  });
  test('trackSample moves the point fromGeo answers near (the sub position of the frame)', () => {
    nav.trackClear(); nav.trackSample(5 * WORLD_P + 100, -3 * WORLD_P - 200);
    const g = nav.toGeo(5 * WORLD_P + 100, -3 * WORLD_P - 200), p = nav.fromGeo(g.lat, g.lon);
    expect(near(p.x, 5 * WORLD_P + 100, 1e-3) && near(p.z, -3 * WORLD_P - 200, 1e-3)).toBe(true);
    nav.trackClear(); nav.setNear(0, 0);
  });
});

describe('bearings, distances, targets and buoys take the short way', () => {
  test('across the seam', () => {
    expect(nav.bearing(HALF - 100, 0, -HALF + 100, 0)).toBeCloseTo(90, 9);
    expect(nav.bearing(-HALF + 100, 0, HALF - 100, 0)).toBeCloseTo(270, 9);
    expect(nav.bearing(0, HALF - 50, 0, -HALF + 50)).toBeCloseTo(180, 9);   // +z is south: the short way is south across the seam
    expect(nav.bearing(0, -HALF + 50, 0, HALF - 50)).toBeCloseTo(0, 9);
    expect(nav.dist(HALF - 100, 0, -HALF + 100, 0)).toBeCloseTo(200, 9);
    expect(nav.dist(HALF - 30, HALF - 40, -HALF + 30, -HALF + 40)).toBeCloseTo(100, 9);
    // frames far from the origin: the same
    expect(nav.dist(3 * WORLD_P + HALF - 100, -2 * WORLD_P, 3 * WORLD_P + HALF + 100, -2 * WORLD_P)).toBeCloseTo(200, 6);
    expect(nav.bearing(3 * WORLD_P + HALF - 100, 0, -4 * WORLD_P - HALF + 100, 0)).toBeCloseTo(90, 9);
    // never more than half a lap per axis
    expect(nav.dist(0, 0, WORLD_P * 0.6, 0)).toBeCloseTo(WORLD_P * 0.4, 6);
  });
  test('heading of a forward vector and angle differences are plain', () => {
    expect(nav.headingOf(0, -1)).toBeCloseTo(0, 9); expect(nav.headingOf(1, 0)).toBeCloseTo(90, 9); expect(nav.headingOf(0, 1)).toBeCloseTo(180, 9); expect(nav.headingOf(-1, 0)).toBeCloseTo(270, 9);
    expect(nav.angleDiff(350, 10)).toBe(20); expect(nav.angleDiff(10, 350)).toBe(-20);
  });
  test('targets and buoys are stored canonical', () => {
    nav.initNav(5, false);
    nav.setTarget({ kind: 'point', x: HALF + 10, z: -HALF - 10 + 3 * WORLD_P });
    const tg = nav.getTarget(); expect(near(tg.x, -HALF + 10, 1e-6)).toBe(true); expect(near(tg.z, -HALF - 10 + WORLD_P, 1e-6)).toBe(true);
    nav.clearTarget();
    nav.setBeaconCap(12);
    const b = nav.addBeacon(2 * WORLD_P + 1234.56, -WORLD_P + 77.77, -30);
    expect(near(b.x, 1234.6, 1e-6)).toBe(true); expect(near(b.z, 77.8, 1e-6)).toBe(true);
    const e = nav.addBeacon(HALF - 0.04, 0, 0); expect(e.x).toBeGreaterThanOrEqual(-HALF); expect(e.x).toBeLessThan(HALF);
    nav.removeBeacon(b.id); nav.removeBeacon(e.id);
  });
  test('a saved buoy list from before the wrap is read back canonical', () => {
    store.set('drift-beacons-77', JSON.stringify({ b: [{ id: 1, name: '', x: 100.5, z: -200.5, y: -3, t: 1 }, { id: 2, name: 'far', x: HALF + 5, z: 0, y: 0, t: 2 }], n: 3 }));
    nav.initNav(77, true);
    const bs = nav.getBeacons(); expect(bs.length).toBe(2); expect(bs[0].x).toBe(100.5); expect(bs[0].z).toBe(-200.5); expect(near(bs[1].x, -HALF + 5, 1e-6)).toBe(true);
    store.delete('drift-beacons-77'); nav.initNav(5, false);
  });
});

describe('round the world and the pole (circ.js)', () => {
  const said = [], logged = [];
  const game = { say: (m) => { said.push(m); }, logbook: { around: (s) => logged.push(s) }, fleet: { active: 'lemon' } };
  circMod.circ.bind(game);
  const drive = (x0, z0, dx, dz, n, dt = 1) => { let x = x0, z = z0; for (let i = 0; i < n; i++) { x += dx; z += dz; circMod.circ.update(x, z, dt); } return [x, z]; };
  const count = (m) => said.filter((s) => s === m).length;

  test('one lap along each axis: the message and the logbook entry come once, the state is stored', () => {
    nav.initNav(21, true); said.length = 0; logged.length = 0;
    circMod.circ.skip(); circMod.circ.update(0, 0, 1);
    let [x, z] = drive(0, 0, 60, 0, Math.ceil(WORLD_P / 60) + 5);
    expect(circMod.state().ax).toBeGreaterThanOrEqual(WORLD_P); expect(circMod.state().done).toBe(0); expect(count('You sailed around the world')).toBe(0);
    [x, z] = drive(x, z, 0, 60, Math.ceil(WORLD_P / 60) + 5);
    const s = circMod.state(); expect(s.az).toBeGreaterThanOrEqual(WORLD_P); expect(s.done).toBeGreaterThan(0);
    expect(count('You sailed around the world')).toBe(1); expect(logged).toEqual(['lemon']);
    drive(x, z, -60, 0, 400); drive(x, z, 0, -60, 400);
    expect(count('You sailed around the world')).toBe(1); expect(logged.length).toBe(1);
    const doc = JSON.parse(store.get('drift-circ-21'));
    expect(doc.v).toBe(1); expect(doc.done).toBe(s.done); expect(doc.ax).toBeGreaterThanOrEqual(WORLD_P); expect(Object.keys(doc).sort()).toEqual(['ax', 'az', 'done', 'nx', 'nz', 'v']);
  });
  test('a teleport is not travel', () => {
    nav.initNav(22, true); said.length = 0; circMod.circ.skip(); circMod.circ.update(0, 0, 1);
    circMod.circ.update(70000, 70000, 1); circMod.circ.update(70010, 70000, 1);
    const s = circMod.state(); expect(s.ax).toBeLessThan(20); expect(s.az).toBe(0);
    circMod.circ.skip(); circMod.circ.update(-70000, 0, 1); circMod.circ.update(-69990, 0, 1);
    expect(circMod.state().ax).toBeLessThan(40); expect(said.length).toBe(0);
  });
  test('the pole message: once per crossing, quiet while wobbling over the line', () => {
    nav.initNav(23, false); said.length = 0;
    const zp = (nav.navOrigin().lat - 90) / D;   // the north pole line
    circMod.circ.skip(); circMod.circ.update(0, zp + 400, 1);
    let [x, z] = drive(0, zp + 400, 0, -10, 50);   // 400 m south of the line, 10 m a frame north: crosses after 44 frames
    expect(z).toBeLessThan(zp); expect(count('You crossed the pole')).toBe(1);
    // wobble +-15 m around the line: nothing
    for (let i = 0; i < 200; i++) circMod.circ.update(x, zp + (i % 2 ? 15 : -15), 1);
    expect(count('You crossed the pole')).toBe(1);
    // and back over it: a second crossing, once
    drive(x, zp - 15, 0, 10, 60);
    expect(count('You crossed the pole')).toBe(2);
    // the first update of a session says nothing
    said.length = 0; circMod.circ.skip(); circMod.circ.update(0, zp - 100, 1); circMod.circ.update(0, zp - 99, 1);
    expect(said.length).toBe(0);
  });
});
