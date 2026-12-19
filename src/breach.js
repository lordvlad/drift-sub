import { sea } from './sea.js';
import { bus } from './bus.js';

/**
 * The scripted full breach of a whale or an orca (fauna.js Whale / Pod). One arc, three phases:
 *   1 rise   from `depth` m below the waterline, the centre climbs on a parabola (vertical speed grows to vy0 at the surface), the horizontal speed halves and the body pitches up with the climb;
 *   2 fly    ballistic (gravity scaled by `gk`, big animals look slow): the nose stays up through the apex (about two thirds of the body are out), then the body rolls over and tips down;
 *   3 crash  it lands on its side with a big splash and sinks away, done after about 2 s.
 * The caller reads x, y, z, pitch, roll (the body pose) and `phase`, `out` (true while the centre is above the waterline) after each step(dt).
 * Emits bus 'splash' { x, y (waterline), z, power 0..1, dir: 'in' | 'out', vy } on both crossings and 'breach' { x, y, z, power } once at the crash (audio: a thump that carries underwater).
 */
const G = 9.81, D2R = Math.PI / 180;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const _ev = { x: 0, y: 0, z: 0, power: 0, dir: 'in', vy: 0 };
function splash(x, y, z, power, dir, vy) { _ev.x = x; _ev.y = y; _ev.z = z; _ev.power = power; _ev.dir = dir; _ev.vy = vy; bus.emit('splash', { ..._ev }); }

export class Breach {
  constructor() { this.phase = 0; this.out = false; this.x = this.y = this.z = 0; this.pitch = this.roll = 0; this.yaw = 0; this.sy = 0; }
  /** begin at (x, y, z) heading `yaw`; len = body length (m); depth = metres below the local waterline; vh0 = current horizontal speed; gk = gravity scale (default 0.4); `rng`: the animal's own seeded stream (src/rng.js), it picks the apex, the roll side and the landing angle */
  start(rng, x, y, z, yaw, len, depth, vh0 = 3, gk = 0.4, power = 1) {
    this.x = x; this.z = z; this.yaw = yaw; this.len = len; this.D = depth; this.vh0 = vh0; this.power = power;
    this.g = G * gk; this.hc = len * (0.085 + rng() * 0.03);   // apex of the centre above the waterline
    this.vy0 = Math.sqrt(2 * this.g * this.hc); this.Tr = 2 * depth / this.vy0;
    this.y0 = y; this.t = 0; this.vh = vh0; this.vy = 0; this.phase = 1; this.out = false; this.pitch = 0; this.roll = 0;
    this.side = rng() < 0.5 ? 1 : -1; this.rollTo = this.side * (1.5 + rng() * 0.8); this.land = (40 + rng() * 15) * D2R;
    this.Tf = 2 * this.vy0 / this.g; this.phi0 = 0; this.y = y; this.sinkT = 0;
  }
  /** advance by dt; returns true while the script runs, false once finished (phase 0) */
  step(dt) {
    if (this.phase === 0) return false;
    this.t += dt;
    const w = sea.waterline(this.x, this.z);
    if (this.phase === 1) {
      const tau = Math.min(1, this.t / this.Tr);
      this.vh = this.vh0 * (1 - 0.55 * tau); this.vy = 2 * this.D * tau / this.Tr;
      this.x += Math.sin(this.yaw) * this.vh * dt; this.z += Math.cos(this.yaw) * this.vh * dt;
      this.y = sea.waterline(this.x, this.z) - this.D * (1 - tau * tau);
      this.pitch += (Math.atan2(this.vy, this.vh) - this.pitch) * (1 - Math.exp(-dt * 3));
      if (tau >= 1) { this.phase = 2; this.t = 0; this.y = w; this.vy = this.vy0; this.phi0 = this.pitch; this.out = true; this.sy = this.vy0; splash(this.x, w, this.z, 0.45 * this.power, 'out', this.vy0); }
    } else if (this.phase === 2) {
      this.vy -= this.g * dt; this.y += this.vy * dt;
      this.x += Math.sin(this.yaw) * this.vh * dt; this.z += Math.cos(this.yaw) * this.vh * dt;
      const s = Math.min(1, this.t / this.Tf), sp = s * s;
      this.pitch = this.phi0 * (1 - sp) + -this.land * sp;
      this.roll = this.rollTo * smooth(0.2, 1, s);
      const wl = sea.waterline(this.x, this.z);
      if (this.vy < 0 && this.y <= wl) {
        this.phase = 3; this.t = 0; this.out = false; this.sy = this.vy; this.y = wl;
        splash(this.x, wl, this.z, this.power, 'in', this.vy);
        bus.emit('breach', { x: this.x, y: wl, z: this.z, power: this.power });
      }
    } else {
      this.sinkT += dt; this.t += dt;
      this.vh *= Math.exp(-dt * 0.9); this.sy += (-1.6 - this.sy) * (1 - Math.exp(-dt * 1.4));
      this.x += Math.sin(this.yaw) * this.vh * dt; this.z += Math.cos(this.yaw) * this.vh * dt; this.y += this.sy * dt;
      this.pitch += (-0.5 - this.pitch) * (1 - Math.exp(-dt * 1.2));
      if (this.t > 2.2) { this.phase = 0; return false; }
    }
    return true;
  }
}
