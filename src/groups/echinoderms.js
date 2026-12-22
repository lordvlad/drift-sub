import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm, stealth } from '../fauna.js';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSetting } from '../settings.js';
import { registerSheets } from '../bestiary-data.js';
import { ECHINODERM_SHEETS } from '../data/echinoderm-sheets.js';
import { SPECS, baseGeometry, staticGeometry, lowY } from '../models/echinoderms.js';
import { registerModel } from '../models/registry.js';
import { DEFER } from '../spawnplan.js';

/**
 * Echinoderms of the seabed (the "echinoderms" fauna group): three sea stars, three sea urchins, three sea cucumbers, all drawn larger than life like the clams.
 *   bluestar         Blue sea star: five smooth arms, singly or a few on rock and rubble of shallow reefs, 2-30 m
 *   crownofthorns    Crown-of-thorns starfish: 15 spiny arms, on coral, 3-40 m, a little rarer
 *   sunflowerstar    RARE Sunflower sea star: 20 soft arms, the cold-water giant, 15-60 m (more often where the sub's places are cool: manta and squid worlds), a quick walker for a star
 *   diadema          Long-spined black urchin: groups of 4-12 on rock and reef, 2-30 m; by day tucked toward crevices (fewer out, spines drawn in, sunk a little, the group walks to the nearest boulder), at night out and wandering
 *   pencilurchin     Slate pencil urchin: thick blunt spines, alone or 3-6 on shallow reef, 2-20 m
 *   flowerurchin     RARE Flower urchin: pale, flower-like heads of pink and white pedicellariae, alone or 3-6 on seagrass and sand-rubble edges, 3-25 m; the flowers close when something comes near
 *   leopardcucumber  Leopard sea cucumber: alone or a loose pair on sandy rubble and reef flats, 2-30 m
 *   californiacucumber Giant California sea cucumber: cold rock and rubble, 8-60 m (cold bias as the sunflower star)
 *   blackcucumber    Black sea cucumber: groups of 2-6 on lagoon sand and seagrass edges, 2-20 m
 * Static pooled InstancedMesh patches (one geometry and material per species, like the shellfish and crabs), but they live: every animal creeps a few cm/s (sea stars glide, urchins amble and slowly turn, cucumbers crawl along their own axis),
 * kept inside the patch's home range on the terrain mesh's own grid (a cached copy of the heights and of where the species may stand, made at spawn: no terrain probe afterwards), always touching the ground with their lowest point
 * (`fit`: the plane over the highest of five samples under the footprint). The vertex shader does the rest (src/models/echinoderms.js has the attributes): star arms ripple and sway, a loud / fast sub curls the arm tips up; urchin spines
 * sway on their own phase, tilt toward the sub and are pulled in (the flower urchin's flowers close); cucumbers run a peristaltic wave and a sweeping tentacle fringe, and contract (shorter, rounder) a little when something rushes past.
 * Nothing hurts and nothing chases. All spawn-time numbers come from the site's stream (src/rng.js); a patch is recycled when the sub is 170 m away and releases its site (`plan.release`), so a revisit shows the identical patch.
 * Photo hook: sightings() (photo scorer only, like the shellfish: no sonar, no hydrophone) reports every animal that is out with `info` for the stars (src/stars.js): crawl, spread / relaxed, fanned, open.
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

// ───────────────────────────── species ─────────────────────────────
// act: activity by daylight phase (spawn thinning and the hint shop's "most active at night")
export const ECHINODERMS = [
  { id: 'bluestar', name: 'Blue sea star', cls: 'echinoderm', clade: 'echinoderms', habitat: 'reef', min: 2, max: 30, value: 24, weight: 3 },
  { id: 'crownofthorns', name: 'Crown-of-thorns starfish', cls: 'echinoderm', clade: 'echinoderms', habitat: 'reef', min: 3, max: 40, value: 48, weight: 1.6 },
  { id: 'sunflowerstar', name: 'Sunflower sea star', cls: 'echinoderm', clade: 'echinoderms', min: 15, max: 60, value: 130, weight: 0.8, rare: true },
  { id: 'diadema', name: 'Long-spined black urchin', cls: 'echinoderm', clade: 'echinoderms', habitat: 'reef', min: 2, max: 30, value: 20, weight: 3, party: [4, 12], act: { night: 1.8, dawn: 1.2, morning: 0.7, day: 0.45, evening: 1.2 } },
  { id: 'pencilurchin', name: 'Slate pencil urchin', cls: 'echinoderm', clade: 'echinoderms', habitat: 'reef', min: 2, max: 20, value: 42, weight: 1.5 },
  { id: 'flowerurchin', name: 'Flower urchin', cls: 'echinoderm', clade: 'echinoderms', min: 3, max: 25, value: 160, weight: 0.6, rare: true },
  { id: 'leopardcucumber', name: 'Leopard sea cucumber', cls: 'echinoderm', clade: 'echinoderms', min: 2, max: 30, value: 38, weight: 2 },
  { id: 'californiacucumber', name: 'Giant California sea cucumber', cls: 'echinoderm', clade: 'echinoderms', min: 8, max: 60, value: 60, weight: 1 },
  { id: 'blackcucumber', name: 'Black sea cucumber', cls: 'echinoderm', clade: 'echinoderms', min: 2, max: 20, value: 20, weight: 3, party: [2, 6] },
];
registerSpecies(ECHINODERMS);
registerSheets(ECHINODERM_SHEETS);
const SP = Object.fromEntries(ECHINODERMS.map((s) => [s.id, s]));
/** the sub's places (profile) change how often the cold-water animals turn up: more in manta and squid worlds */
const COLD = { lemon: 0.8, manta: 1.5, barracuda: 0.5, squid: 1.7 };
/** the share of the daylight phases a species hides in the crevices: tuck level the urchins aim for, and how fast they walk */
const DIADEMA_TUCK = { night: 0, dawn: 0.25, morning: 0.55, day: 0.65, evening: 0.25 }, DIADEMA_WALK = { night: 2.4, dawn: 1.3, morning: 0.6, day: 0.5, evening: 1.3 };

