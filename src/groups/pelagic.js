import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { enableBend, bendInstance, resetBend, arcBend } from '../bend.js';
import { alarm, swim } from '../fauna.js';
import { bandY, registerSpecies, spawnMul, sizeMul } from '../species.js';
import { cephalopodSkin, setSkin, newSkinState } from '../cephalopod-skin.js';
import { seabedTone, Ink } from '../seabed-ink.js';
import { registerSheets } from '../bestiary-data.js';
import { PELAGIC_SHEETS } from '../data/pelagic-sheets.js';
import * as M from '../models/pelagic.js';
import { registerModel } from '../models/registry.js';
import { FlyingSchool } from './flyingfish.js';
import { rngFor } from '../rng.js';
import { FAST } from '../spawnplan.js';
import { wrap } from '../world-size.js';
import { drift } from '../drift.js';

/**
 * Open-ocean animals (barracuda's places) and cave / arch / wreck / reef-labyrinth animals (manta's places).
 * One fauna group (fauna.addGroup) that owns instanced schools (tuna, mahi-mahi, great barracuda, scalloped hammerhead, pennant coralfish)
 * and single animals (sailfish, green moray with its den rock, goliath grouper, hawksbill turtle, octopus).
 * Spawning is weighted by field.biomeAt and the active submarine (profile); landmark features attract some species.
 * All meshes are allocated once; animals are recycled when far away, so memory is bounded.
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const TAU = Math.PI * 2;
/** squared travel (m) after which a cached seabed value may be wrong by the clearance `cl` the animal keeps above it (terrain slope up to about 1.5); 0 when it has no clearance left */
const clipTravel = (cl) => (cl > 0 ? Math.min(2.25, cl * cl * 0.44) : 0);

// ───────────────────────────── species ─────────────────────────────
// hab: 'open' (barracuda's places) | 'cave' (manta's places). aff: biome weights the species is drawn to (rock = field.rockAt).
// near: landmark feature types it is drawn to (spawns around them with probability nearChance). act: activity by time of day.
// second: a second slot of the species that only runs for the submarine whose places they are (profile multiplier >= 1.5).
export const PELAGIC = [
  { id: 'yellowfin', name: 'Yellowfin tuna', hab: 'open', cls: 'school', min: 6, max: 55, value: 26, weight: 3, len: [1.0, 1.7], count: [10, 34], second: true,
    aff: { open: 1, deep: 0.35 }, thresh: 0.5, near: ['dropoff', 'seamount'], nearChance: 0.3,
    mode: 'cruise', cruise: [3.2, 4.6], burst: 11, acc: 5, shy: 0.8, depth: [8, 36], shape: [0.5, 0.38, 1.9], r0: 2, rk: 1.15, rmax: 14,
    mat: { amp: 0.1, freq: 10, wave: 6 }, bend: { cap: [0.8, 0.5] }, act: { night: 0.5, dawn: 1.3, morning: 1.2, day: 1.1, evening: 1.3 } },
  { id: 'mahi', name: 'Mahi-mahi', hab: 'open', cls: 'school', min: 2, max: 24, value: 22, weight: 2.5, len: [0.8, 1.3], count: [3, 10], second: true,
    aff: { open: 1 }, thresh: 0.6, near: ['seamount'], nearChance: 0.15,
    mode: 'cruise', cruise: [2.2, 3.2], burst: 9, acc: 5, shy: 0.7, depth: [3.5, 12], shape: [0.8, 0.5, 1.2], r0: 1.4, rk: 1.3, rmax: 7,
    mat: { amp: 0.11, freq: 9, wave: 6 }, bend: { cap: [0.8, 0.5] }, act: { night: 0.3, dawn: 1.3, morning: 1.5, day: 1.5, evening: 1.1 } },
  { id: 'gbarracuda', name: 'Great barracuda', hab: 'open', cls: 'school', min: 3, max: 36, value: 34, weight: 2.5, len: [1.0, 1.7], count: [3, 14], second: true,
    aff: { open: 0.85, reef: 0.55, bigreef: 0.9, wreck: 1, cave: 0.3 }, thresh: 0.45, near: ['wreck', 'bigreef', 'seamount'], nearChance: 0.3,
    mode: 'hover', cruise: [0.2, 0.5], burst: 8.5, acc: 7, shy: 0.55, depth: [4, 16], shape: [0.55, 0.4, 1.5], r0: 2, rk: 1.2, rmax: 8,
    mat: { amp: 0.09, freq: 6, wave: 6 }, bend: { cap: [0.8, 0.5] }, act: { night: 0.8, dawn: 1.3, morning: 1.1, day: 1, evening: 1.3 } },
  { id: 'sailfish', name: 'Sailfish', hab: 'open', cls: 'sailfish', min: 3, max: 40, value: 140, rare: true, weight: 1, len: [2.2, 3.1],
    aff: { open: 1, deep: 0.3 }, thresh: 0.55, mat: { amp: 0.07, freq: 5, wave: 5 }, bend: { cap: [0.9, 0.6] }, act: { night: 0.3, dawn: 1.7, morning: 1.3, day: 1, evening: 1.6 } },
  { id: 'hammerhead', name: 'Scalloped hammerhead', hab: 'open', cls: 'school', min: 10, max: 58, value: 95, rare: true, weight: 0.8, len: [2.2, 3.6], count: [6, 22],
    aff: { open: 0.8, deep: 0.7 }, thresh: 0.5, near: ['seamount', 'dropoff'], nearChance: 0.5,
    mode: 'cruise', cruise: [1.5, 2.4], burst: 6.5, acc: 2.5, shy: 1.35, depth: [14, 44], shape: [1.0, 0.45, 1.3], r0: 5, rk: 2.4, rmax: 15,
    mat: { amp: 0.09, freq: 4, wave: 5 }, bend: { cap: [0.8, 0.5] }, act: { night: 0.8, dawn: 2.2, morning: 0.8, day: 0.45, evening: 2.4 } },
  { id: 'moray', name: 'Green moray', hab: 'cave', cls: 'moray', bottom: true, min: 4, max: 45, value: 48, weight: 2, len: [1.4, 2.1], second: true,
    aff: { cave: 1, wreck: 1, bigreef: 0.9, reef: 0.55, rock: 0.5 }, thresh: 0.3,
    mat: { amp: 0.012, freq: 4.5, wave: 9 }, bend: { cap: [1.2, 0.6] }, act: { night: 1.8, dawn: 1.3, morning: 0.8, day: 0.7, evening: 1.5 } },
  { id: 'goliath', name: 'Goliath grouper', hab: 'cave', cls: 'goliath', min: 8, max: 55, value: 115, rare: true, weight: 1, len: [1.7, 2.6],
    aff: { wreck: 1.3, cave: 1, bigreef: 0.8, reef: 0.35, rock: 0.4 }, thresh: 0.3, near: ['wreck', 'cave', 'arch', 'bigreef', 'garden'], nearChance: 0.7,
    mat: { amp: 0.05, freq: 3, wave: 4 }, bend: { cap: [0.6, 0.36] }, act: { night: 0.7, dawn: 1.3, morning: 1.1, day: 1, evening: 1.2 } },
  { id: 'hawksbill', name: 'Hawksbill turtle', hab: 'cave', cls: 'hawksbill', min: 3, max: 35, value: 95, rare: true, weight: 1, len: [0.85, 1.25],
    aff: { reef: 0.8, bigreef: 1, wreck: 0.5, cave: 0.5, rock: 0.25, open: 0.08 }, thresh: 0.3, near: ['bigreef', 'arch'], nearChance: 0.3,
    mat: { mode: 'flap', amp: 0.15, freq: 3, wave: 2 }, act: { night: 0.5, dawn: 1.2, morning: 1.4, day: 1.3, evening: 1 } },
  { id: 'octopus', name: 'Common octopus', hab: 'cave', cls: 'octopus', bottom: true, min: 3, max: 50, value: 70, weight: 1.3, len: [1.36, 2.2], second: true,
    aff: { reef: 0.5, rock: 0.7, cave: 1, wreck: 0.8, bigreef: 0.6 }, thresh: 0.3,
    mat: { amp: 0, freq: 1, wave: 1 }, act: { night: 1.6, dawn: 1.4, morning: 0.8, day: 0.7, evening: 1.4 } },
  { id: 'moonfish', name: 'Moonfish', hab: 'open', cls: 'moonfish', min: 24, max: 60, value: 160, rare: true, weight: 0.7, len: [0.9, 1.5],
    aff: { open: 1, deep: 0.8, trench: 0.4 }, thresh: 0.5, mat: { mode: 'flap', amp: 0.1, freq: 2.5, wave: 2 }, act: { night: 1.4, dawn: 1.1, morning: 0.8, day: 0.8, evening: 1.2 } },
  { id: 'bannerfish', name: 'Pennant coralfish', hab: 'cave', cls: 'school', min: 3, max: 40, value: 14, weight: 2, len: [0.2, 0.28], count: [6, 22], second: true,
    aff: { reef: 0.8, bigreef: 1, wreck: 0.6, cave: 0.9, rock: 0.3 }, thresh: 0.3, near: ['cave', 'arch', 'garden', 'bigreef', 'wreck'], nearChance: 0.5,
    mode: 'mill', cruise: [0.3, 0.7], burst: 3, acc: 4, shy: 0.8, depth: [1.2, 4], shape: [1, 0.7, 1], r0: 1.2, rk: 1.1, rmax: 5,
    mat: { amp: 0.06, freq: 9, wave: 7 }, act: { night: 0.3, dawn: 0.9, morning: 1.3, day: 1.4, evening: 0.9 } },
  // flying fish: schools at the surface of the open sea that burst out of the water near a moving sub and glide above the waves (flyingfish.js). zone: what the encyclopedia shows instead of a depth band; late: its page is registered last (birds.js), so no earlier page number moves
  { id: 'flyingfish', name: 'Atlantic flying fish', hab: 'open', cls: 'flyingfish', late: true, zone: 'At the surface', where: 'at the surface of the open sea', look: 'over open water, where a moving sub startles a school',
    min: 0, max: 2, value: 40, weight: 2, len: [0.22, 0.3], count: [4, 20], aff: { open: 1 }, thresh: 0.4, spawnD: [35, 85], gain: 1.1,
    mat: { amp: 0.1, freq: 18, wave: 6 }, act: { night: 0.3, dawn: 1, morning: 1.3, day: 1.4, evening: 1.1 } },
];
// the vertex colours are authored for the model preview; the sea is darker, so each species gets a small brightness gain
const GAIN = { yellowfin: 1.2, mahi: 1.3, gbarracuda: 1.35, hammerhead: 1.2, bannerfish: 1.1, sailfish: 1.2, moray: 1.3, goliath: 1.4, hawksbill: 1.2, moonfish: 1.7, flyingfish: 1.1 };
/** share of the local water flow (drift.js) that carries each species: open-water schools 0.6, reef-bound schools 0.15, hammerheads / sailfish / moonfish / hawksbill 0.25; the rest (grouper, moray, octopus: bound to a den or home; flying fish: in the air) 0 */
const DRIFT = { yellowfin: 0.6, mahi: 0.6, gbarracuda: 0.6, hammerhead: 0.25, bannerfish: 0.15, sailfish: 0.25, moonfish: 0.25, hawksbill: 0.25 };
registerSpecies(PELAGIC.filter((sp) => !sp.late));   // the late ones are registered by birds.js, after every other group (their pages come last)
registerSheets(PELAGIC_SHEETS);

// spawn-rate multiplier by active submarine: the barracuda's places are open water, the manta's are caves / wrecks / reef mazes
const PROF = { open: { barracuda: 2.3, lemon: 1, manta: 0.5, squid: 0.7 }, cave: { manta: 2.3, lemon: 1, barracuda: 0.5, squid: 0.7 } };

