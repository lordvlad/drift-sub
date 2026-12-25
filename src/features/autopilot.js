/**
 * Autopilot (the Autopilot shop item, fleet.js `autopilot`, shared by all subs, needs the Full map): flies the sub to the target that is set on the map and keeps flying while the
 * page is closed. The pieces are pure and tested: src/autopilot/heat.js (the motor, the duty cycle), route.js (planner on a coarse grid), controller.js (the pilot: heading, crab angle,
 * depth, look-ahead, contacts) and record.js (the persisted record and the offline model). This file is the glue:
 *   - `game.autopilot`: { state: 'off' | 'planning' | 'underway' | 'arrived', active, toggle(), start(), stop(why), pre(dt, started, vf), route (frame Float64Array), routeCanonical, record(),
 *     catchUp(seconds), eta, line (chip text), speedFactor ... } (`__game.autopilot`).
 *   - input: the pilot writes the controls a player has into `input` (thrust, turn, rise, the mouse's vertical look); main.js hands that object to Sub.update instead of the
 *     player's while the autopilot is on (`pre` is called right before `sub.update`), so the real physics (currents, surface, collisions, heat) stay in charge.
 *   - steering switches it off: keys W S A D R F and the arrows (Q E with the manoeuvring kit, Shift while the motor can burst), the touch joystick / lever beyond their dead zone,
 *     the mouse (pointer lock or a drag, a leaky sum of 24 px over ~0.3 s: jitter never counts), a swipe on the canvas. Panels never switch it off, keys typed into a panel or a field
 *     are ignored. In the camera view nothing counts: aiming (A D, mouse, touch drag) turns a CAMERA-ONLY look offset (main.js `vfLook`), the hull keeps its course; shutter,
 *     zoom, lamps, strobe, periscope, sonar never count. A sub swap, the mini sub, a hidden mini game that pins the sub and losing the item turn it off.
 *   - target: while the autopilot is on the nav target is kept (nav-hud.js does not clear it on arrival: the autopilot says 'destination reached' itself, and `drift-autopilot` holds
 *     its own copy of the target); changing the target while it flies re-plans and goes on; clearing it (chip x, map) stops the autopilot.
 *   - persistence (device local `drift-autopilot-live` every ~5 s while it flies; `drift-autopilot` on the sync allow list at start, stop (removed), arrival and when the page is hidden):
 *     see record.js for the format. `restoreAtBoot` (main.js, before the first frame) runs the offline catch-up for the time the page was closed and places the sub; the same
 *     catch-up runs when the page was hidden or frozen (visibilitychange, a frame gap over 3 s). Time on the title screen with the page visible is not counted (the sub stands there).
 *   - UI: the round icon button in the target chip (nav-hud.js) and the map panel's bottom row, key N (Alt badge), 'Autopilot' + ETA + speed in the chip, a mark by the speed gauge,
 *     the route on the minimap and the map. Messages: on, off, arrived, no way, short of a shallow target, catch-up.
 * Debug (setting group 'Autopilot'): `autopilot.speed` (fraction of full speed, 0.2-1), `autopilot.clearance` (m above the seabed).
 */
import { Pilot, PILOT, cruiseY } from '../autopilot/controller.js';
import { Planner, toCanonical, unwrap } from '../autopilot/route.js';
import { makeRecord, parseRecord, serialize, advance, withState } from '../autopilot/record.js';
import { vtopOf, powerOf, throttleFor } from '../autopilot/heat.js';
import { getTarget, setTarget } from '../nav.js';
import { frameShift } from '../world-size.js';
import { registerSetting } from '../settings.js';
import { registerIcons } from '../ui.js';
import { svg } from '../icons.js';
import { t, locale } from '../i18n.js';
import { bus } from '../bus.js';
import { CS } from '../terrain.js';