// Tuning. kind: star | urchin | cucumber; cap: animals per patch; patches: pooled meshes; target: patches alive at once (a free-slot check before every claim); ring: where a planned site may be built (m from the sub, the plan definition's ring);
// size: model scale (the real animal x this; the clams are x2-5); spread: [base, per sqrt(animal)] radius of the layout; home: radius (m) an animal roams round the patch centre; gap: spacing in animal spans; act: sub distance (m) up to which the patch moves;
// speed: [min, max] crawl speed (m/s, in game metres); go / rest: seconds of crawling / standing; turn: wander (rad/s); sens: alarm() sensitivity; thr: fright (0..1) that makes it react; hold: seconds it stays reacting; up / down: reaction rise and relax rates (1/s);
// react: reaction strength at full fright; slope: steepest ground; maxDist / minFrac: photo recognition; gain: brightness (as the shellfish)
const CFG = {
  bluestar: { kind: 'star', cap: 4, patches: 6, target: 5, ring: [18, 80], size: [2.2, 3.4], spread: [1.2, 1.4], home: 5, gap: 1.0, act: 70, speed: [0.02, 0.04], go: [12, 30], rest: [5, 20], turn: 0.25, sens: 0.6, thr: 0.3, hold: [6, 14], up: 2.5, down: 0.25, react: 1.6, slope: 0.9, maxDist: 60, minFrac: 0.012, gain: 1.7 },
  crownofthorns: { kind: 'star', cap: 4, patches: 4, target: 3, ring: [18, 80], size: [2.4, 3.2], spread: [1.2, 1.4], home: 5, gap: 1.0, act: 70, speed: [0.015, 0.03], go: [12, 30], rest: [5, 20], turn: 0.25, sens: 0.55, thr: 0.3, hold: [6, 14], up: 2.5, down: 0.25, react: 1.6, slope: 0.9, maxDist: 60, minFrac: 0.012, gain: 1.7 },
  sunflowerstar: { kind: 'star', cap: 3, patches: 3, target: 2, ring: [20, 90], size: [1.15, 1.7], spread: [1.5, 1.6], home: 7, gap: 1.0, act: 80, speed: [0.05, 0.1], go: [10, 25], rest: [4, 12], turn: 0.3, sens: 0.65, thr: 0.3, hold: [6, 14], up: 2.5, down: 0.25, react: 1.6, slope: 0.9, maxDist: 75, minFrac: 0.012, gain: 1.8 },
  diadema: { kind: 'urchin', cap: 12, patches: 6, target: 5, ring: [16, 70], size: [4.6, 6.2], spread: [0.9, 0.75], home: 6, gap: 0.7, act: 60, speed: [0.01, 0.03], go: [10, 30], rest: [5, 25], turn: 0.3, sens: 0.7, thr: 0.22, hold: [6, 16], up: 2.5, down: 0.3, react: 1.5, slope: 0.9, maxDist: 55, minFrac: 0.01, gain: 1.9, crevice: true },
  pencilurchin: { kind: 'urchin', cap: 6, patches: 4, target: 3, ring: [16, 70], size: [5.5, 7.5], spread: [0.8, 0.8], home: 5, gap: 0.85, act: 60, speed: [0.008, 0.02], go: [10, 30], rest: [8, 30], turn: 0.25, sens: 0.6, thr: 0.28, hold: [6, 16], up: 2.5, down: 0.3, react: 1.5, slope: 0.9, maxDist: 50, minFrac: 0.01, gain: 1.5 },
  flowerurchin: { kind: 'urchin', cap: 6, patches: 3, target: 2, ring: [16, 70], size: [4.2, 5.6], spread: [0.8, 0.8], home: 5, gap: 0.85, act: 60, speed: [0.008, 0.02], go: [10, 30], rest: [8, 30], turn: 0.25, sens: 0.65, thr: 0.25, hold: [8, 18], up: 2.5, down: 0.2, react: 1.5, slope: 0.5, maxDist: 50, minFrac: 0.01, gain: 1.9, soft: true },
  leopardcucumber: { kind: 'cucumber', cap: 2, patches: 5, target: 4, ring: [14, 70], size: [1.7, 2.4], spread: [1.0, 1.2], home: 5, gap: 0.8, act: 65, speed: [0.015, 0.03], go: [15, 40], rest: [6, 20], turn: 0.4, sens: 0.5, thr: 0.3, hold: [8, 18], up: 2, down: 0.2, react: 1.5, slope: 0.5, maxDist: 60, minFrac: 0.012, gain: 1.7 },
  californiacucumber: { kind: 'cucumber', cap: 2, patches: 3, target: 2, ring: [14, 70], size: [1.7, 2.4], spread: [1.0, 1.2], home: 5, gap: 0.8, act: 65, speed: [0.01, 0.02], go: [15, 40], rest: [6, 20], turn: 0.4, sens: 0.5, thr: 0.3, hold: [8, 18], up: 2, down: 0.2, react: 1.5, slope: 0.6, maxDist: 60, minFrac: 0.012, gain: 1.8 },
  blackcucumber: { kind: 'cucumber', cap: 6, patches: 5, target: 4, ring: [14, 65], size: [2.0, 2.9], spread: [1.0, 0.9], home: 5, gap: 0.8, act: 65, speed: [0.012, 0.025], go: [15, 40], rest: [6, 20], turn: 0.4, sens: 0.5, thr: 0.3, hold: [8, 18], up: 2, down: 0.2, react: 1.5, slope: 0.5, maxDist: 55, minFrac: 0.012, gain: 1.7 },
};
const COUNT = {
  bluestar: (r) => (r() < 0.45 ? 1 : r.int(2, 4)), crownofthorns: (r) => (r() < 0.35 ? 1 : r.int(2, 4)), sunflowerstar: (r) => (r() < 0.5 ? 1 : r.int(2, 3)),
  diadema: (r) => r.int(4, 12), pencilurchin: (r) => (r() < 0.35 ? 1 : r.int(3, 6)), flowerurchin: (r) => (r() < 0.45 ? 1 : r.int(3, 6)),
  leopardcucumber: (r) => (r() < 0.6 ? 1 : 2), californiacucumber: (r) => (r() < 0.65 ? 1 : 2), blackcucumber: (r) => r.int(2, 6),
};
// Plan densities: candidate sites per km2 per 10-minute window at spawn multiplier 1; the ground filter throws most of them away (animals stand only where the ground suits), so these are many times the standing patches per km2
const DENS = { bluestar: 560, crownofthorns: 75, sunflowerstar: 26, diadema: 450, pencilurchin: 470, flowerurchin: 580, leopardcucumber: 340, californiacucumber: 27, blackcucumber: 760 };
let shyK = 1, speedK = 1;
registerSetting({ id: 'echinoderms.shy', group: 'Misc', label: 'Sea stars, urchins and sea cucumbers: how far they notice the sub (x)', type: 'number', min: 0.2, max: 4, step: 0.1, value: 1, apply: (v) => { shyK = v; } });
registerSetting({ id: 'echinoderms.speed', group: 'Misc', label: 'Sea stars, urchins and sea cucumbers: crawl speed (x)', type: 'number', min: 0, max: 20, step: 0.5, value: 1, apply: (v) => { speedK = v; } });

