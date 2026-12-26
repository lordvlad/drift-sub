// Shared by the pursuit scripts: the real Sub and the real great-barracuda School (src/groups/pelagic.js) on a synthetic sea, stepped with a fixed dt and flown by a simple "pacing" pilot.
import * as THREE from 'three';
// the autopilot harness stubs the browser globals the game modules touch at import; they are taken away again once everything is loaded, so that other test files
// (tools/sync checks `typeof document === 'undefined'`) do not see them when this file happens to run before them
const GLOBALS = ['window', 'document', 'navigator', 'localStorage'], had = GLOBALS.map((k) => k in globalThis);
const { makeSub, makeWorld } = await import('../autopilot/harness.mjs');

const { School, PELAGIC } = await import('../../src/groups/pelagic.js');
const { rngFor } = await import('../../src/rng.js');
const { drift } = await import('../../src/drift.js');
GLOBALS.forEach((k, i) => { if (!had[i]) delete globalThis[k]; });
export { THREE, makeSub, makeWorld, drift };
export const GB = PELAGIC.find((s) => s.id === 'gbarracuda');

/** a great barracuda school `dist` m ahead of the sub (sub at the origin heading +z), flat seabed at -80, calm */
export function makeSchool(seed = 1, { dist = 30, side = 0, n } = {}) {
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  const s = new School(new THREE.Scene(), GB, geo, 0);
  const sub = { pos: new THREE.Vector3(0, -12, 0) };
  const rng = rngFor(seed, 'school');
  const site = { sid: 'test:' + seed, rng, spot: { x: side, z: dist, g: -80 } };
  const field = { heightAt: () => -80, biomeAt: () => null };
  s.spawn(site, sub, { field });
  if (n) s.n = s.mesh.count = Math.min(n, s.cap);
  return { school: s, field };
}

/**
 * A scripted human near the fish. opts.mode:
 *  'ideal' a good pilot: matches the school's ground velocity (through the water: against its own current) and holds station behind it
 *  'watch' like pace but gentle: approaches at +0.4 m/s and creeps along at no less than 0.35 m/s (the player who watches a family closely)
 *  'pace'  (default) swims after the member nearest at the start, `gap` m behind it, steering at it and holding the school's own speed (at least `floor` m/s: a sub cannot "pace" at a standstill)
 *  'chase' like pace but races up to the fish at +1.5 m/s over its speed and keeps close (an eager player)
 *  'still' engine off next to the school; 'pass' flies straight past it at `speed` m/s with a lateral offset; 'circle' orbits the school centre at `speed` m/s
 * Returns { sub, school, log, pick }; opts.onStep(T, ctx) may stop the run by returning true. opts.flow(x, z, out): optional current.
 */
