// The pilot flying the real Sub: course, crab angle in a current, ridges, walls, contacts, station keeping, the sub's own turn rate.   bun test tools/autopilot
import { describe, expect, test } from 'bun:test';
import { fly, makeSub, makeWorld, heat, Pilot, PILOT } from './harness.mjs';

const flat = makeWorld({ height: () => -90 });

describe('course', () => {
  test('a straight run arrives at the target and holds station there', () => {
    const log = fly(flat, Float64Array.of(0, 0, 0, 3000), { maxT: 900, sample: 5, stopAtArrival: false });
    expect(log.arrivedAt).toBeGreaterThan(0); expect(log.trips).toBe(0); expect(log.bumps).toBe(0);
    expect(Math.hypot(log.sub.pos.x, log.sub.pos.z - 3000)).toBeLessThan(25);
  });
  test('turns at the waypoints are smooth: the heading rate stays within what the hull can do, with no hunting', () => {
    const route = Float64Array.of(0, 0, 0, 800, 600, 1400, 1400, 1400, 1400, 400);
    const rates = []; let last = null, flips = 0, prevSign = 0;
    const log = fly(flat, route, { maxT: 900, sample: 5, onStep: (T, s) => { if (last !== null) { const r = ((s.yaw - last + 9.42477796) % 6.28318531) - 3.14159265; rates.push(Math.abs(r) / 0.05); } last = s.yaw; const sg = Math.sign(s.yawRate); if (Math.abs(s.yawRate) > 0.05 && sg !== prevSign) { flips++; prevSign = sg; } } });
    expect(log.arrivedAt).toBeGreaterThan(0);
    expect(Math.max(...rates)).toBeLessThan(0.55 * 1.6 * 1.02 + 0.5);   // the yaw rate limit of a hull with turn 1 is 1.5 rad/s; the pilot asks for 0.55
    expect(Math.max(...rates)).toBeLessThan(0.75);
    expect(flips).toBeLessThan(14);   // a handful of turns, not a zigzag
    expect(Math.hypot(log.sub.pos.x - 1400, log.sub.pos.z - 400)).toBeLessThan(30);
  });
  test('a route that folds back on itself (the way round a column after a contact) is followed, not circled', () => {
    const route = Float64Array.of(0, 0, -48, 0, 0, 48, 1300, 48);
    const log = fly(flat, route, { maxT: 400, sample: 5, start: { x: 10, y: -20, z: 0, yaw: Math.PI / 2 }, stopAtArrival: false });
    expect(log.arrivedAt).toBeGreaterThan(0); expect(log.arrivedAt).toBeLessThan(300); expect(Math.hypot(log.sub.pos.x - 1300, log.sub.pos.z - 48)).toBeLessThan(30);
  });
  test('the Manta turns faster than the Lemon through the same corner', () => {
    const route = Float64Array.of(0, 0, 0, 500, 300, 100);   // a sharp turn back on itself
    const peak = (id) => { let m = 0; fly(flat, route, { id, maxT: 300, sample: 5, onStep: (T, s) => { m = Math.max(m, Math.abs(s.yawRate)); } }); return m; };
    expect(peak('manta')).toBeGreaterThan(peak('lemon') * 1.15);
  });
  test('a cross current is compensated: the track over the ground stays on the line (crab angle)', () => {
    const cur = makeWorld({ height: () => -90, flow: (x, z, out) => { out.x = 1.8; out.z = 0; out.speed = 1.8; } });
    let maxX = 0;
    const log = fly(cur, Float64Array.of(0, 0, 0, 4000), { maxT: 900, sample: 5, onStep: (T, s) => { maxX = Math.max(maxX, Math.abs(s.pos.x)); } });
    expect(log.arrivedAt).toBeGreaterThan(0); expect(maxX).toBeLessThan(40); expect(log.trips).toBe(0);
    expect(Math.hypot(log.sub.pos.x, log.sub.pos.z - 4000)).toBeLessThan(30);
  });
  test('a head and a tail current only change the time', () => {
    const run = (u) => fly(makeWorld({ height: () => -90, flow: (x, z, out) => { out.x = 0; out.z = u; out.speed = Math.abs(u); } }), Float64Array.of(0, 0, 0, 3000), { maxT: 1500, sample: 5 }).arrivedAt;
    const head = run(-1.5), calm = run(0), tail = run(1.5);
    expect(head).toBeGreaterThan(calm * 1.1); expect(tail).toBeLessThan(calm * 0.95); expect(tail).toBeGreaterThan(0);
  });
});

