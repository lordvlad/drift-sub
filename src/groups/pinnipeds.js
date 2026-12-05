import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm } from '../fauna.js';
import { registerSpecies } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { PINNIPED_SHEETS } from '../data/pinniped-sheets.js';
import * as M from '../models/pinnipeds.js';
import { registerModel } from '../models/registry.js';

/**
 * Marine mammals of the shallows (the "pinniped" fauna group): harbour seal, California sea lion, walrus.
 * One fauna group (fauna.addGroup) that owns one party per species, built from individually animated members (each with its own mesh, material and body bend):
 *   seal      1-3 animals, curious: drift along slowly, now and then swim up for air, and when a calm sub is near they come over, circle it at 4-8 m, then wander off
 *   sealion   2-6 animals, playful and bold: fast agile swimming with flipper strokes, circle the sub at 6-11 m with loops, corkscrews and close passes
 *   walrus    rare, 1-2 animals, shy: root along the soft seabed head down, travel between patches, glance at a quiet sub, bolt from a fast one
 * All meshes are allocated once; a party is recycled when it falls 195 m behind the sub, so memory is bounded.
 */

const R = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const TAU = Math.PI * 2;
/** squared travel (m) after which a cached seabed value may be wrong by the clearance `cl` the animal keeps above it (terrain slope up to about 1.5); 0 when it has no clearance left */
const clipTravel = (cl) => (cl > 0 ? Math.min(2.25, cl * cl * 0.44) : 0);

// ───────────────────────────── species ─────────────────────────────
// sMin / sMax: seabed depth window for spawning and waypoints; shy: alarm sensitivity (1 = reefs' fish); cruise [m/s]; burst, acc, dec [m/s, m/s^2]; turn: max yaw rate (rad/s);
// bank: roll per yaw rate; probes: [z, y, margin?] points on the underside (model units, nose +z) that must stay above the seabed; chain: sphere-chain collision body [z, r];
// mat: creature material (side-to-side body wave); f0 / f1: beat frequency (rad/s) = f0 + f1 * speed; fl: fore-flipper stroke amplitude (rad); fx: body half-width past which vertices count as flipper.
export const PINNIPEDS = [
  { id: 'seal', name: 'Harbour seal', cls: 'seal', min: 0, max: 35, value: 60, weight: 2.5, len: [1.4, 1.9], party: [1, 3], sMin: 3.5, sMax: 40,
    cruise: [0.7, 1.25], burst: 3.8, acc: 1.3, dec: 0.9, turn: 1.0, bank: 0.7, shy: 0.6, ceil: 0.85, clear: 0.3,
    probes: [[0.5, -0.02], [0.3, -0.09], [0.05, -0.13], [-0.2, -0.1], [-0.5, -0.02]], chain: [[0.3, 0.1], [0.05, 0.12], [-0.2, 0.09], [-0.4, 0.04]],
    mat: { amp: 0.09, freq: 4, wave: 3.5, from: 0 }, f0: 2.4, f1: 1.5, fl: 0, fx: 0.2, bend: { k: 1.5, cap: [0.3, 0.2] },
    first: [6, 25], next: [35, 90], act: { night: 0.5, dawn: 1.2, morning: 1.2, day: 1.1, evening: 1.2 } },
  { id: 'sealion', name: 'California sea lion', cls: 'sealion', min: 0, max: 40, value: 80, weight: 2, len: [1.8, 2.3], party: [2, 6], sMin: 5, sMax: 48,
    cruise: [1.8, 3.0], burst: 6.2, acc: 2.2, dec: 1.4, turn: 1.5, bank: 1.1, shy: 0.35, ceil: 0.9, clear: 0.35,
    probes: [[0.5, -0.01], [0.3, -0.06], [0.1, -0.11], [-0.15, -0.09], [-0.5, -0.02]], chain: [[0.38, 0.05], [0.2, 0.07], [0, 0.09], [-0.22, 0.07], [-0.4, 0.04]],
    mat: { amp: 0.035, freq: 4, wave: 3.5, from: 0 }, f0: 3.2, f1: 1.4, fl: 0.6, fx: 0.092, bend: { k: 1.6, cap: [0.32, 0.25] },
    first: [15, 50], next: [45, 110], act: { night: 0.4, dawn: 1.1, morning: 1.3, day: 1.2, evening: 1.1 } },
  { id: 'walrus', name: 'Walrus', cls: 'walrus', min: 5, max: 60, value: 260, rare: true, weight: 0.7, len: [2.6, 3.4], party: [1, 2], sMin: 8, sMax: 60,
    cruise: [0.45, 0.85], burst: 2.8, acc: 0.8, dec: 0.6, turn: 0.55, bank: 0.5, shy: 1.1, ceil: 1.5, clear: 0.12,
    probes: [[0.5, -0.27], [0.47, -0.1], [0.2, -0.17], [-0.05, -0.17], [-0.3, -0.12], [-0.5, -0.03]], chain: [[0.4, 0.07], [0.22, 0.15], [0, 0.19], [-0.2, 0.16], [-0.38, 0.07]],
    mat: { amp: 0.03, freq: 3, wave: 2.6, from: 0 }, f0: 1.6, f1: 1.6, fl: 0.35, fx: 0.19, bend: { k: 1.2, cap: [0.2, 0.15] },
    first: [40, 120], next: [120, 260], act: { night: 0.8, dawn: 1, morning: 1, day: 1, evening: 1 } },
];
// the vertex colours are authored for the model preview; the sea is darker, so each species gets a brightness gain
const GAIN = { seal: 1.45, sealion: 2.0, walrus: 1.15 };
registerSpecies(PINNIPEDS);
registerSheets(PINNIPED_SHEETS);

