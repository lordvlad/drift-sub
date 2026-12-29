import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm, stealth } from '../fauna.js';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSetting } from '../settings.js';
import { registerSheets } from '../bestiary-data.js';
import { CRAB_SHEETS } from '../data/crab-sheets.js';
import { SPECS, baseGeometry, staticGeometry } from '../models/crabs.js';
import { registerModel } from '../models/registry.js';
import { islandsNear, shoreSpots, loaded as chunksLoaded } from '../shore.js';
import { mulberry32, hash2 } from '../noise.js';
import { DEFER } from '../spawnplan.js';
import { climateMul } from '../climate.js';

/**
 * Crabs of the shallows (the "crabs" fauna group; the dark sea has its own in groups/deep.js): Sally Lightfoot crab, giant spider crab, common hermit crab.
 *   lightfoot   common, groups of 3-10 on rock and reef, 2-25 m; grazes in short, very fast sideways scuttles; a slowly approaching sub makes them stop, face it and raise their claws,
 *               a sub that rushes sends them running (sideways) for the nearest boulder, where they sink into the crevice and wait. Also ashore (SHORE): patches of 3-10 on the rocks and ledges of islets and volcanic islands,
 *               ground 0.2 m under to 1.5 m over the waterline (the splash zone), climbing rock up to slope 1.6; same behaviour, but with no boulder near a frightened crab crouches flat instead of sinking in
 *   spidercrab  RARE, alone or a pair on rocky ground and sand, 10-60 m; 2 m of legs, a slow, steady walker. It stands its ground: claws up and wide as you approach, and only a real rush makes
 *               it back off (to a boulder if one is near, else it crouches flat)
 *   hermitcrab  common, tiny groups of 1-4 on sand, 2-30 m; drags its spiral shell along, claws raised at a slow approach, and when you come on too fast the legs and claws are pulled into the shell
 * One InstancedMesh per patch (a group of crabs), one shared geometry and one shared material per species. The legs cycle in the vertex shader (instance attribute aI = gait amplitude and direction,
 * claws raised, hide, gait phase; the model's aK / aP mark leg, claw, soft parts and pivots, see src/models/crabs.js); the CPU only integrates the crabs that are moving or have the sub in reach, and only while
 * the patch is within `act` metres of the sub. A crab walks on a cache of the terrain mesh's own heights and ground suitability made at spawn (groundAt on the 1.6 m grid, `ok` per vertex): no terrain probe
 * afterwards. A patch is recycled when the sub is 170 m away.
 * Photo hook: sightings() reports every crab that is out; `info` { display (claws up), out (not pulled in) } feeds the stars (src/stars.js); a shore crab adds `shore: true`.
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

// ───────────────────────────── species ─────────────────────────────
export const CRABS = [
  { id: 'lightfoot', name: 'Sally Lightfoot crab', cls: 'crab', clade: 'crustaceans', min: 0, max: 25, value: 26, weight: 3, zone: 'On wet rocks and in the shallows', where: 'on wet rocks by the water and in the shallows', look: 'on wet rocks by the water, or on rocky reefs close to the surface' },
  { id: 'spidercrab', name: 'Giant spider crab', cls: 'crab', clade: 'crustaceans', min: 10, max: 60, value: 150, weight: 0.8, rare: true },
  { id: 'hermitcrab', name: 'Hermit crab', cls: 'crab', clade: 'crustaceans', min: 2, max: 30, value: 14, weight: 3 },
];
registerSpecies(CRABS);
registerSheets(CRAB_SHEETS);
const SP = Object.fromEntries(CRABS.map((s) => [s.id, s]));

// Tuning (the debug menu scales the first two). cap: crabs per patch; patches: pooled meshes; target: patches alive at once (a free-slot check before every claim); ring: spawn distance from the sub (m), the ring of the plan definition;
// count: crabs per patch; size: model scale (the real animal drawn larger so it reads from a few metres); home: radius (m) a crab roams around the patch centre; act: sub distance (m) up to which crabs move at all;
// sens: alarm() sensitivity; alert: fright (0..1) that makes it stop and show its claws; thr: fright that sends it running / hiding; rest: seconds it stays hidden; walk: [min, max] hop speed (m/s); run: flight speed;
// acc: how fast speed follows its target (1/s); wait: seconds standing between hops; hop: [min, max] hop length (m); turn: turning rate (rad/s); runMax: farthest boulder it will run to (m), 0 = hides on the spot;
// hideMax: how far it hides (1 = fully under ground / in its shell); gain: brightness (as the shellfish); maxDist / minFrac: photo recognition
const CFG = {
  lightfoot: { cap: 10, patches: 6, target: 5, ring: [16, 75], count: [3, 10], size: [2.2, 3.2], home: 7, act: 80, sens: 0.85, alert: 0.12, thr: 0.34, rest: [8, 16], walk: [0.7, 1.3], run: 1.9, acc: 10, wait: [1.5, 6], hop: [0.7, 2.6], turn: 7, runMax: 9, hideMax: 1, gain: 1.5, maxDist: 55, minFrac: 0.012 },
  spidercrab: { cap: 2, patches: 2, target: 1, ring: [25, 100], count: [1, 2], size: [1, 1.35], home: 12, act: 130, sens: 0.7, alert: 0.1, thr: 0.8, rest: [10, 20], walk: [0.12, 0.22], run: 0.55, acc: 1.2, wait: [0, 3], hop: [3, 7], turn: 1.2, runMax: 7, hideMax: 0.6, gain: 1.5, maxDist: 120, minFrac: 0.01 },
  hermitcrab: { cap: 5, patches: 6, target: 5, ring: [12, 55], count: [1, 4], size: [3, 4.5], home: 3.5, act: 50, sens: 0.7, alert: 0.1, thr: 0.4, rest: [6, 14], walk: [0.06, 0.12], run: 0.16, acc: 4, wait: [2, 9], hop: [0.3, 1], turn: 3, runMax: 0, hideMax: 1, gain: 1.5, maxDist: 32, minFrac: 0.008 },
};
// Plan densities: candidate sites per km2 per 10-minute window at spawn multiplier 1, calibrated by simulation against the timer system this replaced (spawn counts of a cruising sub, see CONTRIBUTING.md): the siteOk
// filter throws most candidates away, so these are many times the standing patches per km2.
const DENS = { lightfoot: 913, spidercrab: 36, hermitcrab: 913 };
let shyK = 1, speedK = 1;
registerSetting({ id: 'crabs.shy', group: 'Misc', label: 'Crabs: how far they notice the sub (x)', type: 'number', min: 0.2, max: 4, step: 0.1, value: 1, apply: (v) => { shyK = v; } });
registerSetting({ id: 'crabs.speed', group: 'Misc', label: 'Crabs: walking and running speed (x)', type: 'number', min: 0.2, max: 4, step: 0.1, value: 1, apply: (v) => { speedK = v; } });
// Sally Lightfoot crabs also live ashore (spec "Break the surface" 5): on the rocks and ledges of islets and volcanic islands, in the splash zone. SEA_MIN: the shallowest water of the underwater patches (the species' own min is 0: it lives at the waterline too).
const SEA_MIN = { lightfoot: 2, spidercrab: 10, hermitcrab: 2 };
// lo / hi: window of the ground height (m over the mean waterline) a shore crab may stand on; slope: steepest rock it climbs; patches: pooled meshes; target: shore patches alive at once; range: sub distance (m) up to which a patch is made;
// home / size / hideFlat: as CFG (a shore patch is tighter, the crabs are bigger, and a crab with no boulder near crouches flat instead of sinking into the rock); host: share of the islets and volcanic islands that have crabs
// cap: highest spawn multiplier the plan's per-site roll honours (a site of an island is admitted when u * cap < multiplier: half of them at 1)
const SHORE = { patches: 3, target: 2, lo: -0.2, hi: 1.5, slope: 1.6, range: 140, cap: 2, host: 0.7, home: 5, size: [2.8, 3.8], hideFlat: 0.5, types: ['islet', 'volisland'] };
let shoreHost = SHORE.host;
registerSetting({ id: 'crabs.shore', group: 'Misc', label: 'Sally Lightfoot crabs on islands: share of islets with crabs (0 = none)', type: 'number', min: 0, max: 1, step: 0.05, value: SHORE.host, toggle: true, apply: (v) => { shoreHost = v; } });
const SHORE_CFG = { ...CFG.lightfoot, home: SHORE.home, size: SHORE.size, hideFlat: SHORE.hideFlat };

// ───────────────────────────── material ─────────────────────────────
const VERT_DECL = /* glsl */`
attribute vec4 aK;
attribute vec3 aP;
attribute vec4 aI;
uniform float uStride, uLift, uAxisZ, uRaise, uSpread, uSink, uFold, uMouthK;
uniform vec3 uMouth;
vec3 crPitch(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x, v.y * c + v.z * s, -v.y * s + v.z * c); }
float crClaw(float t) { return aI.y * uRaise + 0.1 * aI.y * sin(t * 2.4 + aK.y * 3.0); }   // (uTime is declared after this block)`;
const VERT_NORMAL = /* glsl */`
if (aK.x > 1.5 && aK.x < 2.5) objectNormal = crPitch(objectNormal, crClaw(uTime));
#include <defaultnormal_vertex>`;
// legs: tetrapod gait about the rest pose (foot travel along the gait axis, lifted while it swings forward), weighted by the position along the leg; claws: raised about the shoulder and swung out;
// hide: limbs pulled toward their root (a hermit crab's toward the shell mouth), the whole body sinks
const VERT_BODY = /* glsl */`
{
  vec3 p = transformed;
  float part = aK.x;
  if (part > 0.5 && part < 1.5) {
    float ph = aI.w + aK.y, a = aI.x, w = aK.z;
    float sw = cos(ph) * uStride * a * w;
    float lf = max(0.0, -sin(ph)) * uLift * min(1.0, abs(a) * 4.0) * w * w;
    p += (uAxisZ > 0.5 ? vec3(0.0, 0.0, sw) : vec3(sw, 0.0, 0.0)) + vec3(0.0, lf, 0.0);
  } else if (part > 1.5 && part < 2.5) {
    vec3 q = crPitch(p - aP, crClaw(uTime));
    float sg = aP.x >= 0.0 ? 1.0 : -1.0, y = sg * uSpread * aI.y, c = cos(y), s = sin(y);
    p = aP + vec3(q.x * c + q.z * s, q.y, -q.x * s + q.z * c);
  }
  float h = aI.z;
  if (h > 0.0) {
    if (part > 0.5) { vec3 fc = uMouthK > 0.5 ? uMouth : aP; p = mix(p, fc + (p - fc) * uFold, h); }
    p.y -= h * uSink;
  }
  transformed = p;
}
#include <project_vertex>`;

