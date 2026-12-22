import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm, stealth } from '../fauna.js';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSetting } from '../settings.js';
import { registerSheets } from '../bestiary-data.js';
import { GASTROPOD_SHEETS } from '../data/gastropod-sheets.js';
import { SPECS, baseGeometry, staticGeometry, lowY } from '../models/gastropods.js';
import { registerModel } from '../models/registry.js';
import { DEFER, FAST } from '../spawnplan.js';
import { sea } from '../sea.js';
import { drift } from '../drift.js';

/**
 * Sea slugs and snails of the seabed and the surface (the "gastropods" fauna group), eight species, all drawn larger than life like the clams and the echinoderms:
 *   spanishdancer  Spanish dancer: a big red-orange nudibranch with a ruffled mantle, 2-30 m on reef and rock; crawls, and now and then (mostly at dusk and at night, never with a sub close by) swims a few seconds
 *                  by rippling its mantle, rising off the ground
 *   chromodoris    Blue-and-gold nudibranch: groups of 2-5 on rock and sponge-covered reef, 2-25 m; two gill plumes, two rhinophores
 *   seahare        California sea hare: a big soft purple-brown slug with ear-like rhinophores and parapodia flaps, rocky shallows and rubble 2-18 m (more often where the sub's places are cool: manta and squid worlds), slow
 *   bluedragon     Blue dragon: rafts of 3-8 floating upside down AT the sea surface over open water (>= 8 m deep), drifting with the waves' direction and a little wind, cerata fanned; seen from above and, through the Snell window, from below
 *   conesnail      Geographer cone snail: 1-3 on sand and rubble, 2-30 m; half buried by day with the body tucked, comes out at dusk (the siphon and the proboscis reach out)
 *   triton         RARE Giant triton: one, on reef, 5-35 m; heads slowly for a crown-of-thorns starfish within 8 m
 *   queenconch     Queen conch: 2-6 on seagrass meadows and sand flats, 3-25 m; moves in hops, the shell lurches forward
 *   tigercowrie    Tiger cowrie: 1-3 on reef rubble, 2-30 m; the spotted mantle is out over the shell until the sub comes near, then it retracts and the bare shiny shell shows (shy)
 * Static pooled InstancedMesh patches (one geometry and material per species, like the echinoderms and the clams), but they live: every animal creeps a few cm/s inside the patch's home range on the terrain mesh's own grid
 * (a cached copy of the heights and of where the species may stand, made at spawn: no terrain probe afterwards), always touching the ground with its lowest point (`fit`). The vertex shader does the rest (src/models/gastropods.js
 * has the attributes): mantle ruffle, swim wave, rhinophores and gills that sway, parapodia, tentacles and eye stalks; a loud / fast sub makes slugs contract, snails draw into the shell, the cowrie's mantle pull back
 * (relaxing over about 20 s). Nothing hurts and nothing chases. All spawn-time numbers come from the site's stream (src/rng.js); a ground patch is recycled when the sub is 170 m away and releases its site (`plan.release`),
 * so a revisit shows the identical patch. The blue dragon rafts are drifting animals: FAST windows with `plan.follow` like the roaming animals (a raft that has drifted 35 m from its site lets a new one be planned there);
 * they are only planned while the sub is within 30 m of the surface and only over open water.
 * Photo hook: sightings() (photo scorer only) reports every animal that is out with `info` for the stars (src/stars.js): crawl, spread, swim, hop, out, mantle, fanned, below.
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const smooth01 = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

// ───────────────────────────── species ─────────────────────────────
// act: activity by daylight phase (spawn thinning and the hint shop's "most active at night")
export const GASTROPODS = [
  { id: 'spanishdancer', name: 'Spanish dancer', cls: 'gastropod', clade: 'molluscs', min: 2, max: 30, value: 120, weight: 1.4, act: { night: 1.9, dawn: 1.3, morning: 0.7, day: 0.45, evening: 1.7 } },
  { id: 'chromodoris', name: 'Blue-and-gold nudibranch', cls: 'gastropod', clade: 'molluscs', min: 2, max: 25, value: 55, weight: 2, party: [2, 5] },
  { id: 'seahare', name: 'California sea hare', cls: 'gastropod', clade: 'molluscs', min: 2, max: 18, value: 45, weight: 1.5 },
  { id: 'bluedragon', name: 'Blue dragon', cls: 'gastropod', clade: 'molluscs', min: 0, max: 1, zone: 'At the surface', where: 'at the surface of the open sea', look: 'over open water, where the current drifts', value: 70, weight: 1, party: [3, 8] },
  { id: 'conesnail', name: 'Geographer cone snail', cls: 'gastropod', clade: 'molluscs', min: 2, max: 30, value: 65, weight: 1.5, act: { night: 1.5, dawn: 1, morning: 0.8, day: 0.65, evening: 1.4 } },
  { id: 'triton', name: 'Giant triton', cls: 'gastropod', clade: 'molluscs', min: 5, max: 35, value: 150, weight: 0.8, rare: true },
  { id: 'queenconch', name: 'Queen conch', cls: 'gastropod', clade: 'molluscs', min: 3, max: 25, value: 50, weight: 2, party: [2, 6] },
  { id: 'tigercowrie', name: 'Tiger cowrie', cls: 'gastropod', clade: 'molluscs', min: 2, max: 30, value: 60, weight: 1.5 },
];
registerSpecies(GASTROPODS);
registerSheets(GASTROPOD_SHEETS);
const SP = Object.fromEntries(GASTROPODS.map((s) => [s.id, s]));
/** the sub's places (profile) change how often the cold-water animals turn up: more in manta and squid worlds */
const COLD = { lemon: 0.8, manta: 1.5, barracuda: 0.5, squid: 1.7 };
/** the cone snail by daylight phase: how far it has drawn its body in (and sunk into the sand), and how fast it creeps (x) */
const CONE_TUCK = { night: 0, dawn: 0.3, morning: 0.75, day: 0.9, evening: 0.1 }, CONE_WALK = { night: 1.3, dawn: 0.8, morning: 0.3, day: 0.1, evening: 1.2 };
/** the Spanish dancer: share of its time it keeps still, how often it dances (chance per planned dance) and how fast it crawls, by phase */
const DANCER_SWIM = { night: 1, dawn: 0.7, morning: 0.2, day: 0.08, evening: 1 }, DANCER_WALK = { night: 1.3, dawn: 1, morning: 0.6, day: 0.35, evening: 1.2 };