const GEOS = { seal: () => M.sealGeometry(), sealion: () => M.seaLionGeometry(), walrus: () => M.walrusGeometry() };

// ───────────────────────────── material ─────────────────────────────
// creature material (side-to-side body wave + body bend) plus a fore-flipper stroke: vertices farther from the axis than the body is wide (uFx) and between the shoulders
// and the chest rotate about the flipper root by uFl * sin(beat), both flippers together, with a little fore-aft paddle
const FLIP = /* glsl */`
  {
    float fk = max(0.0, abs(position.x) - uFx);
    float fw = smoothstep(-0.08, 0.1, position.z) * smoothstep(0.34, 0.2, position.z);
    float fp = uTime * uFreq + uOff;
    float th = uFl * sin(fp) * fw;
    transformed.y += fk * sin(th);
    transformed.x -= sign(position.x) * fk * (1.0 - cos(th));
    transformed.z += fk * 0.2 * uFl * sin(fp - 1.2) * fw;
  }
  #ifdef BEND`;
function pinnipedMaterial(sp) {
  const mat = makeCreatureMaterial({ ...sp.mat, bend: true }), u = mat.userData.u, base = mat.onBeforeCompile;
  u.uFl = { value: 0 }; u.uFx = { value: sp.fx };
  mat.onBeforeCompile = (shader) => {
    base(shader);   // adds every uniform in `u` (uFl, uFx too)
    shader.vertexShader = shader.vertexShader.replace('uniform vec2 uBend;', 'uniform vec2 uBend;\nuniform float uFl, uFx;').replace('#ifdef BEND\n  float bt', FLIP + '\n  float bt')   // the vertex block's bend, not the normal block's;
  };
  mat.customProgramCacheKey = () => 'pinniped';
  return mat;
}

// ───────────────────────────── spawn sites ─────────────────────────────
const _b = {};
function biomeOf(f, x, z) {
  if (f.biomeAt) return f.biomeAt(x, z, _b);
  const reef = f.reefAt(x, z), rock = f.rockAt(x, z);   // before the terrain knows biomes
  _b.reef = reef; _b.bigreef = 0; _b.open = Math.max(0, 1 - reef - rock * 0.5); _b.deep = 0; _b.cave = rock * 0.3; _b.wreck = 0; _b.vent = 0; _b.magma = 0; _b.trench = 0;
  return _b;
}
/** How well a seabed spot suits the species: seals and sea lions like rock and reef shallows (but anywhere will do), the walrus wants soft, flat seabed. 0 = unsuitable. */
function suitability(f, sp, x, z) {
  const b = biomeOf(f, x, z);
  if (b.vent > 0.2 || b.magma > 0.2 || b.trench > 0.2) return 0;
  const rock = f.rockAt(x, z);
  if (sp.id === 'walrus') {
    const sx = (f.heightAt(x + 5, z) - f.heightAt(x - 5, z)) / 10, sz = (f.heightAt(x, z + 5) - f.heightAt(x, z - 5)) / 10;
    if (Math.hypot(sx, sz) > 0.22) return 0;
    return clamp(1 - rock * 1.2 - (b.reef || 0) * 0.6 - (b.bigreef || 0) * 0.6, 0, 1);
  }
  return 0.45 + 0.55 * Math.max(rock, (b.reef || 0) * 0.8, b.bigreef || 0, (b.cave || 0) * 0.5);
}
/** A place for a new party 85-140 m from the sub (never in plain sight), seabed depth inside the species' window. */
function findSpot(f, sub, sp, minD = 85, maxD = 140) {
  const head = Math.atan2(sub.fwd.x, sub.fwd.z); let best = null;
  for (let i = 0; i < 10; i++) {
    const a = head + R(-2.4, 2.4), d = R(minD, maxD), x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, g = f.heightAt(x, z);
    if (-g < sp.sMin || -g > sp.sMax) continue;
    const s = suitability(f, sp, x, z) * R(0.75, 1);
    if (s > 0.2 && (!best || s > best.s)) best = { x, z, g, s };
  }
  return best;
}

