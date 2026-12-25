/**
 * The autopilot record and the offline model (pure; tools/autopilot/record.test.mjs).
 *
 * The record is what survives a closed tab: where the sub was going and how far it had come. localStorage `drift-autopilot-live` (device local, saved every ~5 s while the autopilot
 * flies) and `drift-autopilot` (device sync allow list: written at start, stop, arrival and when the page is hidden, see features/autopilot.js). JSON `{ v: 1, ... }`:
 *   seed, wall (Date.now() of the save), mode 'underway' | 'arrived', sub (id), tgt { kind, id, name, x, z, y? } canonical, route [x0, z0, x1, z1, ...] canonical (the short way round
 *   between neighbours), seg + off (the sub is `off` metres along segment seg), x, z (canonical position), y (depth), yaw, speed (through the water), heat, hot (overheated), phase
 *   ('full' | 'cool', the duty cycle), vtop, gain, cool (the motor of the sub that flies: its top speed and heat rates), cap (the speed fraction setting), short (m short of the target), arriveR.
 * `parseRecord` drops anything that is not a usable record of THIS world: another seed, another version, unreadable, older than 30 days, from the future, a broken route.
 *
 * `advance(rec, seconds, ctx)` is the offline model: a point mass that flies the same governor (full power until the heat nears the limit, then the cooling speed until it is down) along
 * the stored route for `seconds` of wall time, capped at the end of the route; currents are taken along the way (`ctx.flowAt(x, z, out)`, optional) as a drift along and across the
 * track (a sub that crabs against a cross current gives up speed). Turns, climbs and the seabed are not modelled (the live controller keeps its speed through them: the
 * model was compared with the live sub in tools/autopilot/livecheck, see CONTRIBUTING.md). Returns the state at the end: position, heading, speed, heat, phase, mode and the metres / seconds left.
 */
import { wrap } from '../world-size.js';
import { unwrap } from './route.js';
import { HeatGovernor, heatRate, HEAT_RELEASE } from './heat.js';

export const RECORD_V = 1, MAX_AGE = 30 * 86400e3, MAX_PTS = 6000;
/** share of the model's ground speed the live sub really makes good: the live Pilot on a flat sea is 0.5 % faster than the model (all four subs, 5 to 30 minutes, tools/autopilot/record.test.mjs); the live sub on real terrain is 2 % faster than the model in the browser runs (turns, climbs and the cycle phase cost it nothing the model does not also lose) */
export const EFFICIENCY = 1;

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const r1 = (v) => Math.round(v * 10) / 10, r3 = (v) => Math.round(v * 1000) / 1000;

/** a record from the live state; `route` is the canonical flat route, `p` = { seg, off, x, z, y, yaw, speed } the progress */
export function makeRecord(o) {
  return {
    v: RECORD_V, seed: o.seed | 0, wall: o.wall, mode: o.mode, sub: o.sub, tgt: o.tgt, route: o.route, seg: o.seg, off: r1(o.off),
    x: r1(wrap(o.x)), z: r1(wrap(o.z)), y: r1(o.y), yaw: r3(o.yaw), speed: r1(o.speed), heat: r3(o.heat), hot: !!o.hot, phase: o.phase === 'cool' ? 'cool' : 'full',
    vtop: r3(o.vtop), gain: r3(o.gain * 1000) / 1000, cool: r3(o.cool * 1000) / 1000, cap: r3(o.cap), short: Math.round(o.short || 0), arriveR: o.arriveR || 25,
  };
}
export const serialize = (rec) => JSON.stringify(rec);

/** text -> a validated record, or null (see the header). `now` = Date.now() */
export function parseRecord(text, { seed, now }) {
  if (typeof text !== 'string' || !text) return null;
  let j; try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j !== 'object' || j.v !== RECORD_V) return null;
  if ((j.seed | 0) !== (seed | 0) || !fin(j.seed)) return null;
  if (!fin(j.wall) || j.wall > now + 864e5 || now - j.wall > MAX_AGE) return null;
  if (j.mode !== 'underway' && j.mode !== 'arrived') return null;
  const r = j.route;
  if (!Array.isArray(r) || r.length < 4 || r.length % 2 || r.length > 2 * MAX_PTS || !r.every(fin)) return null;
  const n = r.length >> 1;
  if (!Number.isInteger(j.seg) || j.seg < 0 || j.seg > n - 2 || !fin(j.off) || j.off < 0) return null;
  for (const k of ['x', 'z', 'y', 'yaw', 'speed', 'heat', 'vtop', 'gain', 'cool', 'cap']) if (!fin(j[k])) return null;
  if (j.vtop < 1 || j.vtop > 60 || j.gain <= 0 || j.cool <= 0 || j.cap < 0.2 || j.cap > 1 || j.heat < 0 || j.heat > 1) return null;
  const t = j.tgt; if (!t || !fin(t.x) || !fin(t.z)) return null;
  return {
    v: RECORD_V, seed: j.seed | 0, wall: j.wall, mode: j.mode, sub: String(j.sub || ''), tgt: { kind: t.kind === 'beacon' || t.kind === 'landmark' ? t.kind : 'point', id: t.id, name: typeof t.name === 'string' ? t.name : '', x: t.x, z: t.z, y: fin(t.y) ? t.y : undefined },
    route: r, seg: j.seg, off: j.off, x: wrap(j.x), z: wrap(j.z), y: Math.min(0, j.y), yaw: j.yaw, speed: Math.max(0, j.speed), heat: j.heat, hot: !!j.hot, phase: j.phase === 'cool' ? 'cool' : 'full',
    vtop: j.vtop, gain: j.gain, cool: j.cool, cap: j.cap, short: fin(j.short) ? j.short : 0, arriveR: fin(j.arriveR) && j.arriveR > 5 ? j.arriveR : 25,
  };
}