// spawn plan (src/spawnplan.js): one definition per species, key pelagic.<id>. dens = candidate sites per km2 per 10-minute window at spawn multiplier 1, calibrated by simulation against the timer system
// this replaced (spawn counts of a cruising sub, see CONTRIBUTING.md); the species whose habitat filter (affinity roll, depth window, landmark snap) rejects more sites carry more sites.
// cap = highest multiplier honoured = act max x weight / 2 x the matching sub's 2.3 (x2 for species with a second slot: both slots draw from the same sites, see update).
const SPAWN = {
  yellowfin: { dens: 7.55, cap: 9 }, mahi: { dens: 8.07, cap: 9 }, gbarracuda: { dens: 6.91, cap: 8 }, hammerhead: { dens: 11.4, cap: 3 }, bannerfish: { dens: 18.6, cap: 7 },
  sailfish: { dens: 7.05, cap: 2 }, moray: { dens: 15.3, cap: 9 }, goliath: { dens: 16.7, cap: 2 }, hawksbill: { dens: 18.1, cap: 2 }, octopus: { dens: 13.7, cap: 5 },
  moonfish: { dens: 6.47, cap: 2 }, flyingfish: { dens: 11.6, cap: 4 },
};
const SNAP = 100;   // how far (m) a landmark may pull a planned site toward it

// ───────────────────────────── spawn sites ─────────────────────────────
const _b = {};
function biomeOf(f, x, z) {
  if (f.biomeAt) return f.biomeAt(x, z, _b);
  const reef = f.reefAt(x, z), rock = f.rockAt(x, z);   // before the terrain knows biomes
  _b.reef = reef; _b.bigreef = 0; _b.open = Math.max(0, 1 - reef - rock * 0.5); _b.deep = 0; _b.cave = rock * 0.3; _b.wreck = 0; _b.vent = 0; _b.magma = 0; _b.trench = 0;
  return _b;
}
function affinity(sp, f, x, z) {
  const b = biomeOf(f, x, z); let s = 0;
  for (const k in sp.aff) s = Math.max(s, (k === 'rock' ? f.rockAt(x, z) : b[k] || 0) * sp.aff[k]);
  return s;
}
/**
 * The old spot filters, applied once to a planned site (site.x, site.z) with the stream `r` (the same stream gives the same answer, so the plan listing and the spawn agree): with probability
 * sp.nearChance the site snaps into a matching landmark within SNAP m (the place inside it is seeded), else the seabed under it must lie in the depth window and its biome match
 * (affinity x 0.75-1 against the species' threshold). Writes the place to site.spot ({ x, z, g, feature? }; g = seabed height) and returns true, or false when the site never spawns.
 * `sub` (null for listings) keeps a snapped place out of plain sight (>= minD) and inside the despawn range (<= maxD + 25): otherwise the site's own place is used.
 */
function placeFor(sp, f, site, r, sub, minD, maxD) {
  const x = site.x, z = site.z;
  if (sp.near && f.featuresNear && r() < sp.nearChance) {
    const c = f.featuresNear(x, z, SNAP); let k = 0;
    for (let i = 0; i < c.length; i++) if (sp.near.includes(c[i].type) && Math.hypot(c[i].x - x, c[i].z - z) < SNAP) k++;
    if (k) {
      // the pick-th matching landmark in canonical order (x, then z of its canonical place): the list is in the scan order of the query's frame, which differs on the two sides of the seam
      const pick = Math.floor(r() * k); let ft = null;
      for (let i = 0; i < c.length && !ft; i++) {
        const a = c[i]; if (!sp.near.includes(a.type) || Math.hypot(a.x - x, a.z - z) >= SNAP) continue;
        const ax = wrap(a.x), az = wrap(a.z); let rank = 0;
        for (let j = 0; j < c.length; j++) { const b = c[j]; if (j === i || !sp.near.includes(b.type) || Math.hypot(b.x - x, b.z - z) >= SNAP) continue; const bx = wrap(b.x); if (bx < ax || (bx === ax && (wrap(b.z) < az || (wrap(b.z) === az && j < i)))) rank++; }
        if (rank === pick) ft = a;
      }
      const a = r.R(0, TAU), d = Math.sqrt(r()) * Math.min(ft.r * 0.6, 30), sx = ft.x + Math.cos(a) * d, sz = ft.z + Math.sin(a) * d, g = f.heightAt(sx, sz);
      if (-g >= sp.min + 1.5 && !(sp.bottom && -g > sp.max)) {
        const ds = sub ? Math.hypot(sx - sub.pos.x, sz - sub.pos.z) : minD;
        if (ds >= minD && ds <= maxD + 25) { site.spot = { x: sx, z: sz, g, feature: ft }; return true; }
      }
    }
  }
  const g = f.heightAt(x, z);
  if (-g < sp.min + 1.5 || (sp.bottom && -g > sp.max)) return false;
  if (affinity(sp, f, x, z) * r.R(0.75, 1) < sp.thresh) return false;
  site.spot = { x, z, g };
  return true;
}
const BAND = (sp, y, g, m) => bandY(sp, y, g, m);