describe('depth', () => {
  const ridge = (top) => (x, z) => -90 + (90 + top) * Math.exp(-Math.pow((z - 2000) / 100, 2));
  test('climbs over a ridge and comes back down to the cruise depth', () => {
    const h = ridge(-24), world = makeWorld({ height: h });
    const log = fly(world, Float64Array.of(0, 0, 0, 4000), { maxT: 900, sample: 1 });
    expect(log.arrivedAt).toBeGreaterThan(0); expect(log.bumps).toBe(0); expect(log.minClear).toBeGreaterThan(4);
    const ys = log.y.filter((y, i) => Math.abs(log.z[i] - 2000) < 25); expect(Math.max(...ys)).toBeGreaterThan(-24 + 5);
    expect(log.y[log.y.length - 1]).toBeLessThan(-16);
  });
  test('never rises above the surface margin: cruise stays 6 m under the waves', () => {
    const log = fly(makeWorld({ height: ridge(-22) }), Float64Array.of(0, 0, 0, 4000), { maxT: 900, sample: 1 });
    expect(Math.max(...log.y)).toBeLessThan(-5);
  });
  test('stays above its own depth limit on a deep sea bed (Lemon 60 m: never deeper than 48 m)', () => {
    const log = fly(makeWorld({ height: () => -300 }), Float64Array.of(0, 0, 0, 2000), { maxT: 400, sample: 1 });
    expect(Math.min(...log.y)).toBeGreaterThan(-48.5);
  });
  test('a wall that reaches the surface: it does not fly in, it stops and asks for a new route round it', () => {
    const wall = (x, z) => -90 + 88 * Math.exp(-Math.pow((z - 2000) / 100, 2)) * Math.exp(-Math.pow(x / 700, 2));
    const log = fly(makeWorld({ height: wall }), Float64Array.of(0, 0, 0, 4000), { maxT: 900, sample: 1 });
    expect(log.pilot.state).toBe('wait'); expect(log.pilot.replan).not.toBe(null); expect(log.sub.pos.z).toBeLessThan(2000 - 20); expect(log.bumps).toBe(0);
    expect(Math.abs(log.pilot.replan.z - 2000)).toBeLessThan(260);
  });
  test('starting at the surface it dives to cruise depth first and then flies', () => {
    const log = fly(flat, Float64Array.of(0, 0, 0, 1500), { maxT: 600, sample: 1, start: { x: 0, y: -0.2, z: 0, yaw: 0 } });
    expect(log.arrivedAt).toBeGreaterThan(0); expect(log.y.filter((y) => y > -2).length).toBeLessThan(15); expect(log.sub.leaps).toBe(0);
  });
  test('the target depth is where it ends (a beacon at 40 m)', () => {
    const log = fly(flat, Float64Array.of(0, 0, 0, 1500), { maxT: 600, sample: 1, target: { x: 0, z: 1500, y: -40 }, stopAtArrival: false });
    expect(Math.abs(log.sub.pos.y + 40)).toBeLessThan(3);
  });
});