// ───────────────────────────── one animal ─────────────────────────────
let SID = 0;
export class Member {
  constructor(scene, sp, geo) {
    this.sp = sp; this.mat = pinnipedMaterial(sp);
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.rotation.order = 'YXZ'; scene.add(this.mesh);
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.v = 0; this.fs = 0; this.len = 1; this.active = false;
    this.trick = null; this.off = [0, 0, 0]; this.phi = 0; this.air = 60; this.breath = 0; this.dR = 0; this.tT = 5; this.buzz = 0; this.bz = 10;
    this.sid = SID++ % 4; this.fc = 0; this.cF = { ok: false, f: 0, x: 0, z: 0, v: 0, yaw: 0, pit: 0, m: 0 }; this.cG = { ok: false, f: 0, x: 0, z: 0, v: 0 };   // cached seabed probes (see due())
  }
  place() { this.mesh.position.copy(this.pos); this.mesh.rotation.set(-this.pitch, this.yaw, this.roll); }
  activate() { this.active = true; this.mesh.visible = true; this.cF.ok = this.cG.ok = false; this.place(); }
  deactivate() { this.active = false; this.mesh.visible = false; this.trick = null; this.fs = 0; const u = this.mat.userData.u; u.uBend.value.set(0, 0); u.uFl.value = 0; }
  /** smoothed fear of the sub (0..1): rises fast, fades slowly */
  scare(sub, dt, sens) {
    const f = alarm(sub, this.pos.x, this.pos.y, this.pos.z, sens);
    this.fs += (f - this.fs) * (1 - Math.exp(-dt * (f > this.fs ? 3 : 0.4)));
  }
  distTo(sub) { return Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z); }
  /**
   * Is the cached probe `c` (value c.v at c.x, c.z) out of date? Probes are refreshed every few frames (faster movers more often; members are staggered by sid),
   * and at once after the travel that could eat the animal's clearance above the cached value (see clipTravel), so nothing clips the seabed.
   */
  due(c) {
    if (!c.ok || this.fc >= c.f) return true;
    const dx = this.pos.x - c.x, dz = this.pos.z - c.z, mv = dx * dx + dz * dz;
    return mv > clipTravel(this.pos.y - c.v);
  }
  period() { return this.v > 3 ? 3 : this.v > 1.2 ? 4 : 6; }
  /** seabed height under the animal (cached, see due()) */
  groundY(f) {
    const c = this.cG;
    if (this.due(c)) { c.f = this.fc + this.period() + (c.ok ? 0 : this.sid); c.ok = true; c.x = this.pos.x; c.z = this.pos.z; c.v = f.heightAt(c.x, c.z); }
    return c.v;
  }
  /** lowest centre height at which no underside probe point is below the seabed (+ margin), for the current pose (cached, see due(); also refreshed when the pose turns by more than 0.15 rad) */
  floorY(f, margin) {
    const c = this.cF;
    if (this.due(c) || c.m !== margin || Math.abs(this.yaw - c.yaw) > 0.15 || Math.abs(this.pitch - c.pit) > 0.15) {
      const L = this.len, cp = Math.cos(this.pitch), sp_ = Math.sin(this.pitch), ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
      let need = -1e9;
      for (const [z, y, mg] of this.sp.probes) {
        const h = (z * cp - y * sp_) * L, v = (z * sp_ + y * cp) * L, g = f.heightAt(this.pos.x + ax * h, this.pos.z + az * h) + (mg ?? margin);
        if (g - v > need) need = g - v;
      }
      const ah = 0.5 * L * cp + 3, g2 = f.heightAt(this.pos.x + ax * ah, this.pos.z + az * ah) + margin + 0.25 - 0.5 * L * sp_;   // a few metres ahead: rising ground lifts the body early
      c.f = this.fc + this.period() + (c.ok ? 0 : this.sid); c.ok = true; c.x = this.pos.x; c.z = this.pos.z; c.v = g2 > need ? g2 : need; c.yaw = this.yaw; c.pit = this.pitch; c.m = margin;
    }
    return c.v;
  }
  /**
   * One step of swimming. w = { yaw, speed, y | pitch, turn?, agile?, pitchMax?, pk?, pRate?, ease? }: head for `yaw` at `speed`, rise / sink to `y` (or hold an explicit `pitch`);
   * `ease` additionally drags the centre height toward `y` (for animals that hover). A running trick (loop / corkscrew) overrides heading, pitch or roll.
   */
  drive(dt, f, w) {
    this.fc++;
    const sp = this.sp, L = this.len, u = this.mat.userData.u, tr = this.trick, pitch0 = this.pitch, loop = tr && tr.kind === 'loop', roll = tr && tr.kind === 'roll';
    const wantV = tr ? tr.v : w.speed, dv = wantV - this.v;
    this.v += clamp(dv, -sp.dec * dt, sp.acc * dt);
    if (!loop) {
      this.yawRate += (clamp(angDiff(this.yaw, w.yaw), -1, 1) * (w.turn ?? sp.turn) - this.yawRate) * (1 - Math.exp(-dt * (w.agile ?? 1.6)));
      this.yaw += this.yawRate * dt;
    } else this.yawRate *= Math.exp(-dt * 3);
    if (loop) { tr.t += dt; this.pitch = tr.p0 + TAU * Math.min(1, tr.t / tr.T); if (tr.t >= tr.T) { this.pitch = tr.p0; this.trick = null; } }
    else {
      const pm = w.pitchMax ?? 0.6, wp = w.pitch !== undefined ? w.pitch : clamp((w.y - this.pos.y) * (w.pk ?? 0.3) / Math.max(0.7, this.v), -pm, pm);
      this.pitch += (wp - this.pitch) * (1 - Math.exp(-dt * (w.pRate ?? 1.8)));
    }
    if (roll) { tr.t += dt; this.roll = TAU * tr.turns * Math.min(1, tr.t / tr.T); if (tr.t >= tr.T) { this.roll = 0; this.trick = null; } }
    else this.roll += (-this.yawRate * sp.bank - this.roll) * (1 - Math.exp(-dt * 2));
    const cp = Math.cos(this.pitch), sp_ = Math.sin(this.pitch), ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
    this.pos.x += ax * cp * this.v * dt; this.pos.z += az * cp * this.v * dt; this.pos.y += sp_ * this.v * dt;
    if (roll) {   // a corkscrew travels along a helix around its line of flight
      const om = TAU * tr.turns / tr.T * 0.75 * dt, ph = this.roll;
      this.pos.x += Math.cos(this.yaw) * -Math.sin(ph) * om; this.pos.z += -Math.sin(this.yaw) * -Math.sin(ph) * om; this.pos.y += Math.cos(ph) * om;
    }
    if (w.ease) this.pos.y += (w.y - this.pos.y) * Math.min(1, dt * w.ease);
    if (!loop) {
      const need = this.floorY(f, sp.clear), d = need - this.pos.y;
      if (d > 0) this.pos.y += d > 0.5 ? d : d * Math.min(1, dt * 8);
      const top = -((w.ceil ?? sp.ceil) + 0.12 * L); if (this.pos.y > top) this.pos.y = top;   // w.ceil: a different surface margin for this step (breathing)
    }
    // body curve and beat
    const bd = sp.bend, bu = u.uBend.value, sw = Math.max(1.2, this.v) * 2, e = 1 - Math.exp(-dt * 1.3);
    bu.x += (clamp(-this.yawRate * L / sw * bd.k, -bd.cap[0], bd.cap[0]) - bu.x) * e;
    bu.y += (clamp(-((this.pitch - pitch0) / Math.max(dt, 1e-3)) * L / sw * bd.k, -bd.cap[1], bd.cap[1]) - bu.y) * e;
    const vn = clamp(this.v / sp.cruise[1], 0, 1.6);
    u.uAmp.value = sp.mat.amp * (0.3 + 0.7 * vn); u.uFreq.value = sp.f0 + this.v * sp.f1;
    u.uFl.value = sp.fl * (w.fl ?? (0.25 + 0.75 * Math.min(1, this.v / 2.5))) * (tr ? 1.25 : 1);
    this.place();
  }
  /** sphere-chain collision with the sub (see Animal.hit in groups/pelagic.js) */
  hit(pos, vel, radius) {
    if (!this.active) return 0;
    const L = this.len, cp = Math.cos(this.pitch), fx = Math.sin(this.yaw) * cp, fy = Math.sin(this.pitch), fz = Math.cos(this.yaw) * cp;
    if (Math.abs(pos.x - this.pos.x) > L || Math.abs(pos.z - this.pos.z) > L || Math.abs(pos.y - this.pos.y) > L) return 0;
    let best = 0;
    for (const [z, r0] of this.sp.chain) {
      const r = r0 * L + radius, sx = this.pos.x + fx * z * L, sy = this.pos.y + fy * z * L, sz = this.pos.z + fz * z * L;
      const ox = pos.x - sx, oy = pos.y - sy, oz = pos.z - sz, d2 = ox * ox + oy * oy + oz * oz;
      if (d2 >= r * r) continue;
      const d = Math.sqrt(d2) || 1e-4, nx = ox / d, ny = oy / d, nz = oz / d;
      pos.x = sx + nx * r; pos.y = sy + ny * r; pos.z = sz + nz * r;
      const vn = (vel.x - fx * this.v) * nx + (vel.y - fy * this.v) * ny + (vel.z - fz * this.v) * nz;
      if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; best = Math.max(best, -vn); }
    }
    return best;
  }
}

