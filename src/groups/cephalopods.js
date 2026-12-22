import * as THREE from 'three';
import { FAST } from '../spawnplan.js';
import { alarm } from '../fauna.js';
import { registerSpecies, spawnMul, sizeMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { CEPHALOPOD_SHEETS } from '../data/cephalopod-sheets.js';
import { nautilusGeometry, blueRingedGeometry, NAUTILUS_FRAME, BLUERING_FRAME } from '../models/cephalopods.js';
import { registerModel } from '../models/registry.js';
import { cephalopodSkin, setSkin, newSkinState } from '../cephalopod-skin.js';
import { seabedTone } from '../seabed-ink.js';
import { drift } from '../drift.js';

/**
 * Two more cephalopods (the "cephalopods" fauna group, next to the common octopus in groups/pelagic.js and the cuttlefish):
 *   nautilus  chambered nautilus (Nautilus pompilius), 10-60 m, rare-ish, in open water over slopes and reefs. Hangs in the blue and drifts shell first on pulses of its funnel,
 *             tentacles waving, rising and sinking 10-60 m through the water column (shallower at night, deeper by day); turns its tentacles toward a calm sub that comes close,
 *             draws them in and jets away from a rushing one (and sinks).
 *   blueringed greater blue-ringed octopus (Hapalochlaena lunulata), 2-30 m, common on sand, rubble and reef. Creeps over the seabed in short walks with long pauses, sand coloured
 *             and blended into the ground; a sub that comes close makes it show its rings (they flash brilliant blue, the skin darkens, the arms rise); a sub that rushes it
 *             makes it scuttle off and bury itself in the sand until the coast is clear.
 * Every animal has its own mesh and its own skin material (arms animated in the vertex shader, see src/cephalopod-skin.js). Slots are recycled when the sub is 200 m away.
 * Photo hook: the blue-ringed octopus reports `info.flash` while its rings flash (the 3-star rule, src/stars.js).
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const TAU = Math.PI * 2;

// ───────────────────────────── species ─────────────────────────────
// aff: biome weights the species is drawn to (see affinity below); act: activity by time of day
export const CEPHALOPODS = [
  { id: 'nautilus', name: 'Chambered nautilus', cls: 'cephalopod', min: 10, max: 60, value: 190, rare: true, weight: 1, len: [0.3, 0.44],
    aff: { open: 0.55, deep: 0.9, trench: 0.25, reef: 0.35, bigreef: 0.7, wreck: 0.3, cave: 0.3 }, thresh: 0.3, sens: 0.8,
    act: { night: 1.6, dawn: 1.3, morning: 0.8, day: 0.7, evening: 1.3 } },
  { id: 'blueringed', name: 'Blue-ringed octopus', cls: 'cephalopod', bottom: true, min: 2, max: 30, value: 85, weight: 2.2, len: [0.15, 0.24],
    aff: { reef: 1, bigreef: 0.8, rock: 0.5, open: 0.45, cave: 0.4, wreck: 0.4 }, thresh: 0.3, sens: 0.55,
    act: { night: 1.3, dawn: 1.2, morning: 1, day: 1, evening: 1.2 } },
];
const SP = Object.fromEntries(CEPHALOPODS.map((s) => [s.id, s]));
const GAIN = { nautilus: 1.35, blueringed: 1.25 };   // the vertex colours are authored for the model preview; the sea is darker
const DRIFT = { nautilus: 0.5 };   // share of the local water flow (drift.js) that carries a nautilus (a free swimmer of deep open water, like the deep-sea fish); the blue-ringed octopus walks the seabed: 0
registerSpecies(CEPHALOPODS);
registerSheets(CEPHALOPOD_SHEETS);

// ───────────────────────────── shared body ─────────────────────────────
class Cephalopod {
  constructor(scene, sp, geo, slot, rings, frame) {
    this.sp = sp; this.slot = slot; this.mat = cephalopodSkin({ rings, frame }); this.mat.color.setScalar(GAIN[sp.id]); this.u = this.mat.userData.u; this.sk = newSkinState();
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.rotation.order = 'YXZ'; scene.add(this.mesh);
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.fs = 0; this.len = 1; this.t = 0; this.v = 0; this.active = false; this.scanT = 0.1 + 0.1 * slot;
    this.co = { ok: false, f: 0, x: 0, z: 0, g: 0, sf: 0, sr: 0, yaw: 0 }; this.stag = slot;   // stag: staggers the cached seabed probes
    this.rng = null; this.sid = '';   // the plan's site stream and stable id, set by spawn()
  }
  place() { this.mesh.position.copy(this.pos); this.mesh.rotation.set(-this.pitch, this.yaw, this.roll); }
  distTo(sub) { return Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z); }
  /** smoothed fear of the sub (0..1) */
  scare(sub, dt) {
    const f = alarm(sub, this.pos.x, this.pos.y, this.pos.z, this.sp.sens);
    this.fs += (f - this.fs) * (1 - Math.exp(-dt * (f > this.fs ? 3 : 0.4)));
  }
  despawn() { this.active = false; this.mesh.visible = false; this.fs = 0; this.co.ok = false; }
  /** sphere-chain collision with the sub (see Animal.hit in groups/pelagic.js); chain = [[z, r, y?] ...] in model units; a bump startles */
  hit(chain, pos, vel, radius) {
    if (!this.active || !this.mesh.visible) return 0;
    const L = this.len, cp = Math.cos(this.pitch), fx = Math.sin(this.yaw) * cp, fy = Math.sin(this.pitch), fz = Math.cos(this.yaw) * cp;
    if (Math.abs(pos.x - this.pos.x) > L + radius || Math.abs(pos.z - this.pos.z) > L + radius || Math.abs(pos.y - this.pos.y) > L + radius) return 0;
    let best = 0;
    for (const [z, r0, y0 = 0] of chain) {
      const r = r0 * L + radius, sx = this.pos.x + fx * z * L, sy = this.pos.y + fy * z * L + y0 * L, sz = this.pos.z + fz * z * L;
      const ox = pos.x - sx, oy = pos.y - sy, oz = pos.z - sz, d2 = ox * ox + oy * oy + oz * oz;
      if (d2 >= r * r) continue;
      const d = Math.sqrt(d2) || 1e-4, nx = ox / d, ny = oy / d, nz = oz / d;
      pos.x = sx + nx * r; pos.y = sy + ny * r; pos.z = sz + nz * r;
      const vn = vel.x * nx + vel.y * ny + vel.z * nz;
      if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; best = Math.max(best, -vn); }
    }
    if (best > 0) this.fs = Math.max(this.fs, 0.8);
    return best;
  }
}