export const LIVE_KEY = 'drift-autopilot-live', SYNC_KEY = 'drift-autopilot';
registerIcons({ autopilot: 'M5 19.5a1.6 1.6 0 1 0 0-.01 M6.4 18c3.5-1 4.6-3.8 6-6.2S16 7 19 5.6 M15.4 4.6l3.8.9-1 3.7' });
registerSetting({ id: 'autopilot.speed', group: 'Autopilot', label: 'Autopilot speed (fraction of full speed, 1 = as fast as the motor allows)', type: 'number', min: 0.2, max: 1, step: 0.05, value: 1, apply: (v) => { PILOT.speed = v; } });
registerSetting({ id: 'autopilot.clearance', group: 'Autopilot', label: 'Autopilot clearance above the seabed (m)', type: 'number', min: 6, max: 40, step: 1, value: 12, apply: (v) => { PILOT.clearance = v; } });

const $ = (id) => document.getElementById(id);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const GAP = 3000, SAVE_EVERY = 5000, PLAN_MS = 3, STEER_PX = 24, KN = 1.94384;
const STEER_KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyF', 'KeyR', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

let G = null, sub = null, boot = null;
let st = 'off', pilot = null, planner = null, planning = false, route = new Float64Array(0), routeCan = [], tgtRec = null, short = 0, avoid = [], planKind = '';
let lastFrame = Date.now(), lastSave = 0, wasStarted = false, mouseAcc = 0, pendingMsg = '', pendingAt = 0, lineT = 0, line = '', etaS = 0, stats = { plans: 0, replans: 0 };
const apInput = { thrust: 0, turn: 0, rise: 0, strafe: 0, boost: false, sens: 1, look: 0, takeLookX: () => 0, takeLookY() { const v = this.look; this.look = 0; return v; } };
const world = { floor: null };

// ---- formatting ----
const nfn = (d) => new Intl.NumberFormat(locale(), { minimumFractionDigits: d, maximumFractionDigits: d });
let nf1 = null;
export function fmtDuration(s) {
  if (s < 90) return t('{n} s', { n: Math.max(1, Math.round(s)) });
  if (s < 5400) return t('{n} min', { n: Math.round(s / 60) });
  const h = Math.floor(s / 3600), m = Math.round((s - h * 3600) / 60);
  return m === 60 ? t('{h} h', { h: h + 1 }) : m ? t('{h} h {m} min', { h, m }) : t('{h} h', { h });
}

// ---- storage ----
const ls = () => { try { return localStorage; } catch { return null; } };
function readKey(key, seed, now) {
  const s = ls(); if (!s) return null;
  let text = null; try { text = s.getItem(key); } catch { return null; }
  if (!text) return null;
  const rec = parseRecord(text, { seed, now });
  if (rec) return rec;
  // stale or broken: dropped silently; a record of another seed is not ours to delete (the key is one slot per device)
  try { const j = JSON.parse(text); if (!j || typeof j !== 'object' || (j.seed | 0) === (seed | 0) || j.v !== 1) s.removeItem(key); } catch { s.removeItem(key); }
  return null;
}
function readBest(seed, now) {
  const a = readKey(LIVE_KEY, seed, now), b = readKey(SYNC_KEY, seed, now);
  return !a ? b : !b ? a : b.wall > a.wall ? b : a;
}
function writeKeys(rec, both) {
  const s = ls(); if (!s || !G || !G.worldKept) return;
  const text = serialize(rec);
  try { s.setItem(LIVE_KEY, text); if (both) s.setItem(SYNC_KEY, text); } catch { /* no storage */ }
}
function dropKeys() { const s = ls(); if (!s) return; try { s.removeItem(LIVE_KEY); s.removeItem(SYNC_KEY); } catch { /* ignore */ } }

