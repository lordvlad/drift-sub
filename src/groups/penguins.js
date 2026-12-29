import * as THREE from 'three';
import { FAST } from '../spawnplan.js';
import { registerSpecies, spawnMul, sizeMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { registerModel } from '../models/registry.js';
import { registerSetting } from '../settings.js';
import { PENGUIN_SHEETS } from '../data/penguin-sheets.js';
import * as PM from '../models/penguins.js';
import { sea } from '../sea.js';
import { climateMul } from '../climate.js';
import { bus } from '../bus.js';
import { shared } from '../materials.js';
import { alarm } from '../fauna.js';
import { hash2 } from '../noise.js';
import { drift } from '../drift.js';
import { wrap } from '../world-size.js';
import { meshHeight, islandsNear, loaded, blockedAt, shoreSpots } from '../shore.js';
import { bump } from '../hull.js';
import { bergGround } from '../ice-frame.js';
import { floePlane, PLANE, floeEdge, FLOE_UP, FLOE_STRIDE, floeThick } from '../seaice.js';
import { climateAt } from '../climate.js';

/**
 * Penguins of the cold south (fauna.addGroup): emperor, Adelie and gentoo penguin.
 * One instanced mesh per species (a flipper beat / fold and feet vertex shader, see penguinMaterial) and one for the grey chicks, a pool of members per species. Two kinds of party share the pool:
 *   rafts    3-12 penguins in the water, from the spawn plan (cell sites, thinned by the climate row: polar south, a few in the cold south temperate sea). FLOAT (bobbing, preening, turning to a calm sub), TRAVEL
 *            (a leg to a waypoint, either PORP: fast, in arcs out of the water with a splash on each exit and entry, or FLY: underwater flight, flipper beats, a breath now and then), CURIOUS (a calm sub within 100 m:
 *            they come over, circle it at 3-7 m underwater and follow it, then wander off) and FLEE (a fast sub: a burst of porpoising or a deep dive away).
 *   colonies 6-30 penguins standing on an island ledge (shoreSpots 'rock'), an iceberg ledge (game.ice.spots) or an ice floe (game.ice.floesNear): STAND (fidgets: turns, flipper stretches, preening bows), WADDLE (short
 *            walks, rolling from side to side), then WALK down the spot's path to the water, SLIDE on the belly along the second half of it, DROP in with a splash on bus 'splash' and swim away as a raft party; after 45-140 s of
 *            fishing a penguin comes back (BACK: swims to the edge, HOP: a ballistic hop out onto the ledge, CLIMB: waddles up the path). Some colonies have grey chicks. Positions on a berg are berg-local and converted every
 *            frame (the berg bobs, rolls and sways), see Host.
 * Which hosts have a colony, of which species, and how many are out is a stable roll of (host seed, 10-minute window) in the spawn plan (`plan.entity`, `plan.admit` with the climate multiplier), like the haul-outs of
 * src/groups/pinnipeds.js; everything after the spawn is reactive. Sightings carry `info` flags (ice, berg, chick, dive, fly) for the stars; `leaping` is true while one is in the air.
 * Test helpers: __game.penguins.spawnNear(id, dist, n, mode), colonyNow(id, n, hostKind), spots / info on `__game.penguins`.
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const TAU = Math.PI * 2;
const G = 9.81;

// ───────────────────────────── species ─────────────────────────────
// zone / where / look: what the encyclopedia shows instead of a depth band; len: body length (m); party: raft size; colony: animals per colony; chicks: share of the colonies with chicks; chick: chick length;
// cruise: underwater flight speed [m/s]; porp: porpoising speed; burst: fleeing speed; slide: belly slide speed; walk: waddle speed; sens: alarm() sensitivity of a standing penguin;
// curious: share of the rafts that come to a calm sub; dep: swimming depth band for a flight leg
export const PENGUINS = [
  { id: 'emperor', name: 'Emperor penguin', cls: 'penguin', zone: 'On the ice and in the sea', where: 'on the ice and in the polar sea', look: 'near icebergs and ice floes in the cold southern sea', min: 0, max: 0,
    value: 170, rare: true, weight: 0.9, len: [1.2, 1.4], party: [3, 9], colony: [8, 22], chicks: 0.45, chick: [0.5, 0.62], cruise: [2.6, 3.6], porp: [4.6, 5.8], burst: 7, slide: [2.4, 3.4], walk: 0.8, sens: 0.5, curious: 0.8, dep: [3, 14],
    act: { night: 0.6, dawn: 1.1, morning: 1.2, day: 1.1, evening: 1.2 } },
  { id: 'adelie', name: 'Adélie penguin', cls: 'penguin', zone: 'On the ice and in the sea', where: 'on the ice and in the polar sea', look: 'near icebergs and ice floes in the cold southern sea', min: 0, max: 0,
    value: 85, weight: 2.4, len: [0.74, 0.86], party: [4, 12], colony: [10, 30], chicks: 0.3, chick: [0.3, 0.38], cruise: [2.4, 3.4], porp: [4.4, 5.6], burst: 6.5, slide: [2.2, 3.2], walk: 0.7, sens: 0.55, curious: 0.9, dep: [2, 10],
    act: { night: 0.6, dawn: 1.1, morning: 1.3, day: 1.2, evening: 1.2 } },
  { id: 'gentoo', name: 'Gentoo penguin', cls: 'penguin', zone: 'On the ice and in the sea', where: 'on the ice and in the polar sea', look: 'near icebergs and ice floes, and on shores in the cold southern sea', min: 0, max: 0,
    value: 100, weight: 1.6, len: [0.84, 0.98], party: [3, 10], colony: [8, 24], chicks: 0.3, chick: [0.34, 0.42], cruise: [2.8, 3.8], porp: [4.8, 6], burst: 7, slide: [2.2, 3.2], walk: 0.72, sens: 0.5, curious: 0.85, dep: [3, 12],
    act: { night: 0.6, dawn: 1.1, morning: 1.3, day: 1.2, evening: 1.2 } },
];
registerSpecies(PENGUINS);
registerSheets(PENGUIN_SHEETS);
const GEO = { emperor: PM.emperorGeometry, adelie: PM.adelieGeometry, gentoo: PM.gentooGeometry };
const GAIN = 1.25;   // the model colours are authored for a preview light; in the polar light a small gain keeps the white belly lively (the sea is darker than the ice)

let rateK = 1, colK = 1, curK = 1, shyK = 1;
registerSetting({ id: 'penguins.rate', group: 'Surface', label: 'Penguin rafts: spawn rate (x, 0 = none)', type: 'number', min: 0, max: 10, step: 0.1, value: 1, toggle: true, apply: (v) => { rateK = v; } });
registerSetting({ id: 'penguins.colonies', group: 'Surface', label: 'Penguin colonies: share of ice and islands with one (x, 0 = none)', type: 'number', min: 0, max: 4, step: 0.1, value: 1, toggle: true, apply: (v) => { colK = v; } });
registerSetting({ id: 'penguins.curious', group: 'Surface', label: 'Penguins: how many come to look at a calm sub (x, 0 = none)', type: 'number', min: 0, max: 2, step: 0.1, value: 1, apply: (v) => { curK = v; } });
registerSetting({ id: 'penguins.shy', group: 'Surface', label: 'Penguins: fright at a fast sub (x)', type: 'number', min: 0.2, max: 3, step: 0.1, value: 1, apply: (v) => { shyK = v; } });

// ───────────────────────────── material ─────────────────────────────
/**
 * Lambert with vertex colours plus per-instance flippers and feet: instanced attribute aWing = (amp 0..1, fold 0..1, stand 0..1, phase). Everything beyond |x| > uShoulder is flipper:
 * it beats about the shoulder by sin(phase) * amp * 0.75 rad, and `fold` swings it into the hanging pose along the body (a 120 degree turn about (1, 1, -1) through the shoulder pivot uPivot = (y, z), which
 * also turns its broad face sideways). the head and bill bend forward with `stand` about the neck (z = 0.25); aFoot marks the foot vertices: with `stand` they turn about the x axis through uFoot = (y, z) from trailing behind the tail to flat under a standing body.
 * The swimming body is a sleek torpedo (feathers pressed flat); with `stand` the flanks and belly fluff up by uFluff (the lower body widens, the belly bulges forward, the shoulders and the hanging flippers move out with it).
 */
export function penguinMaterial(id) {
  const u = { uShoulder: { value: PM.PENGUIN_SHOULDER[id] }, uFluff: { value: PM.PENGUIN_FLUFF[id] }, uPivot: { value: new THREE.Vector2(PM.PENGUIN_PIVOT[id][1], PM.PENGUIN_PIVOT[id][0]) }, uFoot: { value: new THREE.Vector2(PM.PENGUIN_FOOT[id][1], PM.PENGUIN_FOOT[id][0]) } };
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.userData.u = u;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aWing; attribute float aFoot;
uniform float uShoulder, uFluff; uniform vec2 uPivot, uFoot;
float pgFluff(float z) { return smoothstep(-0.5, -0.35, z) * (1.0 - smoothstep(0.12, 0.27, z)) * (2.0 - smoothstep(-0.25, 0.05, z)); }   // 1 over the chest, up to 2 over the lower body (a standing penguin is pear-shaped)
vec3 pgFold(vec3 p, float fold, float flap) {
  float c = cos(flap), s = sin(flap); p = vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z);
  float th = fold * 2.0944, ct = cos(th), st = sin(th); vec3 k = vec3(0.57735, 0.57735, -0.57735);
  return p * ct + cross(k, p) * st + k * dot(k, p) * (1.0 - ct);
}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
{
  float ax = abs(position.x), sx = position.x < 0.0 ? -1.0 : 1.0, wing = smoothstep(uShoulder, uShoulder + 0.03, ax);
  if (wing > 0.0) { vec3 n = pgFold(vec3(objectNormal.x * sx, objectNormal.y, objectNormal.z), aWing.y, sin(aWing.w) * aWing.x * 0.75); objectNormal = normalize(mix(objectNormal, vec3(n.x * sx, n.y, n.z), wing)); }
  float bk = uFluff * aWing.z * (1.0 - wing) * (1.0 - aFoot) * pgFluff(position.z);
  objectNormal.x /= 1.0 + bk; if (position.y < 0.0) objectNormal.y /= 1.0 + 0.6 * bk; objectNormal = normalize(objectNormal);
  float hb = smoothstep(0.24, 0.31, position.z) * 1.2 * aWing.z, hc = cos(hb), hs = sin(hb);
  objectNormal = vec3(objectNormal.x, objectNormal.y * hc - objectNormal.z * hs, objectNormal.y * hs + objectNormal.z * hc);
}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float ax = abs(position.x), sx = position.x < 0.0 ? -1.0 : 1.0, wing = smoothstep(uShoulder, uShoulder + 0.03, ax);
  if (wing > 0.0) {
    vec3 q = pgFold(vec3(ax - uShoulder, position.y - uPivot.x, position.z - uPivot.y), aWing.y, sin(aWing.w) * aWing.x * 0.75);
    q.x += aWing.y * (0.02 + 0.12 * max(-q.z, 0.0));
    transformed = mix(transformed, vec3(sx * (uShoulder * (1.0 + uFluff * aWing.z) + q.x), uPivot.x + q.y, uPivot.y + q.z), wing);
  }
  if (aFoot > 0.5) {
    float ph = -1.45 * aWing.z, fc = cos(ph), fs = sin(ph), dy = position.y - uFoot.x, dz = position.z - uFoot.y;
    transformed.y = uFoot.x + dy * fc - dz * fs; transformed.z = uFoot.y + dy * fs + dz * fc;
  }
  float bk = uFluff * aWing.z * (1.0 - wing) * (1.0 - aFoot) * pgFluff(position.z);   // the fluffed-up lower body of a standing penguin
  transformed.x *= 1.0 + bk; if (position.y < 0.0) transformed.y *= 1.0 + 0.6 * bk;
  float hb = smoothstep(0.24, 0.31, position.z) * 1.2 * aWing.z, hc = cos(hb), hs = sin(hb), hz = position.z - 0.25;   // a standing penguin holds its head forward: bill level, body upright
  if (hb > 0.0) { transformed.y = position.y * hc - hz * hs; transformed.z = 0.25 + position.y * hs + hz * hc; }
}`);
  };
  mat.customProgramCacheKey = () => 'penguin';
  return mat;
}

// ───────────────────────────── hosts: the ground a colony stands on ─────────────────────────────
const ISLAND = 0, BERG = 1, FLOE = 2;

/** the path of a spot as the colony walks it: [x0, z0, x1, z1 ...] every STEP m from the spot down to the water, the ground height at each point (local), the first point in the water */
const STEP = 1.4;
class Spot {
  constructor(x, z, y, yaw, path, pathY, wi) { this.x = x; this.z = z; this.y = y; this.yaw = yaw; this.path = path; this.pathY = pathY; this.np = path.length / 2; this.plen = (this.np - 1) * STEP; this.wi = wi; this.used = 0; }
}

/**
 * The ground of a colony. Coordinates are LOCAL to the host: an island's local frame is the world frame (heights absolute); an iceberg's is its own (heights above its rest waterline, converted by
 * game.ice.toWorld every frame: it bobs, rolls and sways); a floe's is the world frame in x and z with heights above the local waterline (it floats level with `sea.waterline`).
 */
class Host {
  constructor(kind, game, ref) {
    this.kind = kind; this.game = game; this.ref = ref; this.key = ''; this.berg = null; this.ice = game.ice || null; this.spots = []; this.x = 0; this.z = 0; this.r = 0; this.f = game.field; this.th = 0.15; this.minH = kind === FLOE ? 0.08 : 0.25;
    this.sh = null;   // a floe's outline: { yaw, off, a1, a2, a3 } (src/seaice.js)
  }
  /** local (lx, lh, lz) to world */
  world(lx, lh, lz, out) {
    if (this.kind === BERG) this.ice.toWorld(this.berg, lx, lh, lz, out);
    else if (this.kind === FLOE) out.set(lx, floePlane(this.x, this.z, this.r, this.sh.off, lx, lz) + lh, lz);   // the plate's own plane: it bobs and tilts with the swell like the drawn one
    else out.set(lx, lh, lz);
    return out;
  }
  get yaw() { return this.kind === BERG ? this.berg.yaw : 0; }
  /**
   * The ground under (lx, lz) as the player SEES it: a berg's drawn mesh (not the analytic shape: it lies up to half a metre lower), the terrain's own 1.6 m grid, a floe's top face (the outline polygon
   * of the shader). Returns the local height, -Infinity where there is none; `n` (optional) receives the local unit normal.
   */
  ground(lx, lz, n) {
    if (this.kind === BERG) return bergGround(this.ice, this.berg, lx, lz, n, -Infinity);
    if (this.kind === FLOE) {
      const s = this.sh;
      if (floeEdge(this.r, s.yaw, s.a1, s.a2, s.a3, lx - this.x, lz - this.z, 0.94) > -0.3) return -Infinity;
      if (n) { floePlane(this.x, this.z, this.r, s.off, lx, lz); const l = Math.hypot(PLANE.gx, 1, PLANE.gz); n[0] = -PLANE.gx / l; n[1] = 1 / l; n[2] = -PLANE.gz / l; }
      return this.th;
    }
    return meshHeight(this.f, lx, lz, n || undefined);
  }
  top(lx, lz) { return this.ground(lx, lz, null); }
  /** a local direction (the ground normal) into the world frame (a berg is rolled and pitched by the swell) */
  dirWorld(n, out) {
    out.set(n[0], n[1], n[2]);
    if (this.kind === BERG) out.transformDirection(this.berg.m);
    return out;
  }
  /** the local height of the water at (lx, lz) */
  level(lx, lz) { return this.kind === ISLAND ? sea.waterline(lx, lz) : 0; }
  /** is the host still there (a berg that was recycled is not) */
  refresh() {
    if (this.kind !== BERG) return true;
    const b = this.ice.byId ? this.ice.byId(this.ref.id) : null;
    if (b) { this.berg = b; return true; }
    const l = this._near || (this._near = []); this.ice.near(this.ref.x, this.ref.z, 6, l);
    for (let i = 0; i < l.length; i++) if (l[i].id === this.ref.id) { this.berg = l[i]; return true; }
    return false;
  }
}

/** the spots of an island, as Spots with the ground height of every path point (islands do not move: computed once) and the first path point in the water */
function islandSpots(game, host, isl) {
  const f = game.field, all = shoreSpots(f, isl, 'rock'), out = [];
  for (let k = 0; k < all.length; k++) {
    const s = all[k], p = s.path, n = p.length / 2, py = new Float32Array(n); let wi = n - 1;
    for (let i = 0; i < n; i++) { py[i] = meshHeight(f, p[i * 2], p[i * 2 + 1]); if (wi === n - 1 && py[i] < sea.waterline(p[i * 2], p[i * 2 + 1]) + 0.05 && i > 0) wi = i; }
    out.push(new Spot(s.x, s.z, s.y, s.yaw, p, py, wi));
  }
  return out;
}
/** the spots of an iceberg (game.ice.spots: berg-local, pathY above the rest waterline); the way ends at the ice edge, the water starts one step beyond it */
function bergSpots(game, host, berg) {
  const all = game.ice.spots(berg), out = [];
  for (let k = 0; k < all.length; k++) { const s = all[k], n = s.path.length / 2; let wi = n - 1; for (let i = 1; i < n; i++) if (s.pathY[i] < 0.05) { wi = i; break; } out.push(new Spot(s.x, s.z, s.y, s.yaw, s.path, s.pathY, wi)); }
  return out;
}
const _cl = { w: {} };
/** the host record of the plate at index q of a `game.ice.floesNear` list (src/seaice.js FLOE_STRIDE): its top is FLOE_UP of the thickness over the plate's plane */
const floeHost = (fl, q, key, seed) => ({ kind: FLOE, ref: null, key, seed, x: fl[q], z: fl[q + 1], r: fl[q + 2], th: FLOE_UP * floeThick(fl[q + 2]), sh: { yaw: fl[q + 3], off: fl[q + 4], a1: fl[q + 5], a2: fl[q + 6], a3: fl[q + 7] } });
/** an ice floe has one way down: toward the bearing `a` to the edge of its top face; on a big pan the spot lies at 55 % of the way to the edge (the colony stands on the pan, not at its centre) */
function floeSpot(host, a) {
  const c = Math.cos(a), s = Math.sin(a), sh = host.sh;
  let e = 0; for (let d = 0.25; d < host.r * 1.2; d += 0.25) { if (floeEdge(host.r, sh.yaw, sh.a1, sh.a2, sh.a3, c * d, s * d, 0.94) > -0.3) break; e = d; }
  const d0 = host.r > 8 ? e * 0.55 : 0, n = Math.max(2, Math.ceil((e + 0.1 - d0) / STEP) + 1), p = new Float32Array(n * 2), py = new Float32Array(n).fill(host.th);
  for (let i = 0; i < n; i++) { const d = Math.min(e + 0.1, d0 + i * STEP); p[i * 2] = host.x + c * d; p[i * 2 + 1] = host.z + s * d; }
  return new Spot(host.x + c * d0, host.z + s * d0, host.th, Math.atan2(c, s), p, py, n - 1);
}

// ───────────────────────────── states ─────────────────────────────
const FLOAT = 0, PORP = 1, FLY = 2, CUR = 3, FLEE = 4, BACK = 5, HOP = 6, STAND = 7, WADDLE = 8, WALK = 9, SLIDE = 10, CLIMB = 11, DROP = 12;
const iceState = (s) => s >= STAND && s <= CLIMB;
const M_FLOAT = 0, M_TRAVEL = 1, M_CUR = 2, M_FLEE = 3, LEG_PORP = 0, LEG_FLY = 1;
const STAND_PIT = 1.38;
const CHAIN = [0.2, 0.075, 0.02, 0.115, -0.24, 0.085];   // the hit spheres along the body axis: [z, radius] pairs in body lengths (head and neck, the widest part, the tapering rear), after the sections in models/penguins.js
const splash = (x, y, z, power, dir, vy) => bus.emit('splash', { x, y, z, power, dir, vy });

/** the photo `info` of a sighted penguin by flag bits: 1 on ice, 2 on a berg, 4 colony with chicks (or a chick), 8 diving / leaping, 16 underwater flight */
const INFOS = Array.from({ length: 32 }, (_, m) => (m ? { ...(m & 1 ? { ice: true } : {}), ...(m & 2 ? { berg: true } : {}), ...(m & 4 ? { chick: true } : {}), ...(m & 8 ? { dive: true } : {}), ...(m & 16 ? { fly: true } : {}) } : null));

class Party {
  constructor(pool, k) {
    this.pool = pool; this.k = k; this.active = false; this.sid = ''; this.rng = null; this.host = null; this.hostKey = ''; this.pos = { x: 0, z: 0 }; this.radius = 8;
    this.mode = M_FLOAT; this.mt = 0; this.cool = 0; this.wx = 0; this.wz = 0; this.leg = LEG_PORP; this.R0 = 5; this.dir = 1; this.curious = false; this.dep = 5; this.cr = 3; this.head = 0; this.alarmT = 0;
    this.nW = 0; this.nI = 0; this.cx = 0; this.cz = 0; this.fear = 0; this.fearW = 0; this.chicks = 0; this.fleeP = true; this.t = 0; this.forced = false; this.present = true; this.chk = 0; this.exitYaw = 0; this.trip = 0;
  }
}

// ───────────────────────────── one species ─────────────────────────────
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _g = { x: 0, z: 0 }, _o = new THREE.Vector3(), _o2 = new THREE.Vector3();
const _q2 = new THREE.Quaternion(), _nw = new THREE.Vector3(), _nl = [0, 1, 0], UP = new THREE.Vector3(0, 1, 0);
/** the ground normal of a standing animal as a world tilt (x, z components of the unit normal), clamped: a steep scree slope does not lay the body over */
const TILT = 0.55;
/** distance of two standing bodies' centres in units of the sum of their lengths: a fluffed-up body is 0.36 of its length across (models/penguins.js), the hanging flippers included */
const SPACING = 0.34;
/** the options object of an emit() call (reused: nothing is allocated per sighting) */
const _eo = { maxDist: 220, minFrac: 0.01, flag: null, info: null };

class Pool {
  constructor(scene, sp, group, cap, nParties) {
    this.sp = sp; this.group = group; this.cap = cap; const n = cap;
    this.geo = GEO[sp.id](); this.mat = penguinMaterial(sp.id);
    this.low = PM.lowTable(this.geo, sp.id); this.TNX = new Float32Array(n); this.TNZ = new Float32Array(n);   // low: how far the lowest point of the posed model hangs under the body centre, by pitch (models/penguins.js)
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, n); this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.wing = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); this.wing.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute('aWing', this.wing);
    this.mesh.renderOrder = 3; scene.add(this.mesh);
    const F = () => new Float32Array(n);
    this.P = new Float32Array(n * 3); this.LP = new Float64Array(n * 3); this.LYAW = F(); this.YAW = F(); this.PIT = F(); this.ROL = F(); this.V = F(); this.VY = F(); this.VX = F(); this.VZ = F(); this.SZ = F(); this.TM = F(); this.T2 = F(); this.PH = F(); this.WPH = F();
    this.AMP = F(); this.FOLD = F(); this.FS = F(); this.DL = F(); this.GONE = F(); this.PU = F(); this.DEP = F(); this.OX = F(); this.OZ = F(); this.TX = F(); this.TZ = F(); this.HX = F(); this.HZ = F(); this.GRD = F(); this.EVT = F(); this.YT = F(); this.HT = F(); this.DIVE = F();
    this.ST = new Uint8Array(n); this.ALIVE = new Uint8Array(n); this.PS = new Uint8Array(n); this.EV = new Uint8Array(n); this.GO = new Uint8Array(n); this.AIR = new Uint8Array(n); this.PID = new Int8Array(n).fill(-1); this.SPOT = new Int16Array(n);
    this.hi = 0; this.nAlive = 0; this.parties = Array.from({ length: nParties }, (_, k) => new Party(this, k)); this.leaping = false; this.scanT = 0; this.def = null;
  }
  /** height of the body centre over the ground for a body of length 1 at this pitch (belly down .. standing): the lowest vertex of the model as the shader poses it touches the ground */
  hold(pit) { return PM.lowAt(this.low, pit); }
  free() { for (let i = 0; i < this.cap; i++) if (!this.ALIVE[i]) return i; return -1; }
  freeCount() { return this.cap - this.nAlive; }
  freeParty() { for (const p of this.parties) if (!p.active) return p; return null; }
  freeParties() { let n = 0; for (const p of this.parties) if (!p.active) n++; return n; }
  addMember(p, x, y, z, st, L, R) {
    const i = this.free(); if (i < 0) return -1; const j = i * 3, col = this.mesh.instanceColor;
    this.ALIVE[i] = 1; this.nAlive++; this.hi = Math.max(this.hi, i + 1); this.PID[i] = p.k; this.ST[i] = st; this.SZ[i] = L; this.TNX[i] = 0; this.TNZ[i] = 0;
    this.P[j] = x; this.P[j + 1] = y; this.P[j + 2] = z; this.YAW[i] = R(0, TAU); this.LYAW[i] = 0; this.PIT[i] = 0; this.ROL[i] = 0; this.V[i] = 0; this.VY[i] = 0; this.PH[i] = R(0, TAU); this.WPH[i] = R(0, TAU); this.AMP[i] = 0; this.FOLD[i] = 0.7; this.FS[i] = 0;
    this.DL[i] = 1e9; this.GONE[i] = 0; this.TM[i] = R(2, 12); this.T2[i] = 0; this.PS[i] = 0; this.EV[i] = 0; this.EVT[i] = 0; this.GO[i] = 0; this.AIR[i] = 0; this.DEP[i] = R(1.5, 4); this.SPOT[i] = 0; this.PU[i] = 0; this.DIVE[i] = 0; this.HT[i] = R(0, 0.4); this.GRD[i] = -50;
    const g = GAIN * R(0.94, 1.06); col.setXYZ(i, g * R(0.97, 1.03), g * R(0.97, 1.03), g * R(0.97, 1.03)); col.needsUpdate = true; this.mesh.count = this.hi;
    return i;
  }
  kill(i) {
    this.ALIVE[i] = 0; this.nAlive--; this.PID[i] = -1; this.wing.array.fill(0, i * 4, i * 4 + 4);
    _m.makeScale(0, 0, 0).toArray(this.mesh.instanceMatrix.array, i * 16);
    while (this.hi > 0 && !this.ALIVE[this.hi - 1]) this.hi--;
    this.mesh.count = this.hi; this.mesh.instanceMatrix.needsUpdate = true; this.wing.needsUpdate = true;
  }
  clear() { for (const p of this.parties) this.endParty(p); for (let i = 0; i < this.cap; i++) if (this.ALIVE[i]) this.kill(i); this.leaping = false; }
  endParty(p) {
    if (!p.active) return;
    for (let i = 0; i < this.hi; i++) if (this.ALIVE[i] && this.PID[i] === p.k) this.kill(i);
    this.group.dropChicks(p); if (p.host) this.group.hosting.delete(p.hostKey);
    p.active = false; p.host = null; p.rng = null; p.chicks = 0;
  }

  // ── water modes of a party ──
  waterState(p) { return p.mode === M_FLOAT ? FLOAT : p.mode === M_CUR ? CUR : p.mode === M_FLEE ? FLEE : p.leg === LEG_PORP ? PORP : FLY; }
  setMode(p, mode) {
    p.mode = mode; const w = this.waterState(p);
    for (let i = 0; i < this.hi; i++) {
      if (!this.ALIVE[i] || this.PID[i] !== p.k) continue; const s = this.ST[i];
      if (s <= FLEE && s !== BACK) { this.ST[i] = w; if (w === PORP || (w === FLEE && p.fleeP)) { if (!this.PS[i]) { this.EVT[i] = this.T2[i] = p.rng.R(0.2, 0.6); } } }
    }
  }
  /** a waypoint 30-80 m from the raft (host: from the colony) over water deep enough for the leg; `away`: on the bearing away from the sub */
  pickWp(p, f, sub, away, game) {
    const R = p.rng.R, host = p.host, ox = host ? host.x : p.cx, oz = host ? host.z : p.cz, deep = p.leg === LEG_FLY || p.mode === M_FLEE ? 7 : 3.5;
    const base = away ? Math.atan2(p.cx - sub.pos.x, p.cz - sub.pos.z) : host ? p.exitYaw : p.head;
    for (let k = 0; k < 10; k++) {
      const a = base + (k < 6 ? R(-1.1, 1.1) : R(0, TAU)), d = host ? R(25, 60) : R(30, 80), x = (host ? host.x : p.cx) + Math.sin(a) * d, z = (host ? host.z : p.cz) + Math.cos(a) * d;
      if (f.heightAt(x, z) > -deep || f.heightAt((x + p.cx) * 0.5, (z + p.cz) * 0.5) > -deep * 0.6) continue;
      if (game.ice && this.group.nearBerg(x, z, 6)) continue;
      p.wx = x; p.wz = z; p.head = a; return;
    }
    p.wx = ox + Math.sin(base) * 20; p.wz = oz + Math.cos(base) * 20; p.head = base + Math.PI;
  }
  startTravel(p, f, sub, away, game) {
    const sp = this.sp, R = p.rng.R; p.leg = p.rng() < 0.5 ? LEG_FLY : LEG_PORP; p.dep = R(sp.dep[0], sp.dep[1]);
    p.cr = p.leg === LEG_PORP ? R(sp.porp[0], sp.porp[1]) : R(sp.cruise[0], sp.cruise[1]);
    this.pickWp(p, f, sub, away, game); p.mt = R(40, 80); this.setMode(p, M_TRAVEL);
  }
  startFlee(p, f, sub, game) {
    const sp = this.sp, R = p.rng.R; p.fleeP = sub.pos.y > -6 || p.rng() < 0.55; p.leg = p.fleeP ? LEG_PORP : LEG_FLY; p.dep = R(sp.dep[0], sp.dep[1]);
    this.pickWp(p, f, sub, true, game); p.cr = sp.burst * R(0.85, 1); p.mt = R(6, 11); this.setMode(p, M_FLEE);
  }
  startCur(p) { const R = p.rng.R; p.R0 = R(3.2, 6.6); p.dir = p.rng.sign(); p.mt = R(28, 60); this.setMode(p, M_CUR); }
  partyStep(p, dt, sub, f, game, ctx) {
    const sp = this.sp, R = p.rng.R, host = p.host;
    p.t += dt; p.mt -= dt; p.cool -= dt; p.alarmT -= dt; p.chk -= dt;
    if (p.nW > 0) { p.cx /= p.nW; p.cz /= p.nW; } else if (host) { p.cx = host.x; p.cz = host.z; }
    p.pos.x = p.nW > 0 || !host ? p.cx : host.x; p.pos.z = p.nW > 0 || !host ? p.cz : host.z;
    const ds = Math.hypot(p.cx - sub.pos.x, p.cz - sub.pos.z), calm = sub.speed < 2.6, fw = p.fearW;
    if (p.nW > 0) {
      if (p.mode !== M_FLEE && fw > 0.4) this.startFlee(p, f, sub, game);
      else if (p.mode <= M_TRAVEL && p.curious && p.cool <= 0 && ds < 100 && calm && fw < 0.15 && sub.pos.y > -40) this.startCur(p);
      else if (p.mode === M_CUR && (p.mt <= 0 || (!calm && fw > 0.3))) { p.cool = R(70, 160); this.startTravel(p, f, sub, true, game); }
      else if (p.mode === M_FLEE && p.mt <= 0) { p.cool = R(30, 70); this.startTravel(p, f, sub, false, game); }
      else if (p.mode === M_FLOAT && p.mt <= 0) this.startTravel(p, f, sub, false, game);
      else if (p.mode === M_TRAVEL && (p.mt <= 0 || Math.hypot(p.wx - p.cx, p.wz - p.cz) < 7)) { this.setMode(p, M_FLOAT); p.mt = R(14, 45); }
    }
    if (host) {
      if (p.chk <= 0) {
        p.chk = 0.5; if (!host.refresh()) { this.endParty(p); return false; }
        if (host.kind === BERG) { host.x = host.berg.x; host.z = host.berg.z; }
        p.present = p.forced || this.group.present(host, this.sp.id, ctx);
      }
      if (p.nI > 0 && (p.trip -= dt) <= 0) {   // now and then somebody goes fishing (and a curious one comes over to look at a calm sub)
        p.trip = R(35, 110);
        if (p.nI > 3 && p.alarmT <= 0) this.sendOne(p, R(0, 1.5), calm && ds < 70 && p.curious && p.cool <= 0);
      }
      if (Math.hypot(host.x - sub.pos.x, host.z - sub.pos.z) - host.r > 290) { this.endParty(p); return false; }   // from the rim: a big berg or island (r up to 560 m) is far from its centre when the sub lies at its shore
    } else if (p.nW > 0 && ds > 235) { this.endParty(p); return false; } else if (p.nW === 0) { this.endParty(p); return false; }
    return true;
  }
  /** one standing penguin of the party goes into the sea after `delay` seconds */
  sendOne(p, delay, curious) {
    const n = this.hi, s0 = Math.floor(p.rng() * n);
    for (let k = 0; k < n; k++) { const i = (s0 + k) % n; if (this.ALIVE[i] && this.PID[i] === p.k && this.ST[i] === STAND && this.DL[i] > 1e8) { this.DL[i] = delay; this.GO[i] = curious ? 2 : 1; return i; } }
    return -1;
  }

  // ── per frame ──
  update(dt, sub, game, ctx) {
    const f = ctx.field, W = this.wing.array, arr = this.mesh.instanceMatrix.array, t = this.group.t; let leap = false;
    for (let k = 0; k < this.parties.length; k++) { const p = this.parties[k]; if (p.active) { p.nW = 0; p.nI = 0; p.cx = 0; p.cz = 0; p.fear = 0; p.fearW = 0; } }
    // pass 1: fear, head counts
    for (let i = 0; i < this.hi; i++) {
      if (!this.ALIVE[i]) continue;
      const p = this.parties[this.PID[i]], j = i * 3, st = this.ST[i], ice = iceState(st) || st === HOP;
      const a = alarm(sub, this.P[j], this.P[j + 1], this.P[j + 2], (ice ? this.sp.sens : 0.4) * shyK);
      this.FS[i] += (a - this.FS[i]) * (1 - Math.exp(-dt * (a > this.FS[i] ? 3 : 0.4)));
      if (this.FS[i] > p.fear) p.fear = this.FS[i];
      if (ice) p.nI++; else { p.nW++; p.cx += this.P[j]; p.cz += this.P[j + 2]; if (this.FS[i] > p.fearW) p.fearW = this.FS[i]; }
    }
    for (let k = 0; k < this.parties.length; k++) { const p = this.parties[k]; if (p.active) this.partyStep(p, dt, sub, f, game, ctx); }
    // pass 2: members
    for (let i = 0; i < this.hi; i++) {
      if (!this.ALIVE[i]) continue;
      const p = this.parties[this.PID[i]]; if (!p.active) { this.kill(i); continue; }
      const st = this.ST[i], j = i * 3;
      if (st >= STAND && st <= CLIMB) this.ice(i, dt, sub, p, f, t);
      else if (st === HOP) this.hop(i, dt, p);
      else if (st === DROP) this.drop(i, dt, p, f);
      else this.water(i, dt, sub, f, p, t, game);
      if (this.AIR[i]) leap = true;
      if (this.DIVE[i] > 0) this.DIVE[i] -= dt;
      const pit = this.PIT[i], stand = smooth(0.5, 1.3, pit);
      _q.setFromEuler(_e.set(-pit, this.YAW[i], this.ROL[i]));
      if (st >= STAND && st <= CLIMB) { const tx = this.TNX[i], tz = this.TNZ[i]; if (tx !== 0 || tz !== 0) { _nw.set(tx, Math.sqrt(Math.max(0.2, 1 - tx * tx - tz * tz)), tz); _q2.setFromUnitVectors(UP, _nw); _q.premultiply(_q2); } }   // lying on a slope: the body follows the ground
      _m.compose(_v.set(this.P[j], this.P[j + 1], this.P[j + 2]), _q, _s.setScalar(this.SZ[i])); _m.toArray(arr, i * 16);
      W[i * 4] = this.AMP[i]; W[i * 4 + 1] = this.FOLD[i]; W[i * 4 + 2] = stand; W[i * 4 + 3] = this.WPH[i];
    }
    this.leaping = leap;
    if (this.hi > 0) { this.mesh.instanceMatrix.needsUpdate = true; this.wing.needsUpdate = true; }
  }

  // ── ice: standing, waddling, the way down, belly slide, climbing back ──
  ice(i, dt, sub, p, f, t) {
    const sp = this.sp, host = p.host, j = i * 3, R = p.rng.R, L = this.SZ[i], st = this.ST[i];
    let lx = this.LP[j], lh = this.LP[j + 1], lz = this.LP[j + 2], lyaw = this.LYAW[i], pit = this.PIT[i], rol = 0, amp = 0, fold = 1, v = this.V[i];
    const spot = host.spots[this.SPOT[i]], hy = host.yaw, ds = Math.hypot(this.P[j] - sub.pos.x, this.P[j + 2] - sub.pos.z), k3 = 1 - Math.exp(-dt * 3);
    if (st === STAND) {
      this.TM[i] -= dt;
      if (this.DL[i] > 1e8) {
        const th = (0.26 + 0.28 * this.PH[i] / TAU) * (p.alarmT > 0 ? 0.5 : 1);
        if (this.FS[i] > th || ds < 4 + 0.4 * L || !p.present || (host.kind === ISLAND && sea.waterline(this.P[j], this.P[j + 2]) > this.P[j + 1] - 0.25 * L)) { this.DL[i] = p.present ? R(0, 0.9) : R(1, 20); this.GO[i] = 1; if (p.present) p.alarmT = 7; }
      }
      if (this.DL[i] < 1e8 && (this.DL[i] -= dt) <= 0) { this.DL[i] = 1e9; this.startWalk(i, host, spot, lx, lz); this.ice(i, 0, sub, p, f, t); return; }
      if (this.EV[i]) { this.EVT[i] -= dt; if (this.EVT[i] <= 0) this.EV[i] = 0; }
      else if (this.TM[i] <= 0) {
        const r = p.rng();
        if (r < 0.34) { this.YT[i] = lyaw + R(-1.5, 1.5); this.TM[i] = R(3, 10); }
        else if (r < 0.52) { this.EV[i] = 2; this.EVT[i] = R(1.2, 2.2); this.TM[i] = R(5, 14); }       // a flipper stretch
        else if (r < 0.66) { this.EV[i] = 3; this.EVT[i] = R(1.2, 2); this.TM[i] = R(6, 16); }          // a preening bow
        else if (r < 0.84) { this.pickWalk(i, host, lx, lh, lz, p, R); this.TM[i] = R(4, 12); if (this.ST[i] === WADDLE) { this.GO[i] = 0; this.PIT[i] = pit; return; } }
        else this.TM[i] = R(3, 9);
      }
      if (ds < 30 && this.FS[i] < 0.3 && this.EV[i] === 0) this.YT[i] = Math.atan2(sub.pos.x - this.P[j], sub.pos.z - this.P[j + 2]) - hy;   // looks at a sub that comes near
      lyaw += clamp(angDiff(lyaw, this.YT[i]), -0.9 * dt, 0.9 * dt);
      const bow = this.EV[i] === 3 ? 0.5 * Math.sin(Math.PI * clamp(1 - this.EVT[i] / 1.6, 0, 1)) : 0;
      pit += ((STAND_PIT - bow) - pit) * k3; v = 0;
      if (this.EV[i] === 2) { amp = 0.55; fold = 0.55; this.WPH[i] += dt * 9; } else { fold = 1 - 0.04 * Math.sin(t * 0.9 + this.PH[i]); this.WPH[i] += dt * 1.5; amp = 0.04; }
      rol = 0.012 * Math.sin(t * 0.7 + this.PH[i]);
    } else if (st === WADDLE) {
      const dx = this.TX[i] - lx, dz = this.TZ[i] - lz, d = Math.hypot(dx, dz), hd = Math.atan2(dx, dz);
      lyaw += clamp(angDiff(lyaw, hd), -3 * dt, 3 * dt);
      const want = sp.walk * clamp(d / 0.6, 0.35, 1) * clamp(1 - Math.abs(angDiff(lyaw, hd)) / 1.3, 0.1, 1); v += (want - v) * k3;
      const nx = lx + Math.sin(lyaw) * v * dt, nz = lz + Math.cos(lyaw) * v * dt, h = host.top(nx, nz);
      if (h > -1e8 && Math.abs(h - lh) < 0.6) { lx = nx; lz = nz; lh = h; } else if (!(h > -1e8)) v = 0;
      this.WPH[i] += dt * (7 + 6 * v / sp.walk); rol = 0.14 * Math.sin(this.WPH[i] * 0.5) * clamp(v / sp.walk, 0, 1.2); fold = 0.88 + 0.08 * Math.sin(this.WPH[i] * 0.5 + 1.3); amp = 0.06; pit += (STAND_PIT - 0.05 - pit) * k3;
      if (d < 0.18 || (v < 0.02 && this.T2[i] > 1.5)) {
        this.T2[i] = 0;
        if (this.GO[i]) { this.startWalk(i, host, spot, lx, lz); this.ice(i, 0, sub, p, f, t); return; }
        this.ST[i] = STAND; this.YT[i] = lyaw; this.TM[i] = R(2, 8); v = 0;
      } else this.T2[i] = v < 0.05 ? this.T2[i] + dt : 0;
    } else {   // WALK / CLIMB / SLIDE along the spot's path
      const path = spot.path, py = spot.pathY, np = spot.np, dir = st === CLIMB ? -1 : 1, wEnd = Math.min(spot.plen, spot.wi * STEP);
      if (st === SLIDE) { v += (this.DEP[i] - v) * (1 - Math.exp(-dt * 2.5)); } else v += (sp.walk * 1.05 - v) * k3;   // DEP = this one's slide speed
      this.PU[i] = clamp(this.PU[i] + dir * v * dt, 0, spot.plen);
      const seg = Math.min(np - 2, Math.floor(this.PU[i] / STEP)), fr = this.PU[i] / STEP - seg, a = seg * 2;
      const hd = Math.atan2(path[a + 2] - path[a], path[a + 3] - path[a + 1]) + (dir < 0 ? Math.PI : 0);
      lyaw += clamp(angDiff(lyaw, hd), -3.5 * dt, 3.5 * dt);
      lx = path[a] + (path[a + 2] - path[a]) * fr; lz = path[a + 1] + (path[a + 3] - path[a + 1]) * fr; lh = py[seg] + (py[seg + 1] - py[seg]) * fr;
      if (st === SLIDE) {
        pit += (0 - pit) * (1 - Math.exp(-dt * 8)); amp = 0.4; fold = 0.88; this.WPH[i] += dt * 13; rol = 0.04 * Math.sin(this.WPH[i] * 0.5);
        if (this.PU[i] >= wEnd - 1e-3) { this.startDrop(i, host, p, lx, lh, lz, lyaw, v, hy); return; }
      } else {
        this.WPH[i] += dt * (7 + 6 * v / sp.walk); rol = 0.14 * Math.sin(this.WPH[i] * 0.5) * clamp(v / sp.walk, 0, 1.2); fold = 0.88 + 0.08 * Math.sin(this.WPH[i] * 0.5 + 1.3); amp = 0.06;
        pit += (STAND_PIT - 0.05 - pit) * k3;
        if (st === WALK && this.PU[i] >= Math.max(0.1, Math.min(wEnd - 1.2, wEnd * 0.5))) { this.ST[i] = SLIDE; this.DEP[i] = R(sp.slide[0], sp.slide[1]); this.EV[i] = 0; }
        else if (st === CLIMB && this.PU[i] <= 0.01) { this.ST[i] = WADDLE; this.GO[i] = 0; this.TX[i] = this.HX[i]; this.TZ[i] = this.HZ[i]; v = 0; this.T2[i] = 0; }
      }
    }
    this.V[i] = v; this.LYAW[i] = lyaw; this.PIT[i] = pit; this.ROL[i] = rol; this.AMP[i] = amp; this.FOLD[i] = fold;
    this.LP[j] = lx; this.LP[j + 1] = lh; this.LP[j + 2] = lz;
    // the ground under the feet, as drawn: its height every frame (the mesh of a berg changes with the level of detail, a berg bobs and rolls) and its slope tilts the body, centre on the normal over the contact point
    let tx = 0, tz = 0; const g = host.ground(lx, lz, _nl);
    if (g > -1e8 && Math.abs(g - lh) < 1.2) { lh = g; host.dirWorld(_nl, _nw); tx = clamp(_nw.x, -TILT, TILT); tz = clamp(_nw.z, -TILT, TILT); this.LP[j + 1] = lh; }
    const k6 = 1 - Math.exp(-dt * 6), nx = this.TNX[i] += (tx - this.TNX[i]) * k6, nz = this.TNZ[i] += (tz - this.TNZ[i]) * k6, hh = this.hold(pit) * L;
    host.world(lx, lh, lz, _o); this.P[j] = _o.x + nx * hh; this.P[j + 1] = _o.y + Math.sqrt(Math.max(0.2, 1 - nx * nx - nz * nz)) * hh; this.P[j + 2] = _o.z + nz * hh; this.YAW[i] = lyaw + hy;
  }
  /** a short walk to a free spot of ground close by */
  pickWalk(i, host, lx, lh, lz, p, R) {
    const L = this.SZ[i];
    for (let k = 0; k < 4; k++) {
      const a = R(0, TAU), d = R(0.8, 2.6), x = lx + Math.sin(a) * d, z = lz + Math.cos(a) * d, h = host.top(x, z);
      if (!(h > -1e8) || Math.abs(h - lh) > 0.35 || h < host.level(x, z) + host.minH) continue;
      if (this.crowded(i, p, x, z, L)) continue;
      this.TX[i] = x; this.TZ[i] = z; this.ST[i] = WADDLE; this.GO[i] = 0; this.T2[i] = 0; return;
    }
  }
  /** is another standing, walking or about-to-walk animal of the party too close to (x, z) for a body of length L? (a body is about 0.36 long wide when fluffed up, so the centres keep 0.34 of the two lengths apart) */
  crowded(i, p, x, z, L) {
    for (let q = 0; q < this.hi; q++) {
      if (q === i || !this.ALIVE[q] || this.PID[q] !== p.k || !iceState(this.ST[q])) continue;
      const m = SPACING * (L + this.SZ[q]);
      if (Math.hypot(this.LP[q * 3] - x, this.LP[q * 3 + 2] - z) < m || (this.ST[q] === WADDLE && Math.hypot(this.TX[q] - x, this.TZ[q] - z) < m)) return true;
    }
    return false;
  }
  startWalk(i, host, spot, lx, lz) {
    if (Math.hypot(spot.x - lx, spot.z - lz) > 0.5 && this.ST[i] === STAND) { this.TX[i] = spot.x; this.TZ[i] = spot.z; this.ST[i] = WADDLE; this.GO[i] = 1; this.T2[i] = 0; return; }
    this.ST[i] = WALK; this.PU[i] = 0; this.V[i] = 0; if (this.GO[i] !== 2) this.GO[i] = 0;
    if (spot.wi * STEP < 2.8 && this.ST[i] === WALK) this.PU[i] = 0.1;
  }
  startDrop(i, host, p, lx, lh, lz, lyaw, v, hy) {
    const j = i * 3, spd = Math.max(v, 1.5); host.world(lx, lh + this.hold(0) * this.SZ[i], lz, _o);
    this.P[j] = _o.x; this.P[j + 1] = _o.y; this.P[j + 2] = _o.z; this.VX[i] = Math.sin(lyaw + hy) * spd * 0.9; this.VZ[i] = Math.cos(lyaw + hy) * spd * 0.9; this.VY[i] = 0.7; this.YAW[i] = lyaw + hy;
    this.ST[i] = DROP; this.AIR[i] = 1; this.DIVE[i] = 3; this.V[i] = spd; this.ROL[i] = 0; this.AMP[i] = 0.2; this.FOLD[i] = 0.6;
  }
  drop(i, dt, p, f) {
    const j = i * 3, L = this.SZ[i]; let x = this.P[j] + this.VX[i] * dt, z = this.P[j + 2] + this.VZ[i] * dt, y = this.P[j + 1];
    this.VY[i] -= G * dt; y += this.VY[i] * dt; const wl = sea.waterline(x, z), h = Math.hypot(this.VX[i], this.VZ[i]);
    this.PIT[i] += (clamp(Math.atan2(this.VY[i], h), -1.2, 0.5) - this.PIT[i]) * (1 - Math.exp(-dt * 6)); this.FOLD[i] = 0.5; this.AMP[i] = 0.1;
    this.P[j] = x; this.P[j + 1] = y; this.P[j + 2] = z;
    if (y <= wl + 0.1 * L && this.VY[i] < 0) {   // into the sea
      splash(x, wl, z, 0.18 + 0.22 * Math.min(L, 1.4) / 1.4, 'in', this.VY[i]);
      this.AIR[i] = 0; this.V[i] = h * 0.6 + 1.2; this.VY[i] = -2.4; this.PS[i] = 0; this.DEP[i] = p.rng.R(1.8, 4); this.GONE[i] = p.rng.R(45, 140); this.HT[i] = 0;
      if (p.nW === 0) { p.cx = x; p.cz = z; }
      const curious = this.GO[i] === 2; this.GO[i] = 0;
      this.ST[i] = FLY; p.nW++;
      if (curious && p.mode !== M_FLEE) { this.startCur(p); this.ST[i] = CUR; }
      else if (p.alarmT > 0 && p.mode !== M_FLEE) { p.cx = x; p.cz = z; this.startFlee(p, f, this.group.sub, this.group.game); }
      else if (p.mode === M_FLOAT && p.nW <= 1) { p.cx = x; p.cz = z; this.startTravel(p, f, this.group.sub, false, this.group.game); this.ST[i] = this.waterState(p); }
      else this.ST[i] = this.waterState(p);
      const st = this.ST[i]; if (st === PORP || (st === FLEE && p.fleeP)) { this.PS[i] = 0; this.EVT[i] = this.T2[i] = p.rng.R(0.1, 0.4); }
    }
  }
  /** a hop out of the water onto the ledge: a parabola from where it is to the landing point two steps up the path */
  hop(i, dt, p) {
    const j = i * 3, host = p.host, spot = host.spots[this.SPOT[i]], L = this.SZ[i], k = Math.max(0, spot.wi - 2);
    this.T2[i] += dt; const u = clamp(this.T2[i] / this.EVT[i], 0, 1);
    const lx = spot.path[k * 2], lz = spot.path[k * 2 + 1], g = host.ground(lx, lz, null), lh = g > -1e8 && Math.abs(g - spot.pathY[k]) < 1.2 ? g : spot.pathY[k];
    host.world(lx, lh + this.hold(STAND_PIT) * L, lz, _o);
    this.P[j] = this.LP[j] + (_o.x - this.LP[j]) * u; this.P[j + 2] = this.LP[j + 2] + (_o.z - this.LP[j + 2]) * u;
    this.P[j + 1] = this.LP[j + 1] + (_o.y - this.LP[j + 1]) * u + 4 * Math.max(0.4, 0.6 * L) * u * (1 - u);
    this.YAW[i] += clamp(angDiff(this.YAW[i], Math.atan2(_o.x - this.LP[j], _o.z - this.LP[j + 2])), -6 * dt, 6 * dt);
    this.PIT[i] = 0.25 + (STAND_PIT - 0.25) * smooth(0.25, 0.95, u); this.FOLD[i] = 0.4 + 0.6 * smooth(0.5, 1, u); this.AMP[i] = 0.2 * (1 - u); this.ROL[i] = 0; this.WPH[i] += dt * 10;
    if (u >= 1) {
      this.ST[i] = CLIMB; this.AIR[i] = 0; this.PU[i] = k * STEP; this.LP[j] = lx; this.LP[j + 1] = lh; this.LP[j + 2] = lz; this.V[i] = 0.3; this.LYAW[i] = this.YAW[i] - host.yaw; this.FS[i] = 0; p.nI++;
    }
  }

  // ── water ──
  water(i, dt, sub, f, p, t, game) {
    const sp = this.sp, j = i * 3, L = this.SZ[i], R = p.rng.R; let st = this.ST[i];
    let x = this.P[j], y = this.P[j + 1], z = this.P[j + 2], yaw = this.YAW[i], v = this.V[i], pit = this.PIT[i], rol = 0, amp = 0, fold = 0.1;
    const wl = sea.waveSlope(x, z, _g), ky = 1 - Math.exp(-dt * 3);
    if ((this.HT[i] -= dt) <= 0) { this.HT[i] = 0.4 + 0.3 * this.PH[i] / TAU; this.GRD[i] = f.heightAt(x + Math.sin(yaw) * 4, z + Math.cos(yaw) * 4); }
    const shallow = this.GRD[i] > -2.6;
    let tx = x, tz = z, spd = 0, turn = 2, yT = wl;
    if (st === BACK) {   // swim to the edge of the ledge, then hop out
      const host = p.host, spot = host ? host.spots[this.SPOT[i]] : null;
      if (!host || !spot) { this.ST[i] = FLY; return; }
      this.exitPoint(spot, host, _o);
      tx = _o.x; tz = _o.z; spd = 2.6; yT = wl - 0.3 * L;
      if (Math.hypot(tx - x, tz - z) < 1.1 && !shallow || Math.hypot(tx - x, tz - z) < 0.7) {
        this.ST[i] = HOP; this.T2[i] = 0; this.EVT[i] = 0.85; this.LP[j] = x; this.LP[j + 1] = wl - 0.1 * L; this.LP[j + 2] = z; this.AIR[i] = 1; this.DIVE[i] = 1.2; this.PIT[i] = 0.3;
        splash(x, wl, z, 0.14, 'out', 4); return;
      }
      st = FLY;
    } else if (st === FLOAT) {
      tx = p.cx + this.OX[i]; tz = p.cz + this.OZ[i]; const d = Math.hypot(tx - x, tz - z); spd = d > 1.5 ? clamp(d * 0.3, 0.15, 1) : 0; turn = 1.2;
    } else if (st === CUR) {
      const dx = x - sub.pos.x, dz = z - sub.pos.z, d = Math.hypot(dx, dz) || 1, th = Math.atan2(dx, dz), Ri = p.R0 + (i % 3) * 1.1, a = th + p.dir * clamp(0.5 + (d - Ri) * 0.02, 0.35, 1.1);
      tx = sub.pos.x + Math.sin(a) * Ri; tz = sub.pos.z + Math.cos(a) * Ri; spd = 2.1 + clamp((d - Ri) * 0.35, -0.8, 3) + 0.3 * Math.sin(this.PH[i] + t * 0.6); yT = sub.pos.y + 0.9 * Math.sin(t * 0.5 + this.PH[i]); turn = 2.4;
    } else if (st === FLEE) { tx = p.wx + this.OX[i]; tz = p.wz + this.OZ[i]; spd = p.cr; turn = 2.6; yT = wl - p.dep; }
    else { tx = p.wx + this.OX[i] * 1.6; tz = p.wz + this.OZ[i] * 1.6; spd = p.cr; yT = wl - p.dep - this.DEP[i] * 0.4; }
    // heading and speed
    const want = Math.atan2(tx - x, tz - z), dy = angDiff(yaw, want);
    if (st === FLOAT && spd < 0.05) {   // idle: face a calm sub that is near, else wander
      const ds = Math.hypot(sub.pos.x - x, sub.pos.z - z);
      if (ds < 40 && sub.speed < 2) yaw += clamp(angDiff(yaw, Math.atan2(sub.pos.x - x, sub.pos.z - z)), -0.5 * dt, 0.5 * dt); else yaw += 0.07 * Math.sin(t * 0.3 + this.PH[i]) * dt;
    } else yaw += clamp(dy, -turn * dt, turn * dt) * (st === PORP && this.PS[i] ? 0.3 : 1);
    if (shallow && st !== FLOAT && st !== BACK) { yaw += 1.6 * dt; spd *= 0.6; }
    v += clamp(spd - v, -3 * dt, 4 * dt);
    x += Math.sin(yaw) * v * dt; z += Math.cos(yaw) * v * dt;
    this.P[j] = x; this.P[j + 2] = z;
    if (st === FLOAT) { drift.carryAt(this.P, j, 0.5, dt); x = this.P[j]; z = this.P[j + 2]; }
    // vertical
    if (st === PORP || (st === FLEE && p.fleeP)) {
      if (!this.PS[i]) {   // under: a shallow dip, then up and out
        this.T2[i] -= dt; const Tu = this.EVT[i], u = 1 - clamp(this.T2[i] / Tu, 0, 1), dip = 0.45 * Math.min(L, 1.3) + 0.3, yN = wl - dip * Math.sin(Math.PI * u), vy = (yN - y) / Math.max(dt, 1e-3);
        y = yN; pit += (clamp(Math.atan2(vy, Math.max(v, 1)), -1, 1) - pit) * (1 - Math.exp(-dt * 8)); amp = 1; fold = 0; this.WPH[i] += dt * (10 + 2 * v);
        if (u >= 1) { this.PS[i] = 1; this.VY[i] = R(3.4, 4.8) * (0.8 + 0.04 * v); this.AIR[i] = 1; this.DIVE[i] = 1.4; splash(x, wl, z, 0.1 + 0.05 * Math.min(L, 1.4), 'out', this.VY[i]); }
      } else {
        this.VY[i] -= G * dt; y += this.VY[i] * dt; pit += (clamp(Math.atan2(this.VY[i], Math.max(v, 1)), -1.1, 1.1) - pit) * (1 - Math.exp(-dt * 10)); amp = 0.15; fold = 0.55; this.WPH[i] += dt * 8; this.AIR[i] = 1; this.DIVE[i] = 1;
        if (y <= wl && this.VY[i] < 0) { this.PS[i] = 0; this.AIR[i] = 0; y = wl; this.EVT[i] = this.T2[i] = R(0.4, 0.85); splash(x, wl, z, 0.12 + 0.06 * Math.min(L, 1.4), 'in', this.VY[i]); this.VY[i] = 0; }
      }
    } else if (st === FLOAT) {
      y += ((wl - 0.03 * L) - y) * (1 - Math.exp(-dt * 5)); this.AIR[i] = 0; this.PS[i] = 0;   // the slim body rides with its back just out of the water
      const sy = Math.sin(yaw), cy = Math.cos(yaw); let pw = 0.1 + Math.atan(_g.x * sy + _g.z * cy) * 0.7; rol = Math.atan(_g.x * cy - _g.z * sy) * 0.7;
      this.TM[i] -= dt;
      if (this.EV[i]) { this.EVT[i] -= dt; if (this.EV[i] === 1) pw = -0.45; else { amp = 0.5; this.WPH[i] += dt * 9; } fold = this.EV[i] === 1 ? 0.8 : 0.5; if (this.EVT[i] <= 0) this.EV[i] = 0; }
      else { fold = 0.8; this.WPH[i] += dt * 1.2; if (this.TM[i] <= 0) { this.EV[i] = p.rng() < 0.6 ? 1 : 2; this.EVT[i] = R(1.1, 2.2); this.TM[i] = R(5, 18); } }
      pit += (pw - pit) * (1 - Math.exp(-dt * 6));
    } else {   // underwater flight
      this.AIR[i] = 0; this.PS[i] = 0;
      const yMax = wl - 0.24 * L, floor = this.GRD[i] + 1.1 + 0.3 * L; yT = Math.max(Math.min(yT, yMax), Math.min(floor, yMax));
      this.VY[i] += (clamp((yT - y) * 1.3, -2.4, 2.4) - this.VY[i]) * ky; y += this.VY[i] * dt; if (y > yMax) { y = yMax; if (this.VY[i] > 0) this.VY[i] = 0; }
      pit += (clamp(Math.atan2(this.VY[i], Math.max(v, 0.6)), -0.85, 0.85) - pit) * (1 - Math.exp(-dt * 5));
      const glide = Math.sin(t * 0.8 + this.PH[i] * 2) > 0.82 && st !== FLEE; amp = glide ? 0.05 : clamp(0.35 + 0.65 * v / 3.2, 0.2, 1); fold = glide ? 0.75 : 0; this.WPH[i] += dt * (7 + 2.6 * v);   // gliding: the flippers are laid back against the body
      rol = -clamp(angDiff(yaw, want) * 0.25, -0.35, 0.35) * Math.min(1, v / 2);
    }
    // a berg or an island in the way is the waypoint's business (pickWp); the shore shallows turn the animal (above)
    this.V[i] = v; this.YAW[i] = yaw; this.PIT[i] = pit; this.ROL[i] += (rol - this.ROL[i]) * (1 - Math.exp(-dt * 4)); this.AMP[i] = amp; this.FOLD[i] += (fold - this.FOLD[i]) * (1 - Math.exp(-dt * 8));
    this.P[j + 1] = y; this.P[j] = x; this.P[j + 2] = z;
    // a penguin that has fished long enough comes back to its ledge when the sub is far and calm
    if (p.host && this.GONE[i] > 0) this.GONE[i] -= dt;
    else if (p.host && this.GONE[i] <= 0 && st !== BACK && st !== FLEE && p.present && sub.speed < 3 && p.fearW < 0.1) {
      const host = p.host; if (host.spots.length) {
        const spot = host.spots[this.SPOT[i]]; this.exitPoint(spot, host, _o);
        if (Math.hypot(_o.x - sub.pos.x, _o.z - sub.pos.z) > 40 && Math.hypot(_o.x - x, _o.z - z) < 140) { this.ST[i] = BACK; this.GONE[i] = 0; }
      }
    }
  }
  /** the world point in the water just outside the end of a spot's path */
  exitPoint(spot, host, out) {
    const n = spot.np, w = Math.min(spot.wi, n - 1), a = w * 2, b = Math.max(0, w - 1) * 2;
    let dx = spot.path[a] - spot.path[b], dz = spot.path[a + 1] - spot.path[b + 1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const k = host.kind === ISLAND ? 0.4 : 1.1, ex = spot.path[a] + dx * k, ez = spot.path[a + 1] + dz * k;
    if (host.kind === FLOE) return out.set(ex, sea.waterline(ex, ez), ez);   // the water beside the plate
    return host.world(ex, host.level(spot.path[a], spot.path[a + 1]), ez, out);
  }

  sights(emit, sub) {
    const sp = this.sp;
    for (let i = 0; i < this.hi; i++) {
      if (!this.ALIVE[i]) continue; const j = i * 3, st = this.ST[i], p = this.parties[this.PID[i]], ice = iceState(st) || st === HOP;
      const mask = (ice ? 1 | (p.host && p.host.kind === BERG ? 2 : 0) : 0) | (p.chicks > 0 ? 4 : 0) | (this.DIVE[i] > 0 ? 8 : 0) | (st === FLY || st === CUR || st === BACK || (st === FLEE && !p.fleeP) ? 16 : 0);
      _eo.flag = this.AIR[i] ? this : null; _eo.info = INFOS[mask];
      emit(sp, 'big', this.SZ[i] * 1.08, this.P[j], this.P[j + 1] + (ice ? this.SZ[i] * 0.06 : 0), this.P[j + 2], _eo);
    }
  }
}

// ───────────────────────────── chicks ─────────────────────────────
/** Grey chicks: one instanced mesh for every species, standing on the ledge of a colony in berg-local (or island) coordinates; they wobble a little and never leave. */
class Chicks {
  constructor(scene, cap) {
    this.cap = cap; this.geo = PM.chickGeometry(); this.mat = penguinMaterial('chick'); this.low = PM.lowTable(this.geo, 'chick', 1);   // a chick always stands (aWing.z = 1)
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, cap); this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.wing = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.wing.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute('aWing', this.wing); this.mesh.renderOrder = 3; scene.add(this.mesh);
    this.TX = new Float32Array(cap); this.TZ = new Float32Array(cap);   // the ground tilt (x, z of the normal)
    this.ALIVE = new Uint8Array(cap); this.PARTY = new Int16Array(cap).fill(-1); this.POOL = new Int8Array(cap); this.LP = new Float64Array(cap * 3); this.YAW = new Float32Array(cap); this.SZ = new Float32Array(cap); this.PH = new Float32Array(cap); this.P = new Float32Array(cap * 3);
    this.hi = 0; this.n = 0;
  }
  add(party, pool, lx, lh, lz, yaw, L, ph) {
    let i = -1; for (let k = 0; k < this.cap; k++) if (!this.ALIVE[k]) { i = k; break; } if (i < 0) return -1;
    this.ALIVE[i] = 1; this.n++; this.TX[i] = 0; this.TZ[i] = 0; this.hi = Math.max(this.hi, i + 1); this.PARTY[i] = party.k; this.POOL[i] = pool; this.LP[i * 3] = lx; this.LP[i * 3 + 1] = lh; this.LP[i * 3 + 2] = lz; this.YAW[i] = yaw; this.SZ[i] = L; this.PH[i] = ph;
    const c = this.mesh.instanceColor, g = 1.15; c.setXYZ(i, g, g, g); c.needsUpdate = true; this.mesh.count = this.hi; return i;
  }
  remove(i) {
    this.ALIVE[i] = 0; this.n--; this.PARTY[i] = -1; this.wing.array.fill(0, i * 4, i * 4 + 4); _m.makeScale(0, 0, 0).toArray(this.mesh.instanceMatrix.array, i * 16);
    while (this.hi > 0 && !this.ALIVE[this.hi - 1]) this.hi--; this.mesh.count = this.hi; this.mesh.instanceMatrix.needsUpdate = true; this.wing.needsUpdate = true;
  }
  update(dt, t, pools) {
    if (!this.hi) return; const arr = this.mesh.instanceMatrix.array, W = this.wing.array, k6 = 1 - Math.exp(-dt * 6);
    for (let i = 0; i < this.hi; i++) {
      if (!this.ALIVE[i]) continue; const p = pools[this.POOL[i]].parties[this.PARTY[i]], host = p.host; if (!host) { this.remove(i); continue; }
      const L = this.SZ[i], ph = this.PH[i], pit = STAND_PIT - 0.1 + 0.05 * Math.sin(t * 1.3 + ph), rol = 0.05 * Math.sin(t * 0.9 + ph * 2);
      const lx = this.LP[i * 3], lz = this.LP[i * 3 + 2], g = host.ground(lx, lz, _nl);   // on the drawn ground, tilted with its slope
      let tx = 0, tz = 0; if (g > -1e8 && Math.abs(g - this.LP[i * 3 + 1]) < 1.2) { this.LP[i * 3 + 1] = g; host.dirWorld(_nl, _nw); tx = clamp(_nw.x, -TILT, TILT); tz = clamp(_nw.z, -TILT, TILT); }
      const nx = this.TX[i] += (tx - this.TX[i]) * k6, nz = this.TZ[i] += (tz - this.TZ[i]) * k6, hh = PM.lowAt(this.low, pit) * L;
      host.world(lx, this.LP[i * 3 + 1], lz, _o); _o.x += nx * hh; _o.y += Math.sqrt(Math.max(0.2, 1 - nx * nx - nz * nz)) * hh; _o.z += nz * hh; this.P[i * 3] = _o.x; this.P[i * 3 + 1] = _o.y; this.P[i * 3 + 2] = _o.z;
      _q.setFromEuler(_e.set(-pit, this.YAW[i] + host.yaw, rol));
      if (nx !== 0 || nz !== 0) { _nw.set(nx, Math.sqrt(Math.max(0.2, 1 - nx * nx - nz * nz)), nz); _q2.setFromUnitVectors(UP, _nw); _q.premultiply(_q2); }
      _m.compose(_o, _q, _s.setScalar(L)); _m.toArray(arr, i * 16);
      W[i * 4] = Math.max(0, Math.sin(t * 0.37 + ph * 3) - 0.8) * 3; W[i * 4 + 1] = 0.8; W[i * 4 + 2] = 1; W[i * 4 + 3] = t * 12 + ph;
    }
    this.mesh.instanceMatrix.needsUpdate = true; this.wing.needsUpdate = true;
  }
}

// ───────────────────────────── the group ─────────────────────────────
/** share of the hosts (by kind) with a colony at rate 1, and what makes the climate weight of a species at a host */
const HOST = { islet: 0.6, volisland: 0.4, cay: 0.12, berg: 0.75, floe: 0.006 };
const BASE = { emperor: 0.45, adelie: 1, gentoo: 0.7 }, IDS = ['emperor', 'adelie', 'gentoo'], BASE_SUM = 2.15, colW = [0, 0, 0];
/** candidate rafts per km2 and window at rate 1 (src/spawnplan.js), tuned by simulation (see CONTRIBUTING.md) */
const DENS = { emperor: 0.9, adelie: 2.6, gentoo: 1.9 };
const CAPS = { emperor: 64, adelie: 80, gentoo: 64 };
const water = (site, rng, f) => f.heightAt(site.x, site.z) < -6;
const h01 = (key, k) => hash2(key | 0, k, 0x9e17) / 4294967296;
let colShare = 1;
/** the species that holds a colony on a host in a window: a stable roll over the species weighed by their climate affinity at the host; null where none lives (the share of the colony chance the climate leaves goes to `colShare`) */
function colonySpecies(seed, win, x, z) {
  const u = hash2(seed | 0, win, 0x9a31) / 4294967296; let t = 0;
  for (let i = 0; i < 3; i++) t += colW[i] = BASE[IDS[i]] * climateMul(IDS[i], x, z);
  colShare = Math.min(1, t / BASE_SUM * 1.6);
  if (!(t > 0.01)) return null;
  let r = u * t; for (let i = 0; i < 3; i++) { r -= colW[i]; if (r < 0) return IDS[i]; }
  return IDS[2];
}

class PenguinGroup {
  constructor() { this.pm = PM; this.id = 'penguins'; this.pools = []; this.by = {}; this.t = 0; this.game = null; this.sub = null; this.hosting = new Map(); this.ht = 1; this.chicks = null; this._near = []; this._floes = []; this._fl = []; }
  init(game) {
    this.game = game; this.fauna = game.fauna; const plan = game.fauna.plan; let k = 0;
    for (const sp of PENGUINS) {
      const pool = new Pool(game.scene, sp, this, CAPS[sp.id], 4); pool.scanT = 0.17 * k++; this.pools.push(pool); this.by[sp.id] = pool;
      pool.def = plan.define(`penguins.${sp.id}`, { dens: DENS[sp.id], win: FAST, cap: 3, minD: 60, maxD: 190, test: water, species: () => sp.id, clim: sp });
    }
    this.chicks = new Chicks(game.scene, 28);
    this.colDef = plan.define('penguins.colony', { dens: 0, cap: 1 });
    game.fauna.addGroup(this);
  }
  rate(pool, ctx) { return (pool.sp.act[ctx.phase] ?? 1) * (pool.sp.weight / 2) * spawnMul(pool.sp, 'penguins') * rateK; }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1); this.t += dt; this.sub = sub;
    if (sub.pos.y < -46) { for (const p of this.pools) if (p.nAlive) p.clear(); this.chicks.hi && this.clearChicks(); return; }
    const plan = this.fauna.plan, game = this.game;
    for (const pool of this.pools) {
      if (pool.nAlive) pool.update(dt, sub, game, ctx);
      if ((pool.scanT -= dt) > 0) continue; pool.scanT = 0.5;
      const rate = this.rate(pool, ctx); if (!(rate > 0) || pool.freeCount() < pool.sp.party[1] + 2) continue;
      const pp = pool.freeParty(); if (!pp) continue;
      const site = plan.claim(pool.def, sub, rate, ctx.field, ctx); if (site) { if (!this.spawnRaft(pool, site, sub, ctx.field, game)) plan.release(site); }
    }
    this.chicks.update(dt, this.t, this.pools);
    if ((this.ht -= dt) <= 0) { this.ht = 1.5; this.scanHosts(sub, ctx); }
  }
  clearChicks() { for (let i = 0; i < this.chicks.hi; i++) if (this.chicks.ALIVE[i]) this.chicks.remove(i); }
  dropChicks(p) { const c = this.chicks; for (let i = 0; i < c.hi; i++) if (c.ALIVE[i] && c.POOL[i] === p.pool.sp.idx && c.PARTY[i] === p.k) c.remove(i); }
  nearBerg(x, z, r) { const ice = this.game.ice; if (!ice || !ice.near) return false; ice.near(x, z, r, this._near); return this._near.length > 0; }
  /** is the colony of species `id` on `host` out at this time of day? (a fixed roll per host against the species' activity) */
  present(host, id, ctx) { return h01(host.seed || 0, 3) < Math.min(0.96, (SP_BY_ID[id].act[ctx.phase] ?? 1) * 0.8); }

  // ── rafts ──
  /** a raft party at a planned site: floating, or already under way (`mode` 'float' | 'porp' | 'fly' | 'cur' for scripted spawns) */
  spawnRaft(pool, site, sub, f, game, count = null, mode = null) {
    const sp = pool.sp, rng = this.fauna.plan.rngOf(site), R = rng.R, p = pool.freeParty(); if (!p) return false;
    const n = Math.min(count ?? rng.int(sp.party[0], sp.party[1]), pool.freeCount()); if (n < 1) return false;
    p.active = true; p.sid = site.sid; p.rng = rng; p.host = null; p.hostKey = ''; p.t = 0; p.cool = R(0, 20); p.alarmT = 0; p.curious = rng() < Math.min(1, sp.curious * curK); p.fleeP = true; p.chicks = 0; p.forced = false; p.present = true; p.chk = 0; p.trip = 1e9;
    p.head = R(0, TAU); p.cx = site.x; p.cz = site.z; p.pos.x = site.x; p.pos.z = site.z; p.radius = 8; p.R0 = R(3.2, 6.6); p.dir = rng.sign(); p.dep = R(sp.dep[0], sp.dep[1]);
    const m0 = mode || (rng() < 0.6 ? 'float' : 'travel');
    for (let k = 0; k < n; k++) {
      const a = k * 2.4 + R(-0.4, 0.4), d = k ? 1.2 + 0.9 * Math.sqrt(k) * R(0.8, 1.3) : 0, x = site.x + Math.sin(a) * d, z = site.z + Math.cos(a) * d, L = R(sp.len[0], sp.len[1]) * sizeMul(sp);
      const i = pool.addMember(p, x, sea.waterline(x, z) - 0.06 * L, z, FLOAT, L, R); if (i < 0) break;
      pool.OX[i] = Math.sin(a) * d; pool.OZ[i] = Math.cos(a) * d; pool.YAW[i] = p.head + R(-0.5, 0.5); pool.V[i] = 0;
    }
    if (m0 === 'float') { p.mode = M_FLOAT; p.mt = R(8, 35); }
    else if (m0 === 'cur') { p.mode = M_CUR; p.mt = R(30, 60); p.cool = 0; }
    else { p.mode = M_TRAVEL; p.leg = m0 === 'fly' ? LEG_FLY : m0 === 'porp' ? LEG_PORP : (rng() < 0.5 ? LEG_FLY : LEG_PORP); p.cr = p.leg === LEG_PORP ? R(sp.porp[0], sp.porp[1]) : R(sp.cruise[0], sp.cruise[1]); p.mt = R(40, 80); pool.pickWp(p, f, sub, false, game); }
    pool.setMode(p, p.mode);
    for (let i = 0; i < pool.hi; i++) if (pool.ALIVE[i] && pool.PID[i] === p.k && p.mode !== M_FLOAT) { pool.V[i] = p.mode === M_TRAVEL ? p.cr * 0.6 : 2; pool.YAW[i] = Math.atan2(p.wx - pool.P[i * 3], p.wz - pool.P[i * 3 + 2]) + R(-0.3, 0.3); }
    this.fauna.plan.follow(site, p, p.pos);
    return true;
  }

  // ── colonies ──
  scanHosts(sub, ctx) {
    if (sub.pos.y < -30 || colK <= 0) return;
    const plan = this.fauna.plan, game = this.game, f = ctx.field;
    const isl = islandsNear(f, sub.pos.x, sub.pos.z, 260);
    for (let i = 0; i < isl.length; i++) {
      const it = isl[i], key = 'i' + it.id; if (this.hosting.has(key)) continue;
      if (Math.hypot(it.x - sub.pos.x, it.z - sub.pos.z) - (it.rho || it.r) > 150) continue;
      if (game.pinnipeds && game.pinnipeds.hosting && game.pinnipeds.hosting.has(it.id)) continue;
      const site = plan.entity(this.colDef, it.id | 0, 0), id = colonySpecies(it.seed, site.win, it.x, it.z); if (!id) continue;
      if (!plan.admit(site, Math.min(0.95, (HOST[it.type] ?? 0.3) * colK * colShare))) continue;
      const pool = this.by[id]; if (!pool.freeParty() || !this.present({ seed: it.seed }, id, ctx)) continue;
      this.startColony(pool, { kind: ISLAND, ref: it, key, seed: it.seed, x: it.x, z: it.z, r: it.rho || it.r }, ctx, false, 0, site);
    }
    if (game.ice) this.scanIce(sub, ctx, plan);
  }
  scanIce(sub, ctx, plan) {
    const game = this.game, ice = game.ice, bl = this._near;
    if (ice.near) {
      ice.near(sub.pos.x, sub.pos.z, 200, bl);
      for (let i = 0; i < bl.length; i++) {
        const b = bl[i], key = 'b' + b.id, bs = b.f.seed ?? b.id; if (this.hosting.has(key)) continue;
        if (Math.hypot(b.x - sub.pos.x, b.z - sub.pos.z) - (b.f.r || 20) > 150) continue;
        if (game.pinnipeds && game.pinnipeds.hosting && game.pinnipeds.hosting.has('b' + b.id)) continue;
        const site = plan.entity(this.colDef, b.id | 0, 2), id = colonySpecies(bs, site.win, b.x, b.z); if (!id) continue;
        if (!plan.admit(site, Math.min(0.95, HOST.berg * colK * colShare))) continue;
        const pool = this.by[id]; if (!pool.freeParty() || !this.present({ seed: bs }, id, ctx)) continue;
        this.startColony(pool, { kind: BERG, ref: b, key, seed: bs, x: b.x, z: b.z, r: b.f.r || 20 }, ctx, false, 0, site);
      }
    }
    if (ice.floesNear && climateAt(sub.pos.x, sub.pos.z, _cl).w.polar > 0.4) {
      const fl = this._floes; ice.floesNear(sub.pos.x, sub.pos.z, 130, fl);
      for (let q = 0; q + FLOE_STRIDE <= fl.length; q += FLOE_STRIDE) {
        const fx = fl[q], fz = fl[q + 1], fr = fl[q + 2], seed = hash2(Math.round(wrap(fx) * 4), Math.round(wrap(fz) * 4), 0x7f1), key = 'f' + seed; if (this.hosting.has(key) || fr < 2.8) continue;
        const site = plan.entity(this.colDef, seed, 1), id = colonySpecies(seed, site.win, fx, fz); if (!id) continue;
        if (!plan.admit(site, Math.min(0.95, HOST.floe * clamp(fr / 4, 1, 8) * colK * colShare))) continue;   // a big pan is likelier to hold a colony than a small plate
        const pool = this.by[id]; if (pool.freeParties() < 2 || !this.present({ seed }, id, ctx)) continue;   // a floe colony never takes the last party of a pool: the rafts need one
        this.startColony(pool, floeHost(fl, q, key, seed), ctx, false, 0, site);
      }
    }
  }
  /** a colony of `pool` on the host `h` ({ kind, ref, key, seed, x, z, r, th }) from the stream of `site` (an entity site of the plan; scripted calls pass a debug site); false when no spot could be used (terrain not built yet: the site stays fresh) */
  startColony(pool, h, ctx, forced, count, site = this.fauna.plan.debugSite(h.x, h.z)) {
    const game = this.game, f = game.field, sp = pool.sp, plan = this.fauna.plan, p = pool.freeParty(); if (!p) return false;
    const host = new Host(h.kind, game, h.ref); host.key = h.key; host.seed = h.seed; host.x = h.x; host.z = h.z; host.r = h.r; host.th = h.th || 0.15; host.sh = h.sh || null;
    if (h.kind === BERG) { host.berg = h.ref; host.ref = { id: h.ref.id, x: h.ref.x, z: h.ref.z }; }
    const rng = plan.rngOf(site), R = rng.R;
    if (h.kind === ISLAND) host.spots = islandSpots(game, host, h.ref);
    else if (h.kind === BERG) host.spots = bergSpots(game, host, h.ref);
    else host.spots = [floeSpot(host, R(0, TAU))];
    if (!host.spots.length) return false;
    // the colony forms around the spots nearest to the sub
    const sb = game.active.pos, spots = host.spots.slice().sort((a, b) => Math.hypot(a.x - sb.x, a.z - sb.z) - Math.hypot(b.x - sb.x, b.z - sb.z)); host.spots = spots;
    if (h.kind === ISLAND && !spots.some((s) => loaded(game, s.x, s.z, 4))) { if (site.def) site.rng = null; return false; }
    const want = Math.min(pool.freeCount(), count || rng.int(sp.colony[0], sp.colony[1]), h.kind === FLOE ? (h.r > 8 ? 14 : 6) : 99);
    p.active = true; p.sid = site.sid; p.rng = rng; p.host = host; p.hostKey = h.key; p.t = 0; p.cool = R(0, 30); p.alarmT = 0; p.curious = rng() < Math.min(1, sp.curious * curK); p.forced = forced; p.present = true; p.chk = 0.5; p.trip = R(20, 70); p.fleeP = true;
    p.mode = M_FLOAT; p.mt = R(5, 20); p.head = 0; p.exitYaw = spots[0].yaw; p.cx = h.x; p.cz = h.z; p.pos.x = h.x; p.pos.z = h.z; p.radius = Math.max(8, h.r); p.leg = LEG_FLY; p.dep = R(sp.dep[0], sp.dep[1]); p.chicks = 0;
    let k = 0, tries = 0; const hasChicks = rng() < sp.chicks && h.kind !== FLOE;
    while (k < want && tries < want * 12) {
      tries++; const s = spots[(k + (tries % 3 === 0 ? 1 : 0)) % Math.min(spots.length, Math.max(2, Math.ceil(want / 5)))], si = host.spots.indexOf(s);
      const a = R(0, TAU), d = tries < 3 ? 0 : R(0.5, 2.4), lx = s.x + Math.sin(a) * d, lz = s.z + Math.cos(a) * d, L = R(sp.len[0], sp.len[1]) * sizeMul(sp);
      if (h.kind === ISLAND && (!loaded(game, lx, lz, 3) || blockedAt(game, lx, lz, L * 0.4))) continue;
      const top = host.top(lx, lz), ref = h.kind === BERG ? game.ice.topY(host.berg, lx, lz) : top;   // the spots of a berg are heights of the analytic shape: compared with that, the animal stands on the drawn mesh (`top`)
      if (!(top > -1e8) || !(ref > -1e8) || Math.abs(ref - s.y) > 0.4 || ref < host.level(lx, lz) + host.minH) continue;
      if (pool.crowded(-1, p, lx, lz, L)) continue;
      host.world(lx, top + pool.hold(STAND_PIT) * L, lz, _o);
      const i = pool.addMember(p, _o.x, _o.y, _o.z, STAND, L, R); if (i < 0) break;
      const j = i * 3; pool.LP[j] = lx; pool.LP[j + 1] = top; pool.LP[j + 2] = lz; pool.SPOT[i] = si; pool.HX[i] = lx; pool.HZ[i] = lz;
      pool.LYAW[i] = s.yaw + R(-2.2, 2.2); pool.YT[i] = pool.LYAW[i]; pool.PIT[i] = STAND_PIT; pool.FOLD[i] = 1; pool.TM[i] = R(1, 12); pool.YAW[i] = pool.LYAW[i] + host.yaw;
      k++;
    }
    if (k < 1) { pool.endParty(p); if (site.def) site.rng = null; return false; }
    if (hasChicks) {   // grey chicks between the adults
      const nc = Math.min(rng.int(2, 6), 28 - this.chicks.n);
      for (let c = 0, q0 = Math.floor(rng() * pool.hi); c < nc; c++) {
        let ok = false; for (let z = 0; z < pool.hi && !ok; z++) { const q = (q0 + z + c * 3) % pool.hi; if (!pool.ALIVE[q] || pool.PID[q] !== p.k) continue;
          const a = R(0, TAU), d = 0.5 * pool.SZ[q] + 0.2, lx = pool.LP[q * 3] + Math.sin(a) * d, lz = pool.LP[q * 3 + 2] + Math.cos(a) * d, top = host.top(lx, lz);
          if (!(top > -1e8) || Math.abs(top - pool.LP[q * 3 + 1]) > 0.3) continue;
          const L = R(sp.chick[0], sp.chick[1]); if (this.chicks.add(p, pool.sp.idx, lx, top, lz, R(0, TAU), L, R(0, TAU)) >= 0) { p.chicks++; ok = true; } }
      }
    }
    plan.use(site); this.hosting.set(h.key, p); return true;
  }

  // ── fauna group interface ──
  sightings(emit) { const sub = this.game.active; for (const p of this.pools) if (p.nAlive) p.sights(emit, sub); const c = this.chicks; for (let i = 0; i < c.hi; i++) if (c.ALIVE[i]) { const q = this.pools[c.POOL[i]]; _eo.flag = null; _eo.info = INFOS[1 | 4 | (q.parties[c.PARTY[i]].host && q.parties[c.PARTY[i]].host.kind === BERG ? 2 : 0)]; _eo.maxDist = 160; emit(q.sp, 'big', c.SZ[i] * 1.1, c.P[i * 3], c.P[i * 3 + 1], c.P[i * 3 + 2], _eo); _eo.maxDist = 220; } }
  threats(push) { for (const pool of this.pools) for (let i = 0; i < pool.hi; i++) if (pool.ALIVE[i] && (pool.ST[i] === FLEE || pool.ST[i] === SLIDE || pool.ST[i] === DROP)) push({ x: pool.P[i * 3], y: pool.P[i * 3 + 1], z: pool.P[i * 3 + 2], r: 3 }); }
  collide(pos, vel, hull) {
    let best = 0;
    for (const pool of this.pools) for (let i = 0; i < pool.hi; i++) {
      if (!pool.ALIVE[i]) continue; const st = pool.ST[i]; if (iceState(st) || st === HOP) continue;
      const j = i * 3, L = pool.SZ[i], far = L + hull.max; if (Math.abs(pos.x - pool.P[j]) > far || Math.abs(pos.z - pool.P[j + 2]) > far || Math.abs(pos.y - pool.P[j + 1]) > far) continue;
      const cp = Math.cos(pool.PIT[i]), fx = Math.sin(pool.YAW[i]) * cp, fy = Math.sin(pool.PIT[i]), fz = Math.cos(pool.YAW[i]) * cp;   // the body axis (head forward, +pit = head up)
      for (let k = 0; k < CHAIN.length; k += 2) best = Math.max(best, bump(hull, pos, vel, pool.P[j] + fx * CHAIN[k] * L, pool.P[j + 1] + fy * CHAIN[k] * L, pool.P[j + 2] + fz * CHAIN[k] * L, CHAIN[k + 1] * L));
    }
    return best;
  }
  hideAll() { for (const p of this.pools) p.clear(); this.clearChicks(); this.hosting.clear(); }
  get leaping() { return this.pools.some((p) => p.leaping); }
  get breaching() { return false; }

  // ── test helpers ──
  /** a raft of `n` penguins of species `id`, `dist` m ahead of the sub (mode 'float' | 'porp' | 'fly' | 'cur') */
  spawnNear(id = 'adelie', dist = 25, n = 6, mode = 'float', yawOff = 0, sub = this.game.active) {
    const pool = this.by[id], head = Math.atan2(sub.fwd.x, sub.fwd.z) + yawOff, x = sub.pos.x + Math.sin(head) * dist, z = sub.pos.z + Math.cos(head) * dist;
    const p = pool.freeParty(); if (!p) { for (const q of pool.parties) if (q.active && !q.host) { pool.endParty(q); break; } }
    const site = this.fauna.plan.debugSite(x, z); this.fauna.plan.rngOf(site);
    return this.spawnRaft(pool, site, sub, this.game.field, this.game, n, mode) ? pool : null;
  }
  /** a colony of `n` penguins of species `id` on the nearest host within 600 m ('island' | 'berg' | 'floe'), whatever the dice and the time of day say; returns the party or null */
  colonyNow(id = 'adelie', n, kind = 'island', sub = this.game.active) {
    const pool = this.by[id], game = this.game, f = game.field, ctx = { field: f, phase: 'day', profile: f.profile };
    let list = [];
    if (kind === 'island') list = islandsNear(f, sub.pos.x, sub.pos.z, 600).map((it) => ({ kind: ISLAND, ref: it, key: 'i' + it.id, seed: it.seed, x: it.x, z: it.z, r: it.rho || it.r }));
    else if (kind === 'berg' && game.ice) { const bl = []; game.ice.near(sub.pos.x, sub.pos.z, 600, bl); list = bl.map((b) => ({ kind: BERG, ref: b, key: 'b' + b.id, seed: b.f.seed ?? b.id, x: b.x, z: b.z, r: b.f.r || 20 })); }
    else if (kind === 'floe' && game.ice && game.ice.floesNear) { const fl = []; game.ice.floesNear(sub.pos.x, sub.pos.z, 400, fl); for (let q = 0; q + FLOE_STRIDE <= fl.length; q += FLOE_STRIDE) list.push(floeHost(fl, q, 'f' + q + ':' + fl[q], q)); }
    list.sort((a, b) => Math.hypot(a.x - sub.pos.x, a.z - sub.pos.z) - Math.hypot(b.x - sub.pos.x, b.z - sub.pos.z));
    for (const h of list) { const q = this.hosting.get(h.key); if (q) { q.pool.endParty(q); } if (!pool.freeParty()) pool.endParty(pool.parties[0]); if (this.startColony(pool, h, ctx, true, n)) return this.hosting.get(h.key); }
    return null;
  }
}
const SP_BY_ID = Object.fromEntries(PENGUINS.map((s) => [s.id, s]));
PENGUINS.forEach((sp, i) => { sp.idx = i; });

for (const sp of PENGUINS) registerModel(sp.id, { geometry: GEO[sp.id], tint: new THREE.Color().setScalar(GAIN), kind: 'single' });
registerModel('penguinchick', { geometry: PM.chickGeometry, tint: new THREE.Color().setScalar(GAIN), kind: 'single' });   // not a page: the chicks of the colonies (checked by `bun run meshcheck`)

export const penguins = new PenguinGroup();
export default { name: 'penguins', init(game) { penguins.init(game); game.penguins = penguins; } };
