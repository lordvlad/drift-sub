/**
 * Surface physics, the game side (the model itself lives in Sub._medium, src/sub.js):
 *   - bus 'gurgle' { x, y, z } (the surface trim lets go when the rise lever goes down): a short burst of bubbles and a quiet bubbling sound.
 *   - debug / test hooks on `game` and, once the game has started, `__sim`: placeBelowSurface(depth), launch(speed, pitchDeg, depth), surfaceState().
 */
import * as THREE from 'three';

const _o = new THREE.Vector3(), _v = new THREE.Vector3(), _up = new THREE.Vector3(0, 1.2, 0);
let G;

function gurgle(e) {
  const sub = G.active, R = sub.radius;
  for (let i = 0; i < 14; i++) {
    _o.set(e.x + (Math.random() - 0.5) * R * 1.4, e.y - 0.1 - Math.random() * R * 0.9, e.z + (Math.random() - 0.5) * R * 1.4);
    G.bubbles.emit(_o, sub.vel, _up, 0.4);
  }
  const a = G.audio; if (!a || !a.ctx || a.muted) return;
  const c = a.ctx;
  for (let i = 0; i < 5; i++) {   // a few bubbles popping: short sine blips that glide upwards
    const t = c.currentTime + i * 0.07 + Math.random() * 0.05, o = c.createOscillator(), g = c.createGain(), f = 260 + Math.random() * 420;
    o.type = 'sine'; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 1.8, t + 0.06);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(g); g.connect(a.master); o.start(t); o.stop(t + 0.1);
  }
}

/** debug: put the sub just below the waterline (depth m under it), at rest, level, trim reset */
function placeBelowSurface(depth = 1.4) {
  const s = G.sub, w = G.sea.waterline(s.pos.x, s.pos.z);
  s.pos.y = w - depth; s.vel.set(0, 0, 0); s.pitch = 0; s.pitchRate = 0; s.roll = 0; s.trim = 0; s.trimOn = false; s.riseHold = 0; s.throttle = 0; s._airPrev = -99;
  return s.pos.y;
}
/** debug: launch the sub from `depth` m under the waterline along its heading at `speed` m/s and `pitchDeg` degrees nose up (motor at full power when speed > 0) */
function launch(speed = 8.4, pitchDeg = 60, depth = 10) {
  const s = G.sub, p = (pitchDeg * Math.PI) / 180, w = G.sea.waterline(s.pos.x, s.pos.z);
  s.pos.y = w - depth; s.pitch = p; s.pitchRate = 0; s.trim = 0; s.trimOn = false; s.riseHold = 0; s._airPrev = -99;
  s.fwd.set(Math.sin(s.yaw) * Math.cos(p), Math.sin(p), Math.cos(s.yaw) * Math.cos(p));
  s.vel.copy(_v.copy(s.fwd).multiplyScalar(speed)); s.throttle = speed > 0 ? 1 : 0;
  return { x: s.pos.x, y: s.pos.y, z: s.pos.z, vy: s.vel.y };
}
const surfaceState = () => { const s = G.sub; return { phi: s.phi, air: s.air, water: s.water, floating: s.floating, airborne: s.airborne, trim: s.trim, B: s.B, leaps: s.leaps, apexBest: s.apexBest, roll: s.roll, pitch: s.pitch, y: s.pos.y }; };

let hooked = false;
export default {
  name: 'surface',
  init(game) {
    G = game;
    game.bus.on('gurgle', gurgle);
    game.placeBelowSurface = placeBelowSurface; game.launch = launch; game.surfaceState = surfaceState;
  },
  update() {
    if (!hooked && window.__sim) { hooked = true; Object.assign(window.__sim, { placeBelowSurface, launch, surfaceState }); }   // __sim is created after the features start
  },
};