function crabMaterial(id, cfg) {
  const P = SPECS[id], mat = makeCreatureMaterial({ amp: 0, freq: 1, wave: 1 }), u = mat.userData.u, base = mat.onBeforeCompile;
  Object.assign(u, {
    uStride: { value: P.gait.stride }, uLift: { value: P.gait.lift }, uAxisZ: { value: P.gait.axis === 'z' ? 1 : 0 }, uRaise: { value: P.raise }, uSpread: { value: P.spread }, uSink: { value: P.sink },
    uFold: { value: P.fold }, uMouthK: { value: P.mouth ? 1 : 0 }, uMouth: { value: new THREE.Vector3(...(P.mouth || [0, 0, 0])) },
  });
  mat.onBeforeCompile = (shader) => {
    base(shader);   // adds every uniform in `u`
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>' + VERT_DECL).replace('#include <defaultnormal_vertex>', VERT_NORMAL).replace('#include <project_vertex>', VERT_BODY);
  };
  mat.customProgramCacheKey = () => 'crabs';
  mat.color.setScalar(cfg.gain);
  return mat;
}

// ───────────────────────────── ground ─────────────────────────────
const STEP = 1.6;   // terrain.js builds the ground as a 1.6 m grid of field.heightAt, every quad split along its b-c diagonal
const _b = {};
const UNSAFE = new Set(['cave', 'arch', 'wreck', 'vent', 'magma', 'volcano', 'trench', 'canyon']);
const slopeAt = (f, x, z, e = 1.2) => Math.hypot(f.heightAt(x + e, z) - f.heightAt(x - e, z), f.heightAt(x, z + e) - f.heightAt(x, z - e)) / (2 * e);
/** how well the ground at (x, z) suits a kind, 0 = not at all */
const SUIT = {
  lightfoot(f, x, z) { const s = 0.25 + 0.75 * Math.max(f.rockAt(x, z), f.reefAt(x, z) * 0.9); return f.rockAt(x, z) > 0.12 || f.reefAt(x, z) > 0.25 ? s : 0; },
  spidercrab(f, x, z) { return 0.3 + 0.7 * Math.max(f.rockAt(x, z), f.reefAt(x, z) * 0.7); },
  hermitcrab(f, x, z) { const s = 1 - Math.max(f.rockAt(x, z) * 1.4, f.reefAt(x, z) * 0.35) + 0.3 * (f.meadowAt ? f.meadowAt(x, z) : 0); return s > 0.4 ? s : 0; },
};
const SLOPE = { lightfoot: 1.0, spidercrab: 0.8, hermitcrab: 0.5 };
/** ashore: rock of an islet or a volcanic island (the sand of a beach is not a crab's ground), 0 = not at all */
function shoreSuit(f, x, z) {
  const r = f.rockAt(x, z); if (r <= 0.12) return 0;
  const isl = f.places && f.places.islandAt ? f.places.islandAt(x, z) : null;
  return isl && SHORE.types.includes(isl.type) ? 0.25 + 0.75 * r : 0;
}
/** a site for a kind: depth window, suitable ground, outside landmark pads and hot spots (the centre of a patch); a spider crab's acceptance is rolled on the site's stream */
function siteOk(f, id, x, z, rng) {
  const sp = SP[id], d = -f.heightAt(x, z);
  if (d < SEA_MIN[id] + 0.3 || d > sp.max) return false;
  if (f.clearAt && f.clearAt(x, z)) return false;
  if (f.biomeAt) { const b = f.biomeAt(x, z, _b); if ((b.vent || 0) > 0.1 || (b.magma || 0) > 0.1 || (b.trench || 0) > 0.1) return false; }
  if (f.featuresNear) for (const ft of f.featuresNear(x, z, 4)) if (UNSAFE.has(ft.type)) return false;
  const s = SUIT[id](f, x, z);
  if (s <= 0 || slopeAt(f, x, z) > SLOPE[id]) return false;
  return id === 'spidercrab' ? rng() < 0.3 + 0.7 * s : true;
}

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _nv = new THREE.Vector3();
const _tc = new THREE.Color();
const TINT = {
  lightfoot: (r) => (r() < 0.18 ? _tc.setRGB(0.5, 0.55, 0.7) : _tc.setRGB(r.R(0.82, 1.15), r.R(0.85, 1.1), r.R(0.85, 1.1))),   // a dark juvenile now and then
  spidercrab: (r) => _tc.setRGB(r.R(0.85, 1.12), r.R(0.85, 1.1), r.R(0.85, 1.1)),
  hermitcrab: (r) => _tc.setRGB(r.R(0.85, 1.12), r.R(0.85, 1.1), r.R(0.85, 1.1)),
};

