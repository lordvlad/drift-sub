// Shared by the autopilot unit scripts: the real Sub class on a synthetic world (a height function, optional currents), stepped with a fixed dt, flown by the real Pilot.
import * as THREE from 'three';

globalThis.window ??= globalThis;
globalThis.document ??= { createElement: () => ({ getContext: () => null, style: {} }), documentElement: {} };
globalThis.navigator ??= { languages: ['en'] };
const store = new Map([['drift-lang', 'en']]);
globalThis.localStorage ??= { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
const { Sub } = await import('../../src/sub.js');
const { Hull } = await import('../../src/hull.js');
const { Pilot, PILOT } = await import('../../src/autopilot/controller.js');
const { SUBS } = await import('../../src/fleet.js');
const heat = await import('../../src/autopilot/heat.js');
export { Pilot, PILOT, heat, SUBS, THREE };

/** stats of a sub id as fleet.stats() would give them with no upgrades */
export const statsOf = (id, extra = {}) => { const b = SUBS[id]; return { id, name: b.name, maxDepth: b.maxDepth, fragility: b.fragility, thrust: b.thrust, turn: b.turn, lateral: false, heatGain: b.heat, coolRate: 1, ...extra }; };

export function makeSub(id = 'lemon', extra = {}) {
  const g = new THREE.Group();
  const model = { group: g, prop: new THREE.Object3D(), disc: { material: { opacity: 0 } }, radius: 0.9, hull: new Hull([0, 0, 0], [[0, 0, -1.5, 0, 0, 1.5, 0.8]]), propZ: -1.78 };
  const sub = new Sub(model); sub.setStats(statsOf(id, extra));
  return sub;
}

/** a world: height(x, z) = seabed, solid(x, z) optional extra floor (a pinnacle), flow(x, z, out) optional currents */
export function makeWorld({ height = () => -80, floor, flow } = {}) {
  const field = {
    heightAt: height, normalAt: (x, z, out) => { const e = 0.7, dx = height(x + e, z) - height(x - e, z), dz = height(x, z + e) - height(x, z - e), m = Math.hypot(dx, 2 * e, dz); out[0] = -dx / m; out[1] = 2 * e / m; out[2] = -dz / m; return out; },
    rockAt: () => 0, currents: flow ? { at: (x, y, z, out) => { flow(x, z, out); out.y = 0; return out; } } : null,
  };
  const terrain = { impactK: 1, collide: () => 0, weedContact: () => 0 };
  return { field, terrain, floor: floor || height };
}

/**
 * Fly `route` (frame coordinates) with the pilot for up to `maxT` seconds (dt 0.05), returns the log.
 * opts: { dt, maxT, id, extra, start: { x, y, z, yaw }, target, sample (s) }
 */
export function fly(world, route, opts = {}) {
  const dt = opts.dt ?? 0.05, maxT = opts.maxT ?? 1200, sub = opts.sub || makeSub(opts.id || 'lemon', opts.extra);
  const st = opts.start || {};
  if (!opts.sub) { sub.pos.set(st.x ?? route[0], st.y ?? -20, st.z ?? route[1]); sub.yaw = st.yaw ?? Math.atan2(route[2] - route[0], route[3] - route[1]); sub.fleetNone = true; }
  const pilot = opts.pilot || new Pilot({ ...PILOT, ...(opts.cfg || {}) });
  if (!opts.pilot) pilot.setRoute(route, opts.target || { x: route[route.length - 2], z: route[route.length - 1] });
  const input = { thrust: 0, turn: 0, rise: 0, strafe: 0, boost: false, sens: 1, look: 0, takeLookX: () => 0, takeLookY() { const v = this.look; this.look = 0; return v; } };
  const log = { t: [], heat: [], speed: [], x: [], z: [], y: [], trips: 0, bumps: 0, maxHeat: 0, fullT: 0, hot: 0, minClear: 1e9, arrivedAt: -1, state: [], events: [] };
  let wasHot = false, T = 0, nextS = 0; const sample = opts.sample ?? 1;
  const w = { floor: world.floor };
  while (T < maxT) {
    pilot.step(dt, sub, w);
    input.thrust = pilot.out.thrust; input.turn = pilot.out.turn; input.rise = pilot.out.rise; input.look = pilot.out.look;
    sub.update(dt, input, world.terrain, world.field, null);
    T += dt;
    const mo = sub.motor; if (mo.overheated && !wasHot) { log.trips++; log.events.push(['trip', T]); } wasHot = mo.overheated;
    log.maxHeat = Math.max(log.maxHeat, mo.heat); if (mo.overheated) log.hot += dt;
    log.minClear = Math.min(log.minClear, sub.pos.y - world.floor(sub.pos.x, sub.pos.z));
    if (T >= nextS) { nextS += sample; log.t.push(T); log.heat.push(mo.heat); log.speed.push(sub.speed); log.x.push(sub.pos.x); log.z.push(sub.pos.z); log.y.push(sub.pos.y); log.state.push(pilot.state); }
    if (opts.onStep) opts.onStep(T, sub, pilot);
    if (pilot.state === 'hold' && log.arrivedAt < 0) { log.arrivedAt = T; if (opts.stopAtArrival !== false) break; }
    if (pilot.failed || pilot.state === 'wait') { log.failed = pilot.failed || 'wait'; break; }
  }
  log.T = T; log.sub = sub; log.pilot = pilot; log.bumps = sub.bumpN;
  return log;
}
