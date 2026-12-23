import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm } from '../fauna.js';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { SUNFISH_SHEETS } from '../data/sunfish-sheets.js';
import { sunfishGeometry } from '../models/sunfish.js';
import { fishGeometry } from '../models/fish.js';
import { registerModel } from '../models/registry.js';
import { rngFor } from '../rng.js';
import { FAST } from '../spawnplan.js';
import { drift } from '../drift.js';
const DRIFT = 1;   // share of the local water flow (drift.js) that carries a sunfish: the mola drifts with the water (its cleaner fish ride on its flank)

/**
 * Ocean sunfish (Mola mola), one rare solitary animal (fauna.addGroup). It has no tail: it sculls by sweeping the tall dorsal and anal fins from side to side together
 * (a shader stroke on the fins, see sunfishMaterial), steers with the small clavus, and turns slowly and clumsily. Behaviour (all very slow, it is tolerant of the sub):
 *   cruise  wander between waypoints at 6-30 m depth, never closer to the seabed than a body height
 *   visit   a calm sub that comes near: swim over, circle it at 6-9 m with the flank towards it, then wander off again
 *   bask    swim up and lie on its side (roll ~80 deg) right under the surface, drifting, for a minute or two, then roll upright and sink back
 *   clean   go to a reef, hang almost motionless, head-up and tilted, while a few small cleaner fish nibble over its skin
 *   flee    only from a fast, close sub: a slow retreat at its (modest) top speed
 * The mesh is allocated once; the animal is recycled when it falls 195 m behind the sub.
 */

const SCAN = 0.5;   // seconds between two looks of an empty slot at the planned sites around the sub
// planned sites per km2 and 10-minute window at spawn rate 1 (src/spawnplan.js), calibrated by simulation against the timer system this replaced (spawn counts of a cruising sub, see CONTRIBUTING.md)
const DENS = 0.85;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const TAU = Math.PI * 2;
/** squared travel (m) after which a cached seabed value may be wrong by the clearance `cl` the animal keeps above it (terrain slope up to about 1.5); 0 when it has no clearance left */
const clipTravel = (cl) => (cl > 0 ? Math.min(2.25, cl * cl * 0.44) : 0);

// ───────────────────────────── species ─────────────────────────────
// sMin: shallowest seabed to spawn over; cruise [m/s]; burst, acc, dec [m/s, m/s^2]; turn: max yaw rate (rad/s); bank: roll per yaw rate; shy: alarm sensitivity (1 = reefs' fish);
// clear: minimum height above the seabed [m]; probes: [z, y] points on the underside (model units, nose +z, y up) that must stay above the seabed; body: ellipsoid half axes [x, y, z] (model units) for the sub collision;
// f0 / f1: fin beat frequency (rad/s) = f0 + f1 * speed; fin: stroke amplitude of the dorsal / anal fin tips (model units), clav: clavus ripple, pec: pectoral flutter.
export const SUNFISH = [
  { id: 'sunfish', name: 'Ocean sunfish', cls: 'sunfish', min: 0, max: 60, value: 300, rare: true, weight: 1, len: [1.8, 2.6], sMin: 14,
    cruise: [0.45, 0.85], burst: 1.9, acc: 0.22, dec: 0.2, turn: 0.3, bank: 0.5, shy: 0.4, clear: 1.2,
    probes: [[0.22, -0.18], [0.05, -0.5], [-0.15, -0.5], [-0.33, -0.2]], body: [0.1, 0.235, 0.34],
    f0: 2.0, f1: 1.2, fin: 0.1, clav: 0.02, pec: 1,
    act: { night: 0.6, dawn: 1.2, morning: 1.2, day: 1.1, evening: 1.2 } },
];
// the vertex colours are authored for the model preview; the sea is darker, so the animal gets a brightness gain
const GAIN = 1.9;
registerSpecies(SUNFISH);
registerSheets(SUNFISH_SHEETS);