// ───────────────────────────── material ─────────────────────────────
// per species animation numbers (model units / rad); see src/models/echinoderms.js for the attributes
const MAT = {
  bluestar: { rip: 0.006, sway: 0.008, curlUp: 0.08, curlIn: 0.28, freq: 0.9, grain: 0.3, grainK: 600 },
  crownofthorns: { rip: 0.004, sway: 0.006, curlUp: 0.08, curlIn: 0.25, freq: 0.8, grain: 0.35, grainK: 500 },
  sunflowerstar: { rip: 0.012, sway: 0.02, curlUp: 0.15, curlIn: 0.3, freq: 0.7, grain: 0.3, grainK: 380 },
  diadema: { sway: 0.1, swayS: 0.1, swF: 0.45, tilt: 0.85, ret: 0.4, retTuck: 0.5, sink: 0.03, grain: 0, grainK: 1 },
  pencilurchin: { sway: 0.012, swayS: 0.012, swF: 0.3, tilt: 0.5, ret: 0.18, retTuck: 0.25, sink: 0.02, grain: 0.25, grainK: 500 },
  flowerurchin: { sway: 0.03, swayS: 0.14, swF: 0.5, tilt: 0.7, ret: 0.3, retTuck: 0.4, sink: 0.03, grain: 0, grainK: 1 },
  leopardcucumber: { per: 0.07, perF: 1.1, perK: 6, con: 0.3, snake: 0.01, sweep: 0.5, pat: 'LEOPARD', patK: 30, grain: 0.15, grainK: 600 },
  californiacucumber: { per: 0.06, perF: 0.9, perK: 6, con: 0.3, snake: 0.008, sweep: 0.5, pat: 'GRAIN', patK: 0, grain: 0.3, grainK: 300 },
  blackcucumber: { per: 0.07, perF: 1.2, perK: 6, con: 0.3, snake: 0.006, sweep: 0.5, pat: 'SAND', patK: 260, grain: 0.1, grainK: 800 },
};
const VERT_COMMON = /* glsl */`
attribute vec3 aK;
attribute vec4 aD;
attribute vec4 aI;
varying vec3 vObj;`;
// star: aI = (curl, 0, phase, motion). Arms ripple up and down and sway sideways with a delay growing toward the tip (s = aK.y), and curl up and in when frightened
const VERT_STAR = /* glsl */`
uniform float uRip, uSway, uCurlUp, uCurlIn, uFreq2;
vec3 ecBody(vec3 p) {
  vObj = position;
  float s = aK.y, w = s * s, ph = aK.z + aI.z, m = 0.35 + 0.65 * aI.w, cu = aI.x;
  vec2 rd = normalize(p.xz + vec2(1e-5)), lt = vec2(-rd.y, rd.x);
  p.y += uRip * w * sin(uTime * uFreq2 + ph * 2.0 - s * 5.0) * m;
  p.xz += lt * uSway * w * sin(uTime * uFreq2 * 0.7 + ph * 1.3 - s * 3.0) * m;
  p.xz *= 1.0 - cu * uCurlIn * w; p.y += cu * uCurlUp * w * s;
  return p;
}`;
// urchin: aI = (alert, tuck, phase, motion), aJ = unit direction to the sub in the model's frame. hr = height along the spine's axis above where it leaves the test
const VERT_URCHIN = /* glsl */`
attribute vec3 aJ;
uniform float uSway, uSwayS, uSwF, uTilt, uRet, uRetTuck, uSink;
vec3 ecBody(vec3 p) {
  vObj = position;
  float part = aK.x, alert = aI.x, tuck = aI.y;
  if (part > 0.5) {
    vec3 ax = aD.xyz; float hr = max(0.0, dot(position, ax) - aD.w);
    float hs = fract(sin(dot(ax, vec3(12.9898, 78.233, 37.719))) * 43758.5453), pa = hs * 6.2831 + aI.z;
    vec3 r1 = normalize(cross(ax, vec3(0.31, 0.93, 0.19)) + vec3(1e-4)), r2 = cross(ax, r1);
    float calm = 1.0 - 0.8 * max(alert, tuck), sw = (part > 1.5 ? uSwayS : uSway) * calm;
    vec3 d = (r1 * sin(uTime * uSwF + pa) + r2 * cos(uTime * uSwF * 0.83 + pa * 1.7)) * sw * hr;
    float tw = alert * uTilt * smoothstep(-0.2, 0.5, dot(ax, aJ));
    d += (aJ - ax) * hr * tw; d -= ax * hr * (alert * uRet + tuck * uRetTuck);
    if (part > 2.5) {   // a flower head closes: its rim pulls in toward the stalk top and folds up
      vec3 ctr = ax * (aD.w + aK.z); float op = 1.0 - clamp(alert * 1.3 + tuck * 0.6, 0.0, 1.0);
      vec3 rel = position - ctr; float ra = dot(rel, ax); vec3 rt = rel - ax * ra;
      p = ctr + rt * mix(0.2, 1.0, op) + ax * (ra + (1.0 - op) * 0.0045 * aK.y);
    }
    p += d;
  }
  p.y -= tuck * uSink + alert * uSink * 0.5;
  return p;
}`;
// cucumber: aI = (contract, 0, phase, motion). Peristaltic wave along the body (t from the rear 0 to the mouth 1), contraction (shorter, rounder), a slow body snake and the sweeping tentacle fringe (part 2: pivot and angle in aD)
const VERT_CUC = /* glsl */`
uniform float uL, uPer, uPerF, uPerK, uCon, uSnake, uSweep;
vec3 ecBody(vec3 p) {
  vObj = position;
  float t = clamp(position.z / uL + 0.5, 0.0, 1.0), c = aI.x, ph = aI.z, mo = aI.w;
  if (aK.x > 1.5) {
    vec3 pv = aD.xyz; float a = aD.w, th = uSweep * (0.4 + 0.6 * (1.0 - c)) * sin(uTime * 1.5 + a * 3.0 + ph);
    vec3 ax = vec3(-sin(a), cos(a), 0.0), rel = p - pv;
    p = pv + rel * cos(th) + cross(ax, rel) * sin(th) + ax * dot(ax, rel) * (1.0 - cos(th));
  }
  float rr = 1.0 + uPer * (0.3 + 0.7 * mo) * sin(uTime * uPerF - t * uPerK + ph) + uCon * 0.9 * c;
  p.xy *= rr; p.z *= 1.0 - uCon * c;
  p.x += uSnake * (0.2 + 0.8 * mo) * sin(uTime * 0.55 + ph + t * 4.0) * sin(t * 3.14159);
  return p;
}`;
const FRAG_DECL = /* glsl */`
uniform float uGrain, uGrainK, uPatK;
varying vec3 vObj;
float eH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }`;
const FRAG_BODY = /* glsl */`#include <color_fragment>
{
  float g = eH(floor(vObj * uGrainK));
  diffuseColor.rgb *= 1.0 + uGrain * (g - 0.5);
  #ifdef PAT_LEOPARD
  { vec3 q = vObj * uPatK, id = floor(q), f = fract(q) - 0.5; float h1 = eH(id), h2 = eH(id + 7.3), h3 = eH(id + 3.1);
    float d = length(f - (vec3(h1, h2, h3) - 0.5) * 0.3), on = step(0.12, h1), r = 0.2 + 0.1 * h2;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.02, 0.012), (1.0 - smoothstep(r * 0.55, r * 0.75, d)) * on * 0.95);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.34, 0.13), smoothstep(r * 0.75, r * 0.85, d) * (1.0 - smoothstep(r * 1.15, r * 1.4, d)) * on * 0.7); }
  #endif
  #ifdef PAT_SAND
  { vec3 q = vObj * uPatK, f = fract(q) - 0.5; float sp = step(0.88, eH(floor(q))) * (1.0 - smoothstep(0.18, 0.3, length(f))) * smoothstep(-0.2, 0.5, vObj.y / 0.03); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.24, 0.16), sp * 0.7); }
  #endif
}`;

