import * as THREE from 'three';
import { mantaGeometry, orcaGeometry, dolphinGeometry } from './creatures.js';
import { narwhalGeometry } from './models/narwhal.js';
import { belugaGeometry, HEAD_PIVOT as BELUGA_NECK } from './models/beluga.js';
import { fishGeometry } from './models/fish.js';
import { sharkGeometry } from './models/shark.js';
import { humpbackGeometry, blueWhaleGeometry } from './models/whale.js';
import { squidGeometry, giantSquidGeometry } from './models/squid.js';
import { makeCreatureMaterial } from './materials.js';
import { enableBend, enableHead, bendInstance, resetBend, arcBend } from './bend.js';
import { bus } from './bus.js';
import { sea } from './sea.js';
import { Breach } from './breach.js';
import { Spouts } from './spout.js';
import { SpawnPlan, FAST } from './spawnplan.js';
import { climateMul } from './climate.js';
import { rngFor } from './rng.js';
import { registerSetting } from './settings.js';
import { drift } from './drift.js';
import { FISH, SHARKS, WHALES, SQUID, GIANT_SQUID, MANTAS, ORCAS, NARWHALS, BELUGAS, DOLPHINS, BESTIARY, pick, bandY, bodyTint, sizeMul, spawnMul, groupMul, allOff, schoolsShare } from './species.js';

// ---- seeded spawning (src/spawnplan.js, src/rng.js): the plan is created by the Fauna constructor; scripted spawns (force*, test poses) draw a debug site from it ----
let PLAN = null;
const SCAN = 0.5;   // seconds between two looks of an empty slot at the planned sites around the sub
/** planned sites per km2 and 10-minute window at spawn rate 1, per spawn source, calibrated by simulation against the timer system this replaced (a sub cruising at 4 m/s for 20 minutes: spawn counts per species, see CONTRIBUTING.md) */
const DENS = { fish: 335, squid: 15.5, shark: 18, whale: 1.35, manta: 4.6, giantsquid: 3.4, dolphin: 4.77, orca: 1.94, 'narwhal.tusk': 1.27, 'narwhal.plain': 1.27, beluga: 1.54 };
/** reef schools sit on reefs: acceptance of a reef-type school site = REEF.base + REEF.k x (reef + rock / 2) at the site (the old best-of-14 search found a reef wherever one was near) */
const REEF = { base: 0.06, k: 3.2 };
/** share of the local water flow (src/drift.js, field.currents) that carries each kind along, added after the animal's own move: open-water schools 0.6, reef schools 0.15, squid schools 0.4 (firefly squid drift: 1), sharks / manta / dolphins / orcas 0.25, giant squid 0.5, whales / narwhals / belugas 0.15 */
const DRIFT = { open: 0.6, reef: 0.15, squid: 0.4, firefly: 1, shark: 0.25, manta: 0.25, giantsquid: 0.5, dolphin: 0.25, orca: 0.25, whale: 0.15, narwhal: 0.15, beluga: 0.15 };
/** the highest natural rate multiplier of a kind (time-of-day activity): the thinning cap of its spawn definition */
const peak = (k) => Math.max(...Object.values(ACTIVITY[k]));
/** the stream that picks the species of a site: apart from the site's own stream, so the plan listing (spawnPlan) and the spawn agree whatever else is drawn */
const spStream = (site) => rngFor(PLAN.seed, site.sid, 'sp');
/** a site for scripted spawns: `dist` m from the sub, `spread` rad either side of its heading, turned away from land shallower than `shallow` m (as the old ring spawns did) */
function ringSite(field, sub, dist, spread, shallow = 0) {
  const s = PLAN.debugSite(), r = s.rng; let a = Math.atan2(sub.fwd.x, sub.fwd.z) + r.R(-spread, spread);
  for (let k = 0; ; k++) { s.x = sub.pos.x + Math.sin(a) * dist; s.z = sub.pos.z + Math.cos(a) * dist; if (k >= 8 || field.heightAt(s.x, s.z) <= -shallow) break; a += 0.78; }
  return s;
}
/** what a school site would be: habitat (reef or open water), the reef acceptance roll and the species by depth, all from the site's species stream */
function swarmRoll(site, field, pool, phase) {
  const rs = spStream(site), g = field.heightAt(site.x, site.z), type = pool === FISH && rs() < 0.5 ? 'reef' : 'open', gate = rs();
  return { type, g, gate, sp: pick(pool, -g - 1.5, (f) => f.habitat === type, (f) => (f.glow ? SQUID_W[phase] || 1 : 1), rs), cg: rs() };   // cg: the climate roll (drawn after the species, so every older draw is unchanged)
}
/** a school site whose species does not live in the climate here is dropped: the climate thins the pool by the picked species' affinity at the site (a seeded roll, so the same site always decides the same way) */
const swarmClimate = (c, site) => !c.sp || c.cg < climateMul(c.sp, site.x, site.z);
const swarmTest = (pool) => (site, rng, field, fauna) => {
  const c = site.cfg = swarmRoll(site, field, pool, fauna.phase);
  if (c.g > -4) return false;   // islands: a school never starts in land
  if (!swarmClimate(c, site)) return false;
  return c.type !== 'reef' || c.gate < REEF.base + REEF.k * (field.reefAt(site.x, site.z) + field.rockAt(site.x, site.z) * 0.5);
};
const swarmSpecies = (pool) => (site, field) => { const c = swarmRoll(site, field, pool, 'day'); return c.g > -4 || !swarmClimate(c, site) ? null : c.sp.id; };
/**
 * Spawn definition of a single animal or pod whose species comes from the seabed depth under its site (sharks, whales, mantas, giant squid, pods): the species is picked from the site's species
 * stream; `land`: the seabed must be deeper than this (islands: never in land); `thin`: also reject a site too shallow for the species picked (`min` + margin, as the old spawn did).
 */
function depthDef(plan, key, list, margin, o) {
  const at = (site, field) => { const g = field.heightAt(site.x, site.z); return g > -(o.land || 0) ? null : pick(list, -g - margin, null, null, spStream(site)); };
  return plan.define(key, { dens: o.dens, win: FAST, cap: o.cap, minD: o.minD, maxD: o.maxD,
    clim: (site, field) => { const sp = at(site, field); return sp ? climateMul(sp, site.x, site.z) : 1; },   // the climate affinity of the species the site would spawn (data/climates.js)
    test: (site, rng, field) => { const sp = at(site, field); return !!sp && (!o.thin || -field.heightAt(site.x, site.z) >= sp.min + margin); },
    species: (site, field) => { const sp = at(site, field); return sp && (!o.thin || -field.heightAt(site.x, site.z) >= sp.min + margin) ? sp.id : null; } });
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// ---- the surface: breaches, porpoising and blows (debug group 'Surface'; the defaults are the shipped behaviour) ----
let breachK = 1, porpoiseK = 1;
registerSetting({ id: 'surface.breach', group: 'Surface', label: 'Breach rate of humpbacks and orcas (x, 0 = none)', type: 'number', min: 0, max: 10, step: 0.1, value: 1, toggle: true, apply: (v) => { breachK = v; } });
registerSetting({ id: 'surface.porpoise', group: 'Surface', label: 'Dolphin porpoising rate (x, 0 = none)', type: 'number', min: 0, max: 10, step: 0.1, value: 1, toggle: true, apply: (v) => { porpoiseK = v; } });
const G = 9.81;
/** bus 'splash' { x, y (waterline), z, power 0..1, dir: 'in' | 'out', vy }: every water crossing of a body (the effects draw it, the audio plays it) */
const splashAt = (x, y, z, power, dir, vy) => bus.emit('splash', { x, y, z, power, dir, vy });
/** the highest y the centre of a body of radius r may have while it stays in the water */
const capY = (x, z, r) => sea.waterline(x, z) - r - 0.08;
/**
 * Game-wide stealth state, driven by src/features/equipment.js: `noise` multiplies how far animals notice the sub (quiet propeller 0.8 / 0.6);
 * `lamp` (0..1) is the glare of white lamps in the dark (0 for red light, lamps off, or daylight).
 */
export const stealth = { noise: 1, lamp: 0, lampC0: 0.3, lampSpan: 0.5 };   // lampC0 / lampSpan: the glare's 'ahead' ramp over the cosine of the angle off the nose (wider for the Headlight Mk II, lamps.js)
/**
 * Krill swarms (groups/crustaceans.js, groups/krill.js) that baleen whales and dolphin pods swim to and feed on: the group refills { n, x, y, z, r } (centre and cloud radius) every frame; `feederNear` returns the index of the
 * nearest swarm within `range` metres (horizontal) of a point, or -1, and leaves its distance in `feeders.d`. A whale or pod that finds one turns toward it, slows down to feed and takes its depth.
 */
export const feeders = { n: 0, x: new Float32Array(4), y: new Float32Array(4), z: new Float32Array(4), r: new Float32Array(4), d: 0 };
export function feederNear(x, z, range = 120) {
  let k = -1, bd = range;
  for (let i = 0; i < feeders.n; i++) { const d = Math.hypot(feeders.x[i] - x, feeders.z[i] - z); if (d < bd) { bd = d; k = i; } }
  feeders.d = bd; return k;
}
/** How alarming the sub is at a given distance: grows steeply with its speed, so a slow approach allows close-ups. 0..1 */
export function alarm(sub, x, y, z, sens = 1) {
  const dx = x - sub.pos.x, dy = y - sub.pos.y, dz = z - sub.pos.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);   // (Math.hypot is ten times slower and this runs for every animal every frame)
  const r = (3 + Math.pow(sub.speed, 1.4) * 3.2) * sens * stealth.noise;
  let f = d < r ? 1 - d / r : 0;
  if (stealth.lamp > 0.01 && d < 15 && d > 0.01) {   // white headlights mildly startle shy animals caught in the beam (within 15 m, ahead of the sub)
    const ahead = clamp(((dx * sub.fwd.x + dy * sub.fwd.y + dz * sub.fwd.z) / d - stealth.lampC0) / stealth.lampSpan, 0, 1);
    f = Math.max(f, 0.4 * stealth.lamp * ahead * (1 - d / 15) * clamp(sens, 0.5, 1.5));
  }
  return f;
}
/**
 * Flexible swim speed: cruise when calm, sprint toward `burst` when scared. Speed changes with finite acceleration
 * (fast up, gentle coast down) and sprinting drains stamina, so a chase ends with the animal tiring back to cruise.
 * With `jerk` (m/s^3) the acceleration itself ramps up and down, so a big animal eases into (and out of) a sprint instead of lurching.
 * Returns the current speed (m/s) and stores it in obj.v.
 */
export function swim(obj, dt, cruise, burst, acc, jerk = Infinity) {
  if (obj.v === undefined) { obj.v = cruise; obj.stam = 1; obj.a = 0; }
  const want = cruise + (burst - cruise) * Math.pow(obj.fear || 0, 0.7) * (0.25 + 0.75 * obj.stam);
  const dv = want - obj.v;
  if (jerk === Infinity) obj.v += dv > 0 ? Math.min(dv, acc * dt) : Math.max(dv, -acc * 0.35 * dt);
  else {
    const wantA = clamp(dv * 1.2, -acc * 0.35, acc), step = jerk * dt;
    obj.a = (obj.a ?? 0) + clamp(wantA - (obj.a ?? 0), -step, step);
    obj.v += obj.a * dt;
  }
  const sprint = clamp((obj.v - cruise * 1.25) / Math.max(0.1, burst - cruise), 0, 1);
  obj.stam = clamp(obj.stam - sprint * 0.11 * dt + (sprint === 0 ? 0.06 * dt : 0), 0, 1);
  return obj.v;
}
/** Exponential ease of a value toward a target (rate in 1/s). */
const easeTo = (cur, target, dt, rate) => cur + (target - cur) * (1 - Math.exp(-dt * rate));
/** Activity by time of day: >1 means seen more often. */
const ACTIVITY = {
  shark:      { night: 1.8, dawn: 1.6, morning: 1, day: 0.7, evening: 1.6 },
  whale:      { night: 0.8, dawn: 1, morning: 1.1, day: 1.1, evening: 1 },
  manta:      { night: 0.4, dawn: 0.8, morning: 1.3, day: 1.4, evening: 0.9 },
  giantsquid: { night: 2.5, dawn: 1.2, morning: 0.5, day: 0.4, evening: 1.3 },
  dolphin:    { night: 0.3, dawn: 0.9, morning: 1.5, day: 1.3, evening: 1 },
  orca:       { night: 0.8, dawn: 1.1, morning: 1, day: 1, evening: 1.2 },
  narwhal:    { night: 0.8, dawn: 1.1, morning: 1, day: 1, evening: 1.1 },
  beluga:     { night: 0.7, dawn: 1.1, morning: 1.1, day: 1, evening: 1.1 },
};
// spawn controls (debug menu): kind -> species group; shark / whale are pools (off when every species of the pool is off); exactly 1 by default
const KIND_GROUP = { dolphin: 'pods', orca: 'pods', narwhal: 'pods', beluga: 'pods', manta: 'big', giantsquid: 'big' };
const KIND_SP = {};
const kindMul = (k) => {
  const g = KIND_GROUP[k];
  if (g) return spawnMul(KIND_SP[k] ||= BESTIARY.find((s) => s.id === k), g);
  return k === 'shark' ? (allOff(SHARKS) ? 0 : groupMul('big')) : k === 'whale' ? (allOff(WHALES) ? 0 : groupMul('big')) : 1;
};
// share of the fish-school pool that is out and about (reef fish hide in the coral at night); squid come up at night
const FISH_OUT = { night: 0.5, dawn: 0.8, morning: 1, day: 1, evening: 0.85 };
const SQUID_OUT = { night: 2, dawn: 2, morning: 1, day: 1, evening: 2 };
const SQUID_W = { night: 4, dawn: 2, morning: 0.6, day: 0.5, evening: 2 };   // firefly squid weight multiplier
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