// ───────────────────────────── material ─────────────────────────────
// Lambert with vertex colours plus the scull: the dorsal / anal fin vertices (|y| > the body's 0.24) sway sideways with a phase lag growing towards the tip (both fins to the same side
// at the same time), the clavus (z < -0.2) ripples a little behind them, and the pectoral fins (the only vertices wider than 0.082) flutter. uPh is the beat phase, driven by the animal.
const SCULL = /* glsl */`#include <begin_vertex>
{
  float fk = clamp((abs(position.y) - 0.24) / 0.26, 0.0, 1.0), fh = pow(fk, 1.3), fp = uPh - fk * 1.1;
  transformed.x += sin(fp) * uFin * fh;
  transformed.z += 0.25 * uFin * fh * cos(fp);
  transformed.x += sin(uPh - 1.5) * uClav * smoothstep(-0.2, -0.34, position.z);
  float pk = max(0.0, abs(position.x) - 0.082), pp = uPh * 2.3;
  transformed.z += pk * 1.6 * uPec * sin(pp);
  transformed.x += sign(position.x) * pk * 0.9 * uPec * (0.5 + 0.5 * sin(pp + 1.2));
}`;
function sunfishMaterial() {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const u = { uPh: { value: 0 }, uFin: { value: 0 }, uClav: { value: 0 }, uPec: { value: 0 } };
  mat.userData.u = u;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uPh, uFin, uClav, uPec;').replace('#include <begin_vertex>', SCULL);
  };
  mat.customProgramCacheKey = () => 'sunfish';
  return mat;
}

// ───────────────────────────── spawn sites ─────────────────────────────
const _b = {};
function biomeOf(f, x, z) {
  if (f.biomeAt) return f.biomeAt(x, z, _b);
  const reef = f.reefAt(x, z), rock = f.rockAt(x, z);   // before the terrain knows biomes
  _b.reef = reef; _b.bigreef = 0; _b.open = Math.max(0, 1 - reef - rock * 0.5); _b.deep = 0; _b.cave = rock * 0.3; _b.vent = 0; _b.magma = 0; _b.trench = 0;
  return _b;
}
/**
 * The old ring search (ten random points 85-140 m out, the best score wins) as the test of one planned site: seabed deep enough to swim above, clear of vents and magma, open water preferred
 * (score `(0.5 + 0.5 open) * R(0.75, 1)`, accepted above 0.4: mostly a mild thinning of closed seabed). The roll comes from the site's 'sp' stream, so the plan listing and the spawn agree.
 */
function spotOk(seed, f, site, sp) {
  if (-f.heightAt(site.x, site.z) < sp.sMin) return false;
  const b = biomeOf(f, site.x, site.z);
  if ((b.vent || 0) > 0.2 || (b.magma || 0) > 0.2 || (b.trench || 0) > 0.2) return false;
  return (0.5 + 0.5 * (b.open ?? 0.5)) * rngFor(seed, site.sid, 'sp').R(0.75, 1) > 0.4;
}
/** A reef to be cleaned at: the centre of a big reef, else the most reef-like seabed spot within reach, 9-45 m deep. Returns { x, z, g } or null. */
function findReef(f, from, rng) {
  let best = null; const R = rng.R;
  const score = (x, z) => { const g = f.heightAt(x, z); if (-g < 9 || -g > 45) return -1; const b = biomeOf(f, x, z); return (b.reef || 0) + (b.bigreef || 0) + 0.3 * (b.cave || 0); };
  if (f.featuresNear) for (const ft of f.featuresNear(from.x, from.z, 150)) {
    if (ft.type !== 'bigreef') continue;
    const d = Math.hypot(ft.x - from.x, ft.z - from.z), g = f.heightAt(ft.x, ft.z);
    if (d > 190 || -g < 9 || -g > 45) continue;
    if (!best || d < best.d) best = { x: ft.x, z: ft.z, g, d };
  }
  if (best) return best;
  let bs = 0.35;
  for (let i = 0; i < 16; i++) {
    const a = R(0, TAU), d = R(35, 130), x = from.x + Math.sin(a) * d, z = from.z + Math.cos(a) * d, s = score(x, z);
    if (s > bs) { bs = s; best = { x, z, g: f.heightAt(x, z) }; }
  }
  return best;
}

// ───────────────────────────── the animal ─────────────────────────────
const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const ROLL = 1.38;   // basking on its side: about 80 degrees

