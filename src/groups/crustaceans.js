import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm, stealth, feeders } from '../fauna.js';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSetting } from '../settings.js';
import { registerSheets } from '../bestiary-data.js';
import { CRUSTACEAN_SHEETS } from '../data/crustacean-sheets.js';
import { SPECS, baseGeometry, staticGeometry, lowY, mantisEyeDir } from '../models/crustaceans.js';
import { registerModel } from '../models/registry.js';
import { DEFER, FAST } from '../spawnplan.js';
import { islandsNear, meshHeight, loaded as chunksLoaded } from '../shore.js';
import { hash2, mulberry32 } from '../noise.js';
import { sea } from '../sea.js';
import { wrap } from '../world-size.js';
import { KrillSwarm, KRILL } from './krill.js';

/**
 * Crustaceans (the "crustaceans" fauna group): two lobsters, a mantis shrimp, two barnacles and a krill swarm, drawn larger than life like the crabs and clams (the krill members are NOT: see groups/krill.js).
 *   spinylobster     Caribbean spiny lobster: 1-4 on reef and rock, 3-30 m; no claws, long antennae. By day tucked into a crevice of a boulder (only antennae and eyes show), at night out; a group at night sometimes walks nose to tail in single file
 *   europeanlobster  European lobster: alone on rocky ground, 6-50 m (more often where the sub's places are cool: manta and squid worlds); blue, two big claws that come up when the sub approaches slowly; shelters under rocks by day
 *   peacockmantis    Peacock mantis shrimp: 1-3 burrows on sand and rubble, 3-40 m; sits at the burrow mouth all day, its two eyes swivel on their own and track the sub, backs down into the burrow when the sub comes close, and now and then
 *                    makes a quick club strike at nothing
 *   goosebarnacle    Goose barnacle: clusters of 6-14 stalked barnacles on the wave-washed rocks of islets at the waterline (the cirri open while a wave covers them), on rock outcrops 2-20 m and on wrecks; sessile; the cirri sweep, the plates close when the sub rushes by
 *   giantbarnacle    Giant acorn barnacle: clumps of 2-6 volcano-shaped barnacles on rock 4-40 m (cool bias)
 *   krill            Krill swarm: thousands of tiny translucent shrimps, one draw call, drifting in open water and migrating up at night; parts around the sub and around passing whales and dolphin pods; whales and dolphins steer to a swarm
 *                    within 120 m and slow down to feed (src/fauna.js `feeders`)
 * Ground animals and barnacles are pooled InstancedMesh patches like the echinoderms and crabs (one geometry and material per species, a cached copy of the terrain mesh's heights around a patch, no terrain probe afterwards,
 * lowest point on the ground, `plan.release` when a patch is switched off by distance so a revisit shows the identical patch). The animation is in the vertex shaders (src/models/crustaceans.js has the attributes): legs cycle,
 * antennae sway and lean toward the sub, claws come up, eyes swivel, a mantis shrimp strikes and retreats, cirri sweep and close. Nothing hurts and nothing chases.
 * Photo hook: sightings() reports every animal that is out with `info` for the stars (src/stars.js): hidden, queue, claws, strike, eyes, open, hole, whale. The krill swarm is also a sonar / hydrophone contact (kind 'school').
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

// ───────────────────────────── species ─────────────────────────────
// act: activity by daylight phase (spawn thinning and the hint shop's "most active at night")
export const CRUSTACEANS = [
  { id: 'spinylobster', name: 'Caribbean spiny lobster', cls: 'crustacean', clade: 'crustaceans', habitat: 'reef', min: 3, max: 30, value: 70, weight: 2, party: [1, 4], act: { night: 1.8, dawn: 1.2, morning: 0.7, day: 0.5, evening: 1.3 } },
  { id: 'europeanlobster', name: 'European lobster', cls: 'crustacean', clade: 'crustaceans', min: 6, max: 50, value: 95, weight: 1.1, act: { night: 1.6, dawn: 1.2, morning: 0.8, day: 0.6, evening: 1.3 } },
  { id: 'peacockmantis', name: 'Peacock mantis shrimp', cls: 'crustacean', clade: 'crustaceans', min: 3, max: 40, value: 150, weight: 1, party: [1, 3] },
  { id: 'goosebarnacle', name: 'Goose barnacle', cls: 'crustacean', clade: 'crustaceans', min: 0, max: 25, value: 30, weight: 2, party: [6, 12], zone: 'On wave-washed rocks and wrecks', where: 'on wave-washed rocks, rock outcrops and wrecks', look: 'at the waterline of islets, on rock outcrops and on wrecks' },
  { id: 'giantbarnacle', name: 'Giant acorn barnacle', cls: 'crustacean', clade: 'crustaceans', min: 4, max: 40, value: 90, weight: 0.8, party: [2, 6] },
  { id: 'krill', name: 'Krill', cls: 'school', clade: 'crustaceans', habitat: 'open', min: 4, max: 50, value: 60, weight: 1.2, glow: true },
];
registerSpecies(CRUSTACEANS);
registerSheets(CRUSTACEAN_SHEETS);
const SP = Object.fromEntries(CRUSTACEANS.map((s) => [s.id, s]));
/** the sub's places (profile) change how often the cold-water animals turn up: more in manta and squid worlds */
const COLD = { lemon: 0.8, manta: 1.5, barracuda: 0.5, squid: 1.7 };
/** how far a lobster aims to tuck into a crevice by daylight phase (0 out .. 1 right in); each animal has its own threshold */
const TUCK = {
  spinylobster: { night: 0, dawn: 0.35, morning: 0.85, day: 0.95, evening: 0.4 },
  europeanlobster: { night: 0.1, dawn: 0.4, morning: 0.8, day: 0.9, evening: 0.5 },
};
const NIGHTLY = new Set(['night', 'dawn', 'evening']);

// Tuning. kind: lobster | mantis | barnacle; cap: animals per patch; patches: pooled meshes; target: patches alive at once (a free-slot check before every claim); ring: where a planned site may be built (m from the sub, the plan definition's ring);
// size: model scale (the real animal x this; the clams are x2-5); spread: [base, per sqrt(animal)] radius of the layout; home: radius (m) an animal roams round the patch centre; gap: spacing in animal spans; act: sub distance (m) up to which the patch moves;
// speed: [min, max] walking speed (m/s, in game metres); run: flight speed; turn: turning rate (rad/s); sens: alarm() sensitivity; alert: fright (0..1) that makes it face the sub; thr: fright that sends it hiding; rest: seconds it stays hidden;
// slope: steepest ground; maxDist / minFrac: photo recognition; gain: brightness (as the shellfish); close: barnacles, the fright that closes the plates; hold: seconds they stay shut
const CFG = {
  spinylobster: { kind: 'lobster', cap: 4, patches: 4, target: 3, ring: [14, 70], size: [2.3, 3.1], spread: [2.2, 1.4], home: 9, gap: 1.0, act: 75, speed: [0.25, 0.4], run: 0.9, turn: 1.2, sens: 0.7, alert: 0.18, thr: 0.4, rest: [8, 20], slope: 0.9, tilt: 0.5, maxDist: 70, minFrac: 0.01, gain: 1.6 },
  europeanlobster: { kind: 'lobster', cap: 2, patches: 3, target: 2, ring: [16, 75], size: [1.9, 2.5], spread: [2.6, 1.5], home: 9, gap: 1.0, act: 75, speed: [0.15, 0.3], run: 0.7, turn: 1.0, sens: 0.7, alert: 0.14, thr: 0.5, rest: [10, 24], slope: 1.0, tilt: 0.5, maxDist: 70, minFrac: 0.01, gain: 1.9, claws: true },
  peacockmantis: { kind: 'mantis', cap: 3, patches: 5, target: 4, ring: [12, 60], size: [4.2, 5.4], spread: [1.5, 1.1], home: 5, gap: 2.2, act: 55, speed: [0, 0], run: 0, turn: 0.35, sens: 1.5, alert: 0.1, thr: 0.22, rest: [5, 11], slope: 0.35, tilt: 0.6, maxDist: 55, minFrac: 0.01, gain: 1.7 },
  goosebarnacle: { kind: 'barnacle', cap: 12, patches: 8, target: 6, ring: [14, 85], size: [2.7, 3.6], spread: [0.5, 0.2], act: 40, sens: 0.7, close: 0.3, hold: [5, 12], maxDist: 45, minFrac: 0.012, gain: 1.7 },
  giantbarnacle: { kind: 'barnacle', cap: 6, patches: 4, target: 3, ring: [14, 85], size: [2.2, 3.2], spread: [0.6, 0.3], act: 40, sens: 0.6, close: 0.3, hold: [5, 12], maxDist: 55, minFrac: 0.01, gain: 1.7 },
};
const COUNT = {
  spinylobster: (r) => (r() < 0.4 ? 1 : r.int(2, 4)), europeanlobster: (r) => (r() < 0.8 ? 1 : 2), peacockmantis: (r) => (r() < 0.6 ? 1 : r.int(2, 3)),
  goosebarnacle: (r) => r.int(6, 12), giantbarnacle: (r) => r.int(2, 6),
};
// Plan densities: candidate sites per km2 per 10-minute window at spawn multiplier 1; the ground filter throws most of them away
const DENS = { spinylobster: 420, europeanlobster: 300, peacockmantis: 240, goosebarnacle: 320, giantbarnacle: 190, krill: 4 };
const SEA_MIN = { goosebarnacle: 2 };   // the shallowest water of an underwater goose barnacle cluster (the species' own min is 0: it lives at the waterline too)
let shyK = 1, speedK = 1;
registerSetting({ id: 'crustaceans.shy', group: 'Misc', label: 'Lobsters, mantis shrimp and barnacles: how far they notice the sub (x)', type: 'number', min: 0.2, max: 4, step: 0.1, value: 1, apply: (v) => { shyK = v; } });
registerSetting({ id: 'crustaceans.speed', group: 'Misc', label: 'Lobsters: walking speed (x)', type: 'number', min: 0, max: 10, step: 0.25, value: 1, apply: (v) => { speedK = v; } });
let shoreHost = 0.7;
registerSetting({ id: 'crustaceans.shore', group: 'Misc', label: 'Goose barnacles on islands: share of islets with barnacles (0 = none)', type: 'number', min: 0, max: 1, step: 0.05, value: 0.7, toggle: true, apply: (v) => { shoreHost = v; } });
let hullK = 1;
registerSetting({ id: 'crustaceans.hull', group: 'Misc', label: 'Goose barnacles on wrecks: share of hull spots admitted (x)', type: 'number', min: 0, max: 4, step: 0.25, value: 1, toggle: true, apply: (v) => { hullK = v; } });
let strikeEvery = 1;
registerSetting({ id: 'crustaceans.strike', group: 'Misc', label: 'Mantis shrimp: how often it strikes (x)', type: 'number', min: 0, max: 10, step: 0.25, value: 1, toggle: true, apply: (v) => { strikeEvery = v; } });