const pickCount = (rng) => {
  const r = rng(), R = rng.R;
  if (r < 0.22) return Math.floor(R(6, 16));
  if (r < 0.58) return Math.floor(R(20, 48));
  if (r < 0.86) return Math.floor(R(55, 110));
  return Math.floor(R(120, 220));
};
const CAP = 220;
const DEFAULT_BIOME = { reef: 0, open: 1, deep: 0, vent: 0, magma: 0, cave: 0, trench: 0 };
// whale body as spheres along the spine: [z, radius] in units of body length (nose = +0.5)
const SPINE = [0.36, 0.1, 0.22, 0.14, 0.05, 0.15, -0.12, 0.13, -0.27, 0.085, -0.38, 0.05];

class Swarm {
  /** geo: initial geometry; geos: optional Map shape -> shared geometry, swapped in on spawn according to the species' `shape` (never disposed here) */
  constructor(scene, geo, pool = FISH, geos = null) {
    this.pool = pool; this.geos = geos;
    this.mat = makeCreatureMaterial({ amp: pool === FISH ? 0.14 : 0.1, freq: 14, wave: 5 });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, CAP);
    this.mesh.frustumCulled = false; this.mesh.count = 0;
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    scene.add(this.mesh);
    this.P = new Float32Array(CAP * 3); this.V = new Float32Array(CAP * 3); this.D = new Float32Array(CAP * 3);
    this.O = new Float32Array(CAP * 3); this.W = new Float32Array(CAP); this.PH = new Float32Array(CAP); this.SZ = new Float32Array(CAP);
    this.FL = new Float32Array(CAP); // per-fish ground floor cache
    this.active = false; this.t = 0; this.n = 0;
    this.c = new THREE.Vector3(); this.vc = new THREE.Vector3();
    this.yaw = 0; this.speed = 1; this.spread = 1; this.fear = 0; this.seedP = [0, 0, 0, 0]; this.scan = 0; this.rng = null; this.sid = '';
  }
  bandY(y, ground) { return bandY(this.sp, y, ground, 1.5); }
  /** the school of a planned site (`site.rng` is its stream, `site.cfg` the roll the site test made); scripted spawns pass a debug site */
  spawn(field, sub, site = ringSite(field, sub, 115, 2.2, 4)) {
    const rng = this.rng = site.rng, R = rng.R; this.sid = site.sid;
    const cfg = site.cfg || swarmRoll(site, field, this.pool, this.phase); site.cfg = null;
    this.n = pickCount(rng);
    this.type = cfg.type;
    const g = cfg.g, sp = this.sp = cfg.sp;
    this.drift = this.pool === SQUID ? (sp.glow ? DRIFT.firefly : DRIFT.squid) : (this.type === 'open' ? DRIFT.open : DRIFT.reef);   // share of the water flow that carries the school
    if (sp.count) this.n = Math.floor(R(sp.count[0], sp.count[1]));
    const sg = this.geos && this.geos.get(sp.shape); if (sg && this.mesh.geometry !== sg) this.mesh.geometry = sg;
    this.mat.emissive.set(sp.glow ? sp.colors[0] : 0x000000).multiplyScalar(sp.glow ? 0.45 : 0);
    this.size = (this.n > 100 ? 0.75 : 1) * R(sp.size[0], sp.size[1]);
    const szK = sizeMul(sp);   // debug size multiplier: scales every member (photo length, hit and frame estimates read SZ)
    this.radius = clamp(1.5 + Math.cbrt(this.n) * R(0.9, 1.6) * (0.6 + this.size), 2, 13);
    this.speed = this.type === 'open' ? R(1.8, 4.2) * (0.7 + this.size) : R(0.3, 0.9);
    this.alt = this.type === 'open' ? R(4, 38) : R(1.5, 6);
    this.t = R(0, 100);
    this.seedP = [R(0, 6), R(0, 6), R(0, 6), R(0, 6)];
    const rainbow = !sp.colors;
    const c1 = new THREE.Color(rainbow ? '#fff' : sp.colors[0]), c2 = new THREE.Color(rainbow ? '#fff' : sp.colors[sp.colors.length - 1]), c = new THREE.Color();
    for (let i = 0; i < this.n; i++) {
      const j = i * 3;
      // uniform in unit ball
      let x, y, z; do { x = R(-1, 1); y = R(-1, 1); z = R(-1, 1); } while (x * x + y * y + z * z > 1);
      this.O[j] = x; this.O[j + 1] = y; this.O[j + 2] = z;
      this.W[i] = R(0.25, 0.8) * rng.sign();
      this.PH[i] = R(0, 6.28); this.SZ[i] = this.size * R(0.8, 1.2) * szK;
      if (rainbow) c.setHSL(rng(), 0.8, 0.55); else c.copy(c1).lerp(c2, rng()).multiplyScalar(R(0.85, 1.1));
      this.mesh.instanceColor.setXYZ(i, c.r, c.g, c.b);
    }
    this.mesh.instanceColor.needsUpdate = true;
    this.mat.userData.u.uFreq.value = (6 + this.speed * 2.2) / (0.5 + this.size) * (this.pool === FISH ? 1 : 0.35);
    this.c.set(site.x, this.bandY(g + this.alt, g), site.z);
    this.home = this.c.clone();
    this.yaw = R(0, 6.28);
    for (let i = 0; i < this.n; i++) { // start inside the blob
      const j = i * 3;
      this.P[j] = this.c.x + this.O[j] * this.radius; this.P[j + 1] = this.c.y + this.O[j + 1] * this.radius * 0.5; this.P[j + 2] = this.c.z + this.O[j + 2] * this.radius;
      this.V[j] = 0; this.V[j + 1] = 0; this.V[j + 2] = 0;
      this.D[j] = Math.sin(this.yaw); this.D[j + 1] = 0; this.D[j + 2] = Math.cos(this.yaw);
      this.FL[i] = -1e9;
    }
    this.fear = 0; this.spread = 1;
    this.mesh.count = this.n; this.active = true;
  }
  update(dt, frame, field, sub, threats) {
    this.t += dt; const t = this.t, sp = this.seedP;
    // --- fear from threats ---
    let fx = 0, fz = 0, f = 0;
    for (const th of threats) {
      const dx = this.c.x - th.x, dy = this.c.y - th.y, dz = this.c.z - th.z, d = Math.hypot(dx, dy, dz);
      const reach = th.r + this.radius;
      if (d < reach) { const k = 1 - d / reach; if (k > f) f = k; fx += dx / (d + 0.1) * k; fz += dz / (d + 0.1) * k; }
    }
    this.fear += (f - this.fear) * (1 - Math.exp(-dt * (f > this.fear ? 4 : 0.6)));
    this.spread += ((1 + this.fear * 1.4) - this.spread) * (1 - Math.exp(-dt * 2));
    const boost = 1 + this.fear * 1.8;

    // --- center motion ---
    if (this.type === 'open') {
      let yawRate = 0.14 * Math.sin(t * 0.13 + sp[0]) + 0.09 * Math.sin(t * 0.31 + sp[1]);
      if (this.fear > 0.05) yawRate += clamp(angDiff(this.yaw, Math.atan2(fx, fz)), -1, 1) * 1.6 * this.fear;
      this.yaw += yawRate * dt;
      const s = this.speed * boost;
      const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
      this.vc.x = ax * s; this.vc.z = az * s;
      const gA = field.heightAt(this.c.x + ax * 14, this.c.z + az * 14);
      if (gA > -5) this.yaw += dt * 1.4;   // islands: a school turns away from a shore
      const wantY = this.bandY(Math.max(gA + this.alt + Math.sin(t * 0.07 + sp[2]) * 4, gA + 3), gA);
      this.vc.y += ((wantY - this.c.y) * 0.4 - this.vc.y) * (1 - Math.exp(-dt * 1.5));
      this.c.addScaledVector(this.vc, dt);
    } else {
      const tx = this.home.x + Math.sin(t * 0.06 + sp[0]) * 7 + fx * 8 * this.fear, tz = this.home.z + Math.cos(t * 0.05 + sp[1]) * 7 + fz * 8 * this.fear;
      const gT = field.heightAt(tx, tz), ty = this.bandY(gT + this.alt + Math.sin(t * 0.09 + sp[2]) * 1.5, gT);
      const k = 1 - Math.exp(-dt * 0.6);
      this.vc.set((tx - this.c.x) * 0.6, (ty - this.c.y) * 0.6, (tz - this.c.z) * 0.6);
      this.c.x += (tx - this.c.x) * k * (1 + this.fear * 3); this.c.y += (ty - this.c.y) * k; this.c.z += (tz - this.c.z) * k * (1 + this.fear * 3);
      this.yaw = Math.atan2(this.vc.x, this.vc.z) || this.yaw;
    }
    // --- carried by the water: the centre once, every member by the same step (the formation is kept; its own motion and decisions are untouched) ---
    { const cx0 = this.c.x, cz0 = this.c.z; drift.carry(this.c, this.drift, dt);
      const ddx = this.c.x - cx0, ddz = this.c.z - cz0;
      if (ddx !== 0 || ddz !== 0) for (let i = 0; i < this.n; i++) { this.P[i * 3] += ddx; this.P[i * 3 + 2] += ddz; } }

    // --- fish ---
    const open = this.type === 'open';
    const R0 = this.radius * this.spread;
    const sx = open ? 0.75 : 1, sy = open ? 0.45 : 0.6, sz = open ? 1.6 : 1;
    const ca = Math.cos(this.yaw), sa = Math.sin(this.yaw);
    const mill = open ? 0 : t * 0.12;
    const cm = Math.cos(mill), sm = Math.sin(mill);
    const maxSp = (open ? this.speed * 1.5 + 1.5 : 1.8 + this.n * 0.004) * boost;
    const arr = this.mesh.instanceMatrix.array;
    const dartR = 1.2 + Math.pow(sub.speed, 1.3) * 1.4, dartK = 1.5 + sub.speed * 2.2;
    const kd = 1 - Math.exp(-dt * (3 + this.fear * 4)), kdir = 1 - Math.exp(-dt * 6);
    const spr = open ? this.spread : this.spread;
    for (let i = 0; i < this.n; i++) {
      const j = i * 3, a = t * this.W[i] + this.PH[i];
      let ox = (this.O[j] + 0.3 * Math.sin(a)) * sx, oy = (this.O[j + 1] + 0.25 * Math.sin(a * 1.3 + 1)) * sy, oz = (this.O[j + 2] + 0.3 * Math.cos(a * 0.9)) * sz;
      if (!open) { const rx = ox * cm - oz * sm, rz = ox * sm + oz * cm; ox = rx; oz = rz; }
      ox *= R0; oy *= R0; oz *= R0;
      // heading frame: right = (ca,0,-sa), forward = (sa,0,ca)
      const tx = this.c.x + ox * ca + oz * sa, tz = this.c.z - ox * sa + oz * ca, ty = this.c.y + oy;
      let vx = this.vc.x + (tx - this.P[j]) * 1.7, vy = this.vc.y + (ty - this.P[j + 1]) * 1.7, vz = this.vc.z + (tz - this.P[j + 2]) * 1.7;
      // individual fish dart away from a sub that comes at them quickly (scuttle); a slow sub can drift right up to them
      const qx = this.P[j] - sub.pos.x, qy = this.P[j + 1] - sub.pos.y, qz = this.P[j + 2] - sub.pos.z, q2 = qx * qx + qy * qy + qz * qz;
      let lim = maxSp;
      if (q2 < dartR * dartR) {
        const q = Math.sqrt(q2) || 0.01, push = (1 - q / dartR) * dartK;
        vx += qx / q * push; vy += qy / q * push * 0.6; vz += qz / q * push; lim += push;
      }
      const vm = Math.hypot(vx, vy, vz);
      if (vm > lim) { const s = lim / vm; vx *= s; vy *= s; vz *= s; }
      this.V[j] += (vx - this.V[j]) * kd; this.V[j + 1] += (vy - this.V[j + 1]) * kd; this.V[j + 2] += (vz - this.V[j + 2]) * kd;
      this.P[j] += this.V[j] * dt; this.P[j + 1] += this.V[j + 1] * dt; this.P[j + 2] += this.V[j + 2] * dt;
      if ((i + frame) % 8 === 0) this.FL[i] = field.heightAt(this.P[j], this.P[j + 2]) + 0.5;
      const dmax = -this.sp.max; if (this.P[j + 1] < dmax) { this.P[j + 1] = dmax; if (this.V[j + 1] < 0) this.V[j + 1] = 0; }
      if (this.P[j + 1] < this.FL[i]) { this.P[j + 1] = this.FL[i]; if (this.V[j + 1] < 0) this.V[j + 1] = 0; }
      const top = -Math.max(2, this.sp.min); if (this.P[j + 1] > top) this.P[j + 1] = top;
      // direction
      const sm2 = Math.hypot(this.V[j], this.V[j + 1], this.V[j + 2]);
      if (sm2 > 0.08) {
        this.D[j] += (this.V[j] / sm2 - this.D[j]) * kdir; this.D[j + 1] += (this.V[j + 1] / sm2 - this.D[j + 1]) * kdir; this.D[j + 2] += (this.V[j + 2] / sm2 - this.D[j + 2]) * kdir;
      }
      let dx = this.D[j], dy = this.D[j + 1], dz = this.D[j + 2];
      const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      // right = up x forward
      let rx = dz, rz = -dx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
      const ux = dy * rz, uy = dz * rx - dx * rz, uz = -dy * rx; // forward x right
      const s = this.SZ[i], m = i * 16;
      arr[m] = rx * s; arr[m + 1] = 0; arr[m + 2] = rz * s; arr[m + 3] = 0;
      arr[m + 4] = ux * s; arr[m + 5] = uy * s; arr[m + 6] = uz * s; arr[m + 7] = 0;
      arr[m + 8] = dx * s; arr[m + 9] = dy * s; arr[m + 10] = dz * s; arr[m + 11] = 0;
      arr[m + 12] = this.P[j]; arr[m + 13] = this.P[j + 1]; arr[m + 14] = this.P[j + 2]; arr[m + 15] = 1;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  hide() { this.active = false; this.mesh.count = 0; }
}

class Big {
  constructor(scene, geo, opts) {
    this.opts = opts;
    this.mat = makeCreatureMaterial(opts.mat);
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false;
    this.mesh.rotation.order = 'YXZ';
    scene.add(this.mesh);
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.speed = 0; this.active = false;
    this.t = 0; this.scan = 0; this.rng = null; this.sid = '';
  }
  /**
   * A long body does not turn like a plank: the tail trails along the arc (sideways with the yaw rate, up / down with the pitch rate), lagging a
   * little behind the head (creature shader uBend, enabled with mat.bend). `k` scales it, `cap` = [max sideways, max vertical] in body lengths.
   */
  /** lay the body on the arc of its path (bend.js arcBend); pitch0: the pitch before this frame's change */
  bendBody(dt, spd, pitch0, cap) { arcBend(this.mat.userData.u.uBend.value, dt, this.yawRate, (this.pitch - pitch0) / Math.max(dt, 1e-3), spd, this.len || 1, cap); }
  place() {
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.set(-this.pitch, this.yaw, this.roll);
  }
  despawn() { this.active = false; this.mesh.visible = false; this.fear = 0; this.v = undefined; const u = this.mat.userData.u; if (u && u.uBend) u.uBend.value.set(0, 0); }
  bandY(y, ground, margin) { return bandY(this.sp, y, ground, margin); }
  /** smoothed fear of the sub; returns the bearing pointing away from it */
  scare(sub, dt, sens) {
    const f = alarm(sub, this.pos.x, this.pos.y, this.pos.z, sens);
    this.fear = (this.fear || 0) + (f - (this.fear || 0)) * (1 - Math.exp(-dt * (f > (this.fear || 0) ? 3 : 0.4)));
    return Math.atan2(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z);
  }
  /** highest seabed under the next few lookahead points (hills ahead must be cleared early) */
  aheadGround(field, ax, az, dists) {
    let m = field.heightAt(this.pos.x, this.pos.z);
    for (const d of dists) m = Math.max(m, field.heightAt(this.pos.x + ax * d, this.pos.z + az * d));
    return m;
  }
  /** hard floor: never let the body intersect the seabed, whatever the steering does */
  groundGuard(field, clear) {
    const g = field.heightAt(this.pos.x, this.pos.z) + clear;
    if (this.pos.y < g) this.pos.y = g;
  }
}

class Shark extends Big {
  /** geos: { [species id]: geometry } — each species has its own markings */
  constructor(scene, geos) {
    super(scene, Object.values(geos)[0], { mat: { amp: 0.075, freq: 5, wave: 5, bend: true } });
    this.geos = geos;
  }
  spawn(field, sub, site = ringSite(field, sub, 115, 2.4, 8)) {
    const rng = this.rng = site.rng, R = rng.R; this.sid = site.sid;
    const px = site.x, pz = site.z, g = field.heightAt(px, pz), a = Math.atan2(px - sub.pos.x, pz - sub.pos.z);   // a: the bearing from the sub (the shark heads back across its path)
    const sp = this.sp = pick(SHARKS, -g - 4, null, null, spStream(site));
    this.mesh.geometry = this.geos[sp.id] || this.mesh.geometry;
    this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(this.len);
    bodyTint(sp, this.mat.color, 0.15, rng);
    this.speed = R(2.6, 4); this.curious = rng() < 0.5; this.cur = this.curious ? R(25, 50) : 0; this.t = R(0, 50); this.side = rng.sign();
    this.pos.set(px, this.bandY(g + R(5, 22), g, 4), pz);
    this.yaw = a + Math.PI + R(-0.8, 0.8); this.yawRate = 0; this.pitch = 0;
    this.active = true; this.mesh.visible = true; this.place();
  }
  update(dt, field, sub) {
    this.t += dt; const t = this.t;
    let wantYaw = this.yaw + (0.2 * Math.sin(t * 0.11) + 0.12 * Math.sin(t * 0.29 + 1)) * 4;
    const dx = sub.pos.x - this.pos.x, dz = sub.pos.z - this.pos.z, dist = Math.hypot(dx, dz);
    if (this.cur > 0) {
      this.cur -= dt;
      const bearing = Math.atan2(dx, dz), off = THREE.MathUtils.lerp(0.05, 1.45, clamp(1 - (dist - 9) / 16, 0, 1));
      wantYaw = bearing + this.side * off;
    } else if (dist < 70 && this.rng() < dt * 0.01) this.cur = this.rng.R(25, 50);
    const away = this.scare(sub, dt, 1.1);
    if (this.fear > 0.05) { this.cur = 0; wantYaw = away; }
    const target = clamp(angDiff(this.yaw, wantYaw), -1, 1) * (0.35 + this.fear * 0.3);   // a sprinting shark arcs away at <= ~0.65 rad/s, with a limited turn acceleration
    this.yawRate += clamp((target - this.yawRate) * (1 - Math.exp(-dt * 0.8)), -0.4 * dt, 0.4 * dt);
    this.yaw += this.yawRate * dt;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
    const gA = this.aheadGround(field, ax, az, [6, 12, 22, 34]);
    const wantY = this.bandY(Math.max(gA + 8 + Math.sin(t * 0.05) * 6, gA + 4), gA, 4);
    const dy = clamp((wantY - this.pos.y) * 0.2, -1.2, 2.5);
    const spd = swim(this, dt, this.speed, 9, 2.8, 3.2);   // reef sharks sprint to ~9 m/s over ~2-3 s, easing in
    const pitch0 = this.pitch;
    this.pitch += (clamp(dy / Math.max(1, spd), -0.4, 0.7) - this.pitch) * (1 - Math.exp(-dt * 1.6));
    this.bendBody(dt, spd, pitch0, [0.9, 0.6]);
    const cp = Math.cos(this.pitch);
    this.pos.x += ax * cp * spd * dt; this.pos.z += az * cp * spd * dt; this.pos.y += Math.sin(this.pitch) * spd * dt;
    drift.carry(this.pos, DRIFT.shark, dt);
    this.groundGuard(field, this.len * 0.2 + 0.6);
    this.roll += (-this.yawRate * 1.3 - this.roll) * (1 - Math.exp(-dt * 2));
    this.fq = easeTo(this.fq ?? 2.6, Math.min(5.5, 2.6 + spd * 0.35), dt, 1.5);   // tail beats faster when sprinting (eased, a plausible ~1 Hz)
    this.mat.userData.u.uFreq.value = this.fq;
    this.place();
    if (Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z) > 190) this.despawn();
  }
}

