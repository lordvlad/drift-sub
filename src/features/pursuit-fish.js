/**
 * The fleeing fish of the long chase: a motion model (Flee, no rendering) and a single-fish body that looks like one member of a
 * Great barracuda school (same geometry, same creature material, same brightness gain).
 *
 * Flee: a long smooth path. Weaving turns, slow dives and climbs inside the 3..36 m depth band, terrain / collider / landmark look-ahead
 * (it never enters the seabed and turns away from big landmarks), and a swim speed that bursts and recovers around a mean that ramps up
 * over the chase (PLAN), so any submarine falls behind sooner or later.
 */
import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

export const BAND_TOP = -3, BAND_BOT = -36;
/** speed schedule: mean swim speed (m/s) after tau seconds = min(vMax, v0 + k * min(tau, t2) + k2 * (tau - t2)+): a gentle ramp, then a steeper one */
export const PLAN = { v0: 10.5, k: 0.1, t2: 60, k2: 0.16, vMax: 27 };
export const baseSpeed = (tau, plan = PLAN) => Math.min(plan.vMax, plan.v0 + plan.k * Math.min(tau, plan.t2) + plan.k2 * Math.max(0, tau - plan.t2));

/** small seeded generator (tests are repeatable; the game seeds from Math.random) */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const HEADS = [0, 0.3, -0.3, 0.6, -0.6, 0.95, -0.95, 1.4, -1.4];   // candidate turns (rad) for the look-ahead steering

export class Flee {
  /** start = { x, y, z, yaw, pitch, v, size }; plan overrides PLAN */
  constructor(start, rand = Math.random, plan = PLAN) {
    this.r = rand; this.plan = plan;
    this.x = start.x; this.y = start.y; this.z = start.z; this.yaw = start.yaw; this.pitch = start.pitch || 0; this.v = Math.max(2, start.v || 0); this.size = start.size || 1.3;
    this.clr = this.size * 0.5 + 2.2;
    this.tau = 0; this.yawRate = 0; this.stam = 1; this.mode = 'burst'; this.modeT = 2.6; this.factor = 1;   // the dart: a burst right away
    this.dest = this.v; this.slow = 1;   // slow: 1 = full pace; the end of a chase eases it down so the fish swims off calmly
    this.wp = [3 + this.r() * 6, 5 + this.r() * 8].map((p) => ({ p, ph: this.r() * TAU }));   // weave: periods (s) and phases
    this.wa = 0.2 + this.r() * 0.08;                     // weave strength (rad/s)
    this.dp = [14 + this.r() * 12, 7 + this.r() * 6].map((p) => ({ p, ph: this.r() * TAU }));   // dive / climb cycles
    this.d0 = 12 + this.r() * 8; this.damp = 6 + this.r() * 4;
    this.pick = 0; this.steerT = 0; this.turn = 0; this.avoid = 0; this.pathLen = 0;
    this.feat = []; this.featT = 0; this.yGoal = this.y;
  }
  /** weave + obstacle steering decision (every ~0.1 s) */
  steer(env) {
    const { yaw, v } = this, d1 = 8 + v * 0.9, d2 = 10 + v * 2.0, d3 = 12 + v * 3.2, top = BAND_TOP - 1.5;
    let best = 0, bc = 1e9;
    for (let i = 0; i < HEADS.length; i++) {
      const a = HEADS[i], ya = yaw + a, sx = Math.sin(ya), sz = Math.cos(ya);
      let cost = Math.abs(a) * 0.35 + (i === this.pick ? -0.12 : 0);
      for (const d of [d1, d2, d3]) {
        const px = this.x + sx * d, pz = this.z + sz * d, need = env.height(px, pz) + this.clr;
        if (need > top) cost += 7 + (need - top) * 0.2; else if (need > this.y + 1) cost += (need - this.y) * 0.05;
        if (env.blocked && env.blocked(px, clamp(this.y, need, top), pz, 2.6 + this.size)) cost += 6;
        for (const f of this.feat) { const dx = px - f.x, dz = pz - f.z, rr = f.r * 0.9 + 6; if (dx * dx + dz * dz < rr * rr && this.y < f.y + f.r * 0.8) cost += 5; }
      }
      if (cost < bc) { bc = cost; best = i; }
    }
    this.pick = best; this.avoid = HEADS[best];
  }
  /** advance dt seconds; env = { height(x, z), blocked?(x, y, z, r), features?(x, z, r), pressure (0..1: how close the pursuer is) } */
  step(dt, env) {
    this.tau += dt; const tau = this.tau, r = this.r;
    // ---- speed: burst / cruise / recover around the ramping mean ----
    this.modeT -= dt;
    if (this.mode === 'burst') {
      this.stam -= dt / 6.5;
      if (this.modeT <= 0 || this.stam < 0.12) { this.mode = 'recover'; this.modeT = 1.8 + r() * 1.6; }
    } else if (this.mode === 'recover') {
      this.stam = Math.min(1, this.stam + dt * 0.12);
      if (this.modeT <= 0) { this.mode = 'cruise'; this.modeT = 0; }
    } else {
      this.stam = Math.min(1, this.stam + dt * 0.1);
      if (this.stam > 0.5 && r() < dt * (0.1 + 0.55 * (env.pressure || 0))) { this.mode = 'burst'; this.modeT = 2.4 + r() * 2.0; }
    }
    const want = this.mode === 'burst' ? 1.24 : this.mode === 'recover' ? 0.84 : 1;
    this.factor += (want - this.factor) * (1 - Math.exp(-dt * 1.6));
    this.dest = baseSpeed(tau, this.plan) * this.factor * this.slow;
    const dv = this.dest - this.v;
    this.v += dv > 0 ? Math.min(dv, (tau < 2.5 ? 14 : 8) * dt) : Math.max(dv, -5 * dt);
    // ---- heading ----
    this.steerT -= dt;
    if (this.steerT <= 0) {
      this.steerT = 0.1;
      this.featT -= 0.1;
      if (this.featT <= 0 && env.features) { this.featT = 0.6; this.feat = env.features(this.x, this.z, 120 + this.v * 3).filter((f) => f.r <= 120 && f.type !== 'bigreef' && f.type !== 'seamount' && f.type !== 'dropoff' && f.type !== 'trench'); }
      this.steer(env);
    }
    const wmax = clamp(6.5 / Math.max(6, this.v), 0.22, 0.6);
    let w = 0; for (const s of this.wp) w += Math.sin(tau * TAU / s.p + s.ph);
    w *= this.wa * 0.5 * clamp(1 - Math.abs(this.avoid) * 1.2, 0, 1);
    const tgt = clamp(w + this.avoid * 1.5, -wmax * 1.5, wmax * 1.5);
    this.yawRate += (tgt - this.yawRate) * (1 - Math.exp(-dt * 1.7));
    this.yaw += clamp(this.yawRate, -wmax * 1.5, wmax * 1.5) * dt;
    // ---- depth ----
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
    let yGoal = -(this.d0 + this.damp * Math.sin(tau * TAU / this.dp[0].p + this.dp[0].ph) + 0.4 * this.damp * Math.sin(tau * TAU / this.dp[1].p + this.dp[1].ph));
    let floor = env.height(this.x, this.z) + this.clr, near = floor;
    for (const d of [4 + this.v * 0.5, this.v * 1.2, this.v * 2.2, this.v * 3.2]) {
      const g = env.height(this.x + ax * d, this.z + az * d) + this.clr; floor = Math.max(floor, g);
      if (d < this.v * 0.8) near = Math.max(near, g);
    }
    yGoal = clamp(Math.max(yGoal, floor), BAND_BOT, BAND_TOP - 0.5);
    this.yGoal = yGoal;
    const dy = yGoal - this.y, urgent = this.y < near + 1.5 ? 2.5 : 1;
    const pt = clamp(Math.asin(clamp(dy / Math.max(4, this.v * 2.2), -0.6, 0.6)) * urgent, -0.55, 0.55);
    this.pitch += (pt - this.pitch) * (1 - Math.exp(-dt * 1.6 * urgent));
    // ---- move ----
    const cp = Math.cos(this.pitch), step = this.v * dt;
    this.x += ax * cp * step; this.z += az * cp * step; this.y += Math.sin(this.pitch) * step; this.pathLen += step;
    const g = env.height(this.x, this.z) + this.size * 0.45 + 0.8;
    if (this.y < g) { this.y = g; if (this.pitch < 0) this.pitch = 0; }
    if (this.y > BAND_TOP) { this.y = BAND_TOP; if (this.pitch > 0) this.pitch = 0; }
    if (this.y < BAND_BOT) { this.y = BAND_BOT; if (this.pitch < 0) this.pitch = 0; }
    if (env.push) { const o = env.push(this.x, this.y, this.z, 0.9 + this.size * 0.2); if (o) { this.x = o[0]; this.y = o[1]; this.z = o[2]; } }   // rock / coral colliders: slide round them
  }
  /** tail beat rate (rad/s) of the creature shader: graceful, at most ~2 beats per second */
  beat() { return clamp(5.2 + this.v * 0.34, 5.2, 12.5) / (0.6 + this.size * 0.3); }
}