// ───────────────────────────── material ─────────────────────────────
// per species animation numbers (model units / rad); see src/models/crustaceans.js for the attributes
const MAT = {
  spinylobster: { ant: 0.035, look: 1.0 },
  europeanlobster: { ant: 0.03, look: 1.0 },
  peacockmantis: { eyeMax: 1.15 },
  goosebarnacle: { beat: 1.1, sweep: 0.9, valve: 0.5, sway: 0.004, h: 0.08 },
  giantbarnacle: { beat: 0.8, sweep: 0.8, valve: 0.42, sway: 0, h: 0.14 },
};
const VERT_COMMON = /* glsl */`
attribute vec3 aK;
attribute vec4 aD;
attribute vec4 aI;`;
// lobster: aI = (gait amplitude and direction, claws raised, hide, gait phase), aJ = unit direction to the sub in the animal's frame. Legs cycle, the claws come up and swing out, the antennae sway and lean toward the sub,
// hiding sinks the body (antenna roots follow the head down, the tips keep their height, the eyes sink halfway)
const VERT_LOBSTER = /* glsl */`
attribute vec3 aJ;
uniform float uStride, uLift, uRaise, uSpread, uSink, uFold, uAnt;
vec3 lbPitch(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x, v.y * c + v.z * s, -v.y * s + v.z * c); }
vec3 crBody(vec3 p) {
  float part = aK.x, a = aI.x, dsp = aI.y, hd = aI.z, ph = aI.w, hs = hd * uSink;
  if (part > 0.5 && part < 1.5) {
    float lp = ph + aK.y, w = aK.z;
    p.z += cos(lp) * uStride * a * w;
    p.y += max(0.0, -sin(lp)) * uLift * min(1.0, abs(a) * 4.0) * w * w;
    p = mix(p, aD.xyz + (p - aD.xyz) * uFold, hd);
  } else if (part > 1.5 && part < 2.5) {
    vec3 q = lbPitch(p - aD.xyz, dsp * uRaise);
    float sg = aD.x >= 0.0 ? 1.0 : -1.0, y = sg * uSpread * dsp, c = cos(y), s = sin(y);
    p = aD.xyz + vec3(q.x * c + q.z * s, q.y, -q.x * s + q.z * c);
    p = mix(p, aD.xyz + (p - aD.xyz) * uFold, hd);
  } else if (part > 2.5 && part < 3.5) {
    float s = aK.z, w = s * s, t = uTime;
    p.x += uAnt * w * (sin(t * 0.8 + aK.y * 3.0 + s * 3.0) + 0.5 * sin(t * 1.7 + aK.y * 5.0 + s * 6.0));
    p.y += uAnt * 0.5 * w * sin(t * 0.6 + aK.y * 2.0 + s * 2.5);
    p.xz += aJ.xz * uAnt * 1.6 * w * aD.w * (1.0 - hd * 0.5);
    p.y -= hs * (1.0 - smoothstep(0.0, 0.3, s));
    return p;
  } else if (part > 4.5 && part < 5.5) {
    p.y += 0.004 * aK.z * sin(uTime * 2.2 + aK.y + ph);
  }
  p.y -= hs * (part > 6.5 ? 0.5 : 1.0);
  return p;
}`;
const NORMAL_LOBSTER = /* glsl */`
if (aK.x > 1.5 && aK.x < 2.5) objectNormal = lbPitch(objectNormal, aI.y * uRaise);
#include <defaultnormal_vertex>`;
// mantis shrimp: aI = (strike, retreat into the burrow, eyes tracking the sub, phase), aJ = unit direction to the sub in the animal's frame. The eyes (part 4, p1 side) swivel about the stalk root toward the sub or, left alone, on their own;
// the raptorial claws (part 8) shoot forward along the body in a strike; everything but the burrow (part 9) backs down the burrow's axis when it retreats
const VERT_MANTIS = /* glsl */`
attribute vec3 aJ;
uniform vec3 uMAxis, uEye;
uniform float uRetreat, uEyeMax;
vec3 crBody(vec3 p) {
  float part = aK.x, strike = aI.x, hide = aI.y, look = aI.z, ph = aI.w;
  if (part > 8.5) return p;
  if (part > 3.5 && part < 4.5) {
    float s = aK.y; vec3 piv = aD.xyz, rest = normalize(vec3(uEye.x * s, uEye.y, uEye.z)), want = normalize(aJ);
    float ind = 0.9 * (1.0 - 0.75 * look);
    vec3 wob = vec3(sin(uTime * 1.1 + ph * 1.3 + s * 2.7), sin(uTime * 0.8 + ph + s * 5.1), sin(uTime * 1.4 + ph * 2.0 - s * 1.9)) * ind;
    vec3 d = normalize(mix(rest, want, look * 0.9) + wob * 0.55);
    vec3 ax = cross(rest, d); float sn = length(ax), cs = dot(rest, d), ang = min(atan(sn, cs), uEyeMax);
    if (sn > 1e-4) { ax /= sn; vec3 q = p - piv; p = piv + q * cos(ang) + cross(ax, q) * sin(ang) + ax * dot(ax, q) * (1.0 - cos(ang)); }
  } else if (part > 7.5) {
    vec3 q = p - aD.xyz; q += uMAxis * dot(q, uMAxis) * 1.15 * strike; q.y -= 0.004 * strike; p = aD.xyz + q;
  } else if (part > 2.5 && part < 3.5) {
    float s = aK.z; p.x += 0.004 * s * s * sin(uTime * 1.3 + aK.y * 2.0 + ph);
  }
  return p - uMAxis * (hide * uRetreat);
}`;
// barnacles: aI = (open, 0, phase, 0). Cirri (part 6; p1 phase, p2 root .. tip, pivot = root) sweep in a rhythm (a quick stroke, a slow recovery) and shrink into the shell when it closes; the two valves (part 7, p1 side) swing apart about the hinge
// and together; the stalk sways with the water
const VERT_BARNACLE = /* glsl */`
uniform float uBeat, uSweep, uValve, uSway, uH;
vec3 crBody(vec3 p) {
  float part = aK.x, open = aI.x, ph = aI.z, hy = clamp(position.y / uH, 0.0, 1.0);
  if (part > 5.5 && part < 6.5) {
    vec3 piv = aD.xyz, q = p - piv;
    float t = uTime * uBeat + ph + aK.y, sw = (sin(t) + 0.35 * sin(2.0 * t + 0.6)) * uSweep * (0.35 + 0.65 * open);
    q *= mix(0.03, 1.0, open);
    float ang = sw * (0.25 + aK.z), c = cos(ang), s = sin(ang);
    p = piv + vec3(q.x, q.y * c - q.z * s, q.y * s + q.z * c);
    p.x += 0.0012 * open * aK.z * sin(uTime * 1.6 + ph * 2.0 + aK.y);
  } else if (part > 6.5) {
    vec3 q = p - aD.xyz; float a = -aK.y * open * uValve, c = cos(a), s = sin(a);
    p = aD.xyz + vec3(q.x * c - q.y * s, q.x * s + q.y * c, q.z);
  }
  p.x += uSway * hy * hy * sin(uTime * 0.9 + ph);
  p.z += uSway * 0.6 * hy * hy * sin(uTime * 0.7 + ph * 1.7);
  return p;
}`;

function material(id, cfg) {
  const P = SPECS[id], M = MAT[id], mat = makeCreatureMaterial({ amp: 0, freq: 1, wave: 1 }), u = mat.userData.u, base = mat.onBeforeCompile;
  let decl, normal = null;
  if (P.kind === 'lobster') {
    Object.assign(u, { uStride: { value: P.gait.stride }, uLift: { value: P.gait.lift }, uRaise: { value: P.raise }, uSpread: { value: P.spread }, uSink: { value: P.sink }, uFold: { value: P.fold }, uAnt: { value: M.ant } });
    decl = VERT_LOBSTER; normal = NORMAL_LOBSTER;
  } else if (P.kind === 'mantis') {
    const ax = new THREE.Vector3(0, Math.sin(P.pitch), Math.cos(P.pitch)), eye = mantisEyeDir();
    Object.assign(u, { uMAxis: { value: ax }, uEye: { value: new THREE.Vector3(...eye) }, uRetreat: { value: P.retreat }, uEyeMax: { value: M.eyeMax } });
    decl = VERT_MANTIS;
  } else {
    Object.assign(u, { uBeat: { value: M.beat }, uSweep: { value: M.sweep }, uValve: { value: M.valve }, uSway: { value: M.sway }, uH: { value: M.h } });
    decl = VERT_BARNACLE;
  }
  mat.onBeforeCompile = (shader) => {
    base(shader);   // adds every uniform in `u`
    shader.vertexShader = shader.vertexShader.replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>' + VERT_COMMON + decl).replace('#include <project_vertex>', 'transformed = crBody(transformed);\n#include <project_vertex>');
    if (normal) shader.vertexShader = shader.vertexShader.replace('#include <defaultnormal_vertex>', normal);
  };
  mat.customProgramCacheKey = () => 'crustaceans-' + id;
  mat.color.setScalar(cfg.gain);
  return mat;
}