// ───────────────────────────── parties ─────────────────────────────
class Party {
  constructor(group, sp, scene, geo) {
    this.group = group; this.sp = sp; this.id = sp.id;
    this.members = Array.from({ length: sp.party[1] }, () => new Member(scene, sp, geo));
    this.n = 0; this.active = false; this.timer = R(sp.first[0], sp.first[1]); this.state = 'cruise'; this.t = 0; this.st = 0; this.cool = 0;
  }
  get live() { return this.members.slice(0, this.n); }
  pickN() { return 1; }
  /** place a new party at `spot` ({ x, z, g }), looking roughly towards the sub */
  spawn(spot, sub, ctx, forceN) {
    const sp = this.sp, f = ctx.field, n = forceN ?? this.pickN(); this.n = n;
    this.state = 'cruise'; this.t = R(0, 50); this.st = 0; this.cool = R(0, 12); this.wp = null; this.wpT = 0; this.safe = { x: spot.x, z: spot.z };
    this.cr = R(sp.cruise[0], sp.cruise[1]); this.alt = R(1.5, 7); this.dir = Math.random() < 0.5 ? 1 : -1; this.R0 = R(4.5, 7.5);
    const yaw = Math.atan2(sub.pos.x - spot.x, sub.pos.z - spot.z) + R(-1.2, 1.2);
    this.members.forEach((m, i) => {
      if (i >= n) { if (m.active) m.deactivate(); return; }
      m.len = R(sp.len[0], sp.len[1]); m.mesh.scale.setScalar(m.len);
      const a = R(0, TAU), d = i ? R(2, 4) + i : 0, x = spot.x + Math.sin(a) * d, z = spot.z + Math.cos(a) * d, g = f.heightAt(x, z);
      m.pos.set(x, clamp(g + R(2, 6), -sp.max + 2, -(sp.ceil + 0.12 * m.len + 1)), z);
      m.yaw = yaw + R(-0.25, 0.25); m.pitch = 0; m.roll = 0; m.yawRate = 0; m.v = this.cr * 0.8; m.fs = 0; m.trick = null; m.phi = R(0, TAU);
      m.off = [(i % 2 ? 1 : -1) * (1.8 + i * 0.9) * (m.len / 1.8), -(1.5 + i * 1.3) * (m.len / 1.8), R(-0.7, 0.7)];
      m.air = R(20, 110); m.breath = 0; m.dR = 0; m.tT = R(3, 10); m.buzz = 0; m.bz = R(6, 14);
      const g0 = GAIN[sp.id]; m.mat.color.setRGB(g0 * R(0.92, 1.08), g0 * R(0.92, 1.05), g0 * R(0.9, 1.05));
      m.mat.userData.u.uBend.value.set(0, 0);
      this.place(m, i, f, sub);
      m.activate();
    });
    this.active = true;
  }
  place() {}
  despawn() { this.active = false; for (const m of this.members) if (m.active) m.deactivate(); this.timer = R(this.sp.next[0], this.sp.next[1]); }
  sights(emit) { for (const m of this.live) if (m.active) emit(this.sp, 'big', m.len * 1.12, m.pos.x, m.pos.y, m.pos.z, { maxDist: 180, minFrac: 0.012 }); }
  threat(push, r) { for (const m of this.live) if (m.active) push({ x: m.pos.x, y: m.pos.y, z: m.pos.z, r }); }
  collide(pos, vel, r) { let best = 0; for (const m of this.live) best = Math.max(best, m.hit(pos, vel, r)); return best; }
  /** bearing away from the sub */
  away(m, sub) { return Math.atan2(m.pos.x - sub.pos.x, m.pos.z - sub.pos.z); }
  /** a waypoint 25-60 m from the leader on seabed inside the species' depth window; falls back to the last safe place */
  pickWp(f, lead) {
    const sp = this.sp;
    for (let k = 0; k < 9; k++) {
      const a = k < 6 ? lead.yaw + R(-1.7, 1.7) : R(0, TAU), d = R(25, 60), x = lead.pos.x + Math.sin(a) * d, z = lead.pos.z + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (depth >= sp.sMin && depth <= sp.sMax + 8) { this.wp = { x, z }; this.wpT = R(25, 60); return; }
    }
    this.wp = this.safe || { x: lead.pos.x - Math.sin(lead.yaw) * 30, z: lead.pos.z - Math.cos(lead.yaw) * 30 }; this.wpT = 25;
  }
}

