import { Sub } from './sub.js';
import { createMiniModel } from './subs.js';
import { registerIcons } from './icons.js';

/**
 * Mini sub (equipment item): a small camera drone the player detaches from the camera view and flies on its own. It is a second Sub instance
 * (same physics, smaller stats) and a model of its own; main.js routes input, camera, snapshots, fauna / terrain updates, audio and bubbles to
 * the active sub (`act`) while it is out. The main sub stays where it is, pinned, with its lamps in their current state.
 * Range: tethered to the main sub (RANGE m): a weak-signal notice at WEAK of it, thrust fades away from the sub over the last stretch, and a soft
 * wall keeps it inside. Depth limit = the main sub's maximum depth. There is no hull damage model (bumps just stop it).
 */
export const MINI = { range: 40, weak: 0.85, reach: 2.4 };
/** keel: the displaced volume sits 0.22 m below the hull centre, so the drone floats high (its camera nose just above the waves); buoyMax caps the surface trim B; vyCap: the most upward speed (m/s) within 2 m of the waterline, so it can never leap */
const STATS = { id: 'mini', name: 'Mini', thrust: 0.36, turn: 1.8, fragility: 0, lateral: false, heatGain: 0, coolRate: 1, cushion: 0.7, maxDepth: 60, keel: 0.22, buoyMax: 1.1, vyCap: 1 };   // thrust 0.36 = about 4 m/s at full lever
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

registerIcons({
  miniDetach: 'M3 9h9a3 3 0 0 1 0 6H3a3 3 0 0 1 0-6z M15.5 12H21 M18.5 9.5L21 12l-2.5 2.5 M6 12h.01',
  miniReturn: 'M12 9h9a3 3 0 0 1 0 6h-9a3 3 0 0 1 0-6z M8.5 12H3 M5.5 9.5L3 12l2.5 2.5 M18 12h.01',
});