// ───────────────────────────── spawn sites ─────────────────────────────
const STEP = 1.6;   // terrain.js builds the ground as a 1.6 m grid of field.heightAt, every quad split along its b-c diagonal
const _b = {};
const UNSAFE = new Set(['cave', 'arch', 'wreck', 'vent', 'magma', 'volcano', 'trench', 'canyon']);
const slopeAt = (f, x, z, e = 1.2) => Math.hypot(f.heightAt(x + e, z) - f.heightAt(x - e, z), f.heightAt(x, z + e) - f.heightAt(x, z - e)) / (2 * e);
/** how well the ground at (x, z) suits a species, 0 = not at all */
const SUIT = {
  spinylobster(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z); return r > 0.15 || e > 0.25 ? 0.3 + 0.7 * Math.max(r, e * 0.9) : 0; },
  europeanlobster(f, x, z) { const r = f.rockAt(x, z); return r > 0.3 ? 0.3 + 0.7 * r : 0; },
  peacockmantis(f, x, z) { const s = 1 - f.rockAt(x, z) * 1.2 - f.reefAt(x, z) * 0.2 - 0.8 * (f.meadowAt ? f.meadowAt(x, z) : 0); return s > 0.35 ? clamp(s, 0, 1) : 0; },
  goosebarnacle(f, x, z) { const r = f.rockAt(x, z); return r > 0.4 ? r : 0; },
  giantbarnacle(f, x, z) { const r = f.rockAt(x, z); return r > 0.4 ? r : 0; },
};
/** a site for a species: depth window, suitable ground and slope, outside landmark pads and hot spots (the centre of a patch); barnacles take any slope (they grow on walls) but need rock */
function siteOk(f, id, x, z) {
  const sp = SP[id], d = -f.heightAt(x, z), min = SEA_MIN[id] ?? sp.min;
  if (d < min + 0.3 || d > sp.max) return false;
  if (f.clearAt && f.clearAt(x, z)) return false;
  if (f.biomeAt) { const b = f.biomeAt(x, z, _b); if ((b.vent || 0) > 0.1 || (b.magma || 0) > 0.1 || (b.trench || 0) > 0.1) return false; }
  if (f.featuresNear) for (const ft of f.featuresNear(x, z, 4)) if (UNSAFE.has(ft.type)) return false;
  if (f.places && f.places.islandAt && f.places.islandAt(x, z) && -f.heightAt(x, z) < 4) return false;   // the waterline of islands has its own sites
  return SUIT[id](f, x, z) > 0 && (CFG[id].kind === 'barnacle' || slopeAt(f, x, z) <= CFG[id].slope);
}

// ───────────────────────────── a ground patch: lobsters and mantis shrimp ─────────────────────────────
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _nv = new THREE.Vector3(), _dv = new THREE.Vector3();
const _tc = new THREE.Color();
const TINT = {
  spinylobster: (r) => _tc.setRGB(r.R(0.85, 1.15), r.R(0.85, 1.1), r.R(0.85, 1.1)),
  europeanlobster: (r) => _tc.setRGB(r.R(0.85, 1.1), r.R(0.85, 1.1), r.R(0.9, 1.15)),
  peacockmantis: (r) => _tc.setRGB(r.R(0.9, 1.1), r.R(0.9, 1.08), r.R(0.9, 1.1)),
  goosebarnacle: (r) => _tc.setScalar(r.R(0.85, 1.15)),
  giantbarnacle: (r) => _tc.setRGB(r.R(0.9, 1.1), r.R(0.88, 1.08), r.R(0.88, 1.08)),
};
const IDLE = 0, WALK = 1, ALERT = 2, TOROCK = 3, HIDE = 4, FOLLOW = 5, OUT = 0, PEEK = 1, IN = 2;