/** Harbour seals and sea lions: wander, follow the leader, come to a calm sub and circle it, leave again. Sea lions add loops, corkscrews and close passes. */
class SwimParty extends Party {
  constructor(group, sp, scene, geo) { super(group, sp, scene, geo); this.play = sp.id === 'sealion'; this.curious = this.play ? 0.95 : 0.75; this.isCurious = true; }
  pickN() { if (this.play) return 2 + Math.floor(R(0, 5)); const r = Math.random(); return r < 0.45 ? 1 : r < 0.8 ? 2 : 3; }
  spawn(spot, sub, ctx, forceN) { super.spawn(spot, sub, ctx, forceN); this.isCurious = Math.random() < this.curious; this.dir = Math.random() < 0.5 ? 1 : -1; this.R0 = this.play ? R(6, 10) : R(4.5, 7.5); }
  place(m, i, f) { if (i === 0) { m.pos.y = clamp(f.heightAt(m.pos.x, m.pos.z) + this.alt, -this.sp.max + 2, -(this.sp.ceil + 0.12 * m.len + 1)); } }
  startOrbit() { this.state = 'orbit'; this.st = this.play ? R(40, 80) : R(24, 42); this.R0 = this.play ? R(6, 10) : R(4.5, 7.5); this.dir = Math.random() < 0.5 ? 1 : -1; }
  startLeave() { this.state = 'leave'; this.st = R(14, 26); this.leaveJit = R(-0.5, 0.5); }
  startFlee() { this.state = 'flee'; this.st = R(4, 7); this.cool = R(60, 140); for (const m of this.live) m.trick = null; }
  update(dt, sub, ctx) {
    const sp = this.sp, f = ctx.field, live = this.live, lead = live[0];
    this.t += dt; this.st -= dt; this.cool -= dt; this.wpT -= dt;
    let fear = 0; for (const m of live) { m.scare(sub, dt, sp.shy); fear = Math.max(fear, m.fs); }
    const ds = lead.distTo(sub), calm = sub.speed < (this.play ? 4.5 : 3.2), flee = this.play ? (this.state === 'orbit' ? 0.75 : 0.5) : (this.state === 'orbit' ? 0.4 : 0.28);
    if (this.state !== 'flee' && fear > flee) this.startFlee();
    else if (this.state === 'cruise' && this.isCurious && this.cool <= 0 && ds < 110 && calm && fear < 0.12) this.startOrbit();
    else if (this.state === 'orbit' && (this.st <= 0 || (!calm && fear > 0.25))) this.startLeave();
    else if (this.state === 'leave' && this.st <= 0) { this.state = 'cruise'; this.cool = R(80, 170); this.wp = null; }
    else if (this.state === 'flee' && this.st <= 0) { this.state = 'cruise'; this.wp = null; }
    if (Math.floor(this.t) !== Math.floor(this.t - dt) && -f.heightAt(lead.pos.x, lead.pos.z) >= sp.sMin && -f.heightAt(lead.pos.x, lead.pos.z) <= sp.sMax) this.safe = { x: lead.pos.x, z: lead.pos.z };
    // the leader comes up for air from time to time
    lead.air -= dt; if (lead.breath > 0) lead.breath -= dt; else if (lead.air <= 0) { lead.breath = R(8, 13); lead.air = R(this.play ? 40 : 50, this.play ? 90 : 120); }
    live.forEach((m, i) => {
      const w = this.want(m, i, lead, sub, f, dt);
      if (this.play) this.tricks(m, i, dt, f);
      m.drive(dt, f, w);
    });
    if (ds > 195) this.despawn();
  }
  /** the heading / speed / height this animal wants right now */
  want(m, i, lead, sub, f, dt) {
    const sp = this.sp, st = this.state, t = this.t, top = -(sp.ceil + 0.12 * m.len + 1), g = m.groundY(f), w = {};
    if (st === 'flee') {
      w.yaw = this.away(m, sub) + 0.4 * Math.sin(m.phi + t * 0.7); w.speed = sp.burst * clamp(this.st / 2.5, 0.4, 1); w.turn = sp.turn * 2; w.agile = 3;
      w.y = Math.max(g + 2.2, Math.min(m.pos.y, top)); return w;
    }
    if (st === 'orbit') {
      const dx = m.pos.x - sub.pos.x, dz = m.pos.z - sub.pos.z, d = Math.hypot(dx, dz) || 1, th = Math.atan2(dx, dz);
      m.bz -= dt; if (this.play && m.buzz <= 0 && m.bz <= 0) { m.buzz = R(3.2, 4.6); m.bz = R(11, 24); }
      m.buzz -= dt; const Ri = this.R0 + i * 1.2;
      m.dR += ((m.buzz > 0 ? -(Ri - 4.2) : 0) - m.dR) * (1 - Math.exp(-dt * 1.2));
      const Rt = Ri + m.dR, a = th + this.dir * clamp(0.55 + (d - Rt) * 0.006, 0.4, 1.1);
      w.yaw = Math.atan2(sub.pos.x + Math.sin(a) * Rt - m.pos.x, sub.pos.z + Math.cos(a) * Rt - m.pos.z);
      const orb = this.play ? 3.4 : 1.5; w.speed = orb + clamp((d - Rt) * 0.12, -0.4, this.play ? 3 : 1.6) + (m.buzz > 0 ? 1.4 : 0);
      w.y = clamp(sub.pos.y + (this.play ? 1.6 : 0.5) * Math.sin(t * 0.35 + m.phi + i), -sp.max + 2, top); w.turn = sp.turn * 1.3;
      return w;
    }
    // cruise / leave: the leader goes, the others follow in loose formation
    const air = lead.breath > 4;
    if (st === 'leave') {   // everybody turns away from the sub on its own bearing (the leader may be on the far side of it)
      w.yaw = this.away(m, sub) + this.leaveJit + 0.12 * i; w.speed = sp.cruise[1] * 1.15; w.y = clamp(Math.max(g + this.alt, m.pos.y - 1), -sp.max + 2, top); return w;
    }
    if (m === lead) {
      if (!this.wp || this.wpT <= 0 || Math.hypot(this.wp.x - m.pos.x, this.wp.z - m.pos.z) < 5) this.pickWp(f, m);
      w.yaw = Math.atan2(this.wp.x - m.pos.x, this.wp.z - m.pos.z) + 0.18 * Math.sin(t * 0.31 + m.phi); w.speed = this.cr;
      w.y = air ? -(sp.ceil + 0.12 * m.len + 0.2) : clamp(g + this.alt + 1.5 * Math.sin(t * 0.07), -sp.max + 2, top);
      if (this.play && !air) w.y = clamp(g + this.alt + 2 + 2.2 * Math.sin(t * 0.21), -sp.max + 2, top);
      return w;
    }
    const cy = Math.cos(lead.yaw), sy = Math.sin(lead.yaw), tx = lead.pos.x + cy * m.off[0] + sy * m.off[1], tz = lead.pos.z - sy * m.off[0] + cy * m.off[1], d = Math.hypot(tx - m.pos.x, tz - m.pos.z);
    w.yaw = d > 2.5 ? Math.atan2(tx - m.pos.x, tz - m.pos.z) : lead.yaw; w.speed = clamp(lead.v + (d - 1.2) * 0.5, 0.3, sp.burst * 0.7);
    w.y = clamp(lead.pos.y + m.off[2], -sp.max + 2, top);
    return w;
  }
  /** sea lion play: loops (full circle in the vertical plane) and corkscrews, near the sub in the circling phase, rarely while cruising */
  tricks(m, i, dt, f) {
    m.tT -= dt;
    if (m.trick || m.tT > 0 || this.state === 'flee') return;
    const orbit = this.state === 'orbit';
    if (!orbit && Math.random() > 0.25) { m.tT = R(15, 40); return; }
    const sp = this.sp, v = clamp(m.v, 3.0, 4.6), g = f.heightAt(m.pos.x, m.pos.z), Rl = 2.2;
    const room = m.pos.y + 2 * Rl + 1.2 < -(sp.ceil + 1) && m.pos.y - g > 2.5;   // space above for a loop and below for the swoop out of it
    if (room && Math.random() < 0.5) m.trick = { kind: 'loop', t: 0, T: TAU * Rl / v, v, p0: m.pitch };
    else m.trick = { kind: 'roll', t: 0, T: R(1.8, 2.8), v: Math.max(m.v, 2.8), turns: Math.random() < 0.4 ? 1 : 2 };
    m.tT = orbit ? R(4, 9) : R(20, 50);
  }
}

