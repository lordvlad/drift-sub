// The autopilot record (serialization, validation) and the offline model (advance), also against the live sub.   bun test tools/autopilot
import { describe, expect, test } from 'bun:test';
import { fly, makeWorld, heat, statsOf } from './harness.mjs';
const { makeRecord, serialize, parseRecord, advance, etaSeconds, withState, MAX_AGE, EFFICIENCY, RECORD_V } = await import('../../src/autopilot/record.js');
const { toCanonical, unwrap, routeLength } = await import('../../src/autopilot/route.js');
const { HALF, WORLD_P, wrap } = await import('../../src/world-size.js');

const NOW = 1.8e12;
const LEMON = { vtop: heat.vtopOf(5.2), gain: 0.0365, cool: 0.034 };
const rec = (o = {}) => makeRecord({ seed: 5, wall: NOW - 1000, mode: 'underway', sub: 'lemon', tgt: { kind: 'point', name: 'x', x: 0, z: 9000 }, route: [0, 0, 0, 9000], seg: 0, off: 0, x: 0, z: 0, y: -18, yaw: 0, speed: 0, heat: 0, hot: false, phase: 'full', ...LEMON, cap: 1, short: 0, arriveR: 25, ...o });
const ok = (r, o = {}) => parseRecord(serialize(r), { seed: 5, now: NOW, ...o });

describe('record', () => {
  test('round trip keeps everything that matters, version 1', () => {
    const r = rec({ x: 12.34, z: -5.55, y: -17.77, yaw: 1.23456, heat: 0.4567, phase: 'cool', speed: 4.66, off: 321.987, route: [0, 0, 100.5, 200.5, 50, 900], seg: 1 });
    expect(r.v).toBe(RECORD_V);
    const p = ok(r);
    expect(p).not.toBe(null);
    expect(p.route).toEqual([0, 0, 100.5, 200.5, 50, 900]); expect(p.seg).toBe(1); expect(p.off).toBe(322); expect(p.phase).toBe('cool'); expect(p.heat).toBe(0.457); expect(p.tgt.z).toBe(9000);
    expect(p.mode).toBe('underway'); expect(p.sub).toBe('lemon'); expect(p.arriveR).toBe(25);
  });
  test('another seed, another version, unreadable, stale, from the future, a broken route or numbers: dropped', () => {
    const r = rec();
    expect(ok(r, { seed: 6 })).toBe(null);
    expect(parseRecord(serialize({ ...r, v: 2 }), { seed: 5, now: NOW })).toBe(null);
    for (const bad of ['', 'x', '{', 'null', '[]', '{"v":1}']) expect(parseRecord(bad, { seed: 5, now: NOW })).toBe(null);
    expect(parseRecord(null, { seed: 5, now: NOW })).toBe(null);
    expect(ok(rec({ wall: NOW - MAX_AGE - 1 }))).toBe(null); expect(ok(rec({ wall: NOW - MAX_AGE + 5000 }))).not.toBe(null);
    expect(ok(rec({ wall: NOW + 3 * 864e5 }))).toBe(null);
    expect(ok(rec({ route: [0, 0] }))).toBe(null); expect(ok(rec({ route: [0, 0, 1, 2, 3] }))).toBe(null); expect(ok(rec({ route: [0, 0, 1, null] }))).toBe(null);
    expect(ok(rec({ seg: 1 }))).toBe(null);   // beyond the last segment
    expect(ok(rec({ heat: 1.4 }))).toBe(null); expect(ok(rec({ vtop: 0 }))).toBe(null); expect(ok(rec({ cap: 0 }))).toBe(null); expect(ok({ ...rec(), mode: 'flying' })).toBe(null);
    expect(ok({ ...rec(), tgt: null })).toBe(null); expect(ok({ ...rec(), x: 'a' })).toBe(null);
    expect(ok({ ...rec(), route: Array(12002).fill(1) })).toBe(null);
  });
});

