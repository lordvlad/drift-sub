/**
 * Ballast blow (equipment, tiers I and II): the HUD button / key G empties the ballast tanks at once. The sub's buoyancy factor B jumps to 2.2 (I) or 2.8 (II) for 0.9 s
 * (Sub.blow, src/sub.js): an emergency ascent at depth, a strong surge near the surface that turns a fast climb into a high leap. A plume of bubbles and a hiss go with it.
 * The button wears a charge ring (conic gradient, --c = 0..1); recharge 20 s (I) / 14 s (II). It does nothing while the sub is airborne.
 * Settings: surface.ballast (impulse scale: multiplies B - 1), surface.ballastRecharge (recharge time scale).
 */
import * as THREE from 'three';
import { registerSetting } from '../settings.js';
import { registerIcons } from '../ui.js';

registerIcons({
  ballast: 'M12 17V8 M7.5 12.5L12 8l4.5 4.5 M6.5 4.6a1.2 1.2 0 1 0 .01 0 M12 2.6a1 1 0 1 0 .01 0 M17.5 4.6a1.2 1.2 0 1 0 .01 0 M3 20.5c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0',
});

export const BALLAST = { B: [0, 2.2, 2.8], recharge: [0, 20, 14], dur: 0.9 };
const K = { impulse: 1, recharge: 1 };
registerSetting({ id: 'surface.ballast', group: 'Surface', label: 'Ballast blow impulse (x of B - 1; 1 = 2.2 / 2.8)', type: 'number', min: 0, max: 3, step: 0.05, value: 1, apply: (v) => { K.impulse = v; } });
registerSetting({ id: 'surface.ballastRecharge', group: 'Surface', label: 'Ballast blow recharge time (x; 1 = 20 s / 14 s)', type: 'number', min: 0, max: 5, step: 0.1, value: 1, apply: (v) => { K.recharge = v; } });

let noise;
const _o = new THREE.Vector3(), _up = new THREE.Vector3(0, 1.6, 0);
export class Ballast {
  /** game: the main.js game object; btn: the round dock button (the feature wires its click) */
  constructor(game, btn) {
    this.G = game; this.btn = btn; this.tier = 0; this.charge = 1; this.plume = 0; this.carry = 0; this.shown = -1; this.ready = true;
    this.fired = 0;   // blows so far (debug)
  }
  /** the active sub's tier (0 = not fitted); a changed tier (new gear, another sub) starts with full tanks */
  set(tier) { if (tier !== this.tier) { this.tier = tier; this.charge = 1; this.plume = 0; } this.draw(true); }
  get time() { return BALLAST.recharge[this.tier] * K.recharge; }
  /** blow the tanks: returns true when it fired (needs the gear, a full charge, the main sub in the water) */
  fire() {
    const G = this.G, sub = G.sub;
    if (!this.tier || G.detached) return false;
    if (this.charge < 1) { G.say('ballast tanks are refilling'); return false; }
    if (!sub.blow(1 + (BALLAST.B[this.tier] - 1) * K.impulse, BALLAST.dur)) return false;   // airborne: nothing to blow into
    this.charge = 0; this.plume = BALLAST.dur; this.fired++;
    G.say('Ballast blown');
    this.hiss();
    G.bus.emit('equipment', { kind: 'ballast', tier: this.tier });
    return true;
  }
  update(dt) {
    const G = this.G, sub = G.sub;
    if (this.tier && this.charge < 1) this.charge = Math.min(1, this.charge + dt / Math.max(0.5, this.time));
    if (this.plume > 0) {
      this.plume = Math.max(0, this.plume - dt);
      this.carry += dt * 110;
      const R = sub.radius, v = sub.vel, bub = G.bubbles;
      while (this.carry >= 1) {
        this.carry -= 1;
        const a = Math.random() * 6.283, r = R * 0.7 * Math.sqrt(Math.random());
        _o.set(sub.pos.x + Math.cos(a) * r, sub.pos.y - R * 0.2 + Math.random() * R * 0.5, sub.pos.z + Math.sin(a) * r);
        if (_o.y < sub.water - 0.1) bub.emit(_o, v, _up, 1);   // bubbles only exist under the surface
      }
    }
    this.draw(false);
  }
  /** charge ring (CSS --c, at most 100 steps) and the ready state of the button */
  draw(force) {
    const c = Math.round(this.charge * 100), ready = this.charge >= 1;
    if (c !== this.shown || force) { this.shown = c; this.btn.style.setProperty('--c', (c / 100).toFixed(2)); }
    if (ready !== this.ready || force) { this.ready = ready; this.btn.classList.toggle('ready', ready); this.btn.classList.toggle('cool', !ready); }
  }
  /** a short hiss of venting air (filtered noise), softer and duller when the camera is under water */
  hiss() {
    const a = this.G.audio; if (!a || !a.ctx || a.muted) return;
    const c = a.ctx, t = c.currentTime, under = (this.G.camWater ?? 1) > 0.5;
    if (!noise) { noise = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const src = c.createBufferSource(), hp = c.createBiquadFilter(), lp = c.createBiquadFilter(), g = c.createGain();
    src.buffer = noise; src.loop = true;
    hp.type = 'highpass'; hp.frequency.value = 700;
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(under ? 2600 : 7000, t); lp.frequency.exponentialRampToValueAtTime(under ? 900 : 2400, t + BALLAST.dur + 0.3);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(under ? 0.1 : 0.16, t + 0.05); g.gain.setValueAtTime(under ? 0.1 : 0.16, t + BALLAST.dur * 0.55); g.gain.exponentialRampToValueAtTime(0.0001, t + BALLAST.dur + 0.3);
    src.connect(hp); hp.connect(lp); lp.connect(g); g.connect(a.master);
    src.start(t); src.stop(t + BALLAST.dur + 0.4);
  }
}