function material(id, cfg) {
  const P = SPECS[id], M = MAT[id], mat = makeCreatureMaterial({ amp: 0, freq: 1, wave: 1 }), u = mat.userData.u, base = mat.onBeforeCompile;
  Object.assign(u, { uGrain: { value: M.grain }, uGrainK: { value: M.grainK }, uPatK: { value: M.patK || 1 } });
  let decl;
  if (P.kind === 'star') { Object.assign(u, { uRip: { value: M.rip }, uSway: { value: M.sway }, uCurlUp: { value: M.curlUp }, uCurlIn: { value: M.curlIn }, uFreq2: { value: M.freq } }); decl = VERT_STAR; }
  else if (P.kind === 'urchin') { Object.assign(u, { uSway: { value: M.sway }, uSwayS: { value: M.swayS }, uSwF: { value: M.swF }, uTilt: { value: M.tilt }, uRet: { value: M.ret }, uRetTuck: { value: M.retTuck }, uSink: { value: M.sink } }); decl = VERT_URCHIN; }
  else { Object.assign(u, { uL: { value: P.L }, uPer: { value: M.per }, uPerF: { value: M.perF }, uPerK: { value: M.perK }, uCon: { value: M.con }, uSnake: { value: M.snake }, uSweep: { value: M.sweep } }); decl = VERT_CUC; }
  mat.onBeforeCompile = (shader) => {
    base(shader);   // adds every uniform in `u`
    shader.vertexShader = shader.vertexShader.replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>' + VERT_COMMON + decl).replace('#include <project_vertex>', 'transformed = ecBody(transformed);\n#include <project_vertex>');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>' + FRAG_DECL).replace('#include <color_fragment>', FRAG_BODY);
  };
  mat.defines = { ...(mat.defines || {}) }; if (M.pat) mat.defines['PAT_' + M.pat] = '';
  mat.customProgramCacheKey = () => 'echinoderms-' + id;
  mat.color.setScalar(cfg.gain);
  return mat;
}