export function pace(seed, opts = {}) {
  const mode = opts.mode || 'pace';
  const { school, field } = makeSchool(seed, { dist: opts.dist ?? 30, side: opts.side ?? 0 });
  const flow = opts.flow && ((x, z, o) => { opts.flow(x, z, o); o.speed = Math.hypot(o.x, o.z); });   // (the currents record carries the speed too)
  const world = makeWorld({ height: () => -80, flow });
  const sub = makeSub(opts.id || 'lemon'); sub.pos.set(0, -12, 0); sub.yaw = opts.yaw ?? 0; sub.fleetNone = true;
  if (mode === 'pass') { sub.pos.set(-(opts.lateral ?? 9), -12, -60); sub.yaw = 0; }
  if (flow) drift.set({ at: (x, y, z, o) => { flow(x, z, o); o.y = 0; return o; } }); else drift.set(null);
  const input = { thrust: 0, turn: 0, rise: 0, strafe: 0, boost: false, sens: 1, look: 0, takeLookX: () => 0, takeLookY() { return 0; } };
  const th = [{ x: 0, y: 0, z: 0, r: 2 }], ctx = { field, threats: th, frame: 0, phase: 'day' };
  const dt = opts.dt ?? 0.05, maxT = opts.maxT ?? 120, gap = opts.gap ?? 9, floor = opts.floor ?? (mode === 'watch' ? 0.35 : 0.6), log = { t: [], d: [], vs: [], vf: [], fear: [] };
  const cur = {}; let T = 0, pick = -1, frame = 0, thr = 0, ang = 0;
  while (T < maxT) {
    th[0].x = sub.pos.x; th[0].y = sub.pos.y; th[0].z = sub.pos.z; th[0].r = 2 + Math.pow(sub.speed, 1.5) * 2.2; th.length = 1;   // the sub's threat, as Fauna.update builds it
    school.update(dt, frame++, sub, { ...ctx, frame });
    if (pick < 0 || pick >= school.n) { let bd = 1e9; for (let i = 0; i < school.n; i++) { const m = school.member(i, cur); const d = Math.hypot(m.x - sub.pos.x, m.z - sub.pos.z); if (d < bd) { bd = d; pick = i; } } }
    const m = school.member(pick, cur), dx = m.x - sub.pos.x, dz = m.z - sub.pos.z, d = Math.hypot(dx, dz) || 1;
    const fl = flow ? (flow(m.x, m.z, cur.__f ||= {}), cur.__f) : null;
    const fvx = school.vc.x + (fl ? fl.x * school.drift : 0), fvz = school.vc.z + (fl ? fl.z * school.drift : 0), vf = Math.hypot(fvx, fvz);
    let want, goal = 0;
    if (mode === 'ideal') {
      // a good pilot: wants the school's ground velocity plus a pull toward the station behind it, and swims whatever that takes through the water (the sub's own current is known to the player: the fish drift past)
      const hx = Math.sin(school.yaw), hz = Math.cos(school.yaw), ex = school.c.x - hx * gap - sub.pos.x, ez = school.c.z - hz * gap - sub.pos.z, ed = Math.hypot(ex, ez);
      const pull = ed > 4 ? 0.1 * (ed - 4) / ed : 0; let wx = fvx + ex * pull, wz = fvz + ez * pull; const wm = Math.hypot(wx, wz); if (wm > vf + 0.6) { wx *= (vf + 0.6) / wm; wz *= (vf + 0.6) / wm; }
      wx -= sub.flow.x; wz -= sub.flow.z; const wl = Math.hypot(wx, wz);   // through the water
      want = wl > 0.05 ? Math.atan2(wx, wz) : sub.yaw; goal = Math.max(floor, wl); 
    } else if (mode === 'pace' || mode === 'chase' || mode === 'watch' || mode === 'rush') {
      // station: `gap` m behind the school's centre along its heading (an eager chaser sits `gap / 2` behind the picked fish)
      const hx = Math.sin(school.yaw), hz = Math.cos(school.yaw), sx = mode === 'chase' ? m.x - hx * gap * 0.5 : school.c.x - hx * gap, sz = mode === 'chase' ? m.z - hz * gap * 0.5 : school.c.z - hz * gap;
      const ex = sx - sub.pos.x, ez = sz - sub.pos.z, ed = Math.hypot(ex, ez);
      want = ed > 3 ? Math.atan2(ex, ez) : school.yaw;
      goal = Math.max(floor, vf + (mode === 'chase' ? Math.min(1.0, ed * 0.3) : Math.max(-0.2, Math.min(opts.apr ?? (mode === 'watch' ? 0.4 : mode === 'rush' ? 4 : 1.0), (ed - 2) * 0.2))));
    } else if (mode === 'still') { want = sub.yaw; goal = 0; }
    else if (mode === 'pass') { want = 0; goal = opts.speed ?? 5; }
    else { ang += (opts.speed ?? 1.5) / Math.max(8, gap) * dt; const tx = school.c.x + Math.sin(ang) * gap, tz = school.c.z + Math.cos(ang) * gap; want = Math.atan2(tx - sub.pos.x, tz - sub.pos.z); goal = opts.speed ?? 1.5; }
    let e = want - sub.yaw; e = Math.atan2(Math.sin(e), Math.cos(e));
    input.turn = Math.max(-1, Math.min(1, -e * 1.5));
    // the lever holds the speed over the ground (what the player sees against the fish), and never lets the sub go slower than `floor` through the water
    thr = Math.max(0, Math.min(Math.min(1, goal / 9 + 0.15), thr + 0.3 * (mode === 'ideal' ? goal - sub.speed : Math.max(goal - sub.gspeed, floor - sub.speed)) * dt)); if (goal === 0) thr = 0;
    input.thrust = thr;
    input.rise = Math.max(-1, Math.min(1, 0.9 * (0.35 * (m.y - sub.pos.y) - sub.gvel.y)));
    sub.update(dt, input, world.terrain, world.field, null);
    T += dt;
    if (opts.onStep && opts.onStep(T, { sub, school, member: m, d, vf })) break;
    if (T >= (log.t.at(-1) ?? -1) + 1) { log.t.push(T); log.d.push(d); log.vs.push(sub.speed); log.vf.push(vf); log.fear.push(school.fs); }
  }
  log.T = T;
  return { sub, school, log, pick };
}