// ───────────────────────────── chambered nautilus ─────────────────────────────
class Nautilus extends Cephalopod {
  constructor(scene, sp, geo, slot) { super(scene, sp, geo, slot, false, NAUTILUS_FRAME); }
  spawn(site, sub, ctx) {
    this.rng = site.rng; this.sid = site.sid; const R = this.rng.R, g = ctx.field.heightAt(site.x, site.z);
    const sp = this.sp; this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(this.len);
    const maxD = Math.min(sp.max, -g - 3.5); this.depthT = R(sp.min + 4, Math.max(sp.min + 5, maxD));
    this.pos.set(site.x, -this.depthT, site.z); this.hdg = this.mv = Math.atan2(sub.pos.x - site.x, sub.pos.z - site.z) + R(-1.3, 1.3);
    this.yaw = this.mv + Math.PI; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.t = R(0, 100); this.pp = R(0, 1); this.cruise = R(0.22, 0.38); this.v = this.cruise * 0.4; this.vy = 0;
    this.retarget = R(20, 50); this.hdgT = R(10, 30); this.fleeT = 0; this.fv = 1.6; this.mvT = 0; this.fs = 0; this.pulse = 0; this.co.ok = false;
    Object.assign(this.sk, newSkinState()); this.u.uSeed.value.set(R(0, 60), R(0, 60), R(0, 60));
    this.active = true; this.mesh.visible = true; this.paint(0); this.place();
  }
  update(dt, sub, ctx) {
    this.t += dt; const sp = this.sp, f = ctx.field, R = this.rng.R, e1 = (k) => 1 - Math.exp(-dt * k);
    this.scare(sub, dt);
    const dxs = sub.pos.x - this.pos.x, dzs = sub.pos.z - this.pos.z, ds = Math.hypot(dxs, dzs), dist3 = Math.hypot(ds, sub.pos.y - this.pos.y), toSub = Math.atan2(dxs, dzs);
    // seabed under it and 6 m ahead (cached 6 frames, staggered)
    const co = this.co;
    if (!co.ok || (this.group.frame + this.stag) % 6 === 0) { const ax = Math.sin(this.mv) * 6, az = Math.cos(this.mv) * 6; co.ok = true; co.g = Math.max(f.heightAt(this.pos.x, this.pos.z), f.heightAt(this.pos.x + ax, this.pos.z + az)); }
    const g = co.g, room = Math.min(sp.max, -g - 3.5);
    if (this.fs > 0.3 && this.fleeT <= 0) { this.fleeT = R(3.2, 5); this.fv = R(1.5, 2.0); this.mvT = Math.atan2(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z) + R(-0.4, 0.4); this.depthT = Math.min(room, this.depthT + R(6, 12)); this.retarget = R(25, 50); }
    this.fleeT -= dt;
    const flee = this.fleeT > 0, curious = !flee && this.fs < 0.1 && dist3 < 16 && sub.speed < 1.8;
    // heading: the tentacles end faces the way it looks; it travels the other way round (shell first)
    let wantMv = this.hdg;
    if (flee) wantMv = this.mvT; else if (curious) wantMv = toSub + Math.PI;
    else { this.hdgT -= dt; if (this.hdgT <= 0) { this.hdgT = R(15, 40); this.hdg += R(-1, 1); } }
    this.mv += clamp(angDiff(this.mv, wantMv), -1, 1) * (flee ? 1.6 : 0.4) * dt;
    this.yaw = this.mv + Math.PI;
    // funnel pulses: a surge, then a coast
    const period = flee ? 1.1 : curious ? 3.6 : 2.4; this.pp += dt / period; const ph = this.pp % 1;
    this.pulse = ph < 0.3 ? Math.pow(Math.sin(ph / 0.3 * Math.PI), 1.3) : 0;
    const vT = flee ? this.fv * (0.3 + 0.9 * this.pulse) * smooth(0, 1.2, this.fleeT + 0.8) : curious ? 0.02 + 0.1 * this.pulse : this.cruise * (0.2 + 1.5 * this.pulse);
    this.v += (vT - this.v) * e1(vT > this.v ? 7 : 1.3);
    this.pos.x += Math.sin(this.mv) * this.v * dt; this.pos.z += Math.cos(this.mv) * this.v * dt;
    drift.carry(this.pos, DRIFT.nautilus, dt);
    // up and down the water column: a new depth every 30-80 s, shallower at night
    this.retarget -= dt;
    if (this.retarget <= 0) { this.retarget = R(30, 80); const night = ctx.phase === 'night'; this.depthT = R(night ? sp.min : sp.min + 12, Math.max(sp.min + 3, Math.min(room, night ? 36 : sp.max))); }
    const wantY = -clamp(this.depthT, sp.min, Math.max(sp.min, room));
    const vyT = clamp((wantY - this.pos.y) * 0.14, -0.4, 0.4) + 0.04 * Math.sin(this.t * 0.6);
    this.vy += (vyT - this.vy) * e1(1.2); this.pos.y += this.vy * dt;
    if (this.pos.y > -sp.min) { this.pos.y = -sp.min; this.vy = Math.min(this.vy, 0); }
    if (this.pos.y < g + 3) { this.pos.y = g + 3; this.vy = Math.max(this.vy, 0); }
    this.pitch += (clamp(-this.vy * 0.45, -0.3, 0.3) + 0.03 * this.pulse - this.pitch) * e1(2); this.roll += (0.05 * Math.sin(this.t * 0.5) - this.roll) * e1(1);
    // tentacles wave all the time; on a surge they stream behind, on alarm they are drawn in
    const sk = this.sk;
    sk.gait += dt; sk.idle += ((flee ? 0.1 : curious ? 1 : 0.7) - sk.idle) * e1(2); sk.curl += ((curious ? 0.4 : 0) - sk.curl) * e1(2);
    sk.jet += ((flee ? 0.5 * this.pulse + 0.25 : 0.22 * this.pulse) - sk.jet) * e1(6); sk.tuck += ((flee ? 0.65 : this.fs > 0.12 ? 0.25 : 0) - sk.tuck) * e1(2.5);
    sk.br += (-0.4 * this.pulse - sk.br) * e1(14);
    this.paint(dt); this.place();
    if (this.distTo(sub) > 200) this.despawn();
  }
  paint() { setSkin(this.u, this.sk); }
  collide(pos, vel, r) { return this.hit([[-0.1, 0.3, 0.02], [0.14, 0.13, -0.03]], pos, vel, r); }
  sights(emit) { emit(this.sp, 'big', this.len * 0.9, this.pos.x, this.pos.y, this.pos.z, { maxDist: 46, minFrac: 0.01 }); }
}