// ───────────────────────────── instanced schools ─────────────────────────────
let SID = 0;
class School {
  constructor(scene, sp, geo, slot) {
    this.sp = sp; this.slot = slot; this.cap = sp.count[1];
    this.drift = DRIFT[sp.id] ?? 0;
    this.mat = makeCreatureMaterial({ ...sp.mat, bend: !!sp.bend });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, this.cap); this.mesh.frustumCulled = false; this.mesh.count = 0; if (sp.bend) enableBend(this.mesh, this.cap);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1)); scene.add(this.mesh);
    const n = this.cap;
    this.P = new Float32Array(n * 3); this.V = new Float32Array(n * 3); this.D = new Float32Array(n * 3); this.O = new Float32Array(n * 3);
    this.W = new Float32Array(n); this.PH = new Float32Array(n); this.SZ = new Float32Array(n);
    this.GH = new Float32Array(n); this.GX = new Float32Array(n); this.GZ = new Float32Array(n);   // per member: cached seabed height under it and where that was probed (see update)
    this.stag = SID++ % 4; this.rng = null; this.sid = ''; this.def = null; this.mate = null; this.scanT = 0; this.cC = { ok: false, f: 0, x: 0, z: 0, v: 0, yaw: 0 };   // stag: probe stagger; rng / sid: the planned site's stream and stable id (set at spawn); mate: the other slot of the species; cC: cached seabed probe for the school's centre
    this.c = new THREE.Vector3(); this.vc = new THREE.Vector3(); this.home = new THREE.Vector3();
    this.active = false; this.n = 0; this.t = 0; this.yaw = 0; this.fear = 0; this.fs = 0; this.seedP = [0, 0, 0, 0]; this.hid = -1;
  }
  spawn(site, sub, ctx) {
    const spot = site.spot, rng = this.rng = site.rng, R = rng.R, sp = this.sp, n = this.n = rng.int(sp.count[0], sp.count[1]); this.sid = site.sid;
    this.size = R(sp.len[0], sp.len[1]) * sizeMul(sp);
    this.radius = clamp(sp.r0 + Math.cbrt(n) * sp.rk * (0.6 + this.size * 0.4), sp.r0, sp.rmax);
    this.cruise = R(sp.cruise[0], sp.cruise[1]); this.v = undefined; this.fear = 0; this.fs = 0; this.hid = -1;
    this.t = R(0, 100); this.seedP = [R(0, 6), R(0, 6), R(0, 6), R(0, 6)];
    this.depth = R(sp.depth[0], sp.depth[1]);
    this.home.set(spot.x, 0, spot.z);
    this.c.set(spot.x, this.wantY(spot.g, 0), spot.z); this.vc.set(0, 0, 0);
    this.yaw = Math.atan2(sub.pos.x - spot.x + R(-40, 40), sub.pos.z - spot.z + R(-40, 40));
    const col = this.mesh.instanceColor, c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const j = i * 3; let x, y, z; do { x = R(-1, 1); y = R(-1, 1); z = R(-1, 1); } while (x * x + y * y + z * z > 1);
      this.O[j] = x; this.O[j + 1] = y; this.O[j + 2] = z; this.W[i] = R(0.3, 0.9) * rng.sign(); this.PH[i] = R(0, TAU);
      this.SZ[i] = this.size * R(0.88, 1.12);
      c.setScalar(R(0.9, 1.12) * (GAIN[sp.id] ?? 1)); col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    const ca = Math.cos(this.yaw), sa = Math.sin(this.yaw), [sx, sy, sz] = sp.shape, top = -Math.max(2, sp.min), bot = -sp.max, clr = this.size * 0.3 + 0.4;
    for (let i = 0; i < n; i++) {   // members start inside the school's blob, inside the depth band and above the seabed
      const j = i * 3, ox = this.O[j] * sx * this.radius, oy = this.O[j + 1] * sy * this.radius, oz = this.O[j + 2] * sz * this.radius;
      const px = this.c.x + ox * ca + oz * sa, pz = this.c.z - ox * sa + oz * ca;
      const g0 = ctx.field.heightAt(px, pz);
      this.P[j] = px; this.P[j + 2] = pz; this.P[j + 1] = Math.max(clamp(this.c.y + oy, bot, top), g0 + clr);
      this.V[j] = 0; this.V[j + 1] = 0; this.V[j + 2] = 0; this.D[j] = sa; this.D[j + 1] = 0; this.D[j + 2] = ca; this.GH[i] = g0; this.GX[i] = px; this.GZ[i] = pz;
    }
    this.mesh.count = n; this.active = true; this.cC.ok = false;
  }
  /** preferred centre height: a depth below the surface (open water) or an altitude above the seabed (reef schools), never inside the seabed */
  wantY(g, t) {
    const sp = this.sp, clr = this.size * 0.5 + 2.5;
    const y = sp.mode === 'mill' ? g + this.depth + Math.sin(t * 0.09 + this.seedP[2]) * 0.7 : -(this.depth + Math.sin(t * 0.05 + this.seedP[2]) * 3);
    return BAND(sp, Math.max(y, g + clr), g, clr);
  }
  /**
   * seabed under the school's centre (mill: at the wander target (x, z) = (a, b); otherwise the higher of two points 12 and 26 m ahead along (a, b) = heading), cached:
   * re-probed every 3 frames (staggered), at once when the probe point moved far enough to eat the centre's clearance (see clipTravel) or the heading turned by more than 0.12 rad
   */
  centreGround(field, a, b, frame, ahead) {
    const c = this.cC, px = ahead ? this.c.x : a, pz = ahead ? this.c.z : b, dx = px - c.x, dz = pz - c.z;
    if (!c.ok || (frame + this.stag) % 3 === 0 || dx * dx + dz * dz > clipTravel(this.c.y - c.v) || (ahead && Math.abs(Math.atan2(a, b) - c.yaw) > 0.12)) {
      c.ok = true; c.x = px; c.z = pz;
      if (ahead) { c.yaw = Math.atan2(a, b); c.v = Math.max(field.heightAt(px + a * 12, pz + b * 12), field.heightAt(px + a * 26, pz + b * 26)); } else c.v = field.heightAt(a, b);
    }
    return c.v;
  }
  update(dt, frame, sub, ctx) {
    const sp = this.sp, field = ctx.field, th = ctx.threats; this.t += dt; const t = this.t, S = this.seedP;
    // fear: threats (sub, sharks, ...) scaled by shyness; the school's own size widens the reach
    let fx = 0, fz = 0, f = 0;
    for (const k of th) {
      const dx = this.c.x - k.x, dy = this.c.y - k.y, dz = this.c.z - k.z, d = Math.hypot(dx, dy, dz), reach = k.r * sp.shy + this.radius * 0.7;
      if (d < reach) { const q = 1 - d / reach; if (q > f) f = q; fx += (dx / (d + 0.1)) * q; fz += (dz / (d + 0.1)) * q; }
    }
    this.fs += (f - this.fs) * (1 - Math.exp(-dt * (f > this.fs ? 4 : 0.6)));
    this.fear = this.fs;
    const spd = swim(this, dt, this.cruise, sp.burst, sp.acc);
    const away = Math.atan2(fx, fz);
    // --- centre motion ---
    if (sp.mode === 'mill') {
      const tx = this.home.x + Math.sin(t * 0.06 + S[0]) * 6 + fx * 7 * this.fs, tz = this.home.z + Math.cos(t * 0.05 + S[1]) * 6 + fz * 7 * this.fs;
      const gT = this.centreGround(field, tx, tz, frame, 0), ty = this.wantY(gT, t), k = 1 - Math.exp(-dt * 0.6);
      this.vc.set((tx - this.c.x) * 0.5, (ty - this.c.y) * 0.5, (tz - this.c.z) * 0.5);
      this.c.x += (tx - this.c.x) * k * (1 + this.fs * 3); this.c.y += (ty - this.c.y) * k; this.c.z += (tz - this.c.z) * k * (1 + this.fs * 3);
      this.yaw = Math.atan2(this.vc.x, this.vc.z) || this.yaw;
    } else {
      let yr = (sp.mode === 'hover' ? 0.05 : 0.13) * Math.sin(t * 0.13 + S[0]) + 0.08 * Math.sin(t * 0.31 + S[1]);
      if (this.fs > 0.05) yr += clamp(angDiff(this.yaw, away), -1, 1) * 1.6 * this.fs;
      const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
      const gA = this.centreGround(field, ax, az, frame, 1);
      if (gA + this.size * 0.5 + 3 > this.c.y) {   // terrain rising into the school's path: veer toward the lower side
        const gl = field.heightAt(this.c.x + Math.sin(this.yaw + 0.7) * 25, this.c.z + Math.cos(this.yaw + 0.7) * 25), gr = field.heightAt(this.c.x + Math.sin(this.yaw - 0.7) * 25, this.c.z + Math.cos(this.yaw - 0.7) * 25);
        yr += (gl < gr ? 1 : -1) * 0.5;
      }
      this.yaw += yr * dt;
      const wantY = this.wantY(gA, t);
      this.vc.x = Math.sin(this.yaw) * spd; this.vc.z = Math.cos(this.yaw) * spd;
      this.vc.y += ((wantY - this.c.y) * 0.4 - this.vc.y) * (1 - Math.exp(-dt * 1.5));
      this.c.addScaledVector(this.vc, dt);
    }
    // --- carried by the water: the centre once, every member by the same step (the formation is kept) ---
    { const cx0 = this.c.x, cz0 = this.c.z; drift.carry(this.c, this.drift, dt);
      const ddx = this.c.x - cx0, ddz = this.c.z - cz0;
      if (ddx !== 0 || ddz !== 0) for (let i = 0; i < this.n; i++) { this.P[i * 3] += ddx; this.P[i * 3 + 2] += ddz; } }
    // --- members ---
    const [sx, sy, sz] = sp.shape, R0 = this.radius * (1 + this.fs * 1.2), ca = Math.cos(this.yaw), sa = Math.sin(this.yaw);
    const mill = sp.mode === 'mill' ? t * 0.12 : 0, cm = Math.cos(mill), sm = Math.sin(mill);
    const maxSp = spd * 1.35 + 1.0 + (sp.mode === 'hover' ? 1.5 : 0), arr = this.mesh.instanceMatrix.array;
    const dartR = (1.2 + Math.pow(sub.speed, 1.3) * 1.4) * (0.7 + this.size * 0.3), dartK = 1.5 + sub.speed * 2.2;
    const kd = 1 - Math.exp(-dt * (3 + this.fs * 4)), kdir = 1 - Math.exp(-dt * 6), clr = this.size * 0.3 + 0.4;
    const top = -Math.max(2, sp.min), bot = -sp.max, bk = sp.bend, per = maxSp > 6 ? 3 : 4;
    for (let i = 0; i < this.n; i++) {
      const j = i * 3, a = t * this.W[i] + this.PH[i];
      let ox = (this.O[j] + 0.3 * Math.sin(a)) * sx, oy = (this.O[j + 1] + 0.25 * Math.sin(a * 1.3 + 1)) * sy, oz = (this.O[j + 2] + 0.3 * Math.cos(a * 0.9)) * sz;
      if (mill) { const rx = ox * cm - oz * sm, rz = ox * sm + oz * cm; ox = rx; oz = rz; }
      ox *= R0; oy *= R0; oz *= R0;
      const tx = this.c.x + ox * ca + oz * sa, tz = this.c.z - ox * sa + oz * ca, ty = this.c.y + oy;
      let vx = this.vc.x + (tx - this.P[j]) * 1.7, vy = this.vc.y + (ty - this.P[j + 1]) * 1.7, vz = this.vc.z + (tz - this.P[j + 2]) * 1.7;
      const qx = this.P[j] - sub.pos.x, qy = this.P[j + 1] - sub.pos.y, qz = this.P[j + 2] - sub.pos.z, q2 = qx * qx + qy * qy + qz * qz;
      let lim = maxSp;
      if (q2 < dartR * dartR) { const q = Math.sqrt(q2) || 0.01, push = (1 - q / dartR) * dartK; vx += (qx / q) * push; vy += (qy / q) * push * 0.6; vz += (qz / q) * push; lim += push; }
      const vm = Math.hypot(vx, vy, vz); if (vm > lim) { const s = lim / vm; vx *= s; vy *= s; vz *= s; }
      this.V[j] += (vx - this.V[j]) * kd; this.V[j + 1] += (vy - this.V[j + 1]) * kd; this.V[j + 2] += (vz - this.V[j + 2]) * kd;
      this.P[j] += this.V[j] * dt; this.P[j + 1] += this.V[j + 1] * dt; this.P[j + 2] += this.V[j + 2] * dt;
      // seabed under the member and 0.4 s ahead (a fast fish must not outrun the cached floor): re-probed every 3-4 frames (staggered), at once after the travel that could eat the fish's clearance (see clipTravel)
      const gx = this.P[j] - this.GX[i], gz = this.P[j + 2] - this.GZ[i], mv = gx * gx + gz * gz;
      if ((i + frame) % per === 0 || mv > clipTravel(this.P[j + 1] - this.GH[i] - clr)) {
        this.GH[i] = Math.max(field.heightAt(this.P[j], this.P[j + 2]), field.heightAt(this.P[j] + this.V[j] * 0.4, this.P[j + 2] + this.V[j + 2] * 0.4)); this.GX[i] = this.P[j]; this.GZ[i] = this.P[j + 2];
      }
      const fl = this.GH[i] + clr;
      if (this.P[j + 1] > top) { this.P[j + 1] = top; if (this.V[j + 1] > 0) this.V[j + 1] = 0; }
      if (this.P[j + 1] < bot) { this.P[j + 1] = bot; if (this.V[j + 1] < 0) this.V[j + 1] = 0; }
      if (this.P[j + 1] < fl) { this.P[j + 1] = fl; if (this.V[j + 1] < 0) this.V[j + 1] = 0; }   // the seabed wins over the depth band
      const sm2 = Math.hypot(this.V[j], this.V[j + 1], this.V[j + 2]);
      if (sm2 > 0.15) {
        this.D[j] += (this.V[j] / sm2 - this.D[j]) * kdir; this.D[j + 1] += (this.V[j + 1] / sm2 - this.D[j + 1]) * kdir; this.D[j + 2] += (this.V[j + 2] / sm2 - this.D[j + 2]) * kdir;
      } else {   // hovering: face the school's heading with a little individual wander
        const hy = this.yaw + 0.3 * Math.sin(t * 0.4 * this.W[i] + this.PH[i]);
        this.D[j] += (Math.sin(hy) - this.D[j]) * kdir * 0.5; this.D[j + 1] += (0 - this.D[j + 1]) * kdir * 0.5; this.D[j + 2] += (Math.cos(hy) - this.D[j + 2]) * kdir * 0.5;
      }
      let dx = this.D[j], dy = this.D[j + 1], dz = this.D[j + 2]; const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      let rx = dz, rz = -dx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
      const ux = dy * rz, uy = dz * rx - dx * rz, uz = -dy * rx, s = this.SZ[i], m = i * 16;
      arr[m] = rx * s; arr[m + 1] = 0; arr[m + 2] = rz * s; arr[m + 3] = 0;
      arr[m + 4] = ux * s; arr[m + 5] = uy * s; arr[m + 6] = uz * s; arr[m + 7] = 0;
      arr[m + 8] = dx * s; arr[m + 9] = dy * s; arr[m + 10] = dz * s; arr[m + 11] = 0;
      arr[m + 12] = this.P[j]; arr[m + 13] = this.P[j + 1]; arr[m + 14] = this.P[j + 2]; arr[m + 15] = 1;
      if (bk) bendInstance(this.mesh, i, this.P[j], this.P[j + 1], this.P[j + 2], Math.atan2(dx, dz), Math.asin(clamp(dy, -1, 1)), s, bk.cap);   // members arc through turns like the lead fish
      if (i === this.hid) { arr[m] = arr[m + 1] = arr[m + 2] = arr[m + 4] = arr[m + 5] = arr[m + 6] = arr[m + 8] = arr[m + 9] = arr[m + 10] = 0; }   // member taken out of the display (see take())
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mat.userData.u.uFreq.value = Math.min(sp.mode === 'hover' ? 9 : 15, sp.mat.freq * (0.55 + spd / Math.max(0.5, this.cruise) * 0.35) / (0.6 + this.size * 0.3));
    if (Math.hypot(this.c.x - sub.pos.x, this.c.z - sub.pos.z) > 195) this.despawn();
  }
  despawn() { this.active = false; this.mesh.count = 0; resetBend(this.mesh); }
  threat(push) {
    const sp = this.sp; if (sp.id === 'hammerhead') push({ x: this.c.x, y: this.c.y, z: this.c.z, r: this.radius + 8 });
    else if (sp.id === 'gbarracuda') push({ x: this.c.x, y: this.c.y, z: this.c.z, r: this.radius + 5 });
  }
  sights(emit) {
    if (emit.occluded(this.c.x, this.c.y, this.c.z)) return;
    const big = this.sp.id === 'hammerhead';
    for (let i = 0; i < this.n; i++) if (i !== this.hid) emit(this.sp, big ? 'shark' : 'fish', 1.1 * this.SZ[i], this.P[i * 3], this.P[i * 3 + 1], this.P[i * 3 + 2], { checked: true, maxDist: big ? 160 : 120, minFrac: big ? 0.01 : 0.006 });
  }
  /** state of member i (position, velocity, heading, size, instance colour) for code that follows or adopts one fish */
  member(i, out = {}) {
    const j = i * 3, c = this.mesh.instanceColor.array;
    out.x = this.P[j]; out.y = this.P[j + 1]; out.z = this.P[j + 2]; out.vx = this.V[j]; out.vy = this.V[j + 1]; out.vz = this.V[j + 2];
    out.dx = this.D[j]; out.dy = this.D[j + 1]; out.dz = this.D[j + 2]; out.size = this.SZ[i]; out.r = c[j]; out.g = c[j + 1]; out.b = c[j + 2];
    return out;
  }
  /** hide member i from the display (it keeps being simulated invisibly); cleared when the school despawns / respawns */
  take(i) { this.hid = i; }
  release() { this.hid = -1; }
}