/** Walrus: roots head down along the soft seabed, shuffles to new patches, glances at a quiet sub, bolts from a fast one. */
class WalrusParty extends Party {
  pickN() { return Math.random() < 0.65 ? 1 : 2; }
  spawn(spot, sub, ctx, forceN) {
    super.spawn(spot, sub, ctx, forceN);
    this.state = 'root'; this.st = R(20, 50); this.centre = { x: spot.x, z: spot.z }; this.look = R(8, 30);
    this.live.forEach((m, i) => { m.pitch = -0.3; m.v = 0.3; m.off = [R(-5, 5), R(-5, 5), 0]; m.pos.y = ctx.field.heightAt(m.pos.x, m.pos.z) + 2; });
  }
  place(m, i, f) { m.pos.y = f.heightAt(m.pos.x, m.pos.z) + 2; }
  /** a new feeding ground 18-40 m from the leader: soft, flat seabed inside the depth window */
  pickCentre(f, lead, sub) {
    const sp = this.sp;
    for (let k = 0; k < 10; k++) {
      const a = k < 6 ? lead.yaw + R(-1.5, 1.5) : R(0, TAU), d = R(18, 40), x = lead.pos.x + Math.sin(a) * d, z = lead.pos.z + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (depth >= sp.sMin && depth <= sp.sMax && suitability(f, sp, x, z) > 0.2) { this.centre = { x, z }; return true; }
    }
    return false;
  }
  update(dt, sub, ctx) {
    const sp = this.sp, f = ctx.field, live = this.live, lead = live[0];
    this.t += dt; this.st -= dt; this.look -= dt;
    let fear = 0; for (const m of live) { m.scare(sub, dt, sp.shy); fear = Math.max(fear, m.fs); }
    const ds = lead.distTo(sub);
    if (this.state !== 'flee' && fear > 0.3) {
      this.state = 'flee'; this.st = R(6, 9); this.fleeYaw = this.away(lead, sub);
      for (const m of live) m.trick = null;
    } else if (this.state === 'flee' && this.st <= 0) {
      if (this.pickCentre(f, lead, sub)) { this.state = 'travel'; this.st = 70; } else { this.state = 'root'; this.st = R(20, 40); this.centre = { x: lead.pos.x, z: lead.pos.z }; }
    } else if ((this.state === 'root' || this.state === 'rest') && this.look <= 0 && ds < 30 && ds > 5 && fear < 0.12) { this.state = 'look'; this.st = R(5, 9); this.look = R(40, 90); }
    else if (this.state === 'look' && (this.st <= 0 || fear > 0.2)) { this.state = 'root'; this.st = R(15, 40); }
    else if (this.state === 'root' && this.st <= 0) {
      if (Math.random() < 0.4) { this.state = 'rest'; this.st = R(6, 12); }
      else if (this.pickCentre(f, lead, sub)) { this.state = 'travel'; this.st = 70; } else this.st = R(15, 30);
    } else if (this.state === 'rest' && this.st <= 0) { this.state = 'root'; this.st = R(20, 50); }
    else if (this.state === 'travel') {
      const dc = Math.hypot(this.centre.x - lead.pos.x, this.centre.z - lead.pos.z);
      if (dc < 5 || this.st <= 0) { this.state = 'root'; this.st = R(25, 60); }
    }
    live.forEach((m, i) => m.drive(dt, f, this.want(m, i, lead, sub, f)));
    if (ds > 195) this.despawn();
  }
  want(m, i, lead, sub, f) {
    const sp = this.sp, t = this.t, st = this.state, ph = m.phi, floor = m.floorY(f, sp.clear), w = {};
    const cx = this.centre.x + m.off[0], cz = this.centre.z + m.off[1], dc = Math.hypot(cx - m.pos.x, cz - m.pos.z), toC = Math.atan2(cx - m.pos.x, cz - m.pos.z);
    if (st === 'flee') {
      w.yaw = this.fleeYaw + 0.25 * Math.sin(ph + t * 0.5); w.speed = sp.burst * clamp(this.st / 3, 0.35, 1); w.turn = sp.turn * 2; w.agile = 3; w.pitch = 0.05; w.y = floor + 1.8; w.ease = 1.5; w.fl = 1.3;
      return w;
    }
    if (st === 'travel') {
      w.yaw = toC + 0.12 * Math.sin(t * 0.3 + ph); w.speed = Math.min(sp.cruise[1] * 1.15, 0.4 + dc * 0.1); w.pitch = clamp((floor + 1.5 - m.pos.y) * 0.4, -0.25, 0.25); w.y = floor + 1.5; w.ease = 1.2; w.fl = 0.8;
      return w;
    }
    if (st === 'look') {
      const bearing = Math.atan2(sub.pos.x - m.pos.x, sub.pos.z - m.pos.z);
      w.yaw = bearing; w.speed = 0; w.turn = 0.4; w.pitch = clamp((sub.pos.y - m.pos.y) * 0.05, -0.15, 0.25) - 0.05; w.y = floor + 0.9; w.ease = 0.8; w.fl = 0.25;
      return w;
    }
    if (st === 'rest') { w.yaw = m.yaw + 0.1 * Math.sin(t * 0.2 + ph); w.speed = 0; w.pitch = -0.12; w.y = floor + 0.7; w.ease = 0.8; w.fl = 0.2; return w; }
    // root: head down, nose to the mud, sweeping slowly from side to side; now and then the head comes up to chew
    const chew = smooth(0.55, 0.9, Math.sin(t * 0.21 + ph * 2.3));
    w.yaw = dc > 6 ? toC : m.yaw + 0.5 * Math.sin(t * 0.37 + ph) + 0.15 * Math.sin(t * 0.91 + ph * 3);
    w.speed = (0.16 + 0.12 * Math.sin(t * 0.5 + ph)) * (1 - 0.8 * chew) + (dc > 6 ? 0.3 : 0); w.turn = 0.4; w.agile = 1.0;
    w.pitch = -0.5 + 0.38 * chew; w.pRate = 1.1; w.y = floor + 0.08; w.ease = 2.2; w.fl = 0.18;
    return w;
  }
}