// ───────────────────────────── blue-ringed octopus ─────────────────────────────
class BlueRing extends Cephalopod {
  constructor(scene, sp, geo, slot) { super(scene, sp, geo, slot, true, BLUERING_FRAME); this.bgTarget = new THREE.Color(); this.bgT = 0; }
  spawn(site, sub, ctx) {
    this.rng = site.rng; this.sid = site.sid; const R = this.rng.R, g = ctx.field.heightAt(site.x, site.z);
    const sp = this.sp, L = this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(L);
    this.pos.set(site.x, g + 0.01 * L, site.z); this.yaw = R(0, TAU); this.pitch = 0; this.roll = 0; this.yawRate = 0; this.t = R(0, 100); this.v = 0;
    this.state = 'still'; this.stateT = R(2, 9); this.cruise = R(0.07, 0.13) * Math.sqrt(L / 0.2); this.burial = 0; this.warnT = 0; this.wp = null; this.fs = 0; this.co.ok = false; this.fl = 0;
    Object.assign(this.sk, newSkinState(), { cam: 0.9, ring: 0.15 }); this.u.uSeed.value.set(R(0, 60), R(0, 60), R(0, 60));
    seabedTone(ctx.field, site.x, site.z, this.bgTarget); this.u.uBg.value.copy(this.bgTarget); this.bgT = 0.5;
    this.active = true; this.mesh.visible = true; this.place(); setSkin(this.u, this.sk);
  }
  update(dt, sub, ctx) {
    this.t += dt; this.stateT -= dt; const f = ctx.field, L = this.len, sp = this.sp, R = this.rng.R, e1 = (k) => 1 - Math.exp(-dt * k), sk = this.sk;
    this.scare(sub, dt);
    const dxs = sub.pos.x - this.pos.x, dzs = sub.pos.z - this.pos.z, ds = Math.hypot(dxs, dzs), toSub = Math.atan2(dxs, dzs), away = toSub + Math.PI;
    let want = this.yaw, tgtV = 0, turn = 2.5, acc = 0.5;
    const st = this.state;
    if (st === 'buried') {
      if (this.fs > 0.2) this.stateT = Math.max(this.stateT, 6);
      if (this.stateT <= 0) { this.state = 'emerge'; this.mesh.visible = true; }
    } else if (st === 'emerge') {
      this.burial -= dt / 2.2; if (this.burial <= 0) { this.burial = 0; this.state = 'still'; this.stateT = R(3, 8); }
      if (this.fs > 0.5) { this.state = 'hide'; }
    } else if (st === 'hide') {
      this.burial += dt / 1.6; if (this.burial >= 1) { this.burial = 1; this.state = 'buried'; this.stateT = R(25, 55); this.mesh.visible = false; }
    } else if (st === 'bolt') {
      want = away + 0.3 * Math.sin(this.t * 3); tgtV = 0.9 * Math.sqrt(L / 0.2); turn = 6; acc = 3;
      if (this.stateT <= 0) this.state = 'hide';
    } else if (st === 'warn') {
      want = toSub; this.warnT -= dt;
      if (this.fs > 0.5) { this.state = 'bolt'; this.stateT = R(1.1, 1.8); }
      else if (this.fs < 0.04 && this.warnT <= 0) { this.state = 'still'; this.stateT = R(3, 8); }
      else if (this.fs > 0.06) this.warnT = Math.max(this.warnT, 1.5);
    } else {   // still / creep
      if (this.fs > 0.5) { this.state = 'bolt'; this.stateT = R(1.1, 1.8); }
      else if (this.fs > 0.1) { this.state = 'warn'; this.warnT = R(2, 4); }
      else if (st === 'still') { if (this.stateT <= 0) this.startWalk(f); }
      else {
        const dx = this.wp.x - this.pos.x, dz = this.wp.z - this.pos.z, d = Math.hypot(dx, dz);
        want = Math.atan2(dx, dz) + 0.35 * Math.sin(this.t * 1.1); tgtV = this.cruise * clamp(0.3 + d * 1.5, 0.3, 1); turn = 1.6;
        if (d < 0.08 + 0.2 * L || this.stateT <= 0) { this.state = 'still'; this.stateT = R(4, 14); }
      }
    }
    this.v += clamp(tgtV - this.v, -acc * 2 * dt, acc * dt);
    this.yawRate += (clamp(angDiff(this.yaw, want), -1, 1) * turn - this.yawRate) * e1(3); this.yaw += this.yawRate * dt;
    const ox = this.pos.x, oz = this.pos.z;
    this.pos.x += Math.sin(this.yaw) * this.v * dt; this.pos.z += Math.cos(this.yaw) * this.v * dt;
    // the seabed under it (cached 6 frames or after 0.15 m of travel or a turn of 0.25 rad) and the slope it lies on
    const co = this.co, odx = this.pos.x - co.x, odz = this.pos.z - co.z;
    if (!co.ok || (this.group.frame + this.stag) % 6 === 0 || odx * odx + odz * odz > 0.0225 || Math.abs(this.yaw - co.yaw) > 0.25) {
      const e = 0.5 * L, ax = Math.sin(this.yaw), az = Math.cos(this.yaw), x = this.pos.x, z = this.pos.z;
      co.ok = true; co.x = x; co.z = z; co.yaw = this.yaw; co.g = f.heightAt(x, z);
      co.sf = f.heightAt(x + ax * e, z + az * e) - f.heightAt(x - ax * e, z - az * e); co.sr = f.heightAt(x + az * e, z - ax * e) - f.heightAt(x - az * e, z + ax * e);
    }
    if (-co.g > sp.max || -co.g < sp.min) { this.pos.x = ox; this.pos.z = oz; co.ok = false; this.v = 0; if (this.state === 'creep') { this.state = 'still'; this.stateT = R(5, 12); } }   // the ground leaves its depth band: stop
    const e = 0.5 * L, sunk = smooth(0, 1, this.burial) * 0.9 * L;
    this.pos.y += (co.g + 0.01 * L - sunk - this.pos.y) * Math.min(1, dt * 8);
    this.pitch += (clamp(Math.atan2(co.sf, 2 * e), -0.5, 0.5) - this.pitch) * Math.min(1, dt * 4); this.roll += (clamp(-Math.atan2(co.sr, 2 * e), -0.5, 0.5) - this.roll) * Math.min(1, dt * 4);
    // skin: rings flash while it warns or bolts, the yellow skin darkens, the arms rise; it blends into the sand when still
    const s2 = this.state, hot = s2 === 'warn' || s2 === 'bolt', crawling = this.v > 0.04 && !hot;
    this.fl = hot ? 1 : this.fl * Math.exp(-dt * 0.6);
    sk.gait += dt * Math.max(1, this.v * Math.PI / (2 * 0.13 * L)); sk.crawl += ((this.v > 0.03 ? clamp(this.v / 0.1, 0, 1) : 0) - sk.crawl) * e1(6);
    sk.idle += ((s2 === 'still' ? 0.9 : crawling ? 0.15 : hot ? 0.5 : 0) - sk.idle) * e1(2); sk.curl += ((s2 === 'warn' ? 0.9 : 0) - sk.curl) * e1(4);
    sk.tuck += ((s2 === 'hide' || s2 === 'buried' ? 1 : 0) - sk.tuck) * e1(4);
    sk.start += ((hot ? 0.9 : 0) - sk.start) * e1(hot ? 8 : 0.5);
    const ringT = hot ? 0.8 + 0.2 * Math.sin(this.t * 20) : 0.14 + 0.04 * Math.sin(this.t * 0.8) + 0.5 * this.fl;
    sk.ring += (ringT - sk.ring) * e1(hot ? 14 : 2);
    sk.br += (0.03 * Math.sin(this.t * 2.6) - sk.br) * e1(5);
    const camT = hot || s2 === 'hide' ? 0 : this.v < 0.04 ? 1 : 0.7; sk.cam += (camT - sk.cam) * e1(camT > sk.cam ? 0.5 : 2);
    this.bgT -= dt; if (this.bgT <= 0) { this.bgT = 0.5; seabedTone(f, this.pos.x, this.pos.z, this.bgTarget); }
    this.u.uBg.value.lerp(this.bgTarget, e1(1.2));
    setSkin(this.u, sk); this.place();
    if (this.distTo(sub) > 200) this.despawn();
  }
  startWalk(f) {
    const R = this.rng.R;
    for (let k = 0; k < 8; k++) {
      const a = this.yaw + R(-1.6, 1.6), d = R(1, 4) * Math.sqrt(this.len / 0.2), x = this.pos.x + Math.sin(a) * d, z = this.pos.z + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (depth > this.sp.min + 0.3 && depth < this.sp.max - 0.5) { this.wp = { x, z }; this.state = 'creep'; this.stateT = 40; return; }
    }
    this.stateT = R(4, 10);
  }
  collide(pos, vel, r) { return this.hit([[0, 0.1]], pos, vel, r); }
  /** camouflaged and tiny: only seen close up; `flash` tells the photo scorer the rings are lit */
  sights(emit) {
    if (this.state === 'buried') return;
    emit(this.sp, 'big', this.len * 0.95, this.pos.x, this.pos.y + 0.06 * this.len, this.pos.z, { maxDist: 26 - 8 * this.sk.cam, minFrac: 0.01, info: { flash: this.sk.ring > 0.6 } });
  }
}

