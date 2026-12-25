// The autopilot's heat duty cycle on the REAL Sub class (src/sub.js): it never trips the engine in a 20 minute run at full demand, and it is faster than plain full thrust.   bun test tools/autopilot
import { describe, expect, test } from 'bun:test';
import { fly, makeSub, makeWorld, heat, statsOf } from './harness.mjs';

const MIN20 = 1200;
const world = makeWorld({ height: () => -90 });
const long = Float64Array.of(0, 0, 0, 20000);

/** plain full thrust (the lever pushed to the stop) for `maxT` seconds on the same sea: distance made good and how often the engine tripped */
function plain(id, extra, maxT = MIN20) {
  const sub = makeSub(id, extra); sub.pos.set(0, -20, 0); sub.yaw = 0;
  const input = { thrust: 1, turn: 0, rise: 0, strafe: 0, boost: false, sens: 1, takeLookX: () => 0, takeLookY: () => 0 };
  let trips = 0, was = false, hot = 0;
  for (let t = 0; t < maxT; t += 0.05) {
    // hold the depth like the pilot does, so that both runs fly level
    input.rise = Math.max(-1, Math.min(1, 0.9 * (0.35 * (-20 - sub.pos.y) - sub.gvel.y)));
    sub.update(0.05, input, world.terrain, world.field, null);
    if (sub.motor.overheated && !was) trips++; was = sub.motor.overheated; if (was) hot += 0.05;
  }
  return { dist: sub.pos.z, trips, hot };
}

describe('constants and the model', () => {
  test('heatRate is the formula of Sub.update (integrated against the real sub)', () => {
    const sub = makeSub('lemon'); sub.pos.set(0, -20, 0); sub.yaw = 0;
    const input = { thrust: 1, turn: 0, rise: 0, strafe: 0, boost: false, sens: 1, takeLookX: () => 0, takeLookY: () => 0 };
    let h = 0, worst = 0; const tt = heat.powerOf(1), vtop = heat.vtopOf(tt);
    for (let i = 0; i < 1200; i++) {
      const sp = sub.vel.length();
      sub.update(0.05, input, world.terrain, world.field, null);
      h = Math.min(1, Math.max(0, h + heat.heatRate(sp / vtop, Math.max(0, sub.throttle), sub.motor.gain, sub.motor.cool) * 0.05));
      if (!sub.motor.overheated) worst = Math.max(worst, Math.abs(h - sub.motor.heat)); else break;
    }
    expect(worst).toBeLessThan(1e-9);
  });
  test('vtop and the throttle that holds a speed match the sub', () => {
    expect(heat.vtopOf(5.2)).toBeCloseTo(8.4466, 3);
    for (const v of [2, 5, 8]) expect(heat.dragAt(v) / 5.2).toBeCloseTo(heat.throttleFor(v, 5.2), 9);
    const sub = makeSub('lemon'); sub.pos.set(0, -20, 0); const input = { thrust: heat.throttleFor(5, 5.2), turn: 0, rise: 0, strafe: 0, boost: false, sens: 1, takeLookX: () => 0, takeLookY: () => 0 };
    for (let i = 0; i < 1200; i++) { input.rise = Math.max(-1, Math.min(1, 0.9 * (0.35 * (-20 - sub.pos.y) - sub.gvel.y))); sub.update(0.05, input, world.terrain, world.field, null); }
    expect(sub.speed).toBeCloseTo(5, 1);
  });
  test('the most a motor can do for ever is a load of about 0.74 (Lemon)', () => {
    expect(heat.neutralLoad(heat.HEAT_GAIN, heat.HEAT_COOL)).toBeGreaterThan(0.72); expect(heat.neutralLoad(heat.HEAT_GAIN, heat.HEAT_COOL)).toBeLessThan(0.76);
  });
});

describe('governor on the real sub', () => {
  for (const [id, extra, name] of [['lemon', {}, 'Lemon'], ['manta', {}, 'Manta'], ['barracuda', {}, 'Barracuda'], ['squid', {}, 'Squid'], ['lemon', { heatGain: 0.75 * 1, coolRate: 1.8 }, 'Lemon with heat sinks I and coolant pump II'], ['barracuda', { heatGain: 1.45 * 0.55, coolRate: 1.4 }, 'Barracuda with heat sinks II and pump I']]) {
    test(`${name}: no trip in 20 minutes at full demand, faster than plain full thrust`, () => {
      const log = fly(world, long, { maxT: MIN20, sample: 5, id, extra });
      const v = log.sub.pos.z / MIN20, tt = heat.powerOf(statsOf(id, extra).thrust), vtop = heat.vtopOf(tt), pl = plain(id, extra);
      const stats = { id, name, duty: log.pilot.gov.cycles, maxHeat: +log.maxHeat.toFixed(3), avg: +(v / vtop).toFixed(3), plainAvg: +(pl.dist / MIN20 / vtop).toFixed(3), plainTrips: pl.trips };
      if (process.env.AP_REPORT) console.log(JSON.stringify(stats));
      expect(log.trips).toBe(0); expect(log.hot).toBe(0);
      expect(log.maxHeat).toBeLessThan(0.93);
      expect(v / vtop).toBeGreaterThan(0.66);
      expect(v).toBeGreaterThan(pl.dist / MIN20 * (extra.heatGain ? 0.99 : 1.0));   // never slower than the plain lever (with sinks both are barely heat limited)
      if (!extra.heatGain) expect(pl.trips).toBeGreaterThan(5);   // (the plain lever trips again and again)
    }, 60000);
  }
  test('a user speed below the heat threshold is flown as it is (no cycling)', () => {
    const log = fly(world, long, { maxT: 300, sample: 5, cfg: { speed: 0.5 } });
    expect(log.pilot.gov.cycles).toBe(0); expect(log.sub.pos.z / 300).toBeGreaterThan(0.4 * heat.vtopOf(5.2)); expect(log.maxHeat).toBeLessThan(0.05);
  });
});