// ───────────────────────────── spawn sites ─────────────────────────────
const STEP = 1.6;   // terrain.js builds the ground as a 1.6 m grid of field.heightAt, every quad split along its b-c diagonal
const _b = {};
const UNSAFE = new Set(['cave', 'arch', 'wreck', 'vent', 'magma', 'volcano', 'trench', 'canyon']);
const slopeAt = (f, x, z, e = 1.2) => Math.hypot(f.heightAt(x + e, z) - f.heightAt(x - e, z), f.heightAt(x, z + e) - f.heightAt(x, z - e)) / (2 * e);
const band = (v, lo, mid, hi) => (v <= lo || v >= hi ? 0 : v < mid ? (v - lo) / (mid - lo) : (hi - v) / (hi - mid));   // 0 outside lo..hi, 1 at mid
/** how well the ground at (x, z) suits a species, 0 = not at all */
const SUIT = {
  bluestar(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z); return r > 0.12 || e > 0.2 ? 0.3 + 0.7 * Math.max(r, e * 0.9) : 0; },
  crownofthorns(f, x, z) { const e = f.reefAt(x, z); return e > 0.3 ? 0.4 + 0.6 * e : 0; },
  sunflowerstar(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z); return r > 0.1 || e > 0.25 ? 0.3 + 0.7 * Math.max(r, e * 0.6) : 0; },
  diadema(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z); return r > 0.15 || e > 0.25 ? 0.3 + 0.7 * Math.max(r, e * 0.9) : 0; },
  pencilurchin(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z); return e > 0.3 || r > 0.35 ? 0.3 + 0.7 * Math.max(r * 0.8, e) : 0; },
  flowerurchin(f, x, z) { const m = f.meadowAt ? f.meadowAt(x, z) : 0, s = Math.max(0.9 * band(m, 0.03, 0.3, 0.8), 0.6 * band(f.rockAt(x, z), 0.05, 0.22, 0.5)); return s > 0.15 ? s : 0; },   // the edge of a meadow, or sand with rubble
  leopardcucumber(f, x, z) { const r = f.rockAt(x, z), s = 1 - r * 1.2 + 0.3 * f.reefAt(x, z); return s > 0.35 ? clamp(s, 0, 1) : 0; },
  californiacucumber(f, x, z) { const r = f.rockAt(x, z), e = f.reefAt(x, z); return r > 0.1 || e > 0.3 ? 0.3 + 0.7 * Math.max(r, e * 0.5) : 0; },
  blackcucumber(f, x, z) { const s = 1 - f.rockAt(x, z) * 1.5 - f.reefAt(x, z) * 0.3 + 0.4 * (f.meadowAt ? f.meadowAt(x, z) : 0); return s > 0.45 ? clamp(s, 0, 1) : 0; },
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