// ───────────────────────────── single animals ─────────────────────────────
class Animal {
  constructor(scene, sp, geo, slot) {
    this.sp = sp; this.slot = slot; this.mat = makeCreatureMaterial({ ...sp.mat, bend: !!sp.bend }); if (GAIN[sp.id]) this.mat.color.setScalar(GAIN[sp.id]);
    this.drift = DRIFT[sp.id] ?? 0;
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.rotation.order = 'YXZ'; scene.add(this.mesh);
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.fear = 0; this.fs = 0; this.len = 1; this.t = 0; this.active = false;
    this.stag = SID++ % 4; this.rng = null; this.sid = ''; this.def = null; this.mate = null; this.scanT = 0; this.cA = { ok: false, f: 0, x: 0, z: 0, v: 0, yaw: 0 }; this.cH = { ok: false, f: 0, x: 0, z: 0, v: 0, yaw: 0 };   // stag: probe stagger; rng / sid: the planned site's stream and stable id (set at spawn); mate: the other slot of the species; cA / cH: cached seabed probes (see stale())
  }
  place() { this.mesh.position.copy(this.pos); this.mesh.rotation.set(-this.pitch, this.yaw, this.roll); }
  /** take the planned site: its stable id and its stream (every later decision of this animal draws from it); returns its place { x, z, g } */
  bind(site) { this.sid = site.sid; this.rng = site.rng; return site.spot; }
  /** smoothed fear of the sub (0..1) from the point (x, y, z); returns the bearing pointing away from the sub */
  scare(sub, dt, sens, x = this.pos.x, y = this.pos.y, z = this.pos.z) {
    const f = alarm(sub, x, y, z, sens);
    this.fs += (f - this.fs) * (1 - Math.exp(-dt * (f > this.fs ? 3 : 0.4)));
    this.fear = this.fs;
    return Math.atan2(x - sub.pos.x, z - sub.pos.z);
  }
  /**
   * Is the cached seabed probe c (value c.v at c.x, c.z) out of date? Probes are re-taken every 3-6 frames (faster movers more often; animals are staggered by stag), at once after
   * the travel that could eat the animal's clearance above the cached value (see clipTravel), and when the heading turned by more than 0.12 rad since.
   */
  stale(c, yaw = c.yaw) {
    if (!c.ok || this.group.frame >= c.f || Math.abs(yaw - c.yaw) > 0.12) return true;
    const dx = this.pos.x - c.x, dz = this.pos.z - c.z, mv = dx * dx + dz * dz;
    return mv > clipTravel(this.pos.y - c.v);
  }
  /** stamp a fresh probe c: valid for 3 frames when fast, 4 when cruising, 6 when slow (+ the animal's stagger on the first one) */
  probed(c, v, yaw = 0) { const w = this.v ?? 0; c.f = this.group.frame + (w > 4 ? 3 : w > 1.5 ? 4 : 6) + (c.ok ? 0 : this.stag); c.ok = true; c.x = this.pos.x; c.z = this.pos.z; c.v = v; c.yaw = yaw; return v; }
  /** highest seabed under the animal and the next few lookahead points (cached, see stale()) */
  ahead(field, ax, az, dists) {
    const c = this.cA, yaw = Math.atan2(ax, az);
    if (!this.stale(c, yaw)) return c.v;
    let m = field.heightAt(this.pos.x, this.pos.z); for (const d of dists) m = Math.max(m, field.heightAt(this.pos.x + ax * d, this.pos.z + az * d));
    return this.probed(c, m, yaw);
  }
  /** seabed height under the animal (cached, see stale()) */
  groundAt(field) { const c = this.cH; return this.stale(c) ? this.probed(c, field.heightAt(this.pos.x, this.pos.z)) : c.v; }
  ground(field, clear) { const g = this.groundAt(field) + clear; if (this.pos.y < g) this.pos.y = g; }
  despawn() { this.active = false; this.mesh.visible = false; this.cA.ok = this.cH.ok = false; this.v = undefined; this.fs = 0; this.fear = 0; this.mat.userData.u.uBend.value.set(0, 0); }
  /**
   * Body curve of a long animal (see Big.bendBody in fauna.js): the tail trails along the arc, sideways with the yaw rate (`yr`, default this.yawRate), up / down with the pitch rate
   * (this.pitch against `pitch0`, the pitch before this frame's change). Uses the species' sp.bend = { cap } (see arcBend in bend.js).
   */
  bendBody(dt, spd, pitch0, yr = this.yawRate) { arcBend(this.mat.userData.u.uBend.value, dt, yr, (this.pitch - pitch0) / Math.max(dt, 1e-3), spd, this.len || 1, this.sp.bend.cap); }
  distTo(sub) { return Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z); }
  /** sphere-chain body: [z, r] in units of body length. Pushes (pos) out and cancels the inward velocity; returns the impact speed. */
  hit(chain, speed, pos, vel, radius) {
    if (!this.active) return 0;
    const L = this.len, cp = Math.cos(this.pitch), fx = Math.sin(this.yaw) * cp, fy = Math.sin(this.pitch), fz = Math.cos(this.yaw) * cp;
    if (Math.abs(pos.x - this.pos.x) > L || Math.abs(pos.z - this.pos.z) > L || Math.abs(pos.y - this.pos.y) > L) return 0;
    let best = 0;
    for (const [z, r0] of chain) {
      const r = r0 * L + radius, sx = this.pos.x + fx * z * L, sy = this.pos.y + fy * z * L, sz = this.pos.z + fz * z * L;
      const ox = pos.x - sx, oy = pos.y - sy, oz = pos.z - sz, d2 = ox * ox + oy * oy + oz * oz;
      if (d2 >= r * r) continue;
      const d = Math.sqrt(d2) || 1e-4, nx = ox / d, ny = oy / d, nz = oz / d;
      pos.x = sx + nx * r; pos.y = sy + ny * r; pos.z = sz + nz * r;
      const vn = (vel.x - fx * speed) * nx + (vel.y - fy * speed) * ny + (vel.z - fz * speed) * nz;
      if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; best = Math.max(best, -vn); }
    }
    return best;
  }
  sights(emit, kind = 'big', maxDist = 200, minFrac = 0.012) { emit(this.sp, kind, this.len * 1.12, this.pos.x, this.pos.y, this.pos.z, { maxDist, minFrac }); }
}

/** Sailfish: cruises slowly, then hunts a school at 10 m/s in bursts; tires and goes back to cruising. */
class Sailfish extends Animal {
  spawn(site, sub, ctx) {
    const spot = this.bind(site), R = this.rng.R, sp = this.sp; this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(this.len);
    this.cruise = R(1.5, 2.3); this.t = R(0, 50); this.hunt = 0; this.rest = R(8, 25); this.prey = null; this.v = undefined;
    this.depth = R(5, 20);
    this.pos.set(spot.x, BAND(sp, -this.depth, spot.g, 3), spot.z);
    this.yaw = Math.atan2(sub.pos.x - spot.x, sub.pos.z - spot.z) + R(-0.8, 0.8); this.pitch = 0; this.roll = 0; this.yawRate = 0;
    this.active = true; this.mesh.visible = true; this.place();
  }
  update(dt, sub, ctx) {
    this.t += dt; const t = this.t, field = ctx.field, sp = this.sp, R = this.rng.R;
    const away = this.scare(sub, dt, 0.9);
    let want = this.yaw + 0.25 * Math.sin(t * 0.17) * 3 + 0.12 * Math.sin(t * 0.43 + 1) * 3, drive = this.fs, wantDepth = this.depth + 4 * Math.sin(t * 0.05);
    if (this.hunt > 0) {
      this.hunt -= dt; const p = this.prey;
      if (!p || !p.active || this.stam < 0.28) this.hunt = 0;
      else {
        const dx = p.c.x - this.pos.x, dz = p.c.z - this.pos.z; want = Math.atan2(dx, dz); wantDepth = -p.c.y; drive = Math.max(drive, 0.9);
        if (Math.hypot(dx, dz) < 4) this.hunt = Math.min(this.hunt, 0.8);   // the strike: through the school, then break off
      }
      if (this.hunt <= 0) { this.rest = R(30, 80); this.prey = null; }
    } else {
      this.rest -= dt;
      if (this.rest <= 0 && this.fs < 0.1) this.startHunt(ctx);
    }
    if (this.fs > 0.08) want = away;
    this.fear = Math.max(this.fs, drive);
    const spd = swim(this, dt, this.cruise, 10.5, 6);
    const tgt = clamp(angDiff(this.yaw, want), -1, 1) * (0.35 + this.fear * 1.1);
    this.yawRate += (tgt - this.yawRate) * (1 - Math.exp(-dt * (0.8 + this.fear * 2)));
    this.yaw += this.yawRate * dt;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw), L = this.len;
    const gA = this.ahead(field, ax, az, [6, 14, 26, 40]);
    const wantY = BAND(sp, Math.max(-wantDepth, gA + 4), gA, 3);
    const dy = clamp((wantY - this.pos.y) * 0.25, -2, 3);
    const pitch0 = this.pitch;
    this.pitch += (clamp(dy / Math.max(1, spd), -0.45, 0.6) - this.pitch) * (1 - Math.exp(-dt * 1.8));
    const cp = Math.cos(this.pitch);
    this.pos.x += ax * cp * spd * dt; this.pos.z += az * cp * spd * dt; this.pos.y += Math.sin(this.pitch) * spd * dt;
    drift.carry(this.pos, this.drift, dt);
    this.pos.y = Math.min(this.pos.y, -Math.max(2, sp.min));
    this.ground(field, L * 0.1 + 0.8);
    this.roll += (-this.yawRate * 1.2 - this.roll) * (1 - Math.exp(-dt * 2));
    this.bendBody(dt, spd, pitch0);
    this.mat.userData.u.uFreq.value = Math.min(6.5, 2.2 + spd * 0.45);
    this.place();
    if (this.distTo(sub) > 200) this.despawn();
  }
  startHunt(ctx) {
    const R = this.rng.R; let best = null, bd = 120;
    const near = (s) => { const d = Math.hypot(s.c.x - this.pos.x, s.c.z - this.pos.z); if (d < bd && d > 12) { bd = d; best = s; } };
    for (const s of this.group.schools) if (s.active && s.sp.id !== 'hammerhead' && s.sp.id !== 'gbarracuda') near(s);
    if (this.group.fauna) for (const s of this.group.fauna.swarms) if (s.active) near(s);
    if (best) { this.prey = best; this.hunt = R(4, 8); } else this.rest = R(10, 25);
  }
  threat(push) { if (this.active) push({ x: this.pos.x, y: this.pos.y, z: this.pos.z, r: this.hunt > 0 ? 22 : 9 }); }
  collide(pos, vel, r) { return this.hit([[0.3, 0.04], [0.0, 0.05], [-0.3, 0.03]], this.v ?? this.cruise, pos, vel, r); }
}