/** state: cruise | visit | flee | bask | clean; step: the phase inside bask (up | lie | down) and clean (go | hold | leave); st: seconds left in the phase; cool / idle: timers for the next visit / bask-or-clean; dep: cruise depth; ph: fin beat phase. */
class Sunfish {
  constructor(scene, sp, geo) {
    this.sp = sp; this.mat = sunfishMaterial(); this.u = this.mat.userData.u;
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.rotation.order = 'YXZ'; scene.add(this.mesh);
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.v = 0; this.fs = 0; this.len = 2; this.ph = 0; this.phi = 0; this.active = false;
    this.state = 'cruise'; this.step = ''; this.st = 0; this.t = 0; this.cool = 0; this.idle = 0; this.wp = null; this.wpT = 0; this.dep = 12; this.dir = 1; this.curious = true; this.reef = null; this.hold = 0;
    this.rng = null; this.sid = ''; this.scan = 0;
    this.fc = 0; this.cF = { ok: false, f: 0, x: 0, z: 0, v: 0, yaw: 0, pit: 0, roll: 0 };   // cached floor probe (see floorY)
    this.cleaners = Array.from({ length: 4 }, (_, i) => new Cleaner(scene, i));
  }
  place(wob = 0) { this.mesh.position.copy(this.pos); this.mesh.rotation.set(-this.pitch, this.yaw + 0.03 * wob, this.roll + 0.025 * wob); }
  /** Put the animal at the planned `site` ({ x, z, sid, rng }; scripted spawns pass a debug site and the seabed height `g`), heading roughly towards the sub, in state `st` (cruise | bask | clean). */
  spawn(site, sub, field, st = null, g = field.heightAt(site.x, site.z)) {
    const sp = this.sp, rng = this.rng = site.rng, R = rng.R; this.sid = site.sid;
    this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(this.len);
    this.cr = R(sp.cruise[0], sp.cruise[1]); this.dep = R(7, 28); this.dir = rng.sign(); this.curious = rng.chance(0.8);
    this.t = R(0, 50); this.cool = R(0, 20); this.idle = R(25, 80); this.wp = null; this.wpT = 0; this.fs = 0; this.reef = null; this.phi = R(0, TAU); this.ph = R(0, TAU);
    this.yaw = Math.atan2(sub.pos.x - site.x, sub.pos.z - site.z) + R(-1.2, 1.2); this.pitch = 0; this.roll = 0; this.yawRate = 0; this.v = this.cr * 0.8;
    this.pos.set(site.x, clamp(g + R(6, 14), -Math.min(sp.max, this.dep + 10), -0.6 * this.len - 1.6), site.z);
    const g0 = GAIN; this.mat.color.setRGB(g0 * R(0.92, 1.08), g0 * R(0.92, 1.05), g0 * R(0.9, 1.05));
    for (const c of this.cleaners) c.reset(rng);
    this.state = 'cruise';
    if (st === 'bask' || (st === null && rng() < 0.25)) { this.startBask(true); this.pos.y = this.surfaceY(); this.roll = ROLL * this.dir; this.v = 0.1; }
    else if (st === 'clean' && this.startClean(field, site)) { const r = this.reef; this.pos.set(r.x + 5, r.y, r.z); this.step = 'hold'; this.hold = 6; this.st = R(35, 75); this.pitch = 0.85; this.roll = 0.28 * this.dir; this.v = 0; }
    this.cF.ok = false; this.active = true; this.mesh.visible = true; this.place();
  }
  despawn() { this.active = false; this.mesh.visible = false; for (const c of this.cleaners) c.hide(); }
  /** half the vertical extent of the body in its present roll, metres: upright 0.5 L (the fins), on its side much less */
  halfH() { return this.len * (0.5 * Math.abs(Math.cos(this.roll)) + 0.1 * Math.abs(Math.sin(this.roll))); }
  surfaceY() { return -(this.len * (0.5 * Math.cos(ROLL) + 0.1 * Math.sin(ROLL)) + 0.04); }
  distTo(sub) { return Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z); }
  scare(sub, dt) {
    const f = alarm(sub, this.pos.x, this.pos.y, this.pos.z, this.sp.shy);
    this.fs += (f - this.fs) * (1 - Math.exp(-dt * (f > this.fs ? 2 : 0.3)));
  }
  /**
   * lowest centre height at which no underside probe is below the seabed (+ clear) in the present pose. Cached: re-probed every 4-6 frames, at once after the travel that could eat
   * its clearance above the cached value (see clipTravel) or when its pose turned by more than 0.15 rad.
   */
  floorY(f) {
    const c = this.cF, dx = this.pos.x - c.x, dz = this.pos.z - c.z, mv = dx * dx + dz * dz;
    if (!c.ok || this.fc >= c.f || mv > clipTravel(this.pos.y - c.v) || Math.abs(this.yaw - c.yaw) > 0.15 || Math.abs(this.pitch - c.pit) > 0.15 || Math.abs(this.roll - c.roll) > 0.15) {
      const sp = this.sp, L = this.len, cp = Math.cos(this.pitch), sn = Math.sin(this.pitch), cr = Math.abs(Math.cos(this.roll)), ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
      let need = -1e9;
      for (const [z, y] of sp.probes) {
        const h = (z * cp - y * cr * sn) * L, v = (z * sn + y * cr * cp) * L, g = f.heightAt(this.pos.x + ax * h, this.pos.z + az * h) + sp.clear;
        if (g - v > need) need = g - v;
      }
      const ah = 0.4 * L * cp + 3, g2 = f.heightAt(this.pos.x + ax * ah, this.pos.z + az * ah) + sp.clear + 0.5 * L * cr - 0.4 * L * sn;   // a few metres ahead: rising ground lifts the body early
      c.ok = true; c.x = this.pos.x; c.z = this.pos.z; c.v = g2 > need ? g2 : need; c.f = this.fc + (this.v > 1.2 ? 4 : 6); c.yaw = this.yaw; c.pit = this.pitch; c.roll = this.roll;
    }
    return c.v;
  }
  // ── state changes ──
  startBask(quiet = false) { const rng = this.rng; this.state = 'bask'; this.step = 'up'; this.dir = rng.sign(); this.st = rng.R(50, 110); if (!quiet) this.wp = null; }
  startClean(f, from) {
    const rng = this.rng, R = rng.R, r = findReef(f, from, rng); if (!r) return false;
    this.reef = { x: r.x, z: r.z, y: clamp(r.g + R(5, 8), -40, -(0.5 * this.len + 3)) }; this.state = 'clean'; this.step = 'go'; this.st = 150; this.dir = rng.sign(); return true;
  }
  startVisit() { const rng = this.rng, R = rng.R; this.state = 'visit'; this.st = R(40, 80); this.Ro = R(6, 9) + 0.4 * this.len; this.dir = rng.sign(); }
  startFlee() { const R = this.rng.R; this.state = 'flee'; this.st = R(5, 8); this.cool = R(80, 160); }
  toCruise(cool) { const R = this.rng.R; this.state = 'cruise'; this.wp = null; this.cool = cool ?? this.cool; this.idle = R(90, 220); this.dep = R(7, 28); }
  // ── per frame ──
  update(dt, sub, ctx) {
    const f = ctx.field, rng = this.rng, R = rng.R;
    this.t += dt; this.st -= dt; this.cool -= dt; this.wpT -= dt; this.idle -= dt;
    this.scare(sub, dt);
    const ds = this.distTo(sub), calm = sub.speed < 2.6, st = this.state;
    if (st !== 'flee' && this.fs > (st === 'visit' ? 0.75 : 0.55)) this.startFlee();
    else if (st === 'cruise') {
      if (this.curious && this.cool <= 0 && ds < 90 && calm && this.fs < 0.1) this.startVisit();
      else if (this.idle <= 0) {
        this.idle = R(90, 220); const r = rng();
        if (r < 0.3) this.startBask(); else if (r < 0.6) this.startClean(f, this.pos);
      }
    } else if (st === 'visit') { if (this.st <= 0 || (!calm && this.fs > 0.3)) this.toCruise(R(100, 200)); }
    else if (st === 'flee') { if (this.st <= 0) this.toCruise(); }
    else if (st === 'bask') this.updateBask();
    else if (st === 'clean') this.updateClean(dt);
    this.drive(dt, f, this.want(sub, f));
    for (const c of this.cleaners) c.update(dt, this, this.state === 'clean' && this.step === 'hold' ? 1 : 0);
    if (ds > 195) this.despawn();
  }
  updateBask() {
    const R = this.rng.R;
    if (this.step === 'up') { if (this.pos.y > this.surfaceY() - 0.5 && Math.abs(this.roll) > 0.9 * ROLL) { this.step = 'lie'; this.st = R(50, 110); } }
    else if (this.step === 'lie') { if (this.st <= 0) { this.step = 'down'; this.st = 12; } }
    else if (Math.abs(this.roll) < 0.25 && this.st <= 8) this.toCruise(R(60, 140));   // 'down': upright again
  }
  updateClean(dt) {
    const r = this.reef, dc = Math.hypot(r.x - this.pos.x, r.z - this.pos.z), R = this.rng.R;
    if (this.step === 'go') { if (dc < 5) { this.step = 'hold'; this.st = R(35, 75); this.hold = 0; } else if (this.st <= 0) this.toCruise(R(30, 60)); }
    else if (this.step === 'hold') { this.hold += dt; if (this.st <= 0) { this.step = 'leave'; this.st = 12; } }
    else if (this.st <= 0) this.toCruise(R(60, 140));
  }
  /** a waypoint 30-80 m from the animal over seabed deep enough; falls back to straight on */
  pickWp(f) {
    const sp = this.sp, R = this.rng.R;
    for (let k = 0; k < 9; k++) {
      const a = k < 6 ? this.yaw + R(-1.5, 1.5) : R(0, TAU), d = R(30, 80), x = this.pos.x + Math.sin(a) * d, z = this.pos.z + Math.cos(a) * d;
      if (-f.heightAt(x, z) >= sp.sMin) { this.wp = { x, z }; this.wpT = R(40, 90); return; }
    }
    this.wp = { x: this.pos.x - Math.sin(this.yaw) * 30, z: this.pos.z - Math.cos(this.yaw) * 30 }; this.wpT = 20;
  }
  /** what the animal wants right now: { yaw, speed, y | pitch, roll?, turn?, agile?, fin?, ease?, surface? } */
  want(sub, f) {
    const sp = this.sp, st = this.state, t = this.t, ph = this.phi, w = {}, deep = -(sp.max - 2);
    if (st === 'flee') {
      w.yaw = Math.atan2(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z) + 0.3 * Math.sin(ph + t * 0.4); w.speed = sp.burst * clamp(this.st / 3, 0.35, 1); w.turn = sp.turn * 1.6; w.agile = 1.6;
      w.y = Math.max(this.pos.y - 3, this.floorY(f) + 1); w.roll = 0; w.rRate = 1.4; w.fin = 1.4; return w;
    }
    if (st === 'visit') {
      const dx = this.pos.x - sub.pos.x, dz = this.pos.z - sub.pos.z, d = Math.hypot(dx, dz) || 1, th = Math.atan2(dx, dz), Rt = this.Ro;
      const a = th + this.dir * clamp(0.55 + (d - Rt) * 0.006, 0.4, 1.1);   // the flank turns towards the sub: it circles at about Rt
      w.yaw = Math.atan2(sub.pos.x + Math.sin(a) * Rt - this.pos.x, sub.pos.z + Math.cos(a) * Rt - this.pos.z);
      w.speed = 0.6 + clamp((d - Rt) * 0.1, -0.3, 0.9); w.y = clamp(sub.pos.y + 1.2 * Math.sin(t * 0.3 + ph), deep, -(0.5 * this.len + 1.4)); w.agile = 1.0; w.turn = sp.turn * 1.2;
      return w;
    }
    if (st === 'bask') {
      if (!this.wp || this.wpT <= 0) this.pickWp(f);
      const toWp = Math.atan2(this.wp.x - this.pos.x, this.wp.z - this.pos.z);
      if (this.step === 'up') {   // climb, roll over during the last few metres
        const rise = smooth(this.surfaceY() - this.len * 0.5 - 3.5, this.surfaceY() - this.len * 0.5 - 0.5, this.pos.y);
        w.yaw = toWp; w.speed = this.cr * 0.9; w.y = this.surfaceY(); w.roll = ROLL * this.dir * rise; w.rRate = 0.6; w.surface = rise; w.pitchMax = 0.45; return w;
      }
      if (this.step === 'lie') { w.yaw = this.yaw + 0.25 * Math.sin(ph + t * 0.05); w.speed = 0.1 + 0.05 * Math.sin(t * 0.2 + ph); w.y = this.surfaceY() + 0.06 * Math.sin(t * 0.6 + ph); w.roll = ROLL * this.dir; w.rRate = 0.5; w.surface = 1; w.fin = 0.18 * smooth(0.4, 0.9, Math.sin(t * 0.25 + ph * 2)); w.turn = 0.15; return w; }
      w.yaw = toWp; w.speed = this.cr * 0.7; w.y = Math.max(-this.dep, deep); w.roll = 0; w.rRate = 0.7; return w;   // down
    }
    if (st === 'clean') {
      const r = this.reef, dc = Math.hypot(r.x - this.pos.x, r.z - this.pos.z), to = Math.atan2(r.x - this.pos.x, r.z - this.pos.z);
      if (this.step === 'go') { w.yaw = to; w.speed = Math.min(this.cr * 1.1, 0.25 + dc * 0.05); w.y = r.y; w.ease = 0.15; return w; }
      if (this.step === 'hold') {   // head up, a little rolled, hanging in place; the fins barely move
        const k = smooth(0, 4, this.hold);
        w.yaw = this.yaw + 0.2 * Math.sin(ph + t * 0.05); w.speed = 0; w.pitch = 0.85 * k; w.pRate = 0.35; w.roll = 0.28 * this.dir * k; w.rRate = 0.35; w.y = r.y + 0.3 * Math.sin(t * 0.3 + ph); w.ease = 0.5; w.fin = 0.22 + 0.1 * Math.sin(t * 0.5); w.turn = 0.12;
        return w;
      }
      w.yaw = this.yaw + 0.4 * Math.sin(ph + t * 0.1); w.speed = this.cr * 0.7; w.y = Math.max(-this.dep, deep); w.pitch = 0; w.roll = 0; w.rRate = 0.5; w.pRate = 0.6; return w;   // leave
    }
    // cruise
    if (!this.wp || this.wpT <= 0 || Math.hypot(this.wp.x - this.pos.x, this.wp.z - this.pos.z) < 6) this.pickWp(f);
    w.yaw = Math.atan2(this.wp.x - this.pos.x, this.wp.z - this.pos.z) + 0.15 * Math.sin(t * 0.2 + ph); w.speed = this.cr;
    w.y = clamp(-this.dep + 2.5 * Math.sin(t * 0.06 + ph), deep, -(0.5 * this.len + 1.4));
    return w;
  }
  /** One step of swimming: speed, yaw rate, pitch and roll all follow the wish slowly (that is the clumsiness), then move, keep off the seabed and below the surface, beat the fins. */
  drive(dt, f, w) {
    const sp = this.sp, u = this.u; this.fc++;
    this.v += clamp(w.speed - this.v, -sp.dec * dt, sp.acc * dt);
    this.yawRate += (clamp(angDiff(this.yaw, w.yaw), -1, 1) * (w.turn ?? sp.turn) - this.yawRate) * (1 - Math.exp(-dt * (w.agile ?? 0.7)));
    this.yaw += this.yawRate * dt;
    const pm = w.pitchMax ?? 0.3, wp = w.pitch !== undefined ? w.pitch : clamp((w.y - this.pos.y) * 0.18 / Math.max(0.6, this.v), -pm, pm);
    this.pitch += (wp - this.pitch) * (1 - Math.exp(-dt * (w.pRate ?? 0.8)));
    const wr = w.roll !== undefined ? w.roll : -this.yawRate * sp.bank;
    this.roll += (wr - this.roll) * (1 - Math.exp(-dt * (w.rRate ?? 0.9)));
    const cp = Math.cos(this.pitch), sn = Math.sin(this.pitch);
    this.pos.x += Math.sin(this.yaw) * cp * this.v * dt; this.pos.z += Math.cos(this.yaw) * cp * this.v * dt; this.pos.y += sn * this.v * dt;
    drift.carry(this.pos, DRIFT, dt);
    if (w.ease) this.pos.y += (w.y - this.pos.y) * Math.min(1, dt * w.ease);
    const need = this.floorY(f), d = need - this.pos.y;
    if (d > 0) this.pos.y += d > 0.5 ? d : d * Math.min(1, dt * 4);
    const top = -(this.halfH() + (w.surface ? 0.03 : 0.2)), over = this.pos.y - top;   // the surface: eased, so rolling upright again at the surface sinks it smoothly
    if (over > 0) this.pos.y -= over > 0.6 ? over : over * Math.min(1, dt * 3);
    // beat: the phase runs with the speed; the stroke is wide when it works, small when it hangs or lies
    const vn = clamp(this.v / sp.cruise[1], 0, 1.6);
    this.ph += (sp.f0 + sp.f1 * this.v) * dt;
    const fin = w.fin ?? (0.35 + 0.65 * vn);
    u.uPh.value = this.ph; u.uFin.value = sp.fin * fin; u.uClav.value = sp.clav * (0.3 + 0.7 * vn); u.uPec.value = sp.pec * (0.3 + 0.5 * vn);
    this.place(Math.sin(this.ph) * clamp(this.v / sp.cruise[1], 0, 1) * (1 - 0.7 * Math.min(1, Math.abs(this.roll))));
  }
  /** Hull-vs-ellipsoid collision (the body is a tall flat disc; hull.js, `pos` = the hull centre): the ellipsoid grows by the hull's reach toward the fish and pushes the hull out along its normal, returns the impact speed. */
  hit(pos, vel, hull) {
    if (!this.active) return 0;
    const L = this.len, far = L + hull.max;
    if (Math.abs(pos.x - this.pos.x) > far || Math.abs(pos.z - this.pos.z) > far || Math.abs(pos.y - this.pos.y) > far) return 0;
    const hr = hull.reach(this.pos.x - pos.x, this.pos.y - pos.y, this.pos.z - pos.z);   // the hull's extent toward the fish
    const [bx, by, bz] = this.sp.body, ax = bx * L + hr, ay = by * L + hr, az = bz * L + hr;
    _q.copy(this.mesh.quaternion).invert(); _v.copy(pos).sub(this.pos).applyQuaternion(_q);   // sub in the animal's frame
    const k = Math.hypot(_v.x / ax, _v.y / ay, _v.z / az); if (k >= 1) return 0;
    _w.set(_v.x / (ax * ax), _v.y / (ay * ay), _v.z / (az * az)).normalize();                     // outward normal (local)
    _v.multiplyScalar(1 / Math.max(k, 0.02));
    _w.applyQuaternion(this.mesh.quaternion); _v.applyQuaternion(this.mesh.quaternion);
    pos.x = this.pos.x + _v.x; pos.y = this.pos.y + _v.y; pos.z = this.pos.z + _v.z;
    const cp = Math.cos(this.pitch), fx = Math.sin(this.yaw) * cp, fy = Math.sin(this.pitch), fz = Math.cos(this.yaw) * cp;
    const vn = (vel.x - fx * this.v) * _w.x + (vel.y - fy * this.v) * _w.y + (vel.z - fz * this.v) * _w.z;
    if (vn < 0) { vel.x -= _w.x * vn * 1.15; vel.y -= _w.y * vn * 1.15; vel.z -= _w.z * vn * 1.15; return -vn; }
    return 0;
  }
}