const IDLE = 0, WALK = 1, ALERT = 2, FLEE = 3, HIDE = 4;

// ───────────────────────────── a patch ─────────────────────────────
class Patch {
  constructor(group, id, shore = false) {
    this.group = group; this.id = id; this.shore = shore; this.cfg = shore ? SHORE_CFG : CFG[id]; this.P = SPECS[id]; this.sp = SP[id];
    const base = baseGeometry(id), cap = this.cfg.cap, g = new THREE.BufferGeometry();
    g.setIndex(base.index); for (const k of ['position', 'normal', 'color', 'aK', 'aP']) g.setAttribute(k, base.getAttribute(k));   // one set of vertex buffers for every patch of a species
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aI', this.attr);
    this.mesh = new THREE.InstancedMesh(g, group.mats[id], cap);
    this.mesh.matrixAutoUpdate = false; this.mesh.visible = false; this.mesh.count = 0; this.mesh.frustumCulled = true; group.scene.add(this.mesh);
    this.active = false; this.n = 0; this.cx = 0; this.cy = 0; this.cz = 0; this.rad = 1; this.held = false;
    this.rng = null; this.site = null; this.sid = '';   // the plan's site and its stream, set by the group before spawn()
    for (const k of ['x', 'z', 'g', 'yaw', 'tyaw', 'v', 'vt', 'tx', 'tz', 'tm', 'disp', 'hide', 'hideT', 'ph', 'calm', 'size', 'nx', 'ny', 'nz', 'px', 'py', 'pz', 'len']) this[k] = new Float32Array(cap);
    this.st = new Uint8Array(cap); this.dir = new Int8Array(cap); this.inRock = new Uint8Array(cap); this.leaving = new Uint8Array(cap); this.toRock = new Uint8Array(cap);
    this.rocks = [];
  }
  deactivate() { this.active = false; this.mesh.visible = false; this.mesh.count = 0; this.n = 0; this.held = false; }