/** Goliath grouper: hangs near a wreck / cave / reef, turns to face a slow sub, and retreats (with a short burst) from a fast one. */
class Grouper extends Animal {
  spawn(site, sub, ctx) {
    const spot = this.bind(site), R = this.rng.R, sp = this.sp, f = ctx.field; this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(this.len);
    this.t = R(0, 50); this.v = undefined;
    this.home = new THREE.Vector3(spot.x, 0, spot.z); this.alt = R(1.3, 3.2);
    let y = BAND(sp, spot.g + this.alt + this.len * 0.2, spot.g, this.len * 0.3);
    this.pos.set(spot.x, y, spot.z); this.yaw = R(0, TAU); this.pitch = 0; this.roll = 0; this.yawRate = 0; this.cruise = R(0.15, 0.35);
    this.active = true; this.mesh.visible = true; this.place();
  }
  update(dt, sub, ctx) {
    this.t += dt; const t = this.t, field = ctx.field, sp = this.sp, L = this.len;
    const away = this.scare(sub, dt, 0.8);
    const dxs = sub.pos.x - this.pos.x, dzs = sub.pos.z - this.pos.z, ds = Math.hypot(dxs, dzs);
    const dh = Math.hypot(this.home.x - this.pos.x, this.home.z - this.pos.z);
    let want = this.yaw + 0.5 * Math.sin(t * 0.21), rate = 0.25;
    if (this.fs > 0.3) { want = away; rate = 1; }
    else if (dh > 10) want = Math.atan2(this.home.x - this.pos.x, this.home.z - this.pos.z);
    else if (ds < 32 && ds > 4 && this.fs < 0.2) { want = Math.atan2(dxs, dzs); rate = 0.5; }   // curious: faces a calm sub
    const spd = this.fs > 0.1 || dh > 10 ? swim(this, dt, 0.5, 3.4, 2.5) : (swim(this, dt, 0.12 + 0.1 * Math.sin(t * 0.3), 0.5, 1), this.v);
    this.yawRate += (clamp(angDiff(this.yaw, want), -1, 1) * rate - this.yawRate) * (1 - Math.exp(-dt * 1.2));
    this.yaw += this.yawRate * dt;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
    const gA = this.ahead(field, ax, az, [L * 0.6, L * 1.4, L * 2.5]);
    const wantY = BAND(sp, gA + this.alt + 0.3 * Math.sin(t * 0.2) + L * 0.2, gA, L * 0.3);
    const pitch0 = this.pitch;
    this.pitch += (clamp((wantY - this.pos.y) * 0.15 / Math.max(0.4, spd), -0.4, 0.4) - this.pitch) * (1 - Math.exp(-dt * 1.5));
    const cp = Math.cos(this.pitch);
    this.pos.x += ax * cp * spd * dt; this.pos.z += az * cp * spd * dt; this.pos.y += Math.sin(this.pitch) * spd * dt + (wantY - this.pos.y) * 0.3 * dt;
    this.ground(field, L * 0.14 + 0.5);
    this.roll += (-this.yawRate * 0.8 - this.roll) * (1 - Math.exp(-dt * 2));
    this.bendBody(dt, spd, pitch0);
    this.mat.userData.u.uAmp.value = 0.03 + 0.03 * clamp(spd / 2, 0, 1); this.mat.userData.u.uFreq.value = 2 + spd * 1.2;
    this.place();
    if (this.distTo(sub) > 205) this.despawn();
  }
  threat(push) { if (this.active) push({ x: this.pos.x, y: this.pos.y, z: this.pos.z, r: 5 }); }
  collide(pos, vel, r) { return this.hit([[0.36, 0.12], [0.12, 0.15], [-0.12, 0.13], [-0.36, 0.06]], this.v ?? 0.2, pos, vel, r); }
}

/** Moonfish (opah): a deep, round, slow disc that hangs in the blue and rows itself along with its pectoral fins; flees in a short sprint. */
class Moonfish extends Animal {
  spawn(site, sub, ctx) {
    const spot = this.bind(site), R = this.rng.R, sp = this.sp; this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(this.len);
    this.t = R(0, 50); this.v = undefined; this.cruise = R(0.45, 0.8); this.depth = R(28, 52);
    this.pos.set(spot.x, BAND(sp, -this.depth, spot.g, this.len * 0.6 + 2), spot.z);
    this.yaw = Math.atan2(sub.pos.x - spot.x, sub.pos.z - spot.z) + R(-1.2, 1.2); this.pitch = 0; this.roll = 0; this.yawRate = 0;
    this.active = true; this.mesh.visible = true; this.place();
  }
  update(dt, sub, ctx) {
    this.t += dt; const t = this.t, field = ctx.field, sp = this.sp, L = this.len;
    const away = this.scare(sub, dt, 0.85);
    let want = this.yaw + (0.12 * Math.sin(t * 0.13) + 0.08 * Math.sin(t * 0.31 + 1)) * 3;
    if (this.fs > 0.08) want = away;
    const spd = swim(this, dt, this.cruise, 4.2, 2.2);
    this.yawRate += (clamp(angDiff(this.yaw, want), -1, 1) * (0.28 + this.fs * 0.8) - this.yawRate) * (1 - Math.exp(-dt * 1.0));
    this.yaw += this.yawRate * dt;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
    const gA = this.ahead(field, ax, az, [L * 2, L * 4, 14, 26]);
    const wantY = BAND(sp, Math.max(-(this.depth + 5 * Math.sin(t * 0.04)), gA + L * 0.7 + 3), gA, L * 0.6 + 2);
    this.pitch += (clamp((wantY - this.pos.y) * 0.18 / Math.max(0.5, spd), -0.4, 0.5) - this.pitch) * (1 - Math.exp(-dt * 1.4));
    const cp = Math.cos(this.pitch);
    this.pos.x += ax * cp * spd * dt; this.pos.z += az * cp * spd * dt; this.pos.y += Math.sin(this.pitch) * spd * dt;
    drift.carry(this.pos, this.drift, dt);
    this.ground(field, L * 0.45 + 0.6);
    this.roll += (-this.yawRate * 0.6 - this.roll) * (1 - Math.exp(-dt * 2));
    this.mat.userData.u.uFreq.value = Math.min(5, 2 + spd * 1.1);
    this.place();
    if (this.distTo(sub) > 200) this.despawn();
  }
  threat(push) { if (this.active) push({ x: this.pos.x, y: this.pos.y, z: this.pos.z, r: 4 }); }
  collide(pos, vel, r) { return this.hit([[0.2, 0.22], [-0.05, 0.26], [-0.28, 0.2]], this.v ?? 0.5, pos, vel, r); }
}

/** Hawksbill: glides over reefs and ledges, now and then swimming up for a breath at the shallowest edge of its band. */
class Hawksbill extends Animal {
  spawn(site, sub, ctx) {
    const spot = this.bind(site), R = this.rng.R, sp = this.sp; this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(this.len);
    this.t = R(0, 50); this.v = undefined; this.cruise = R(0.65, 1.0); this.alt = R(2.5, 7); this.air = R(40, 100); this.breath = 0;
    this.pos.set(spot.x, BAND(sp, spot.g + this.alt, spot.g, this.len * 0.4), spot.z);
    this.yaw = Math.atan2(sub.pos.x - spot.x, sub.pos.z - spot.z) + R(-1.2, 1.2); this.pitch = 0; this.roll = 0; this.yawRate = 0;
    this.active = true; this.mesh.visible = true; this.place();
  }
  update(dt, sub, ctx) {
    this.t += dt; const t = this.t, field = ctx.field, sp = this.sp, L = this.len, R = this.rng.R;
    const away = this.scare(sub, dt, 0.7);
    if (this.breath > 0) this.breath -= dt; else { this.air -= dt; if (this.air <= 0) { this.breath = R(14, 22); this.air = R(60, 130); } }
    const up = this.breath > 6;   // rising for the first part of a breath, hanging at the top, then drifting down again
    let want = this.yaw + (0.14 * Math.sin(t * 0.11) + 0.1 * Math.sin(t * 0.27 + 2)) * 3;
    if (this.fs > 0.08) want = away;
    const spd = swim(this, dt, this.cruise, 3.2, 2);
    this.yawRate += (clamp(angDiff(this.yaw, want), -1, 1) * (0.3 + this.fs) - this.yawRate) * (1 - Math.exp(-dt * 1.0));
    this.yaw += this.yawRate * dt;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
    const gA = this.ahead(field, ax, az, [L, L * 2, L * 4, 12]);
    const cruiseY = Math.max(gA + this.alt + 1.5 * Math.sin(t * 0.07), gA + L * 0.5 + 1);
    const wantY = BAND(sp, this.breath > 0 && up ? -sp.min - 0.4 : cruiseY, gA, L * 0.4);
    this.pitch += (clamp((wantY - this.pos.y) * 0.22 / Math.max(0.5, spd), -0.5, 0.6) - this.pitch) * (1 - Math.exp(-dt * 1.4));
    const cp = Math.cos(this.pitch);
    this.pos.x += ax * cp * spd * dt; this.pos.z += az * cp * spd * dt; this.pos.y += Math.sin(this.pitch) * spd * dt;
    drift.carry(this.pos, this.drift, dt);
    this.pos.y = Math.min(this.pos.y, -sp.min);
    this.ground(field, L * 0.25 + 0.5);
    this.roll += (-this.yawRate * 1.4 - this.roll) * (1 - Math.exp(-dt * 2));
    this.mat.userData.u.uFreq.value = clamp(1.8 + spd * 1.6, 1.8, 5.5); this.mat.userData.u.uAmp.value = 0.1 + 0.05 * clamp(spd, 0, 2);
    this.place();
    if (this.distTo(sub) > 200) this.despawn();
  }
  collide(pos, vel, r) { return this.hit([[0.06, 0.26], [0.4, 0.06]], this.v ?? this.cruise, pos, vel, r); }
}