class Whale extends Big {
  constructor(scene, geos) {
    const geo = Object.values(geos)[0];
    super(scene, geo, { mat: { amp: 0.06, freq: 1.5, wave: 2.6, axis: [0, 1, 0], bend: true, from: 0 } });
    this.geos = geos;
    this.calfMesh = new THREE.Mesh(geo, makeCreatureMaterial({ amp: 0.08, freq: 2.2, wave: 2.6, axis: [0, 1, 0], from: 0 }));
    this.calfMesh.frustumCulled = false; this.calfMesh.visible = false; this.calfMesh.rotation.order = 'YXZ';
    scene.add(this.calfMesh); this.calfPos = new THREE.Vector3(); this.hasCalf = false;
    // surface life (see breach.js, spout.js): breaching / leaping are true while the body is out of the water (the photo scorer reads them); bState 0 idle, 1 diving deep for a breach, 2 the scripted arc
    this.breaching = false; this.leaping = false; this.br = new Breach(); this.bState = 0; this.bPlan = -1; this.bD = 17; this.bClock = 0; this.bT = 0;
    this.surf = 0; this.blowT = 30; this.blowGap = 0; this.nBlow = 0; this.nWant = 3; this.fx = null;
  }
  /** id: force a species ('humpback' | 'blue'), else the species the planned site picks by depth; `site`: a planned site (scripted spawns: a debug site 150 m ahead) */
  spawn(field, sub, id, site = ringSite(field, sub, 150, 1.6, 14)) {
    const rng = this.rng = site.rng, R = rng.R; this.sid = site.sid;
    const a = Math.atan2(site.x - sub.pos.x, site.z - sub.pos.z);   // the bearing from the sub
    this.pos.set(site.x, 0, site.z);
    const g0 = field.heightAt(site.x, site.z);
    const sp = this.sp = (id && WHALES.find((w) => w.id === id)) || pick(WHALES, -g0 - 12, null, null, spStream(site));
    this.mesh.geometry = this.calfMesh.geometry = this.geos[sp.id] || this.mesh.geometry;
    this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(this.len);
    bodyTint(sp, this.mat.color, 0.1, rng); this.calfMesh.material.color.copy(this.mat.color).multiplyScalar(1.05);
    this.speed = R(2.4, 3.2); this.t = R(0, 50);
    // aim to pass 25-45 units from the sub
    const lat = R(25, 45) * rng.sign();
    const tx = sub.pos.x + Math.cos(a) * lat, tz = sub.pos.z - Math.sin(a) * lat;
    this.yaw = Math.atan2(tx - this.pos.x, tz - this.pos.z); this.yawRate = 0;
    this.pos.y = this.bandY(sub.pos.y + R(-6, 10), g0, 12);
    this.pitch = 0; this.roll = 0; this.active = true; this.mesh.visible = true;
    this.hasCalf = rng() < 0.5;
    if (this.hasCalf) { this.calfMesh.scale.setScalar(this.len * 0.4); this.calfMesh.visible = true; this.calfPos.copy(this.pos); this.calfPos.x -= 8; }
    this.breaching = this.leaping = false; this.bState = 0; this.surf = 0; this.br.phase = 0; this.bClock = 0;
    this.bPlan = sp.breach === 'full' && rng() < Math.min(1, 0.25 * breachK) ? R(25, 80) : -1; this.bD = R(15, 20);   // rare: about one humpback in four breaches, once
    this.blowT = R(12, 45); this.nBlow = 0;
    this.place();
  }
  update(dt, field, sub) {
    this.t += dt; const t = this.t; this.bClock += dt;
    if (this.bState === 2) { this.breachStep(dt, field, sub); return; }
    const away = this.scare(sub, dt, 1.4);
    // a startled whale swings away in a slow, banked arc: the turn rate is eased in (and capped at ~0.2 rad/s), never snapped
    let tw = 0.03 * Math.sin(t * 0.04) + 0.02 * Math.sin(t * 0.11) + clamp(angDiff(this.yaw, away), -1, 1) * 0.2 * this.fear, feedK = 1, feedY = NaN;
    if (feeders.n && this.fear < 0.25 && this.bState === 0 && !this.surf) {   // a krill swarm within 120 m: turn to it, slow down to feed, take its depth
      const k = feederNear(this.pos.x, this.pos.z, 120);
      if (k >= 0) { tw += clamp(angDiff(this.yaw, Math.atan2(feeders.x[k] - this.pos.x, feeders.z[k] - this.pos.z)), -1, 1) * 0.14; feedK = 0.35 + 0.65 * clamp((feeders.d - feeders.r[k]) / 70, 0, 1); feedY = feeders.y[k]; }
    }
    this.yawRate += (tw - this.yawRate) * (1 - Math.exp(-dt * 0.7));
    const ppx = this.pos.x, ppy = this.pos.y, ppz = this.pos.z;
    this.yaw += this.yawRate * dt;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
    const gA = this.aheadGround(field, ax, az, [15, 30, 50, 80]);
    let wantY = this.bandY(Math.max(gA + 14, feedY === feedY ? feedY : this.pos.y + Math.sin(t * 0.08) * 2), gA, 12);
    const spd = swim(this, dt, this.speed * feedK, this.speed * 1.4, 0.3, 0.2);   // whales cannot outrun the sub, they just lumber away
    const wl = sea.waterline(this.pos.x, this.pos.z), dSub = Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z);
    // a rare breach: a humpback that was picked for one first dives to 15-20 m (if the seabed allows), then rises on the script of breach.js
    if (this.bState === 0 && this.bPlan > 0 && this.bClock > this.bPlan && dSub > 50 && dSub < 150 && this.surf === 0) {
      if (wl - Math.max(wl - this.bD, gA + this.len * 0.2 + 2) >= 9) { this.bState = 1; this.bT = 0; } else this.bPlan = -1;
    }
    if (this.bState === 1) {
      this.bT += dt; const tY = Math.max(wl - this.bD, gA + this.len * 0.2 + 2); wantY = tY;
      if (this.pos.y <= tY + 1.5) { this.br.start(this.rng, this.pos.x, this.pos.y, this.pos.z, this.yaw, this.len, Math.max(8, wl - this.pos.y), spd); this.bState = 2; this.yawRate = 0; this.place(); return; }
      if (this.bT > 60) { this.bState = 0; this.bPlan = -1; }
    } else if (this.surf) {   // up for air: the back awash, a few blows, then down again
      wantY = wl - this.len * 0.1;
      if (this.fear > 0.5) { this.surf = 0; this.blowT = this.rng.R(25, 50); }
      else if (Math.abs(this.pos.y - wantY) < Math.max(0.7, this.len * 0.06) && (this.blowGap -= dt) <= 0) {
        if (this.fx) this.fx.emit(this.pos.x + ax * this.len * 0.27, this.pos.z + az * this.len * 0.27, this.len, ax * spd * 0.3, az * spd * 0.3);
        this.blowGap = this.rng.R(1.8, 2.6);
        if (++this.nBlow >= this.nWant) { this.surf = 0; this.blowT = this.rng.R(40, 90); }
      }
    } else if ((this.blowT -= dt) <= 0 && dSub < 170 && this.bState === 0) { this.surf = 1; this.nBlow = 0; this.blowGap = 0.5; this.nWant = 3 + Math.floor(this.rng() * 3); }
    const dy = clamp((wantY - this.pos.y) * 0.12, -0.8, 1.4);
    const pitch0 = this.pitch;
    this.pitch += (clamp(dy / Math.max(1, spd), -0.2, 0.35) + Math.sin(t * 0.25) * 0.04 - this.pitch) * (1 - Math.exp(-dt * 0.9));
    this.bendBody(dt, spd, pitch0, [0.6, 0.4]);   // a long, stiff body
    const cp = Math.cos(this.pitch);
    this.pos.x += ax * cp * spd * dt; this.pos.z += az * cp * spd * dt; this.pos.y += Math.sin(this.pitch) * spd * dt;
    drift.carry(this.pos, DRIFT.whale, dt);   // the calf rides along with its mother's step (calfStep); the breach script (bState 2) owns the position while it runs
    if (this.surf && Math.abs(wantY - this.pos.y) < 1.5) this.pos.y += (wantY - this.pos.y) * (1 - Math.exp(-dt * 2.5));   // at the surface it rides the swell
    this.groundGuard(field, this.len * 0.18 + 1);
    this.roll += (Math.sin(t * 0.2) * 0.05 - this.yawRate * 0.8 - this.roll) * (1 - Math.exp(-dt * 1.5));
    this.fq = easeTo(this.fq ?? 1.4, Math.min(1.6, 0.9 + spd * 0.18), dt, 1);   // flukes beat ~0.25 Hz, only a little faster in a bolt
    this.mat.userData.u.uFreq.value = this.fq; this.calfMesh.material.userData.u.uFreq.value = Math.min(2.4, 1.5 + spd * 0.22);
    this.place();
    this.calfStep(dt, field, ppx, ppy, ppz);
    const d = Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z);
    if (d > 240 || (d > 170 && this.t > 30 && this.pos.distanceTo(sub.pos) > this.lastD && this.lastD)) this.despawn();
    this.lastD = this.pos.distanceTo(sub.pos);
  }
  /** the scripted breach: the pose comes from breach.js, the calf keeps to the surface below its mother */
  breachStep(dt, field, sub) {
    const b = this.br, ppx = this.pos.x, ppy = this.pos.y, ppz = this.pos.z, pitch0 = this.pitch;
    b.step(dt);
    this.pos.set(b.x, b.y, b.z); this.pitch = b.pitch; this.roll = b.roll; this.v = Math.max(1, b.vh);
    this.breaching = b.out; this.bendBody(dt, Math.max(1, b.vh), pitch0, [0.6, 0.4]);
    this.place(); this.calfStep(dt, field, ppx, ppy, ppz);
    if (b.phase === 0) { this.bState = 0; this.bPlan = -1; this.breaching = false; this.v = this.speed; this.blowT = this.rng.R(15, 35); this.surf = 0; this.lastD = this.pos.distanceTo(sub.pos); }
  }
  /** the calf rides along with its mother, drifts to its slot beside and below her, never touches the seabed and stays under the waterline */
  calfStep(dt, field, ppx, ppy, ppz) {
    if (!this.hasCalf) return;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw), rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const tx = this.pos.x + rx * this.len * 0.28 - ax * this.len * 0.12, ty = this.pos.y - this.len * 0.22, tz = this.pos.z + rz * this.len * 0.28 - az * this.len * 0.12;
    const k = 1 - Math.exp(-dt * 0.9);
    this.calfPos.x += this.pos.x - ppx; this.calfPos.y += this.pos.y - ppy; this.calfPos.z += this.pos.z - ppz;   // rides along with the mother, then drifts to its slot
    this.calfPos.x += (tx - this.calfPos.x) * k; this.calfPos.y += (ty - this.calfPos.y) * k; this.calfPos.z += (tz - this.calfPos.z) * k;
    const cg = field.heightAt(this.calfPos.x, this.calfPos.z) + this.len * 0.4 * 0.2 + 0.8; if (this.calfPos.y < cg) this.calfPos.y = cg;
    const cap = capY(this.calfPos.x, this.calfPos.z, this.len * 0.4 * 0.1); if (this.calfPos.y > cap) this.calfPos.y = cap;
    this.calfMesh.position.copy(this.calfPos); this.calfMesh.rotation.set(-this.pitch, this.yaw, this.roll * 1.5);
  }
  /** scripted shots / tests (game.whales.breachNow): a whale `ahead` m in front of the sub and `lat` m to the side at 15-20 m depth, heading across the sub's path, about to breach */
  forceBreach(field, sub, id = 'humpback', ahead = 55, lat = 22) {
    this.despawn(); this.spawn(field, sub, id);
    const hx = Math.sin(sub.yaw), hz = Math.cos(sub.yaw), x = sub.pos.x + hx * ahead + hz * lat, z = sub.pos.z + hz * ahead - hx * lat, wl = sea.waterline(x, z), g = field.heightAt(x, z);
    this.pos.set(x, wl - Math.max(8, Math.min(this.rng.R(15, 20), -g - this.len * 0.2 - 3)), z);
    this.yaw = sub.yaw + (lat > 0 ? -1 : 1) * 1.45; this.yawRate = 0; this.fear = 0; this.hasCalf = false; this.calfMesh.visible = false;
    this.br.start(this.rng, this.pos.x, this.pos.y, this.pos.z, this.yaw, this.len, wl - this.pos.y, this.speed); this.bState = 2; this.bPlan = -1; this.t = 31;
    this.place(); return this;
  }
  /** scripted shots / tests: a whale at the surface in front of the sub, about to blow */
  forceBlow(field, sub, id = 'humpback', ahead = 40, lat = 18) {
    this.despawn(); this.spawn(field, sub, id);
    const hx = Math.sin(sub.yaw), hz = Math.cos(sub.yaw), x = sub.pos.x + hx * ahead + hz * lat, z = sub.pos.z + hz * ahead - hx * lat;
    this.pos.set(x, sea.waterline(x, z) - this.len * 0.1, z); this.yaw = sub.yaw + (lat > 0 ? -1 : 1) * 1.45; this.yawRate = 0; this.fear = 0; this.bPlan = -1;
    this.surf = 1; this.nBlow = 0; this.blowGap = 0.3; this.nWant = 5; this.t = 31; this.place(); return this;
  }
  despawn() { super.despawn(); this.calfMesh.visible = false; this.lastD = 0; this.breaching = false; this.bState = 0; this.surf = 0; this.br.phase = 0; }
}