// Tuning. kind: slug | snail | dragon; cap: animals per patch; patches: pooled meshes; target: patches alive at once (a free-slot check before every claim); ring: where a planned site may be built (m from the sub, the plan definition's ring);
// size: model scale (the real animal x this; the clams are x2-5); spread: [base, per sqrt(animal)] radius of the layout; home: radius (m) an animal roams round the patch centre; gap: spacing in animal spans; act: sub distance (m) up to which the patch moves;
// speed: [min, max] crawl speed (m/s, in game metres; the conch's mean over its hops); go / rest: seconds of crawling / standing; turn: wander (rad/s); sens: alarm() sensitivity; thr: fright (0..1) that makes it react; hold: seconds it stays reacting;
// up / down: reaction rise and relax rates (1/s: down 0.15 is about 20 s to settle); react: reaction strength at full fright; slope: steepest ground; maxDist / minFrac: photo recognition; gain: brightness (as the shellfish);
// lift: how high (m, model scale 1) the dancer rises in a swim; bury: how deep (m, model scale 1) the cone snail sinks when tucked; hop: conch hop period [min, max] s
const CFG = {
  spanishdancer: { kind: 'slug', cap: 2, patches: 4, target: 3, ring: [16, 75], size: [1.5, 2.1], spread: [1.6, 1.6], home: 6, gap: 1.1, act: 80, speed: [0.04, 0.08], go: [12, 35], rest: [5, 18], turn: 0.35, sens: 0.6, thr: 0.25, hold: [6, 14], up: 2.5, down: 0.15, react: 1.4, slope: 0.8, maxDist: 80, minFrac: 0.012, gain: 1.5, lift: 0.3 },
  chromodoris: { kind: 'slug', cap: 5, patches: 5, target: 4, ring: [14, 65], size: [7, 10], spread: [0.7, 0.55], home: 4, gap: 1.6, act: 55, speed: [0.025, 0.05], go: [12, 35], rest: [6, 20], turn: 0.4, sens: 0.6, thr: 0.25, hold: [6, 14], up: 2.5, down: 0.15, react: 1.4, slope: 0.9, maxDist: 55, minFrac: 0.012, gain: 1.5 },
  seahare: { kind: 'slug', cap: 3, patches: 4, target: 3, ring: [14, 70], size: [2.4, 3.4], spread: [1.1, 1.0], home: 5, gap: 1.1, act: 70, speed: [0.03, 0.06], go: [15, 40], rest: [6, 22], turn: 0.3, sens: 0.55, thr: 0.28, hold: [6, 14], up: 2.5, down: 0.15, react: 1.4, slope: 0.7, maxDist: 65, minFrac: 0.012, gain: 1.6 },
  bluedragon: { kind: 'dragon', cap: 8, patches: 3, target: 2, ring: [35, 125], size: [10, 14], spread: [1.6, 0.8], home: 0, gap: 1.0, act: 130, speed: [0.05, 0.12], sens: 0.5, thr: 0.3, hold: [6, 12], up: 2.5, down: 0.15, react: 1.2, maxDist: 55, minFrac: 0.01, gain: 1.4 },
  conesnail: { kind: 'snail', cap: 3, patches: 4, target: 3, ring: [14, 65], size: [4.5, 6], spread: [0.9, 0.8], home: 5, gap: 1.5, act: 60, speed: [0.02, 0.045], go: [12, 35], rest: [6, 22], turn: 0.35, sens: 0.6, thr: 0.25, hold: [6, 14], up: 2.5, down: 0.15, react: 1.4, slope: 0.7, maxDist: 60, minFrac: 0.012, gain: 1.6, bury: 0.022 },
  triton: { kind: 'snail', cap: 1, patches: 3, target: 2, ring: [18, 80], size: [2.2, 3.0], spread: [1.2, 0], home: 9, gap: 1.0, act: 80, speed: [0.03, 0.06], go: [15, 40], rest: [8, 25], turn: 0.3, sens: 0.6, thr: 0.28, hold: [6, 14], up: 2.5, down: 0.15, react: 1.4, slope: 0.8, maxDist: 80, minFrac: 0.012, gain: 1.7, hunt: 8 },
  queenconch: { kind: 'snail', cap: 6, patches: 4, target: 3, ring: [16, 70], size: [2.6, 3.5], spread: [1.1, 0.9], home: 6, gap: 1.2, act: 65, speed: [0.05, 0.1], go: [14, 40], rest: [8, 20], turn: 0.3, sens: 0.6, thr: 0.28, hold: [6, 14], up: 2.5, down: 0.15, react: 1.4, slope: 0.6, maxDist: 70, minFrac: 0.012, gain: 1.6, hop: [2.4, 3.8] },
  tigercowrie: { kind: 'snail', cap: 3, patches: 5, target: 4, ring: [14, 65], size: [5, 6.5], spread: [0.8, 0.7], home: 4, gap: 1.4, act: 60, speed: [0.01, 0.025], go: [10, 30], rest: [8, 25], turn: 0.3, sens: 0.95, thr: 0.12, hold: [10, 20], up: 2.5, down: 0.12, react: 1.6, slope: 0.8, maxDist: 60, minFrac: 0.012, gain: 1.5 },
};
const COUNT = {
  spanishdancer: (r) => (r() < 0.65 ? 1 : 2), chromodoris: (r) => r.int(2, 5), seahare: (r) => (r() < 0.55 ? 1 : r.int(2, 3)), bluedragon: (r) => r.int(3, 8),
  conesnail: (r) => (r() < 0.5 ? 1 : r.int(2, 3)), triton: () => 1, queenconch: (r) => r.int(2, 6), tigercowrie: (r) => (r() < 0.4 ? 1 : r.int(2, 3)),
};
// Plan densities: candidate sites per km2 per 10-minute window at spawn multiplier 1 (the blue dragon: per 2.5-minute window); the ground filter throws most of them away (animals stand only where the ground suits), so these are many times the standing patches per km2
const DENS = { spanishdancer: 230, chromodoris: 430, seahare: 600, bluedragon: 6, conesnail: 210, triton: 33, queenconch: 480, tigercowrie: 220 };
let shyK = 1, speedK = 1;
registerSetting({ id: 'gastropods.shy', group: 'Misc', label: 'Sea slugs and snails: how far they notice the sub (x)', type: 'number', min: 0.2, max: 4, step: 0.1, value: 1, apply: (v) => { shyK = v; } });
registerSetting({ id: 'gastropods.speed', group: 'Misc', label: 'Sea slugs and snails: crawl speed (x)', type: 'number', min: 0, max: 20, step: 0.5, value: 1, apply: (v) => { speedK = v; } });