// ───────────────────────────── a patch ─────────────────────────────
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _nv = new THREE.Vector3(), _dv = new THREE.Vector3();
const _tc = new THREE.Color();
const TINT = {
  bluestar: (r) => _tc.setRGB(r.R(0.85, 1.1), r.R(0.88, 1.08), r.R(0.92, 1.1)),
  crownofthorns: (r) => _tc.setRGB(r.R(0.85, 1.15), r.R(0.88, 1.1), r.R(0.85, 1.1)),
  sunflowerstar: (r) => _tc.setRGB(r.R(0.9, 1.1), r.R(0.82, 1.12), r.R(0.82, 1.15)),
  diadema: (r) => _tc.setScalar(r.R(0.85, 1.15)),
  pencilurchin: (r) => _tc.setRGB(r.R(0.85, 1.12), r.R(0.85, 1.1), r.R(0.85, 1.1)),
  flowerurchin: (r) => _tc.setRGB(r.R(0.92, 1.05), r.R(0.88, 1.06), r.R(0.88, 1.08)),
  leopardcucumber: (r) => _tc.setRGB(r.R(0.9, 1.1), r.R(0.9, 1.08), r.R(0.88, 1.08)),
  californiacucumber: (r) => _tc.setRGB(r.R(0.85, 1.15), r.R(0.85, 1.12), r.R(0.85, 1.1)),
  blackcucumber: (r) => _tc.setScalar(r.R(0.85, 1.2)),
};
class Patch {
  constructor(group, id) {
    this.group = group; this.id = id; this.cfg = CFG[id]; this.P = SPECS[id]; this.sp = SP[id]; this.kind = this.cfg.kind; this.low = lowY(id);
    const base = baseGeometry(id), cap = this.cfg.cap, g = new THREE.BufferGeometry();
    g.setIndex(base.index); for (const k of ['position', 'normal', 'color', 'aK', 'aD']) g.setAttribute(k, base.getAttribute(k));   // one set of vertex buffers for every patch of a species
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aI', this.attr);
    this.dir = null;
    if (this.kind === 'urchin') { this.dir = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); this.dir.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aJ', this.dir); }
    this.mesh = new THREE.InstancedMesh(g, group.mats[id], cap);
    this.mesh.matrixAutoUpdate = false; this.mesh.visible = false; this.mesh.count = 0; group.scene.add(this.mesh);
    this.active = false; this.n = 0; this.cx = 0; this.cy = 0; this.cz = 0; this.rad = 1; this.held = false; this.dbg = false;
    this.rng = null; this.site = null; this.sid = '';   // the plan's site and its stream, set by the group before spawn()
    for (const k of ['x', 'z', 'g', 'yaw', 'hd', 'spin', 'v', 'vt', 'tm', 'tx', 'tz', 'nx', 'ny', 'nz', 'qx', 'qy', 'qz', 'qw', 'size', 'ph', 'cur', 'peak', 'until', 'tuck', 'tuckT', 'mo', 'px', 'py', 'pz', 'len', 'fr', 'spd']) this[k] = new Float32Array(cap);
    this.go = new Uint8Array(cap); this.mode = new Uint8Array(cap);
    this.rocks = [];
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
  /** build the cache for a patch centred at (x, z): heights, suitability (depth window, ground kind, slope, boulders), the crevice boulders */
  buildGround(f, x, z) {
    const id = this.id, c = this.cfg, sp = this.sp, H = c.home + (c.crevice ? 9 : 3) + 2.2 * STEP, n = Math.ceil((2 * H) / STEP) + 2, dbg = this.dbg;
    this.i0 = Math.floor((x - H) / STEP); this.j0 = Math.floor((z - H) / STEP); this.gw = n;
    this.hs = new Float32Array(n * n); this.ok = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) this.hs[j * n + i] = f.heightAt((this.i0 + i) * STEP, (this.j0 + j) * STEP);
    // boulders (terrain.js decor colliders [x, y, z, r, hardness]) within reach of the patch: they block walking, hardness 1 ones are crevices
    const t = this.group.game.terrain, cc = [], reach = H + 8, rocks = []; this.rocks = rocks;
    for (let cz = Math.floor((z - reach) / 64); cz <= Math.floor((z + reach) / 64); cz++) for (let cx = Math.floor((x - reach) / 64); cx <= Math.floor((x + reach) / 64); cx++) {
      const ch = t.chunks.get(t.key(cx, cz)); if (!ch) continue;
      const k = ch.colliders;
      for (let i = 0; i < k.length; i += 5) { if ((k[i] - x) ** 2 + (k[i + 2] - z) ** 2 > reach * reach) continue; cc.push(k[i], k[i + 2], k[i + 3]); if (k[i + 4] === 1) rocks.push({ x: k[i], z: k[i + 2], r: k[i + 3] }); }
    }
    const lim = (c.home + (c.crevice ? 8 : 0.8)) ** 2;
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
  /** write animal i's matrix, its photo centre and the orientation the urchins' tilt direction is taken in */
  put(i) {
    const s = this.size[i];
    _q.setFromUnitVectors(_up, _nv.set(this.nx[i], this.ny[i], this.nz[i])); _q.multiply(_q2.setFromAxisAngle(_up, this.yaw[i]));
    this.qx[i] = _q.x; this.qy[i] = _q.y; this.qz[i] = _q.z; this.qw[i] = _q.w;
    _m.compose(_p.set(this.x[i], this.g[i] - this.low * s, this.z[i]), _q, _s.setScalar(s)); this.mesh.setMatrixAt(i, _m);
    this.px[i] = this.x[i]; this.py[i] = this.g[i] + this.P.rad * s * 0.3; this.pz[i] = this.z[i];
  }
  setI(i) { const a = this.attr.array, o = i * 4; a[o] = this.cur[i]; a[o + 1] = this.tuck[i]; a[o + 2] = this.ph[i]; a[o + 3] = this.mo[i]; }
  /** the direction to the sub in animal i's own frame (urchin spines tilt toward it) */
  setDir(i, sub) {
    _dv.set(sub.pos.x - this.px[i], sub.pos.y - this.py[i], sub.pos.z - this.pz[i]).normalize();
    _q.set(this.qx[i], this.qy[i], this.qz[i], this.qw[i]).invert(); _dv.applyQuaternion(_q);
    const a = this.dir.array, o = i * 3; a[o] = _dv.x; a[o + 1] = _dv.y; a[o + 2] = _dv.z;
  }

  /** spawn n animals around (x, z) from the patch's stream; false when too few found a place */
  spawn(f, x, z, n, now) {
    const c = this.cfg, R = this.rng.R, G = this.group, sp = this.sp, K = sizeMul(sp), P = this.P;
    this.buildGround(f, x, z);
    let k = 0; const spread = c.spread[0] * K ** 0.5 + c.spread[1] * Math.sqrt(n), a = this.attr.array;
    for (let t = 0; t < n * 10 && k < n; t++) {
      const an = R(0, TAU), r = n > 1 || t ? spread * Math.sqrt(R(0.02, 1)) : 0, ix = x + Math.sin(an) * r, iz = z + Math.cos(an) * r, s = R(c.size[0], c.size[1]) * K;
      if (!this.okAt(ix, iz)) continue;
      let near = false; for (let q = 0; q < k; q++) if (Math.hypot(this.x[q] - ix, this.z[q] - iz) < c.gap * P.span * 0.5 * (s + this.size[q])) near = true;
      if (near) continue;
      this.size[k] = s; this.fr[k] = Math.max(0.15, P.rad * s * (this.kind === 'star' ? 0.85 : this.kind === 'urchin' ? 0.5 : 0.8)); this.x[k] = ix; this.z[k] = iz; this.nx[k] = 0; this.ny[k] = 1; this.nz[k] = 0;
      this.yaw[k] = R(0, TAU); this.hd[k] = R(0, TAU); this.spin[k] = this.kind === 'urchin' ? R(-0.1, 0.1) : this.kind === 'star' ? R(-0.04, 0.04) : 0;
      this.v[k] = this.vt[k] = 0; this.tm[k] = R(0, c.rest[1]); this.go[k] = 0; this.mode[k] = 0; this.cur[k] = this.peak[k] = this.until[k] = 0; this.tuck[k] = this.tuckT[k] = this.mo[k] = 0;
      this.ph[k] = R(0, TAU); this.spd[k] = R(c.speed[0], c.speed[1]);
      this.fit(k, ix, iz, 0, true); this.mesh.setColorAt(k, TINT[this.id](this.rng));
      this.put(k); this.setI(k); if (this.dir) this.setDir(k, G.game.sub); k++;
    }
    if (k < Math.max(1, Math.floor(n / 3))) return false;
    this.n = k; this.mesh.count = k; this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true; this.attr.needsUpdate = true; if (this.dir) this.dir.needsUpdate = true;
    let sy = 0; for (let i = 0; i < k; i++) sy += this.g[i];
    this.cx = x; this.cz = z; this.cy = sy / k;
    this.rad = c.home + (c.crevice ? 4 : 1) + P.span * c.size[1] * K * 0.6;
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(this.cx, this.cy + 1, this.cz), this.rad + 3);
    this.active = true; this.mesh.visible = true; this.held = false; this.t0 = now;
    return true;
  }