// ───────────────────────────── the group ─────────────────────────────
const SLOTS = [['nautilus', 1], ['nautilus', 0.5], ['blueringed', 1], ['blueringed', 0.7], ['blueringed', 0.45]];   // [species, share of the spawn rate]
// Plan densities: candidate sites per km2 per 10-minute window at spawn multiplier 1, calibrated by simulation against the timer system this replaced (spawn counts of a cruising sub, see CONTRIBUTING.md); a single
// candidate has to pass the depth window and the biome roll that the old best-of-nine took the pick of.
const DENS = { nautilus: 5.4, blueringed: 110 };
const _b = {};
/** how well the sea at (x, z) suits a species' biome weights (0..1) */
function affinity(sp, f, x, z) {
  const b = f.biomeAt(x, z, _b); let s = 0;
  for (const k in sp.aff) s = Math.max(s, (k === 'rock' ? f.rockAt(x, z) : b[k] || 0) * sp.aff[k]);
  return s;
}
/** the old spot filters, once per planned site: water deep enough (a nautilus needs 15 m), a bottom dweller inside its depth band, and the biome affinity against the threshold (rolled on the site's stream) */
function siteOk(sp, f, rng, x, z) {
  const d = -f.heightAt(x, z);
  if (d < sp.min + 1.5 || (sp.bottom && d > sp.max) || (sp.id === 'nautilus' && d < 15)) return false;
  return affinity(sp, f, x, z) * rng.R(0.75, 1) >= sp.thresh;
}
class CephalopodGroup {
  constructor() { this.id = 'cephalopods'; this.slots = []; this.defs = {}; this.plan = null; this.fauna = null; this.field = null; this.frame = 0; }
  init(game) {
    this.fauna = game.fauna; this.field = game.field; this.game = game; const plan = this.plan = game.fauna.plan;
    const geos = { nautilus: nautilusGeometry(), blueringed: blueRingedGeometry() }, count = { nautilus: 0, blueringed: 0 };
    for (const [id, share] of SLOTS) {
      const a = id === 'nautilus' ? new Nautilus(game.scene, SP[id], geos[id], count[id]++) : new BlueRing(game.scene, SP[id], geos[id], count[id]++);
      a.group = this; a.share = share; this.slots.push(a);
      if (!this.defs[id]) this.defs[id] = plan.define('cephalopods.' + id, { dens: DENS[id], win: FAST, minD: 92, maxD: 150, test: (s, r, f) => siteOk(SP[id], f, r, s.x, s.z), species: () => id, clim: id });   // one def per species: its slots share the sites
    }
    game.fauna.addGroup(this);
  }
  rate(a, ctx) { return a.share * (a.sp.act[ctx.phase] ?? 1) * (a.sp.weight / 2) * spawnMul(a.sp, 'cephalopods'); }
  update(dt, sub, ctx) {
    this.frame++; dt = Math.min(dt, 0.1);
    for (const a of this.slots) {
      if (a.active) { a.update(dt, sub, ctx); continue; }
      a.scanT -= dt; if (a.scanT > 0) continue; a.scanT = 0.5;
      const site = this.plan.claim(this.defs[a.sp.id], sub, this.rate(a, ctx), ctx.field, ctx);
      if (site) { a.spawn(site, sub, ctx); this.plan.follow(site, a); }
    }
  }
  collide(pos, vel, radius) { let best = 0; for (const a of this.slots) if (a.active) best = Math.max(best, a.collide(pos, vel, radius)); return best; }
  sightings(emit) { for (const a of this.slots) if (a.active && a.mesh.visible) { if (emit.occluded(a.pos.x, a.pos.y, a.pos.z)) continue; a.sights(emit); } }
  hideAll() { for (const a of this.slots) if (a.active) a.despawn(); }
  /**
   * Test / debug helper (window.__game.cephalopods.spawnNear): put an animal of species `id` ('nautilus' | 'blueringed') `dist` metres from the sub, `yawOff` radians off its heading, on seabed inside its
   * depth window (a nautilus needs 15 m of water and hangs at the sub's depth, or as near as its band allows). Returns the animal, or null.
   */
  spawnNear(id = 'blueringed', dist = 8, yawOff = 0, sub = this.game.sub) {
    const f = this.field, sp = SP[id], head = Math.atan2(sub.fwd.x, sub.fwd.z), a0 = this.slots.find((s) => s.sp === sp), site = this.plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R;
    for (const s of this.slots) if (s.sp === sp && s.active) s.despawn();
    for (let k = 0; k < 40; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, g = f.heightAt(x, z);
      if (id === 'nautilus' ? -g >= 15 : -g >= sp.min + 0.3 && -g <= sp.max) {
        site.x = x; site.z = z; a0.spawn(site, sub, { field: f });
        if (id === 'nautilus') { a0.pos.y = clamp(Math.max(sub.pos.y, g + 3.5), -Math.min(sp.max, -g - 3.5), -sp.min); a0.depthT = -a0.pos.y; a0.retarget = 400; a0.place(); }
        return a0;
      }
    }
    return null;
  }
}

// Encyclopedia 3D view: the same models, tinted with the in-sea brightness gain
registerModel('nautilus', { geometry: () => nautilusGeometry(), tint: new THREE.Color().setScalar(GAIN.nautilus), kind: 'single' });
registerModel('blueringed', { geometry: () => blueRingedGeometry(), tint: new THREE.Color().setScalar(GAIN.blueringed), kind: 'single' });

export const cephalopods = new CephalopodGroup();
export default { name: 'cephalopods', init(game) { cephalopods.init(game); game.cephalopods = cephalopods; } };