// ───────────────────────────── material ─────────────────────────────
// per species animation numbers (model units / rad); see src/models/gastropods.js for the attributes
const MAT = {
  spanishdancer: { ruf: 0.02, rufF: 1.6, rufK: 2.4, swimA: 0.06, con: 0.38, grain: 0.18, grainK: 500, glow: 0.04 },
  chromodoris: { ruf: 0.0008, rufF: 1.2, rufK: 2.4, swimA: 0, con: 0.32, grain: 0.1, grainK: 3000, glow: 0.08 },
  seahare: { ruf: 0, rufF: 1, rufK: 1, swimA: 0, con: 0.3, flap: 0.006, grain: 0.18, grainK: 800, glow: 0.02, pat: 'MOTTLE', patK: 38 },
  bluedragon: { fan: 1.1, grain: 0.08, grainK: 4000, glow: 0.34 },
  conesnail: { retK: 0.9, grain: 0.08, grainK: 600, pat: 'NET', patK: 1, tilt: 0, hopL: 0, stretch: 0, glow: 0 },
  triton: { retK: 0.9, grain: 0.12, grainK: 300, pat: 'RIDGE', patK: 11, glow: 0 },
  queenconch: { retK: 0.9, grain: 0.12, grainK: 300, pat: 'RIDGE', patK: 9, tilt: 0.2, hopL: 0.008, stretch: 0.45, glow: 0 },
  tigercowrie: { retK: 0.9, grain: 0.04, grainK: 600, pat: 'TIGER', patK: 150, glow: 0.03 },
};
const VERT_COMMON = /* glsl */`
attribute vec3 aK;
attribute vec4 aD;
attribute vec4 aI;
varying vec3 vObj;
varying vec3 vK;`;
// slug: aI = (contract, swim, phase, motion). The mantle's rim ripples with a slow wave along its edge and, in a swim, flaps with a wave from tail to head while the body arches; a frightened slug draws its rim in, shortens and rounds up,
// stalks (rhinophores, gill leaves, tentacles: part 1, base and sway in aD) shorten and sway, the sea hare's parapodia (part 2) flutter and fold
const VERT_SLUG = /* glsl */`
uniform float uL, uRuf, uRufF, uRufK, uSwimA, uCon, uFlap;
vec3 gaBody(vec3 p) {
  vObj = position; vK = aK;
  float part = aK.x, ret = aI.x, sw = aI.y, ph = aI.z, mo = aI.w, t = clamp(position.z / uL + 0.5, 0.0, 1.0);
  if (part < 0.5) {
    float rw = aK.y, e = rw * rw, c = ret * uCon;
    p.y += uRuf * e * (0.35 + 0.65 * mo) * sin(uTime * uRufF - aK.z * uRufK + ph) * (1.0 - 0.8 * ret);
    p.y += sw * uSwimA * e * (0.35 + 0.65 * sin(uTime * 5.2 - t * 6.5 + ph));
    p.x *= 1.0 + sw * 0.1 * rw;
    p.x += sw * 0.04 * uL * sin(uTime * 2.6 - t * 5.0 + ph) * sin(3.14159 * t);
    p.y += sw * 0.3 * uSwimA * sin(uTime * 2.6 - t * 5.0 + ph + 1.0) * sin(3.14159 * t);
    p.x *= 1.0 - c * (0.25 + 0.5 * rw); p.z *= 1.0 - c * 0.3; p.y += c * position.y * 0.9;
  } else if (part < 1.5) {
    vec3 base = aD.xyz; float s = aK.y, w2 = s * s, sa = aD.w * (1.0 - 0.5 * ret);
    p = base + (p - base) * (1.0 - ret * uCon * 1.7);
    p.x += sa * sin(uTime * 1.3 + aK.z * 2.0 + ph) * w2;
    p.z += sa * 0.7 * cos(uTime * 0.9 + aK.z * 3.0 + ph) * w2;
    p.y += sa * 0.4 * sin(uTime * 1.1 + aK.z + ph * 1.7) * w2 + sw * 0.01 * w2;
  } else {
    float e = aK.y;
    p.y += uFlap * e * sin(uTime * 0.9 + position.z * 30.0 + ph) * (1.0 - 0.8 * ret);
    p.x *= 1.0 - ret * 0.55 * e; p.y -= ret * 0.02 * e;
  }
  return p;
}`;
// snail: aI = (retract, hop | tuck, phase, motion). Shell (part 0) stays rigid (the conch's pitches up and lifts with a hop); the soft body and its stalks (parts 1 and 2, aD = the aperture they retract to) shrink toward the aperture
// when frightened (and by day for the cone snail: tuck) and lurch forward in a hop; the cowrie's mantle and papillae (parts 3 and 4, aD = the spot on the shell under them) pull under the shell
const VERT_SNAIL = /* glsl */`
uniform float uRetK, uStretch, uHopTilt, uHopLift, uPivZ;
vec3 gaBody(vec3 p) {
  vObj = position; vK = aK;
  float part = aK.x, ret = aI.x, ph = aI.z, mo = aI.w, hop = 0.0;
  #ifdef MODE_HOP
  hop = aI.y;
  #endif
  #ifdef MODE_TUCK
  float tk = aI.y;
  #else
  float tk = 0.0;
  #endif
  if (part < 0.5) {
    #ifdef MODE_HOP
    float a = hop * uHopTilt, ca = cos(a), sa = sin(a); vec3 d = p - vec3(0.0, 0.0, uPivZ);
    p = vec3(0.0, 0.0, uPivZ) + vec3(d.x, d.y * ca - d.z * sa, d.y * sa + d.z * ca); p.y += hop * uHopLift;
    #endif
  } else if (part < 2.5) {
    float r = max(ret, tk); vec3 piv = aD.xyz, d = p - piv;
    d.z *= 1.0 + hop * uStretch; p = piv + d * (1.0 - r * uRetK);
    if (part > 1.5) {
      float s = aK.y, w2 = s * s, sa = aD.w * (1.0 - 0.6 * r);
      p.x += sa * sin(uTime * 1.1 + ph + aK.z * 2.0) * w2;
      p.y += sa * 0.5 * sin(uTime * 0.8 + ph * 1.7 + aK.z) * w2;
      p.z += sa * 0.6 * cos(uTime * 0.7 + ph * 1.3 + aK.z * 3.0) * w2;
    }
  } else {
    p = mix(p, aD.xyz, smoothstep(0.0, 1.0, ret * 1.25));
    if (part > 3.5) p.y += 0.0012 * sin(uTime * 1.2 + ph + position.x * 200.0 + position.z * 120.0) * (1.0 - ret);
  }
  return p;
}`;
// blue dragon: aI = (fright, fan, phase, motion). The cerata (fingers, part 2; the finger's place in its cluster, -1..1, rides in aD.w) spread and close in a fan about their base, sway; a fright folds them in
const VERT_DRAGON = /* glsl */`
uniform float uFanK;
vec3 gaBody(vec3 p) {
  vObj = position; vK = aK;
  float part = aK.x, ret = aI.x, fan = aI.y, ph = aI.z;
  if (part > 1.5) {
    vec3 piv = aD.xyz, d = p - piv; float s = aK.y, a = (fan - 0.45) * aD.w * uFanK * (1.0 - ret), ca = cos(a), sa = sin(a);
    d = vec3(d.x * ca + d.z * sa, d.y, -d.x * sa + d.z * ca) * (1.0 - 0.5 * ret);
    d.y += 0.0014 * s * s * sin(uTime * 1.6 + ph + s * 2.0);
    p = piv + d;
  } else if (part > 0.5) {
    p.y += 0.0004 * sin(uTime * 1.3 + ph) * aK.y;
  }
  return p;
}`;
const FRAG_DECL = /* glsl */`
uniform float uGrain, uGrainK, uPatK, uGlow;
varying vec3 vObj;
varying vec3 vK;
float gH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float gN(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gH(i), gH(i + vec3(1, 0, 0)), f.x), mix(gH(i + vec3(0, 1, 0)), gH(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(gH(i + vec3(0, 0, 1)), gH(i + vec3(1, 0, 1)), f.x), mix(gH(i + vec3(0, 1, 1)), gH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`;
const FRAG_BODY = /* glsl */`#include <color_fragment>
{
  float g = gH(floor(vObj * uGrainK));
  diffuseColor.rgb *= 1.0 + uGrain * (g - 0.5);
  #ifdef PAT_MOTTLE
  { float n = gN(vObj * uPatK + 3.0), m2 = gN(vObj * uPatK * 2.7 + 9.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.1, 0.04, 0.08), smoothstep(0.55, 0.8, n) * 0.5);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.66, 0.68), smoothstep(0.72, 0.85, m2) * 0.35); }
  #endif
  #ifdef PAT_TIGER
  if (vK.x < 3.5) { vec3 q = vObj * uPatK, id = floor(q), f = fract(q) - 0.5; float h1 = gH(id), h2 = gH(id + 7.3), h3 = gH(id + 3.1);
    float d = length(f - (vec3(h1, h2, h3) - 0.5) * 0.35), on = step(0.3, h1), r = 0.2 + 0.14 * h2;
    vec3 sp = vK.x < 0.5 ? vec3(0.2, 0.1, 0.05) : vec3(0.88, 0.8, 0.66);
    diffuseColor.rgb = mix(diffuseColor.rgb, sp, (1.0 - smoothstep(r * 0.7, r, d)) * on * (vK.x < 0.5 ? 0.9 : 0.55)); }
  #endif
  #ifdef PAT_NET
  if (vK.x < 0.5 && vK.y > 0.14) {
    vec2 q = vec2(vK.z * 15.0, vK.y * 7.5); vec2 ab = vec2(q.x + q.y, q.x - q.y), fa = abs(fract(ab) - 0.5); float ln = smoothstep(0.34, 0.46, max(fa.x, fa.y));
    float cell = gH(vec3(floor(ab), 1.0)), fill = step(0.55, cell) * smoothstep(0.0, 0.1, fa.x) * 0.5;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.17, 0.07), clamp(ln * 0.9 + fill, 0.0, 0.92));
  }
  #endif
  #ifdef PAT_RIDGE
  if (vK.x < 0.5) {
    float rid = 0.5 + 0.5 * cos(vK.z * 6.2832 * uPatK), n = gN(vObj * 70.0), n2 = gN(vObj * 24.0 + 2.0);
    diffuseColor.rgb *= 1.0 - 0.2 * rid * smoothstep(0.1, 0.5, vK.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62, 0.48, 0.36), smoothstep(0.5, 0.78, n2) * 0.45 * (0.5 + 0.5 * n));
  }
  #endif
}`;

function material(id, cfg) {
  const P = SPECS[id], M = MAT[id], mat = makeCreatureMaterial({ amp: 0, freq: 1, wave: 1 }), u = mat.userData.u, base = mat.onBeforeCompile;
  Object.assign(u, { uGrain: { value: M.grain }, uGrainK: { value: M.grainK }, uPatK: { value: M.patK || 1 }, uGlow: { value: M.glow || 0 } });
  let decl;
  if (P.kind === 'slug') { Object.assign(u, { uL: { value: P.L }, uRuf: { value: M.ruf }, uRufF: { value: M.rufF }, uRufK: { value: M.rufK }, uSwimA: { value: M.swimA }, uCon: { value: M.con }, uFlap: { value: M.flap || 0 } }); decl = VERT_SLUG; }
  else if (P.kind === 'dragon') { Object.assign(u, { uFanK: { value: M.fan } }); decl = VERT_DRAGON; }
  else { Object.assign(u, { uRetK: { value: M.retK }, uStretch: { value: M.stretch || 0 }, uHopTilt: { value: M.tilt || 0 }, uHopLift: { value: M.hopL || 0 }, uPivZ: { value: P.pivZ || 0 } }); decl = VERT_SNAIL; }
  mat.onBeforeCompile = (shader) => {
    base(shader);   // adds every uniform in `u`
    shader.vertexShader = shader.vertexShader.replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>' + VERT_COMMON + decl).replace('#include <project_vertex>', 'transformed = gaBody(transformed);\n#include <project_vertex>');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>' + FRAG_DECL).replace('#include <color_fragment>', FRAG_BODY)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGlow * diffuseColor.rgb;');
  };
  mat.defines = { ...(mat.defines || {}) }; if (M.pat) mat.defines['PAT_' + M.pat] = '';
  if (id === 'queenconch') mat.defines.MODE_HOP = ''; if (id === 'conesnail') mat.defines.MODE_TUCK = '';
  mat.customProgramCacheKey = () => 'gastropods-' + id;
  mat.color.setScalar(cfg.gain);
  return mat;
}