/** A boulder with a hole and the green moray living in it: peeks out, retreats when startled, hunts along the seabed at night. */
const DEN_GEO = [];
class Moray extends Animal {
  constructor(scene, sp, geo, slot) {
    super(scene, sp, geo, slot);
    this.rockMat = makeCreatureMaterial({ amp: 0, freq: 0, wave: 1 });
    this.rock = new THREE.Mesh(DEN_GEO[0] ||= M.denRockGeometry({ seed: 3 }), this.rockMat); this.rock.frustumCulled = false; this.rock.visible = false; scene.add(this.rock);
    this.hole = new THREE.Vector3(); this.dir = new THREE.Vector3(); this.rockPos = new THREE.Vector3();
  }
  spawn(site, sub, ctx) {
    const spot = this.bind(site), R = this.rng.R, sp = this.sp, f = ctx.field; this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(this.len);
    const rs = this.rs = R(0.55, 0.8) * (this.len / 1.7);
    // the den opens toward the sub's side of the ledge; the rock sits on the lowest ground under it, with the hole kept above the ground at its mouth
    this.denYaw = Math.atan2(sub.pos.x - spot.x, sub.pos.z - spot.z) + R(-1.2, 1.2);
    const dx = Math.sin(this.denYaw), dz = Math.cos(this.denYaw), hx = spot.x + dx * 0.4 * rs, hz = spot.z + dz * 0.4 * rs;
    let gb = 1e9; for (const [ox, oz] of [[0, 0], [rs * 0.6, 0], [-rs * 0.6, 0], [0, rs * 0.6], [0, -rs * 0.6]]) gb = Math.min(gb, f.heightAt(spot.x + ox, spot.z + oz));
    const holeY = Math.max(gb + rs * 0.26, f.heightAt(hx, hz) + 0.25);
    this.rockPos.set(spot.x, holeY - rs * 0.04, spot.z);
    this.rock.position.copy(this.rockPos); this.rock.rotation.set(0, this.denYaw, 0); this.rock.scale.set(rs, rs, rs);
    this.rock.visible = true;
    this.dir.set(dx, 0, dz); this.hole.set(hx, holeY, hz);
    this.state = 'den'; this.p = 0; this.t = R(0, 50); this.v = undefined; this.cool = R(10, 40);
    this.yaw = this.denYaw; this.pitch = 0; this.roll = 0; this.yawRate = 0;
    this.active = true; this.mesh.visible = true; this.den();
  }
  /** pose in the den: nose protruding p body lengths past the pit bottom */
  denPose(p = 0.3) { const L = this.len, k = p * L - 0.4 * L; return [this.hole.x + this.dir.x * k, this.hole.y, this.hole.z + this.dir.z * k]; }
  den() {
    const c = this.denPose(this.p); this.pos.set(c[0], c[1], c[2]);
    this.yaw = this.denYaw + 0.07 * Math.sin(this.t * 0.45); this.pitch = 0;
  }
  head() { const L = this.len, cp = Math.cos(this.pitch); return [this.pos.x + Math.sin(this.yaw) * cp * 0.5 * L, this.pos.y, this.pos.z + Math.cos(this.yaw) * cp * 0.5 * L]; }
  update(dt, sub, ctx) {
    this.t += dt; const t = this.t, field = ctx.field, sp = this.sp, L = this.len, u = this.mat.userData.u, R = this.rng.R;
    const [hx, hy, hz] = this.head();
    const away = this.scare(sub, dt, 0.75, hx, hy, hz);
    const night = ctx.phase === 'night', dusk = ctx.phase === 'dawn' || ctx.phase === 'evening';
    if (this.state === 'den') {
      const want = this.fs > 0.22 ? 0 : (night ? 0.4 : 0.27) + 0.06 * Math.sin(t * 0.5);
      this.p += clamp(want - this.p, -1.6 * dt, 0.22 * dt);
      this.cool -= dt;
      if (this.cool <= 0 && this.fs < 0.05 && this.p > 0.2) {
        this.cool = R(20, 60);
        if (this.rng.chance(night ? 0.8 : dusk ? 0.35 : 0.05)) this.go(ctx);
      }
      this.den(); u.uAmp.value = 0.012 + 0.012 * Math.sin(t * 2.2); this.bendBody(dt, 0, this.pitch, 0);   // in the hole the body is straight (no turn)
    } else {
      // free swimming along the seabed: 'out' wanders to a waypoint, 'back' returns to the hole
      const gHere = this.groundAt(field);
      if (this.state === 'out' && (this.fs > 0.4 || -gHere > sp.max - 1 || -gHere < sp.min + 0.8)) this.state = 'back';   // startled, or the ground leaves its depth band
      let want;
      if (this.state === 'out') {
        this.leg -= dt; want = Math.atan2(this.wp.x - this.pos.x, this.wp.z - this.pos.z) + 0.5 * Math.sin(t * 1.3);
        if (this.leg <= 0) this.state = 'back'; else if (Math.hypot(this.wp.x - this.pos.x, this.wp.z - this.pos.z) < 2) this.wp = this.pickWp(field);
      } else if (this.state === 'enter') {   // slide the last stretch into the hole
        const k = 1 - Math.exp(-dt * 2.5), tk = this.denPose();
        this.pos.x += (tk[0] - this.pos.x) * k; this.pos.y += (tk[1] - this.pos.y) * k; this.pos.z += (tk[2] - this.pos.z) * k;
        this.yaw += angDiff(this.yaw, this.denYaw) * k; this.pitch *= 1 - k; this.v = 0.2;
        if (Math.hypot(tk[0] - this.pos.x, tk[2] - this.pos.z) < 0.04) { this.state = 'den'; this.p = 0.3; this.cool = R(20, 50); }
        u.uAmp.value = 0.05; this.bendBody(dt, 0, this.pitch, 0); this.place(); return;
      } else {
        const tx = this.hole.x + this.dir.x * (0.15 * L), tz = this.hole.z + this.dir.z * (0.15 * L), d = Math.hypot(tx - this.pos.x, tz - this.pos.z);
        want = Math.atan2(tx - this.pos.x, tz - this.pos.z);
        if (d < 2.2) want += angDiff(want, this.denYaw) * smooth(2.2, 0.6, d);
        if (d < 0.45 + 0.5 * L) this.state = 'enter';
      }
      const spd = this.state === 'back' && this.fs > 0.1 ? swim(this, dt, 0.7, 2.6, 3) : (swim(this, dt, 0.55, 1.2, 1.5));
      this.yawRate += (clamp(angDiff(this.yaw, want), -1, 1) * 1.6 - this.yawRate) * (1 - Math.exp(-dt * 2.5));
      this.yaw += this.yawRate * dt;
      this.pos.x += Math.sin(this.yaw) * spd * dt; this.pos.z += Math.cos(this.yaw) * spd * dt;
      const g = this.groundAt(field), ty = this.state === 'back' ? this.hole.y : g + 0.18 * L * 0.5 + 0.12;
      this.pos.y += (ty - this.pos.y) * Math.min(1, dt * 2); this.pos.y = Math.max(this.pos.y, g + L * 0.06 + 0.04);
      u.uAmp.value = 0.1 + 0.03 * spd; u.uFreq.value = 3.5 + spd * 2;
      this.bendBody(dt, spd, this.pitch);
    }
    this.place();
    if (this.distTo(sub) > 200) this.despawn();
  }
  go(ctx) { const R = this.rng.R; this.state = 'out'; this.leg = R(10, 22); this.wp = this.pickWp(ctx.field); this.v = undefined; this.fs = 0; }
  /** a waypoint within the depth band, around the den */
  pickWp(field) {
    const R = this.rng.R; let x = this.hole.x, z = this.hole.z;
    for (let i = 0; i < 6; i++) { const a = R(0, TAU), d = R(6, 18), px = this.hole.x + Math.cos(a) * d, pz = this.hole.z + Math.sin(a) * d, g = -field.heightAt(px, pz); x = px; z = pz; if (g > this.sp.min + 1 && g < this.sp.max - 2) break; }
    return { x, z };
  }
  despawn() { super.despawn(); this.rock.visible = false; }
  sights(emit) {
    const vis = this.state === 'den' ? this.p : 1; if (vis < 0.08) return;
    const [x, y, z] = this.head(), seen = this.state === 'den' ? Math.min(1, 0.3 + this.p) : 1;
    emit(this.sp, 'big', this.len * seen * 1.1, x - Math.sin(this.yaw) * 0.12 * this.len, y, z - Math.cos(this.yaw) * 0.12 * this.len, { maxDist: 90, minFrac: 0.01 });
  }
  collide(pos, vel, r) {   // the den rock: a squashed sphere
    if (!this.active) return 0;
    const rs = this.rs, R2 = rs * 0.92 + r, ox = pos.x - this.rockPos.x, oy = (pos.y - this.rockPos.y) / 0.8, oz = pos.z - this.rockPos.z;
    if (Math.abs(ox) > R2 || Math.abs(oz) > R2) return 0;
    const d = Math.hypot(ox, oy, oz); if (d >= R2) return 0;
    const nx = ox / (d || 1e-4), ny = oy / (d || 1e-4), nz = oz / (d || 1e-4);
    pos.x = this.rockPos.x + nx * R2; pos.y = this.rockPos.y + ny * R2 * 0.8; pos.z = this.rockPos.z + nz * R2;
    const vn = vel.x * nx + vel.y * ny + vel.z * nz;
    if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; return -vn; }
    return 0;
  }
}

/**
 * Common octopus. Lives between two dens (boulders with a hole, one or two per animal) and crawls from one to the other along the seabed, exploring on the way.
 *   den     tucked in the hole with only the eyes out (calm sub near: a little more of it, a slow sub is watched); leaves for a walk now and then, mostly at night and dusk
 *   roam    crawls over seabed and rock with a gait of the arm tips (arms animated in the shader, see src/cephalopod-skin.js), stops to feel around, now and then hops in a short jet
 *   watch   stops, turns to face a slow sub within ~18 m and raises its front arms
 *   dash    a rushing sub close to a den: scuttles in, flushed red
 *   jet     a rushing sub far from a den: flushes red, inks, and jets mantle first in a short arc with the arms streaming behind, then crawls to the nearest den
 *   enter   slides into the den
 * Skin: blends toward the colour of the seabed while still, flushes red when startled. Arm span 1.4-2.2 m (model length 1 x len).
 */