// ---- the world as the pilot sees it ----
let tmpCu = { x: 0, z: 0, y: 0, speed: 0 }, lfx = 1e9, lfz = 1e9;
/** currents for the offline model: the flow at cruise depth, re-read every 60 m */
function flowFn(field) {
  const cu = field.currents; if (!cu) return null;
  return (x, z, out) => {
    if (Math.abs(x - lfx) + Math.abs(z - lfz) > 60) { lfx = x; lfz = z; cu.at(x, -18, z, tmpCu, field.heightAt(x, z)); }
    out.x = tmpCu.x; out.z = tmpCu.z;
  };
}
/** seabed height including the rocks and corals that stand on it (the colliders of the loaded chunks) */
function floorAt(x, z) {
  const f = G.field, T = G.terrain; let g = f.heightAt(x, z);
  const cx = Math.floor(x / CS), cz = Math.floor(z / CS), fx = x - cx * CS, fz = z - cz * CS, M = 18;
  const x0 = fx < M ? -1 : 0, x1 = fx > CS - M ? 1 : 0, z0 = fz < M ? -1 : 0, z1 = fz > CS - M ? 1 : 0;
  for (let dz = z0; dz <= z1; dz++) for (let dx = x0; dx <= x1; dx++) {
    const ch = T.chunks.get(T.key(cx + dx, cz + dz)); if (!ch) continue;
    const c = ch.colliders;
    for (let i = 0; i < c.length; i += 5) {
      const ox = c[i] - x, oz = c[i + 2] - z, r = c[i + 3] + 3;
      if (ox * ox + oz * oz < r * r) { const top = c[i + 1] + c[i + 3]; if (top > g) g = top; }
    }
  }
  return g;
}

// ---- state ----
const owned = () => !!(G && G.fleet.stats().autopilot);
const blocked = () => !!(sub.pinned || sub.calm || G.detached);
const hasTarget = () => !!getTarget();
const canUse = () => owned() && !blocked();
const startedNow = () => !!document.getElementById('intro')?.classList.contains('gone');
const panelUp = () => G.album.isOpen || G.encyclopedia.isOpen || !!document.querySelector('.fpanel:not([hidden]), #donate:not([hidden])');
const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
const emit = () => bus.emit('autopilot', { state: st });

function targetFrame(tg) { return { x: tg.x + frameShift(tg.x, sub.pos.x), z: tg.z + frameShift(tg.z, sub.pos.z), y: tg.y }; }
function newPlan() {
  const tg = getTarget(); if (!tg) return false;
  const tf = targetFrame(tg);
  planner ||= new Planner({ heightAt: G.field.heightAt, featuresNear: G.field.featuresNear });
  planner.begin(sub.pos.x, sub.pos.z, tf.x, tf.z, avoid);
  planning = true; stats.plans++;
  return true;
}
function planDone() {
  const p = planner.plan; planning = false;
  if (p.status !== 'done') { planner.release(); G.say(t('No way found')); stopHard('noway'); return; }
  const tg = getTarget(), tf = targetFrame(tg);
  route = p.pts; routeCan = toCanonical(route); short = p.shortStop;
  tgtRec = { kind: tg.kind, id: tg.id, name: tg.name || '', x: tg.x, z: tg.z, y: tg.y };
  pilot.setRoute(route, { x: tf.x, z: tf.z, y: tg.y });
  planner.release();
  if (st === 'planning') { st = 'underway'; emit(); }
  if (short > 40 && planKind === 'first') G.say(t('The target lies in shallow water: I will stop short of it'));
  saveNow('plan');
}

function stopHard(why) {
  if (st === 'off') return;
  st = 'off'; planning = false; if (planner) planner.release();
  pilot.stop(); apInput.thrust = apInput.turn = apInput.rise = apInput.look = 0; route = new Float64Array(0); routeCan = []; avoid = []; short = 0; line = '';
  dropKeys(); G.resumeFlush('autopilot');
  if (why === 'steer' && !G.input.touchUI) G.input.lever = clamp(sub.throttle, -1, 1);   // the keyboard lever takes over where the autopilot had the throttle
  emit();
}
export function stop(why = 'user') {
  if (st === 'off') return false;
  stopHard(why);
  if (why !== 'noway' && why !== 'quiet') G.say(t('Autopilot off'));
  return true;
}
function start() {
  if (st !== 'off' || !canUse() || !hasTarget() || !startedNow()) return false;
  pilot.stop(); avoid = []; short = 0; planKind = 'first';
  if (!newPlan()) return false;
  st = 'planning'; G.input.lever = 0; lastSave = 0; lastFrame = Date.now(); mouseAcc = 0; G.input.takeLookX(); G.input.takeLookY();
  G.say(t('Autopilot on')); emit();
  return true;
}
const toggle = () => (st === 'off' ? start() : stop('user'));