// ───────────────────────────── spawn sites ─────────────────────────────
const STEP = 1.6;   // terrain.js builds the ground as a 1.6 m grid of field.heightAt, every quad split along its b-c diagonal
const _b = {};
const UNSAFE = new Set(['cave', 'arch', 'wreck', 'vent', 'magma', 'volcano', 'trench', 'canyon']);
const ISLES = new Set(['islet', 'volisland', 'cay']);
const slopeAt = (f, x, z, e = 1.2) => Math.hypot(f.heightAt(x + e, z) - f.heightAt(x - e, z), f.heightAt(x, z + e) - f.heightAt(x, z - e)) / (2 * e);
/** how well the ground at (x, z) suits a species, 0 = not at all */
const SUIT = {
  spanishdancer(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z); return r > 0.1 || e > 0.25 ? 0.3 + 0.7 * Math.max(r, e * 0.9) : 0; },
  chromodoris(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z); return r > 0.12 || e > 0.2 ? 0.3 + 0.7 * Math.max(r, e * 0.9) : 0; },
  seahare(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z), m = f.meadowAt ? f.meadowAt(x, z) : 0; return (r > 0.1 || e > 0.35) && m < 0.3 ? 0.3 + 0.7 * Math.max(r, e * 0.6) : 0; },   // rocky shallows and rubble, no meadow
  conesnail(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z), s = 1.15 - 1.4 * r - 0.6 * e; return s > 0.3 ? clamp(s, 0, 1) : 0; },   // sand, a little rubble
  triton(f, x, z) { const e = f.reefAt(x, z); return e > 0.3 ? 0.4 + 0.6 * e : 0; },
  queenconch(f, x, z) { const m = f.meadowAt ? f.meadowAt(x, z) : 0, s = 1 - 1.5 * f.rockAt(x, z) - 0.5 * f.reefAt(x, z) + 0.5 * m; return s > 0.45 ? clamp(s, 0, 1) : 0; },   // seagrass meadows and sand flats
  tigercowrie(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z); return e > 0.2 || r > 0.15 ? 0.3 + 0.7 * Math.max(r * 0.8, e) : 0; },
};
/** a site for a species: depth window, suitable ground and slope, outside landmark pads and hot spots (the centre of a patch) */
function siteOk(f, id, x, z) {
  const sp = SP[id], d = -f.heightAt(x, z);
  if (d < sp.min + 0.3 || d > sp.max) return false;
  if (f.clearAt && f.clearAt(x, z)) return false;
  if (f.biomeAt) { const b = f.biomeAt(x, z, _b); if ((b.vent || 0) > 0.1 || (b.magma || 0) > 0.1 || (b.trench || 0) > 0.1) return false; }
  if (f.featuresNear) for (const ft of f.featuresNear(x, z, 4)) if (UNSAFE.has(ft.type)) return false;
  return SUIT[id](f, x, z) > 0 && slopeAt(f, x, z) <= CFG[id].slope;
}
/** open water for a raft of blue dragons: deep enough that no seabed is anywhere near, and no island within 80 m */
function raftOk(f, x, z) {
  if (-f.heightAt(x, z) < 8) return false;
  if (f.featuresNear) for (const ft of f.featuresNear(x, z, 90)) if (ISLES.has(ft.type) && Math.hypot(ft.x - x, ft.z - z) < ft.r + 80) return false;
  return true;
}

// ───────────────────────────── patches ─────────────────────────────
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _nv = new THREE.Vector3(), _wn = { x: 0, y: 1, z: 0 };
const _flip = new THREE.Quaternion(0, 0, 1, 0);   // half a turn about z: belly up
const _tc = new THREE.Color();
const TINT = {
  spanishdancer: (r) => _tc.setRGB(r.R(0.88, 1.1), r.R(0.85, 1.12), r.R(0.85, 1.1)),
  chromodoris: (r) => _tc.setRGB(r.R(0.9, 1.08), r.R(0.92, 1.08), r.R(0.92, 1.05)),
  seahare: (r) => _tc.setRGB(r.R(0.8, 1.15), r.R(0.8, 1.12), r.R(0.82, 1.12)),
  bluedragon: (r) => _tc.setRGB(r.R(0.92, 1.08), r.R(0.94, 1.06), r.R(0.96, 1.04)),
  conesnail: (r) => _tc.setRGB(r.R(0.88, 1.1), r.R(0.88, 1.08), r.R(0.88, 1.08)),
  triton: (r) => _tc.setRGB(r.R(0.9, 1.1), r.R(0.88, 1.1), r.R(0.85, 1.1)),
  queenconch: (r) => _tc.setRGB(r.R(0.88, 1.1), r.R(0.88, 1.1), r.R(0.85, 1.1)),
  tigercowrie: (r) => _tc.setRGB(r.R(0.92, 1.06), r.R(0.9, 1.06), r.R(0.88, 1.08)),
};
const SWIM = { dur: [5, 8], speed: 0.32, ramp: 1.2, gap: { night: [70, 170], dawn: [90, 200], evening: [70, 170], morning: [250, 600], day: [500, 1200] } };
const DRIFT = 1, _dp = { x: 0, y: -0.5, z: 0 };   // share of the local water flow (drift.js) that carries a blue dragon raft (it floats at the surface: the current moves it on top of the waves' direction and the wind); every other gastropod is on the seabed: 0

class Patch {
  constructor(group, id) {
    this.group = group; this.id = id; this.cfg = CFG[id]; this.P = SPECS[id]; this.sp = SP[id]; this.kind = this.cfg.kind; this.low = lowY(id);
    const base = baseGeometry(id), cap = this.cfg.cap, g = new THREE.BufferGeometry();
    g.setIndex(base.index); for (const k of ['position', 'normal', 'color', 'aK', 'aD']) g.setAttribute(k, base.getAttribute(k));   // one set of vertex buffers for every patch of a species
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aI', this.attr);
    this.mesh = new THREE.InstancedMesh(g, group.mats[id], cap);
    this.mesh.matrixAutoUpdate = false; this.mesh.visible = false; this.mesh.count = 0; group.scene.add(this.mesh);
    this.active = false; this.n = 0; this.cx = 0; this.cy = 0; this.cz = 0; this.rad = 1; this.held = false; this.dbg = false;
    this.rng = null; this.site = null; this.sid = '';   // the plan's site and its stream, set by the group before spawn()
    // x z: place; g: ground height under the animal; yaw / hd: the way it faces / wants to go; v / vt: speed and its target; tm: seconds to the next go / rest; tx tz: crown-of-thorns the triton heads for; nx ny nz: ground normal;
    // cur / peak / until: reaction, its peak fright and when it ends; act: the extra shader value (swim, hop, tuck); lift: height over the ground (swim); sink: share of the burial depth; sw / swT: swim amount and the timer to the next swim / its end; hp: hop clock
    for (const k of ['x', 'z', 'g', 'yaw', 'hd', 'v', 'vt', 'tm', 'tx', 'tz', 'nx', 'ny', 'nz', 'size', 'ph', 'cur', 'peak', 'until', 'mo', 'px', 'py', 'pz', 'fr', 'spd', 'act', 'lift', 'sink', 'sw', 'swT', 'swD', 'hp', 'hpP', 'ht']) this[k] = new Float32Array(cap);
    this.go = new Uint8Array(cap); this.mode = new Uint8Array(cap);
  }
  deactivate() { this.active = false; this.mesh.visible = false; this.mesh.count = 0; this.n = 0; this.held = false; }