describe('offline model', () => {
  const flat = (len) => rec({ route: [0, 0, 0, len], tgt: { kind: 'point', x: 0, z: len } });
  test('progress for given elapsed times: the duty cycle average, linear in time, capped at the end', () => {
    const r = flat(30000), v = (t) => advance(r, t).fz / t;
    const avg = heat.neutralLoad(LEMON.gain, LEMON.cool) * LEMON.vtop * EFFICIENCY;
    expect(v(1800)).toBeGreaterThan(avg * 0.93); expect(v(1800)).toBeLessThan(avg * 1.07);
    expect(v(4000)).toBeGreaterThan(avg * 0.95); expect(v(4000)).toBeLessThan(avg * 1.03);
    const a = advance(r, 600), b = advance(r, 1200); expect(b.fz).toBeGreaterThan(a.fz * 1.8);
    expect(advance(r, 0).fz).toBe(0); expect(advance(r, 0).mode).toBe('underway');
  });
  test('a route that ends: arrived, at the target, standing, cooled in the rest of the time', () => {
    const r = flat(3000), st = advance(r, 3600);
    expect(st.mode).toBe('arrived'); expect(st.left).toBe(0); expect(Math.hypot(st.x, st.z - 3000)).toBeLessThan(0.01); expect(st.speed).toBe(0);
    expect(st.tEnd).toBeGreaterThan(3000 / LEMON.vtop); expect(st.tEnd).toBeLessThan(3000 / (0.5 * LEMON.vtop)); expect(st.flown).toBeLessThan(3600);
    expect(st.heat).toBe(0); expect(st.hot).toBe(false);   // 3600 s is far more than the cool-off
    const late = advance(r, st.tEnd + 5); expect(late.heat).toBeGreaterThan(0.2);   // ... but five seconds after the arrival the motor is still warm
  });
  test('an arrived record stays where it is', () => {
    const r = rec({ mode: 'arrived', seg: 0, off: 9000, x: 0, z: 9000 }), st = advance(r, 1e6);
    expect(st.mode).toBe('arrived'); expect(st.z).toBeCloseTo(9000, 3);
  });
  test('the heat state is part of the answer: a hot motor on the way, the phase of the duty cycle, a tripped motor', () => {
    const hot = advance(flat(30000), 40); expect(hot.heat).toBeGreaterThan(0.5); expect(hot.hot).toBe(false);
    const cool = advance(flat(30000), 120);
    expect(['full', 'cool']).toContain(cool.phase); expect(cool.heat).toBeLessThan(0.85);
    const tripped = advance(rec({ heat: 1, hot: true, route: [0, 0, 0, 30000] }), 10);   // an overheated start: flown at the cooling speed until it is released
    expect(tripped.hot).toBe(true); expect(tripped.fz).toBeLessThan(10 * 0.56 * LEMON.vtop + 1);
    const free = advance(rec({ heat: 1, hot: true, route: [0, 0, 0, 30000] }), 100); expect(free.hot).toBe(false);
  });
  test('a cool-down start spends the time cooling, a pinned cap flies at that speed, heat sinks make it faster', () => {
    const slow = advance(rec({ cap: 0.5, route: [0, 0, 0, 30000] }), 1000); expect(slow.fz / 1000).toBeCloseTo(0.5 * LEMON.vtop * EFFICIENCY, 1); expect(slow.heat).toBe(0);
    const sinks = advance(rec({ gain: 0.0365 * 0.55, cool: 0.034 * 1.8, route: [0, 0, 0, 30000] }), 3000), plain = advance(flat(30000), 3000);
    expect(sinks.fz).toBeGreaterThan(plain.fz * 1.12);
  });
  test('currents: a tail current adds along the track, a cross current costs speed (crab), as the live sub does', () => {
    const r = flat(30000), base = advance(r, 900).fz;
    const tail = advance(r, 900, { flowAt: (x, z, o) => { o.x = 0; o.z = 1.5; } }).fz, head = advance(r, 900, { flowAt: (x, z, o) => { o.x = 0; o.z = -1.5; } }).fz, cross = advance(r, 900, { flowAt: (x, z, o) => { o.x = 2; o.z = 0; } }).fz;
    expect(tail - base).toBeGreaterThan(1.3 * 900 * 0.9); expect(base - head).toBeGreaterThan(1.3 * 900 * 0.9);
    expect(cross).toBeLessThan(base); expect(cross).toBeGreaterThan(base * 0.85);
  });
  test('routes across the seam: canonical in the record, the short way round, the answer is canonical too', () => {
    const route = toCanonical([HALF - 500, 100, HALF + 3500, 100 + 1200, HALF + 5000, 100 + 1200]);   // frame coordinates over the seam
    expect(route.every((v) => v >= -HALF && v < HALF)).toBe(true);
    const r = rec({ route, x: route[0], z: route[1], tgt: { kind: 'point', x: route[4], z: route[5] } });
    const st = advance(r, 600); expect(st.x).toBeGreaterThanOrEqual(-HALF); expect(st.x).toBeLessThan(HALF);
    const P = unwrap(route, HALF - 500, 100, 0); expect(P[2]).toBeGreaterThan(HALF);
    const arrived = advance(r, 1e5); expect(arrived.mode).toBe('arrived'); expect(Math.abs(arrived.x - route[4])).toBeLessThan(0.01); expect(arrived.z).toBeCloseTo(route[5], 2);
    expect(routeLength(P)).toBeCloseTo(Math.hypot(4000, 1200) + 1500, 0);
  });
  test('resume from the middle: advance(300) then advance(300) from that state ~ advance(600)', () => {
    const r = flat(30000), a = advance(r, 300), r2 = withState(r, a, NOW), b = advance(r2, 300), c = advance(r, 600);
    expect(b.fz).toBeGreaterThan(c.fz * 0.98); expect(b.fz).toBeLessThan(c.fz * 1.02);
    expect(serialize(r2).length).toBeLessThan(700);
  });
  test('eta is the time to the end of the route', () => {
    const r = flat(6000); expect(etaSeconds(r)).toBeCloseTo(advance(r, 1e6).tEnd, 6); expect(etaSeconds(rec({ mode: 'arrived', seg: 0, off: 9000 }))).toBe(0);
  });
  test('1000 records of an 80 km lap are advanced in a few ms each (model cost)', () => {
    const r = rec({ route: [0, 0, 20000, 0, 20000, 20000, 0, 20000, 0, 0], tgt: { x: 0, z: 0 } });
    const t0 = performance.now(); const st = advance(r, 1e7); const ms = performance.now() - t0;
    expect(st.mode).toBe('arrived'); expect(ms).toBeLessThan(60);
  });
});

describe('the model against the live sub (the real Pilot on the real Sub class, flat sea)', () => {
  const world = makeWorld({ height: () => -90 });
  for (const id of ['lemon', 'manta', 'barracuda', 'squid']) {
    test(`${id}: after 5, 15 and 30 minutes the live sub and the model are within 2.5 % along the route`, () => {
      const route = Float64Array.of(0, 0, 0, 30000), st = statsOf(id), vtop = heat.vtopOf(heat.powerOf(st.thrust));
      for (const T of [300, 900, 1800]) {
        const log = fly(world, route, { maxT: T, id, sample: 100 }), live = log.sub.pos.z;
        const m = advance(rec({ route: [0, 0, 0, 30000], vtop, gain: 0.0365 * st.heatGain, cool: 0.034 }), T);
        if (process.env.AP_REPORT) console.log(JSON.stringify({ id, T, live: Math.round(live), model: Math.round(m.fz), dev: +((m.fz / live - 1) * 100).toFixed(2) }));
        expect(Math.abs(m.fz / live - 1)).toBeLessThan(0.025);
      }
    }, 60000);
  }
});