/** One fish drawn like a member of the school (shared geometry, own material). */
export class FishBody {
  constructor(scene, geo, sp, gain) {
    this.sp = sp; this.mat = makeCreatureMaterial(sp.mat); this.gain = gain; this.scene = scene;
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.matrixAutoUpdate = false;
    scene.add(this.mesh);
    this.size = 1.3; this.fade = 1; this.freq = this.mat.userData.u.uFreq.value; this.active = false;
    this._r = new THREE.Vector3(); this._u = new THREE.Vector3(); this._d = new THREE.Vector3();
  }
  /** show the fish with the colour / size of a school member (colour = its instance colour, which already holds the gain) */
  show(size, color) {
    this.size = size; this.mat.color.setRGB(color?.r ?? this.gain, color?.g ?? this.gain, color?.b ?? this.gain);
    this.mat.transparent = false; this.mat.opacity = 1; this.fade = 1; this.mesh.visible = true; this.active = true;
  }
  hide() { this.mesh.visible = false; this.active = false; this.mat.transparent = false; this.mat.opacity = 1; }
  setFade(k) { this.fade = k; this.mat.transparent = k < 1; this.mat.opacity = k; }
  /** same basis as the school's instance matrices: right = (dz, 0, -dx), up = d x right, scaled by the fish size */
  place(x, y, z, yaw, pitch, dt) {
    const cp = Math.cos(pitch), dx = Math.sin(yaw) * cp, dy = Math.sin(pitch), dz = Math.cos(yaw) * cp;
    let rx = dz, rz = -dx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
    const ux = dy * rz, uy = dz * rx - dx * rz, uz = -dy * rx, s = this.size;
    this.mesh.matrix.set(rx * s, ux * s, dx * s, x, 0, uy * s, dy * s, y, rz * s, uz * s, dz * s, z, 0, 0, 0, 1);
    this.mesh.matrixWorldNeedsUpdate = true;
  }
  /** ease the beat rate (the material keeps the phase continuous) */
  beat(target, dt) { this.freq += (target - this.freq) * (1 - Math.exp(-dt * 1.5)); this.mat.userData.u.uFreq.value = this.freq; }
  dispose() { this.scene.remove(this.mesh); this.mat.dispose(); }
}