class Patch {
  constructor(group, id) {
    this.group = group; this.id = id; this.cfg = CFG[id]; this.P = SPECS[id]; this.sp = SP[id]; this.kind = this.cfg.kind; this.low = lowY(id);
    const base = baseGeometry(id), cap = this.cfg.cap, g = new THREE.BufferGeometry();
    g.setIndex(base.index); for (const k of ['position', 'normal', 'color', 'aK', 'aD']) g.setAttribute(k, base.getAttribute(k));   // one set of vertex buffers for every patch of a species
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aI', this.attr);
    this.dir = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); this.dir.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aJ', this.dir);
    this.mesh = new THREE.InstancedMesh(g, group.mats[id], cap);
    this.mesh.matrixAutoUpdate = false; this.mesh.visible = false; this.mesh.count = 0; group.scene.add(this.mesh);
    this.active = false; this.n = 0; this.cx = 0; this.cy = 0; this.cz = 0; this.rad = 1; this.held = false; this.dbg = false; this.queue = false; this.qOn = false;
    this.rng = null; this.site = null; this.sid = '';   // the plan's site and its stream, set by the group before spawn()
    for (const k of ['x', 'z', 'g', 'yaw', 'hd', 'v', 'vt', 'tm', 'tx', 'tz', 'nx', 'ny', 'nz', 'qx', 'qy', 'qz', 'qw', 'size', 'ph', 'disp', 'hide', 'hideT', 'peak', 'until', 'px', 'py', 'pz', 'fr', 'spd', 'thr', 'strike', 'sT', 'look', 'gait', 'rx', 'rz', 'rr', 'eyeT']) this[k] = new Float32Array(cap);
    this.mode = new Uint8Array(cap); this.sub = new Uint8Array(cap); this.inR = new Uint8Array(cap);
    this.rocks = [];
  }
  deactivate() { this.active = false; this.mesh.visible = false; this.mesh.count = 0; this.n = 0; this.held = false; }

  // ---- the cached ground: the terrain mesh's own height grid around the patch, and where the species may stand ----
  hAt(x, z) {
    const n = this.gw, gx = x / STEP - this.i0, gz = z / STEP - this.j0;
    let i = Math.floor(gx), j = Math.floor(gz); i = clamp(i, 0, n - 2); j = clamp(j, 0, n - 2);
    const fx = clamp(gx - i, 0, 1), fz = clamp(gz - j, 0, 1), H = this.hs, a = H[j * n + i], b = H[j * n + i + 1], c = H[(j + 1) * n + i], d = H[(j + 1) * n + i + 1];
    return fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  }
  okAt(x, z) {
    const n = this.gw, i = Math.round(x / STEP - this.i0), j = Math.round(z / STEP - this.j0);
    return i >= 0 && j >= 0 && i < n && j < n && this.ok[j * n + i] === 1;
  }
  buildGround(f, x, z) {
    const id = this.id, c = this.cfg, sp = this.sp, H = c.home + 5 + 2.2 * STEP, n = Math.ceil((2 * H) / STEP) + 2, dbg = this.dbg;
    this.i0 = Math.floor((x - H) / STEP); this.j0 = Math.floor((z - H) / STEP); this.gw = n;
    this.hs = new Float32Array(n * n); this.ok = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) this.hs[j * n + i] = f.heightAt((this.i0 + i) * STEP, (this.j0 + j) * STEP);
    // boulders (terrain.js decor colliders [x, y, z, r, hardness]) within reach of the patch: they block walking, the bigger hardness 1 ones are the crevices a lobster tucks into
    const t = this.group.game.terrain, cc = [], reach = H + 8, rocks = []; this.rocks = rocks;
    for (let cz = Math.floor((z - reach) / 64); cz <= Math.floor((z + reach) / 64); cz++) for (let cx = Math.floor((x - reach) / 64); cx <= Math.floor((x + reach) / 64); cx++) {
      const ch = t.chunks.get(t.key(cx, cz)); if (!ch) continue;
      const k = ch.colliders;
      for (let i = 0; i < k.length; i += 5) { if ((k[i] - x) ** 2 + (k[i + 2] - z) ** 2 > reach * reach) continue; cc.push(k[i], k[i + 2], k[i + 3]); if (k[i + 4] === 1 && k[i + 3] >= 0.9 && this.kind === 'lobster') rocks.push({ x: k[i], z: k[i + 2], r: k[i + 3] }); }
    }
    const lim = (c.home + 0.8) ** 2;
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const wx = (this.i0 + i) * STEP, wz = (this.j0 + j) * STEP, k = j * n + i;
      if ((wx - x) ** 2 + (wz - z) ** 2 > lim) continue;
      const h = this.hs[k], d = -h;
      if (d < sp.min + 0.3 || d > sp.max) continue;
      if (Math.hypot(this.hs[k + 1] - this.hs[k - 1], this.hs[k + n] - this.hs[k - n]) / (2 * STEP) > c.slope) continue;
      if (f.clearAt && f.clearAt(wx, wz)) continue;
      if (!dbg && SUIT[id](f, wx, wz) <= 0) continue;
      let free = true; for (let q = 0; q < cc.length; q += 3) { const r = cc[q + 2] * 1.25 + 0.5; if ((cc[q] - wx) ** 2 + (cc[q + 1] - wz) ** 2 < r * r) { free = false; break; } }
      if (free) this.ok[k] = 1;
    }
  }
  /** rest animal i at (x, z): the plane over the highest of five ground samples under its footprint gives the height and the target normal; `snap` takes the normal at once, else it follows over about a third of a second */
  fit(i, x, z, dt, snap) {
    const r = this.fr[i], r2 = r * 0.7071, h0 = this.hAt(x, z), hE = this.hAt(x + r, z), hW = this.hAt(x - r, z), hN = this.hAt(x, z + r), hS = this.hAt(x, z - r);
    const hA = this.hAt(x + r2, z + r2), hB = this.hAt(x - r2, z + r2), hC = this.hAt(x + r2, z - r2), hD = this.hAt(x - r2, z - r2);
    const dx = 0.5 * ((hE - hW) / (2 * r) + (hA + hC - hB - hD) / (4 * r2)), dz = 0.5 * ((hN - hS) / (2 * r) + (hA + hB - hC - hD) / (4 * r2)), l = Math.hypot(dx, 1, dz);
    let g = Math.max(h0, hE - dx * r, hW + dx * r, hN - dz * r, hS + dz * r);
    g = Math.max(g, hA - (dx + dz) * r2, hB - (dz - dx) * r2, hC - (dx - dz) * r2, hD + (dx + dz) * r2);
    this.g[i] = g;
    const tk = this.cfg.tilt, tx = (-dx / l) * tk, ty = (1 / l) * tk + 1 - tk, tz = (-dz / l) * tk, tm = Math.hypot(tx, ty, tz);   // a walker leans with the slope, but less than the ground does
    const k = snap ? 1 : Math.min(1, dt * 3), a = this.nx[i] + (tx / tm - this.nx[i]) * k, b = this.ny[i] + (ty / tm - this.ny[i]) * k, c = this.nz[i] + (tz / tm - this.nz[i]) * k, m = Math.hypot(a, b, c);
    this.nx[i] = a / m; this.ny[i] = b / m; this.nz[i] = c / m;
  }
  put(i) {
    const s = this.size[i];
    _q.setFromUnitVectors(_up, _nv.set(this.nx[i], this.ny[i], this.nz[i])); _q.multiply(_q2.setFromAxisAngle(_up, this.yaw[i]));
    this.qx[i] = _q.x; this.qy[i] = _q.y; this.qz[i] = _q.z; this.qw[i] = _q.w;
    _m.compose(_p.set(this.x[i], this.g[i] - this.low * s, this.z[i]), _q, _s.setScalar(s)); this.mesh.setMatrixAt(i, _m);
    this.px[i] = this.x[i]; this.py[i] = this.g[i] + this.P.body * s; this.pz[i] = this.z[i];
  }
  setI(i) {
    const a = this.attr.array, o = i * 4;
    if (this.kind === 'mantis') { a[o] = this.strike[i]; a[o + 1] = this.hide[i]; a[o + 2] = this.look[i]; } else { a[o] = this.gait[i]; a[o + 1] = this.disp[i]; a[o + 2] = this.hide[i]; }
    a[o + 3] = this.ph[i];
  }
  /** the direction to the sub in animal i's own frame (the eyes swivel toward it, the antennae lean toward it) */
  setDir(i, sub) {
    _dv.set(sub.pos.x - this.px[i], sub.pos.y - this.py[i], sub.pos.z - this.pz[i]).normalize();
    _q.set(this.qx[i], this.qy[i], this.qz[i], this.qw[i]).invert(); _dv.applyQuaternion(_q);
    const a = this.dir.array, o = i * 3; a[o] = _dv.x; a[o + 1] = _dv.y; a[o + 2] = _dv.z;
  }
  rockFor(x, z, maxD) { let best = null, bd = maxD; for (const r of this.rocks) { const d = Math.hypot(r.x - x, r.z - z) - r.r; if (d < bd) { bd = d; best = r; } } return best; }
  /** a lobster's resting place in a crevice: inside the boulder, on the side it stands on, head toward the outside */
  crevice(i, r) {
    const a = Math.atan2(this.x[i] - r.x, this.z[i] - r.z), d = r.r * 1.02 + 0.1;   // the boulder drawn is bigger than its collider: the lobster sits a little beyond the collider, deep enough that only its antennae and eyes show
    this.tx[i] = r.x + Math.sin(a) * d; this.tz[i] = r.z + Math.cos(a) * d; this.rr[i] = a;
  }

  spawn(f, x, z, n, now) {
    const c = this.cfg, R = this.rng.R, G = this.group, sp = this.sp, K = sizeMul(sp), P = this.P, lobster = this.kind === 'lobster';
    this.buildGround(f, x, z);
    let k = 0; const spread = c.spread[0] * K ** 0.5 + c.spread[1] * Math.sqrt(n), a = this.attr.array;
    this.queue = lobster && this.id === 'spinylobster' && n > 1 && this.rng() < 0.65; this.qOn = false;
    const lvl = lobster ? TUCK[this.id][G.phase] ?? 0 : 0;
    for (let t = 0; t < n * 10 && k < n; t++) {
      const an = R(0, TAU), r = n > 1 || t ? spread * Math.sqrt(R(0.02, 1)) : 0, ix = x + Math.sin(an) * r, iz = z + Math.cos(an) * r, s = R(c.size[0], c.size[1]) * K;
      if (!this.okAt(ix, iz)) continue;
      let near = false; for (let q = 0; q < k; q++) if (Math.hypot(this.x[q] - ix, this.z[q] - iz) < c.gap * P.span * 0.5 * (s + this.size[q])) near = true;
      if (near) continue;
      this.size[k] = s; this.fr[k] = Math.max(0.15, P.rad * s * (lobster ? 0.7 : 0.45)); this.x[k] = ix; this.z[k] = iz; this.nx[k] = 0; this.ny[k] = 1; this.nz[k] = 0;
      this.yaw[k] = this.hd[k] = R(0, TAU); this.v[k] = this.vt[k] = 0; this.tm[k] = R(0, 8); this.mode[k] = IDLE; this.sub[k] = OUT;
      this.disp[k] = this.hide[k] = this.hideT[k] = this.peak[k] = this.until[k] = this.strike[k] = this.sT[k] = this.gait[k] = 0; this.look[k] = 0;
      this.ph[k] = R(0, TAU); this.spd[k] = R(c.speed[0], c.speed[1]); this.thr[k] = R(0.3, 0.7); this.eyeT[k] = R(4, 12);
      this.fit(k, ix, iz, 0, true); this.mesh.setColorAt(k, TINT[this.id](this.rng));
      this.put(k); k++;
    }
    if (k < Math.max(1, Math.floor(n / 2))) return false;
    this.n = k; this.mesh.count = k;
    if (lobster) for (let i = 0; i < k; i++) {   // asleep in a crevice when the hour says so (a lobster without a boulder near crouches)
      if (lvl > this.thr[i]) {
        const r = this.rockFor(this.x[i], this.z[i], 12);
        if (r) { this.crevice(i, r); this.x[i] = this.tx[i]; this.z[i] = this.tz[i]; this.yaw[i] = this.hd[i] = this.rr[i]; this.hideT[i] = this.hide[i] = 1; this.inR[i] = 1; }
        else { this.hideT[i] = this.hide[i] = 0.4; }
        this.mode[i] = HIDE; this.tm[i] = R(c.rest[0], c.rest[1]); this.fit(i, this.x[i], this.z[i], 0, true); this.put(i);
      }
    }
    for (let i = 0; i < k; i++) { this.setI(i); this.setDir(i, G.game.sub); }
    this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true; this.attr.needsUpdate = true; this.dir.needsUpdate = true;
    let sy = 0; for (let i = 0; i < k; i++) sy += this.g[i];
    this.cx = x; this.cz = z; this.cy = sy / k;
    this.rad = c.home + 2 + P.span * c.size[1] * K * 0.6;
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(this.cx, this.cy + 1, this.cz), this.rad + 3);
    this.active = true; this.mesh.visible = true; this.held = false; this.t0 = now;
    return true;
  }

  tick(dt, now, sub, dc, reach) {
    if (this.held) return;
    const c = this.cfg, n = this.n, R = this.rng.R, G = this.group, P = this.P, noticed = dc - this.rad <= reach * shyK + 0.5;
    if (this.kind === 'mantis') { this.tickMantis(dt, now, sub, noticed, R); return; }
    const phase = G.phase, lvl = TUCK[this.id][phase] ?? 0, claws = !!c.claws, night = NIGHTLY.has(phase);
    let dirtyM = false, dirtyI = false, dirtyD = false;
    this.qOn = this.queue && night && lvl < 0.5;
    for (let i = 0; i < n; i++) {
      const f = noticed ? alarm(sub, this.px[i], this.py[i], this.pz[i], c.sens * shyK) : 0, v0 = this.v[i], y0 = this.yaw[i], d0 = this.disp[i], h0 = this.hide[i], mode = this.mode[i];
      // --- decide ---
      if (f > c.thr) { if (f > this.peak[i]) this.peak[i] = f; this.until[i] = now + R(5, 11); }
      const scared = this.until[i] > now; if (!scared) this.peak[i] = 0;
      let st = this.mode[i];
      if (mode === HIDE) {
        this.tm[i] -= dt;
        if (this.hideT[i] > 0.5 && (scared ? false : lvl < this.thr[i] - 0.12) && this.tm[i] <= 0) { this.mode[i] = WALK; this.hideT[i] = 0; const a = this.rr[i] + R(-0.5, 0.5), d = 1.6 + R(0, 1); this.tx[i] = this.x[i] + Math.sin(a) * d * this.size[i] * 0.4; this.tz[i] = this.z[i] + Math.cos(a) * d * this.size[i] * 0.4; this.vt[i] = this.spd[i] * speedK; }
        else if (this.hideT[i] <= 0.5 && this.tm[i] <= 0 && !scared && lvl < this.thr[i]) { this.mode[i] = IDLE; this.hideT[i] = 0; this.tm[i] = R(1, 5); }
      } else if (mode !== TOROCK) {
        if (scared && this.peak[i] > c.thr) { this.startHide(i, true); }
        else if (mode !== FOLLOW && lvl > this.thr[i] && !scared) this.startHide(i, false);
        else if (claws && f > c.alert && mode <= ALERT) { if (mode !== ALERT) { this.mode[i] = ALERT; this.vt[i] = 0; } this.tm[i] = 1.6; }
        else if (mode === ALERT && (this.tm[i] -= dt) <= 0) { this.mode[i] = IDLE; this.tm[i] = R(0.5, 2); }
        else if (this.qOn && !scared && f < c.alert) { if (mode !== FOLLOW && mode !== WALK) { this.mode[i] = FOLLOW; } }
        else if (mode === FOLLOW && !this.qOn) { this.mode[i] = IDLE; this.tm[i] = R(1, 4); }
      }
      st = this.mode[i];
      // --- steer and move ---
      let wantYaw = this.yaw[i], go = 1;
      if (st === IDLE) {
        this.vt[i] = 0; this.tm[i] -= dt;
        if (this.tm[i] <= 0) { if (!this.pickWalk(i)) this.tm[i] = R(2, 6); }
      } else if (st === WALK || st === TOROCK) {
        const dx = this.tx[i] - this.x[i], dz = this.tz[i] - this.z[i], d = Math.hypot(dx, dz);
        if (d < 0.1 + 0.05 * this.size[i]) {
          this.vt[i] = 0;
          if (st === TOROCK) { this.mode[i] = HIDE; this.hideT[i] = this.inR[i] ? 1 : 0.4; this.tm[i] = R(c.rest[0], c.rest[1]); wantYaw = this.rr[i]; }
          else { this.mode[i] = IDLE; this.tm[i] = R(2, 8); }
        } else { wantYaw = Math.atan2(dx, dz); go = clamp(1 - Math.abs(angDiff(this.yaw[i], wantYaw)) / 1.0, 0, 1); }
      } else if (st === FOLLOW) {
        wantYaw = this.follow(i, dt, R); go = clamp(1 - Math.abs(angDiff(this.yaw[i], wantYaw)) / 1.0, 0, 1);
      } else if (st === ALERT) wantYaw = Math.atan2(sub.pos.x - this.x[i], sub.pos.z - this.z[i]);
      else if (st === HIDE && this.hideT[i] > 0.5 && this.hide[i] > 0.8) wantYaw = this.rr[i];
      const ey = angDiff(this.yaw[i], wantYaw);
      if (ey !== 0) { const step = c.turn * dt; this.yaw[i] += Math.abs(ey) <= step ? ey : Math.sign(ey) * step; }
      if (this.vt[i] > 0 || this.v[i] > 0) {
        const vt = this.vt[i] * go; this.v[i] += (vt - this.v[i]) * (1 - Math.exp(-dt * 1.8));
        if (vt === 0 && this.v[i] < 0.004) this.v[i] = 0;
        if (this.v[i] > 0) {
          const mv = this.v[i] * dt, nx = this.x[i] + Math.sin(this.yaw[i]) * mv, nz = this.z[i] + Math.cos(this.yaw[i]) * mv;
          const into = this.mode[i] === TOROCK || (this.mode[i] === WALK && this.hide[i] > 0.3);
          if (into || this.okAt(nx, nz)) {
            if ((nx - this.cx) ** 2 + (nz - this.cz) ** 2 < (c.home * 1.7) ** 2) { this.x[i] = nx; this.z[i] = nz; this.fit(i, nx, nz, dt, false); }
            else { this.hd[i] = Math.atan2(this.cx - this.x[i], this.cz - this.z[i]); this.v[i] = 0; this.vt[i] = 0; if (this.mode[i] === WALK) this.mode[i] = IDLE; }
          } else { this.v[i] = 0; this.vt[i] = 0; if (this.mode[i] === WALK || this.mode[i] === FOLLOW) { this.mode[i] = IDLE; this.tm[i] = R(1, 3); } }
        }
        this.ph[i] = (this.ph[i] + Math.min(40, (TAU * this.v[i]) / (4 * P.gait.stride * this.size[i])) * dt) % (TAU * 64);
        this.gait[i] = this.v[i] > 0.001 ? Math.min(1, this.v[i] / (0.45 * c.speed[0] + 1e-4)) : 0;
      } else this.gait[i] = 0;
      // --- pose: claws up while watching, hide in and out ---
      const dT = this.mode[i] === ALERT ? 1 : this.mode[i] === TOROCK && claws ? 0.3 : 0, dd = dT - this.disp[i];
      if (dd !== 0) { const r = (dd > 0 ? 2.5 : 0.9) * dt; this.disp[i] += Math.abs(dd) <= r ? dd : Math.sign(dd) * r; }
      const dh = (this.mode[i] === HIDE ? this.hideT[i] : 0) - this.hide[i];
      if (dh !== 0) { const r = (dh > 0 ? 1.1 : 0.45) * dt; this.hide[i] += Math.abs(dh) <= r ? dh : Math.sign(dh) * r; }
      if (this.v[i] > 0 || v0 > 0 || this.yaw[i] !== y0) { this.put(i); dirtyM = true; }
      if (noticed || this.look[i] > 0) { const want = noticed && f > 0 ? 1 : 0; this.look[i] += (want - this.look[i]) * Math.min(1, dt); }
      if (noticed) { this.setDir(i, sub); dirtyD = true; }
      if (this.v[i] > 0 || v0 > 0 || this.disp[i] !== d0 || this.hide[i] !== h0 || this.gait[i] > 0) { this.setI(i); dirtyI = true; }
    }
    if (dirtyM) this.mesh.instanceMatrix.needsUpdate = true;
    if (dirtyI) this.attr.needsUpdate = true;
    if (dirtyD) this.dir.needsUpdate = true;
  }
  /** a lobster wanders: a free stretch of ground within the home range along a free line */
  pickWalk(i) {
    const c = this.cfg, x = this.x[i], z = this.z[i], R = this.rng.R;
    for (let t = 0; t < 8; t++) {
      const a = R(0, TAU), d = R(2, 5) * this.size[i], tx = x + Math.sin(a) * d, tz = z + Math.cos(a) * d;
      if ((tx - this.cx) ** 2 + (tz - this.cz) ** 2 > c.home * c.home) continue;
      let free = true; const steps = Math.ceil(d / 0.5);
      for (let q = 1; q <= steps && free; q++) free = this.okAt(x + ((tx - x) * q) / steps, z + ((tz - z) * q) / steps);
      if (!free) continue;
      this.tx[i] = tx; this.tz[i] = tz; this.vt[i] = this.spd[i] * speedK; this.mode[i] = WALK;
      return true;
    }
    return false;
  }
  /** go to a crevice (the nearest big boulder), else crouch where it stands; `flee`: faster */
  startHide(i, flee) {
    const c = this.cfg, r = this.rockFor(this.x[i], this.z[i], flee ? 11 : 16);
    if (r) { this.crevice(i, r); this.mode[i] = TOROCK; this.inR[i] = 1; this.vt[i] = (flee ? c.run : this.spd[i] * 1.5) * speedK; }
    else { this.mode[i] = HIDE; this.hideT[i] = 0.4; this.inR[i] = 0; this.tm[i] = this.rng.R(c.rest[0], c.rest[1]); this.vt[i] = 0; this.rr[i] = this.yaw[i]; }
    this.disp[i] = Math.max(this.disp[i], 0);
  }
  /** single file: animal 0 leads along a wandering path, every other follows the one in front at the length of a body; returns the heading */
  follow(i, dt, R) {
    const c = this.cfg, sp = 0.62 * this.P.span * this.size[i];
    if (i === 0) {
      this.tm[i] -= dt;
      if (this.tm[i] <= 0) { this.tm[i] = R(6, 12); this.hd[i] += R(-0.9, 0.9); if (R(0, 1) < 0.25) this.tm[i] = -R(2, 4); }
      if ((this.x[i] - this.cx) ** 2 + (this.z[i] - this.cz) ** 2 > (c.home * 0.8) ** 2) this.hd[i] = Math.atan2(this.cx - this.x[i], this.cz - this.z[i]) + R(-0.4, 0.4);
      this.vt[i] = this.tm[i] < 0 ? 0 : this.spd[i] * speedK;
      return this.hd[i];
    }
    const j = i - 1, dx = this.x[j] - this.x[i], dz = this.z[j] - this.z[i], d = Math.hypot(dx, dz);
    this.vt[i] = d > sp * 1.15 ? Math.max(this.spd[i], this.v[j] * 1.1) * speedK * clamp((d - sp) / sp + 0.5, 0.3, 1.6) : d > sp * 0.9 ? this.v[j] : 0;
    return d > sp * 0.6 ? Math.atan2(dx, dz) : this.yaw[j];
  }

  tickMantis(dt, now, sub, noticed, R) {
    const c = this.cfg, n = this.n, P = this.P;
    let dirtyM = false, dirtyI = false, dirtyD = false;
    for (let i = 0; i < n; i++) {
      const f = noticed ? alarm(sub, this.px[i], this.py[i], this.pz[i], c.sens * shyK) : 0, y0 = this.yaw[i], h0 = this.hide[i], k0 = this.strike[i], l0 = this.look[i];
      const dist = Math.hypot(sub.pos.x - this.px[i], sub.pos.y - this.py[i], sub.pos.z - this.pz[i]);
      // --- retreat: backs down the burrow when the sub comes close or rushes; peeks out with the eyes first, then comes all the way out ---
      if (f > c.thr) { this.sub[i] = IN; this.tm[i] = R(c.rest[0], c.rest[1]); this.hideT[i] = 1; }
      else if (this.sub[i] === IN) { if ((this.tm[i] -= dt) <= 0 && f < c.thr * 0.6) { this.sub[i] = PEEK; this.tm[i] = R(3, 6); this.hideT[i] = 0.62; } else if (f >= c.thr * 0.6) this.tm[i] = Math.max(this.tm[i], 1.5); }
      else if (this.sub[i] === PEEK) { if (f > c.thr * 0.5) { this.sub[i] = IN; this.hideT[i] = 1; this.tm[i] = R(2, 4); } else if ((this.tm[i] -= dt) <= 0) { this.sub[i] = OUT; this.hideT[i] = 0; } }
      // --- eyes: both track the sub when it is within 30 m and the animal is out; the body turns to face it slowly ---
      const lookT = this.sub[i] !== IN && dist < 32 ? 1 : 0.1; this.look[i] += (lookT - this.look[i]) * Math.min(1, dt * 1.2);
      if (this.sub[i] === OUT && dist < 20 && f < c.thr) { const e = angDiff(this.yaw[i], Math.atan2(sub.pos.x - this.x[i], sub.pos.z - this.z[i])); this.yaw[i] += clamp(e, -c.turn * dt, c.turn * dt); }
      // --- a club strike at nothing: a quick lunge forward along the body and back (never aimed at the sub) ---
      if (this.sT[i] > 0) { this.sT[i] -= dt; const u = 1 - this.sT[i] / 0.45; this.strike[i] = u < 0.12 ? u / 0.12 : Math.max(0, 1 - (u - 0.12) / 0.88) ** 1.5; if (this.sT[i] <= 0) { this.strike[i] = 0; this.sT[i] = 0; } }
      else if (this.hide[i] < 0.05 && strikeEvery > 0 && (this.eyeT[i] -= dt * strikeEvery) <= 0) { this.eyeT[i] = R(5, 16); this.sT[i] = 0.45; }
      const dh = this.hideT[i] - this.hide[i];
      if (dh !== 0) { const r = (dh > 0 ? 2.2 : 0.7) * dt; this.hide[i] += Math.abs(dh) <= r ? dh : Math.sign(dh) * r; }
      if (this.yaw[i] !== y0) { this.put(i); dirtyM = true; }
      if (noticed) { this.setDir(i, sub); dirtyD = true; }
      this.ph[i] = (this.ph[i] + dt * 0.4) % (TAU * 64);
      if (this.hide[i] !== h0 || this.strike[i] !== k0 || this.look[i] !== l0 || noticed || true) { this.setI(i); dirtyI = true; }
    }
    if (dirtyM) this.mesh.instanceMatrix.needsUpdate = true;
    if (dirtyI) this.attr.needsUpdate = true;
    if (dirtyD) this.dir.needsUpdate = true;
  }
  /** test helper: freeze the animals with the given pose (disp: claws, hide, strike, look, gait); hold(null) lets them behave again */
  hold(pose) {
    if (pose === null) { this.held = false; return this; }
    this.held = true; const { disp = 0, hide = 0, strike = 0, look = 0, gait = 0 } = pose;
    for (let i = 0; i < this.n; i++) { this.disp[i] = disp; this.hide[i] = this.hideT[i] = hide; this.strike[i] = strike; this.look[i] = look; this.gait[i] = gait; this.setI(i); this.setDir(i, this.group.game.sub); }
    this.attr.needsUpdate = true; this.dir.needsUpdate = true; return this;
  }
}