// ---- records ----
function record(mode) {
  const mo = sub.motor, tt = powerOf(sub.stats.thrust, sub.tweaks.thrust);
  return makeRecord({
    seed: G.field.seed, wall: Date.now(), mode: mode || (st === 'arrived' ? 'arrived' : 'underway'), sub: G.fleet.active, tgt: tgtRec || getTarget(), route: routeCan,
    seg: Math.min(pilot.seg, Math.max(0, (route.length >> 1) - 2)), off: pilot.along, x: sub.pos.x, z: sub.pos.z, y: sub.pos.y, yaw: sub.yaw, speed: sub.speed,
    heat: mo.heat, hot: mo.overheated, phase: pilot.gov.phase, vtop: vtopOf(tt), gain: mo.gain, cool: mo.cool, cap: PILOT.speed, short, arriveR: PILOT.arriveR,
  });
}
function saveNow(why) {
  if (st === 'off' || st === 'planning' || !routeCan.length) return;
  const coarse = why !== 'live';
  if (coarse) G.resumeFlush('autopilot');
  writeKeys(record(), coarse); lastSave = performance.now();
}

// ---- the offline model, applied to the live sub ----
function modelCtx() { return { flowAt: flowFn(G.field) }; }
/** advance the live sub by `seconds` of flight with the offline model; false when nothing could be done */
function catchUp(seconds, quiet) {
  if (st === 'off' || st === 'planning' || !routeCan.length || !(seconds > 0)) return false;
  const rec = record(), res = advance(rec, seconds, modelCtx());
  applyState(res);
  const mode = res.mode;
  if (!quiet) {
    if (mode === 'arrived') G.say(t('Autopilot: destination reached'));
    else G.say(t('Autopilot: still underway, arriving in {t}', { t: fmtDuration(etaFrom(withState(rec, res, Date.now()))) }));
  }
  return res;
}
function etaFrom(rec) { try { const s = advance(rec, 1e7, modelCtx()); return s.tEnd >= 0 ? s.tEnd : 1e7; } catch { return 0; } }
function applyState(res) {
  const fx = res.x + frameShift(res.x, sub.pos.x), fz = res.z + frameShift(res.z, sub.pos.z), y = cruiseY(floorAt(fx, fz), sub.maxDepth, PILOT);
  G.relocate(fx, y, fz, res.yaw);
  const mo = sub.motor; mo.heat = res.heat; mo.overheated = !!res.hot; mo.capK = res.hot ? 0.35 : 1;
  pilot.gov.phase = res.phase;
  pilot.resume(res.seg, res.off);
  setMotion(res.speed, res.yaw, res.mode === 'arrived');
  lastFrame = Date.now();
  saveNow('catchup');
}
/** the sub moves with the speed of the model along its heading, the throttle is the one that holds it */
function setMotion(speed, yaw, arrived) {
  const v = arrived ? 0 : speed, tt = powerOf(sub.stats.thrust, sub.tweaks.thrust);
  sub.vel.set(Math.sin(yaw) * v, 0, Math.cos(yaw) * v); sub.throttle = arrived ? 0 : throttleFor(v, tt); sub.yawRate = 0; sub.pitchRate = 0;
}

// ---- boot: the catch-up for the time the page was closed, before the first frame ----
/**
 * main.js, after the sub is placed (resume) and before the terrain is built: with a usable record the sub is put where the offline model says it is now. Returns { x, y, z, yaw } or null.
 * Everything else (the pilot, the route, the target) is set up in init().
 */
export function restoreAtBoot({ seed, kept, fleet, field, sub: s, now = Date.now() }) {
  boot = null;
  if (!kept) return null;
  const rec = readBest(seed, now); if (!rec) return null;
  if (!fleet.stats().autopilot || rec.sub !== fleet.active) { dropKeys(); return null; }   // the item or the sub is gone: the record means nothing
  const ctxFlow = flowFn(field), elapsed = Math.max(0, (now - rec.wall) / 1000);
  const res = advance(rec, elapsed, { flowAt: ctxFlow });
  const fx = res.x, fz = res.z, y = cruiseY(field.heightAt(fx, fz), fleet.stats().maxDepth, PILOT);
  s.pos.set(fx, y, fz); s.yaw = res.yaw; s.pitch = 0; s.vel.set(0, 0, 0); s.throttle = 0; s.yawRate = 0; s.pitchRate = 0;
  const mo = s.motor; mo.heat = res.heat; mo.overheated = !!res.hot; mo.capK = res.hot ? 0.35 : 1;
  const next = withState(rec, res, now);
  let eta = 0; if (res.mode !== 'arrived') { const e = advance(next, 1e7, { flowAt: ctxFlow }); eta = e.tEnd >= 0 ? e.tEnd : 0; }
  boot = { rec: next, res, elapsed, eta, msg: res.mode === 'arrived' ? 'Autopilot: destination reached' : 'Autopilot: still underway, arriving in {t}' };
  return { x: fx, y, z: fz, yaw: res.yaw };
}

