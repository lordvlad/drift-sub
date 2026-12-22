import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm } from '../fauna.js';
import { FISH, registerSpecies, sizeMul, spawnMul } from '../species.js';
import { fishGeometry } from '../models/fish.js';
import { registerSheets } from '../bestiary-data.js';
import { WHALESHARK_SHEETS } from '../data/whaleshark-sheets.js';
import { whaleSharkGeometry } from '../models/whaleshark.js';
import { registerModel } from '../models/registry.js';
import { arcBend } from '../bend.js';
import { rngFor } from '../rng.js';
import { FAST } from '../spawnplan.js';
import { drift } from '../drift.js';
const DRIFT = 0.25;   // share of the local water flow (drift.js) that carries a whale shark (its entourage holds station on it)

/**
 * The whale shark (src/models/whaleshark.js): a rare, huge, placid plankton feeder. One fauna group (fauna.addGroup) that owns a single animal plus its entourage.
 *   cruise   slow steady swimming (1-1.5 m/s) between far waypoints, a broad side-to-side tail beat, gentle wide turns (the body bends along them, like the whales')
 *   feed     now and then it rises to the surface, slows down and sweeps its open mouth through the plankton, back just under the waves
 *   veer     it ignores a slow sub; only a sub that comes too close or too fast makes it swing away (and a collision cuts nothing: it simply steers off)
 * 3-6 golden trevallies ride along near its mouth, flanks and belly (one instanced mesh, they count as the trevally species in photos).
 * It keeps clear of the seabed (spawns and routes only over seabed deep enough, rises over hills ahead, turns away from shallows) and never breaks the surface.
 * All meshes are allocated once; the animal is recycled when it falls 230 m behind the sub, so memory is bounded.
 */

/** squared travel (m) after which a cached seabed value may be wrong by the clearance `cl` the animal keeps above it (terrain slope up to about 1.5); 0 when it has no clearance left */
const clipTravel = (cl) => (cl > 0 ? Math.min(2.25, cl * cl * 0.44) : 0);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const TAU = Math.PI * 2;

// ───────────────────────────── species ─────────────────────────────
// len: body length without the caudal fin [m] (the whole animal is ~1.15 x that: 8-11 m); sMin / sMax: seabed depth window for spawning and waypoints;
// cruise [m/s]; burst, acc, dec [m/s, m/s^2]; turn: max yaw rate (rad/s); bank: roll per yaw rate; clear: minimum distance of the underside above the seabed (+ probes);
// ceil: how far below the surface the body centre stays (+ 0.23 len for the dorsal fin); probes: [z, y] underside points (model units, nose +z); chain: sphere-chain collision body [z, r];
// mat: creature material (side-to-side body wave); f0 / f1: beat frequency (rad/s) = f0 + f1 * speed; buddies: [min, max] companion fish.
export const WHALESHARKS = [
  { id: 'whaleshark', name: 'Whale shark', cls: 'whaleshark', min: 0, max: 40, value: 420, rare: true, weight: 0.7, len: [7.2, 9.6], sMin: 14, sMax: 120,
    cruise: [1.0, 1.5], burst: 2.5, acc: 0.2, dec: 0.25, turn: 0.13, bank: 1.3, clear: 2.2, ceil: 0.7,
    probes: [[0.47, -0.05], [0.3, -0.08], [0.1, -0.082], [-0.15, -0.066], [-0.4, -0.036], [-0.68, -0.15]],
    chain: [[0.42, 0.075], [0.3, 0.095], [0.15, 0.105], [0, 0.1], [-0.15, 0.08], [-0.3, 0.06], [-0.45, 0.04]],
    mat: { amp: 0.1, freq: 1.8, wave: 2.6 }, f0: 1.2, f1: 0.55, bend: { cap: [0.6, 0.4] }, buddies: [3, 6],
    act: { night: 0.3, dawn: 1, morning: 1.3, day: 1.3, evening: 0.9 } },
];
const SP = WHALESHARKS[0];
// the vertex colours are authored for the model preview; the sea is darker, so the animal gets a brightness gain
const GAIN = 2.2;
registerSpecies(WHALESHARKS);
registerSheets(WHALESHARK_SHEETS);

