import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm } from '../fauna.js';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { PINNIPED_SHEETS } from '../data/pinniped-sheets.js';
import * as M from '../models/pinnipeds.js';
import { registerModel } from '../models/registry.js';
import { arcBend } from '../bend.js';
import { registerSetting } from '../settings.js';
import { hash2 } from '../noise.js';
import { rngFor } from '../rng.js';
import { FAST } from '../spawnplan.js';
import { climateMul } from '../climate.js';
import { sea } from '../sea.js';
import { bus } from '../bus.js';
import { meshHeight, islandsNear, loaded, blockedAt, shoreSpots } from '../shore.js';
import { drift } from '../drift.js';
import { BergFrame } from '../ice-frame.js';
const DRIFT = 0.25;   // share of the local water flow (drift.js) that carries a swimming seal / sea lion / walrus (Member.drift: a dugong sets its own, a haul-out member 0)

/**
 * Marine mammals of the shallows (the "pinniped" fauna group): harbour seal, California sea lion, walrus.
 * One fauna group (fauna.addGroup) that owns one party per species, built from individually animated members (each with its own mesh, material and body bend):
 *   seal      1-3 animals, curious: drift along slowly, now and then swim up for air, and when a calm sub is near they come over, circle it at 4-8 m, then wander off
 *   sealion   2-6 animals, playful and bold: fast agile swimming with flipper strokes, circle the sub at 6-11 m with loops, corkscrews and close passes
 *   walrus    rare, 1-2 animals, shy: root along the soft seabed head down, travel between patches, glance at a quiet sub, bolt from a fast one
 * Haul-outs: the same species also rest on the ledges and beaches of islands (HaulParty below): lying, lifting the head, sliding into the sea when the sub comes fast or close.
 * All meshes are allocated once; a party is recycled when it falls 195 m behind the sub, so memory is bounded.
 */

const SCAN = 0.5;   // seconds between two looks of an empty party at the planned sites around the sub
// planned sites per km2 and 10-minute window at spawn rate 1 (src/spawnplan.js), calibrated by simulation against the timer system this replaced (spawn counts per species, see CONTRIBUTING.md);
// sites on the wrong seabed (depth window, suitability roll) never spawn
const DENS = { seal: 19, sealion: 11.3, walrus: 11.8 };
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
    mat: { amp: 0.09, freq: 4, wave: 3.5, from: 0 }, f0: 2.4, f1: 1.5, fl: 0, fx: 0.2, bend: { cap: [1.0, 1.0] },
    act: { night: 0.5, dawn: 1.2, morning: 1.2, day: 1.1, evening: 1.2 } },
  { id: 'sealion', name: 'California sea lion', cls: 'sealion', min: 0, max: 40, value: 80, weight: 2, len: [1.8, 2.3], party: [2, 6], sMin: 5, sMax: 48,
    cruise: [1.8, 3.0], burst: 6.2, acc: 2.2, dec: 1.4, turn: 1.5, bank: 1.1, shy: 0.35, ceil: 0.9, clear: 0.35,
    probes: [[0.5, -0.01], [0.3, -0.06], [0.1, -0.11], [-0.15, -0.09], [-0.5, -0.02]], chain: [[0.38, 0.05], [0.2, 0.07], [0, 0.09], [-0.22, 0.07], [-0.4, 0.04]],
    mat: { amp: 0.035, freq: 4, wave: 3.5, from: 0 }, f0: 3.2, f1: 1.4, fl: 0.6, fx: 0.092, bend: { cap: [1.1, 1.1] },
    act: { night: 0.4, dawn: 1.1, morning: 1.3, day: 1.2, evening: 1.1 } },
  { id: 'walrus', name: 'Walrus', cls: 'walrus', min: 5, max: 60, value: 260, rare: true, weight: 0.7, len: [2.6, 3.4], party: [1, 2], sMin: 8, sMax: 60,
    cruise: [0.45, 0.85], burst: 2.8, acc: 0.8, dec: 0.6, turn: 0.55, bank: 0.5, shy: 1.1, ceil: 1.5, clear: 0.12,
    probes: [[0.5, -0.27], [0.47, -0.1], [0.2, -0.17], [-0.05, -0.17], [-0.3, -0.12], [-0.5, -0.03]], chain: [[0.4, 0.07], [0.22, 0.15], [0, 0.19], [-0.2, 0.16], [-0.38, 0.07]],
    mat: { amp: 0.03, freq: 3, wave: 2.6, from: 0 }, f0: 1.6, f1: 1.6, fl: 0.35, fx: 0.19, bend: { cap: [0.6, 0.45] },
    act: { night: 0.8, dawn: 1, morning: 1, day: 1, evening: 1 } },
];
// the vertex colours are authored for the model preview; the sea is darker, so each species gets a brightness gain
const GAIN = { seal: 1.45, sealion: 2.0, walrus: 1.15 };
registerSpecies(PINNIPEDS);
const SP_BY_ID = Object.fromEntries(PINNIPEDS.map((s) => [s.id, s]));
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
/**
 * The old ring search (ten random points 85-140 m out, the best suitability wins) as the test of one planned site: seabed depth inside the species' window and `suitability * R(0.75, 1) > 0.2`.
 * The roll comes from the site's own 'sp' stream, so the plan listing (`species`) and the real spawn agree.
 */
function spotOk(seed, f, site, sp) {
  const g = f.heightAt(site.x, site.z);
  if (-g < sp.sMin || -g > sp.sMax) return false;
  return suitability(f, sp, site.x, site.z) * rngFor(seed, site.sid, 'sp').R(0.75, 1) > 0.2;
}