/** Single large solitary swimmer (manta, giant squid): wanders inside its depth band, clears hills ahead, never enters the seabed. */
class Cruiser extends Big {
  constructor(scene, geo, list, o) {
    super(scene, geo, { mat: o.mat });
    this.list = list; this.o = o;
    this.drift = DRIFT[o.kind];
  }
  spawn(field, sub, site = ringSite(field, sub, 115, 2, 2)) {
    const o = this.o, rng = this.rng = site.rng, R = rng.R; this.sid = site.sid;
    const px = site.x, pz = site.z, g = field.heightAt(px, pz), a = Math.atan2(px - sub.pos.x, pz - sub.pos.z);   // a: the bearing from the sub
    const sp = pick(this.list, -g - o.margin, null, null, spStream(site));
    if (-g < sp.min + o.margin) return;   // too shallow here (scripted spawns; planned sites are tested before)
    this.sp = sp; this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(this.len);
    bodyTint(sp, this.mat.color, o.exotic, rng);
    this.speed = R(o.speed[0], o.speed[1]); this.t = R(0, 50);
    this.pos.set(px, this.bandY(g + R(o.alt[0], o.alt[1]), g, o.margin), pz);
    this.yaw = a + Math.PI + R(-0.7, 0.7); this.yawRate = 0; this.pitch = 0; this.roll = 0;
    this.active = true; this.mesh.visible = true; this.place();
  }
  update(dt, field, sub) {
    const o = this.o; this.t += dt; const t = this.t;
    const away = this.scare(sub, dt, o.shy);
    const target = (0.16 * Math.sin(t * 0.09) + 0.1 * Math.sin(t * 0.23 + 2)) * o.turn + clamp(angDiff(this.yaw, away), -1, 1) * this.fear * 0.9;
    this.yawRate += (target - this.yawRate) * (1 - Math.exp(-dt * (0.6 + this.fear * 2)));
    this.yaw += this.yawRate * dt;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw), L = this.len;
    const gA = this.aheadGround(field, ax, az, [L * 0.5, L, L * 2, L * 3]);
    const wantY = this.bandY(Math.max(gA + o.alt[0] + (o.alt[1] - o.alt[0]) * (0.5 + 0.5 * Math.sin(t * 0.05)), gA + o.margin), gA, o.margin);
    const v = swim(this, dt, this.speed, o.burst, o.acc), sp = o.pulse ? v * (0.45 + 1.1 * Math.pow(Math.max(0, Math.sin(t * (1.3 + this.fear * 1.5))), 2)) : v;
    const dy = clamp((wantY - this.pos.y) * 0.2, -1, 2);
    const pitch0 = this.pitch;
    this.pitch += (clamp(dy / Math.max(0.5, sp), -0.35, 0.6) - this.pitch) * (1 - Math.exp(-dt * 1.4));
    const cp = Math.cos(this.pitch);
    this.pos.x += ax * cp * sp * dt; this.pos.z += az * cp * sp * dt; this.pos.y += Math.sin(this.pitch) * sp * dt;
    drift.carry(this.pos, this.drift, dt);
    this.groundGuard(field, L * o.clear + 0.6);
    this.roll += (-this.yawRate * o.bank - this.roll) * (1 - Math.exp(-dt * 1.5));
    if (o.bend) this.bendBody(dt, sp, pitch0, o.bend);   // soft body: the mantle and arms follow turns and climbs
    this.place();
    if (Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z) > 200) this.despawn();
  }
}

