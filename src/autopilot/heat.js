/**
 * The motor of a sub and the autopilot's way of living with it (pure numbers, no DOM, no three.js; tools/autopilot/heat.test.mjs).
 *
 * `sub.js` owns the physics and takes its constants from here, so the controller and the offline model can never drift from it:
 *   load = speed through the water / vtop (the full-power top speed of the sub), th = the spooled throttle
 *   heat' = gain * clamp((load - HEAT_FROM) / (1 - HEAT_FROM), 0, 2) - cool * (0.15 + 0.85 * (1 - clamp(max(load, 0.6 th), 0, 1)))
 *   overheated from heat 1 until it falls to HEAT_RELEASE; overheated = thrust x HEAT_CAP and a speed limit (the engine is as good as dead for ~30 s)
 * Below load HEAT_FROM the motor only cools (the faster the slower it goes); the rate of heating is linear in the load above it, so cycling between 0.55 and 1.0 and cruising
 * steadily at the heat-neutral load give the same average (0.74 of vtop for the Lemon). The governor below does the cycle: full power until the heat reaches `backoff`
 * (well before the engine trips), then the cooling speed until it is back at `resume`, and so on. Nothing here ever lets the heat reach 1.
 */
export const HEAT_FROM = 0.6, HEAT_GAIN = 0.0365, HEAT_COOL = 0.034, HEAT_RELEASE = 0.55, HEAT_CAP = 0.35, HEAT_CAP_SPEED = 0.38, HEAT_CRAWL = 1.5;

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** thrust power of a sub (`stats.thrust` x the logbook's `tweaks.thrust`): sub.js `tt = 5.2 * ...` */
export const powerOf = (thrust, tweak = 1) => 5.2 * thrust * tweak;
/** full-power top speed through the water (m/s) for a thrust power: drag is 0.32 v + 0.035 v |v| */
export const vtopOf = (tt) => (Math.sqrt(0.1024 + 0.14 * tt) - 0.32) / 0.07;
/** the force that holds the speed v against the drag */
export const dragAt = (v) => 0.32 * v + 0.035 * v * v;
/** the throttle (0..1) that settles at the speed v (m/s) for a thrust power tt */
export const throttleFor = (v, tt) => clamp(dragAt(v) / tt, 0, 1);

/** heat rate (1/s) at a load, a spooled throttle and the sub's own gain / cool rates (`motor.gain`, `motor.cool`) */
export function heatRate(load, th, gain, cool) {
  const hot = clamp((load - HEAT_FROM) / (1 - HEAT_FROM), 0, 2), calm = 1 - clamp(Math.max(load, th * 0.6), 0, 1);
  return gain * hot - cool * (0.15 + 0.85 * calm);
}
/** the load at which the heat stays where it is (the most a motor can do for ever); `th` follows the load as a throttle would */
export function neutralLoad(gain, cool) {
  let lo = HEAT_FROM, hi = 1;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (heatRate(m, m, gain, cool) > 0) hi = m; else lo = m; }
  return (lo + hi) / 2;
}

/**
 * The duty cycle. `command(heat, overheated)` returns the load (fraction of vtop, at most `cap`) to fly: `cap` while cool enough, `coolLoad` (just under HEAT_FROM, so the motor
 * cannot gain heat even with a little vertical speed) from `backoff` until the heat is down to `resume`. `backoffFor` moves the back-off point down for a motor that heats fast
 * (Barracuda), so that the heat gained while the speed comes down never reaches the trip point.
 */
export class HeatGovernor {
  constructor(o = {}) {
    this.coolLoad = o.coolLoad ?? 0.55; this.resume = o.resume ?? 0.4; this.backoff = o.backoff ?? 0.8; this.phase = 'full'; this.cycles = 0;
  }
  /** back-off heat for a motor with these rates: 4 s of full-power heating on top must stay under 0.95 */
  backoffFor(gain, cool) { return clamp(0.95 - 4 * Math.max(0.005, heatRate(1, 1, gain, cool)), 0.5, 0.8); }
  command(heat, overheated, cap = 1, gain = HEAT_GAIN, cool = HEAT_COOL) {
    const cl = Math.min(cap, this.coolLoad);
    if (overheated) { this.phase = 'cool'; return cl; }
    if (cap <= HEAT_FROM) { this.phase = 'full'; return cap; }   // a speed at which the motor cannot heat: nothing to govern
    if (this.phase === 'full') { if (heat >= this.backoffFor(gain, cool)) { this.phase = 'cool'; this.cycles++; } }
    else if (heat <= this.resume) this.phase = 'full';
    return this.phase === 'full' ? cap : cl;
  }
  reset() { this.phase = 'full'; }
}