// ---- steering ----
const steer = () => stop('steer');
function pollSteering(dt, vf, input) {
  if (input.touchUI) {
    if (input.joy.y !== 0 || (input.lateral && input.joy.x !== 0) || input.lever2 !== 0) return steer();
  }
  if (vf) return;
  const lx = input.takeLookX(), ly = input.takeLookY();
  mouseAcc = mouseAcc * Math.exp(-dt / 0.3) + Math.abs(lx) + Math.abs(ly);
  if (mouseAcc > STEER_PX) steer();
}

// ---- per frame: called by main.js right before sub.update ----
function pre(dt, started, vf) {
  if (!G) return null;
  const now = Date.now(), gap = now - lastFrame; lastFrame = now;
  if (st !== 'off' && gap > GAP) catchUp(gap / 1000, false);
  if (st === 'off') return null;
  if (!started) return null;
  if (!wasStarted) { wasStarted = true; if (boot) kick(); }
  const input = G.input;
  if (!owned() || blocked()) { stop('quiet'); return null; }
  if (!hasTarget()) { stop('target'); return null; }
  pollSteering(dt, vf, input);
  if (st === 'off') return null;
  if (planning) { planner.step(PLAN_MS); if (!planner.running) planDone(); }
  if (st === 'planning') { apInput.thrust = apInput.turn = apInput.rise = 0; apInput.look = 0; return apInput; }
  pilot.step(dt, sub, world);
  const o = pilot.out;
  apInput.thrust = o.thrust; apInput.turn = o.turn; apInput.rise = o.rise; apInput.look = o.look;
  if (pilot.replan && !planning) {
    const r = pilot.replan; pilot.replan = null;
    avoid.push([r.x, r.z, r.r, r.rin ?? r.r]); if (avoid.length > 12) avoid.shift();
    planKind = 'again'; stats.replans++; newPlan();
  }
  if (pilot.state === 'wait' && !planning) { planKind = 'again'; newPlan(); }
  if (pilot.failed) { G.say(t('Autopilot: I cannot get any further here')); stopHard('stuck'); return null; }
  if (pilot.arrived && st === 'underway') { st = 'arrived'; G.say(t('Autopilot: destination reached')); saveNow('arrive'); emit(); }
  else if (!pilot.arrived && st === 'arrived') { st = 'underway'; emit(); }
  return apInput;
}

/** the first frame after the dive: the sub was placed by the boot catch-up; it gets its motion and the message of the catch-up */
function kick() {
  const b = boot; if (!b) return;
  setMotion(b.res.speed, b.res.yaw, b.res.mode === 'arrived');
  pendingMsg = b.msg === 'Autopilot: destination reached' ? t(b.msg) : t(b.msg, { t: fmtDuration(b.eta) }); pendingAt = performance.now() + 1500;
  boot = null;
}