  // ---- the cached ground: the terrain mesh's own height grid around the patch, and where a crab may walk ----
  /** height of the ground MESH at (x, z) from the cache; the face normal is left in this.gn */
  groundAt(x, z) {
    const n = this.gw, gx = x / STEP - this.i0, gz = z / STEP - this.j0;
    let i = Math.floor(gx), j = Math.floor(gz); i = clamp(i, 0, n - 2); j = clamp(j, 0, n - 2);
    const fx = clamp(gx - i, 0, 1), fz = clamp(gz - j, 0, 1), H = this.hs, a = H[j * n + i], b = H[j * n + i + 1], c = H[(j + 1) * n + i], d = H[(j + 1) * n + i + 1];
    let h, dx, dz;
    if (fx + fz <= 1) { dx = b - a; dz = c - a; h = a + dx * fx + dz * fz; } else { dx = d - c; dz = d - b; h = d + (c - d) * (1 - fx) + (b - d) * (1 - fz); }
    const l = Math.hypot(dx, STEP, dz); this.gn[0] = -dx / l; this.gn[1] = STEP / l; this.gn[2] = -dz / l;
    return h;
  }
  /** may a crab stand at (x, z)? (the nearest grid vertex was suitable and free at spawn; a shore crab also needs the ground under it inside the land window, whatever the slope does between the vertices) */
  okAt(x, z) {
    const n = this.gw, i = Math.round(x / STEP - this.i0), j = Math.round(z / STEP - this.j0);
    if (!(i >= 0 && j >= 0 && i < n && j < n && this.ok[j * n + i] === 1)) return false;
    if (this.shore) { const h = this.groundAt(x, z); return h >= SHORE.lo && h <= SHORE.hi; }
    return true;
  }
  /** shore: is the ground along the straight line to (tx, tz) inside the land window? (a crab never runs through the water or over a crest to a boulder) */
  landLine(x, z, tx, tz) {
    const steps = Math.ceil(Math.hypot(tx - x, tz - z) / 0.4);
    for (let q = 1; q <= steps; q++) { const h = this.groundAt(x + ((tx - x) * q) / steps, z + ((tz - z) * q) / steps); if (h < SHORE.lo || h > SHORE.hi + 0.5) return false; }
    return true;
  }
  /** build the cache for a patch centred at (x, z): heights, suitability (depth window or, ashore, the land window; ground kind, slope, boulders) and the boulders themselves */
  buildGround(f, x, z) {
    const id = this.id, c = this.cfg, sp = this.sp, shore = this.shore, H = c.home + 2.2 * STEP, n = Math.ceil((2 * H) / STEP) + 2;
    this.i0 = Math.floor((x - H) / STEP); this.j0 = Math.floor((z - H) / STEP); this.gw = n; this.gn = [0, 1, 0];
    this.hs = new Float32Array(n * n); this.ok = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) this.hs[j * n + i] = f.heightAt((this.i0 + i) * STEP, (this.j0 + j) * STEP);
    // boulders (terrain.js decor colliders [x, y, z, r, hardness]) within reach of the patch: they block walking, hardness 1 ones are crevices
    const t = this.group.game.terrain, cc = [], reach = H + 8, rocks = []; this.rocks = rocks;
    for (let cz = Math.floor((z - reach) / 64); cz <= Math.floor((z + reach) / 64); cz++) for (let cx = Math.floor((x - reach) / 64); cx <= Math.floor((x + reach) / 64); cx++) {
      const ch = t.chunks.get(t.key(cx, cz)); if (!ch) continue;
      const k = ch.colliders;
      for (let i = 0; i < k.length; i += 5) { if ((k[i] - x) ** 2 + (k[i + 2] - z) ** 2 > reach * reach) continue; cc.push(k[i], k[i + 2], k[i + 3]); if (k[i + 4] === 1) rocks.push({ x: k[i], z: k[i + 2], r: k[i + 3] }); }
    }
    const lim = (c.home + 0.8) ** 2, slopeMax = shore ? SHORE.slope : SLOPE[id];
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const wx = (this.i0 + i) * STEP, wz = (this.j0 + j) * STEP, k = j * n + i;
      if ((wx - x) ** 2 + (wz - z) ** 2 > lim) continue;
      const h = this.hs[k], d = -h;
      if (shore) { if (h < SHORE.lo || h > SHORE.hi) continue; } else if (d < SEA_MIN[id] + 0.3 || d > sp.max) continue;
      if (Math.hypot(this.hs[k + 1] - this.hs[k - 1], this.hs[k + n] - this.hs[k - n]) / (2 * STEP) > slopeMax) continue;
      if (f.clearAt && f.clearAt(wx, wz)) continue;
      if ((shore ? shoreSuit(f, wx, wz) : SUIT[id](f, wx, wz)) <= 0) continue;
      let free = true; for (let q = 0; q < cc.length; q += 3) { const r = cc[q + 2] * 1.25 + 0.5; if ((cc[q] - wx) ** 2 + (cc[q + 1] - wz) ** 2 < r * r) { free = false; break; } }
      if (free) this.ok[k] = 1;
    }
    if (shore) this.rocks = this.rocks.filter((r) => { const h = this.groundAt(r.x, r.z); return h >= SHORE.lo && h <= SHORE.hi; });   // only boulders on dry ground: a crab hides in one on the island, never in the sea
  }

  // ---- placing ----
  put(i) {
    const s = this.size[i], g = this.g[i];
    _q.setFromUnitVectors(_up, _nv.set(this.nx[i], this.ny[i], this.nz[i])); _q.multiply(_q2.setFromAxisAngle(_up, this.yaw[i]));
    _m.compose(_p.set(this.x[i], g, this.z[i]), _q, _s.setScalar(s)); this.mesh.setMatrixAt(i, _m);
    this.px[i] = this.x[i]; this.py[i] = g + this.P.body * s; this.pz[i] = this.z[i];
  }
  setI(i) { const a = this.attr.array, o = i * 4; a[o] = this.v[i] > 0.001 ? this.dir[i] * Math.min(1, this.v[i] / (0.45 * this.cfg.walk[0])) : 0; a[o + 1] = this.disp[i]; a[o + 2] = this.hide[i]; a[o + 3] = this.ph[i]; }

  /** spawn n crabs around (x, z); false when too few found a place */
  spawn(f, x, z, n, now) {
    const c = this.cfg, G = this.group, R = this.rng.R;
    this.buildGround(f, x, z);
    let k = 0;
    const spread = c.home * (this.id === 'spidercrab' ? 0.2 : 0.35) + 0.25 * n;
    for (let t = 0; t < n * 8 && k < n; t++) {
      const a = R(0, TAU), r = spread * Math.sqrt(R(0.02, 1)), ix = x + Math.sin(a) * r, iz = z + Math.cos(a) * r;
      if (!this.okAt(ix, iz)) continue;
      let near = false; for (let q = 0; q < k; q++) if (Math.hypot(this.x[q] - ix, this.z[q] - iz) < 0.35 * this.size[q]) near = true;
      if (near) continue;
      this.x[k] = ix; this.z[k] = iz; this.g[k] = this.groundAt(ix, iz); this.nx[k] = this.gn[0]; this.ny[k] = this.gn[1]; this.nz[k] = this.gn[2];
      this.size[k] = R(c.size[0], c.size[1]) * sizeMul(this.sp); this.yaw[k] = this.tyaw[k] = R(0, TAU); this.v[k] = this.vt[k] = 0; this.disp[k] = 0; this.hide[k] = this.hideT[k] = 0;
      this.ph[k] = R(0, TAU); this.dir[k] = this.rng.sign(); this.st[k] = IDLE; this.tm[k] = R(0, c.wait[1]); this.calm[k] = 0; this.inRock[k] = this.leaving[k] = this.toRock[k] = 0;
      this.len[k] = this.P.span * this.size[k] * 0.55;
      this.mesh.setColorAt(k, TINT[this.id](this.rng));
      this.put(k); this.setI(k); k++;
    }
    if (k < Math.min(n, this.shore ? 3 : this.id === 'lightfoot' ? 2 : 1)) return false;
    this.n = k; this.mesh.count = k; this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true; this.attr.needsUpdate = true;
    let sy = 0; for (let i = 0; i < k; i++) sy += this.g[i];
    this.cx = x; this.cz = z; this.cy = sy / k;
    this.rad = c.home + 1.5 + this.P.span * c.size[1] * 0.5;
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(this.cx, this.cy + 1, this.cz), this.rad + 2);
    this.active = true; this.mesh.visible = true; this.held = false;
    return true;
  }

  // ---- behaviour ----
  /** choose a hop to a free spot within the home range along a free line; false when none was found */
  pickWalk(i) {
    const c = this.cfg, x = this.x[i], z = this.z[i], R = this.rng.R;
    for (let t = 0; t < 8; t++) {
      const a = R(0, TAU), d = R(c.hop[0], c.hop[1]) * (this.size[i] / c.size[0] > 1.3 ? 1.2 : 1), tx = x + Math.sin(a) * d, tz = z + Math.cos(a) * d;
      if ((tx - this.cx) ** 2 + (tz - this.cz) ** 2 > c.home * c.home) continue;
      let free = true; const steps = Math.ceil(d / 0.4);
      for (let q = 1; q <= steps && free; q++) free = this.okAt(x + ((tx - x) * q) / steps, z + ((tz - z) * q) / steps);
      if (!free) continue;
      let crowd = false; for (let q = 0; q < this.n; q++) if (q !== i && Math.hypot(this.x[q] - tx, this.z[q] - tz) < 0.3 * this.size[q] * (this.P.span / 0.2)) crowd = true;
      if (crowd) continue;
      this.tx[i] = tx; this.tz[i] = tz; this.vt[i] = R(c.walk[0], c.walk[1]) * speedK; this.st[i] = WALK; this.toRock[i] = 0; this.leaving[i] = 0;
      return true;
    }
    return false;
  }
  /** run away from the sub: to the nearest boulder that is not on the sub's side, else a stretch of free ground away from it; hermit crabs (runMax 0) and crabs with nowhere to go hide on the spot */
  startFlee(i, sub) {
    const c = this.cfg, x = this.x[i], z = this.z[i], ax = x - sub.pos.x, az = z - sub.pos.z, al = Math.hypot(ax, az) || 1;
    this.disp[i] = Math.max(this.disp[i], 0.3); this.calm[i] = 0;
    let best = null, bd = c.runMax;
    for (const r of this.rocks) {
      const dx = r.x - x, dz = r.z - z, d = Math.hypot(dx, dz) - r.r * 0.5;
      if (d > bd || (dx * ax + dz * az) < -0.25 * Math.hypot(dx, dz) * al || (this.shore && !this.landLine(x, z, r.x, r.z))) continue;
      bd = d; best = r;
    }
    if (best) {   // inside the boulder's mass: it is gone from view; the first strides are the crab's own
      const dx = x - best.x, dz = z - best.z, dl = Math.hypot(dx, dz) || 1;
      this.tx[i] = best.x + (dx / dl) * best.r * 0.45; this.tz[i] = best.z + (dz / dl) * best.r * 0.45; this.toRock[i] = 1;
    } else if (c.runMax > 0) {
      let d = 0; const ux = ax / al, uz = az / al;
      while (d < Math.min(c.runMax * 0.7, 5) && this.okAt(x + ux * (d + 0.5), z + uz * (d + 0.5)) && (x + ux * (d + 0.5) - this.cx) ** 2 + (z + uz * (d + 0.5) - this.cz) ** 2 < c.home * c.home) d += 0.5;
      this.tx[i] = x + ux * d; this.tz[i] = z + uz * d; this.toRock[i] = 0;
    } else { this.tx[i] = x; this.tz[i] = z; this.toRock[i] = 0; }
    this.vt[i] = c.run * speedK; this.st[i] = FLEE; this.hideT[i] = 0;
  }

  /** one step of every crab; `reach` is how far the sub is noticed (m, times this kind's sensitivity) */
  tick(dt, now, sub, dc, reach) {
    if (this.held) return;
    const c = this.cfg, n = this.n, noticed = dc - this.rad <= reach * shyK + 0.5, P = this.P, sideways = P.gait.axis === 'x', R = this.rng.R;
    let dirtyM = false, dirtyI = false;
    for (let i = 0; i < n; i++) {
      const f = noticed ? alarm(sub, this.px[i], this.py[i], this.pz[i], c.sens * shyK) : 0, v0 = this.v[i], y0 = this.yaw[i], d0 = this.disp[i], h0 = this.hide[i];
      // --- decide ---
      let st = this.st[i];
      if (st <= ALERT) {   // idle, walking or watching the sub
        if (f > c.thr) this.startFlee(i, sub);
        else if (f > c.alert) { if (st !== ALERT) { this.st[i] = ALERT; this.vt[i] = 0; } this.calm[i] = 0; }
        else if (st === ALERT && (this.calm[i] += dt) > 1.4) { this.st[i] = IDLE; this.tm[i] = R(0.5, 2); }
        st = this.st[i];
      }
      if (st === IDLE) {
        this.vt[i] = 0; this.tm[i] -= dt;
        if (this.tm[i] <= 0 && !this.pickWalk(i)) this.tm[i] = R(c.wait[0], c.wait[1]) + 1;
      } else if (st === HIDE) {
        this.tm[i] -= dt;
        if (this.tm[i] <= 0) {
          if (f < c.thr * 0.7) {   // out again; one that sank into a boulder steps out of it
            this.hideT[i] = 0;
            if (this.hide[i] < 0.5) {
              if (!this.inRock[i]) { this.st[i] = IDLE; this.tm[i] = R(c.wait[0], c.wait[1]); }
              else if (this.leaveRock(i)) this.st[i] = WALK; else { this.tm[i] = 6; this.hideT[i] = c.hideMax; }
            }
          } else this.tm[i] = 1;
        }
      }
      // --- steer and move ---
      st = this.st[i];
      let wantYaw = this.yaw[i], go = 1;
      if (st === WALK || st === FLEE) {
        const dx = this.tx[i] - this.x[i], dz = this.tz[i] - this.z[i], d = Math.hypot(dx, dz);
        if (d < 0.03 + 0.05 * this.size[i]) {   // arrived
          this.vt[i] = 0; this.leaving[i] = 0;
          if (st === FLEE) { this.st[i] = HIDE; this.hideT[i] = this.toRock[i] ? c.hideMax : c.hideFlat ?? c.hideMax; this.tm[i] = R(c.rest[0], c.rest[1]); if (this.toRock[i]) this.inRock[i] = 1; } else { this.st[i] = IDLE; this.tm[i] = R(c.wait[0], c.wait[1]); }
        } else {
          const hd = Math.atan2(dx, dz);
          if (sideways) {   // the model's +x or -x leads, whichever takes the smaller turn
            const a1 = hd - Math.PI / 2, a2 = hd + Math.PI / 2;
            if (Math.abs(angDiff(this.yaw[i], a1)) <= Math.abs(angDiff(this.yaw[i], a2))) { wantYaw = a1; this.dir[i] = 1; } else { wantYaw = a2; this.dir[i] = -1; }
          } else { wantYaw = hd; this.dir[i] = 1; }
          go = clamp(1 - Math.abs(angDiff(this.yaw[i], wantYaw)) / 1.1, 0, 1);
        }
      } else if (st === ALERT) wantYaw = Math.atan2(sub.pos.x - this.x[i], sub.pos.z - this.z[i]);
      const ey = angDiff(this.yaw[i], wantYaw);
      if (ey !== 0) { const step = c.turn * dt; this.yaw[i] += Math.abs(ey) <= step ? ey : Math.sign(ey) * step; }
      if (this.vt[i] > 0 || this.v[i] > 0) {
        const vt = this.vt[i] * go; this.v[i] += (vt - this.v[i]) * (1 - Math.exp(-dt * c.acc));
        if (vt === 0 && this.v[i] < 0.004) this.v[i] = 0;
        if (this.v[i] > 0) {
          const hd = sideways ? this.yaw[i] + this.dir[i] * (Math.PI / 2) : this.yaw[i], mv = this.v[i] * dt;
          this.x[i] += Math.sin(hd) * mv; this.z[i] += Math.cos(hd) * mv;
          this.ph[i] = (this.ph[i] + Math.min(40, (TAU * this.v[i]) / (4 * P.gait.stride * this.size[i])) * dt) % (TAU * 64);
          this.g[i] = this.groundAt(this.x[i], this.z[i]);
          const k = Math.min(1, dt * 6), l0 = this.nx[i] + (this.gn[0] - this.nx[i]) * k, l1 = this.ny[i] + (this.gn[1] - this.ny[i]) * k, l2 = this.nz[i] + (this.gn[2] - this.nz[i]) * k, l = Math.hypot(l0, l1, l2);
          this.nx[i] = l0 / l; this.ny[i] = l1 / l; this.nz[i] = l2 / l;
          this.px[i] = this.x[i]; this.pz[i] = this.z[i]; this.py[i] = this.g[i] + P.body * this.size[i];
        }
      }
      // --- pose: claws up while watching (a hiding spider crab keeps them up; a fleeing crab half), hide in and out ---
      st = this.st[i];
      const dT = st === ALERT || (st === HIDE && this.id === 'spidercrab') ? 1 : st === FLEE ? 0.35 : 0, dd = dT - this.disp[i];
      if (dd !== 0) { const r = (dd > 0 ? 3 : 1.2) * dt; this.disp[i] += Math.abs(dd) <= r ? dd : Math.sign(dd) * r; }
      const dh = (st === HIDE ? this.hideT[i] : 0) - this.hide[i];
      if (dh !== 0) { const r = (dh > 0 ? 3 : 0.8) * dt; this.hide[i] += Math.abs(dh) <= r ? dh : Math.sign(dh) * r; }
      if (this.v[i] > 0 || v0 > 0 || this.yaw[i] !== y0) { this.put(i); dirtyM = true; }
      if (this.v[i] > 0 || v0 > 0 || this.disp[i] !== d0 || this.hide[i] !== h0) { this.setI(i); dirtyI = true; }
    }
    if (dirtyM) this.mesh.instanceMatrix.needsUpdate = true;
    if (dirtyI) this.attr.needsUpdate = true;
  }
  /** a crab inside a boulder walks out to free ground nearby; false when there is none */
  leaveRock(i) {
    const R = this.rng.R, r = this.nearestRock(this.x[i], this.z[i]); if (!r) { this.inRock[i] = 0; return true; }
    const a0 = Math.atan2(this.x[i] - r.x, this.z[i] - r.z);
    for (let t = 0; t < 12; t++) {
      const a = a0 + (t % 2 ? 1 : -1) * Math.ceil(t / 2) * 0.5, d = r.r * 1.25 + 0.6, tx = r.x + Math.sin(a) * d, tz = r.z + Math.cos(a) * d;
      if (!this.okAt(tx, tz)) continue;
      this.tx[i] = tx; this.tz[i] = tz; this.vt[i] = R(this.cfg.walk[0], this.cfg.walk[1]) * speedK; this.leaving[i] = 1; this.toRock[i] = 0; this.inRock[i] = 0;
      return true;
    }
    return false;
  }
  nearestRock(x, z) { let b = null, bd = 1e9; for (const r of this.rocks) { const d = Math.hypot(r.x - x, r.z - z); if (d < bd) { bd = d; b = r; } } return b; }
  /** test helper: freeze the crabs (no behaviour) with the given pose; hold(null) lets them behave again */
  hold(pose) {
    if (pose === null) { this.held = false; return this; }
    this.held = true; const { speed = 0, disp = 0, hide = 0 } = pose;
    for (let i = 0; i < this.n; i++) { this.v[i] = speed; this.disp[i] = disp; this.hide[i] = hide; this.setI(i); }
    this.attr.needsUpdate = true; return this;
  }
}