// ───────────────────────────── a barnacle cluster ─────────────────────────────
class Cluster {
  constructor(group, id) {
    this.group = group; this.id = id; this.cfg = CFG[id]; this.P = SPECS[id]; this.sp = SP[id]; this.low = lowY(id);
    const base = baseGeometry(id), cap = this.cfg.cap, g = new THREE.BufferGeometry();
    g.setIndex(base.index); for (const k of ['position', 'normal', 'color', 'aK', 'aD']) g.setAttribute(k, base.getAttribute(k));
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aI', this.attr);
    this.mesh = new THREE.InstancedMesh(g, group.mats[id], cap);
    this.mesh.matrixAutoUpdate = false; this.mesh.visible = false; this.mesh.count = 0; group.scene.add(this.mesh);
    this.active = false; this.n = 0; this.cx = 0; this.cy = 0; this.cz = 0; this.rad = 1; this.held = false; this.mode = 'rock'; this.rng = null; this.site = null; this.sid = '';
    for (const k of ['x', 'y', 'z', 'size', 'ph', 'open', 'target', 'until', 'wash', 'px', 'py', 'pz', 'h']) this[k] = new Float32Array(cap);
  }
  deactivate() { this.active = false; this.mesh.visible = false; this.mesh.count = 0; this.n = 0; this.held = false; }
  /** spots: [x, y, z, nx, ny, nz ...] attachment points; instance i takes spot i */
  spawn(spots, n, mode, now) {
    const c = this.cfg, R = this.rng.R, K = sizeMul(this.sp), P = this.P, a = this.attr.array;
    this.mode = mode; let k = 0, sx = 0, sy = 0, sz = 0;
    for (let t = 0; t < spots.length / 6 && k < n; t++) {
      const o = t * 6, s = R(c.size[0], c.size[1]) * K * R(0.7, 1.15);
      let nx = spots[o + 3], ny = spots[o + 4] + 0.25, nz = spots[o + 5]; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      // a little lean of its own, so a clump does not look combed
      nx += R(-0.12, 0.12); nz += R(-0.12, 0.12); const l2 = Math.hypot(nx, ny, nz);
      _q.setFromUnitVectors(_up, _nv.set(nx / l2, ny / l2, nz / l2)); _q.multiply(_q2.setFromAxisAngle(_up, R(0, TAU)));
      this.x[k] = spots[o]; this.y[k] = spots[o + 1]; this.z[k] = spots[o + 2]; this.size[k] = s; this.ph[k] = R(0, TAU); this.open[k] = this.target[k] = 1; this.until[k] = 0; this.wash[k] = 1;
      _m.compose(_p.set(this.x[k], this.y[k] - 0.004 * s, this.z[k]), _q, _s.setScalar(s)); this.mesh.setMatrixAt(k, _m);
      this.px[k] = this.x[k] + nx / l2 * P.body * s; this.py[k] = this.y[k] + ny / l2 * P.body * s; this.pz[k] = this.z[k] + nz / l2 * P.body * s; this.h[k] = P.span * s;
      this.mesh.setColorAt(k, TINT[this.id](this.rng));
      sx += this.x[k]; sy += this.y[k]; sz += this.z[k]; k++;
    }
    if (k < Math.max(1, Math.floor(n / 3))) return false;
    this.n = k; this.mesh.count = k; this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.cx = sx / k; this.cy = sy / k; this.cz = sz / k;
    let rad = 1; for (let i = 0; i < k; i++) rad = Math.max(rad, Math.hypot(this.x[i] - this.cx, this.y[i] - this.cy, this.z[i] - this.cz) + P.span * this.size[i]);
    this.rad = rad;
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(this.cx, this.cy, this.cz), rad + 1);
    for (let i = 0; i < k; i++) { a[i * 4] = this.open[i]; a[i * 4 + 1] = 0; a[i * 4 + 2] = this.ph[i]; a[i * 4 + 3] = 0; }
    this.attr.needsUpdate = true; this.active = true; this.mesh.visible = true; this.held = false;
    return true;
  }
  tick(dt, now, sub, dc, reach) {
    if (this.held) return;
    const c = this.cfg, R = this.rng.R, noticed = dc - this.rad <= reach * shyK + 0.5, wl0 = this.mode === 'shore';
    const a = this.attr.array; let dirty = false;
    for (let i = 0; i < this.n; i++) {
      let tgt = 1;
      if (wl0) {   // wave-washed: the cirri open while the water covers the base and close as the wave drains off
        const wl = sea.waterline(this.x[i], this.z[i]), cover = wl - this.y[i];
        tgt = cover > 0.05 ? 1 : 0;
      }
      const f = noticed ? alarm(sub, this.px[i], this.py[i], this.pz[i], c.sens * shyK) : 0;
      if (f > c.close) this.until[i] = now + R(c.hold[0], c.hold[1]);
      if (this.until[i] > now) tgt = 0;
      const d = tgt - this.open[i];
      if (d !== 0) { const r = (d > 0 ? 0.45 : 3) * dt; this.open[i] += Math.abs(d) <= r ? d : Math.sign(d) * r; dirty = true; a[i * 4] = this.open[i]; }
    }
    if (dirty) this.attr.needsUpdate = true;
  }
  hold(pose) {
    if (pose === null) { this.held = false; return this; }
    this.held = true; const { open = 1 } = pose;
    for (let i = 0; i < this.n; i++) { this.open[i] = open; this.attr.array[i * 4] = open; }
    this.attr.needsUpdate = true; return this;
  }
}