// ───────────────────────────── one animal ─────────────────────────────
let SID = 0;
export class Member {
  constructor(scene, sp, geo) {
    this.sp = sp; this.mat = pinnipedMaterial(sp);
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.rotation.order = 'YXZ'; scene.add(this.mesh);
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.v = 0; this.fs = 0; this.len = 1; this.active = false;
    this.drift = DRIFT;
    this.trick = null; this.off = [0, 0, 0]; this.phi = 0; this.air = 60; this.breath = 0; this.dR = 0; this.tT = 5; this.buzz = 0; this.bz = 10;
    this.stag = SID++ % 4; this.fc = 0; this.cF = { ok: false, f: 0, x: 0, z: 0, v: 0, yaw: 0, pit: 0, m: 0 }; this.cG = { ok: false, f: 0, x: 0, z: 0, v: 0 };   // cached seabed probes (see due())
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
   * Is the cached probe `c` (value c.v at c.x, c.z) out of date? Probes are refreshed every few frames (faster movers more often; members are staggered by stag),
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
    if (this.due(c)) { c.f = this.fc + this.period() + (c.ok ? 0 : this.stag); c.ok = true; c.x = this.pos.x; c.z = this.pos.z; c.v = f.heightAt(c.x, c.z); }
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
      c.f = this.fc + this.period() + (c.ok ? 0 : this.stag); c.ok = true; c.x = this.pos.x; c.z = this.pos.z; c.v = g2 > need ? g2 : need; c.yaw = this.yaw; c.pit = this.pitch; c.m = margin;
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
    if (roll) {   // a corkscrew travels along a tight helix around its line of flight
      const om = TAU * tr.turns / tr.T * 0.07 * L * dt, ph = this.roll;   // the helix radius is a small fraction of the body length (0.07 L): the roll axis runs through the body, not beside it
      this.pos.x += Math.cos(this.yaw) * -Math.sin(ph) * om; this.pos.z += -Math.sin(this.yaw) * -Math.sin(ph) * om; this.pos.y += Math.cos(ph) * om;
    }
    drift.carry(this.pos, this.drift, dt);
    if (w.ease) this.pos.y += (w.y - this.pos.y) * Math.min(1, dt * w.ease);
    if (!loop) {
      const need = this.floorY(f, sp.clear), d = need - this.pos.y;
      if (d > 0) this.pos.y += d > 0.5 ? d : d * Math.min(1, dt * 8);
      const top = -((w.ceil ?? sp.ceil) + 0.12 * L); if (this.pos.y > top) this.pos.y = top;   // w.ceil: a different surface margin for this step (breathing)
    }
    // body curve and beat
    const dp = this.pitch - pitch0; arcBend(u.uBend.value, dt, this.yawRate, (dp - TAU * Math.round(dp / TAU)) / Math.max(dt, 1e-3), this.v, L, sp.bend.cap);   // the body lies on the arc of its path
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
    this.n = 0; this.active = false; this.state = 'cruise'; this.t = 0; this.st = 0; this.cool = 0; this.rng = null; this.sid = ''; this.def = null; this.scan = 0;
  }
  get live() { return this.members.slice(0, this.n); }
  pickN() { return 1; }
  /** place a new party at the planned `site` ({ x, z, sid, rng }; scripted spawns pass a debug site), looking roughly towards the sub */
  spawn(site, sub, ctx, forceN) {
    const sp = this.sp, f = ctx.field, rng = this.rng = site.rng, R = rng.R; this.sid = site.sid;
    const n = forceN ?? this.pickN(); this.n = n;
    this.state = 'cruise'; this.t = R(0, 50); this.st = 0; this.cool = R(0, 12); this.wp = null; this.wpT = 0; this.safe = { x: site.x, z: site.z };
    this.cr = R(sp.cruise[0], sp.cruise[1]); this.alt = R(1.5, 7); this.dir = rng.sign(); this.R0 = R(4.5, 7.5);
    const yaw = Math.atan2(sub.pos.x - site.x, sub.pos.z - site.z) + R(-1.2, 1.2);
    this.members.forEach((m, i) => {
      if (i >= n) { if (m.active) m.deactivate(); return; }
      m.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); m.mesh.scale.setScalar(m.len);
      const a = R(0, TAU), d = i ? R(2, 4) + i : 0, x = site.x + Math.sin(a) * d, z = site.z + Math.cos(a) * d, g = f.heightAt(x, z);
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
  despawn() { this.active = false; for (const m of this.members) if (m.active) m.deactivate(); }
  sights(emit) { for (const m of this.live) if (m.active) emit(this.sp, 'big', m.len * 1.12, m.pos.x, m.pos.y, m.pos.z, { maxDist: 180, minFrac: 0.012 }); }
  threat(push, r) { for (const m of this.live) if (m.active) push({ x: m.pos.x, y: m.pos.y, z: m.pos.z, r }); }
  collide(pos, vel, r) { let best = 0; for (const m of this.live) best = Math.max(best, m.hit(pos, vel, r)); return best; }
  /** bearing away from the sub */
  away(m, sub) { return Math.atan2(m.pos.x - sub.pos.x, m.pos.z - sub.pos.z); }
  /** a waypoint 25-60 m from the leader on seabed inside the species' depth window; falls back to the last safe place */
  pickWp(f, lead) {
    const sp = this.sp, R = this.rng.R;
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
  pickN() { const rng = this.rng; if (this.play) return rng.int(2, 6); const r = rng(); return r < 0.45 ? 1 : r < 0.8 ? 2 : 3; }
  spawn(site, sub, ctx, forceN) { super.spawn(site, sub, ctx, forceN); const rng = this.rng, R = rng.R; this.isCurious = rng.chance(this.curious); this.dir = rng.sign(); this.R0 = this.play ? R(6, 10) : R(4.5, 7.5); }
  place(m, i, f) { if (i === 0) { m.pos.y = clamp(f.heightAt(m.pos.x, m.pos.z) + this.alt, -this.sp.max + 2, -(this.sp.ceil + 0.12 * m.len + 1)); } }
  startOrbit() { const rng = this.rng, R = rng.R; this.state = 'orbit'; this.st = this.play ? R(40, 80) : R(24, 42); this.R0 = this.play ? R(6, 10) : R(4.5, 7.5); this.dir = rng.sign(); }
  startLeave() { const R = this.rng.R; this.state = 'leave'; this.st = R(14, 26); this.leaveJit = R(-0.5, 0.5); }
  startFlee() { const R = this.rng.R; this.state = 'flee'; this.st = R(4, 7); this.cool = R(60, 140); for (const m of this.live) m.trick = null; }
  update(dt, sub, ctx) {
    const sp = this.sp, f = ctx.field, live = this.live, lead = live[0], R = this.rng.R;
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
    const sp = this.sp, st = this.state, t = this.t, top = -(sp.ceil + 0.12 * m.len + 1), g = m.groundY(f), w = {}, R = this.rng.R;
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
    const rng = this.rng, R = rng.R;
    m.tT -= dt;
    if (m.trick || m.tT > 0 || this.state === 'flee') return;
    const orbit = this.state === 'orbit';
    if (!orbit && rng() > 0.25) { m.tT = R(15, 40); return; }
    const sp = this.sp, v = clamp(m.v, 3.0, 4.6), g = f.heightAt(m.pos.x, m.pos.z), Rl = 2.2;
    const room = m.pos.y + 2 * Rl + 1.2 < -(sp.ceil + 1) && m.pos.y - g > 2.5;   // space above for a loop and below for the swoop out of it
    if (room && rng() < 0.5) m.trick = { kind: 'loop', t: 0, T: TAU * Rl / v, v, p0: m.pitch };
    else m.trick = { kind: 'roll', t: 0, T: R(1.8, 2.8), v: Math.max(m.v, 2.8), turns: rng() < 0.4 ? 1 : 2 };
    m.tT = orbit ? R(4, 9) : R(20, 50);
  }
}

/** Walrus: roots head down along the soft seabed, shuffles to new patches, glances at a quiet sub, bolts from a fast one. */
class WalrusParty extends Party {
  pickN() { return this.rng() < 0.65 ? 1 : 2; }
  spawn(site, sub, ctx, forceN) {
    super.spawn(site, sub, ctx, forceN);
    const R = this.rng.R;
    this.state = 'root'; this.st = R(20, 50); this.centre = { x: site.x, z: site.z }; this.look = R(8, 30);
    this.live.forEach((m, i) => { m.pitch = -0.3; m.v = 0.3; m.off = [R(-5, 5), R(-5, 5), 0]; m.pos.y = ctx.field.heightAt(m.pos.x, m.pos.z) + 2; });
  }
  place(m, i, f) { m.pos.y = f.heightAt(m.pos.x, m.pos.z) + 2; }
  /** a new feeding ground 18-40 m from the leader: soft, flat seabed inside the depth window */
  pickCentre(f, lead, sub) {
    const sp = this.sp, R = this.rng.R;
    for (let k = 0; k < 10; k++) {
      const a = k < 6 ? lead.yaw + R(-1.5, 1.5) : R(0, TAU), d = R(18, 40), x = lead.pos.x + Math.sin(a) * d, z = lead.pos.z + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (depth >= sp.sMin && depth <= sp.sMax && suitability(f, sp, x, z) > 0.2) { this.centre = { x, z }; return true; }
    }
    return false;
  }
  update(dt, sub, ctx) {
    const sp = this.sp, f = ctx.field, live = this.live, lead = live[0], R = this.rng.R;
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
      if (this.rng() < 0.4) { this.state = 'rest'; this.st = R(6, 12); }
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

// ───────────────────────────── haul-outs (islands) ─────────────────────────────
/**
 * Colonies resting on islands: a flat spot is a ledge or beach of an island (src/shore.js `shoreSpots`: the wave-cut ledge of an islet, the black sand of a volcanic island, a cay's beach), 0.3-1.8 m over the mean sea level.
 * Which islands host a colony, and of which species, is a seeded roll per (island, 10-minute window) of the spawn plan (src/spawnplan.js `entity`): `haulSpecies` picks the species from a hash of (island seed, window),
 * the site's own roll `u` decides whether the island hosts one at all, and who is out at a given hour follows a fixed roll per island against the species' own `act` table (`haulPresent`: dusk and dawn show the most animals and the night the fewest; the walrus only in the polar seas of the northern hemisphere: `haulSpecies` weighs the three species by their climate affinity at the island). A HaulParty is built when the sub
 * comes within ~150 m of the island and recycled at 260 m. Each animal is a state machine: LIE (flat on the rock, now and then a head lift, a flipper scratch), WATCH (head up, turning toward a sub that comes closer),
 * SLIDE (a fright, or the sub within `close` metres: it follows the spot's path down to the sea, then SWIM away: splash on bus 'splash' as it crosses the waterline), GONE (out of sight for a while) and RETURN
 * (back from the sea, up the path, onto its spot again) once the sub is far and calm. Members lie on a plane fitted to the terrain mesh at their spot (`fitPlane`, `restY`: the underside probes of the species never
 * sink below it), so nothing floats or sinks. The party exposes `leaping = breaching = false` (shared photo flags); sightings carry `info.haul` for the stars.
 * Icebergs (game.ice, `scanBergs`): the same colonies rest on the ledges of the polar north's bergs, in the berg's local frame (src/ice-frame.js).
 * Test helper: __game.pinnipeds.haulNow(id, n, sub, 'island' | 'berg') puts a colony of species `id` on the nearest island or berg (ignores the time of day and the dice).
 */
const LIE = 0, WATCH = 1, SLIDE = 2, SWIM = 3, GONE = 4, RETURN = 5;
// pool: animals per colony; n: colony size; slide: land speed on the way to the sea (m/s); close: distance (m) that always sends an animal into the water; th: fright (0..1) that does; sens: alarm() sensitivity; look: head lift (rad) when it watches
const HAUL = {
  seal: { pool: 6, n: [2, 5], slide: 1.7, close: 5, th: [0.3, 0.55], sens: 0.55, look: [0.3, 0.5] },
  sealion: { pool: 8, n: [3, 7], slide: 3.2, close: 6.5, th: [0.25, 0.5], sens: 0.45, look: [0.35, 0.55] },
  walrus: { pool: 5, n: [2, 4], slide: 1.2, close: 4.5, th: [0.4, 0.65], sens: 0.7, look: [0.25, 0.4] },
};
const HOST = { islet: 0.7, volisland: 0.45, cay: 0.25, berg: 0.5 };   // share of islands (by kind) with a colony; icebergs (a flat ledge, game.ice) rest in the polar north
const HAUL_GAIN = 0.8;   // above the waves the sun is strong: the in-sea brightness gain is toned down
const HAUL_INFO = { haul: true };
let haulK = 1;
registerSetting({ id: 'surface.haulouts', group: 'Surface', label: 'Haul-outs: share of islands with a colony (x, 0 = none)', type: 'number', min: 0, max: 3, step: 0.1, value: 1, toggle: true, apply: (v) => { haulK = v; } });
const h01 = (isl, k) => hash2(isl.seed | 0, k, 0x4a11) / 4294967296;
const splash = (x, y, z, power, dir, vy) => bus.emit('splash', { x, y, z, power, dir, vy });

const HAUL_IDS = ['seal', 'sealion', 'walrus'], HAUL_BASE = { cay: [0.3, 0.7, 0.3], other: [0.55, 0.45, 0.3] }, haulW = [0, 0, 0];
/** the share (0..1) of the island's colony chance the climate leaves: the climate weight of the species that can rest on the island over the weight they had in the old game (set by `haulSpecies`) */
let haulShare = 1;
/** the species that rests on island `isl` in the window of its planned `site`: a stable roll of (island, window) over the species weighed by the island's kind and the climate at the island (harbour seal: temperate and polar seas; sea lion: warm; walrus: polar, northern hemisphere); null when none lives there */
function haulSpecies(isl, site) {
  const u = hash2(isl.seed | 0, site.win, 0x4a12) / 4294967296, b = isl.type === 'cay' ? HAUL_BASE.cay : HAUL_BASE.other;
  let t = 0; for (let i = 0; i < 3; i++) t += haulW[i] = b[i] * climateMul(HAUL_IDS[i], isl.x, isl.z);
  haulShare = Math.min(1, t / (b[0] + b[1]));
  if (!(t > 0)) return null;
  let r = u * t; for (let i = 0; i < 3; i++) { r -= haulW[i]; if (r < 0) return HAUL_IDS[i]; }
  return HAUL_IDS[2];
}
/** is the colony of species `id` on island `isl` out at this time of day? (a fixed roll per island against the species' activity) */
const haulPresent = (isl, id, ctx) => h01(isl, 3) < Math.min(0.96, (SP_BY_ID[id].act[ctx.phase] ?? 1) * 0.8);

const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qc = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _ax = new THREE.Vector3(1, 0, 0), _nv = new THREE.Vector3(), _n3 = [0, 1, 0], _UP3 = [0, 1, 0];
const _mm = new THREE.Matrix4(), _sc = new THREE.Vector3(), _eu = new THREE.Euler(0, 0, 0, 'YXZ'), _wv = new THREE.Vector3();

class HaulMember extends Member {
  constructor(scene, sp, geo) {
    super(scene, sp, geo); this.drift = 0;   // on its rock, and the short swim off from it: not carried
    this.st = LIE; this.tm = 0; this.lift = 0; this.liftT = 0; this.yawT = 0; this.yaw0 = 0; this.spot = null; this.pu = 0; this.sv = 0; this.slideV = 1; this.th = 0.4; this.dl = 1e9; this.scr = 0; this.calm = 0; this.gone = 0;
    this.wet = false; this.land = true; this.rc = 0.1; this.top = -1; this.ey = 0; this.swimYaw = 0; this.nx = 0; this.ny = 1; this.nz = 0; this.wt = 0;
    this.pl = { x0: 0, z0: 0, y0: 0, gx: 0, gz: 0 }; this.pn = [0, 1, 0];
    this.fr = null; this.wp = this.pos; this.wpv = new THREE.Vector3();   // fr: the berg frame while the animal lives in berg-local metres (pos is then local, wp the world point)
  }
  deactivate() { super.deactivate(); this.fr = null; this.wp = this.pos; this.mesh.matrixAutoUpdate = true; }
  /** the pose in the frame of a berg: the local pose composed with the berg's matrix (the berg bobs and sways); the world point goes to wp */
  placeFrame() {
    if (this.land) { _qa.setFromUnitVectors(_up, _nv.set(this.nx, this.ny, this.nz)); _qa.multiply(_qb.setFromAxisAngle(_up, this.yaw)); _qa.multiply(_qc.setFromAxisAngle(_ax, -this.lift)); }
    else _qa.setFromEuler(_eu.set(-this.pitch, this.yaw, this.roll));
    _mm.compose(this.pos, _qa, _sc.setScalar(this.len)).premultiply(this.fr.m); this.mesh.matrixAutoUpdate = false; this.mesh.matrix.copy(_mm); this.mesh.matrixWorldNeedsUpdate = true;
    this.wp = this.wpv; this.fr.world(this.pos.x, this.pos.y, this.pos.z, this.wpv);
  }
  place() {
    if (this.fr) { this.placeFrame(); return; }
    if (!this.land) { super.place(); return; }
    this.mesh.position.copy(this.pos);
    _qa.setFromUnitVectors(_up, _nv.set(this.nx, this.ny, this.nz)); _qa.multiply(_qb.setFromAxisAngle(_up, this.yaw));
    this.mesh.quaternion.copy(_qa.multiply(_qc.setFromAxisAngle(_ax, -this.lift)));
  }
  /** a plane through the terrain mesh under the animal (never above any of 5 samples), and its normal */
  fitPlane(f) {
    const d = Math.max(0.5, 0.45 * this.len), x = this.pos.x, z = this.pos.z, p = this.pl;
    const fr = this.fr, gh = fr ? (px, pz) => fr.top(px, pz, null, this.spot.y) : (px, pz) => meshHeight(f, px, pz);
    const hc = gh(x, z), a = gh(x + d, z), b = gh(x - d, z), c = gh(x, z + d), e = gh(x, z - d);
    p.x0 = x; p.z0 = z; p.gx = (a - b) / (2 * d); p.gz = (c - e) / (2 * d);
    p.y0 = hc + Math.max(0, a - (hc + p.gx * d), b - (hc - p.gx * d), c - (hc + p.gz * d), e - (hc - p.gz * d));
    const l = Math.hypot(p.gx, 1, p.gz); this.pn[0] = -p.gx / l; this.pn[1] = 1 / l; this.pn[2] = -p.gz / l;
    this.nx = this.pn[0]; this.ny = this.pn[1]; this.nz = this.pn[2];
  }
  /** lowest centre height at which no underside probe of the lying body is below the plane (head lift and heading included) */
  restY() {
    const pr = this.sp.probes, L = this.len, cl = Math.cos(this.lift), sl = Math.sin(this.lift), ax = Math.sin(this.yaw), az = Math.cos(this.yaw), p = this.pl; let need = -1e9;
    for (let i = 0; i < pr.length; i++) {
      const s = (pr[i][0] * cl - pr[i][1] * sl) * L, v = (pr[i][1] * cl + pr[i][0] * sl) * L, px = this.pos.x + ax * s, pz = this.pos.z + az * s;
      const g = p.y0 + p.gx * (px - p.x0) + p.gz * (pz - p.z0) - v; if (g > need) need = g;
    }
    return need + 0.02;
  }
}

class HaulParty {
  constructor(group, sp, scene, geo) {
    this.group = group; this.sp = sp; this.id = sp.id; this.H = HAUL[sp.id];
    this.members = Array.from({ length: this.H.pool }, () => new HaulMember(scene, sp, geo));
    this.n = 0; this.active = false; this.isl = null; this.hostId = 0; this.t = 0; this.alarmT = 0; this.chk = 0; this.present = true; this.forced = false; this.leaping = false; this.breaching = false; this.rng = null; this.sid = '';
    this.W = {}; this.fr = null;
  }
  /** a colony of up to n animals on the island's spots, drawing from the stream of the planned `site` (entity site or debug site); false when fewer than one animal found a free spot */
  spawn(game, isl, spots, n, ctx, forced, site) {
    const sp = this.sp, H = this.H, f = game.field, R = (this.rng = site.rng).R; let k = 0; this.sid = site.sid;
    this.isl = isl; this.hostId = isl.id; this.forced = forced; this.present = true; this.chk = 4; this.alarmT = 0; this.t = 0; const fr = this.fr = isl.frame || null;
    for (let i = 0; i < spots.length && k < n; i++) {
      const s = spots[i], m = this.members[k], L = R(sp.len[0], sp.len[1]) * sizeMul(sp);
      if (!fr && (!loaded(game, s.x, s.z, 4) || blockedAt(game, s.x, s.z, L * 0.5))) continue;
      m.fr = fr; if (!fr) m.wp = m.pos; m.spot = s;
      m.len = L; m.mesh.scale.setScalar(L); m.spot = s; m.pos.set(s.x, s.y, s.z); m.yaw = m.yaw0 = m.yawT = s.yaw + R(-1.1, 1.1); m.pitch = 0; m.roll = 0; m.yawRate = 0; m.v = 0; m.sv = 0; m.fs = 0; m.trick = null;
      m.lift = 0; m.liftT = 0; m.land = true; m.st = LIE; m.tm = R(2, 25); m.th = R(H.th[0], H.th[1]); m.dl = 1e9; m.scr = 0; m.calm = 0; m.wet = false; m.phi = R(0, TAU);
      let rc = 0; for (let q = 0; q < sp.probes.length; q++) rc = Math.max(rc, -sp.probes[q][1]);
      m.rc = rc * L; m.top = -(sp.ceil + 0.12 * L);
      const g0 = GAIN[sp.id] * HAUL_GAIN; m.mat.color.setRGB(g0 * R(0.92, 1.08), g0 * R(0.92, 1.05), g0 * R(0.9, 1.05));
      const u = m.mat.userData.u; u.uBend.value.set(0, 0); u.uAmp.value = 0.004; u.uFreq.value = 1.3; u.uFl.value = 0;
      m.fitPlane(f); m.pos.y = m.restY(); m.pitch = 0;
      m.activate(); k++;
    }
    for (let i = k; i < this.members.length; i++) if (this.members[i].active) this.members[i].deactivate();
    if (fr) fr.chk = 0.5;
    this.n = k; this.active = k > 0;
    return this.active;
  }
  despawn() { this.active = false; this.isl = null; this.fr = null; for (const m of this.members) if (m.active) m.deactivate(); this.n = 0; }
  update(dt, sub, ctx) {
    this.t += dt; this.alarmT -= dt; this.chk -= dt;
    if (this.chk <= 0) { this.chk = 4; this.present = this.forced || haulPresent(this.isl, this.id, ctx); }
    const fr = this.fr; let ls = sub;
    if (fr) {   // on a berg: the colony lives in the berg's local frame (the sub is looked at from there)
      if ((fr.chk -= dt) <= 0) { fr.chk = 0.5; if (!fr.refresh()) { this.despawn(); return; } this.isl.x = fr.berg.x; this.isl.z = fr.berg.z; }
      ls = fr.localSub(sub);
    }
    for (let i = 0; i < this.n; i++) {
      const m = this.members[i];
      if (m.st <= WATCH) this.rest(m, dt, ls);
      else if (m.st === SLIDE || m.st === RETURN) this.walk(m, dt, ctx.field);
      else if (m.st === SWIM) this.swim(m, dt, ctx.field);
      else this.away(m, dt, sub);
      if (m.fr && m.active) m.place();   // the berg moved
    }
    if (Math.hypot(this.isl.x - sub.pos.x, this.isl.z - sub.pos.z) > 260) this.despawn();
  }
  /** lying or watching: breathe, peek, scratch; watch a sub that comes near; leave for the sea when frightened (or when the colony's time of day is over) */
  rest(m, dt, sub) {
    const H = this.H, sp = this.sp, u = m.mat.userData.u, rng = this.rng, R = rng.R;
    m.scare(sub, dt, H.sens);
    const dx = sub.pos.x - m.pos.x, dz = sub.pos.z - m.pos.z, d = Math.hypot(dx, dz);
    if ((m.wt -= dt) <= 0) { m.wt = 0.5; if (m.dl > 1e8 && (m.fr ? 0 : sea.waterline(m.pos.x, m.pos.z)) > m.pos.y - 0.4 * m.rc) m.dl = R(0, 1.5); }   // a wave washes over the ledge: into the sea
    if (!this.present && m.dl > 1e8) m.dl = R(1, 25);
    if (m.dl > 1e8 && (m.fs > m.th * (this.alarmT > 0 ? 0.5 : 1) || d < H.close)) { m.dl = R(0, 0.7); this.alarmT = 7; }
    if (m.dl < 1e8 && (m.dl -= dt) <= 0) { this.startSlide(m); return; }
    if (m.fs > 0.03 || d < 28 || this.alarmT > 0) {
      if (m.st !== WATCH) { m.st = WATCH; m.liftT = R(H.look[0], H.look[1]); }
      m.calm = 0; m.yawT = m.yaw0 + clamp(angDiff(m.yaw0, Math.atan2(dx, dz)), -1.1, 1.1);
    } else if (m.st === WATCH) {
      if ((m.calm += dt) > 4) { m.st = LIE; m.liftT = 0; m.yawT = m.yaw0; m.tm = R(8, 30); }
    } else if ((m.tm -= dt) <= 0) {
      if (m.liftT > 0) { m.liftT = 0; m.tm = R(10, 35); }
      else { m.liftT = R(0.22, 0.42); m.tm = R(3, 7); if (rng() < 0.4) m.scr = R(1.5, 3); }
    }
    if (m.scr > 0) { m.scr -= dt; u.uFl.value = 0.5; u.uFreq.value = 3.2; if (m.scr <= 0) { u.uFl.value = 0; u.uFreq.value = 1.3; } }
    const dl = m.liftT - m.lift, dy = angDiff(m.yaw, m.yawT);
    if (Math.abs(dl) > 5e-4 || Math.abs(dy) > 2e-3) {
      m.lift += dl * (1 - Math.exp(-dt * 2.4)); m.yaw += clamp(dy, -0.7 * dt, 0.7 * dt); m.pos.y = m.restY(); m.pitch = m.lift; m.place();
    }
  }
  startSlide(m) {
    const u = m.mat.userData.u;
    m.st = SLIDE; m.pu = 0; m.sv = 0; m.v = 0; m.dl = 1e9; m.liftT = 0; m.scr = 0; m.wet = false; m.slideV = this.H.slide * this.rng.R(0.85, 1.15); u.uFl.value = this.sp.fl > 0 ? 0.9 : 0;
  }
  /** along the spot's path: down to the sea (SLIDE) or up from it (RETURN); the belly follows the terrain mesh, below `top` the animal swims under the surface */
  walk(m, dt, f) {
    const sp = this.sp, u = m.mat.userData.u, path = m.spot.path, last = path.length / 2 - 1, plen = last * 1.4, dir = m.st === SLIDE ? 1 : -1;
    let seg = Math.min(last - 1, Math.max(0, Math.floor(m.pu / 1.4)));
    const hd = Math.atan2(path[seg * 2 + 2] - path[seg * 2], path[seg * 2 + 3] - path[seg * 2 + 1]) + (dir < 0 ? Math.PI : 0), ey = angDiff(m.yaw, hd);
    m.yaw += clamp(ey, -3 * dt, 3 * dt);
    m.sv += (m.slideV * clamp(1 - Math.abs(angDiff(m.yaw, hd)) / 1.2, 0.2, 1) - m.sv) * (1 - Math.exp(-dt * 2.5)); m.v = m.sv;
    m.pu = clamp(m.pu + dir * m.sv * dt, 0, plen);
    seg = Math.min(last - 1, Math.floor(m.pu / 1.4)); const fr = m.pu / 1.4 - seg;
    const x = path[seg * 2] + (path[seg * 2 + 2] - path[seg * 2]) * fr, z = path[seg * 2 + 1] + (path[seg * 2 + 3] - path[seg * 2 + 1]) * fr;
    m.pos.x = x; m.pos.z = z;
    let ground, wl;
    if (m.fr) { ground = m.spot.pathY[seg] + (m.spot.pathY[seg + 1] - m.spot.pathY[seg]) * fr; wl = 0; _n3[0] = 0; _n3[1] = 1; _n3[2] = 0; }   // on a berg: the height along the path (local metres, the water is at 0)
    else { ground = meshHeight(f, x, z, _n3); wl = sea.waterline(x, z); }
    const yOn = ground + m.rc + 0.02;
    m.land = yOn > m.top + 0.04; m.pos.y = Math.max(yOn, m.top);
    const k = 1 - Math.exp(-dt * 6), tn = m.land ? _n3 : _UP3;
    m.nx += (tn[0] - m.nx) * k; m.ny += (tn[1] - m.ny) * k; m.nz += (tn[2] - m.nz) * k; const nl = Math.hypot(m.nx, m.ny, m.nz); m.nx /= nl; m.ny /= nl; m.nz /= nl;
    m.lift += (0 - m.lift) * (1 - Math.exp(-dt * 4)); m.pitch = 0;
    if (dir > 0 && !m.wet && ground < wl - 0.1) { m.wet = true; if (m.fr) { m.fr.world(x, 0, z, _wv); splash(_wv.x, sea.waterline(_wv.x, _wv.z), _wv.z, this.id === 'seal' ? 0.18 : 0.26, 'in', -1.2); } else splash(x, wl, z, this.id === 'seal' ? 0.18 : 0.26, 'in', -1.2); }
    else if (dir < 0 && m.wet && ground > wl + 0.1) { m.wet = false; if (m.fr) { m.fr.world(x, 0, z, _wv); splash(_wv.x, sea.waterline(_wv.x, _wv.z), _wv.z, 0.1, 'out', 1); } else splash(x, wl, z, 0.1, 'out', 1); }
    u.uAmp.value = sp.mat.amp * 1.3; u.uFreq.value = 4 + m.sv * 2;
    m.place();
    if (dir > 0 && m.pu >= plen) {   // in the open water: swim away
      let yawW = 0; if (m.fr) { const b = m.fr; b.world(m.pos.x, m.pos.y, m.pos.z, _wv); m.pos.copy(_wv); yawW = b.yaw; m.yaw += yawW; m.fr = null; m.wp = m.pos; m.mesh.matrixAutoUpdate = true; }   // from the berg's frame into the world
      m.st = SWIM; m.tm = 0; m.land = false; m.pitch = 0; m.roll = 0; m.yawRate = 0; m.ey = m.pos.y; m.swimYaw = Math.atan2(path[last * 2] - path[last * 2 - 2], path[last * 2 + 1] - path[last * 2 - 1]) + yawW;
      m.cF.ok = m.cG.ok = false; u.uFl.value = sp.fl; m.place();
    } else if (dir < 0 && m.pu <= 0) {   // back on the spot
      const R = this.rng.R;
      m.st = LIE; m.land = true; m.yaw0 = m.spot.yaw + R(-1.1, 1.1); m.yawT = m.yaw0; m.lift = 0; m.liftT = 0; m.tm = R(8, 25); m.calm = 0; m.dl = 1e9; m.fs = 0;
      m.nx = m.pn[0]; m.ny = m.pn[1]; m.nz = m.pn[2]; m.pos.y = m.restY(); u.uAmp.value = 0.004; u.uFreq.value = 1.3; u.uFl.value = 0; m.place();
    }
  }
  swim(m, dt, f) {
    const sp = this.sp, w = this.W; m.tm += dt;
    w.yaw = m.swimYaw + 0.25 * Math.sin(m.phi + m.tm * 0.8); w.speed = Math.min(sp.burst * 0.75, sp.cruise[1] * 2.2); w.y = m.top; w.turn = sp.turn * 1.5; w.agile = 2.5; w.fl = 1;
    m.drive(dt, f, w);
    if (m.tm < 1.2) { const q = m.tm / 1.2; m.pos.y = m.ey + (m.pos.y - m.ey) * q * q * (3 - 2 * q); m.place(); }
    if (m.tm > 14) { m.deactivate(); m.st = GONE; m.gone = this.rng.R(70, 150); }
  }
  /** out at sea: when the colony is due again and the sub is far and calm, come back up the beach */
  away(m, dt, sub) {
    if ((m.gone -= dt) > 0 || !this.present) return;
    const p = m.spot.path, last = p.length / 2 - 1, ex = p[last * 2], ez = p[last * 2 + 1];
    const fr = this.fr; let wx = ex, wz = ez; if (fr) { fr.world(ex, 0, ez, _wv); wx = _wv.x; wz = _wv.z; }
    if (sub.speed > 3 || Math.hypot(wx - sub.pos.x, wz - sub.pos.z) < 55 || (!fr && sea.waterline(m.spot.x, m.spot.z) > m.spot.y - 0.3)) { m.gone = 6; return; }   // (not while the waves reach the ledge)
    m.fr = fr; m.st = RETURN; m.pu = last * 1.4; m.sv = 0; m.wet = true; m.land = false; m.pos.set(ex, m.top, ez);
    m.yaw = Math.atan2(p[last * 2 - 2] - ex, p[last * 2 - 1] - ez); m.pitch = 0; m.roll = 0; m.lift = 0; m.slideV = this.H.slide * this.rng.R(0.7, 1.0);
    m.mat.userData.u.uFl.value = this.sp.fl > 0 ? 0.9 : 0; m.activate();
  }
  sights(emit) {
    for (let i = 0; i < this.n; i++) { const m = this.members[i]; if (m.active) emit(this.sp, 'big', m.len * 1.12, m.wp.x, m.wp.y, m.wp.z, { maxDist: 180, minFrac: 0.012, flag: this, info: m.land ? HAUL_INFO : null }); }
  }
  /** a fleeing animal startles the fish around it */
  threat(push, r) { for (let i = 0; i < this.n; i++) { const m = this.members[i]; if (m.active && (m.st === SLIDE || m.st === SWIM || m.st === RETURN)) push({ x: m.wp.x, y: m.wp.y, z: m.wp.z, r }); } }
  collide(pos, vel, r) { let best = 0; for (let i = 0; i < this.n; i++) { const m = this.members[i]; if (!m.fr) best = Math.max(best, m.hit(pos, vel, r)); } return best; }
}

// ───────────────────────────── the group ─────────────────────────────
const CLASSES = { seal: SwimParty, sealion: SwimParty, walrus: WalrusParty };

class PinnipedGroup {
  constructor() { this.id = 'pinnipeds'; this.parties = []; this.haul = []; this.haulBy = {}; this.hosting = new Map(); this.ht = 2; this.fauna = null; this.field = null; this.plan = null; this.haulDef = null; }
  init(game) {
    this.fauna = game.fauna; this.field = game.field; this.game = game;
    const plan = this.plan = game.fauna.plan;
    for (const sp of PINNIPEDS) {
      const p = new CLASSES[sp.id](this, sp, game.scene, GEOS[sp.id]()); this.parties.push(p); p.scan = 0.1 * this.parties.length;
      // the old ring of findSpot (85-140 m around the sub) with its filters applied once to each planned site
      p.def = plan.define(`pinnipeds.${sp.id}`, { dens: DENS[sp.id], win: FAST, minD: 85, maxD: 140, test: (site, rng, f) => spotOk(plan.seed, f, site, sp), species: (site, f) => (spotOk(plan.seed, f, site, sp) ? sp.id : null), clim: sp });
    }
    for (const sp of PINNIPEDS) { const h = new HaulParty(this, sp, game.scene, GEOS[sp.id]()); this.haul.push(h); this.haulBy[sp.id] = h; }
    this.haulDef = plan.define('pinnipeds.haul', { dens: 0, cap: 1 });   // island-bound: one entity site per island and window, thinned by the island kind's share (HOST x the debug setting)
    game.fauna.addGroup(this);
  }
  /** spawn-rate multiplier: time of day and species weight */
  rate(p, ctx) { return (p.sp.act[ctx.phase] ?? 1) * (p.sp.weight / 2) * spawnMul(p.sp, 'pinnipeds'); }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1);
    for (const p of this.parties) {
      if (p.active) { p.update(dt, sub, ctx); continue; }
      if ((p.scan -= dt) > 0) continue;
      p.scan = SCAN;
      const site = this.plan.claim(p.def, sub, this.rate(p, ctx), ctx.field, ctx);
      if (site) { p.spawn(site, sub, ctx); this.plan.follow(site, p, p.members[0].pos); }
    }
    for (const p of this.haul) if (p.active) { p.update(dt, sub, ctx); if (!p.active) this.hosting.delete(p.hostId); }
    if ((this.ht -= dt) <= 0) { this.ht = 1.5; this.scanIslands(sub, ctx); }
  }
  /** islands within reach whose planned site for this window hosts a colony now and that have none yet: build it */
  scanIslands(sub, ctx) {
    if (sub.pos.y < -30 || haulK <= 0) return;
    const plan = this.plan, list = islandsNear(ctx.field, sub.pos.x, sub.pos.z, 260);
    for (let i = 0; i < list.length; i++) {
      const isl = list[i]; if (this.hosting.has(isl.id)) continue;
      if (Math.hypot(isl.x - sub.pos.x, isl.z - sub.pos.z) - (isl.rho || isl.r) > 150) continue;
      if (this.game.penguins && this.game.penguins.hosting.has('i' + isl.id)) continue;   // a penguin colony has the ledge
      const site = plan.entity(this.haulDef, isl.id | 0, 0);
      const id = haulSpecies(isl, site); if (!id) continue;
      if (!plan.admit(site, Math.min(0.95, (HOST[isl.type] ?? 0.3) * haulK * haulShare))) continue;
      if (!haulPresent(isl, id, ctx)) continue;
      const p = this.haulBy[id]; if (p.active) continue;
      this.startColony(p, isl, ctx, false, 0, site);
    }
    if (this.game.ice && this.game.ice.near) this.scanBergs(sub, ctx);
  }
  /** the same for icebergs (game.ice): the walrus and the harbour seal rest on the ledges of the polar north, weighed by the climate at the berg; a colony lives in the berg's own frame (BergFrame) */
  scanBergs(sub, ctx) {
    const plan = this.plan, bl = this._bl || (this._bl = []), P = this._bp || (this._bp = { id: '', seed: 0, type: 'berg', x: 0, z: 0 });
    this.game.ice.near(sub.pos.x, sub.pos.z, 200, bl);
    for (let i = 0; i < bl.length; i++) {
      const b = bl[i], key = 'b' + b.id; if (this.hosting.has(key)) continue;
      if (Math.hypot(b.x - sub.pos.x, b.z - sub.pos.z) - (b.f.r || 20) > 150) continue;
      if (this.game.penguins && this.game.penguins.hosting.has(key)) continue;
      P.id = key; P.seed = b.f.seed ?? b.id; P.x = b.x; P.z = b.z;
      const site = plan.entity(this.haulDef, b.id | 0, 2), id = haulSpecies(P, site); if (!id) continue;
      if (!plan.admit(site, Math.min(0.95, HOST.berg * haulK * haulShare))) continue;
      if (!haulPresent(P, id, ctx)) continue;
      const p = this.haulBy[id]; if (p.active) continue;
      this.startColony(p, this.bergHost(b), ctx, false, 0, site);
    }
  }
  /** the island-like record of a berg for HaulParty (`frame` marks it) */
  bergHost(b) { const r = b.f.r || 20; return { id: 'b' + b.id, seed: b.f.seed ?? b.id, type: 'berg', x: b.x, z: b.z, r, rho: r, frame: new BergFrame(this.game, b) }; }
  /** build the colony of `p` on `isl` from the stream of `site` (an entity site of the plan; scripted calls get a debug site) */
  startColony(p, isl, ctx, forced, count, site = this.plan.debugSite(isl.x, isl.z)) {
    const all = isl.frame ? this.game.ice.spots(isl.frame.berg, 4) : shoreSpots(this.field, isl, 'rock'); if (all.length < 1) return false;
    const sp = isl.frame ? isl.frame.localSub(this.game.active).pos : this.game.active.pos, spots = all.slice().sort((a, b) => Math.hypot(a.x - sp.x, a.z - sp.z) - Math.hypot(b.x - sp.x, b.z - sp.z));   // the colony forms around the spots nearest to the sub (a big island is only built around it)
    const rng = this.plan.rngOf(site), n = Math.min(spots.length, count || rng.int(p.H.n[0], p.H.n[1]));
    if (!p.spawn(this.game, isl, spots, n, ctx, forced, site)) { if (site.def) site.rng = null; return false; }   // not built yet (unloaded terrain): ask again, from the start of the stream
    this.plan.use(site); this.hosting.set(isl.id, p); return true;
  }
  /** Test / debug helper: the haul-out spots of an island record (src/shore.js, kind 'rock' | 'beach') */
  spotsOf(isl, kind = 'rock') { return shoreSpots(this.field, isl, kind); }
  threats(push) { for (const p of this.parties) if (p.active) p.threat(push, p.id === 'sealion' ? 8 : p.id === 'seal' ? 6 : 3); for (const p of this.haul) if (p.active) p.threat(push, p.id === 'sealion' ? 8 : p.id === 'seal' ? 6 : 3); }
  collide(pos, vel, radius) { let best = 0; for (const p of this.parties) if (p.active) best = Math.max(best, p.collide(pos, vel, radius)); for (const p of this.haul) if (p.active) best = Math.max(best, p.collide(pos, vel, radius)); return best; }
  sightings(emit) { for (const p of this.parties) if (p.active) p.sights(emit); for (const p of this.haul) if (p.active) p.sights(emit); }
  hideAll() { for (const p of this.parties) if (p.active) p.despawn(); for (const p of this.haul) if (p.active) { p.despawn(); this.hosting.delete(p.hostId); } }
  /** Test / debug helper: put a party of species `id` (n animals) `dist` metres from the sub, `yawOff` radians off its heading, on seabed inside the species' depth window. Returns the party. */
  spawnNear(id, dist = 24, n, yawOff = 0, sub = this.game.sub) {
    const p = this.parties.find((q) => q.id === id), f = this.field; if (p.active) p.despawn();
    const head = Math.atan2(sub.fwd.x, sub.fwd.z), ctx = { field: f, phase: 'day', profile: 'lemon' }, site = this.plan.debugSite(), R = site.rng.R;
    for (let k = 0; k < 40; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, g = f.heightAt(x, z);
      if (-g >= p.sp.sMin && -g <= p.sp.sMax) { site.x = x; site.z = z; p.spawn(site, sub, ctx, n); return p; }
    }
    return null;
  }
  /** Test / debug helper (window.__game.pinnipeds.haulNow): a colony of species `id` (n animals) on the nearest island within 600 m of the sub, whatever the dice and the time of day say. Returns the party or null. */
  haulNow(id = 'seal', n, sub = this.game.active, kind = 'island') {
    const p = this.haul.find((q) => q.id === id), f = this.field; let list = [];
    if (kind === 'berg') { const bl = []; if (this.game.ice) this.game.ice.near(sub.pos.x, sub.pos.z, 600, bl); list = bl.map((b) => this.bergHost(b)); }
    else list = islandsNear(f, sub.pos.x, sub.pos.z, 600);
    if (!p || !list.length) return null;
    list.sort((a, b) => Math.hypot(a.x - sub.pos.x, a.z - sub.pos.z) - Math.hypot(b.x - sub.pos.x, b.z - sub.pos.z));
    if (p.active) { p.despawn(); this.hosting.delete(p.hostId); }
    for (const isl of list) { const q = this.hosting.get(isl.id); if (q) { q.despawn(); this.hosting.delete(isl.id); } if (this.startColony(p, isl, { field: f, phase: 'day', profile: f.profile }, true, n)) return p; }
    return null;
  }
}

// Encyclopedia 3D view: the same models, tinted with the in-sea brightness gain
for (const sp of PINNIPEDS) registerModel(sp.id, { geometry: GEOS[sp.id], tint: new THREE.Color().setScalar(GAIN[sp.id]), kind: 'single' });

export const pinnipeds = new PinnipedGroup();
export default { name: 'pinnipeds', init(game) { pinnipeds.init(game); game.pinnipeds = pinnipeds; } };