/** A pod of cetaceans (orcas, dolphins): a leader path plus members holding loose formation, porpoising gently. */
const _pm = new THREE.Matrix4(), _pq = new THREE.Quaternion(), _pe = new THREE.Euler(0, 0, 0, 'YXZ'), _pv = new THREE.Vector3(), _ps = new THREE.Vector3(), _white = new THREE.Color(1, 1, 1);
class Pod {
  constructor(scene, geo, list, max, o) {
    this.list = list; this.o = o; this.max = max;
    this.drift = DRIFT[o.kind];
    this.mat = makeCreatureMaterial({ amp: 0.06, freq: 3, wave: 2.6, axis: [0, 1, 0], bend: true, from: 0, head: o.head ? { pivot: o.head.pivot, from: o.head.from, to: o.head.to } : null });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, max); this.mesh.frustumCulled = false; this.mesh.count = 0; enableBend(this.mesh, max);
    if (o.head) { enableHead(this.mesh, max); this.HD = new Float32Array(max * 2); }   // curious pods: per-member head yaw / pitch toward the sub
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1)); scene.add(this.mesh);
    this.P = new Float32Array(max * 3); this.OFF = new Float32Array(max * 3); this.PH = new Float32Array(max); this.SC = new Float32Array(max);
    this.YAW = new Float32Array(max); this.PIT = new Float32Array(max);
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.yawRate = 0; this.t = 0; this.n = 0;
    this.active = false; this.scan = 0; this.rng = null; this.sid = ''; this.fear = 0; this.cur = 0; this.orb = 1;
    if (o.ride) {   // bow riding (dolphins): per-member agent state for the riders, see rideStart / rideMember
      this.RM = new Uint8Array(max);   // 0 follows its pod slot, 1 joins the bow, 2 rides, 3 peels off, 4 rejoins the pod, 5 flees
      this.RV = new Float32Array(max); this.RA = new Float32Array(max); this.RYR = new Float32Array(max); this.RAL = new Float32Array(max); this.RLT = new Float32Array(max);
      this.RDY = new Float32Array(max); this.RW = new Float32Array(max); this.RPH = new Float32Array(max); this.RTM = new Float32Array(max);
    }
    this.rider = false; this.rp = 0; this.rdone = false; this.rt = 0; this.rjt = 0; this.rdur = 0; this.rarr = false; this.rcancel = false; this.rside = 1; this.rsub = null;
    this.steadyT = 0; this.calm = 1; this.nAg = 0; this.avx = 0; this.avy = 0; this.avz = 0;
    // surface life: leaping (a member is in a porpoise arc) / breaching (an orca is in its full breach) are true while a body is out of the water; the photo scorer reads them
    this.leaping = false; this.breaching = false; this.porp = false; this.fx = null;
    this.AIR = new Uint8Array(max); this.PS = new Uint8Array(max); this.PVY = new Float32Array(max); this.PT = new Float32Array(max);   // per member: 0 swimming / 1 launched / 2 in the air, 1 = rising for a leap, vertical speed, seconds to the next leap
    this.br = new Breach(); this.brI = -1; this.bState = 0; this.bPlan = -1; this.bClock = 0; this.bT = 0; this.bD = 16; this.surfRun = 0; this.sT = 30;
  }
  spawn(field, sub, site = ringSite(field, sub, 125, 1.8, 3)) {
    const o = this.o, rng = this.rng = site.rng, R = rng.R; this.sid = site.sid;
    const px = site.x, pz = site.z, g = field.heightAt(px, pz), a = Math.atan2(px - sub.pos.x, pz - sub.pos.z);   // a: the bearing from the sub
    const sp = pick(this.list, -g - 3, null, null, spStream(site));
    if (-g < sp.min + 3) return;   // too shallow here (scripted spawns; planned sites are tested before)
    this.sp = sp; this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); const pod = o.pod || sp.pod; this.n = Math.min(this.max, Math.floor(R(pod[0], pod[1] + 1)));
    this.speed = R(o.speed[0], o.speed[1]); this.t = R(0, 50);
    this.pos.set(px, this.bandY(g + R(o.alt[0], o.alt[1]), g), pz);
    // head across the sub's path, passing at 20-50 m
    const lat = R(20, 50) * rng.sign();
    this.yaw = Math.atan2(sub.pos.x + Math.cos(a) * lat - px, sub.pos.z - Math.sin(a) * lat - pz); this.pitch = 0; this.yawRate = 0; this.fyaw = this.yaw;
    const c = new THREE.Color();
    for (let i = 0; i < this.n; i++) {
      const row = Math.floor((i + 1) / 2), side = i === 0 ? 0 : i % 2 ? 1 : -1;
      this.OFF[i * 3] = side * row * this.len * R(0.8, 1.3); this.OFF[i * 3 + 1] = R(-0.6, 0.6) * this.len * 0.4; this.OFF[i * 3 + 2] = -row * this.len * R(0.6, 1.0);
      this.PH[i] = R(0, 6.28); this.SC[i] = this.len * (i > 0 && rng() < 0.2 ? R(0.5, 0.65) : R(0.88, 1.08)); // the odd calf
      this.P[i * 3] = this.pos.x; this.P[i * 3 + 1] = this.pos.y; this.P[i * 3 + 2] = this.pos.z;
      this.YAW[i] = this.yaw; this.PIT[i] = 0;
      c.setHSL(o.hue + R(-0.03, 0.03), o.sat, 0.5).lerp(_white, 1 - o.sat).multiplyScalar(R(0.9, 1.06));
      if (o.calf && this.SC[i] < this.len * 0.7) c.multiplyScalar(o.calf);   // calves are darker (belugas are born grey)
      this.mesh.setColorAt(i, c);
    }
    this.mesh.instanceColor.needsUpdate = true; this.mesh.count = this.n; this.active = true; this.cur = 0; this.orb = rng.sign(); if (this.HD) this.HD.fill(0);
    this.fq = o.beat[0] + this.speed * o.beat[1]; this.mat.userData.u.uFreq.value = this.fq;
    this.rider = !!o.ride && rng() < 1 / 3; this.rp = 0; this.rdone = false; this.steadyT = 0; this.calm = 1; this.nAg = 0; if (this.RM) this.RM.fill(0);   // a third of the dolphin pods are riders, decided here so it stays rare and special
    this.AIR.fill(0); this.PS.fill(0); this.PVY.fill(0); this.leaping = this.breaching = false; this.brI = -1; this.bState = 0; this.br.phase = 0; this.bClock = 0; this.surfRun = 0; this.sT = R(10, 40);
    for (let i = 0; i < this.n; i++) this.PT[i] = R(1, 8);
    this.porp = sp.breach === 'porpoise' && rng() < 0.7;   // most dolphin pods cruise at the surface and porpoise while the sub is shallow
    this.bPlan = sp.breach === 'full' && rng() < Math.min(1, 0.3 * breachK) ? R(30, 90) : -1; this.bD = R(15, 20);   // rare: about one orca pod in three has a breacher
  }
  bandY(y, ground) { return bandY(this.sp, y, ground, this.len * 0.5 + 1.5); }
  update(dt, field, sub) {
    const o = this.o; this.t += dt; const t = this.t;
    if (this.rider) this.rideTick(dt, field, sub);
    const f = alarm(sub, this.pos.x, this.pos.y, this.pos.z, o.shy) * this.calm;
    this.fear += (f - this.fear) * (1 - Math.exp(-dt * (f > this.fear ? 3 : 0.4)));
    const away = Math.atan2(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z);
    // the pod swings away in a wide arc: turn rate capped (o.turn rad/s) and eased in with a limited turn acceleration
    // curious pods (o.curious): when the sub is slow and near they turn toward it, slow down and circle it at o.curious.hold metres instead of keeping their course
    const cu = o.curious; let steer = 0, cruise = this.speed;
    if (cu) {
      const dx = sub.pos.x - this.pos.x, dz = sub.pos.z - this.pos.z, dist = Math.hypot(dx, dz);
      const want = this.fear < 0.15 ? clamp((cu.speed - sub.speed) / (cu.speed * 0.5), 0, 1) * clamp((cu.range - dist) / 25, 0, 1) : 0;
      this.cur += (want - this.cur) * (1 - Math.exp(-dt * (want > this.cur ? 0.35 : 1.2)));
      const aim = Math.atan2(dx, dz) + (dist < cu.hold ? this.orb * 1.75 : 0);
      steer = clamp(angDiff(this.yaw, aim), -1, 1) * this.cur * 1.1;
      cruise = this.speed * (1 - 0.5 * this.cur * (1 - clamp((dist - cu.hold) / 40, 0, 1)));
    }
    if ((this.rp === 1 || this.rp === 2) && sub === this.rsub) {   // riding (and peeling off): the rest of the pod trails the sub 15 m behind and 7 m aside at its speed and does not flee
      const hx = Math.sin(sub.yaw), hz = Math.cos(sub.yaw), qx = sub.pos.x - hx * 15 + hz * 7 * this.rside - this.pos.x, qz = sub.pos.z - hz * 15 - hx * 7 * this.rside - this.pos.z;
      steer = clamp(angDiff(this.yaw, Math.atan2(qx, qz)), -1, 1) * 1.1;
      cruise = clamp(Math.hypot(sub.gvel.x, sub.gvel.z) + clamp((qx * hx + qz * hz) * 0.15, -2, 2), 1.5, 8);   // ground speed of the sub (the pod's position integrates in the ground frame)
    }
    // the pod cannot pivot on the spot: the leader's turn radius stays above ~1.2 x the pod's half width, so the members on the inside of a turn always swim forward
    let offR = 1; for (let i = 0; i < this.n; i++) { const q = Math.hypot(this.OFF[i * 3], this.OFF[i * 3 + 2]); if (q > offR) offR = q; }
    const wMax = Math.max(0.05, Math.min(o.turn, (this.v === undefined ? cruise : this.v) / (1.2 * offR)));
    let kwy = NaN;
    if (feeders.n && this.sp.id === 'dolphin' && this.rp === 0 && this.fear < 0.2) {   // dolphins find a krill swarm within 120 m: turn to it and slow down to feed
      const k = feederNear(this.pos.x, this.pos.z, 120);
      if (k >= 0) { steer += clamp(angDiff(this.yaw, Math.atan2(feeders.x[k] - this.pos.x, feeders.z[k] - this.pos.z)), -1, 1) * 0.9; cruise *= 0.35 + 0.65 * clamp((feeders.d - feeders.r[k]) / 60, 0, 1); kwy = feeders.y[k]; }
    }
    const target = clamp(0.12 * Math.sin(t * 0.08) + 0.08 * Math.sin(t * 0.21 + 1) + clamp(angDiff(this.yaw, away), -1, 1) * this.fear * 1.2 + steer, -wMax, wMax);
    this.yawRate += clamp((target - this.yawRate) * (1 - Math.exp(-dt * (0.5 + this.fear * 0.8))), -o.yawAcc * dt, o.yawAcc * dt);
    const lx = this.pos.x, ly = this.pos.y, lz = this.pos.z;
    this.yaw += this.yawRate * dt;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw), L = this.len;
    let gA = field.heightAt(this.pos.x, this.pos.z);
    for (const k of [1, 2, 4, 6]) gA = Math.max(gA, field.heightAt(this.pos.x + ax * L * k, this.pos.z + az * L * k));
    const wl0 = sea.waterline(this.pos.x, this.pos.z), dSub = Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z); this.bClock += dt;
    let wantY = (this.rp === 1 || this.rp === 2) && sub === this.rsub ? this.bandY(Math.max(sub.pos.y - 1.2, gA + L * 0.8), gA) : this.bandY(Math.max(gA + o.alt[0] + (o.alt[1] - o.alt[0]) * (0.5 + 0.5 * Math.sin(t * 0.06)), gA + L * 0.8), gA);
    const porping = this.porp && porpoiseK > 0 && this.rp === 0 && sub.pos.y > -16;
    if (this.sp.breach === 'full' && this.rp === 0) wantY = this.surfaceLife(dt, wantY, wl0, gA, dSub);
    else if (porping) wantY = this.bandY(-2.2 - 0.6 * (0.5 + 0.5 * Math.sin(t * 0.06)), gA);   // near the surface: the members leap from here
    else if (kwy === kwy) wantY = this.bandY(Math.max(kwy, gA + L * 0.8), gA);
    const dy = clamp((wantY - this.pos.y) * 0.2, -1.2, 2.2);
    const spd = swim(this, dt, cruise, o.burst, o.acc, o.jerk);
    this.fq = easeTo(this.fq, Math.min(o.beat[2], o.beat[0] + spd * o.beat[1]), dt, 1.2);   // tail beat eased: no sudden changes in rhythm
    this.mat.userData.u.uFreq.value = this.fq;
    this.pitch += (clamp(dy / Math.max(1, spd), -0.35, 0.55) - this.pitch) * (1 - Math.exp(-dt * 1.0));
    const cp = Math.cos(this.pitch);
    this.pos.x += ax * cp * spd * dt; this.pos.z += az * cp * spd * dt; this.pos.y += Math.sin(this.pitch) * spd * dt;
    { const cx0 = this.pos.x, cz0 = this.pos.z; drift.carry(this.pos, this.drift, dt);   // carried as a whole (formation, never a rigid turn): the members follow the leader's step (dlx / dlz), the rejoining riders aim at its ground velocity
      this.avx = ax * cp * spd; this.avy = Math.sin(this.pitch) * spd; this.avz = az * cp * spd;
      if (this.pos.x !== cx0 || this.pos.z !== cz0) { this.avx += (this.pos.x - cx0) / dt; this.avz += (this.pos.z - cz0) / dt; } }
    // The slots turn with a formation yaw that follows the leader's heading no faster than the pod can move: a slot at radius r may sweep at most about 0.6 of the leader's speed,
    // so a pod that turns (or pivots) on the spot keeps its places instead of swinging the outer members round and backwards.
    if (this.fyaw === undefined) this.fyaw = this.yaw;
    { const dY = angDiff(this.fyaw, this.yaw), mx = 0.6 * Math.max(spd, 0.3) / offR * dt; this.fyaw += clamp(dY, -mx, mx); }
    const fx = Math.sin(this.fyaw), fz = Math.cos(this.fyaw), rx = fz, rz = -fx, k = 1 - Math.exp(-dt * (0.8 + spd * 0.05)), arr = this.mesh.instanceMatrix.array;
    const dlx = this.pos.x - lx, dly = this.pos.y - ly, dlz = this.pos.z - lz;   // members ride along with the leader's motion, then settle softly into their slots (no lag build-up, no jitter)
    let nAg = 0, nAir = 0; const RM = this.RM, guard = this.rp > 0;
    for (let i = 0; i < this.n; i++) {
      const j = i * 3;
      let roll = this.yawRate;
      if (i === this.brI) {   // the breacher of an orca pod: its pose is the script of breach.js
        const b = this.br; b.step(dt);
        this.P[j] = b.x; this.P[j + 1] = b.y; this.P[j + 2] = b.z; this.YAW[i] = b.yaw; this.PIT[i] = b.pitch; roll = -b.roll / 0.8;
        this.breaching = b.out;
        if (b.phase === 0) { this.brI = -1; this.bState = 0; this.bPlan = -1; this.breaching = false; }
      } else if (RM && RM[i]) { this.rideMember(i, dt, sub, field); nAg++; roll = this.RYR[i]; }
      else {
        const ox = this.OFF[j], oy = this.OFF[j + 1], oz = this.OFF[j + 2];
        const bob = Math.sin(t * o.bob + this.PH[i]) * L * 0.22;
        const tx = this.pos.x + rx * ox + fx * oz, tz = this.pos.z + rz * ox + fz * oz;
        let ty = this.pos.y + oy + bob;
        const px = this.P[j], py = this.P[j + 1], pz = this.P[j + 2], air = this.AIR[i];
        if (air) {   // a porpoise arc: the slot motion goes on sideways, the height is a ballistic flight (out of the water at the waterline, back in with a splash)
          this.P[j] += dlx + (tx - px) * k; this.P[j + 2] += dlz + (tz - pz) * k;
          this.PVY[i] -= G * dt; this.P[j + 1] += this.PVY[i] * dt;
          const wl = sea.waterline(this.P[j], this.P[j + 2]);
          if (air === 1 && this.P[j + 1] > wl) { this.AIR[i] = 2; splashAt(this.P[j], wl, this.P[j + 2], clamp(this.PVY[i] / 9, 0.15, 0.5), 'out', this.PVY[i]); }
          else if (air === 2 && this.P[j + 1] <= wl && this.PVY[i] < 0) { this.AIR[i] = 0; this.P[j + 1] = wl; splashAt(this.P[j], wl, this.P[j + 2], clamp(-this.PVY[i] / 9, 0.15, 0.5), 'in', this.PVY[i]); this.PT[i] = this.rng.R(5, 12) / porpoiseK; this.PVY[i] *= 0.45; }
          if (this.AIR[i] === 2) nAir++;
        } else {
          const rising = this.PS[i] === 1;
          if (rising) ty = sea.waterline(this.P[j], this.P[j + 2]) - 0.5;
          this.P[j] += dlx + (tx - px) * k; this.P[j + 2] += dlz + (tz - pz) * k; this.P[j + 1] += dly + (ty - py) * (rising ? 1 - Math.exp(-dt * 3) : k) + this.PVY[i] * dt;
          this.PVY[i] *= Math.exp(-dt * 2.5);   // what is left of the dive after a landing
          const floor = field.heightAt(this.P[j], this.P[j + 2]) + this.SC[i] * 0.2 + 0.6;   // members never touch the seabed
          if (this.P[j + 1] < floor) this.P[j + 1] = floor;
          const cap = capY(this.P[j], this.P[j + 2], this.SC[i] * 0.14); if (this.P[j + 1] > cap) this.P[j + 1] = cap;   // a swimmer stays under the waterline
          if (guard) this.hullGuard(j, this.SC[i], sub);
          if (porping && spd >= 2.6) {   // every few seconds a member swings up under the surface, then leaves the water in a 0.6-1.2 m arc
            if (!rising) { if ((this.PT[i] -= dt) <= 0) { this.PS[i] = 1; this.PT[i] = 3.5; } }
            else if (this.P[j + 1] > cap - 0.5) { this.PVY[i] = Math.sqrt(2 * G * (this.rng.R(0.6, 1.2) + Math.max(0, sea.waterline(this.P[j], this.P[j + 2]) - this.P[j + 1]))); this.AIR[i] = 1; this.PS[i] = 0; }   // apex 0.6-1.2 m above the waterline
            else if ((this.PT[i] -= dt) <= 0) { this.PS[i] = 0; this.PT[i] = this.rng.R(3, 6); }
          } else if (rising) this.PS[i] = 0;
          if (this.surfRun > 0 && this.fx && this.rng() < dt * 0.4 && this.P[j + 1] > cap - this.SC[i] * 0.2) this.fx.emit(this.P[j] + Math.sin(this.YAW[i]) * this.SC[i] * 0.25, this.P[j + 2] + Math.cos(this.YAW[i]) * this.SC[i] * 0.25, this.SC[i], 0, 0);   // the blow of an orca at the surface
        }
        const vx = this.P[j] - px, vy = this.P[j + 1] - py, vz = this.P[j + 2] - pz, h = Math.hypot(vx, vz);
        if (h > 1e-4) {   // heading follows the member's own motion, within 0.5 rad of the leader's and eased
          const wy = this.yaw + clamp(angDiff(this.yaw, Math.atan2(vx, vz)), -0.5, 0.5);
          this.YAW[i] += angDiff(this.YAW[i], wy) * (1 - Math.exp(-dt * 4));
          this.PIT[i] += (clamp(Math.atan2(vy, h), -0.5, 0.5) - this.PIT[i]) * (1 - Math.exp(-dt * 5));
        }
        if (this.AIR[i]) this.PIT[i] = clamp(Math.atan2(this.PVY[i], Math.max(1, spd)), -1, 1);   // the body follows the arc
      }
      _pq.setFromEuler(_pe.set(-this.PIT[i], this.YAW[i], -roll * 0.8));
      _pm.compose(_pv.set(this.P[j], this.P[j + 1], this.P[j + 2]), _pq, _ps.setScalar(this.SC[i]));
      _pm.toArray(arr, i * 16);
      bendInstance(this.mesh, i, this.P[j], this.P[j + 1], this.P[j + 2], this.YAW[i], this.PIT[i], this.SC[i], o.bend);   // members arc through turns like the leader
    }
    this.leaping = nAir > 0;
    this.nAg = nAg;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.HD) {   // heads turn toward the sub (not past the shoulder: a sub behind the member leaves the head straight) and ease back when the curiosity fades
      const hd = o.head, hdA = this.mesh.geometry.attributes.aHead, kk = 1 - Math.exp(-dt * 2.5);
      for (let i = 0; i < this.n; i++) {
        const j = i * 3, dx = sub.pos.x - this.P[j], dy = sub.pos.y - this.P[j + 1], dz = sub.pos.z - this.P[j + 2], hz = Math.hypot(dx, dz), d = Math.hypot(hz, dy);
        const rel = angDiff(this.YAW[i], Math.atan2(dx, dz)), reach = this.cur * clamp((hd.range - d) / 15, 0, 1) * (1 - clamp((Math.abs(rel) - 1.5) / 0.9, 0, 1));
        const wy = clamp(rel, -hd.yaw, hd.yaw) * reach, wp = clamp(Math.atan2(dy, hz) - this.PIT[i], -hd.pitch, hd.pitch) * reach;
        this.HD[i * 2] += (wy - this.HD[i * 2]) * kk; this.HD[i * 2 + 1] += (wp - this.HD[i * 2 + 1]) * kk;
        hdA.array[i * 2] = this.HD[i * 2]; hdA.array[i * 2 + 1] = this.HD[i * 2 + 1];
      }
      hdA.needsUpdate = true;
    }
    if (Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z) > 220) this.despawn();
  }
  /** orcas: now and then the pod comes up to breathe (blows), and a rare pod sends one member on a full breach (breach.js) after diving to 15-20 m. Returns the leader's wanted height. */
  surfaceLife(dt, wantY, wl, gA, dSub) {
    const L = this.len;
    if (this.bState === 0 && this.bPlan > 0 && this.bClock > this.bPlan && dSub > 45 && dSub < 150 && this.surfRun <= 0 && this.n > 1) {
      if (wl - Math.max(wl - this.bD, gA + L * 0.8 + 1) >= 8) { this.bState = 1; this.bT = 0; } else this.bPlan = -1;
    }
    if (this.bState === 1) {
      this.bT += dt; const tY = Math.max(wl - this.bD, gA + L * 0.8 + 1);
      if (this.pos.y <= tY + 2) {
        const i = 1 + Math.floor(this.rng() * (this.n - 1)); this.brI = i;
        this.br.start(this.rng, this.P[i * 3], this.P[i * 3 + 1], this.P[i * 3 + 2], this.yaw, this.SC[i], Math.max(8, wl - this.P[i * 3 + 1]), this.v ?? this.speed, 0.45, 0.8); this.bState = 2;
      } else if (this.bT > 60) { this.bState = 0; this.bPlan = -1; }
      return tY;
    }
    if (this.bState === 2) return wantY;
    if (this.surfRun > 0) { this.surfRun -= dt; if (this.surfRun <= 0) this.sT = this.rng.R(30, 60); return wl - L * 0.12 - 0.35; }
    if ((this.sT -= dt) <= 0 && dSub < 170 && this.fear < 0.2) this.surfRun = this.rng.R(8, 13);
    return wantY;
  }
  despawn() { this.active = false; this.mesh.count = 0; this.fear = 0; this.cur = 0; this.v = undefined; this.rp = 0; this.calm = 1; this.nAg = 0; if (this.RM) this.RM.fill(0); resetBend(this.mesh); if (this.HD) this.HD.fill(0);
    this.AIR.fill(0); this.PS.fill(0); this.PVY.fill(0); this.leaping = this.breaching = false; this.brI = -1; this.bState = 0; this.br.phase = 0; this.surfRun = 0; }
  /** a steady cruise nearby arms the ride: speed 2.5 to 6 m/s, no boost, slow heading and pitch change, clear of the seabed and the surface; held for 2.5 s with the pod within 60 m */
  rideCheck(dt, field, sub) {
    const d = this.pos.distanceTo(sub.pos);
    if (d > 75 || this.fear > 0.25 || this.n < 3) { this.steadyT = 0; return; }
    const f = sub.fwd, gh = Math.max(field.heightAt(sub.pos.x, sub.pos.z), field.heightAt(sub.pos.x + f.x * 12, sub.pos.z + f.z * 12));
    const steady = sub.speed >= 2.5 && sub.speed <= 6 && !sub.boosting && Math.abs(sub.yawRate) < 0.3 && Math.abs(sub.pitchRate) < 0.3 && Math.abs(sub.vel.y) < 1.6 && sub.pos.y < -4.5 && sub.pos.y - gh >= 8;
    this.steadyT = steady ? this.steadyT + dt : 0;
    if (this.steadyT >= 2.5 && d < 60) this.rideStart(sub);
  }
  /** 2 to 4 of the members nearest to the sub swing in to slots 1.5 to 3 m ahead of its nose, left and right, slightly below; the others trail behind */
  rideStart(sub) {
    const rng = this.rng, n = this.n, nR = Math.min(n - 1, 2 + Math.floor(rng() * 3)), P = this.P, idx = [];
    for (let i = 0; i < n; i++) idx.push(i);
    const d2 = (i) => (P[i * 3] - sub.pos.x) ** 2 + (P[i * 3 + 1] - sub.pos.y) ** 2 + (P[i * 3 + 2] - sub.pos.z) ** 2;
    idx.sort((a, b) => d2(a) - d2(b));
    const nose = sub.radius * 1.6, s0 = rng.sign();
    for (let k = 0; k < nR; k++) {
      const i = idx[k], row = k >> 1, side = k % 2 ? -s0 : s0;
      this.RM[i] = 1; this.RV[i] = this.v ?? this.speed; this.RA[i] = 0; this.RYR[i] = this.yawRate; this.RW[i] = 0; this.RPH[i] = this.PH[i]; this.RTM[i] = 0;
      this.RAL[i] = Math.min(nose + 3, nose + 1.7 + rng() * 0.8 + row * 0.4); this.RLT[i] = side * (1 + row * 0.9 + rng() * 0.3); this.RDY[i] = -0.5 - row * 0.2 - rng() * 0.15;
    }
    this.rp = 1; this.rt = 0; this.rjt = 0; this.rarr = false; this.rcancel = false; this.rdur = rng.R(20, 45); this.rside = -s0; this.rsub = sub; this.nAg = nR; this.steadyT = 0;
  }
  /** ride bookkeeping: calm returns after it ends, cancel (flee) / end (peel off) decisions */
  rideTick(dt, field, sub) {
    if (this.rp !== 1 && this.rp !== 2 && this.calm < 1) this.calm = Math.min(1, this.calm + dt / 8);   // the alarm fades back in gently after a ride
    if (this.rp === 0) { if (!this.rdone) this.rideCheck(dt, field, sub); return; }
    const spooked = sub.boosting || sub.speed > 7 || Math.abs(sub.yawRate) > 0.8 || this.rcancel;
    if (this.rp === 1 || this.rp === 2) {
      if (this.rp === 1) { if (this.rarr) this.rt += dt; else this.rjt += dt; }
      const gh = this.rp === 1 ? field.heightAt(sub.pos.x, sub.pos.z) : 0;
      if (this.rsub && sub !== this.rsub) { this.rideEnd(false); this.rsub = null; }   // another sub is flown now (mini sub out / back): hand the riders back to the pod
      else if (spooked) this.rideCancel();
      else if (this.rp === 1 && (this.rt > this.rdur || this.rjt > 30 || sub.speed < 1.5 || sub.pos.y > -3.5 || sub.pos.y - gh < 4.5)) this.rideEnd(true);
    }
    if (this.rp >= 2 && this.nAg === 0) { this.rp = 0; this.rdone = true; }
  }
  rideEnd(peel) {
    this.rp = 2; this.calm = 0;
    for (let i = 0; i < this.n; i++) { const m = this.RM[i]; if (m === 1 || m === 2 || (!peel && m === 3)) { this.RM[i] = peel && m === 2 ? 3 : 4; this.RTM[i] = 0; } }
  }
  /** the shy flee: riders bolt away from the sub, the pod's own alarm takes over */
  rideCancel() {
    this.rp = 3; this.rcancel = false; this.rsub = null; this.calm = 1; this.fear = Math.max(this.fear, 0.9);
    for (let i = 0; i < this.n; i++) { const m = this.RM[i]; if (m >= 1 && m <= 3) { this.RM[i] = 5; this.RTM[i] = 0; } }
  }
  /** keeps a member out of the sub's hull (a capsule: radius sub.radius, axis 0.6 radius either way): never closer than radius + 0.8 m to the axis; returns the clearance to the hull surface */
  hullGuard(j, sc, sub) {
    const P = this.P, f = sub.fwd, r = sub.radius, h = 0.6 * r, dx = P[j] - sub.pos.x, dy = P[j + 1] - sub.pos.y, dz = P[j + 2] - sub.pos.z;
    const t = clamp(dx * f.x + dy * f.y + dz * f.z, -h, h);
    let qx = dx - f.x * t, qy = dy - f.y * t, qz = dz - f.z * t, d = Math.hypot(qx, qy, qz); const d0 = d;
    const min = r + 0.8 + 0.1 * sc;
    if (d < min) {
      if (d < 1e-3) { qx = 0; qy = 1; qz = 0; d = 1; }
      const s = min / d; P[j] = sub.pos.x + f.x * t + qx * s; P[j + 1] = sub.pos.y + f.y * t + qy * s; P[j + 2] = sub.pos.z + f.z * t + qz * s;
    }
    return d0 - r;
  }
  /**
   * One agent member (RM 1..5). It steers its own velocity toward W = target velocity + a gain on the position error (capped relative closing speed): the target is a slot at the
   * sub's bow (join / ride / peel off, moving with the sub), its pod slot (rejoin) or straight away from the sub (flee). Turn rate, turn acceleration and the jerk-limited speed
   * are the pod's own limits, so a rider swings in on an arc and matches speed instead of popping into place.
   */
  rideMember(i, dt, sub, field) {
    const o = this.o, j = i * 3, P = this.P, sc = this.SC[i], f = sub.fwd; let m = this.RM[i];
    const hx = Math.sin(sub.yaw), hz = Math.cos(sub.yaw), om = this.fq * 0.8;   // porpoise rhythm follows the tail beat, which follows the (matched) speed
    this.RPH[i] += dt * om; this.RTM[i] += dt;
    this.RW[i] += ((m === 2 ? 1 : 0) - this.RW[i]) * (1 - Math.exp(-dt * 0.7));   // the leaps fade in once settled at the bow
    const w = this.RW[i], bob = Math.sin(this.RPH[i]) * 0.3 * w, bobV = Math.cos(this.RPH[i]) * 0.3 * om * w;
    let wx, wy, wz, dist = 0, vT = 0;
    if (m === 5) {   // flee: away from the sub, level
      const dx = P[j] - sub.pos.x, dz = P[j + 2] - sub.pos.z, dh = Math.hypot(dx, dz) || 1, sp = o.burst * 0.8;
      wx = dx / dh * sp; wy = 0; wz = dz / dh * sp;
    } else {
      let tx, ty, tz, vx, vy, vz, rel;
      if (m <= 3) {
        let a = this.RAL[i], l = this.RLT[i], dy = this.RDY[i];
        if (m === 3) { const p = clamp(this.RTM[i] / 6, 0, 1), e = p * p * (3 - 2 * p); a -= 4 * e; l += (l < 0 ? -9 : 9) * e; dy -= 0.5 * e; }   // peel off: the slot slides out and back in a gentle arc
        tx = sub.pos.x + f.x * a + hz * l; ty = sub.pos.y + f.y * a + dy + bob; tz = sub.pos.z + f.z * a - hx * l;
        vx = sub.gvel.x; vy = sub.gvel.y + bobV; vz = sub.gvel.z; rel = m === 1 ? 4.5 : 3; vT = sub.gspeed;   // the rider's position integrates in the ground frame: match the sub's ground velocity
      } else {
        const ax = Math.sin(this.yaw), az = Math.cos(this.yaw), ox = this.OFF[j], oz = this.OFF[j + 2];
        tx = this.pos.x + Math.cos(this.yaw) * ox + ax * oz; tz = this.pos.z - Math.sin(this.yaw) * ox + az * oz; ty = this.pos.y + this.OFF[j + 1];
        vx = this.avx; vy = this.avy; vz = this.avz; rel = 5; vT = Math.hypot(vx, vy, vz);
      }
      const ex = tx - P[j], ey = ty - P[j + 1], ez = tz - P[j + 2]; dist = Math.hypot(ex, ey, ez);
      const g = Math.min(0.5, rel / Math.max(dist, 1e-3));
      wx = vx + ex * g; wy = vy + ey * g; wz = vz + ez * g;
    }
    const sp = clamp(Math.hypot(wx, wy, wz), 1, o.burst * 0.85), wm = Math.max(1e-3, Math.hypot(wx, wy, wz));
    const desYaw = Math.atan2(wx, wz), desPit = clamp(Math.asin(clamp(wy / wm, -1, 1)), -0.6, 0.6);
    const turn = Math.min(1, o.turn * 1.4);
    this.RYR[i] += clamp((clamp(angDiff(this.YAW[i], desYaw) * 2, -turn, turn) - this.RYR[i]) * 3, -o.yawAcc * 2 * dt, o.yawAcc * 2 * dt);
    this.YAW[i] += this.RYR[i] * dt;
    this.PIT[i] += (desPit - this.PIT[i]) * (1 - Math.exp(-dt * 1.8));
    const dv = sp - this.RV[i], wantA = clamp(dv * 1.2, -o.acc * 0.5, o.acc);
    this.RA[i] += clamp(wantA - this.RA[i], -o.jerk * dt, o.jerk * dt); this.RV[i] += this.RA[i] * dt;
    const cp = Math.cos(this.PIT[i]), v = this.RV[i];
    P[j] += Math.sin(this.YAW[i]) * cp * v * dt; P[j + 1] += Math.sin(this.PIT[i]) * v * dt; P[j + 2] += Math.cos(this.YAW[i]) * cp * v * dt;
    const floor = field.heightAt(P[j], P[j + 2]) + sc * 0.2 + 0.6;   // never touches the seabed or breaks the surface
    if (P[j + 1] < floor) P[j + 1] = floor;
    { const cap = capY(P[j], P[j + 2], sc * 0.14); if (P[j + 1] > cap) P[j + 1] = cap; }   // a rider never breaks the surface
    const clear = this.hullGuard(j, sc, sub);
    if (m <= 3 && clear < 1.2) this.rcancel = true;   // a rider closer than 1.2 m to the hull spooks the pod
    // state changes
    if (m === 1 && dist < 2.2 && Math.abs(v - vT) < 1.2) {
      this.RM[i] = 2; if (!this.rarr) { this.rarr = true; this.rt = 0; bus.emit('bowride'); }
    } else if (m === 2 && dist > 6) this.RM[i] = 1;
    else if (m === 3 && this.RTM[i] >= 6) { this.RM[i] = 4; this.RTM[i] = 0; }
    else if (m === 5 && (this.RTM[i] > 4 || Math.hypot(P[j] - sub.pos.x, P[j + 2] - sub.pos.z) > 30)) { this.RM[i] = 4; this.RTM[i] = 0; }
    else if (m === 4 && dist < 1.8 && Math.abs(v - vT) < 0.8) this.RM[i] = 0;
  }
}