// ───────────────────────────── barnacle spots ─────────────────────────────
const _n = [0, 1, 0];
/**
 * Attachment spots (x, y, z, nx, ny, nz) for a barnacle clump around (x, z) on the terrain mesh: `ok(x, z, h)` decides which ground takes barnacles (rock in the depth window, or the wave-washed band of an islet);
 * a clump is a tight scatter, spread tighter when `tight`. From the cluster's stream `R`.
 */
function meshSpots(f, R, x, z, n, spread, ok, out) {
  for (let t = 0; t < n * 14 && out.length < n * 6; t++) {
    const a = R(0, TAU), r = spread * Math.sqrt(R(0.03, 1)), sx = x + Math.sin(a) * r, sz = z + Math.cos(a) * r, h = meshHeight(f, sx, sz, _n);
    if (!ok(sx, sz, h, _n)) continue;
    let near = false; for (let q = 0; q < out.length; q += 6) if ((out[q] - sx) ** 2 + (out[q + 2] - sz) ** 2 < 0.045) { near = true; break; }   // 21 cm apart, the crowding of a clump
    if (near) continue;
    out.push(sx, h, sz, _n[0], _n[1], _n[2]);
  }
  return out;
}
/** spots on the outside of a sphere collider (a wreck's hull plate, a boulder): outward and below the equator, where the growth is */
function sphereSpots(R, k, n, out) {
  for (let t = 0; t < n; t++) {
    const az = R(0, TAU), el = R(-0.8, 0.45), ce = Math.cos(el), dx = Math.cos(az) * ce, dy = Math.sin(el), dz = Math.sin(az) * ce, r = k.r * 0.88;
    out.push(k.x + dx * r, k.y + dy * r, k.z + dz * r, dx, dy, dz);
  }
  return out;
}