export class MiniSub {
  /** deps: { scene, say(msg) } and the DOM of the lever (el = the pill, knob = its handle) */
  constructor({ scene, say, el, knob }) {
    this.scene = scene; this.say = say; this.el = el; this.knob = knob;
    this.on = false; this.sub = null; this.model = null;
    this.touch = 0;   // touch lever, -1..1 (up = forward), springs back to 0 on release
    this.frac = 0; this.weakShown = false; this.knobY = NaN;
    this._bindLever();
  }
  ensure() {
    if (!this.sub) { this.model = createMiniModel(); this.sub = new Sub(this.model); this.sub.radius = this.model.radius; }
    return this.sub;
  }
  /** the model in the scene (hidden): a warm-up for the shader variants that the extra lamps need, so the first launch does not hitch */
  addToScene(lamps) { this.ensure(); this.setSpots(lamps); this.scene.add(this.model.group); }
  setSpots(on) { this.model.group.traverse((o) => { if (o.isSpotLight) o.visible = on; }); }
  /** put the drone in front of the main sub's nose, same heading, at rest; `lamps`: the main sub has headlights */
  launch(main, lamps) {
    const s = this.ensure();
    s.setStats({ ...STATS, maxDepth: main.maxDepth });
    s.damage = 0; s.maxDepth = main.maxDepth; s.pinned = false; s.bumped = false; s.hitCount = 0; s.hurtFlash = 0; s.scrape = 0;
    s.pos.copy(main.pos).addScaledVector(main.fwd, MINI.reach); s.vel.set(0, 0, 0); s.flow.set(0, 0, 0); s._lp.set(1e9, 0, 0);   // (it drifts with whatever water it is put in)
    s.yaw = main.yaw; s.pitch = main.pitch; s.roll = 0; s.yawRate = 0; s.pitchRate = 0; s.throttle = 0; s.latThrottle = 0; s.omega = 0; s.speed = 0; s.vf = 0;
    s.fwd.copy(main.fwd); s.trim = 0; s.trimOn = false; s.riseHold = 0; s.phi = 1; s._phiPrev = 1; s._airPrev = -99; s._in = true; s.airborne = false; s.floating = false;
    s.model.group.position.copy(s.pos); s.model.group.updateMatrixWorld(true); s.propPos.copy(s.pos);
    this.setSpots(lamps);
    if (!this.model.group.parent) this.scene.add(this.model.group);
    this.model.group.visible = true; this.model.setHidden(false);
    this.on = true; this.touch = 0; this.frac = 0; this.weakShown = false; this.knobY = NaN;
    this.el.hidden = false; this._knob(0);
  }
  /** back into the main sub: the drone leaves the world */
  recall() {
    this.on = false; this.touch = 0; this.el.hidden = true;
    if (this.model) { this.model.setHidden(false); this.model.setLamps(0); this.scene.remove(this.model.group); }
  }
  /** lever position the drone is flown with: the touch lever, or the keyboard's sticky W / S lever */
  thrustOf(input) { return input.touchUI ? this.touch : input.lever; }
  /** thrust after the range limit: going away from the main sub fades out over the last stretch (coming back is always free); also the weak-signal notice */
  guide(main, thr) {
    const s = this.sub, dx = s.pos.x - main.pos.x, dy = s.pos.y - main.pos.y, dz = s.pos.z - main.pos.z, d = Math.hypot(dx, dy, dz) || 1e-6, f = this.frac = d / MINI.range;
    if (f > MINI.weak) {
      if (!this.weakShown) { this.weakShown = true; this.say('The signal is getting weak'); }
      const out = (s.fwd.x * dx + s.fwd.y * dy + s.fwd.z * dz) / d * Math.sign(thr);
      if (out > 0) thr *= clamp((1 - f) / (1 - MINI.weak), 0, 1);
    } else if (f < MINI.weak - 0.1) this.weakShown = false;
    return thr;
  }
  /** soft wall after the physics step: never beyond the range, the outward speed is cancelled (nothing teleports) */
  wall(main) {
    const s = this.sub, dx = s.pos.x - main.pos.x, dy = s.pos.y - main.pos.y, dz = s.pos.z - main.pos.z, d = Math.hypot(dx, dy, dz);
    if (d <= MINI.range) return;
    const k = MINI.range / d, nx = dx / d, ny = dy / d, nz = dz / d;
    s.pos.set(main.pos.x + dx * k, main.pos.y + dy * k, main.pos.z + dz * k);
    const vo = (s.vel.x + s.flow.x) * nx + s.vel.y * ny + (s.vel.z + s.flow.z) * nz;   // the ground velocity: a current can carry the drone into the wall, the wall holds it (the drone then swims against the water)
    if (vo > 0) s.vel.x -= nx * vo, s.vel.y -= ny * vo, s.vel.z -= nz * vo;
  }
  /** lamps (level 0..1, red filter mode) and the blinking beacon */
  tick(t, level, red, input) {
    this.model.setLamps(level, red);
    const b = Math.sin(t * 4.2) > 0.82 ? 1 : 0.18; this.model.beacon.color.setRGB(b, b * 0.2, b * 0.14);
    if (!input.touchUI) this._knob(input.lever);   // keyboard: the lever shows where W / S put the thrust
  }
  _knob(v) {
    const y = Math.round(-v * 38 * 2) / 2; if (y === this.knobY) return; this.knobY = y;
    this.knob.style.transform = `translate(0,${y}px)`;
  }
  _bindLever() {
    const el = this.el, RMAX = 38; let id = null, cy = 0;
    const set = (e) => { const dy = clamp(e.clientY - cy, -RMAX, RMAX); this.knobY = NaN; this.knob.style.transform = `translate(0,${dy}px)`; const f = -dy / RMAX; this.touch = Math.abs(f) < 0.1 ? 0 : f; };
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; el.setPointerCapture(id); const r = el.getBoundingClientRect(); cy = r.top + r.height / 2; set(e); });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; this.touch = 0; this.knobY = NaN; this.knob.style.transform = 'translate(0,0)'; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }
}