export class Fauna {
  constructor(scene, field, quality = 1) {
    this.field = field; this.frame = 0;
    const plan = this.plan = PLAN = new SpawnPlan(field.seed);   // what spawns where: a pure function of (seed, cell, time window), see spawnplan.js
    const fishGeos = new Map(FISH.map((sp) => sp.shape).filter((sh, i, a) => a.indexOf(sh) === i).map((sh) => [sh, fishGeometry(sh)]));   // one shared geometry per body shape
    this.swarms = [];
    const n = Math.round(14 * quality);
    for (let i = 0; i < n; i++) this.swarms.push(new Swarm(scene, fishGeos.get(FISH[0].shape), FISH, fishGeos));
    this.nFish = n;
    const qg = squidGeometry();
    for (let i = 0; i < 2; i++) this.swarms.push(new Swarm(scene, qg, SQUID));
    this.cruisers = [
      new Cruiser(scene, mantaGeometry(), MANTAS, { kind: 'manta', shy: 1.2, burst: 6, acc: 2.5, mat: { amp: 0.11, freq: 1.4, wave: 2.5, mode: 'flap' },
        speed: [1.6, 2.4], alt: [3, 14], margin: 2, clear: 0.12, turn: 1.2, bank: 1.6, exotic: 0.05 }),
      new Cruiser(scene, giantSquidGeometry(), GIANT_SQUID, { kind: 'giantsquid', shy: 1.5, burst: 8, acc: 5, mat: { amp: 0.07, freq: 1.2, wave: 4, bend: true }, bend: [1.2, 0.8],
        speed: [1.2, 2], alt: [3, 12], margin: 3, clear: 0.1, turn: 0.8, bank: 0.5, exotic: 0.05, pulse: true }),
    ];
    this.pods = [
      new Pod(scene, dolphinGeometry(), DOLPHINS, 9, { kind: 'dolphin', ride: true, bend: [0.8, 0.6], shy: 0.8, burst: 10, acc: 2.4, jerk: 2, turn: 0.7, yawAcc: 0.5, beat: [1.4, 0.3, 4.5], speed: [3.4, 4.6], alt: [4, 16], bob: 1.1, hue: 0.58, sat: 0.12 }),
      new Pod(scene, orcaGeometry(), ORCAS, 6, { kind: 'orca', bend: [0.7, 0.5], shy: 0.7, burst: 10.5, acc: 1.8, jerk: 1.5, turn: 0.45, yawAcc: 0.3, beat: [1.2, 0.26, 3.8], speed: [3, 4], alt: [5, 18], bob: 0.7, hue: 0.6, sat: 0.04 }),
      // narwhals: the males (with the tusk) travel in their own bachelor pods, females with calves and juveniles have none, so the two groups are two pods
      new Pod(scene, narwhalGeometry({ tusk: true }), NARWHALS, 4, { kind: 'narwhal', tag: 'tusk', pod: [2, 4], bend: [0.7, 0.5], shy: 0.7, burst: 9.5, acc: 1.8, jerk: 1.5, turn: 0.5, yawAcc: 0.32, beat: [1.2, 0.27, 3.8], speed: [2.6, 3.6], alt: [5, 22], bob: 0.6, hue: 0.6, sat: 0.04 }),
      new Pod(scene, narwhalGeometry({ tusk: false }), NARWHALS, 5, { kind: 'narwhal', tag: 'plain', pod: [2, 5], bend: [0.7, 0.5], shy: 0.7, burst: 9.5, acc: 1.8, jerk: 1.5, turn: 0.5, yawAcc: 0.32, beat: [1.2, 0.27, 3.8], speed: [2.6, 3.6], alt: [5, 22], bob: 0.6, hue: 0.6, sat: 0.04 }),
      // belugas: curious and gregarious: a slow sub draws the pod in, they circle it and turn their heads (flexible neck) toward it
      new Pod(scene, belugaGeometry(), BELUGAS, 8, { kind: 'beluga', pod: [3, 8], bend: [0.8, 0.6], shy: 0.35, burst: 8.5, acc: 1.8, jerk: 1.5, turn: 0.55, yawAcc: 0.34, beat: [1.2, 0.28, 3.8], speed: [2, 3], alt: [4, 24], bob: 0.6, hue: 0.6, sat: 0.04, calf: 0.72,
        curious: { speed: 2.2, range: 90, hold: 14 }, head: { pivot: BELUGA_NECK, from: 0.29, to: 0.37, yaw: 1.0, pitch: 0.45, range: 60 } }),
    ];
    // spawn sources: schools from 95 to 135 m, single animals and pods on the old rings; `dens` = planned sites per km2 and window at rate 1 (calibrated against the timer system this replaced)
    this.defs = {
      fish: plan.define('fauna.fish', { dens: DENS.fish, win: FAST, cap: 1, minD: 95, maxD: 135, test: swarmTest(FISH), species: swarmSpecies(FISH) }),
      squid: plan.define('fauna.squid', { dens: DENS.squid, win: FAST, cap: 2, minD: 95, maxD: 135, test: swarmTest(SQUID), species: swarmSpecies(SQUID) }),
      shark: depthDef(plan, 'fauna.shark', SHARKS, 4, { dens: DENS.shark, cap: peak('shark'), minD: 100, maxD: 130, land: 8 }),
      whale: depthDef(plan, 'fauna.whale', WHALES, 12, { dens: DENS.whale, cap: peak('whale'), minD: 140, maxD: 160, land: 14 }),
    };
    for (const c of this.cruisers) c.def = depthDef(plan, 'fauna.' + c.o.kind, c.list, c.o.margin, { dens: DENS[c.o.kind], cap: peak(c.o.kind), minD: 100, maxD: 130, thin: true });
    for (const p of this.pods) p.def = depthDef(plan, 'fauna.' + p.o.kind + (p.o.tag ? '.' + p.o.tag : ''), p.list, 3, { dens: DENS[p.o.kind + (p.o.tag ? '.' + p.o.tag : '')], cap: peak(p.o.kind), minD: 110, maxD: 140, thin: true });
    const sg = Object.fromEntries(SHARKS.map((s) => [s.id, sharkGeometry(s.id)]));
    this.sharks = [0, 1, 2].map(() => new Shark(scene, sg));
    this.whale = new Whale(scene, { humpback: humpbackGeometry(), blue: blueWhaleGeometry() });
    this.spouts = new Spouts(scene); this.whale.fx = this.spouts; for (const p of this.pods) p.fx = this.spouts;
    this.lastSub = null;
    /** scripted shots / tests, reachable as __game.whales: breachNow(id = 'humpback' | 'orca', ahead, lat), blowNow(id, ahead, lat); `sub` defaults to the sub last flown */
    this.whales = {
      whale: this.whale,
      breachNow: (id = 'humpback', ahead = 55, lat = 22, sub = this.lastSub) => (id === 'orca' ? this.forceOrcaBreach(sub, ahead, lat) : this.whale.forceBreach(this.field, sub, id, ahead, lat)),
      blowNow: (id = 'humpback', ahead = 40, lat = 18, sub = this.lastSub) => this.whale.forceBlow(this.field, sub, id, ahead, lat),
    };
    this.threats = [{ x: 0, y: 0, z: 0, r: 8 }];
    /** whales that can sing, for the audio: { n, list: [{ key, id, x, y, z }] }, a pool refilled every update (groups add theirs through `voices(add)`) */
    this.voices = { n: 0, list: [] };
    this._addVoice = (key, id, p) => { const v = this.voices, e = v.list[v.n] || (v.list[v.n] = { key: null, id: '', x: 0, y: 0, z: 0 }); e.key = key; e.id = id; e.x = p.x; e.y = p.y; e.z = p.z; v.n++; };
    /**
     * Plug-in animal groups (see src/groups/*.js). A group is:
     *   { id, update(dt, sub, ctx), threats?(push), collide?(pos, vel, radius) -> impact speed, sightings?(emit), voices?(add(key, speciesId, pos)) for singing whales, hideAll?() }
     * ctx = { field, phase, profile ('lemon'|'manta'|'barracuda'|'squid'), biome(x, z) -> weights, threats, frame, sub }.
     * emit(species, kind, lengthMetres, x, y, z, { maxDist?, minFrac?, count? }) reports a visible individual to the photo scorer;
     * emit.occluded(x, y, z) tells whether the seabed blocks the line of sight (call once per school instead of per fish).
     */
    this.groups = []; this.profile = 'lemon';
    this._ph = 'day'; this._rate = (k) => (ACTIVITY[k][this._ph] ?? 1) * kindMul(k); this._cp = [];
    this._ctx = { field, phase: 'day', profile: this.profile, biome: (x, z) => this.biome(x, z), threats: this.threats, frame: 0, sub: null };
    this._push = (t) => this.threats.push(t);
  }
  addGroup(g) { this.groups.push(g); return g; }
  biome(x, z) { return this.field.biomeAt ? this.field.biomeAt(x, z) : DEFAULT_BIOME; }
  init(sub) {
    // the first view is alive: the planned schools are taken from 25 m out (later ones appear on the ring from 95 m)
    for (let i = 0; i < this.swarms.length; i++) {
      const site = this.plan.claim(i < this.nFish ? this.defs.fish : this.defs.squid, sub, 1, this.field, this, 25, 135);
      if (site) { this.swarms[i].spawn(this.field, sub, site); this.plan.follow(site, this.swarms[i], this.swarms[i].c); }
    }
  }
  /** debug / tests (`__game.fauna.spawnPlan(x, z, radius)`): every planned site of the current windows around (x, z), default the sub and 200 m: [{ id, group, key, species, x, z, state: fresh | used | rejected, need }] */
  spawnPlan(x = this.lastSub ? this.lastSub.pos.x : 0, z = this.lastSub ? this.lastSub.pos.z : 0, radius = 200) { return this.plan.sitesNear(x, z, radius, this.field); }
  update(dt, sub, phase = 'day') {
    this.lastSub = sub;
    this.frame++; this.phase = phase;
    const rate = this._rate, field = this.field, plan = this.plan, defs = this.defs;
    this._ph = phase;
    const th = this.threats; th.length = 0;
    th.push({ x: sub.pos.x, y: sub.pos.y, z: sub.pos.z, r: 2 + Math.pow(sub.speed, 1.5) * 2.2 });
    for (const s of this.sharks) if (s.active) th.push({ x: s.pos.x, y: s.pos.y, z: s.pos.z, r: 16 });
    for (const p of this.pods) if (p.active) th.push({ x: p.pos.x, y: p.pos.y, z: p.pos.z, r: p.sp.id === 'orca' ? 20 : 12 });
    for (const c of this.cruisers) if (c.active && c.sp.id === 'giantsquid') th.push({ x: c.pos.x, y: c.pos.y, z: c.pos.z, r: 12 });
    // schools: the share of the pool that is out is the thinning of the planned sites (reef fish hide in the coral at night, squid come up at night)
    const schoolsK = schoolsShare(), fishRate = allOff(FISH) ? 0 : schoolsK * (FISH_OUT[phase] ?? 1), squidRate = allOff(SQUID) ? 0 : schoolsK * (SQUID_OUT[phase] ?? 1);
    for (let i = 0; i < this.swarms.length; i++) {
      const sw = this.swarms[i]; sw.phase = phase;
      if (sw.active) {
        if (Math.hypot(sw.c.x - sub.pos.x, sw.c.z - sub.pos.z) <= 165) { sw.update(dt, this.frame, field, sub, th); continue; }
        sw.hide();   // out of range: the next planned site on the ring takes its place
      }
      if ((sw.scan -= dt) > 0) continue;
      sw.scan = SCAN;
      const fish = i < this.nFish, site = plan.claim(fish ? defs.fish : defs.squid, sub, fish ? fishRate : squidRate, field, this);
      if (site) { sw.spawn(field, sub, site); plan.follow(site, sw, sw.c); sw.update(dt, this.frame, field, sub, th); }
    }
    for (const s of this.sharks) {
      if (s.active) { s.update(dt, field, sub); continue; }
      if ((s.scan -= dt) > 0) continue;
      s.scan = SCAN;
      const site = plan.claim(defs.shark, sub, rate('shark'), field, this); if (site) { s.spawn(field, sub, site); plan.follow(site, s); }
    }
    const cp = this._cp; cp.length = 0;
    for (let i = 0; i < this.cruisers.length; i++) cp.push(this.cruisers[i]);
    for (let i = 0; i < this.pods.length; i++) cp.push(this.pods[i]);
    for (let i = 0; i < cp.length; i++) {
      const c = cp[i];
      if (c.active) { c.update(dt, field, sub); continue; }
      if ((c.scan -= dt) > 0) continue;
      c.scan = SCAN;
      const site = plan.claim(c.def, sub, rate(c.o.kind), field, this); if (site) { c.spawn(field, sub, site); plan.follow(site, c); }
    }
    plan.sweep(dt);
    const ctx = this._ctx; ctx.phase = phase; ctx.profile = this.profile; ctx.frame = this.frame; ctx.sub = sub;
    const push = this._push;
    for (const g of this.groups) { g.update(dt, sub, ctx); if (g.threats) g.threats(push); }
    const w = this.whale;
    if (w.active) w.update(dt, field, sub);
    else if ((w.scan -= dt) <= 0) { w.scan = SCAN; const site = plan.claim(defs.whale, sub, rate('whale'), field, this); if (site) { w.spawn(field, sub, null, site); plan.follow(site, w); } }
    this.voices.n = 0;
    if (w.active && w.sp) this._addVoice(w, w.sp.id, w.pos);
    for (const g of this.groups) if (g.voices) g.voices(this._addVoice);
  }
  /** Hull-vs-animal collision (hull.js; `pos` = the hull centre): whale (and calf) bodies are chains of spheres along their axis, the groups bring their own. Returns the strongest impact speed (relative to the animal), 0 if none. */
  collide(pos, vel, hull) {
    let gbest = 0;
    for (const g of this.groups) if (g.collide) gbest = Math.max(gbest, g.collide(pos, vel, hull));
    const w = this.whale; if (!w.active) return gbest;
    const girth = w.sp && w.sp.id === 'blue' ? 0.62 : 1;   // blue whales are much slimmer than humpbacks
    let best = this._bodyHit(w.pos, w.len, w.yaw, w.pitch, w.v ?? w.speed, pos, vel, hull, girth);
    if (w.hasCalf && w.calfMesh.visible) best = Math.max(best, this._bodyHit(w.calfPos, w.len * 0.4, w.yaw, w.pitch, w.v ?? w.speed, pos, vel, hull, girth));
    return Math.max(best, gbest);
  }
  _bodyHit(c, len, yaw, pitch, speed, pos, vel, hull, girth = 1) {
    const reach = len + hull.max;
    if (Math.abs(pos.x - c.x) > reach || Math.abs(pos.z - c.z) > reach || Math.abs(pos.y - c.y) > reach) return 0;
    const cp = Math.cos(pitch), fx = Math.sin(yaw) * cp, fy = Math.sin(pitch), fz = Math.cos(yaw) * cp;
    let best = 0;
    for (let i = 0; i < SPINE.length; i += 2) {
      const z = SPINE[i] * len, sx = c.x + fx * z, sy = c.y + fy * z, sz = c.z + fz * z;
      const pen = hull.hit(sx - pos.x, sy - pos.y, sz - pos.z, SPINE[i + 1] * len * girth);
      if (pen <= 0) continue;
      const nx = hull.nx, ny = hull.ny, nz = hull.nz;
      pos.x += nx * pen; pos.y += ny * pen; pos.z += nz * pen;
      const vn = (vel.x - fx * speed) * nx + (vel.y - fy * speed) * ny + (vel.z - fz * speed) * nz;
      if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; best = Math.max(best, -vn); }
    }
    return best;
  }
  forceWhale(sub) { this.whale.spawn(this.field, sub); }
  /** scripted shots / tests: an orca pod `ahead` m in front of the sub and `lat` m to the side at 15-20 m depth, one member about to breach; null if the water is too shallow */
  forceOrcaBreach(sub, ahead = 55, lat = 22) {
    const p = this.pods.find((q) => q.o.kind === 'orca'); if (!p) return null;
    p.despawn(); p.spawn(this.field, sub); if (!p.active) return null;
    const hx = Math.sin(sub.yaw), hz = Math.cos(sub.yaw), x = sub.pos.x + hx * ahead + hz * lat, z = sub.pos.z + hz * ahead - hx * lat, wl = sea.waterline(x, z), g = this.field.heightAt(x, z);
    const D = Math.max(8, Math.min(p.rng.R(15, 20), -g - p.len * 0.8 - 2)), y = wl - D, dx = x - p.pos.x, dy = y - p.pos.y, dz = z - p.pos.z;
    p.pos.set(x, y, z); p.yaw = sub.yaw + (lat > 0 ? -1 : 1) * 1.45; p.yawRate = 0; p.v = undefined; p.fear = 0; p.rider = false; p.bPlan = -1; p.porp = false;
    for (let i = 0; i < p.n; i++) { p.P[i * 3] += dx; p.P[i * 3 + 1] += dy; p.P[i * 3 + 2] += dz; p.YAW[i] = p.yaw; p.PIT[i] = 0; }
    const i = Math.min(1, p.n - 1); p.brI = i; p.bState = 2; p.br.start(p.rng, p.P[i * 3], p.P[i * 3 + 1], p.P[i * 3 + 2], p.yaw, p.SC[i], D, p.speed, 0.45, 0.8);
    return p;
  }
  /** scripted shots / tests: a dolphin pod (a bow rider unless `rider` is false) `ahead` m in front of the sub and `lat` m to the side, level with it, heading the way the sub does; null if the water is too shallow.
   *  porpoise: a pod that cruises at the surface and leaps (whatever the sub's depth) */
  forceDolphins(sub, rider = true, ahead = 30, lat = 15, porpoise = false) {
    const p = this.pods.find((q) => q.o.ride); if (!p) return null;
    p.despawn(); p.spawn(this.field, sub); if (!p.active) return null;
    const hx = Math.sin(sub.yaw), hz = Math.cos(sub.yaw), x = sub.pos.x + hx * ahead + hz * lat, z = sub.pos.z + hz * ahead - hx * lat, y = porpoise ? -2.4 : Math.max(sub.pos.y, this.field.heightAt(x, z) + 6);
    const dx = x - p.pos.x, dy = y - p.pos.y, dz = z - p.pos.z;
    p.pos.set(x, y, z); p.yaw = sub.yaw; p.yawRate = 0; p.v = undefined; p.fear = 0; p.rider = rider && !porpoise; p.porp = porpoise;
    for (let i = 0; i < p.n; i++) { p.P[i * 3] += dx; p.P[i * 3 + 1] += dy; p.P[i * 3 + 2] += dz; p.YAW[i] = sub.yaw; p.PIT[i] = 0; p.PT[i] = p.rng.R(0.5, 4); }
    return p;
  }
}