  // ---- the cached ground: the terrain mesh's own height grid around the patch, and where the species may stand ----
  /** height of the ground MESH at (x, z) from the cache */
  hAt(x, z) {
    const n = this.gw, gx = x / STEP - this.i0, gz = z / STEP - this.j0;
    let i = Math.floor(gx), j = Math.floor(gz); i = clamp(i, 0, n - 2); j = clamp(j, 0, n - 2);
    const fx = clamp(gx - i, 0, 1), fz = clamp(gz - j, 0, 1), H = this.hs, a = H[j * n + i], b = H[j * n + i + 1], c = H[(j + 1) * n + i], d = H[(j + 1) * n + i + 1];
    return fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  }
  /** may an animal stand at (x, z)? (the nearest grid vertex was suitable and free at spawn) */
  okAt(x, z) {
    const n = this.gw, i = Math.round(x / STEP - this.i0), j = Math.round(z / STEP - this.j0);
    return i >= 0 && j >= 0 && i < n && j < n && this.ok[j * n + i] === 1;
  }
  /** build the cache for a patch centred at (x, z): heights, suitability (depth window, ground kind, slope, boulders) */
  buildGround(f, x, z) {
    const id = this.id, c = this.cfg, sp = this.sp, H = c.home + 3 + 2.2 * STEP, n = Math.ceil((2 * H) / STEP) + 2, dbg = this.dbg;
    this.i0 = Math.floor((x - H) / STEP); this.j0 = Math.floor((z - H) / STEP); this.gw = n;
    this.hs = new Float32Array(n * n); this.ok = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) this.hs[j * n + i] = f.heightAt((this.i0 + i) * STEP, (this.j0 + j) * STEP);
    // boulders (terrain.js decor colliders [x, y, z, r, hardness]) within reach of the patch block walking
    const t = this.group.game.terrain, cc = [], reach = H + 8;
    for (let cz = Math.floor((z - reach) / 64); cz <= Math.floor((z + reach) / 64); cz++) for (let cx = Math.floor((x - reach) / 64); cx <= Math.floor((x + reach) / 64); cx++) {
      const ch = t.chunks.get(t.key(cx, cz)); if (!ch) continue;
      const k = ch.colliders;
      for (let i = 0; i < k.length; i += 5) { if ((k[i] - x) ** 2 + (k[i + 2] - z) ** 2 > reach * reach) continue; cc.push(k[i], k[i + 2], k[i + 3]); }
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
  /**
   * Rest animal i at (x, z): the plane over the highest of five ground samples under its footprint gives the height (`g`, the lowest point of the animal touches it) and the target normal;
   * `snap` takes the normal at once (spawn), else it follows over about a third of a second.
   */
  fit(i, x, z, dt, snap) {
    const r = this.fr[i], r2 = r * 0.7071, h0 = this.hAt(x, z), hE = this.hAt(x + r, z), hW = this.hAt(x - r, z), hN = this.hAt(x, z + r), hS = this.hAt(x, z - r);
    const hA = this.hAt(x + r2, z + r2), hB = this.hAt(x - r2, z + r2), hC = this.hAt(x + r2, z - r2), hD = this.hAt(x - r2, z - r2);
    const dx = 0.5 * ((hE - hW) / (2 * r) + (hA + hC - hB - hD) / (4 * r2)), dz = 0.5 * ((hN - hS) / (2 * r) + (hA + hB - hC - hD) / (4 * r2)), l = Math.hypot(dx, 1, dz);
    let g = Math.max(h0, hE - dx * r, hW + dx * r, hN - dz * r, hS + dz * r);
    g = Math.max(g, hA - (dx + dz) * r2, hB - (dz - dx) * r2, hC - (dx - dz) * r2, hD + (dx + dz) * r2);
    this.g[i] = g;
    const k = snap ? 1 : Math.min(1, dt * 3), a = this.nx[i] + (-dx / l - this.nx[i]) * k, b = this.ny[i] + (1 / l - this.ny[i]) * k, c = this.nz[i] + (-dz / l - this.nz[i]) * k, m = Math.hypot(a, b, c);
    this.nx[i] = a / m; this.ny[i] = b / m; this.nz[i] = c / m;
  }
  /** write animal i's matrix and its photo centre */
  put(i) {
    const s = this.size[i], c = this.cfg;
    _q.setFromUnitVectors(_up, _nv.set(this.nx[i], this.ny[i], this.nz[i])); _q.multiply(_q2.setFromAxisAngle(_up, this.yaw[i]));
    const y = this.g[i] + this.lift[i] - (this.low + (c.bury ? this.sink[i] * c.bury : 0)) * s;
    _m.compose(_p.set(this.x[i], y, this.z[i]), _q, _s.setScalar(s)); this.mesh.setMatrixAt(i, _m);
    this.px[i] = this.x[i]; this.py[i] = this.g[i] + this.lift[i] + this.P.cy * s; this.pz[i] = this.z[i];
  }
  setI(i) { const a = this.attr.array, o = i * 4; a[o] = this.cur[i]; a[o + 1] = this.act[i]; a[o + 2] = this.ph[i]; a[o + 3] = this.mo[i]; }

  /** spawn n animals around (x, z) from the patch's stream; false when too few found a place */
  spawn(f, x, z, n, now) {
    const c = this.cfg, R = this.rng.R, G = this.group, sp = this.sp, K = sizeMul(sp), P = this.P, phase = G.phase;
    this.buildGround(f, x, z);
    let k = 0; const spread = c.spread[0] * K ** 0.5 + c.spread[1] * Math.sqrt(n);
    for (let t = 0; t < n * 10 && k < n; t++) {
      const an = R(0, TAU), r = n > 1 || t ? spread * Math.sqrt(R(0.02, 1)) : 0, ix = x + Math.sin(an) * r, iz = z + Math.cos(an) * r, s = R(c.size[0], c.size[1]) * K;
      if (!this.okAt(ix, iz)) continue;
      let near = false; for (let q = 0; q < k; q++) if (Math.hypot(this.x[q] - ix, this.z[q] - iz) < c.gap * P.span * 0.5 * (s + this.size[q])) near = true;
      if (near) continue;
      this.size[k] = s; this.fr[k] = Math.max(0.15, P.rad * s * 0.8); this.x[k] = ix; this.z[k] = iz; this.nx[k] = 0; this.ny[k] = 1; this.nz[k] = 0;
      this.yaw[k] = this.hd[k] = R(0, TAU);
      this.v[k] = this.vt[k] = 0; this.tm[k] = R(0, c.rest[1]); this.go[k] = 0; this.mode[k] = 0; this.cur[k] = this.peak[k] = this.until[k] = 0; this.mo[k] = 0;
      this.ph[k] = R(0, TAU); this.spd[k] = R(c.speed[0], c.speed[1]); this.act[k] = 0; this.lift[k] = 0; this.sink[k] = 0; this.sw[k] = 0; this.swD[k] = 0; this.hp[k] = R(0, 3); this.ht[k] = 0;
      this.swT[k] = R(8, 70); this.hpP[k] = c.hop ? R(c.hop[0], c.hop[1]) : 0;
      if (c.bury) { const tk = CONE_TUCK[phase] ?? 0; this.act[k] = tk; this.sink[k] = tk; }
      this.fit(k, ix, iz, 0, true); this.mesh.setColorAt(k, TINT[this.id](this.rng));
      this.put(k); this.setI(k); k++;
    }
    if (k < Math.max(1, Math.floor(n / 3))) return false;
    this.n = k; this.mesh.count = k; this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true; this.attr.needsUpdate = true;
    let sy = 0; for (let i = 0; i < k; i++) sy += this.g[i];
    this.cx = x; this.cz = z; this.cy = sy / k;
    this.rad = c.home + 1 + P.span * c.size[1] * K * 0.6;
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(this.cx, this.cy + 1, this.cz), this.rad + 3 + (c.lift ? 1.5 : 0));
    this.active = true; this.mesh.visible = true; this.held = false; this.t0 = now;
    return true;
  }