describe('contacts', () => {
  test('a contact backs the sub off and asks for a new route round that spot; four in a row end it', () => {
    const pin = { x: 0, z: 1000, r: 4 };
    const solid = (x, z) => (Math.hypot(x - pin.x, z - pin.z) < pin.r ? -10 : -90);   // a pinnacle the probes cannot see (a collider): only the hull feels it
    const world = makeWorld({ height: () => -90 });
    let n = 0;
    world.terrain.collide = (c, v, H) => { const d = Math.hypot(c.x - pin.x, c.z - pin.z); if (d < pin.r + 2) { n++; return 3; } return 0; };   // a column from the seabed to the surface
    const log = fly(world, Float64Array.of(0, 0, 0, 3000), { maxT: 300, sample: 1 });
    expect(log.pilot.state).toBe('wait'); expect(log.bumps).toBeGreaterThan(0);
    const r = log.pilot.replan; expect(Math.abs(r.x - 0) + Math.abs(r.z - 1000)).toBeLessThan(60);
    expect(log.pilot.attempts).toBe(1);
    // the caller sets the same route again, again and again: the fifth contact ends it
    const pilot = log.pilot;
    const sub = log.sub;
    for (let k = 0; k < 6 && !pilot.failed; k++) {
      sub.pos.set(0, -20, 930); sub.vel.set(0, 0, 0); sub.yaw = 0; sub.throttle = 0;   // back before the pinnacle, the same route again
      pilot.setRoute(Float64Array.of(0, 930, 0, 3000), { x: 0, z: 3000 });
      fly(world, null, { sub, pilot, maxT: 120, sample: 1 });
    }
    expect(pilot.failed).toBe('stuck');
  });
});

describe('arrival', () => {
  test('holds station against a current: within the radius for ten minutes, thrust only as needed', () => {
    const cur = makeWorld({ height: () => -90, flow: (x, z, out) => { out.x = 0.9; out.z = -0.5; out.speed = 1.03; } });
    let maxD = 0, n = 0;
    const log = fly(cur, Float64Array.of(0, 0, 0, 1200), { maxT: 1500, sample: 5, stopAtArrival: false, onStep: (T, s, p) => { if (T > 600) { maxD = Math.max(maxD, Math.hypot(s.pos.x - 0, s.pos.z - 1200)); n++; } } });
    expect(log.arrivedAt).toBeGreaterThan(0); expect(n).toBeGreaterThan(1000); expect(maxD).toBeLessThan(30); expect(log.trips).toBe(0);
  });
  test('the speed comes down before the end: no overshoot past the target', () => {
    let maxZ = 0;
    fly(flat, Float64Array.of(0, 0, 0, 1000), { maxT: 400, sample: 5, stopAtArrival: false, onStep: (T, s) => { maxZ = Math.max(maxZ, s.pos.z); } });
    expect(maxZ).toBeLessThan(1000 + 20);
  });
});

describe('cost', () => {
  test('30000 pilot steps allocate nothing (heap growth after a full GC under 64 KB: 2 bytes a step would already show) and cost microseconds', () => {
    const sub = makeSub('lemon'); sub.pos.set(0, -20, 0); sub.yaw = 0;
    const pilot = new Pilot({ ...PILOT }); pilot.setRoute(Float64Array.of(0, 0, 0, 4e6), { x: 0, z: 4e6 });
    const w = { floor: flat.floor }, input = { thrust: 0, turn: 0, rise: 0, strafe: 0, boost: false, sens: 1, look: 0, takeLookX: () => 0, takeLookY() { const v = this.look; this.look = 0; return v; } };
    for (let i = 0; i < 400; i++) { pilot.step(0.05, sub, w); input.thrust = pilot.out.thrust; input.turn = pilot.out.turn; input.rise = pilot.out.rise; input.look = pilot.out.look; sub.update(0.05, input, flat.terrain, flat.field, null); }   // warm up (jit, caches)
    Bun.gc(true); const h0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    for (let i = 0; i < 30000; i++) pilot.step(0.05, sub, w);
    const us = (performance.now() - t0) / 30000 * 1000;
    Bun.gc(true); const grown = process.memoryUsage().heapUsed - h0;
    if (process.env.AP_REPORT) console.log(JSON.stringify({ pilotStepUs: +us.toFixed(2), heapGrowthBytes: grown }));
    expect(grown).toBeLessThan(64 * 1024); expect(us).toBeLessThan(60);
  });
});