  /** one step of every animal; `reach` is how far the sub is noticed (m, times this kind's sensitivity) */
  tick(dt, now, sub, dc, reach) {
    if (this.held) return;
    const c = this.cfg, n = this.n, R = this.rng.R, G = this.group, noticed = dc - this.rad <= reach * shyK + 0.5, urchin = this.kind === 'urchin', cuc = this.kind === 'cucumber';
    const phase = G.phase, tuckLvl = c.crevice ? DIADEMA_TUCK[phase] ?? 0 : 0, walkK = c.crevice ? DIADEMA_WALK[phase] ?? 1 : 1;
    let dirtyM = false, dirtyI = false;
    for (let i = 0; i < n; i++) {
      const f = noticed ? alarm(sub, this.px[i], this.py[i], this.pz[i], c.sens * shyK) : 0, cur0 = this.cur[i], tk0 = this.tuck[i], v0 = this.v[i];
      // --- fright: a reaction that rises fast, holds, and relaxes slowly ---
      if (f > c.thr) { if (f > this.peak[i]) this.peak[i] = f; this.until[i] = now + R(c.hold[0], c.hold[1]); }
      let target = this.until[i] > now ? clamp(this.peak[i] * c.react, 0.4, 1) : 0;
      if (target === 0) this.peak[i] = 0;
      if (urchin && c.soft) target = Math.max(target, 0.45 * clamp(f / c.thr, 0, 1));   // the flowers start to close as the sub comes in
      else if (urchin) target = Math.max(target, 0.3 * clamp(f / c.thr, 0, 1));
      const dc0 = target - cur0; if (dc0 !== 0) { const k = 1 - Math.exp(-dt * (dc0 > 0 ? c.up : c.down)); this.cur[i] += dc0 * k; if (Math.abs(this.cur[i] - target) < 1e-3) this.cur[i] = target; }
      // --- crevices: the long-spined urchins tuck toward the nearest boulder by day and come out again at night ---
      let tuckT = 0;
      if (c.crevice) {
        if (tuckLvl > 0.35 && this.mode[i] === 0) {
          let best = null, bd = 12; for (const r of this.rocks) { const d = Math.hypot(r.x - this.x[i], r.z - this.z[i]) - r.r; if (d < bd) { bd = d; best = r; } }
          if (best) { const dx = this.x[i] - best.x, dz = this.z[i] - best.z, dl = Math.hypot(dx, dz) || 1, e = best.r * 1.25 + 0.75; this.tx[i] = best.x + (dx / dl) * e; this.tz[i] = best.z + (dz / dl) * e; this.mode[i] = 1; }
        } else if (tuckLvl < 0.2 && this.mode[i] !== 0) { this.mode[i] = 0; this.go[i] = 1; this.tm[i] = R(c.go[0], c.go[1]); this.hd[i] = R(0, TAU); }
        tuckT = this.mode[i] === 2 ? 0.85 : tuckLvl * 0.7;
      }
      this.tuckT[i] = tuckT;
      const dtk = tuckT - tk0; if (dtk !== 0) { const r = 0.12 * dt; this.tuck[i] = Math.abs(dtk) <= r ? tuckT : tk0 + Math.sign(dtk) * r; }
      // --- crawl: go a while, stand a while, wander inside the home range; a reacting animal stands still ---
      const calm = this.cur[i] < 0.2 && this.mode[i] !== 2;
      let vt = 0, wantHd = this.hd[i];
      if (this.mode[i] === 1) {
        const dx = this.tx[i] - this.x[i], dz = this.tz[i] - this.z[i], d = Math.hypot(dx, dz);
        if (d < 0.25 + 0.05 * this.size[i]) { this.mode[i] = 2; } else { wantHd = Math.atan2(dx, dz); vt = this.spd[i] * walkK * 1.6 * speedK * (calm ? 1 : 0); }
      } else if (calm) {
        this.tm[i] -= dt;
        if (this.tm[i] <= 0) { this.go[i] ^= 1; this.tm[i] = this.go[i] ? R(c.go[0], c.go[1]) : R(c.rest[0], c.rest[1]); if (this.go[i]) this.hd[i] += R(-1.2, 1.2); }
        if (this.go[i]) { vt = this.spd[i] * walkK * speedK; wantHd = this.hd[i] + R(-1, 1) * c.turn * dt * 4; }
      }
      const eh = angDiff(this.hd[i], wantHd); if (eh !== 0) { const st = (this.mode[i] === 1 ? 0.8 : c.turn * 2) * dt; this.hd[i] += Math.abs(eh) <= st ? eh : Math.sign(eh) * st; }
      this.v[i] += (vt - this.v[i]) * (1 - Math.exp(-dt * 1.5)); if (vt === 0 && this.v[i] < 5e-4) this.v[i] = 0;
      if (this.v[i] > 0) {
        const mv = this.v[i] * dt * (cuc ? clamp(1 - Math.abs(angDiff(this.yaw[i], this.hd[i])) / 1.2, 0, 1) : 1), nx = this.x[i] + Math.sin(this.hd[i]) * mv, nz = this.z[i] + Math.cos(this.hd[i]) * mv;
        const out = (nx - this.cx) ** 2 + (nz - this.cz) ** 2 > (c.home * (c.crevice && this.mode[i] ? 2.2 : 1)) ** 2;
        if (this.okAt(nx, nz) && !out) { this.x[i] = nx; this.z[i] = nz; this.fit(i, nx, nz, dt, false); }
        else { this.hd[i] = Math.atan2(this.cx - this.x[i], this.cz - this.z[i]) + R(-1, 1); this.v[i] = 0; if (this.mode[i] === 1) this.mode[i] = 2; }
      }
      const mo = clamp(this.v[i] / (c.speed[1] * 1.5 * speedK + 1e-4), 0, 1); this.mo[i] += (mo - this.mo[i]) * (1 - Math.exp(-dt * 1.2));
      // --- orientation: cucumbers head where they go, urchins and stars turn slowly on the spot ---
      let moved = this.v[i] > 0 || v0 > 0;
      if (cuc) { const ey = angDiff(this.yaw[i], this.hd[i]), st = c.turn * dt; if (ey !== 0) { this.yaw[i] += Math.abs(ey) <= st ? ey : Math.sign(ey) * st; moved = true; } }
      else if (this.spin[i] !== 0 && calm) { this.yaw[i] += this.spin[i] * dt * (urchin ? walkK : 1); moved = true; }
      if (moved) { this.put(i); dirtyM = true; }
      if (urchin && (this.cur[i] > 0.01 || cur0 > 0.01 || f > 0)) { this.setDir(i, sub); this.dir.needsUpdate = true; }
      if (this.cur[i] !== cur0 || this.tuck[i] !== tk0 || moved || this.mo[i] > 0.001) { this.setI(i); dirtyI = true; }
    }
    if (dirtyM) this.mesh.instanceMatrix.needsUpdate = true;
    if (dirtyI) this.attr.needsUpdate = true;
  }
  /** test helper: freeze the animals with the given pose (react 0..1: curl / alert / contraction, tuck 0..1); hold(null) lets them behave again */
  hold(pose) {
    if (pose === null) { this.held = false; return this; }
    this.held = true; const { react = 0, tuck = 0, mo = 0 } = pose;
    for (let i = 0; i < this.n; i++) { this.cur[i] = react; this.tuck[i] = tuck; this.mo[i] = mo; this.setI(i); if (this.dir) this.setDir(i, this.group.game.sub); }
    this.attr.needsUpdate = true; if (this.dir) this.dir.needsUpdate = true; return this;
  }
}