  /** one step of every animal; `reach` is how far the sub is noticed (m, times this kind's sensitivity) */
  tick(dt, now, sub, dc, reach) {
    if (this.held) return;
    const c = this.cfg, n = this.n, R = this.rng.R, G = this.group, noticed = dc - this.rad <= reach * shyK + 0.5, id = this.id;
    const phase = G.phase, dancer = id === 'spanishdancer', cone = !!c.bury, conch = !!c.hop, triton = !!c.hunt;
    const walkK = (dancer ? DANCER_WALK[phase] : cone ? CONE_WALK[phase] : 1) ?? 1, tuckLvl = cone ? CONE_TUCK[phase] ?? 0 : 0;
    let dirtyM = false, dirtyI = false;
    for (let i = 0; i < n; i++) {
      const f = noticed ? alarm(sub, this.px[i], this.py[i], this.pz[i], c.sens * shyK) : 0, cur0 = this.cur[i], v0 = this.v[i], act0 = this.act[i], lift0 = this.lift[i], sink0 = this.sink[i];
      // --- fright: a reaction that rises fast, holds, and relaxes slowly (about 20 s) ---
      if (f > c.thr) { if (f > this.peak[i]) this.peak[i] = f; this.until[i] = now + R(c.hold[0], c.hold[1]); }
      const target = this.until[i] > now ? clamp(this.peak[i] * c.react, 0.4, 1) : 0;
      if (target === 0) this.peak[i] = 0;
      const dc0 = target - cur0; if (dc0 !== 0) { const k = 1 - Math.exp(-dt * (dc0 > 0 ? c.up : c.down)); this.cur[i] += dc0 * k; if (Math.abs(this.cur[i] - target) < 1e-3) this.cur[i] = target; }
      const calm = this.cur[i] < 0.2;
      // --- the cone snail: sinks into the sand and draws its body in by day, comes out at dusk (slowly, over about half a minute) ---
      if (cone) { const d = tuckLvl - this.act[i], r = 0.035 * dt; this.act[i] = Math.abs(d) <= r ? tuckLvl : this.act[i] + Math.sign(d) * r; this.sink[i] = this.act[i]; }
      // --- the Spanish dancer's swim: a few seconds up off the ground, rippling its mantle; only when it is calm and no sub is near ---
      if (dancer) {
        if (this.sw[i] === 0 && this.swD[i] === 0) {
          this.swT[i] -= dt;
          if (this.swT[i] <= 0) { this.swT[i] = R(...SWIM.gap[phase]); if (calm && dc - this.rad > 12 && R(0, 1) < DANCER_SWIM[phase]) this.startSwim(i, R); }
        } else {
          this.swD[i] -= dt; this.ht[i] += dt;
          if (f > c.thr * 1.5 && this.swD[i] > SWIM.ramp) this.swD[i] = SWIM.ramp;   // a sub rushing in ends the dance early
          const ramp = Math.min(1, this.ht[i] / SWIM.ramp, Math.max(0, this.swD[i]) / SWIM.ramp);
          this.sw[i] = smooth01(ramp);
          if (this.swD[i] <= 0) { this.swD[i] = 0; this.sw[i] = 0; this.swT[i] = R(...SWIM.gap[phase]); this.go[i] = 0; this.tm[i] = R(c.rest[0], c.rest[1]); }
        }
        this.act[i] = this.sw[i]; this.lift[i] = this.sw[i] * c.lift * this.size[i] * (0.85 + 0.15 * Math.sin(now * 2.6 + this.ph[i]));
      }
      // --- the conch's hop clock: a short push every few seconds while it is moving ---
      let hopV = 0;
      if (conch) {
        const going = this.go[i] === 1 && calm;
        if (going) { this.hp[i] += dt; const u = (this.hp[i] % this.hpP[i]) / this.hpP[i], sh = u < 0.3 ? Math.sin((Math.PI * u) / 0.3) : 0; this.act[i] += (sh - this.act[i]) * (1 - Math.exp(-dt * 14)); hopV = sh / 0.191; }
        else this.act[i] += (0 - this.act[i]) * (1 - Math.exp(-dt * 6));
      }
      // --- the triton: a crown-of-thorns starfish within reach draws it, slowly ---
      if (triton && calm) {
        this.ht[i] -= dt;
        if (this.ht[i] <= 0) {
          this.ht[i] = R(1.5, 3);
          if (G.nearCrown(this.x[i], this.z[i], c.hunt, this, i)) { this.mode[i] = 1; } else if (this.mode[i] === 1) this.mode[i] = 0;
        }
      }
      // --- crawl: go a while, stand a while, wander inside the home range; a reacting animal stands still ---
      let vt = 0, wantHd = this.hd[i];
      const swimming = this.sw[i] > 0;
      if (swimming) { vt = SWIM.speed * this.sw[i]; wantHd = this.hd[i]; }
      else if (triton && this.mode[i] === 1 && calm) {
        const dx = this.tx[i] - this.x[i], dz = this.tz[i] - this.z[i], d = Math.hypot(dx, dz);
        if (d > 0.35 * this.size[i] + 0.3) { wantHd = Math.atan2(dx, dz); vt = this.spd[i] * 1.6 * speedK; } else vt = 0;   // next to the starfish it stays
      } else if (calm && !(cone && this.act[i] > 0.4)) {
        this.tm[i] -= dt;
        if (this.tm[i] <= 0) { this.go[i] ^= 1; this.tm[i] = this.go[i] ? R(c.go[0], c.go[1]) : R(c.rest[0], c.rest[1]); if (this.go[i]) this.hd[i] += R(-1.2, 1.2); }
        if (this.go[i]) { vt = this.spd[i] * walkK * speedK; wantHd = this.hd[i] + R(-1, 1) * c.turn * dt * 4; }
      }
      const eh = angDiff(this.hd[i], wantHd); if (eh !== 0) { const st = c.turn * 2 * dt; this.hd[i] += Math.abs(eh) <= st ? eh : Math.sign(eh) * st; }
      if (conch) this.v[i] = vt * hopV;
      else { this.v[i] += (vt - this.v[i]) * (1 - Math.exp(-dt * 1.5)); if (vt === 0 && this.v[i] < 5e-4) this.v[i] = 0; }
      if (this.v[i] > 0) {
        const mv = this.v[i] * dt * (swimming ? 1 : clamp(1 - Math.abs(angDiff(this.yaw[i], this.hd[i])) / 1.2, 0, 1)), nx = this.x[i] + Math.sin(this.hd[i]) * mv, nz = this.z[i] + Math.cos(this.hd[i]) * mv;
        const out = (nx - this.cx) ** 2 + (nz - this.cz) ** 2 > (c.home * (triton && this.mode[i] === 1 ? 1.3 : 1)) ** 2;
        if ((swimming || this.okAt(nx, nz)) && !out) { this.x[i] = nx; this.z[i] = nz; this.fit(i, nx, nz, dt, false); }
        else if (swimming) { this.hd[i] = Math.atan2(this.cx - this.x[i], this.cz - this.z[i]); }   // the dance stays over the patch's ground
        else { this.hd[i] = Math.atan2(this.cx - this.x[i], this.cz - this.z[i]) + R(-1, 1); this.v[i] = 0; this.mode[i] = 0; }
      }
      const mo = clamp((swimming ? 1 : this.v[i] / (c.speed[1] * (conch ? 3.5 : 1.5) * speedK + 1e-4)), 0, 1); this.mo[i] += (mo - this.mo[i]) * (1 - Math.exp(-dt * 1.2));
      // --- orientation: they head where they go ---
      const ey = angDiff(this.yaw[i], this.hd[i]), st = c.turn * (swimming ? 2 : 1) * dt; let moved = this.v[i] > 0 || v0 > 0 || this.lift[i] !== lift0 || this.sink[i] !== sink0;
      if (ey !== 0) { this.yaw[i] += Math.abs(ey) <= st ? ey : Math.sign(ey) * st; moved = true; }
      if (moved) { this.put(i); dirtyM = true; }
      if (this.cur[i] !== cur0 || this.act[i] !== act0 || moved || this.mo[i] > 0.001 || this.sw[i] > 0) { this.setI(i); dirtyI = true; }
    }
    if (dirtyM) this.mesh.instanceMatrix.needsUpdate = true;
    if (dirtyI) this.attr.needsUpdate = true;
  }
  /** a dance: heads along its way for the next seconds (a heading whose ground holds all the way, else it stays put) */
  startSwim(i, R) {
    for (let k = 0; k < 4; k++) {
      const hd = this.hd[i] + (k ? R(-2.5, 2.5) : 0), dur = R(SWIM.dur[0], SWIM.dur[1]), d = SWIM.speed * 0.8 * dur, ex = this.x[i] + Math.sin(hd) * d, ez = this.z[i] + Math.cos(hd) * d;
      if (this.okAt(ex, ez) && this.okAt((ex + this.x[i]) / 2, (ez + this.z[i]) / 2) && (ex - this.cx) ** 2 + (ez - this.cz) ** 2 < (this.cfg.home * 0.95) ** 2) { this.hd[i] = hd; this.swD[i] = dur; this.ht[i] = 0; return true; }
    }
    return false;
  }
  /** test helper: freeze the animals with the given pose (react 0..1: contraction / withdrawal / mantle in; act 0..1: swim / hop / tuck; mo 0..1); hold(null) lets them behave again */
  hold(pose) {
    if (pose === null) { this.held = false; return this; }
    this.held = true; const { react = 0, act = 0, mo = 0 } = pose;
    for (let i = 0; i < this.n; i++) { this.cur[i] = react; this.act[i] = act; this.mo[i] = mo; if (this.id === 'spanishdancer') { this.sw[i] = act; this.lift[i] = act * this.cfg.lift * this.size[i]; this.put(i); } this.setI(i); }
    this.mesh.instanceMatrix.needsUpdate = true; this.attr.needsUpdate = true; return this;
  }
}