// ───────────────────────────── the group ─────────────────────────────
const CLASSES = { seal: SwimParty, sealion: SwimParty, walrus: WalrusParty };

class PinnipedGroup {
  constructor() { this.id = 'pinnipeds'; this.parties = []; this.fauna = null; this.field = null; }
  init(game) {
    this.fauna = game.fauna; this.field = game.field; this.game = game;
    for (const sp of PINNIPEDS) this.parties.push(new CLASSES[sp.id](this, sp, game.scene, GEOS[sp.id]()));
    game.fauna.addGroup(this);
  }
  /** spawn-rate multiplier: time of day and species weight */
  rate(p, ctx) { return (p.sp.act[ctx.phase] ?? 1) * (p.sp.weight / 2); }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1);
    for (const p of this.parties) {
      if (p.active) { p.update(dt, sub, ctx); continue; }
      p.timer -= dt * this.rate(p, ctx);
      if (p.timer > 0) continue;
      const spot = findSpot(ctx.field, sub, p.sp);
      if (spot) p.spawn(spot, sub, ctx); else p.timer = R(3, 9);
    }
  }
  threats(push) { for (const p of this.parties) if (p.active) p.threat(push, p.id === 'sealion' ? 8 : p.id === 'seal' ? 6 : 3); }
  collide(pos, vel, radius) { let best = 0; for (const p of this.parties) if (p.active) best = Math.max(best, p.collide(pos, vel, radius)); return best; }
  sightings(emit) { for (const p of this.parties) if (p.active) p.sights(emit); }
  hideAll() { for (const p of this.parties) if (p.active) p.despawn(); }
  /** Test / debug helper: put a party of species `id` (n animals) `dist` metres from the sub, `yawOff` radians off its heading, on seabed inside the species' depth window. Returns the party. */
  spawnNear(id, dist = 24, n, yawOff = 0, sub = this.game.sub) {
    const p = this.parties.find((q) => q.id === id), f = this.field; if (p.active) p.despawn();
    const head = Math.atan2(sub.fwd.x, sub.fwd.z), ctx = { field: f, phase: 'day', profile: 'lemon' };
    for (let k = 0; k < 40; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, g = f.heightAt(x, z);
      if (-g >= p.sp.sMin && -g <= p.sp.sMax) { p.spawn({ x, z, g }, sub, ctx, n); return p; }
    }
    return null;
  }
}

// Encyclopedia 3D view: the same models, tinted with the in-sea brightness gain
for (const sp of PINNIPEDS) registerModel(sp.id, { geometry: GEOS[sp.id], tint: new THREE.Color().setScalar(GAIN[sp.id]), kind: 'single' });

export const pinnipeds = new PinnipedGroup();
export default { name: 'pinnipeds', init(game) { pinnipeds.init(game); game.pinnipeds = pinnipeds; } };