const DEN_R = 0.34;   // den boulder radius per metre of arm span
class Octopus extends Animal {
  constructor(scene, sp, geo, slot) {
    super(scene, sp, geo, slot);
    this.mat.dispose(); this.mat = this.mesh.material = cephalopodSkin({ frame: M.OCTOPUS_FRAME }); this.mat.color.setRGB(0.95, 0.93, 0.88);
    this.u = this.mat.userData.u; this.sk = newSkinState(); this.bg = new THREE.Color();
    this.rockMat = makeCreatureMaterial({ amp: 0, freq: 0, wave: 1 });
    this.dens = [0, 1].map((i) => {
      const rock = new THREE.Mesh(DEN_GEO[i + 1] ||= M.denRockGeometry({ seed: 5 + i * 4 }), this.rockMat); rock.frustumCulled = false; rock.visible = false; scene.add(rock);
      return { rock, hole: new THREE.Vector3(), dir: new THREE.Vector3(), centre: new THREE.Vector3(), yaw: 0, on: false };
    });
    this.cO = { ok: false, f: 0, x: 0, z: 0, g: 0, sf: 0, sr: 0, yaw: 0 };   // cached seabed height and slope under it
  }
  /** den d: a boulder at (x, z) with its hole opening toward `yaw` */
  setDen(d, x, z, yaw, f) {
    const rs = this.rs, dx = Math.sin(yaw), dz = Math.cos(yaw), hx = x + dx * 0.4 * rs, hz = z + dz * 0.4 * rs;
    let gb = 1e9; for (const [ox, oz] of [[0, 0], [rs * 0.6, 0], [-rs * 0.6, 0], [0, rs * 0.6], [0, -rs * 0.6]]) gb = Math.min(gb, f.heightAt(x + ox, z + oz));
    const holeY = Math.max(gb + rs * 0.26, f.heightAt(hx, hz) + 0.25);
    d.centre.set(x, holeY - rs * 0.04, z); d.rock.position.copy(d.centre); d.rock.rotation.set(0, yaw, 0); d.rock.scale.set(rs, rs, rs); d.rock.visible = true;
    d.dir.set(dx, 0, dz); d.hole.set(hx, holeY, hz); d.yaw = yaw; d.on = true;
  }
  spawn(site, sub, ctx) {
    const spot = this.bind(site), R = this.rng.R, sp = this.sp, f = ctx.field, L = this.len = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.mesh.scale.setScalar(L);
    this.rs = L * DEN_R;
    this.setDen(this.dens[0], spot.x, spot.z, Math.atan2(sub.pos.x - spot.x, sub.pos.z - spot.z) + R(-1.2, 1.2), f);
    this.dens[1].on = false; this.dens[1].rock.visible = false;
    for (let k = 0; k < 10 && !this.dens[1].on; k++) {   // a second den 9-22 m away on gentle ground inside the depth band
      const a = R(0, TAU), d = R(9, 22), x = spot.x + Math.sin(a) * d, z = spot.z + Math.cos(a) * d, depth = -f.heightAt(x, z), sl = Math.abs(f.heightAt(x + 2, z) - f.heightAt(x - 2, z)) + Math.abs(f.heightAt(x, z + 2) - f.heightAt(x, z - 2));
      if (depth > sp.min + 1 && depth < sp.max - 2 && sl < 2.6) this.setDen(this.dens[1], x, z, Math.atan2(spot.x - x, spot.z - z) + R(-1, 1), f);
    }
    this.cur = 0; this.state = 'den'; this.p = R(0.08, 0.2); this.cool = R(4, 25); this.leaving = false; this.route = []; this.pause = 0; this.leg = 0;
    this.t = R(0, 50); this.v = 0; this.cruise = R(0.3, 0.5); this.watchCool = R(0, 10); this.hop = R(20, 60); this.watchT = 0;
    this.yaw = this.dens[0].yaw; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.fs = 0; this.cO.ok = false;
    Object.assign(this.sk, newSkinState(), { tuck: 1, cam: 0.8 }); this.u.uSeed.value.set(R(0, 60), R(0, 60), R(0, 60)); this.bgT = -1;
    this.active = true; this.mesh.visible = true; this.denPlace(); this.paint(0, f);
  }
  /** pose in den d with emergence p: the origin runs from the pit floor (p = 0, hidden) out past the rim (p = 1) and settles on the ground there */
  denPlace(f) {
    const d = this.dens[this.cur], L = this.len, k = this.p * 0.9 * L - 0.12 * L, x = d.hole.x + d.dir.x * k, z = d.hole.z + d.dir.z * k;
    let y = d.hole.y; if (f && this.p > 0.3) y += (f.heightAt(x, z) + 0.012 * L - y) * smooth(0.3, 0.9, this.p);
    this.pos.set(x, y, z); this.yaw = d.yaw + 0.1 * Math.sin(this.t * 0.4); this.pitch = 0; this.roll = 0;
  }
  /** the way to den i: its mouth, outside the rim */
  mouth(i) { const d = this.dens[i], k = 0.5 * this.rs + 0.4 * this.len; return { x: d.hole.x + d.dir.x * k, z: d.hole.z + d.dir.z * k, den: i }; }
  nearestDen() {
    let b = this.cur, bd = 1e9;
    for (let i = 0; i < 2; i++) if (this.dens[i].on) { const d = Math.hypot(this.dens[i].hole.x - this.pos.x, this.dens[i].hole.z - this.pos.z); if (d < bd) { bd = d; b = i; } }
    return [b, bd];
  }
  /** a walk: one or two places to feel around, then a den (the other one if there is one) */
  plan(f, nearest) {
    const R = this.rng.R, r = [], n = this.dens[1].on ? 1 - this.cur : this.cur, tgt = nearest ?? (this.rng.chance(0.75) ? n : this.cur);
    const cx = this.dens[this.cur].hole.x, cz = this.dens[this.cur].hole.z;
    for (let i = nearest === undefined || nearest === null ? 1 + (this.rng.chance(0.6) ? 1 : 0) : 0; i > 0; i--) for (let k = 0; k < 6; k++) {
      const a = R(0, TAU), d = R(3, 9), x = (r.length ? r[r.length - 1].x : this.pos.x) + Math.sin(a) * d, z = (r.length ? r[r.length - 1].z : this.pos.z) + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (depth > this.sp.min + 0.8 && depth < this.sp.max - 1.5 && Math.hypot(x - cx, z - cz) < 26) { r.push({ x, z, den: -1 }); break; }
    }
    r.push(this.mouth(tgt)); this.leg = 70; return r;
  }
  update(dt, sub, ctx) {
    this.t += dt; const f = ctx.field;
    const away = this.scare(sub, dt, 0.8);
    const dxs = sub.pos.x - this.pos.x, dzs = sub.pos.z - this.pos.z, ds = Math.hypot(dxs, dzs), dist3 = Math.hypot(ds, sub.pos.y - this.pos.y), toSub = Math.atan2(dxs, dzs);
    this.watchCool -= dt; this.hop -= dt;
    if ((this.state === 'roam' || this.state === 'watch') && this.fs > 0.5) this.scared(away, f);
    const st = this.state;
    if (st === 'den') this.inDen(dt, sub, ctx, dist3);
    else if (st === 'enter') this.entering(dt);
    else if (st === 'jet') this.jetting(dt, f);
    else this.crawling(dt, sub, f, toSub, dist3);
    this.paint(dt, f);
    this.place();
    if (this.distTo(sub) > 200) this.despawn();
  }
  scared(away, f) {
    const [i, d] = this.nearestDen();
    if (this.dens[i].on && d < 10 + 3 * this.len) { this.state = 'dash'; this.route = [this.mouth(i)]; this.leg = 30; this.pause = 0; }
    else this.startJet(away, false, f);
  }
  inDen(dt, sub, ctx, dist3) {
    const night = ctx.phase === 'night', dusk = ctx.phase === 'dawn' || ctx.phase === 'evening', R = this.rng.R;
    const calmNear = this.fs < 0.12 && dist3 < 30 && sub.speed < 2.2;
    const want = this.fs > 0.2 ? 0 : this.leaving ? 1 : calmNear ? 0.4 + 0.05 * Math.sin(this.t * 0.7) : 0.14;
    this.p += clamp(want - this.p, -1.6 * dt, (this.leaving ? 0.3 : 0.22) * dt);
    this.cool -= dt;
    if (this.leaving && this.fs > 0.3) this.leaving = false;
    if (!this.leaving && this.cool <= 0 && this.fs < 0.05 && this.p > 0.1) { this.cool = R(15, 45); if (this.rng.chance(night ? 0.75 : dusk ? 0.5 : 0.25)) this.leaving = true; }
    this.v = 0;
    if (this.leaving && this.p > 0.96) { this.leaving = false; this.state = 'roam'; this.pause = 0; this.watchCool = R(4, 14); this.route = this.plan(ctx.field); this.yawRate = 0; }
    this.denPlace(ctx.field);
  }
  entering(dt) {
    const d = this.dens[this.cur], k = 1 - Math.exp(-dt * 2.5), L = this.len, tx = d.hole.x + d.dir.x * (0.2 * 0.9 * L - 0.12 * L), tz = d.hole.z + d.dir.z * (0.2 * 0.9 * L - 0.12 * L);
    this.pos.x += (tx - this.pos.x) * k; this.pos.z += (tz - this.pos.z) * k; this.pos.y += (d.hole.y - this.pos.y) * k;
    this.yawRate = 0; this.yaw += angDiff(this.yaw, d.yaw) * k; this.pitch *= 1 - k; this.roll *= 1 - k; this.v = 0.2; this.cO.ok = false;
    if (Math.hypot(tx - this.pos.x, tz - this.pos.z) < 0.05 * L) { this.state = 'den'; this.p = 0.2; this.cool = this.rng.R(12, 40); this.leaving = false; }
  }
  /** roam / watch / dash: crawl toward the first stop of the route (or hold still and watch) */
  crawling(dt, sub, f, toSub, dist3) {
    const L = this.len, st = this.state, R = this.rng.R, e1 = (k) => 1 - Math.exp(-dt * k);
    let want = this.yaw, tgtV = 0, turn = 1.8, acc = 0.9;
    if (st === 'watch') {
      want = toSub; this.watchT -= dt;
      if (this.watchT <= 0 || sub.speed > 3 || this.fs > 0.25 || dist3 > 32) { this.state = 'roam'; this.watchCool = R(30, 70); }
    } else {
      this.leg -= dt;
      if (this.leg <= 0 && this.route.length && this.route[this.route.length - 1].den < 0) this.route = [this.mouth(this.nearestDen()[0])];
      const wp = this.route[0], dx = wp.x - this.pos.x, dz = wp.z - this.pos.z, d = Math.hypot(dx, dz);
      this.pause -= dt;
      if (this.pause > 0) tgtV = 0;
      else {
        want = Math.atan2(dx, dz) + 0.25 * Math.sin(this.t * 0.9);
        tgtV = (st === 'dash' ? 1.15 : this.cruise) * clamp(0.35 + d * 0.5, 0.35, 1);
        if (st === 'dash') { turn = 4; acc = 3; }
      }
      const reach = wp.den >= 0 ? 0.2 * L + 0.25 : 0.5;
      if (d < reach) {
        if (wp.den >= 0) { this.cur = wp.den; this.state = 'enter'; this.route = []; return; }
        this.route.shift(); this.pause = R(2.5, 7);
      }
      if (st === 'roam') {
        if (this.watchCool <= 0 && this.pause <= 0 && dist3 < 18 && sub.speed < 2.4 && this.fs < 0.1) { this.state = 'watch'; this.watchT = R(8, 18); }
        else if (this.hop <= 0 && this.pause <= 0 && this.fs < 0.1 && d > 6) { this.hop = R(30, 80); if (this.rng.chance(0.4)) { this.startJet(Math.atan2(dx, dz) + Math.PI, true, f); return; } }
      }
    }
    this.v += clamp(tgtV - this.v, -acc * 1.6 * dt, acc * dt);
    this.yawRate += (clamp(angDiff(this.yaw, want), -1, 1) * turn - this.yawRate) * e1(3);
    this.yaw += this.yawRate * dt;
    const ox = this.pos.x, oz = this.pos.z;
    this.pos.x += Math.sin(this.yaw) * this.v * dt; this.pos.z += Math.cos(this.yaw) * this.v * dt;
    const g = this.follow(dt, f, 0.012 * L, 8);
    if (-g > this.sp.max - 0.5 || -g < this.sp.min + 0.3) { this.pos.x = ox; this.pos.z = oz; this.cO.ok = false; this.v = 0; this.route = [this.mouth(this.nearestDen()[0])]; this.pause = 0; }   // the ground leaves its depth band: go home
  }
  /** stay on the seabed under the animal (cached probes: every 8 frames, 3 in a jet; at once after 0.3 m of travel or a turn of 0.2 rad); lie on its slope; returns the ground height */
  follow(dt, f, lift, k) {
    const L = this.len, co = this.cO, odx = this.pos.x - co.x, odz = this.pos.z - co.z;
    if (!co.ok || this.group.frame >= co.f || odx * odx + odz * odz > 0.09 || Math.abs(this.yaw - co.yaw) > 0.2) {
      const e = 0.5 * L, ax = Math.sin(this.yaw), az = Math.cos(this.yaw), x = this.pos.x, z = this.pos.z;
      co.f = this.group.frame + 8 + (co.ok ? 0 : this.stag); co.ok = true; co.x = x; co.z = z; co.yaw = this.yaw; co.g = f.heightAt(x, z);
      co.sf = f.heightAt(x + ax * e, z + az * e) - f.heightAt(x - ax * e, z - az * e); co.sr = f.heightAt(x + az * e, z - ax * e) - f.heightAt(x - az * e, z + ax * e);
    }
    const g = co.g, e = 0.5 * L;
    this.pos.y += (g + lift - this.pos.y) * Math.min(1, dt * k);
    if (this.pos.y < g + 0.005 * L) this.pos.y = g + 0.005 * L;
    this.pitch += (clamp(Math.atan2(co.sf, 2 * e), -0.5, 0.5) - this.pitch) * Math.min(1, dt * 4); this.roll += (clamp(-Math.atan2(co.sr, 2 * e), -0.5, 0.5) - this.roll) * Math.min(1, dt * 4);
    return g;
  }
  /**
   * Jet: the funnel fires in pulses (a burst every 0.85 s, each weaker) and the animal goes mantle first along a gentle arc, rising and sinking again, the arms streaming behind. A
   * startled octopus (calm = false) also inks; a calm one hops toward its next stop.
   */
  startJet(heading, calm, f) {
    const R = this.rng.R; this.state = 'jet'; this.jetT = 0; this.calm = calm; this.jetDur = calm ? R(2.0, 2.8) : R(2.4, 3.1); this.jv = calm ? R(2.3, 3.0) : R(3.2, 4.0);
    this.pulse = 1; this.mv = calm ? heading + Math.PI : heading + R(-0.45, 0.45); this.mvRate = R(0.25, 0.6) * this.rng.sign(); this.v = 0; this.yawRate = 0; this.leaving = false;
    if (!calm) {
      this.group.ink.emit(this.pos.x, this.pos.y + 0.15 * this.len, this.pos.z, 0.5 + 0.55 * this.len, 9); this.sk.start = Math.max(this.sk.start, 0.8);
    }
  }
  jetting(dt, f) {
    const L = this.len; this.jetT += dt; const k = this.jetT / this.jetDur, ph = (this.jetT / 0.85) % 1;
    this.pulse = 0.5 + 0.5 * Math.cos(ph * TAU);
    this.v = this.jv * (1 - smooth(0.25, 1, k)) * (0.5 + 0.5 * this.pulse);
    this.mv += this.mvRate * dt * (1 - 0.5 * k);
    this.yawRate = clamp(angDiff(this.yaw, this.mv + Math.PI), -1, 1) * 7; this.yaw += this.yawRate * dt;   // the body turns arms-toward-the-threat (mantle leading)
    const hx = Math.sin(this.mv), hz = Math.cos(this.mv), ox = this.pos.x, oz = this.pos.z;
    this.pos.x += hx * this.v * dt; this.pos.z += hz * this.v * dt;
    const g = Math.max(f.heightAt(this.pos.x, this.pos.z), f.heightAt(this.pos.x + hx * 0.6, this.pos.z + hz * 0.6)), ty = g + L * (0.12 + 0.6 * Math.sin(Math.PI * Math.min(1, k * 1.15)));
    const y0 = this.pos.y; this.pos.y += (ty - this.pos.y) * Math.min(1, dt * 5); if (this.pos.y < g + 0.02 * L) this.pos.y = g + 0.02 * L;
    const vy = (this.pos.y - y0) / Math.max(dt, 1e-3);
    this.pitch += (clamp(-Math.atan2(vy, Math.max(0.3, this.v)), -0.9, 0.9) - this.pitch) * Math.min(1, dt * 6); this.roll += (clamp(-this.yawRate * 0.12, -0.3, 0.3) - this.roll) * Math.min(1, dt * 3);
    this.cO.ok = false;
    const bad = -g > this.sp.max - 0.3 || -g < this.sp.min + 0.2;
    if (bad) { this.pos.x = ox; this.pos.z = oz; }
    if (this.jetT >= this.jetDur || bad || this.v < 0.15 && k > 0.5) {   // landed: on to the nearest den (after a hop: the rest of the route)
      this.state = 'roam'; this.v = 0; this.pause = this.calm ? this.rng.R(1, 3) : this.rng.R(2, 5); this.watchCool = Math.max(this.watchCool, 12);
      if (!this.calm || !this.route.length) { const [i] = this.nearestDen(); this.route = [this.mouth(i)]; }
    }
  }
  /** skin and arms: ease every shader value toward what the state wants, refresh the seabed colour twice a second */
  paint(dt, f) {
    const sk = this.sk, st = this.state, e1 = (k) => 1 - Math.exp(-dt * k), jet = st === 'jet', dash = st === 'dash', den = st === 'den' || st === 'enter', watch = st === 'watch';
    const still = this.v < 0.08, crawling = !den && !jet && this.v > 0.05;
    if (dt > 0) {
      const L = this.len, w = this.v * Math.PI / (2 * 0.13 * L);   // tip steps matched to the ground speed (stride 0.13 body lengths)
      sk.gait += dt * Math.max(1, w);
      sk.crawl += ((crawling ? clamp(this.v / 0.2, 0, 1) : 0) - sk.crawl) * e1(6);
      sk.idle += ((den ? 0.3 : jet ? 0 : still ? (watch ? 0.5 : 0.9) : 0.2) - sk.idle) * e1(2);
      sk.curl += ((watch ? 0.75 : den ? 0.2 : 0) - sk.curl) * e1(2.5);
      sk.jet += ((jet ? smooth(0, 0.12, this.jetT) * (1 - smooth(0.85, 1, this.jetT / this.jetDur)) : 0) - sk.jet) * e1(14);
      const tuckT = st === 'den' ? 1 - smooth(0.12, 0.8, this.p) : st === 'enter' ? 1 : 0;
      sk.tuck += (tuckT - sk.tuck) * e1(4);
      sk.br += ((jet ? -0.3 * this.pulse : 0.03 * Math.sin(this.t * 2.2)) - sk.br) * e1(jet ? 16 : 5);
      const startT = jet || dash ? 1 : clamp((this.fs - 0.08) / 0.4, 0, 1) * 0.7;
      sk.start += (startT - sk.start) * e1(startT > sk.start ? 7 : 0.3);
      const camT = den ? 0.8 : sk.start > 0.12 || this.fs > 0.1 || jet ? 0 : still ? 1 : 0.45;
      sk.cam += (camT - sk.cam) * e1(camT > sk.cam ? 0.45 : 1.6);
      this.bgT -= dt; if (this.bgT <= 0) { this.bgT = 0.5; seabedTone(f, this.pos.x, this.pos.z, this.bgTarget ||= new THREE.Color()); }
      this.u.uBg.value.lerp(this.bgTarget, e1(1.2));
    } else if (!this.bgTarget) { this.bgTarget = new THREE.Color(); seabedTone(f, this.pos.x, this.pos.z, this.bgTarget); this.u.uBg.value.copy(this.bgTarget); }
    setSkin(this.u, sk);
    this.mesh.visible = !(st === 'den' && this.p < 0.03 && sk.tuck > 0.95);
  }
  despawn() { super.despawn(); this.cO.ok = false; for (const d of this.dens) { d.rock.visible = false; d.on = false; } }
  sights(emit) {   // camouflaged: only seen close up; in the den only what looks out
    const den = this.state === 'den' || this.state === 'enter', vis = den ? clamp(this.p * 2, 0, 1) : 1; if (vis < 0.15) return;
    emit(this.sp, 'big', this.len * 0.9 * (0.4 + 0.6 * vis), this.pos.x, this.pos.y + 0.12 * this.len, this.pos.z, { maxDist: 32, minFrac: 0.012 });
  }
  collide(pos, vel, r) {
    if (!this.active) return 0;
    let best = 0;
    for (const d of this.dens) if (d.on) best = Math.max(best, rockHit(d.centre, this.rs, pos, vel, r));   // the den boulders: squashed spheres
    if (this.state !== 'den' && this.state !== 'enter') best = Math.max(best, this.hit([[0, 0.09]], 0, pos, vel, r));
    return best;
  }
}
/** a squashed sphere (a den boulder): pushes `pos` out and cancels the inward velocity; returns the impact speed */
function rockHit(c, rs, pos, vel, r) {
  const R2 = rs * 0.92 + r, ox = pos.x - c.x, oy = (pos.y - c.y) / 0.8, oz = pos.z - c.z;
  if (Math.abs(ox) > R2 || Math.abs(oz) > R2) return 0;
  const d = Math.hypot(ox, oy, oz); if (d >= R2) return 0;
  const nx = ox / (d || 1e-4), ny = oy / (d || 1e-4), nz = oz / (d || 1e-4);
  pos.x = c.x + nx * R2; pos.y = c.y + ny * R2 * 0.8; pos.z = c.z + nz * R2;
  const vn = vel.x * nx + vel.y * ny + vel.z * nz;
  if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; return -vn; }
  return 0;
}