export default {
  name: 'autopilot',
  init(game) {
    G = game; sub = game.sub; pilot = new Pilot(PILOT); world.floor = floorAt;
    // chip + map buttons read the state from here; every field is cheap to read
    game.autopilot = {
      get state() { return st; }, get active() { return st !== 'off'; }, get usable() { return canUse() && hasTarget() && startedNow(); }, get owned() { return owned(); },
      get holdsTarget() { return st !== 'off'; }, get route() { return route; }, get routeCanonical() { return routeCan; }, get seg() { return pilot.seg; }, get eta() { return etaS; }, get line() { return line; },
      get pilot() { return pilot; }, get plan() { return planner ? planner.plan : null; }, get short() { return short; }, get stats() { return stats; }, get input() { return apInput; },
      toggle, start, stop, pre, record: () => (st === 'off' ? null : record()), catchUp: (s) => catchUp(s, true), fmtDuration,
    };
    // the mark by the speed gauge
    const mark = $('sgAutoI'); if (mark) mark.innerHTML = svg('autopilot', 26);
    // the key (N) toggles; the map panel may be open, other panels and fields keep their keys
    addEventListener('keydown', (e) => {
      if (e.code !== 'KeyN' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || !startedNow() || typing()) return;
      if (G.viewfinder) return;
      if (panelUp() && !(G.mapPanel && G.mapPanel.isOpen)) return;
      if (owned() && (st !== 'off' || hasTarget())) { toggle(); e.preventDefault(); }
    });
    // steering keys (capture: before the game's own handlers; the autopilot is off before the lever moves)
    addEventListener('keydown', (e) => {
      if (st === 'off' || !startedNow() || G.viewfinder || e.ctrlKey || e.metaKey || e.altKey || typing() || panelUp()) return;
      const c = e.code;
      if (STEER_KEYS.has(c) || ((c === 'KeyQ' || c === 'KeyE') && sub.stats.lateral) || ((c === 'ShiftLeft' || c === 'ShiftRight') && !sub.motor.overheated)) steer();
    }, true);
    game.bus.on('swap', () => { if (st !== 'off') stop('swap'); });
    game.bus.on('nav', (e) => {
      if (e.what !== 'target' || st === 'off') return;
      const tg = getTarget();
      if (!tg) { stop('target'); return; }
      if (planning && st === 'planning') { avoid = []; planKind = 'first'; newPlan(); return; }
      avoid = []; planKind = 'first'; pilot.replan = null; newPlan();   // a new target while it flies: plan again and go on
    });
    game.fleet.onChange(() => { if (st !== 'off' && !owned()) stop('quiet'); });
    // hidden / back: save, then catch up for the time the page was away
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) saveNow('hidden');
      else if (st !== 'off' && st !== 'planning') { const gap = Date.now() - lastFrame; if (gap > GAP) catchUp(gap / 1000, false); lastFrame = Date.now(); }
    });
    addEventListener('pagehide', () => saveNow('pagehide'));
    if (boot) {   // a record was caught up at boot (restoreAtBoot): the target, the route and the pilot are rebuilt around the sub
      const rec = boot.rec, tg = rec.tgt;
      setTarget({ kind: tg.kind, id: tg.id, name: tg.name, x: tg.x, z: tg.z, y: tg.y });
      routeCan = rec.route; tgtRec = tg; short = rec.short;
      route = unwrap(rec.route, sub.pos.x, sub.pos.z, rec.seg);
      pilot.setRoute(route, { x: route[route.length - 2], z: route[route.length - 1], y: tg.y });
      pilot.resume(rec.seg, rec.off); pilot.gov.phase = rec.phase;
      st = rec.mode === 'arrived' ? 'arrived' : 'underway'; lastFrame = Date.now();
      emit();
    }
  },
  update(dt, game) {
    const ap = game.autopilot, on = st !== 'off';
    const m = $('sgAutoI'); if (m && m._on !== on) { m._on = on; m.classList.toggle('on', on); m.classList.toggle('c', on); m.title = t('Autopilot'); }
    if (pendingMsg && performance.now() > pendingAt) { game.say(pendingMsg); pendingMsg = ''; }
    if (!on) return;
    lineT += dt;
    if (lineT >= 0.5) {   // chip text: ETA and speed (2 Hz)
      lineT = 0;
      etaS = pilot.eta;
      nf1 ||= nfn(1);
      line = st === 'planning' ? t('Autopilot') + ' · ' + t('planning the route') : st === 'arrived' ? t('Autopilot') + ' · ' + t('arrived') : t('Autopilot') + ' · ' + fmtDuration(etaS) + ' · ' + t('{v} kn', { v: nf1.format(sub.gspeed * KN) });
    }
    if (st === 'underway' || st === 'arrived') { if (performance.now() - lastSave >= SAVE_EVERY) saveNow('live'); }
  },
};