// ───────────────────────────── cleaner fish ─────────────────────────────
/** One small wrasse that works over the flank of a sunfish that hangs at a reef: swims in, wanders over the skin in a Lissajous path, swims off again. */
class Cleaner {
  constructor(scene, i) {
    this.i = i; this.mat = makeCreatureMaterial({ amp: 0.1, freq: 10, wave: 6 }); this.mat.color.setRGB(...(i % 2 ? [1.4, 1.1, 0.45] : [0.55, 0.9, 1.5]));
    this.mesh = new THREE.Mesh(Cleaner.geo || (Cleaner.geo = fishGeometry('wrasse')), this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; scene.add(this.mesh);
    this.size = 0.2; this.mesh.scale.setScalar(this.size); this.a = 0; this.t = 0; this.side = i % 2 ? 1 : -1; this.k = [0.7, 0.6, 0, 0]; this.far = new THREE.Vector3();
  }
  /** this animal's own look and pace, drawn from the sunfish's stream at its spawn */
  reset(rng) {
    const R = rng.R; this.size = R(0.16, 0.26); this.mesh.scale.setScalar(this.size); this.t = R(0, 50); this.k[0] = R(0.5, 0.9); this.k[1] = R(0.4, 0.8); this.k[2] = R(0, TAU); this.k[3] = R(0, TAU);
  }
  hide() { this.a = 0; this.mesh.visible = false; }
  /** local position (units of the sunfish's length) on the flank at time t */
  local(t, out) {
    const k = this.k;
    return out.set(this.side * (0.13 + 0.015 * Math.sin(t * 1.7)), 0.3 * Math.sin(t * k[0] + k[2]), 0.22 * Math.sin(t * k[1] + k[3]) + 0.03);
  }
  update(dt, fish, want) {
    this.a = clamp(this.a + (want ? dt / (3 + this.i) : -dt / 3), 0, 1);
    if (this.a <= 0.001) { this.mesh.visible = false; return; }
    this.t += dt;
    const L = fish.len, q = fish.mesh.quaternion, e = smooth(0, 1, this.a);
    this.local(this.t, _v).multiplyScalar(L).applyQuaternion(q).add(fish.pos);
    this.far.set(this.side * 3, -1 + this.i * 0.6, -3 + this.i).applyQuaternion(q).add(fish.pos);
    this.mesh.position.copy(_v).lerp(this.far, 1 - e);
    this.local(this.t + 0.15, _w).multiplyScalar(L).applyQuaternion(q).add(fish.pos); _w.lerp(this.far, 1 - e);
    if (_w.distanceToSquared(this.mesh.position) > 1e-8) this.mesh.lookAt(_w);
    this.mesh.visible = true;
  }
}

// ───────────────────────────── the group ─────────────────────────────
class SunfishGroup {
  constructor() { this.id = 'sunfish'; this.fish = null; this.field = null; this.plan = null; this.def = null; }
  init(game) {
    this.field = game.field; this.game = game;
    const plan = this.plan = game.fauna.plan, sp = SUNFISH[0];
    this.fish = new Sunfish(game.scene, sp, sunfishGeometry());
    this.fish.scan = 0.25;
    // the old ring of findSpot (85-140 m around the sub) with its filters applied once to each planned site
    this.def = plan.define('sunfish.mola', { dens: DENS, win: FAST, minD: 85, maxD: 140, test: (site, rng, f) => spotOk(plan.seed, f, site, sp), species: (site, f) => (spotOk(plan.seed, f, site, sp) ? sp.id : null), clim: sp });
    game.fauna.addGroup(this);
  }
  /** spawn-rate multiplier: time of day and species weight */
  rate(ctx) { return (this.fish.sp.act[ctx.phase] ?? 1) * this.fish.sp.weight * spawnMul(this.fish.sp, 'sunfish'); }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1); const p = this.fish;
    if (p.active) { p.update(dt, sub, ctx); return; }
    if ((p.scan -= dt) > 0) return;
    p.scan = SCAN;
    const site = this.plan.claim(this.def, sub, this.rate(ctx), ctx.field, ctx);
    if (site) { p.spawn(site, sub, ctx.field); this.plan.follow(site, p); }
  }
  collide(pos, vel, hull) { return this.fish.active ? this.fish.hit(pos, vel, hull) : 0; }
  /** The animal as the photo scorer sees it: its height incl. fins is the length that fills the frame. */
  sightings(emit) { const m = this.fish; if (m.active) emit(m.sp, 'big', m.len * 0.95, m.pos.x, m.pos.y, m.pos.z, { maxDist: 170, minFrac: 0.012 }); }
  hideAll() { if (this.fish.active) this.fish.despawn(); }
  /** Test / debug helper: put the sunfish `dist` metres from the sub, `yawOff` radians off its heading, optionally in state `st` ('cruise' | 'bask' | 'clean'). Returns the animal. */
  spawnNear(id = 'sunfish', dist = 12, n, yawOff = 0, sub = this.game.sub, st = 'cruise') {
    const p = this.fish, f = this.field; if (p.active) p.despawn();
    const head = Math.atan2(sub.fwd.x, sub.fwd.z), site = this.plan.debugSite(), R = site.rng.R;
    let g = null;
    for (let k = 0; k < 40 && g === null; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, h = f.heightAt(x, z);
      if (-h >= p.sp.sMin) { site.x = x; site.z = z; g = h; }
    }
    if (g === null) { site.x = sub.pos.x + Math.sin(head + yawOff) * dist; site.z = sub.pos.z + Math.cos(head + yawOff) * dist; g = Math.min(f.heightAt(site.x, site.z), sub.pos.y - 8); }
    p.spawn(site, sub, f, st, g);
    if (st === null || st === 'cruise') { p.pos.y = clamp(sub.pos.y, -50, -(0.5 * p.len + 1.4)); p.place(); }
    return p;
  }
}

registerModel('sunfish', { geometry: () => sunfishGeometry(), tint: new THREE.Color().setScalar(GAIN), kind: 'single' });

export const sunfish = new SunfishGroup();
export default { name: 'sunfish', init(game) { sunfish.init(game); game.sunfish = sunfish; } };