/** a raft of blue dragons: floats at the waterline, belly up, drifts with the waves' direction and a little wind; never dives */
class Raft {
  constructor(group, id) {
    this.group = group; this.id = id; this.cfg = CFG[id]; this.P = SPECS[id]; this.sp = SP[id]; this.kind = 'dragon';
    const base = baseGeometry(id), cap = this.cfg.cap, g = new THREE.BufferGeometry();
    g.setIndex(base.index); for (const k of ['position', 'normal', 'color', 'aK', 'aD']) g.setAttribute(k, base.getAttribute(k));
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aI', this.attr);
    this.mesh = new THREE.InstancedMesh(g, group.mats[id], cap);
    this.mesh.matrixAutoUpdate = false; this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.count = 0; group.scene.add(this.mesh);
    this.active = false; this.n = 0; this.held = false; this.dbg = false; this.rng = null; this.site = null; this.sid = '';
    this.pos = { x: 0, z: 0 }; this.radius = 6; this.cx = 0; this.cz = 0; this.cy = 0; this.rad = 4; this.dx = 0; this.dz = 0; this.low = 0;
    for (const k of ['ox', 'oz', 'vx', 'vz', 'yaw', 'size', 'ph', 'cur', 'peak', 'until', 'act', 'px', 'py', 'pz', 'bob']) this[k] = new Float32Array(cap);
  }
  deactivate() { this.active = false; this.mesh.visible = false; this.mesh.count = 0; this.n = 0; this.held = false; }
  spawn(f, x, z, n, now) {
    const c = this.cfg, R = this.rng.R, K = sizeMul(this.sp), spread = c.spread[0] * K ** 0.5 + c.spread[1] * Math.sqrt(n);
    this.cx = x; this.cz = z; this.pos.x = x; this.pos.z = z;
    const dir = Math.atan2(0.39, 0.92) + R(-0.6, 0.6), spd = R(c.speed[0], c.speed[1]) * (0.7 + 0.6 * sea.state.amp);   // the main swell runs along (0.92, 0.39) (sea.js): the wind blows the rafts along with it
    this.dx = Math.cos(dir) * spd; this.dz = Math.sin(dir) * spd;
    for (let k = 0; k < n; k++) {
      const an = R(0, TAU), r = spread * Math.sqrt(R(0.04, 1));
      this.ox[k] = Math.sin(an) * r; this.oz[k] = Math.cos(an) * r; this.vx[k] = this.vz[k] = 0; this.yaw[k] = dir + R(-1.4, 1.4); this.size[k] = R(c.size[0], c.size[1]) * K;
      this.ph[k] = R(0, TAU); this.cur[k] = this.peak[k] = this.until[k] = 0; this.act[k] = R(0, 1);
      this.mesh.setColorAt(k, TINT[this.id](this.rng));
    }
    this.n = n; this.mesh.count = n; this.rad = spread + 3;
    this.active = true; this.mesh.visible = true; this.held = false; this.t0 = now;
    this.place(); if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true; this.attr.needsUpdate = true; this.mesh.instanceMatrix.needsUpdate = true;
    return true;
  }
  /** set every matrix from the raft centre, the offsets and the waves; the sub is `sub` for the fright */
  place() {
    for (let i = 0; i < this.n; i++) {
      const x = this.cx + this.ox[i], z = this.cz + this.oz[i], s = this.size[i];
      sea.waveNormal(x, z, _wn); const wl = sea.waterline(x, z);
      _q.setFromUnitVectors(_up, _nv.set(_wn.x, _wn.y, _wn.z)); _q.multiply(_flip).multiply(_q2.setFromAxisAngle(_up, this.yaw[i]));
      _m.compose(_p.set(x, wl + 0.0006 * s, z), _q, _s.setScalar(s)); this.mesh.setMatrixAt(i, _m);
      this.px[i] = x; this.py[i] = wl + 0.015 * s; this.pz[i] = z;
      const a = this.attr.array, o = i * 4; a[o] = this.cur[i]; a[o + 1] = this.act[i]; a[o + 2] = this.ph[i]; a[o + 3] = 0;
    }
  }
  tick(dt, now, sub, dc, reach) {
    if (this.held) return;
    const c = this.cfg, R = this.rng.R, noticed = dc - this.rad <= reach * shyK + 0.5, wind = 1 + 0.6 * sea.state.amp;
    this.cx += this.dx * dt * speedK * wind; this.cz += this.dz * dt * speedK * wind; this.pos.x = this.cx; this.pos.z = this.cz;
    _dp.x = this.cx; _dp.z = this.cz; drift.carry(_dp, DRIFT, dt); this.cx = _dp.x; this.cz = _dp.z; this.pos.x = this.cx; this.pos.z = this.cz;
    for (let i = 0; i < this.n; i++) {
      // each one wanders a little inside the raft (a soft spring to its own spot), and breathes its cerata open and closed
      this.vx[i] += (Math.sin(now * 0.31 + this.ph[i] * 3) * 0.02 - this.ox[i] * 0.004 - this.vx[i] * 0.4) * dt; this.vz[i] += (Math.cos(now * 0.27 + this.ph[i] * 2) * 0.02 - this.oz[i] * 0.004 - this.vz[i] * 0.4) * dt;
      this.ox[i] += this.vx[i] * dt; this.oz[i] += this.vz[i] * dt;
      this.yaw[i] += 0.04 * Math.sin(now * 0.2 + this.ph[i]) * dt;
      const f = noticed ? alarm(sub, this.px[i], this.py[i], this.pz[i], c.sens * shyK) : 0;
      if (f > c.thr) { if (f > this.peak[i]) this.peak[i] = f; this.until[i] = now + R(c.hold[0], c.hold[1]); }
      const target = this.until[i] > now ? clamp(this.peak[i] * c.react, 0.4, 1) : 0; if (target === 0) this.peak[i] = 0;
      this.cur[i] += (target - this.cur[i]) * (1 - Math.exp(-dt * (target > this.cur[i] ? c.up : c.down)));
      this.act[i] = 0.5 + 0.5 * Math.sin(now * 0.35 + this.ph[i] * 2.1 + Math.sin(now * 0.11 + this.ph[i]) * 1.5);
    }
    this.place(); this.mesh.instanceMatrix.needsUpdate = true; this.attr.needsUpdate = true;
  }
  hold(pose) {
    if (pose === null) { this.held = false; return this; }
    this.held = true; const { react = 0, act = 0.5 } = pose;
    for (let i = 0; i < this.n; i++) { this.cur[i] = react; this.act[i] = act; }
    this.place(); this.mesh.instanceMatrix.needsUpdate = true; this.attr.needsUpdate = true; return this;
  }
}