// ───────────────────────────── the group ─────────────────────────────
const COUNT = (id, rng) => { const c = CFG[id].count; return rng.int(c[0], c[1]); };
const SITES = new Map();
/** the crab sites of an island, a pure function of the island (cached per copy of the island: the sites are in the frame of `isl`, whose frame offset is isl.sx, isl.sz): { s: [x, z ...] flat rock spots of shore.js plus a ring of samples on the first dry ground from the sea, u: 0..1, the island hosts crabs when u < the share } */
function shoreSites(f, isl) {
  const key = isl.sx || isl.sz ? isl.id + '@' + (isl.sx || 0) + ',' + (isl.sz || 0) : isl.id;
  let hit = SITES.get(key); if (hit) return hit;
  const s = [];
  const near = (x, z) => { for (let q = 0; q < s.length; q += 2) if ((s[q] - x) ** 2 + (s[q + 1] - z) ** 2 < 25) return true; return false; };
  for (const sp of shoreSpots(f, isl, 'rock')) if (sp.y >= SHORE.lo && sp.y <= SHORE.hi && !near(sp.x, sp.z)) s.push(sp.x, sp.z);
  const rng = mulberry32(hash2(isl.id | 0, 31, (isl.seed | 0) + 0x5a12)), big = !!isl.big, rays = big ? 120 : 40, d0 = big ? Math.min(isl.R, isl.r * 1.25 + 30) : isl.R;   // a big island: more rays, a shorter and coarser march in from just outside its shore
  for (let a = 0; a < rays; a++) {
    const th = ((a + rng()) / rays) * TAU, c = Math.cos(th), sn = Math.sin(th);
    for (let d = d0; d > 1; d -= big ? 2 : 0.8) {
      const x = isl.x + c * d, z = isl.z + sn * d, h = f.heightAt(x, z);
      if (h < 0.5) continue;   // the first dry ground from the sea
      if (h <= SHORE.hi - 0.2 && shoreSuit(f, x, z) > 0 && slopeAt(f, x, z) <= SHORE.slope && !near(x, z)) s.push(x, z);
      break;
    }
  }
  hit = { s, u: mulberry32(hash2(isl.id | 0, 29, (isl.seed | 0) + 0x5a11))() };
  if (SITES.size > 80) SITES.clear();
  SITES.set(key, hit);
  return hit;
}
class CrabsGroup {
  constructor() { this.id = 'crabs'; this.patches = []; this.mats = {}; this.defs = {}; this.shoreDef = null; this.plan = null; this.retry = {}; this.acc = 0; this.now = 0; this.field = null; this.game = null; this.scene = null; }
  init(game) {
    this.game = game; this.field = game.field; this.scene = game.scene; const plan = this.plan = game.fauna.plan;
    for (const id of Object.keys(CFG)) {
      baseGeometry(id);   // (the hermit crab's shell mouth is known after the build)
      this.mats[id] = crabMaterial(id, CFG[id]);
      for (let i = 0; i < CFG[id].patches; i++) this.patches.push(new Patch(this, id));
      this.retry[id] = 0;
      this.defs[id] = plan.define('crabs.' + id, { dens: DENS[id], minD: CFG[id].ring[0], maxD: CFG[id].ring[1], test: (s, r, f, g) => g.testSite(id, s, r, f), species: () => id, clim: id });
    }
    for (let i = 0; i < SHORE.patches; i++) this.patches.push(new Patch(this, 'lightfoot', true));
    this.retry.shore = 0;
    this.shoreDef = plan.define('crabs.shore', { dens: 0, cap: SHORE.cap, species: () => 'lightfoot' });   // feature-bound: one entity site per crab site of an island (plan.entity), no cell sites
    game.fauna.addGroup(this);
  }
  live(id, shore = false) { let k = 0; for (const p of this.patches) if (p.active && p.id === id && p.shore === shore) k++; return k; }
  /** a patch is switched off by distance (or hidden): its site may be claimed again in the window, so a revisit shows the identical patch */
  retire(p) { this.plan.release(p.site); p.deactivate(); }
  update(dt, sub) {
    dt = Math.min(dt, 0.1); this.now += dt;
    const now = this.now, rb = 3 + Math.pow(sub.speed, 1.4) * 3.2, nz = stealth.noise;
    for (const p of this.patches) {
      if (!p.active) continue;
      const dc = Math.hypot(p.cx - sub.pos.x, p.cz - sub.pos.z);
      if (dc > 170) { this.retire(p); continue; }
      if (dc - p.rad > p.cfg.act) continue;
      p.tick(dt, now, sub, dc, rb * p.cfg.sens * nz);
    }
    this.acc += dt;
    if (this.acc < 0.5) return;
    const step = this.acc, plan = this.plan; this.acc = 0;
    for (const id of Object.keys(CFG)) {
      this.retry[id] -= step;   // a site whose patch could not be built waits a moment before the next claim (it comes back identical, so asking again at once would only repeat the build)
      if (this.retry[id] > 0 || this.live(id) >= CFG[id].target) continue;
      const site = plan.claim(this.defs[id], sub, spawnMul(SP[id], 'crabs'), this.field, this);
      if (!site) continue;
      if (!this.spawn(id, site.x, site.z, COUNT(id, site.rng), false, site)) { plan.release(site); this.retry[id] = 2; }
    }
    this.retry.shore -= step;
    if (shoreHost > 0 && this.retry.shore <= 0 && this.live('lightfoot', true) < SHORE.target) {   // the crabs of the islands
      const site = this.findShore(sub, spawnMul(SP.lightfoot, 'crabs'));
      if (site) { plan.use(site); if (!this.spawn('lightfoot', site.x, site.z, COUNT('lightfoot', plan.rngOf(site)), true, site)) { plan.release(site); this.retry.shore = 2; } }
    }
  }
  /**
   * The plan's test of a site of kind `id`, once per site: built terrain around it (else not decidable yet), clear of the other patches (a patch of the same kind that is alive stays so while the sub is near:
   * the site would stay crowded, so it is dropped for the window), then the old spot filters (depth window, ground, hot spots, a spider crab's acceptance roll on the site's stream)
   */
  testSite(id, s, rng, f) {
    if (!this.loaded(s.x, s.z)) return DEFER;
    if (this.crowded(s.x, s.z, 14)) return false;
    return siteOk(f, id, s.x, s.z, rng);
  }
  crowded(x, z, r) { for (const p of this.patches) if (p.active && Math.hypot(p.cx - x, p.cz - z) < r) return true; return false; }
  /** does this islet / volcanic island have Sally Lightfoot crabs? (a hash of the island's seed against the share of the debug setting) */
  hosts(isl) { return shoreSites(this.field, isl).u < shoreHost; }
  /**
   * The crab site on an island that hosts crabs to claim next: every crab site of an island has its own stable roll per window (plan.entity, island id and site number); of the admitted ones within SHORE.range of the sub,
   * on built ground and clear of the other patches, the one with the lowest roll. null when there is none; the site carries the place in x, z.
   */
  findShore(sub, rate) {
    const f = this.field, plan = this.plan, sx = sub.pos.x, sz = sub.pos.z;
    let best = null, bx = 0, bz = 0;
    for (const isl of islandsNear(f, sx, sz, SHORE.range + 150, SHORE.types)) {
      if (!this.hosts(isl)) continue;
      const s = shoreSites(f, isl).s;
      for (let q = 0; q < s.length; q += 2) {
        const x = s[q], z = s[q + 1], d = Math.hypot(x - sx, z - sz);
        if (d > SHORE.range || d < 8) continue;
        const e = plan.entity(this.shoreDef, isl.id | 0, q >> 1);
        if (!plan.admit(e, rate, climateMul('lightfoot', x, z)) || (best && e.u >= best.u) || this.crowded(x, z, 14) || !chunksLoaded(this.game, x, z, 12)) continue;
        best = e; bx = x; bz = z;
      }
    }
    if (best) { best.x = bx; best.z = bz; }
    return best;
  }
  /** the terrain under (x, z) and around the patch is built (a crab on unbuilt ground would float in the void once it is) */
  loaded(x, z) { const t = this.game.terrain; for (const [dx, dz] of [[0, 0], [12, 0], [-12, 0], [0, 12], [0, -12]]) if (!t.chunks.has(t.key(Math.floor((x + dx) / 64), Math.floor((z + dz) / 64)))) return false; return true; }
  /** build a patch at (x, z) for `site` (a plan site or a debug site): a free patch, else recycle the farthest one of the kind (a recycled patch's site stays consumed); the patch draws from the site's stream from now on */
  spawn(id, x, z, n, shore, site) {
    const sp = this.game.sub.pos, far = (q) => Math.hypot(q.cx - sp.x, q.cz - sp.z);
    let p = null; for (const q of this.patches) if (q.id === id && q.shore === shore && (!p || (!q.active && p.active) || (q.active === p.active && far(q) > far(p)))) p = q;
    if (p.active) p.deactivate();
    p.rng = this.plan.rngOf(site); p.site = site; p.sid = site.sid;
    if (p.spawn(this.field, x, z, n, this.now)) return p;
    p.site = null; return null;
  }
  /**
   * Every crab that is out and in view, with `info` { display: claws up, out: not pulled in } (+ shore: true on an island) for the stars. Only the photo scorer (which provides emit.cam) sees them: crabs are too small for the sonar.
   */
  sightings(emit) {
    const cam = emit.cam; if (!cam) return;
    for (const p of this.patches) {
      if (!p.active) continue;
      const c = p.cfg, sp = p.sp;
      if (Math.hypot(p.cx - cam.x, p.cy - cam.y, p.cz - cam.z) - p.rad > c.maxDist || emit.occluded(p.cx, p.cy + 0.3, p.cz)) continue;
      for (let i = 0; i < p.n; i++) {
        if (p.hide[i] > 0.5) continue;
        emit(sp, 'big', p.len[i], p.px[i], p.py[i], p.pz[i], { maxDist: c.maxDist, minFrac: c.minFrac, checked: true, info: p.shore ? { display: p.disp[i] > 0.6, out: p.hide[i] < 0.2, shore: true } : { display: p.disp[i] > 0.6, out: p.hide[i] < 0.2 } });
      }
    }
  }
  hideAll() { for (const p of this.patches) if (p.active) this.retire(p); }
  /**
   * Test / debug helper (window.__game.crabs.spawnNear): put a patch of species `id` (n crabs, default as in the game) `dist` metres from the sub, `yawOff` radians off its heading, on ground that is inside the
   * depth window. Returns the patch (patch.hold({ speed, disp, hide }) freezes the crabs in a pose), or null.
   */
  spawnNear(id, dist = 8, n, yawOff = 0, sub = this.game.sub) {
    const f = this.field, sp = SP[id], site = this.plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R, count = n || COUNT(id, site.rng), head = Math.atan2(sub.fwd.x, sub.fwd.z), min = (sub.radius ?? 0.9) + 1.5;
    for (let k = 0; k < 40; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = Math.max(min, dist) + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (depth >= SEA_MIN[id] + 0.3 && depth <= sp.max && this.loaded(x, z)) { site.x = x; site.z = z; const p = this.spawn(id, x, z, count, false, site); if (p) return p; }
    }
    return null;
  }
  /**
   * Test / debug helper (window.__game.crabs.spawnShore): put a shore patch of Sally Lightfoot crabs (n crabs, default as in the game) on the nearest crab site of the nearest islet or volcanic island that is built,
   * whether or not the island hosts crabs in the game. `skip` takes the nth-nearest site. Returns the patch or null.
   */
  spawnShore(n, skip = 0, sub = this.game.sub) {
    const f = this.field, sx = sub.pos.x, sz = sub.pos.z, c = [], site = this.plan.debugSite(sx, sz);
    for (const isl of islandsNear(f, sx, sz, 400, SHORE.types)) { const s = shoreSites(f, isl).s; for (let q = 0; q < s.length; q += 2) c.push([Math.hypot(s[q] - sx, s[q + 1] - sz), s[q], s[q + 1]]); }
    c.sort((a, b) => a[0] - b[0]);
    for (let k = skip; k < c.length; k++) if (chunksLoaded(this.game, c[k][1], c[k][2], 12)) { site.x = c[k][1]; site.z = c[k][2]; const p = this.spawn('lightfoot', c[k][1], c[k][2], n || COUNT('lightfoot', site.rng), true, site); if (p) return p; }
    return null;
  }
}

// Encyclopedia 3D view: the rest pose, tinted with the in-sea brightness gain
for (const id of Object.keys(CFG)) registerModel(id, { geometry: () => staticGeometry(id), tint: new THREE.Color().setScalar(CFG[id].gain), kind: 'single' });

export const crabs = new CrabsGroup();
export default { name: 'crabs', init(game) { crabs.init(game); game.crabs = crabs; } };