// ───────────────────────────── the group ─────────────────────────────
class EchinodermsGroup {
  constructor() { this.id = 'echinoderms'; this.patches = []; this.mats = {}; this.defs = {}; this.plan = null; this.retry = {}; this.acc = 0; this.now = 0; this.phase = 'day'; this.field = null; this.game = null; this.scene = null; }
  init(game) {
    this.game = game; this.field = game.field; this.scene = game.scene; const plan = this.plan = game.fauna.plan;
    for (const id of Object.keys(CFG)) {
      this.mats[id] = material(id, CFG[id]);
      for (let i = 0; i < CFG[id].patches; i++) this.patches.push(new Patch(this, id));
      this.retry[id] = 0;
      this.defs[id] = plan.define('echinoderms.' + id, { dens: DENS[id], minD: CFG[id].ring[0], maxD: CFG[id].ring[1], test: (s, r, f, g) => g.testSite(id, s, f), species: () => id });
    }
    game.fauna.addGroup(this);
  }
  live(id) { let k = 0; for (const p of this.patches) if (p.active && p.id === id) k++; return k; }
  /** a patch is switched off by distance (or hidden): its site may be claimed again in the window, so a revisit shows the identical patch */
  retire(p) { this.plan.release(p.site); p.deactivate(); }
  /** spawn-rate multiplier of a species: its time-of-day table, the cold-water animals' bias by the sub's places, the species weight and the debug settings */
  rate(id, ctx) { const sp = SP[id]; return (sp.act ? sp.act[ctx.phase] ?? 1 : 1) * (id === 'sunflowerstar' || id === 'californiacucumber' ? COLD[ctx.profile] ?? 1 : 1) * spawnMul(sp, 'echinoderms'); }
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
  }
  /** the plan's test of a site, once per site: built terrain around it (else not decidable yet), no live patch within 14 m, then the depth window, ground and hot-spot filters */
  testSite(id, s, f) {
    if (!this.loaded(s.x, s.z)) return DEFER;
    return !this.crowded(s.x, s.z, 14) && siteOk(f, id, s.x, s.z);
  }
  crowded(x, z, r) { for (const p of this.patches) if (p.active && Math.hypot(p.cx - x, p.cz - z) < r) return true; return false; }
  /** the terrain under (x, z) and around the patch is built (an animal on unbuilt ground would float in the void once it is) */
  loaded(x, z) { const t = this.game.terrain; for (const [dx, dz] of [[0, 0], [12, 0], [-12, 0], [0, 12], [0, -12]]) if (!t.chunks.has(t.key(Math.floor((x + dx) / 64), Math.floor((z + dz) / 64)))) return false; return true; }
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
   * Every animal that is out and in view, with `info` for the stars: stars { crawl (moving), spread (arms not curled) }, urchins { fanned (spines out), open (flower heads open; flower urchin) },
   * cucumbers { crawl, relaxed (not contracted) }. Only the photo scorer (which provides emit.cam) sees them: they are far too small and too many for the sonar and the hydrophone, like the shellfish.
   */
  sightings(emit) {
    const cam = emit.cam; if (!cam) return;
    for (const p of this.patches) {
      if (!p.active) continue;
      const c = p.cfg, sp = p.sp;
      if (Math.hypot(p.cx - cam.x, p.cy - cam.y, p.cz - cam.z) - p.rad > c.maxDist || emit.occluded(p.cx, p.cy + 0.3, p.cz)) continue;
      for (let i = 0; i < p.n; i++) {
        if (p.tuck[i] > 0.7) continue;   // deep in a crevice
        const crawl = p.v[i] > 0.4 * c.speed[0], info = p.kind === 'star' ? { crawl, spread: p.cur[i] < 0.15 } : p.kind === 'urchin' ? { fanned: p.cur[i] < 0.12 && p.tuck[i] < 0.2, open: p.cur[i] < 0.06 && p.tuck[i] < 0.1 } : { crawl, relaxed: p.cur[i] < 0.1 };
        emit(sp, 'big', p.P.span * p.size[i], p.px[i], p.py[i], p.pz[i], { maxDist: c.maxDist, minFrac: c.minFrac, checked: true, info });
      }
    }
  }
  hideAll() { for (const p of this.patches) if (p.active) this.retire(p); }
  /**
   * Test / debug helper (window.__game.echinoderms.spawnNear): put a patch of species `id` (n animals, default as in the game) `dist` metres from the sub, `yawOff` radians off its heading, on ground that is inside
   * the depth window (the ground need not suit the species). Returns the patch (patch.hold({ react, tuck, mo }) freezes the animals in a pose), or null.
   */
  spawnNear(id, dist = 8, n, yawOff = 0, sub = this.game.sub) {
    const f = this.field, sp = SP[id], site = this.plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R, count = n || COUNT[id](site.rng), head = Math.atan2(sub.fwd.x, sub.fwd.z), min = (sub.radius ?? 0.9) + 1.5 + SPECS[id].rad * CFG[id].size[1] * sizeMul(sp);
    for (let k = 0; k < 40; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = Math.max(min, dist) + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (depth >= sp.min + 0.3 && depth <= sp.max && this.loaded(x, z)) { site.x = x; site.z = z; const p = this.spawn(id, x, z, count, site); if (p) return p; }
    }
    return null;
  }
}

// Encyclopedia 3D view: the rest pose, tinted with the in-sea brightness gain
for (const id of Object.keys(CFG)) registerModel(id, { geometry: () => staticGeometry(id), tint: new THREE.Color().setScalar(CFG[id].gain), kind: 'single' });

export const echinoderms = new EchinodermsGroup();
export default { name: 'echinoderms', init(game) { echinoderms.init(game); game.echinoderms = echinoderms; } };