const _fl = { x: 0, z: 0, speed: 0 };
let _gov = null;
/**
 * Advance a record by `seconds` of flight. ctx: { flowAt?(x, z, out) (frame coordinates of the unwrapped route), eff? }. Returns a NEW state object (the record is not changed):
 * { mode, seg, off, x, z (canonical), yaw, speed, heat, hot, phase, flown (s), left (m to the end of the route), t_end (seconds it took to arrive, or -1) }
 */
export function advance(rec, seconds, ctx = {}) {
  const n = rec.route.length >> 1, P = unwrap(rec.route, rec.x, rec.z, rec.seg), eff = ctx.eff ?? EFFICIENCY, flowAt = ctx.flowAt;
  const gov = _gov || (_gov = new HeatGovernor());
  gov.reset(); gov.phase = rec.phase;
  let seg = rec.seg, off = rec.off, heat = rec.heat, hot = rec.hot, t = 0, speed = rec.speed, tEnd = -1;
  const tt = rec.vtop > 0 ? (0.32 * rec.vtop + 0.035 * rec.vtop * rec.vtop) : 1;   // the thrust that holds vtop (th follows the load below)
  const segLen = (i) => Math.hypot(P[2 * i + 2] - P[2 * i], P[2 * i + 3] - P[2 * i + 1]);
  let L = segLen(seg), left = 0; for (let i = seg; i < n - 1; i++) left += segLen(i); left -= off;
  const dt = 1;
  let yaw = rec.yaw;
  if (rec.mode === 'arrived') { left = 0; seg = n - 2; off = segLen(seg); }
  while (t < seconds && left > 0) {
    const step = Math.min(dt, seconds - t);
    const dx = (P[2 * seg + 2] - P[2 * seg]) / L, dz = (P[2 * seg + 3] - P[2 * seg + 1]) / L;
    yaw = Math.atan2(dx, dz);
    const load = gov.command(heat, hot, rec.cap, rec.gain, rec.cool), vw = load * rec.vtop;
    let g = vw;
    if (flowAt) {   // the water carries the sub: along the track it adds, across it the sub crabs (loses speed)
      const px = P[2 * seg] + dx * off, pz = P[2 * seg + 1] + dz * off; flowAt(px, pz, _fl);
      const fa = _fl.x * dx + _fl.z * dz, fc = _fl.x * -dz + _fl.z * dx, k = Math.min(0.85, Math.abs(fc) / Math.max(vw, 0.5));
      g = Math.sqrt(Math.max(0, vw * vw * (1 - k * k))) + fa;
    }
    g = Math.max(0.4, g * eff);
    // heat: the sub follows the load with the throttle that holds it
    const th = Math.min(1, (0.32 * vw + 0.035 * vw * vw) / tt);
    heat = Math.min(1, Math.max(0, heat + heatRate(load, th, rec.gain, rec.cool) * step));
    if (!hot && heat >= 1) hot = true; else if (hot && heat <= HEAT_RELEASE) hot = false;
    speed = vw;
    let move = g * step; t += step;
    while (move > 0 && left > 0) {
      const room = L - off;
      if (move < room) { off += move; left -= move; move = 0; }
      else { move -= room; left -= room; if (seg >= n - 2) { off = L; left = 0; } else { seg++; off = 0; L = segLen(seg); } }
    }
    if (left <= 0.001) { tEnd = t; left = 0; }
  }
  let mode = rec.mode;
  if (left <= 0) {   // arrived: the rest of the time is spent standing at the target, cooling
    mode = 'arrived'; seg = n - 2; L = segLen(seg); off = L; speed = 0;
    const rest = Math.max(0, seconds - t);
    if (rest > 0) { const h0 = heat; heat = Math.max(0, h0 - rec.cool * rest); if (hot && heat <= HEAT_RELEASE) hot = false; }
    gov.phase = heat <= 0.4 ? 'full' : gov.phase;
  }
  const px = P[2 * seg] + (P[2 * seg + 2] - P[2 * seg]) * (L > 0 ? off / L : 1), pz = P[2 * seg + 1] + (P[2 * seg + 3] - P[2 * seg + 1]) * (L > 0 ? off / L : 1);
  return { mode, seg, off, x: wrap(px), z: wrap(pz), fx: px, fz: pz, yaw, speed, heat, hot, phase: gov.phase, flown: Math.min(t, seconds), left: Math.max(0, left), tEnd };
}

/** seconds until the end of the route for the record as it is (the offline model run to the end), or 0 when it has arrived */
export function etaSeconds(rec, ctx) {
  if (rec.mode === 'arrived') return 0;
  const s = advance(rec, 1e7, ctx); return s.tEnd >= 0 ? s.tEnd : 1e7;
}

/** the record after the model flew it: `st` is what `advance` returned, `wall` the new time stamp (the route and the motor numbers stay) */
export function withState(rec, st, wall) {
  return { ...rec, wall, mode: st.mode, seg: st.seg, off: r1(st.off), x: r1(st.x), z: r1(st.z), yaw: r3(st.yaw), speed: r1(st.speed), heat: r3(st.heat), hot: !!st.hot, phase: st.phase };
}