// ───────────────────────────── the group ─────────────────────────────
const CLASSES = { moonfish: Moonfish, sailfish: Sailfish, goliath: Grouper, hawksbill: Hawksbill, moray: Moray, octopus: Octopus, flyingfish: FlyingSchool };
const GEOS = { yellowfin: () => M.tunaGeometry(), mahi: () => M.mahiGeometry(), gbarracuda: () => M.barracudaGeometry(), hammerhead: () => M.hammerheadGeometry(), bannerfish: () => M.bannerfishGeometry(),
  sailfish: () => M.sailfishGeometry(), moray: () => M.morayGeometry(), goliath: () => M.grouperGeometry(), hawksbill: () => M.hawksbillGeometry(), moonfish: () => M.moonfishGeometry(), octopus: () => M.octopusGeometry(), flyingfish: () => M.flyingfishGeometry() };

class PelagicGroup {
  constructor() { this.id = 'pelagic'; this.slots = []; this.schools = []; this.singles = []; this.fauna = null; this.plan = null; this.frame = 0; this.extras = []; }
  init(game) {
    this.fauna = game.fauna; this.game = game; this.plan = game.fauna.plan; const scene = game.scene, geos = {}; this.ink = new Ink(scene);   // the octopus' ink clouds
    for (const sp of PELAGIC) {
      const geo = geos[sp.id] ||= GEOS[sp.id](), def = this.defineSpawn(sp), first = this.slots.length;
      for (let slot = 0; slot < (sp.second ? 2 : 1); slot++) {
        const a = sp.cls === 'school' ? new School(scene, sp, geo, slot) : new CLASSES[sp.cls](scene, sp, geo, slot);
        a.group = this; a.def = def; a.scanT = 0.07 * this.slots.length; this.slots.push(a); (sp.cls === 'school' ? this.schools : this.singles).push(a);
      }
      if (sp.second) { const a = this.slots[first], b = this.slots[first + 1]; a.mate = b; b.mate = a; }
    }
    this.geos = geos;
    game.fauna.addGroup(this);
  }
  /** the spawn-plan definition of a species (the slots of a species share it): the old ring around the sub, the old spot filters as test(), the species for the plan listing */
  defineSpawn(sp) {
    const plan = this.plan, { dens, cap } = SPAWN[sp.id], [minD, maxD] = sp.spawnD || [92, 150];
    return plan.define(`pelagic.${sp.id}`, {
      dens, win: FAST, cap, minD, maxD,
      test: (site, rng, f, ctx) => placeFor(sp, f, site, rngFor(plan.seed, site.sid, 'pl'), ctx.sub, minD, maxD),   // its own stream: the animal's stream stays untouched by the placement
      species: (site, f) => (placeFor(sp, f, { x: site.x, z: site.z, spot: null }, rngFor(plan.seed, site.sid, 'pl'), null, minD, maxD) ? sp.id : null),
      clim: sp,
    });
  }
  /** spawn-rate multiplier for a slot: the sub's places, time of day, species weight; the second slot only runs for the matching submarine */
  rate(a, ctx) {
    const sp = a.sp, pm = PROF[sp.hab][ctx.profile] ?? 1;
    if (a.slot === 1 && pm < 1.5) return 0;
    return pm * (sp.act[ctx.phase] ?? 1) * (sp.weight / 2) * spawnMul(sp, 'pelagic');
  }
  update(dt, sub, ctx) {
    this.frame++; dt = Math.min(dt, 0.1); this.ink.update(dt);
    for (const a of this.slots) {
      if (a.active) { a instanceof School ? a.update(dt, ctx.frame, sub, ctx) : a.update(dt, sub, ctx); continue; }
      if (a.sp.cls === 'flyingfish' && sub.pos.y < -14) continue;   // surface animals are only spawned while the sub is near the surface: no work when deep
      a.scanT -= dt; if (a.scanT > 0) continue; a.scanT = 0.5;
      let rate = this.rate(a, ctx);
      if (rate > 0 && a.mate && this.rate(a.mate, ctx) > 0) rate *= 2;   // both slots of a species run: they draw from the same sites, which must supply twice the animals
      const site = this.plan.claim(a.def, sub, rate, ctx.field, ctx);
      if (site) { a.spawn(site, sub, ctx); this.plan.follow(site, a, a instanceof Animal ? a.pos : a.c); if (a instanceof School) a.update(1e-4, ctx.frame, sub, ctx); else if (a instanceof FlyingSchool) a.update(1e-4, sub, ctx); }   // (first update writes the instance matrices)
    }
  }
  threats(push) { for (const a of this.slots) if (a.active && a.threat) a.threat(push); }
  collide(pos, vel, radius) { let best = 0; for (const a of this.singles) if (a.active && a.collide) best = Math.max(best, a.collide(pos, vel, radius)); return best; }
  sightings(emit) { for (const a of this.slots) if (a.active) a.sights(emit); for (const e of this.extras) e.sights(emit); }   // extras: individually driven animals (features/pursuit.js)
  hideAll() { for (const a of this.slots) if (a.active) a.despawn(); this.ink.clear(); }
  /**
   * Test / debug helper (window.__game.pelagic.spawnNear): put the single animal `id` ('octopus', 'moray', ...) `dist` metres from the sub, `yawOff` radians off its heading, on seabed inside its depth band
   * (the octopus then has its den under it). Returns the animal, or null if no such seabed was found.
   */
  spawnNear(id = 'octopus', dist = 10, yawOff = 0, sub = this.game.sub) {
    const f = this.game.field, a = this.singles.find((s) => s.sp.id === id), sp = a.sp, head = Math.atan2(sub.fwd.x, sub.fwd.z), R = this.plan.debugSite().rng.R;
    if (a.active) a.despawn();
    for (let k = 0; k < 40; k++) {
      const ang = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(ang) * d, z = sub.pos.z + Math.cos(ang) * d, g = f.heightAt(x, z);
      if (-g >= sp.min + 1.5 && (-g <= sp.max || sp.cls === 'flyingfish')) { const site = this.plan.debugSite(x, z); site.spot = { x, z, g }; a.spawn(site, sub, { field: f }); if (a instanceof FlyingSchool) a.update(1e-4, sub, { field: f }); return a; }   // (surface schools live over any deep water)
    }
    return null;
  }
}

// Encyclopedia 3D view: the same models, tinted with the in-sea brightness gain
for (const sp of PELAGIC) registerModel(sp.id, { geometry: GEOS[sp.id], tint: sp.id === 'octopus' ? new THREE.Color(0xe6e0d1) : new THREE.Color().setScalar(GAIN[sp.id] ?? 1), kind: sp.cls === 'school' || sp.cls === 'flyingfish' ? 'school-member' : 'single' });

export const pelagic = new PelagicGroup();
export default { name: 'pelagic', init(game) { pelagic.init(game); game.pelagic = pelagic; } };