// ───────────────────────────── the group ─────────────────────────────
class GastropodsGroup {
  constructor() { this.id = 'gastropods'; this.patches = []; this.mats = {}; this.defs = {}; this.plan = null; this.retry = {}; this.acc = 0; this.now = 0; this.phase = 'day'; this.field = null; this.game = null; this.scene = null; }
  init(game) {
    this.game = game; this.field = game.field; this.scene = game.scene; const plan = this.plan = game.fauna.plan;
    for (const id of Object.keys(CFG)) {
      this.mats[id] = material(id, CFG[id]);
      for (let i = 0; i < CFG[id].patches; i++) this.patches.push(CFG[id].kind === 'dragon' ? new Raft(this, id) : new Patch(this, id));
      this.retry[id] = 0;
      const raft = CFG[id].kind === 'dragon';
      this.defs[id] = plan.define('gastropods.' + id, { dens: DENS[id], win: raft ? FAST : undefined, minD: CFG[id].ring[0], maxD: CFG[id].ring[1], test: (s, r, f, g) => g.testSite(id, s, f), species: () => id });
    }
    game.fauna.addGroup(this);
  }
  live(id) { let k = 0; for (const p of this.patches) if (p.active && p.id === id) k++; return k; }
  /** a ground patch is switched off by distance (or hidden): its site may be claimed again in the window, so a revisit shows the identical patch (a raft has drifted off its site: it just goes) */
  retire(p) { if (p.kind !== 'dragon') this.plan.release(p.site); p.deactivate(); }
  /** spawn-rate multiplier of a species: its time-of-day table, the cold-water animals' bias by the sub's places, the species weight and the debug settings */
  rate(id, ctx) { const sp = SP[id]; return (sp.act ? sp.act[ctx.phase] ?? 1 : 1) * (id === 'seahare' ? COLD[ctx.profile] ?? 1 : 1) * spawnMul(sp, 'gastropods'); }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1); this.now += dt; this.phase = ctx.phase;
    const now = this.now, rb = 3 + Math.pow(sub.speed, 1.4) * 3.2, nz = stealth.noise;
    for (const p of this.patches) {
      if (!p.active) continue;
      const dc = Math.hypot(p.cx - sub.pos.x, p.cz - sub.pos.z);
      if (dc > (p.kind === 'dragon' ? 200 : 170)) { this.retire(p); continue; }
      if (dc - p.rad > p.cfg.act) continue;
      p.tick(dt, now, sub, dc, rb * p.cfg.sens * nz);
    }
    this.acc += dt;
    if (this.acc < 0.5) return;
    const step = this.acc, plan = this.plan; this.acc = 0;
    for (const id of Object.keys(CFG)) {
      this.retry[id] -= step;   // a site whose patch could not be built waits a moment before the next claim (it comes back identical, so asking again at once would only repeat the build)
      if (this.retry[id] > 0 || this.live(id) >= CFG[id].target) continue;
      if (CFG[id].kind === 'dragon' && sub.pos.y < -30) continue;   // rafts are only planned while the sub is near the surface
      const site = plan.claim(this.defs[id], sub, this.rate(id, ctx), this.field, this);
      if (!site) continue;
      const p = this.spawn(id, site.x, site.z, COUNT[id](site.rng), site);
      if (!p) { plan.release(site); this.retry[id] = 2; } else if (p.kind === 'dragon') plan.follow(site, p, p.pos);
    }
  }
  /** the plan's test of a site, once per site: ground animals need built terrain around (else not decidable yet), no live patch within 14 m, then the depth window, ground and hot-spot filters; rafts need open water */
  testSite(id, s, f) {
    if (CFG[id].kind === 'dragon') return !this.crowded(s.x, s.z, 40) && raftOk(f, s.x, s.z);
    if (!this.loaded(s.x, s.z)) return DEFER;
    return !this.crowded(s.x, s.z, 14) && siteOk(f, id, s.x, s.z);
  }
  crowded(x, z, r) { for (const p of this.patches) if (p.active && Math.hypot(p.cx - x, p.cz - z) < r) return true; return false; }
  /** the terrain under (x, z) and around the patch is built (an animal on unbuilt ground would float in the void once it is) */
  loaded(x, z) { const t = this.game.terrain; for (const [dx, dz] of [[0, 0], [12, 0], [-12, 0], [0, 12], [0, -12]]) if (!t.chunks.has(t.key(Math.floor((x + dx) / 64), Math.floor((z + dz) / 64)))) return false; return true; }
  /** the nearest live crown-of-thorns starfish within `r` m of (x, z) (echinoderms group): sets patch.tx / tz of animal i and answers whether there is one */
  nearCrown(x, z, r, patch, i) {
    const E = this.game.echinoderms; if (!E) return false;
    let best = r * r, found = false;
    for (const q of E.patches) {
      if (!q.active || q.id !== 'crownofthorns' || Math.hypot(q.cx - x, q.cz - z) > r + q.rad) continue;
      for (let k = 0; k < q.n; k++) { const d = (q.x[k] - x) ** 2 + (q.z[k] - z) ** 2; if (d < best && patch.okAt(q.x[k], q.z[k])) { best = d; patch.tx[i] = q.x[k]; patch.tz[i] = q.z[k]; found = true; } }
    }
    return found;
  }
  /** build a patch at (x, z) for `site` (a plan site or a debug site): a free patch, else recycle the farthest one of the species (a recycled patch's site stays consumed); the patch draws from the site's stream from now on */
  spawn(id, x, z, n, site) {
    const sp = this.game.sub.pos, far = (q) => Math.hypot(q.cx - sp.x, q.cz - sp.z);
    let p = null; for (const q of this.patches) if (q.id === id && (!p || (!q.active && p.active) || (q.active === p.active && far(q) > far(p)))) p = q;
    if (p.active) p.deactivate();
    p.rng = this.plan.rngOf(site); p.site = site; p.sid = site.sid; p.dbg = !site.def;
    if (p.spawn(this.field, x, z, n, this.now)) return p;
    p.site = null; return null;
  }
  /**
   * Every animal that is out and in view, with `info` for the stars: slugs { crawl, spread (not contracted), swim (the dancer in its swim) }, snails { crawl, out (the cone snail out of its tuck), hop (the conch mid-hop),
   * mantle (the cowrie's mantle fully out) }, blue dragons { fanned (cerata fully spread), below (the camera under the surface, looking up at it through Snell's window) }.
   * Only the photo scorer (which provides emit.cam) sees them: they are far too small and too many for the sonar and the hydrophone, like the shellfish.
   */
  sightings(emit) {
    const cam = emit.cam; if (!cam) return;
    for (const p of this.patches) {
      if (!p.active) continue;
      const c = p.cfg, sp = p.sp, raft = p.kind === 'dragon';
      if (raft) {
        if (Math.hypot(p.cx - cam.x, p.cz - cam.z) - p.rad > c.maxDist) continue;
        for (let i = 0; i < p.n; i++) {
          const dx = p.px[i] - cam.x, dz = p.pz[i] - cam.z, up = p.py[i] - cam.y, below = up > 1 && Math.hypot(dx, dz) < 1.13 * up;
          emit(sp, 'big', p.P.span * p.size[i], p.px[i], p.py[i], p.pz[i], { maxDist: c.maxDist, minFrac: c.minFrac, checked: true, info: { fanned: p.act[i] > 0.8 && p.cur[i] < 0.1, below } });
        }
        continue;
      }
      if (Math.hypot(p.cx - cam.x, p.cy - cam.y, p.cz - cam.z) - p.rad > c.maxDist || emit.occluded(p.cx, p.cy + 0.3, p.cz)) continue;
      for (let i = 0; i < p.n; i++) {
        const crawl = p.v[i] > 0.4 * c.speed[0] || p.mo[i] > 0.15;
        const info = p.id === 'spanishdancer' ? { crawl, spread: p.cur[i] < 0.15, swim: p.sw[i] > 0.6 && p.cur[i] < 0.15 }
          : p.kind === 'slug' ? { crawl, spread: p.cur[i] < 0.15 }
          : p.id === 'tigercowrie' ? { crawl, mantle: p.cur[i] < 0.04 }
          : p.id === 'queenconch' ? { crawl, hop: p.act[i] > 0.55 && p.cur[i] < 0.2 }
          : p.id === 'conesnail' ? { crawl, out: p.act[i] < 0.15 && p.cur[i] < 0.2 }
          : { crawl };
        emit(sp, 'big', p.P.span * p.size[i], p.px[i], p.py[i], p.pz[i], { maxDist: c.maxDist, minFrac: c.minFrac, checked: true, info });
      }
    }
  }
  hideAll() { for (const p of this.patches) if (p.active) this.retire(p); }
  /**
   * Test / debug helper (window.__game.gastropods.spawnNear): put a patch of species `id` (n animals, default as in the game) `dist` metres from the sub, `yawOff` radians off its heading, on ground that is inside
   * the depth window (the ground need not suit the species); the blue dragon is put on the water `dist` metres ahead. Returns the patch (patch.hold({ react, act, mo }) freezes the animals in a pose), or null.
   */
  spawnNear(id, dist = 8, n, yawOff = 0, sub = this.game.sub) {
    const f = this.field, sp = SP[id], site = this.plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R, count = n || COUNT[id](site.rng), head = Math.atan2(sub.fwd.x, sub.fwd.z), min = (sub.radius ?? 0.9) + 1.5 + SPECS[id].rad * CFG[id].size[1] * sizeMul(sp);
    for (let k = 0; k < 40; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = Math.max(min, dist) + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (CFG[id].kind === 'dragon') { site.x = x; site.z = z; return this.spawn(id, x, z, count, site); }
      if (depth >= sp.min + 0.3 && depth <= sp.max && this.loaded(x, z)) { site.x = x; site.z = z; const p = this.spawn(id, x, z, count, site); if (p) return p; }
    }
    return null;
  }
}

// Encyclopedia 3D view: the rest pose, tinted with the in-sea brightness gain
for (const id of Object.keys(CFG)) registerModel(id, { geometry: () => staticGeometry(id), tint: new THREE.Color().setScalar(CFG[id].gain), kind: 'single' });

export const gastropods = new GastropodsGroup();
export default { name: 'gastropods', init(game) { gastropods.init(game); game.gastropods = gastropods; } };