const TREVALLY = FISH.find((f) => f.id === 'trevally');
// the sub's places (profile) change how often the open-ocean giants turn up
const PROF = { lemon: 1, manta: 1.2, barracuda: 1.5, squid: 0.4 };

// ───────────────────────────── spawn sites ─────────────────────────────
const _b = {};
function biomeOf(f, x, z) {
  if (f.biomeAt) return f.biomeAt(x, z, _b);
  const reef = f.reefAt(x, z), rock = f.rockAt(x, z);   // before the terrain knows biomes
  _b.reef = reef; _b.bigreef = 0; _b.open = Math.max(0, 1 - reef - rock * 0.5); _b.deep = 0; _b.cave = rock * 0.3; _b.wreck = 0; _b.vent = 0; _b.magma = 0; _b.trench = 0;
  return _b;
}
/** How well a seabed spot suits it: warm productive open water and reef edges; never vents, magma rifts or trenches. 0 = unsuitable. */
function suitability(f, x, z) {
  const b = biomeOf(f, x, z);
  if (b.vent > 0.2 || b.magma > 0.2 || b.trench > 0.2) return 0;
  return 0.5 + 0.5 * Math.max(b.open || 0, (b.reef || 0) * 0.8);
}
// planned sites per km2 and 10-minute window at multiplier 1 (open water over deep seabed), calibrated by simulation against the timer system this replaced (spawn counts of a cruising sub, see CONTRIBUTING.md)
const DENS = 1.5;
/** the old spot filters (seabed depth inside the species' window, suitability x R(0.75, 1) > 0.2), applied once to the planned site */
function spotOk(f, site, sp, rng) {
  const g = f.heightAt(site.x, site.z);
  if (-g < sp.sMin || -g > sp.sMax) return false;
  return suitability(f, site.x, site.z) * rng.R(0.75, 1) > 0.2;
}
/** Fisher-Yates in place with a seeded stream */
function shuffle(a, rng) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }

// ───────────────────────────── the animal ─────────────────────────────
class Shark {
  constructor(scene, sp, geo) {
    this.sp = sp; this.mat = makeCreatureMaterial({ ...sp.mat, bend: true });
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.rotation.order = 'YXZ'; scene.add(this.mesh);
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.v = 0; this.len = 1; this.active = false;
    this.fc = 0; this.cF = { ok: false, f: 0, x: 0, z: 0, v: 0, yaw: 0, pit: 0, m: 0 }; this.cA = { ok: false, f: 0, x: 0, z: 0, v: 0, yaw: 0 };   // cached seabed probes (floorY, groundAheadC)
  }
  place() { this.mesh.position.copy(this.pos); this.mesh.rotation.set(-this.pitch, this.yaw, this.roll); }
  activate() { this.active = true; this.mesh.visible = true; this.cF.ok = this.cA.ok = false; this.place(); }
  deactivate() { this.active = false; this.mesh.visible = false; this.mat.userData.u.uBend.value.set(0, 0); }
  /**
   * lowest centre height at which no underside probe point is below the seabed (+ margin), for the current pose. Cached: re-probed every 5 frames, at once after the travel that could eat
   * its clearance above the cached value (see clipTravel) or when its pose turned by more than 0.1 rad.
   */
  floorY(f, margin) {
    const c = this.cF, dx = this.pos.x - c.x, dz = this.pos.z - c.z, mv = dx * dx + dz * dz;
    if (!c.ok || this.fc >= c.f || mv > clipTravel(this.pos.y - c.v) || c.m !== margin || Math.abs(this.yaw - c.yaw) > 0.1 || Math.abs(this.pitch - c.pit) > 0.1) {
      const L = this.len, cp = Math.cos(this.pitch), sp_ = Math.sin(this.pitch), ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
      let need = -1e9;
      for (const [z, y] of this.sp.probes) {
        const h = (z * cp - y * sp_) * L, v = (z * sp_ + y * cp) * L, g = f.heightAt(this.pos.x + ax * h, this.pos.z + az * h) + margin;
        if (g - v > need) need = g - v;
      }
      c.ok = true; c.x = this.pos.x; c.z = this.pos.z; c.v = need; c.f = this.fc + 5; c.yaw = this.yaw; c.pit = this.pitch; c.m = margin;
    }
    return c.v;
  }
  /** highest seabed under the body and the next few lookahead points along heading `yaw` */
  groundAhead(f, yaw, dists = [0.7, 1.4, 2.4]) {
    const L = this.len, ax = Math.sin(yaw), az = Math.cos(yaw); let m = f.heightAt(this.pos.x, this.pos.z);
    for (const d of dists) { const r = d * L + (d > 2 ? 6 : 0); m = Math.max(m, f.heightAt(this.pos.x + ax * r, this.pos.z + az * r)); }
    return m;
  }
  /** groundAhead for the heading the animal steers by, cached like floorY (re-probed when the heading moves by more than 0.08 rad) */
  groundAheadC(f, yaw) {
    const c = this.cA, dx = this.pos.x - c.x, dz = this.pos.z - c.z, mv = dx * dx + dz * dz;
    if (!c.ok || this.fc >= c.f || mv > clipTravel(this.pos.y - c.v) || Math.abs(yaw - c.yaw) > 0.08) {
      c.ok = true; c.x = this.pos.x; c.z = this.pos.z; c.v = this.groundAhead(f, yaw); c.yaw = yaw; c.f = this.fc + 5;
    }
    return c.v;
  }
  /** the surface-most centre height (the dorsal fin stays under the waves) */
  top() { return -(this.sp.ceil + 0.23 * this.len); }
  /** One step of swimming. w = { yaw, speed, y, turn? }: head for `yaw` at `speed`, rise / sink to `y`. */
  drive(dt, f, w) {
    const sp = this.sp, L = this.len, u = this.mat.userData.u, pitch0 = this.pitch; this.fc++;
    this.v += clamp(w.speed - this.v, -sp.dec * dt, sp.acc * dt);
    this.yawRate += (clamp(angDiff(this.yaw, w.yaw), -1, 1) * (w.turn ?? sp.turn) - this.yawRate) * (1 - Math.exp(-dt * 0.9));
    this.yaw += this.yawRate * dt;
    this.pitch += (clamp((w.y - this.pos.y) * 0.1 / Math.max(0.8, this.v), -0.2, 0.2) - this.pitch) * (1 - Math.exp(-dt * 0.8));
    this.roll += (-this.yawRate * sp.bank - this.roll) * (1 - Math.exp(-dt * 1.2));
    const cp = Math.cos(this.pitch), ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
    this.pos.x += ax * cp * this.v * dt; this.pos.z += az * cp * this.v * dt; this.pos.y += Math.sin(this.pitch) * this.v * dt;
    drift.carry(this.pos, DRIFT, dt);
    const need = this.floorY(f, sp.clear), d = need - this.pos.y;   // hard floor: never into the seabed, whatever the steering does
    if (d > 0) this.pos.y += d > 0.5 ? d : d * Math.min(1, dt * 6);
    const top = this.top(); if (this.pos.y > top) this.pos.y = top;
    // the body curves along turns and climbs; tail beat grows with speed
    arcBend(u.uBend.value, dt, this.yawRate, (this.pitch - pitch0) / Math.max(dt, 1e-3), this.v, L, sp.bend.cap);   // the body lies on the arc of its path
    u.uAmp.value = sp.mat.amp * (0.45 + 0.55 * clamp(this.v / sp.cruise[1], 0, 1.4)); u.uFreq.value = sp.f0 + this.v * sp.f1;
    this.place();
  }
  /** nearest point of the sphere-chain body to (x, y, z): { d (distance to the skin), x, y, z } */
  nearest(x, y, z, out) {
    const L = this.len, cp = Math.cos(this.pitch), fx = Math.sin(this.yaw) * cp, fy = Math.sin(this.pitch), fz = Math.cos(this.yaw) * cp; let best = 1e9;
    for (const [zz, r0] of this.sp.chain) {
      const sx = this.pos.x + fx * zz * L, sy = this.pos.y + fy * zz * L, sz = this.pos.z + fz * zz * L, d = Math.hypot(x - sx, y - sy, z - sz) - r0 * L;
      if (d < best) { best = d; out.x = sx; out.y = sy; out.z = sz; }
    }
    out.d = best; return out;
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

// ───────────────────────────── the entourage ─────────────────────────────
// where the riders hold station, in body lengths of the shark ([x (+ = left of the animal), y, z]): in front of the mouth, along the flanks, under the belly
const SLOTS = [
  [0.05, -0.04, 0.6], [-0.06, -0.05, 0.66], [0.15, -0.02, 0.42], [-0.15, -0.03, 0.4], [0.17, -0.06, 0.16], [-0.17, -0.07, 0.14], [0.02, -0.14, 0.3],
];
const _v = new THREE.Vector3();
class Entourage {
  constructor(scene, geo, max) {
    this.max = max; this.n = 0; this.active = false;
    this.mat = makeCreatureMaterial({ amp: 0.14, freq: 9, wave: 5 });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, max); this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.setColorAt(0, new THREE.Color(1, 1, 1)); scene.add(this.mesh);
    this.P = new Float32Array(max * 3); this.D = new Float32Array(max * 3); this.SZ = new Float32Array(max); this.PH = new Float32Array(max); this.slot = new Array(max).fill(0);
  }
  /** target of rider i in the shark's frame (the shark's mesh matrix already carries its length as scale) */
  target(shark, i, t, out) {
    const s = SLOTS[this.slot[i]], ph = this.PH[i];
    return out.set(s[0] + 0.022 * Math.sin(t * 0.7 + ph), s[1] + 0.014 * Math.sin(t * 0.5 + ph * 1.3), s[2] + 0.03 * Math.sin(t * 0.43 + ph * 2)).applyMatrix4(shark.mesh.matrixWorld);
  }
  spawn(shark, n, rng) {
    const R = rng.R, c1 = new THREE.Color(TREVALLY.colors[0]), c2 = new THREE.Color(TREVALLY.colors[TREVALLY.colors.length - 1]), c = new THREE.Color();
    this.n = n; shark.mesh.updateMatrixWorld(true);
    const free = shuffle(SLOTS.map((_, k) => k), rng), mouth = free.filter((k) => k < 2), rest = free.filter((k) => k >= 2);
    const order = [mouth[0], ...shuffle([...mouth.slice(1), ...rest], rng)];   // always at least one rider in front of the mouth
    const sy = Math.sin(shark.yaw), cy = Math.cos(shark.yaw);
    for (let i = 0; i < n; i++) {
      this.slot[i] = order[i]; this.PH[i] = R(0, TAU); this.SZ[i] = R(0.5, 0.8) * sizeMul(TREVALLY);
      this.target(shark, i, 0, _v); this.P.set([_v.x, _v.y, _v.z], i * 3); this.D.set([sy, 0, cy], i * 3);
      c.copy(c1).lerp(c2, rng()).multiplyScalar(R(0.85, 1.1)); this.mesh.instanceColor.setXYZ(i, c.r, c.g, c.b);
    }
    this.mesh.instanceColor.needsUpdate = true; this.mesh.count = n; this.active = true;
  }
  hide() { this.active = false; this.mesh.count = 0; this.n = 0; }
  update(dt, shark, t) {
    if (!this.active) return;
    shark.mesh.updateMatrixWorld(true);
    const k = 1 - Math.exp(-dt * 2.4), kd = 1 - Math.exp(-dt * 3), arr = this.mesh.instanceMatrix.array;
    const cp = Math.cos(shark.pitch), fx = Math.sin(shark.yaw) * cp, fy = Math.sin(shark.pitch), fz = Math.cos(shark.yaw) * cp;
    this.mat.userData.u.uFreq.value = 6 + shark.v * 3;
    for (let i = 0; i < this.n; i++) {
      const j = i * 3; this.target(shark, i, t, _v);
      const ex = _v.x - this.P[j], ey = _v.y - this.P[j + 1], ez = _v.z - this.P[j + 2];
      this.P[j] += ex * k; this.P[j + 1] += ey * k; this.P[j + 2] += ez * k;
      const gain = 1.4 / Math.max(0.8, shark.v);   // a rider drifting off its station swims toward it; on station it points along the shark's heading
      let dx = fx + ex * gain, dy = fy + ey * gain, dz = fz + ez * gain; const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      this.D[j] += (dx - this.D[j]) * kd; this.D[j + 1] += (dy - this.D[j + 1]) * kd; this.D[j + 2] += (dz - this.D[j + 2]) * kd;
      let ax = this.D[j], ay = this.D[j + 1], az = this.D[j + 2]; const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
      let rx = az, rz = -ax; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;   // right = up x forward
      const ux = ay * rz, uy = az * rx - ax * rz, uz = -ay * rx, s = this.SZ[i], m = i * 16;   // up = forward x right
      arr[m] = rx * s; arr[m + 1] = 0; arr[m + 2] = rz * s; arr[m + 3] = 0;
      arr[m + 4] = ux * s; arr[m + 5] = uy * s; arr[m + 6] = uz * s; arr[m + 7] = 0;
      arr[m + 8] = ax * s; arr[m + 9] = ay * s; arr[m + 10] = az * s; arr[m + 11] = 0;
      arr[m + 12] = this.P[j]; arr[m + 13] = this.P[j + 1]; arr[m + 14] = this.P[j + 2]; arr[m + 15] = 1;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ───────────────────────────── the encounter ─────────────────────────────
class Encounter {
  constructor(group, sp, scene) {
    this.group = group; this.sp = sp; this.id = sp.id;
    this.shark = new Shark(scene, sp, whaleSharkGeometry());
    this.crew = new Entourage(scene, fishGeometry(TREVALLY.shape), sp.buddies[1]);
    this.active = false; this.rng = null; this.sid = ''; this.scan = 0.4; this.state = 'cruise'; this.t = 0; this.st = 0; this.fear = 0; this.wp = null; this.wpT = 0; this.depth = 6; this.near = { d: 1e9, x: 0, y: 0, z: 0 };
  }
  /** place the animal at the planned `site` ({ x, z, sid, rng }; scripted spawns pass a debug site) heading roughly past the sub, with `n` riders (default: rolled from the site) */
  spawn(site, sub, ctx, n) {
    const sp = this.sp, f = ctx.field, s = this.shark, rng = this.rng = site.rng, R = rng.R; this.sid = site.sid;
    s.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); s.mesh.scale.setScalar(s.len);
    this.state = 'cruise'; this.t = R(0, 50); this.st = R(40, 90); this.fear = 0; this.wp = null; this.wpT = 0; this.safe = { x: site.x, z: site.z };
    this.cr = R(sp.cruise[0], sp.cruise[1]); this.depth = R(4, 11); this.sway = R(0, TAU);
    const toSub = Math.atan2(sub.pos.x - site.x, sub.pos.z - site.z);
    s.yaw = toSub + R(-0.9, 0.9); s.pitch = 0; s.roll = 0; s.yawRate = 0; s.v = this.cr; s.mat.userData.u.uBend.value.set(0, 0);
    const y = Math.max(-this.depth, f.heightAt(site.x, site.z) + sp.clear + 0.1 * s.len);
    s.pos.set(site.x, Math.min(y, s.top()), site.z);
    const c = GAIN * R(0.94, 1.06); s.mat.color.setRGB(c, c * R(0.98, 1.03), c * R(0.98, 1.05));
    // the first leg runs past the sub, a few metres to one side, so the encounter is not wasted
    const dx = sub.pos.x - site.x, dz = sub.pos.z - site.z, dl = Math.hypot(dx, dz) || 1, side = R(-18, 18), reach = R(40, 90);
    const px = sub.pos.x + dx / dl * reach - dz / dl * side, pz = sub.pos.z + dz / dl * reach + dx / dl * side;
    if (-f.heightAt(px, pz) >= sp.sMin) { this.wp = { x: px, z: pz }; this.wpT = 200; }
    s.activate(); this.crew.spawn(s, n ?? rng.int(sp.buddies[0], sp.buddies[1]), rng);
    this.active = true; this.crew.update(1e-4, s, this.t);
  }
  despawn() { this.active = false; this.shark.deactivate(); this.crew.hide(); }
  /** a waypoint 60-130 m ahead (gentle turns) on seabed deep enough; falls back to the last safe place */
  pickWp(f) {
    const sp = this.sp, s = this.shark, rng = this.rng, R = rng.R;
    for (let k = 0; k < 9; k++) {
      const a = k < 6 ? s.yaw + R(-1.0, 1.0) : R(0, TAU), d = R(60, 130), x = s.pos.x + Math.sin(a) * d, z = s.pos.z + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (depth >= sp.sMin && depth <= sp.sMax + 20 && suitability(f, x, z) > 0.2) { this.wp = { x, z }; this.wpT = R(60, 120); this.depth = rng() < 0.12 ? R(15, 26) : R(4, 12); return; }
    }
    this.wp = this.safe || { x: s.pos.x - Math.sin(s.yaw) * 80, z: s.pos.z - Math.cos(s.yaw) * 80 }; this.wpT = 40;
  }
  update(dt, sub, ctx) {
    const sp = this.sp, s = this.shark, f = ctx.field, rng = this.rng, R = rng.R;
    this.t += dt; this.st -= dt; this.wpT -= dt;
    // how close is the sub to the body, and does it rush? (tolerant: only a close or fast sub counts)
    const np = s.nearest(sub.pos.x, sub.pos.y, sub.pos.z, this.near), a = alarm(sub, np.x, np.y, np.z, 0.35);
    const f1 = Math.max(a, clamp(1 - np.d / (2.2 + sub.speed * 0.8), 0, 1) * 0.9);
    this.fear += (f1 - this.fear) * (1 - Math.exp(-dt * (f1 > this.fear ? 2.5 : 0.4)));
    if (this.state !== 'veer' && this.fear > 0.3) { this.state = 'veer'; this.st = R(6, 10); this.away = Math.atan2(s.pos.x - sub.pos.x, s.pos.z - sub.pos.z); this.side = Math.sign(angDiff(s.yaw, this.away)) || 1; }
    else if (this.state === 'veer' && this.st <= 0 && this.fear < 0.2) { this.state = 'cruise'; this.st = R(30, 70); this.wp = null; }
    else if (this.state === 'cruise' && this.st <= 0) { this.state = 'feed'; this.st = R(25, 55); this.depth = R(4, 10); }
    else if (this.state === 'feed' && this.st <= 0) { this.state = 'cruise'; this.st = R(40, 100); this.depth = rng() < 0.12 ? R(15, 26) : R(4, 12); }
    if (Math.floor(this.t) !== Math.floor(this.t - dt) && -f.heightAt(s.pos.x, s.pos.z) >= sp.sMin) this.safe = { x: s.pos.x, z: s.pos.z };
    const w = this.want(sub, f, dt);
    s.drive(dt, f, w);
    this.crew.update(dt, s, this.t);
    if (Math.hypot(s.pos.x - sub.pos.x, s.pos.z - sub.pos.z) > 230) this.despawn();
  }
  /** the heading / speed / height it wants right now (shallows ahead: turn away and rise over the hill) */
  want(sub, f, dt) {
    const sp = this.sp, s = this.shark, L = s.len, top = s.top(), w = {};
    if (this.state === 'veer') {   // swing away from the sub (never straight back through it) and pick up speed
      w.yaw = this.away + this.side * 0.5; w.speed = sp.burst * clamp(this.st / 3, 0.55, 1); w.turn = sp.turn * 2.2; w.y = clamp(s.pos.y + 1.5 * Math.sign(s.pos.y - sub.pos.y), -sp.max + 4, top);
    } else {
      if (!this.wp || this.wpT <= 0 || Math.hypot(this.wp.x - s.pos.x, this.wp.z - s.pos.z) < 25) this.pickWp(f);
      w.yaw = Math.atan2(this.wp.x - s.pos.x, this.wp.z - s.pos.z) + 0.12 * Math.sin(this.t * 0.2 + this.sway);
      if (this.state === 'feed') {   // slow down, rise under the waves and sweep the mouth from side to side
        w.yaw += 0.22 * Math.sin(this.t * 0.37 + this.sway); w.speed = this.cr * 0.68; w.y = top - 0.4;
      } else { w.speed = this.cr; w.y = -(this.depth + 1.6 * Math.sin(this.t * 0.05 + this.sway)); }
    }
    w.y = clamp(w.y, -sp.max + 3, top);
    // seabed ahead: rise over it, and where even the surface layer is too shallow, swing toward the deeper side
    const need = (yaw) => s.groundAhead(f, yaw) + sp.clear + 0.1 * L, nw = s.groundAheadC(f, w.yaw) + sp.clear + 0.1 * L;
    if (nw > w.y) {
      w.y = Math.max(w.y, Math.min(nw, top));
      if (nw > top - 0.5) {
        let best = w.yaw, bn = nw;
        for (const dyaw of [0.6, -0.6, 1.2, -1.2, 2.0, -2.0]) { const n = need(s.yaw + dyaw); if (n < bn) { bn = n; best = s.yaw + dyaw; if (n < top - 1) break; } }
        w.yaw = best; w.speed = Math.min(w.speed, this.cr); w.turn = sp.turn * 1.8;
        if (this.state !== 'veer' && this.wpT > 5) this.wpT = 4;   // choose a new way soon
      }
    }
    return w;
  }
  sights(emit) {
    const s = this.shark; if (!this.active || emit.occluded(s.pos.x, s.pos.y, s.pos.z)) return;
    emit(this.sp, 'big', s.len * 1.15, s.pos.x, s.pos.y, s.pos.z, { maxDist: 220, minFrac: 0.012, checked: true });
    for (let i = 0; i < this.crew.n; i++) emit(TREVALLY, 'fish', this.crew.SZ[i] * 1.1, this.crew.P[i * 3], this.crew.P[i * 3 + 1], this.crew.P[i * 3 + 2], { maxDist: 60, minFrac: 0.006, checked: true });
  }
}

// ───────────────────────────── the group ─────────────────────────────
class WhaleSharkGroup {
  constructor() { this.id = 'whaleshark'; this.enc = null; this.def = null; this.plan = null; }
  init(game) {
    this.game = game; this.field = game.field; const plan = this.plan = game.fauna.plan;
    this.enc = new Encounter(this, SP, game.scene);
    // the old ring (85-140 m around the sub); the planned site replaces the best-of-10 random spot
    this.def = plan.define('whaleshark.shark', { dens: DENS, win: FAST, cap: 2, minD: 85, maxD: 140, test: (site, rng, f) => spotOk(f, site, SP, rng), species: (site, f) => (spotOk(f, site, SP, rngFor(plan.seed, site.sid, 'sp')) ? SP.id : null), clim: SP });
    game.fauna.addGroup(this);
  }
  /** spawn-rate multiplier: time of day, sub profile, species weight */
  rate(ctx) { return (SP.act[ctx.phase] ?? 1) * (PROF[ctx.profile] ?? 1) * (SP.weight / 2) * spawnMul(SP, 'whaleshark'); }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1); const e = this.enc;
    if (e.active) { e.update(dt, sub, ctx); return; }
    if ((e.scan -= dt) > 0) return;
    e.scan = 0.5;
    const site = this.plan.claim(this.def, sub, this.rate(ctx), ctx.field, ctx);
    if (site) { e.spawn(site, sub, ctx); this.plan.follow(site, e, e.shark.pos); }
  }
  collide(pos, vel, radius) { return this.enc.active ? this.enc.shark.hit(pos, vel, radius) : 0; }
  sightings(emit) { if (this.enc.active) this.enc.sights(emit); }
  hideAll() { if (this.enc.active) this.enc.despawn(); }
  /** Test / debug helper: put the whale shark (with `n` riders) `dist` metres from the sub, `yawOff` radians off its heading, over seabed inside the species' depth window. Returns the encounter or null. */
  spawnNear(id = 'whaleshark', dist = 30, n, yawOff = 0, sub = this.game.sub) {
    const e = this.enc, f = this.field; if (e.active) e.despawn();
    const head = Math.atan2(sub.fwd.x, sub.fwd.z), ctx = { field: f, phase: 'day', profile: 'lemon' }, site = this.plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R;
    for (let k = 0; k < 40; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, g = f.heightAt(x, z);
      if (-g >= SP.sMin && -g <= SP.sMax) { site.x = x; site.z = z; e.spawn(site, sub, ctx, n); return e; }
    }
    return null;
  }
}

// Encyclopedia 3D view: the same model, tinted with the in-sea brightness gain
registerModel(SP.id, { geometry: whaleSharkGeometry, tint: new THREE.Color().setScalar(GAIN), kind: 'single' });

export const whaleshark = new WhaleSharkGroup();
export default { name: 'whaleshark', init(game) { whaleshark.init(game); game.whaleshark = whaleshark; } };