// ───────────────────────────── the group ─────────────────────────────
const LAND_LO = -0.5, LAND_HI = 0.45;   // the wave-washed band of an islet (m over the mean sea level) that goose barnacles take
const SHORE_SITES = new Map();
/** the barnacle sites of an islet: a pure function of the island (cached per copy of the island: the spots are in the frame of `isl`, offset isl.sx, isl.sz): spots on the rock where the ground crosses the waterline, one per bearing, and the share u for which it hosts barnacles */
function shoreSites(f, isl) {
  const key = isl.sx || isl.sz ? isl.id + '@' + (isl.sx || 0) + ',' + (isl.sz || 0) : isl.id;
  let hit = SHORE_SITES.get(key); if (hit) return hit;
  const s = [], rng = mulberry32(hash2(isl.id | 0, 37, (isl.seed | 0) + 0x6b1e)), rays = 48;
  for (let a = 0; a < rays; a++) {
    const th = ((a + rng()) / rays) * TAU, c = Math.cos(th), sn = Math.sin(th);
    for (let d = isl.R; d > 1; d -= 0.5) {
      const x = isl.x + c * d, z = isl.z + sn * d, h = f.heightAt(x, z);
      if (h < -0.1) continue;   // the first ground that stands out of the water
      if (h < 1.2 && f.rockAt(x, z) > 0.3 && !(f.clearAt && f.clearAt(x, z))) s.push(x, z);
      break;
    }
  }
  hit = { s, u: mulberry32(hash2(isl.id | 0, 41, (isl.seed | 0) + 0x6b1f))() };
  if (SHORE_SITES.size > 80) SHORE_SITES.clear();
  SHORE_SITES.set(key, hit);
  return hit;
}
const HULL_SPOTS = 6;
class CrustaceansGroup {
  constructor() {
    this.id = 'crustaceans'; this.patches = []; this.clusters = []; this.swarms = []; this.mats = {}; this.defs = {}; this.plan = null; this.retry = {}; this.acc = 0; this.now = 0; this.phase = 'day'; this.field = null; this.game = null; this.scene = null;
    this.shoreDef = this.hullDef = null; this.species = SP; this.krill = KRILL; this.feeders = feeders;   // (debug: the species objects, e.g. to widen a depth window for a test shot, the krill tuning and the swarms whales steer to)
  }
  init(game) {
    this.game = game; this.field = game.field; this.scene = game.scene; const plan = this.plan = game.fauna.plan;
    for (const id of Object.keys(CFG)) {
      this.mats[id] = material(id, CFG[id]);
      for (let i = 0; i < CFG[id].patches; i++) (CFG[id].kind === 'barnacle' ? this.clusters : this.patches).push(CFG[id].kind === 'barnacle' ? new Cluster(this, id) : new Patch(this, id));
      this.retry[id] = 0;
      this.defs[id] = plan.define('crustaceans.' + id, { dens: DENS[id], minD: CFG[id].ring[0], maxD: CFG[id].ring[1], test: (s, r, f, g) => g.testSite(id, s, f), species: () => id });
    }
    // the waterline of islets and the wrecks: entity sites (an island's rock spot, a wreck's hull spot), no cell sites
    this.shoreDef = plan.define('crustaceans.shore', { dens: 0, cap: 2, species: () => 'goosebarnacle' });
    this.hullDef = plan.define('crustaceans.hull', { dens: 0, cap: 2, species: () => 'goosebarnacle' });
    for (let i = 0; i < 2; i++) this.swarms.push(new KrillSwarm(this, SP.krill));
    this.krillDef = plan.define('crustaceans.krill', { dens: DENS.krill, win: FAST, minD: 40, maxD: 110, test: (s, r, f, g) => g.testKrill(s, f), species: () => 'krill' });
    this.retry.krill = 0; this.retry.shore = 0; this.retry.hull = 0;
    game.fauna.addGroup(this);
  }
  live(id) { let k = 0; for (const p of id === 'goosebarnacle' || id === 'giantbarnacle' ? this.clusters : this.patches) if (p.active && p.id === id) k++; return k; }
  retire(p) { this.plan.release(p.site); p.deactivate(); }
  rate(id, ctx) { const sp = SP[id]; return (sp.act ? sp.act[ctx.phase] ?? 1 : 1) * (id === 'europeanlobster' || id === 'giantbarnacle' ? COLD[ctx.profile] ?? 1 : 1) * spawnMul(sp, 'crustaceans'); }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1); this.now += dt; this.phase = ctx.phase;
    const now = this.now, rb = 3 + Math.pow(sub.speed, 1.4) * 3.2, nz = stealth.noise;
    for (const p of this.patches) {
      if (!p.active) continue;
      const dc = Math.hypot(p.cx - sub.pos.x, p.cz - sub.pos.z);
      if (dc > 170) { this.retire(p); continue; }
      if (dc - p.rad > p.cfg.act) continue;
      p.tick(dt, now, sub, dc, rb * p.cfg.sens * nz);
    }
    for (const p of this.clusters) {
      if (!p.active) continue;
      const dc = Math.hypot(p.cx - sub.pos.x, p.cz - sub.pos.z);
      if (dc > 170) { this.retire(p); continue; }
      if (dc - p.rad > p.cfg.act) continue;
      p.tick(dt, now, sub, dc, rb * p.cfg.sens * nz);
    }
    feeders.n = 0;
    for (const s of this.swarms) if (s.active) { s.update(dt, sub, this, ctx); if (s.active && feeders.n < 4) { const k = feeders.n++; feeders.x[k] = s.c.x; feeders.y[k] = s.c.y; feeders.z[k] = s.c.z; feeders.r[k] = s.radius; } }
    this.acc += dt;
    if (this.acc < 0.5) return;
    const step = this.acc, plan = this.plan; this.acc = 0;
    for (const id of Object.keys(CFG)) {
      this.retry[id] -= step;   // a site whose patch could not be built waits a moment before the next claim (it comes back identical, so asking again at once would only repeat the build)
      if (this.retry[id] > 0 || this.live(id) >= CFG[id].target) continue;
      const site = plan.claim(this.defs[id], sub, this.rate(id, ctx), this.field, this);
      if (!site) continue;
      if (!this.spawn(id, site.x, site.z, COUNT[id](site.rng), site)) { plan.release(site); this.retry[id] = 2; }
    }
    this.retry.shore -= step; this.retry.hull -= step;
    if (this.retry.shore <= 0 && shoreHost > 0 && this.live('goosebarnacle') < CFG.goosebarnacle.target) {   // the waterline of the islets
      const site = this.findShore(sub, this.rate('goosebarnacle', ctx));
      if (site) { plan.use(site); if (!this.spawnShore(site)) { plan.release(site); this.retry.shore = 2; } }
    }
    if (this.retry.hull <= 0 && hullK > 0 && this.live('goosebarnacle') < CFG.goosebarnacle.target) {   // the wrecks
      const site = this.findHull(sub, this.rate('goosebarnacle', ctx) * hullK);
      if (site) { plan.use(site); if (!this.spawnHull(site)) { plan.release(site); this.retry.hull = 2; } }
    }
    this.retry.krill -= step;
    if (this.retry.krill <= 0 && this.swarms.some((s) => !s.active)) {
      const site = plan.claim(this.krillDef, sub, spawnMul(SP.krill, 'crustaceans') * (NIGHTLY.has(ctx.phase) ? 1.25 : 1), this.field, this);
      if (site) { const s = this.swarms.find((q) => !q.active); if (s.spawn(this.field, site, sub)) plan.follow(site, s, s.c); else { plan.release(site); this.retry.krill = 3; } }
    }
  }
  /** the plan's test of a site, once per site: built terrain around it (else not decidable yet), no live patch within 14 m, then the depth window, ground and hot-spot filters */
  testSite(id, s, f) {
    if (!this.loaded(s.x, s.z)) return DEFER;
    return !this.crowded(s.x, s.z, 14) && siteOk(f, id, s.x, s.z);
  }
  /** a krill site: open water, the sea floor well under the cloud (it never spawns near the seabed) */
  testKrill(s, f) { return -f.heightAt(s.x, s.z) >= KRILL.floor && !(f.places && f.places.islandAt && f.places.islandAt(s.x, s.z)); }
  crowded(x, z, r) { for (const p of this.patches) if (p.active && Math.hypot(p.cx - x, p.cz - z) < r) return true; for (const p of this.clusters) if (p.active && Math.hypot(p.cx - x, p.cz - z) < r) return true; return false; }
  loaded(x, z) { const t = this.game.terrain; for (const [dx, dz] of [[0, 0], [12, 0], [-12, 0], [0, 12], [0, -12]]) if (!t.chunks.has(t.key(Math.floor((x + dx) / 64), Math.floor((z + dz) / 64)))) return false; return true; }
  /** a free patch (or cluster) of the species, else recycle the farthest one of it */
  pool(id) {
    const sp = this.game.sub.pos, far = (q) => Math.hypot(q.cx - sp.x, q.cz - sp.z), list = CFG[id].kind === 'barnacle' ? this.clusters : this.patches;
    let p = null; for (const q of list) if (q.id === id && (!p || (!q.active && p.active) || (q.active === p.active && far(q) > far(p)))) p = q;
    if (p.active) p.deactivate();
    return p;
  }
  /** build a ground patch or a rock cluster at (x, z) for `site`; the patch draws from the site's stream from now on */
  spawn(id, x, z, n, site) {
    const p = this.pool(id); p.rng = this.plan.rngOf(site); p.site = site; p.sid = site.sid; p.dbg = !site.def;
    if (CFG[id].kind === 'barnacle') {
      const f = this.field, c = CFG[id], R = p.rng.R, spots = meshSpots(f, R, x, z, n, c.spread[0] * Math.sqrt(n) + 0.3, (sx, sz, h) => { const d = -h; return d >= (SEA_MIN[id] ?? SP[id].min) + 0.2 && d <= SP[id].max && (p.dbg || f.rockAt(sx, sz) > 0.3) && !(f.clearAt && f.clearAt(sx, sz)); }, []);
      if (p.spawn(spots, n, 'rock', this.now)) return p;
      p.site = null; return null;
    }
    if (p.spawn(this.field, x, z, n, this.now)) return p;
    p.site = null; return null;
  }
  // ---- islets: the wave-washed rock at the waterline ----
  findShore(sub, rate) {
    const f = this.field, plan = this.plan, sx = sub.pos.x, sz = sub.pos.z;
    let best = null, bx = 0, bz = 0;
    for (const isl of islandsNear(f, sx, sz, 240, ['islet', 'volisland'])) {
      if (shoreSites(f, isl).u >= shoreHost) continue;
      const s = shoreSites(f, isl).s;
      for (let q = 0; q < s.length; q += 2) {
        const x = s[q], z = s[q + 1], d = Math.hypot(x - sx, z - sz);
        if (d > 100 || d < 8) continue;
        const e = plan.entity(this.shoreDef, isl.id | 0, q >> 1);
        if (!plan.admit(e, rate) || (best && e.u >= best.u) || this.crowded(x, z, 5) || !chunksLoaded(this.game, x, z, 10)) continue;
        best = e; bx = x; bz = z;
      }
    }
    if (best) { best.x = bx; best.z = bz; }
    return best;
  }
  spawnShore(site, n) {
    const f = this.field, p = this.pool('goosebarnacle'); p.rng = this.plan.rngOf(site); p.site = site; p.sid = site.sid; p.dbg = !site.def;
    const R = p.rng.R, cnt = n || COUNT.goosebarnacle(p.rng), spots = meshSpots(f, R, site.x, site.z, cnt, 1.5 + 0.12 * cnt, (sx, sz, h) => h >= LAND_LO && h <= LAND_HI && f.rockAt(sx, sz) > 0.2, []);
    if (p.spawn(spots, cnt, 'shore', this.now)) return p;
    p.site = null; return null;
  }
  // ---- wrecks: spots on the hull ----
  hullSpot(ft, s) {
    // every collider sphere inside the wreck's footprint, in a fixed order; the spot is a pure function of (wreck, slot, the wreck's colliders)
    const t = this.game.terrain, r = ft.r + 6, list = [];
    for (let cz = Math.floor((ft.z - r) / 64); cz <= Math.floor((ft.z + r) / 64); cz++) for (let cx = Math.floor((ft.x - r) / 64); cx <= Math.floor((ft.x + r) / 64); cx++) {
      const ch = t.chunks.get(t.key(cx, cz)); if (!ch) return null;
      const k = ch.colliders;
      for (let i = 0; i < k.length; i += 5) if (k[i + 3] >= 0.7 && (k[i] - ft.x) ** 2 + (k[i + 2] - ft.z) ** 2 < r * r && (k[i + 1] - (ft.y ?? 0)) ** 2 < 900) list.push({ x: k[i], y: k[i + 1], z: k[i + 2], r: k[i + 3] });
    }
    if (!list.length) return null;
    list.sort((a, b) => a.x - b.x || a.z - b.z || a.y - b.y);
    return list[Math.floor(mulberry32(hash2(Math.floor(wrap(ft.x)), Math.floor(wrap(ft.z)), 977 + s * 31))() * list.length)];   // the wreck's canonical place: the same spot in every lap
  }
  findHull(sub, rate) {
    const f = this.field, plan = this.plan, sx = sub.pos.x, sz = sub.pos.z;
    if (!f.featuresNear) return null;
    let best = null, bk = null, bf = null, bs = 0;
    for (const ft of f.featuresNear(sx, sz, 150)) {
      if (ft.type !== 'wreck') continue;
      const key = (Math.floor(wrap(ft.x)) * 7919 + Math.floor(wrap(ft.z))) | 0;
      for (let s = 0; s < HULL_SPOTS; s++) {
        const e = plan.entity(this.hullDef, key, s);
        if (!plan.admit(e, rate) || (best && e.u >= best.u)) continue;
        const k = this.hullSpot(ft, s); if (!k) continue;
        const d = Math.hypot(k.x - sx, k.z - sz); if (d > 100 || d < 8 || -k.y > SP.goosebarnacle.max + 2 || this.crowded(k.x, k.z, 4)) continue;
        best = e; bk = k; bf = ft; bs = s;
      }
    }
    if (best) { best.x = bk.x; best.z = bk.z; best.hull = bk; }
    void bf; void bs;
    return best;
  }
  spawnHull(site, n) {
    const p = this.pool('goosebarnacle'); p.rng = this.plan.rngOf(site); p.site = site; p.sid = site.sid; p.dbg = !site.def;
    const cnt = n || Math.max(6, COUNT.goosebarnacle(p.rng) - 2), spots = sphereSpots(p.rng.R, site.hull, cnt, []);
    if (p.spawn(spots, cnt, 'hull', this.now)) return p;
    p.site = null; return null;
  }
  /**
   * Every animal that is out and in view, with `info` for the stars: lobsters { hidden (in a crevice), queue (walking in single file), claws (raised) }, mantis shrimp { eyes (both turned to the camera, head on), strike },
   * barnacles { open (cirri out) , shore }; a krill swarm (a school: sonar and hydrophone contact, photo sample points) { hole (parted round the sub), whale }. Only the photo scorer (which provides emit.cam) sees the small ones.
   */
  sightings(emit) {
    const cam = emit.cam;
    for (const s of this.swarms) if (s.active) s.sights(emit, cam);
    if (!cam) return;
    for (const p of this.patches) {
      if (!p.active) continue;
      const c = p.cfg, sp = p.sp;
      if (Math.hypot(p.cx - cam.x, p.cy - cam.y, p.cz - cam.z) - p.rad > c.maxDist || emit.occluded(p.cx, p.cy + 0.3, p.cz)) continue;
      for (let i = 0; i < p.n; i++) {
        const hid = p.hide[i] > 0.5;
        let info;
        if (p.kind === 'mantis') {
          if (p.hide[i] > 0.7) continue;
          const fx = Math.sin(p.yaw[i]), fz = Math.cos(p.yaw[i]), dx = cam.x - p.px[i], dz = cam.z - p.pz[i], dl = Math.hypot(dx, dz) || 1;
          info = { strike: p.strike[i] > 0.35, eyes: p.look[i] > 0.7 && p.hide[i] < 0.1 && (fx * dx + fz * dz) / dl > 0.88 };
        } else info = { hidden: hid, queue: p.qOn && i > 0 && p.v[i] > 0.02 && p.mode[i] === FOLLOW, claws: p.disp[i] > 0.6 };
        emit(sp, 'big', p.P.span * p.size[i] * (hid ? 0.65 : 1), p.px[i], p.py[i], p.pz[i], { maxDist: c.maxDist, minFrac: c.minFrac, checked: true, info });
      }
    }
    for (const p of this.clusters) {
      if (!p.active) continue;
      const c = p.cfg, sp = p.sp;
      if (Math.hypot(p.cx - cam.x, p.cy - cam.y, p.cz - cam.z) - p.rad > c.maxDist || emit.occluded(p.cx, p.cy + 0.3, p.cz)) continue;
      for (let i = 0; i < p.n; i++) emit(sp, 'big', p.h[i], p.px[i], p.py[i], p.pz[i], { maxDist: c.maxDist, minFrac: c.minFrac, checked: true, info: { open: p.open[i] > 0.95, shore: p.mode === 'shore' } });
    }
  }
  hideAll() { for (const p of this.patches) if (p.active) this.retire(p); for (const p of this.clusters) if (p.active) this.retire(p); for (const s of this.swarms) if (s.active) { this.plan.release(s.site); s.deactivate(); } feeders.n = 0; }
  /**
   * Test / debug helper (window.__game.crustaceans.spawnNear): put a patch of species `id` (n animals, default as in the game) `dist` metres from the sub, `yawOff` radians off its heading, on ground that is inside
   * the depth window (the ground need not suit the species; barnacles then sit on whatever ground is there). For 'krill' a swarm (n members) at the sub's depth. Returns the patch / cluster / swarm, or null.
   */
  spawnNear(id, dist = 8, n, yawOff = 0, sub = this.game.sub) {
    const f = this.field, sp = SP[id], site = this.plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R, head = Math.atan2(sub.fwd.x, sub.fwd.z);
    if (id === 'krill') {
      const a = head + yawOff, x = sub.pos.x + Math.sin(a) * dist, z = sub.pos.z + Math.cos(a) * dist; site.x = x; site.z = z;
      const s = this.swarms.find((q) => !q.active) || this.swarms[0]; if (s.active) s.deactivate();
      return s.spawn(f, site, sub, { dbg: true, y: sub.pos.y, n }) ? s : null;
    }
    const count = n || COUNT[id](site.rng), min = (sub.radius ?? 0.9) + 1.5 + SPECS[id].rad * CFG[id].size[1] * sizeMul(sp);
    for (let k = 0; k < 40; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = Math.max(min, dist) + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (depth >= (SEA_MIN[id] ?? sp.min) + 0.3 && depth <= sp.max && this.loaded(x, z)) { site.x = x; site.z = z; const p = this.spawn(id, x, z, count, site); if (p) return p; }
    }
    return null;
  }
  /** Test / debug helper: a goose barnacle clump on the nearest islet rock at the waterline (skip: the nth nearest spot). Returns the cluster or null. */
  spawnShoreNear(n, skip = 0, sub = this.game.sub) {
    const f = this.field, sx = sub.pos.x, sz = sub.pos.z, c = [], site = this.plan.debugSite(sx, sz);
    for (const isl of islandsNear(f, sx, sz, 400, ['islet', 'volisland'])) { const s = shoreSites(f, isl).s; for (let q = 0; q < s.length; q += 2) c.push([Math.hypot(s[q] - sx, s[q + 1] - sz), s[q], s[q + 1]]); }
    c.sort((a, b) => a[0] - b[0]);
    for (let k = skip; k < c.length; k++) if (chunksLoaded(this.game, c[k][1], c[k][2], 10)) { site.x = c[k][1]; site.z = c[k][2]; const p = this.spawnShore(site, n); if (p) return p; }
    return null;
  }
  /** Test / debug helper: a goose barnacle clump on the hull of the nearest built wreck (skip: the nth spot). Returns the cluster or null. */
  spawnHullNear(n, skip = 0, sub = this.game.sub) {
    const f = this.field, site = this.plan.debugSite(sub.pos.x, sub.pos.z), l = (f.featuresNear ? f.featuresNear(sub.pos.x, sub.pos.z, 400) : []).filter((q) => q.type === 'wreck').sort((a, b) => Math.hypot(a.x - sub.pos.x, a.z - sub.pos.z) - Math.hypot(b.x - sub.pos.x, b.z - sub.pos.z));
    for (const ft of l) for (let s = skip; s < HULL_SPOTS; s++) { const k = this.hullSpot(ft, s); if (!k) continue; site.x = k.x; site.z = k.z; site.hull = k; const p = this.spawnHull(site, n); if (p) return p; }
    return null;
  }
}

// Encyclopedia 3D view: the rest pose, tinted with the in-sea brightness gain
for (const id of Object.keys(CFG)) registerModel(id, { geometry: () => staticGeometry(id), tint: new THREE.Color().setScalar(CFG[id].gain), kind: 'single' });
registerModel('krill', { geometry: () => staticGeometry('krill'), tint: new THREE.Color().setScalar(1.1), kind: 'school-member' });

export const crustaceans = new CrustaceansGroup();
export default { name: 'crustaceans', init(game) { crustaceans.init(game); game.crustaceans = crustaceans; } };
