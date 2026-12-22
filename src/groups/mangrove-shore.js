import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm, stealth } from '../fauna.js';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSetting } from '../settings.js';
import { registerSheets } from '../bestiary-data.js';
import { MANGROVE_SHORE_SHEETS } from '../data/mangrove-shore-sheets.js';
import { SPECS, baseGeometry, staticGeometry, burrowGeometry } from '../models/mangrove-shore.js';
import { registerModel } from '../models/registry.js';
import { islandsNear, shoreSpots, loaded as chunksLoaded, meshHeight, waterPath } from '../shore.js';
import { isMud, mangroveAt } from '../mangrove.js';
import { mulberry32, hash2 } from '../noise.js';
import { climateMul } from '../climate.js';
import { sea } from '../sea.js';
import { bus } from '../bus.js';

/**
 * The shore and floor animals of the mangrove coast (the "mangroveShore" fauna group; the place is src/mangrove.js, the mud and the flat are the `mangrove` island type):
 *   mudskipper    lives ON the mud above the waterline: small groups of 2-6 sit on the mud banks (spots of shoreSpots(..., 'mud') and a ring of mud samples), prop themselves up on their muscular front fins, raise the big dorsal
 *                 fin in a display now and then and get about in short ballistic skips (a flick of the tail, a frame in the air). A sub that comes close or fast sends them skipping down to the water (splash on the bus), where
 *                 they vanish for a minute or two; they come back up the bank once the sub is away and calm. Drawn ~0.35 m long (real 0.15 m).
 *   fiddlercrab   colonies of 5-14 on the open mud (ground 0.03-0.6 m over the waterline), each crab with its own burrow: the males wave their ONE HUGE CLAW (up and out in a jerky cycle, at their own pace, quicker when a
 *                 female is near), feed with the small claws, scuttle sideways; a sub that comes closer pulls the claws in (ALERT), then they run sideways into their burrows or the water. Gone at night.
 *   cassiopea     upside-down jellyfish: patches of 4-12 lying bell-down on the sand and mud of the shallow flat (0.4-2.5 m of water), pulsing slowly with the frilled arms up. A passing sub (alarm) curls the arms in for a while.
 * Each kind is a pooled `InstancedMesh` patch (one geometry and one material per kind, like the crabs, echinoderms and gastropods; vertex-shader animation, see src/models/mangrove-shore.js for the attributes). A patch is built on an ENTITY
 * site of the spawn plan: every mangrove island has a list of sites per kind (a pure function of the island, cached per island copy), every site has its own stable roll per window (`plan.entity` + `plan.admit`, island id and site
 * number), the admitted ones within `RANGE` of the sub on built chunks are built (the one with the lowest roll first), `plan.release` when a patch is switched off at 170 m; every spawn-time number comes from the site's stream.
 * Photo hook: sightings() (photo scorer only) reports every animal that is out with `info` for the stars (src/stars.js): skip, sail (mudskipper), wave (fiddler crab), above (Cassiopea).
 * Test helper: __game.mangroveShore.spawnNear(kind, dist, yawOff, sub) puts a patch of that kind on the nearest site to the point `dist` metres ahead of the sub on a mangrove island that is built.
 */

/** sqrt(a * a + b * b): Math.hypot boxes its result on every call, this inlines (nothing in the frame loop allocates) */
const hyp2 = (a, b) => Math.sqrt(a * a + b * b);
/** alarm() is zero beyond its radius (the patch's `reach`, and 15 m for white lamps): the animals of a patch ask it only when the sub is that near */
const noticeLim2 = (reach) => { const r = Math.max(reach * TUNE.shy, stealth.lamp > 0.01 ? 15 : 0) + 0.5; return r * r; };
const near2 = (sub, x, z, lim2) => { const dx = x - sub.pos.x, dz = z - sub.pos.z; return dx * dx + dz * dz < lim2; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const smooth01 = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

// ───────────────────────────── species ─────────────────────────────
export const MANGROVE_SHORE = [
  { id: 'mudskipper', name: 'Mudskipper', cls: 'mudskipper', clade: 'bony', min: 0, max: 1, value: 60, weight: 2, zone: 'On the mud, above the waterline', where: 'on the mud banks of mangrove coasts', look: 'on the mud among the mangroves, close to the water', how: 'It props itself up on its front fins, and skips away down to the water when you come too close.', party: [2, 6],
    act: { night: 0.2, dawn: 0.9, morning: 1.2, day: 1.2, evening: 1 } },
  { id: 'fiddlercrab', name: 'Fiddler crab', cls: 'crab', clade: 'crustaceans', min: 0, max: 1, value: 45, weight: 2, zone: 'On the mud flats, above the waterline', where: 'on the open mud of mangrove coasts', look: 'on the open mud, away from the trees', how: 'The males wave one huge claw; at the first sign of trouble they all run sideways into their burrows.', party: [5, 14],
    act: { night: 0, dawn: 0.5, morning: 1.2, day: 1.3, evening: 0.7 } },
  { id: 'cassiopea', name: 'Upside-down jellyfish', cls: 'jellyfish', clade: 'jellies', min: 0, max: 3, value: 55, weight: 1.5, party: [4, 12], where: 'on the sandy bottom of shallow mangrove flats', look: 'on the shallow, sandy flats between the mangrove roots', how: 'It lies upside down on the bottom, pulsing slowly, and curls its arms in when disturbed.' },
];
registerSpecies(MANGROVE_SHORE);
registerSheets(MANGROVE_SHORE_SHEETS);
const SP = Object.fromEntries(MANGROVE_SHORE.map((s) => [s.id, s]));

// Tuning. patches: pooled meshes; target: patches alive at once; cap: animals per patch; count: animals per patch; size: model scale (the real animal drawn larger, like the clams and crabs); home: radius (m) round the patch centre where an animal
// roams; act: sub distance (m) up to which the animals move at all; sens: alarm() sensitivity; alert / thr: fright (0..1) that makes it watch / run; close: the sub this near (m) always sends it off; maxDist / minFrac: photo recognition;
// gain: brightness (as the shellfish); k / cap: entity site admission (admitted when u * cap < rate * k * climate)
const CFG = {
  mudskipper: { patches: 3, target: 2, cap: 6, count: [2, 6], size: [1.8, 2.3], home: 4.5, act: 75, sens: 0.5, alert: 0.1, thr: 0.24, close: 4.5, wait: [1.5, 7], hop: [0.35, 0.8], flee: [0.9, 1.4], gone: [45, 110], maxDist: 60, minFrac: 0.01, gain: 1.15, k: 1.5, capSite: 1.5 },
  fiddlercrab: { patches: 3, target: 2, cap: 14, count: [5, 14], size: [4.0, 5.2], home: 5, act: 75, sens: 0.6, alert: 0.1, thr: 0.3, close: 3, walk: [0.2, 0.5], run: 1.7, wait: [1.5, 8], hop: [0.35, 1.4], rest: [10, 25], maxDist: 55, minFrac: 0.01, gain: 1.15, k: 1.5, capSite: 1.5, male: 0.7, water: 0.2 },
  cassiopea: { patches: 3, target: 2, cap: 12, count: [4, 12], size: [1.25, 2.0], home: 4, act: 45, sens: 0.35, alert: 0.12, thr: 0.12, maxDist: 45, minFrac: 0.012, gain: 1.5, k: 1.5, capSite: 1.5 },
};
const RANGE = 130;   // a patch is built on a site this near the sub (m)
const WAKE = 170;    // and switched off at this distance
const SITE_MAX = 90;
const TUNE = { shy: 1, speed: 1, hop: 1, wave: 1, flee: 1 };
registerSetting({ id: 'mangroveShore.shy', group: 'Misc', label: 'Mangrove shore animals: how far they notice the sub (x)', type: 'number', min: 0.2, max: 4, step: 0.1, value: 1, apply: (v) => { TUNE.shy = v; } });
registerSetting({ id: 'mangroveShore.speed', group: 'Misc', label: 'Mangrove shore animals: walking and running speed (x)', type: 'number', min: 0.2, max: 4, step: 0.1, value: 1, apply: (v) => { TUNE.speed = v; } });
registerSetting({ id: 'mangroveShore.hop', group: 'Misc', label: 'Mudskippers: length of the skips (x)', type: 'number', min: 0.3, max: 3, step: 0.1, value: 1, apply: (v) => { TUNE.hop = v; } });
registerSetting({ id: 'mangroveShore.wave', group: 'Misc', label: 'Fiddler crabs: claw waving speed (x, 0 = no waving)', type: 'number', min: 0, max: 4, step: 0.1, value: 1, toggle: true, apply: (v) => { TUNE.wave = v; } });
registerSetting({ id: 'mangroveShore.flee', group: 'Misc', label: 'Mudskippers and fiddler crabs: how readily they run (x)', type: 'number', min: 0.2, max: 4, step: 0.1, value: 1, apply: (v) => { TUNE.flee = v; } });

// ───────────────────────────── materials ─────────────────────────────
const VERT_COMMON = /* glsl */`
attribute vec4 aK;
attribute vec3 aP;
attribute vec4 aI;`;
// mudskipper: aI = (display: the dorsal fin stands, prop: on its front fins (1) or lying (0), flick: tail beat, phase)
const VERT_MS = /* glsl */`
uniform float uLift, uWag;
vec3 msBody(vec3 p) {
  float part = aK.x, disp = aI.x, prop = aI.y, flick = aI.z, ph = aI.w, low = (1.0 - prop) * uLift;
  if (part < 0.5) { p.y -= low; }
  else if (part < 1.5) {
    float w = aK.y, w2 = w * w;
    p.x += (uWag * sin(uTime * 2.3 + ph) * 0.5 + flick * 0.55 * sin(uTime * 17.0 + ph)) * w2 * 0.09 + flick * 0.35 * w2 * 0.09 * sign(sin(ph * 3.0));
    p.y += 0.0007 * sin(uTime * 3.1 + ph) * (1.0 - w) - low;
  } else if (part < 2.5) {
    float base = aK.z, hh = p.y - base, up = mix(0.28, 1.0, disp);
    p.z -= (1.0 - disp) * hh * 0.75;
    p.x += 0.0012 * disp * aK.y * sin(uTime * 9.0 + p.z * 60.0 + ph);
    p.y = base + hh * up - low;
  } else if (part < 3.5) {
    vec3 q = p - aP; q.y *= mix(0.3, 1.0, prop); q.x *= mix(0.78, 1.0, prop);
    p = aP + q; p.y -= low;
  } else {
    float bl = pow(max(0.0, sin(uTime * 0.9 + ph * 5.0)), 60.0);
    p.y -= bl * 0.0045 + low;
  }
  return p;
}`;
// fiddler crab: aI = (gait amplitude and direction, wave phase, hide, gait phase); aJ = (scale of the +x claw, scale of the -x claw, wave amplitude, fold: claws pulled in). The wave is a cycle: the claw lifts up and out in a quick
// two-step rise, hangs, drops and rests; the small claws bob to the mouth
const VERT_FC = /* glsl */`
attribute vec4 aJ;
uniform float uStride, uLift, uSink, uRaise, uSpread, uFold;
vec3 fcPitch(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x, v.y * c + v.z * s, -v.y * s + v.z * c); }
float fcWave(float ph) {
  float t = fract(ph * 0.15915494);
  float lift = smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(0.52, 0.8, t));
  return clamp(lift * (0.86 + 0.14 * sin(t * 25.0)) + 0.1 * sin(t * 18.85) * smoothstep(0.1, 0.3, t) * (1.0 - smoothstep(0.45, 0.6, t)), 0.0, 1.0);
}
// pitch of a claw part (2 = +x, 3 = -x): shared by the position and the normal
float fcAng(float part) {
  float sc = part < 2.5 ? aJ.x : aJ.y, built = part < 2.5 ? 1.0 : 0.3, big = smoothstep(0.55, 0.85, sc * built);
  float up = fcWave(aI.y) * aJ.z * big, feed = (1.0 - big) * (0.5 + 0.5 * sin(uTime * 8.0 + aI.w * 3.0 + part * 1.7)) * (1.0 - aJ.w);
  return up * uRaise + feed * 0.45 - aJ.w * 0.35;
}
vec3 fcBody(vec3 p) {
  float part = aK.x;
  if (part > 0.5 && part < 1.5) {
    float ph = aI.w + aK.y, a = aI.x, w = aK.z;
    float sw = cos(ph) * uStride * a * w;
    float lf = max(0.0, -sin(ph)) * uLift * min(1.0, abs(a) * 4.0) * w * w;
    p += vec3(sw, lf, 0.0);
  } else if (part > 1.5 && part < 3.5) {
    float sc = part < 2.5 ? aJ.x : aJ.y, built = part < 2.5 ? 1.0 : 0.3, big = smoothstep(0.55, 0.85, sc * built), side = part < 2.5 ? 1.0 : -1.0;
    vec3 q = fcPitch((p - aP) * sc, fcAng(part));
    float up = fcWave(aI.y) * aJ.z * big, y = side * (uSpread * up * 0.8 - aJ.w * uSpread * 0.9 + (1.0 - big) * 0.2 * sin(uTime * 8.0 + aI.w * 3.0 + part)), c = cos(y), s = sin(y);
    p = aP + vec3(q.x * c + q.z * s, q.y, -q.x * s + q.z * c);
  } else if (part > 3.5) {
    p = aP + (p - aP) * (1.0 - aJ.w * 0.5 - aI.z * 0.4);
  }
  float h = aI.z;
  if (h > 0.0) {
    if (part > 0.5 && part < 1.5) p = mix(p, aP + (p - aP) * uFold, h);
    p.y -= h * uSink;
  }
  return p;
}`;
// Cassiopea: aI = (reaction: arms curl in, phase, rate, 0)
const VERT_CS = /* glsl */`
uniform float uFlap, uSway, uRate;
vec3 csBody(vec3 p) {
  float part = aK.x, react = aI.x, ph = aI.y, w = uTime * uRate * aI.z + ph, pulse = sin(w);
  if (part < 0.5) {
    float r = aK.y;
    p.y += uFlap * r * r * pulse * (1.0 + 0.7 * react) - 0.004 * react * r * r;
  } else if (part < 2.5) {
    float d = aK.y, ap = aK.z, sw = d * d;
    p.x += uSway * sw * sin(uTime * 1.1 + ap) + 0.0006 * sw * sin(uTime * 4.0 + ap * 3.0);
    p.z += uSway * 0.8 * sw * cos(uTime * 0.9 + ap * 1.7);
    p.y += uSway * 0.9 * sw * sin(uTime * 1.7 + ap * 2.3 + w * 0.5) + uFlap * 0.8 * d * pulse;
    p.xz = mix(p.xz, p.xz * 0.55, react * d);
    p.y -= react * d * 0.012;
  }
  return p;
}`;
const FRAG_DECL = /* glsl */`uniform float uGlow;`;
const MAT = {
  mudskipper: { decl: VERT_MS, fn: 'msBody', uni: { uLift: 0.012, uWag: 1 }, glow: 0 },
  fiddlercrab: { decl: VERT_FC, fn: 'fcBody', uni: { uStride: SPECS.fiddlercrab.gait.stride, uLift: SPECS.fiddlercrab.gait.lift, uSink: SPECS.fiddlercrab.sink, uRaise: SPECS.fiddlercrab.raise, uSpread: SPECS.fiddlercrab.spread, uFold: SPECS.fiddlercrab.fold }, glow: 0 },
  cassiopea: { decl: VERT_CS, fn: 'csBody', uni: { uFlap: 0.011, uSway: 0.004, uRate: 2.6 }, glow: 0.1 },
};
function material(id, cfg) {
  const M = MAT[id], mat = makeCreatureMaterial({ amp: 0, freq: 1, wave: 1 }), u = mat.userData.u, base = mat.onBeforeCompile;
  for (const k in M.uni) u[k] = { value: M.uni[k] };
  u.uGlow = { value: M.glow };
  mat.onBeforeCompile = (shader) => {
    base(shader);   // adds every uniform in `u`
    shader.vertexShader = shader.vertexShader.replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>' + VERT_COMMON + M.decl).replace('#include <project_vertex>', `transformed = ${M.fn}(transformed);\n#include <project_vertex>`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_DECL).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGlow * diffuseColor.rgb;');
  };
  mat.customProgramCacheKey = () => 'mangrove-shore-' + id;
  mat.color.setScalar(cfg.gain);
  return mat;
}

// ───────────────────────────── sites ─────────────────────────────
const STEP = 1.6;   // terrain.js builds the ground as a 1.6 m grid of field.heightAt, every quad split along its b-c diagonal
const slopeAt = (f, x, z, e = 1.2) => hyp2(f.heightAt(x + e, z) - f.heightAt(x - e, z), f.heightAt(x, z + e) - f.heightAt(x, z - e)) / (2 * e);
const MUD = { lo: 0.03, hi: 0.9, hiCrab: 0.9, slope: 0.4 };   // ground height window (m over the mean waterline) of the mudskippers' mud and of the fiddler crabs' open flats (the whole of the mud: the banks of this coast are mostly 0.5-0.8 m high)
const FLAT = { lo: 0.4, hi: 2.5, slope: 0.35 };                // water over the ground where the jellyfish lie

const SITES = new Map();
const key = (isl, kind) => (isl.sx || isl.sz ? isl.id + kind + '@' + (isl.sx || 0) + ',' + (isl.sz || 0) : isl.id + kind);
/**
 * The sites of a kind on a mangrove island, a pure function of the island (cached per copy of the island; positions in the frame of `isl`): { s: [x, z ...] }. 'mud' (mudskipper, fiddler crab): the island's mud spots (shoreSpots 'mud') and a
 * ring grid of mud samples (isMud, slope), 'flat' (Cassiopea): samples of the shallow flat with 0.4-2.5 m of water. Built in slices when asked incrementally (`slice` samples per call) so that a big island costs no hitch.
 */
function siteList(f, isl, kind, budget = Infinity) {
  const k = key(isl, kind); let st = SITES.get(k);
  if (!st) {
    st = { s: [], done: false, r: 0, rng: mulberry32(hash2(isl.id | 0, kind === 'mud' ? 41 : 43, (isl.seed | 0) + 0x6d11)), init: false };
    if (SITES.size > 60) SITES.clear();
    SITES.set(k, st);
  }
  if (st.done) return st;
  const s = st.s, rng = st.rng, near = (x, z, d) => { for (let q = 0; q < s.length; q += 2) if ((s[q] - x) ** 2 + (s[q + 1] - z) ** 2 < d * d) return true; return false; };
  if (!st.init) { st.init = true; if (kind === 'mud') for (const sp of shoreSpots(f, isl, 'mud')) if (!near(sp.x, sp.z, 5)) s.push(sp.x, sp.z); st.r = kind === 'mud' ? 3 : (isl.rho || 40) * 0.4; }
  const flat = kind === 'flat', rho = isl.rho || 40, R = flat ? (isl.rf || isl.r || rho + 40) : rho * 1.3 + 6, step = flat ? 6.5 : 5.5;
  let n = 0;
  while (st.r < R && n < budget) {
    const r = st.r, cnt = Math.max(1, Math.round((TAU * r) / step)), off = rng() * TAU;
    for (let q = 0; q < cnt; q++) {
      const th = off + ((q + rng() * 0.8) / cnt) * TAU, x = isl.x + Math.cos(th) * r, z = isl.z + Math.sin(th) * r; n++;
      if (s.length >= SITE_MAX * 2) continue;
      const h = f.heightAt(x, z);
      if (flat) { if (-h < FLAT.lo || -h > FLAT.hi || !mangroveAt(f, x, z) || near(x, z, 8) || slopeAt(f, x, z) > FLAT.slope) continue; }
      else if (h < MUD.lo || h > MUD.hi || !isMud(f, x, z) || near(x, z, 5) || slopeAt(f, x, z) > MUD.slope) continue;
      s.push(x, z);
    }
    st.r += step;
  }
  if (st.r >= R) st.done = true;
  return st;
}

// ───────────────────────────── a patch ─────────────────────────────
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _nv = new THREE.Vector3(), _ax = new THREE.Vector3(1, 0, 0);
const _tc = new THREE.Color(), _gn = [0, 1, 0];
const TINT = {
  mudskipper: (r) => _tc.setRGB(r.R(0.85, 1.12), r.R(0.88, 1.1), r.R(0.85, 1.1)),
  fiddlercrab: (r) => _tc.setRGB(r.R(0.82, 1.15), r.R(0.85, 1.12), r.R(0.8, 1.15)),
  cassiopea: (r) => _tc.setRGB(r.R(0.82, 1.12), r.R(0.9, 1.1), r.R(0.82, 1.12)),
};
const ARRAYS = ['x', 'z', 'g', 'yaw', 'size', 'nx', 'ny', 'nz', 'px', 'py', 'pz', 'len', 'hx', 'hz', 'ph', 'tm'];

class Patch {
  constructor(group, id, extra = []) {
    this.group = group; this.id = id; this.cfg = CFG[id]; this.P = SPECS[id]; this.sp = SP[id]; this.f = null;
    const base = baseGeometry(id), cap = this.cfg.cap, g = new THREE.BufferGeometry();
    g.setIndex(base.index); for (const k of ['position', 'normal', 'color', 'aK', 'aP']) g.setAttribute(k, base.getAttribute(k));   // one set of vertex buffers for every patch of a kind
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aI', this.attr);
    if (id === 'fiddlercrab') { this.attrJ = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.attrJ.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aJ', this.attrJ); }
    this.mesh = new THREE.InstancedMesh(g, group.mats[id], cap);
    this.mesh.matrixAutoUpdate = false; this.mesh.visible = false; this.mesh.count = 0; this.mesh.frustumCulled = true; group.scene.add(this.mesh);
    this.active = false; this.n = 0; this.cx = 0; this.cy = 0; this.cz = 0; this.rad = 1; this.held = false; this.dbg = false; this.isl = null;
    this.rng = null; this.site = null; this.sid = '';   // the plan's site and its stream, set by the group before spawn()
    for (const k of ARRAYS.concat(extra)) this[k] = new Float32Array(cap);
    this.st = new Uint8Array(cap);
    this.cc = [];   // colliders (x, z, r) near the patch
  }
  deactivate() { this.active = false; this.mesh.visible = false; this.mesh.count = 0; this.n = 0; this.held = false; }

  // ---- the cached ground: the terrain mesh's own height grid around the patch, and where an animal may stand ----
  groundAt(x, z) {
    const n = this.gw, gx = x / STEP - this.i0, gz = z / STEP - this.j0;
    if (gx < 0 || gz < 0 || gx >= n - 1 || gz >= n - 1) return meshHeight(this.f, x, z, this.gn);   // beyond the cache (a long flight to the water)
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j, H = this.hs, a = H[j * n + i], b = H[j * n + i + 1], c = H[(j + 1) * n + i], d = H[(j + 1) * n + i + 1];
    let h, dx, dz;
    if (fx + fz <= 1) { dx = b - a; dz = c - a; h = a + dx * fx + dz * fz; } else { dx = d - c; dz = d - b; h = d + (c - d) * (1 - fx) + (b - d) * (1 - fz); }
    const l = Math.sqrt(dx * dx + STEP * STEP + dz * dz); this.gn[0] = -dx / l; this.gn[1] = STEP / l; this.gn[2] = -dz / l;
    return h;
  }
  /** may an animal stand at (x, z)? the nearest grid vertex suits the kind, and no collider (a trunk, a root, a boulder) reaches over the spot itself */
  okAt(x, z) {
    const n = this.gw, i = Math.round(x / STEP - this.i0), j = Math.round(z / STEP - this.j0);
    if (!(i >= 0 && j >= 0 && i < n && j < n && this.ok[j * n + i] === 1)) return false;
    const cc = this.cc;
    for (let q = 0; q < cc.length; q += 3) { const r = cc[q + 2] + 0.12; if ((cc[q] - x) ** 2 + (cc[q + 1] - z) ** 2 < r * r) return false; }
    return true;
  }
  /** is the ground along the straight line to (tx, tz) all ok? */
  lineOk(x, z, tx, tz) {
    const steps = Math.ceil(hyp2(tx - x, tz - z) / 0.5);
    for (let q = 1; q <= steps; q++) if (!this.okAt(x + ((tx - x) * q) / steps, z + ((tz - z) * q) / steps)) return false;
    return true;
  }
  /** cache for a patch centred at (x, z): heights over `home + pad`, and `okFn(f, wx, wz, h, slope)` per vertex inside `home`, minus the colliders (trees, roots, boulders) */
  buildGround(f, x, z, okFn, pad = 8) {
    const c = this.cfg, H = c.home + pad + 2.2 * STEP, n = Math.ceil((2 * H) / STEP) + 2;
    this.f = f; this.i0 = Math.floor((x - H) / STEP); this.j0 = Math.floor((z - H) / STEP); this.gw = n; this.gn = [0, 1, 0];
    this.hs = new Float32Array(n * n); this.ok = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) this.hs[j * n + i] = f.heightAt((this.i0 + i) * STEP, (this.j0 + j) * STEP);
    const t = this.group.game.terrain, cc = this.cc; cc.length = 0; const reach = H + 8;
    for (let cz = Math.floor((z - reach) / 64); cz <= Math.floor((z + reach) / 64); cz++) for (let cx = Math.floor((x - reach) / 64); cx <= Math.floor((x + reach) / 64); cx++) {
      const ch = t.chunks.get(t.key(cx, cz)); if (!ch) continue;
      const k = ch.colliders;
      for (let i = 0; i < k.length; i += 5) if ((k[i] - x) ** 2 + (k[i + 2] - z) ** 2 <= reach * reach) cc.push(k[i], k[i + 2], k[i + 3]);
    }
    const lim = (c.home + 0.8) ** 2;
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const wx = (this.i0 + i) * STEP, wz = (this.j0 + j) * STEP, k = j * n + i;
      if ((wx - x) ** 2 + (wz - z) ** 2 > lim) continue;
      const h = this.hs[k], sl = hyp2(this.hs[k + 1] - this.hs[k - 1], this.hs[k + n] - this.hs[k - n]) / (2 * STEP);
      if (!okFn(f, wx, wz, h, sl)) continue;
      this.ok[k] = 1;
    }
  }
  /** matrix of animal i: on the ground normal (nx, ny, nz), heading yaw, pitch about its own x (nose up positive), at (x, y, z), size s */
  setM(i, x, y, z, s, pitch = 0) {
    _q.setFromUnitVectors(_up, _nv.set(this.nx[i], this.ny[i], this.nz[i])); _q.multiply(_q2.setFromAxisAngle(_up, this.yaw[i]));
    if (pitch !== 0) _q.multiply(_q3.setFromAxisAngle(_ax, -pitch));
    _m.compose(_p.set(x, y, z), _q, _s.setScalar(s)); this.mesh.setMatrixAt(i, _m);
  }
  finishSpawn(k, x, z, cy) {
    this.n = k; this.mesh.count = k; this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true; this.attr.needsUpdate = true; if (this.attrJ) this.attrJ.needsUpdate = true;
    this.cx = x; this.cz = z; this.cy = cy;
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(this.cx, this.cy + 0.5, this.cz), this.rad + 2);
    this.active = true; this.mesh.visible = true; this.held = false;
  }
}

// ───────────────────────────── mudskippers ─────────────────────────────
const SIT = 0, DISPLAY = 1, HOP = 2, FLEE = 3, SWIM = 4, RETURN = 5;
const GRAV = 9.8;
class SkipperPatch extends Patch {
  constructor(group) {
    super(group, 'mudskipper', ['disp', 'dispT', 'prop', 'propT', 'flick', 'x0', 'z0', 'g0', 'x1', 'z1', 'g1', 'hu', 'hd', 'hA', 'ex', 'ez', 'gone', 'air', 'ptx', 'ptz', 'pty', 'pit']);
    this.fl = new Uint8Array(this.cfg.cap); this.pendOn = new Uint8Array(this.cfg.cap);
  }
  /** the first point of the way to the water (steepest descent from the animal's own spot) that is under the mean waterline; NaN when there is none */
  waterEntry(i) {
    const f = this.f, x = this.x[i], z = this.z[i], isl = this.isl, path = waterPath(f, x, z, isl.x, isl.z, 60);
    if (path) for (let q = 2; q < path.length; q += 2) if (f.heightAt(path[q], path[q + 1]) < -0.05) { this.ex[i] = path[q]; this.ez[i] = path[q + 1]; return; }
    const a = Math.atan2(z - isl.z, x - isl.x);
    for (let d = 0.8; d < 40; d += 0.8) if (f.heightAt(x + Math.cos(a) * d, z + Math.sin(a) * d) < -0.05) { this.ex[i] = x + Math.cos(a) * d; this.ez[i] = z + Math.sin(a) * d; return; }
    this.ex[i] = NaN; this.ez[i] = NaN;
  }
  spawn(f, isl, x, z, n) {
    const c = this.cfg, R = this.rng.R; this.isl = isl;
    this.buildGround(f, x, z, (ff, wx, wz, h, sl) => h >= MUD.lo && h <= MUD.hi && sl <= MUD.slope + 0.1 && isMud(ff, wx, wz), 18);
    let k = 0; const spread = 0.9 + 0.38 * n;
    for (let t = 0; t < n * 10 && k < n; t++) {
      const a = R(0, TAU), r = spread * Math.sqrt(R(0.04, 1)), ix = x + Math.sin(a) * r, iz = z + Math.cos(a) * r;
      if (!this.okAt(ix, iz)) continue;
      const sz = R(c.size[0], c.size[1]) * sizeMul(this.sp);
      let near = false; for (let q = 0; q < k; q++) if (hyp2(this.x[q] - ix, this.z[q] - iz) < 0.55 * this.P.span * (this.size[q] + sz)) near = true;
      if (near) continue;
      this.x[k] = ix; this.z[k] = iz; this.g[k] = this.groundAt(ix, iz); this.nx[k] = this.gn[0]; this.ny[k] = this.gn[1]; this.nz[k] = this.gn[2]; this.size[k] = sz;
      this.hx[k] = ix; this.hz[k] = iz; this.yaw[k] = R(0, TAU); this.ph[k] = R(0, TAU); this.tm[k] = R(0.3, c.wait[1]);
      this.disp[k] = this.dispT[k] = R(0, 0.12); this.prop[k] = this.propT[k] = R(0.6, 1); this.flick[k] = 0; this.st[k] = SIT; this.air[k] = 0; this.gone[k] = 0; this.pendOn[k] = 0; this.fl[k] = 0; this.pit[k] = 0;
      this.len[k] = this.P.span * sz * 0.85; this.waterEntry(k);
      this.mesh.setColorAt(k, TINT.mudskipper(this.rng));
      this.put(k); this.setI(k); k++;
    }
    if (k < Math.min(n, 2)) return false;
    let sy = 0; for (let i = 0; i < k; i++) sy += this.g[i];
    this.rad = c.home + 1.5 + this.P.span * c.size[1] * 0.5;
    this.finishSpawn(k, x, z, sy / k);
    return true;
  }
  put(i) {
    if (this.st[i] === SWIM) { _s.setScalar(0); _m.compose(_p.set(this.x[i], this.g[i], this.z[i]), _q.identity(), _s); this.mesh.setMatrixAt(i, _m); return; }
    const s = this.size[i], air = this.air[i], st = this.st[i];
    this.setM(i, this.x[i], this.g[i] + air, this.z[i], s, st === HOP || st === FLEE || st === RETURN || this.held ? this.pit[i] : 0);
    this.px[i] = this.x[i]; this.py[i] = this.g[i] + air + this.P.body * s; this.pz[i] = this.z[i];
  }
  setI(i) { const a = this.attr.array, o = i * 4; a[o] = this.disp[i]; a[o + 1] = this.prop[i]; a[o + 2] = this.flick[i]; a[o + 3] = this.ph[i]; }

  /** start a skip from where animal i is to (tx, tz): the ballistic arc's duration and height */
  startHop(i, tx, tz, flee) {
    const dx = tx - this.x[i], dz = tz - this.z[i], d = hyp2(dx, dz);
    this.x0[i] = this.x[i]; this.z0[i] = this.z[i]; this.g0[i] = this.g[i]; this.x1[i] = tx; this.z1[i] = tz; this.g1[i] = this.groundAt(tx, tz);
    this.hd[i] = (flee ? 0.26 + 0.13 * d : 0.3 + 0.22 * d) / Math.sqrt(TUNE.speed);
    this.hA[i] = (flee ? 0.4 : 0.7) * GRAV * this.hd[i] * this.hd[i] / 8; this.hu[i] = 0;
    this.yaw[i] = Math.atan2(dx, dz); this.fl[i] = flee ? 1 : 0; this.st[i] = flee ? FLEE : HOP; this.dispT[i] = 0; this.propT[i] = 0.1; this.flick[i] = 0.5;
  }
  startFlee(i) {
    const c = this.cfg, R = this.rng.R, ex = this.ex[i];
    this.dispT[i] = 0.2;
    if (ex !== ex) { this.st[i] = SIT; this.tm[i] = 2; this.propT[i] = 0.1; this.dispT[i] = 0; return; }   // no way to the water: it flattens itself
    const dx = ex - this.x[i], dz = this.ez[i] - this.z[i], d = hyp2(dx, dz) || 1, L = Math.min(d, R(c.flee[0], c.flee[1]) * TUNE.hop);
    this.startHop(i, this.x[i] + (dx / d) * L, this.z[i] + (dz / d) * L, true);
  }
  /** one choice of a calm animal: a skip to a free spot of the home range (it turns first), or a fin display, or nothing */
  pickAction(i, R) {
    const c = this.cfg, u = R(0, 1);
    if (u < 0.5) {
      for (let t = 0; t < 6; t++) {
        const a = R(0, TAU), d = R(c.hop[0], c.hop[1]) * TUNE.hop, tx = this.x[i] + Math.sin(a) * d, tz = this.z[i] + Math.cos(a) * d;
        if ((tx - this.cx) ** 2 + (tz - this.cz) ** 2 > c.home * c.home || !this.lineOk(this.x[i], this.z[i], tx, tz)) continue;
        let crowd = false; for (let q = 0; q < this.n; q++) if (q !== i && this.st[q] !== SWIM && hyp2(this.x[q] - tx, this.z[q] - tz) < 0.55 * this.P.span * (this.size[i] + this.size[q])) crowd = true;
        if (crowd) continue;
        this.ptx[i] = tx; this.ptz[i] = tz; this.pty[i] = Math.atan2(tx - this.x[i], tz - this.z[i]); this.pendOn[i] = 1; return;
      }
    } else if (u < 0.8) { this.st[i] = DISPLAY; this.tm[i] = R(1.6, 3.4); this.dispT[i] = 1; this.propT[i] = 1; return; }
    this.tm[i] = R(c.wait[0], c.wait[1]);
  }
  tick(dt, now, sub, dc, reach) {
    if (this.held) return;
    const c = this.cfg, n = this.n, noticed = dc - this.rad <= reach * TUNE.shy + 0.5, lim2 = noticeLim2(reach), R = this.rng.R;
    let dirtyM = false;
    for (let i = 0; i < n; i++) {
      let st = this.st[i];
      if (st === SWIM) { if ((this.gone[i] -= dt) <= 0) { this.tryReturn(i, sub); dirtyM = true; } continue; }
      const s = this.size[i], x = this.x[i], z = this.z[i], dsx = sub.pos.x - x, dsz = sub.pos.z - z, ds = hyp2(dsx, dsz), y0 = this.yaw[i];
      const f = noticed && near2(sub, x, z, lim2) ? alarm(sub, x, this.g[i] + 0.1 * s, z, c.sens * TUNE.shy) : 0;
      if ((f > c.thr / TUNE.flee || ds < c.close * TUNE.shy * Math.min(1, TUNE.flee)) && st !== RETURN) {   // a fright: down to the water (a skip in the air finishes first)
        if (st === HOP) this.fl[i] = 1; else if (st !== FLEE) { this.pendOn[i] = 0; this.startFlee(i); }
        st = this.st[i];
      }
      if (st === HOP || st === FLEE || st === RETURN) {
        this.hu[i] += dt / this.hd[i];
        const u = Math.min(1, this.hu[i]), hz = this.hA[i] * 4 * (1 - 2 * u), dx = this.x1[i] - this.x0[i], dz = this.z1[i] - this.z0[i];
        this.x[i] = this.x0[i] + dx * u; this.z[i] = this.z0[i] + dz * u; this.g[i] = this.g0[i] + (this.g1[i] - this.g0[i]) * u; this.air[i] = this.hA[i] * 4 * u * (1 - u);
        this.pit[i] = Math.atan2((this.g1[i] - this.g0[i]) + hz, hyp2(dx, dz) || 0.01);
        const k = 1 - Math.exp(-dt * 8); this.prop[i] += (0.05 - this.prop[i]) * k; this.flick[i] += (0.8 - this.flick[i]) * k; this.disp[i] += (this.dispT[i] - this.disp[i]) * k;
        if (u >= 1) this.land(i, R);
        this.put(i); dirtyM = true;
      } else {   // sitting or displaying: face the sub when it is watched, breathe, flick, skip now and then
        if (this.pendOn[i]) {   // a skip is planned: turn to it first
          const ey = angDiff(this.yaw[i], this.pty[i]), step = 9 * dt;
          if (Math.abs(ey) <= step) { this.yaw[i] = this.pty[i]; this.pendOn[i] = 0; this.startHop(i, this.ptx[i], this.ptz[i], false); this.put(i); dirtyM = true; continue; }
          this.yaw[i] += Math.sign(ey) * step;
        } else if (st === DISPLAY) {
          if ((this.tm[i] -= dt) <= 0) { this.st[i] = SIT; this.dispT[i] = 0.1; this.propT[i] = R(0.55, 1); this.tm[i] = R(c.wait[0], c.wait[1]); }
        } else {
          this.tm[i] -= dt;
          if (f > c.alert) { const ey = angDiff(this.yaw[i], Math.atan2(dsx, dsz)), step = 3 * dt; this.yaw[i] += Math.abs(ey) <= step ? ey : Math.sign(ey) * step; this.dispT[i] = 0.9; this.propT[i] = 1; this.tm[i] = Math.max(this.tm[i], 1.2); }
          else if (this.tm[i] <= 0) { this.dispT[i] = 0.1; this.pickAction(i, R); }
        }
        const kd = 1 - Math.exp(-dt * 4);
        this.disp[i] += (this.dispT[i] - this.disp[i]) * kd; this.prop[i] += (this.propT[i] - this.prop[i]) * kd; this.flick[i] *= Math.exp(-dt * 3);
        if (this.yaw[i] !== y0) { this.put(i); dirtyM = true; }
      }
      this.setI(i);
    }
    this.attr.needsUpdate = true;
    if (dirtyM) this.mesh.instanceMatrix.needsUpdate = true;
  }
  /** the end of a skip: land (a flick), then rest, plan the next, keep fleeing, or go into the water; a returning animal keeps hopping until it is on the mud */
  land(i, R) {
    const c = this.cfg, wl = sea.waterline(this.x1[i], this.z1[i]), st = this.st[i], flee = st === FLEE || this.fl[i] === 1;
    this.x[i] = this.x1[i]; this.z[i] = this.z1[i]; this.g[i] = this.g1[i]; this.air[i] = 0;
    this.groundAt(this.x[i], this.z[i]); this.nx[i] = this.gn[0]; this.ny[i] = this.gn[1]; this.nz[i] = this.gn[2];
    const inWater = this.g[i] < wl - 0.03;
    this.propT[i] = R(0.55, 1); this.flick[i] = 0.9; this.dispT[i] = 0.1; this.fl[i] = 0;
    if (st === RETURN) {
      if (inWater) { this.hopHome(i, R); return; }
    } else if (flee) {
      if (inWater) { bus.emit('splash', { x: this.x[i], y: wl, z: this.z[i], power: 0.14, dir: 'in', vy: -1.0 }); this.st[i] = SWIM; this.gone[i] = R(c.gone[0], c.gone[1]); return; }
      this.startFlee(i); if (this.st[i] === FLEE) return;
    }
    this.st[i] = SIT; this.tm[i] = R(c.wait[0], c.wait[1]);
  }
  /** a skip from the water's edge toward the animal's home spot */
  hopHome(i, R) {
    const hx = this.hx[i], hz = this.hz[i], x = this.x[i], z = this.z[i], d = hyp2(hx - x, hz - z) || 1, L = Math.min(d, R(this.cfg.flee[0], this.cfg.flee[1]));
    this.startHop(i, x + ((hx - x) / d) * L, z + ((hz - z) / d) * L, false); this.st[i] = RETURN;
  }
  /** out in the water: back onto the bank at the place it went in, once the sub is away and calm */
  tryReturn(i, sub) {
    const R = this.rng.R, ex = this.ex[i], ez = this.ez[i];
    if (sub.speed > 3 || hyp2(ex - sub.pos.x, ez - sub.pos.z) < 25) { this.gone[i] = 4; return; }
    const wl = sea.waterline(ex, ez);
    this.x[i] = ex; this.z[i] = ez; this.g[i] = Math.min(this.groundAt(ex, ez), wl - 0.05); this.nx[i] = 0; this.ny[i] = 1; this.nz[i] = 0;
    this.hopHome(i, R);
    bus.emit('splash', { x: ex, y: wl, z: ez, power: 0.08, dir: 'out', vy: 1 });
    this.put(i);
  }
  hold(pose) {
    if (pose === null) { this.held = false; for (let i = 0; i < this.n; i++) { this.air[i] = 0; this.put(i); } this.mesh.instanceMatrix.needsUpdate = true; return this; }
    this.held = true; const { disp = 0, prop = 1, flick = 0, air = 0, pitch = 0 } = pose;
    for (let i = 0; i < this.n; i++) { this.st[i] = SIT; this.disp[i] = disp; this.prop[i] = prop; this.flick[i] = flick; this.air[i] = air; this.pit[i] = pitch; this.put(i); this.setI(i); }
    this.mesh.instanceMatrix.needsUpdate = true; this.attr.needsUpdate = true; return this;
  }
}

// ───────────────────────────── fiddler crabs ─────────────────────────────
const FEED = 0, WALK = 1, ALERT = 2, RUN = 3, HIDE = 4, AWAY = 5;
/** the waving cycle of the model's shader: 0..1, the claw's lift at phase `ph` (kept in step with fcWave in the vertex shader above) */
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function waveLift(ph) {
  const t = ph * 0.15915494 - Math.floor(ph * 0.15915494), lift = smoothstep(0, 0.16, t) * (1 - smoothstep(0.52, 0.8, t));
  return clamp(lift * (0.86 + 0.14 * Math.sin(t * 25)) + 0.1 * Math.sin(t * 18.85) * smoothstep(0.1, 0.3, t) * (1 - smoothstep(0.45, 0.6, t)), 0, 1);
}
class FiddlerPatch extends Patch {
  constructor(group) {
    super(group, 'fiddlercrab', ['v', 'vt', 'tx', 'tz', 'wph', 'wsp', 'wamp', 'wampT', 'fold', 'foldT', 'hide', 'hideT', 'gph', 'calm', 'bx', 'bz', 'wt', 'gone', 'fem']);
    this.dir = new Int8Array(this.cfg.cap); this.male = new Uint8Array(this.cfg.cap); this.hand = new Int8Array(this.cfg.cap); this.toWater = new Uint8Array(this.cfg.cap);
    this.burrows = new THREE.InstancedMesh(group.burrowGeo, group.burrowMat, this.cfg.cap); this.burrows.matrixAutoUpdate = false; this.burrows.visible = false; this.burrows.count = 0; group.scene.add(this.burrows);
    this.ex = 0; this.ez = 0; this.hasWater = false;
  }
  deactivate() { super.deactivate(); this.burrows.visible = false; this.burrows.count = 0; }
  spawn(f, isl, x, z, n, phase) {
    const c = this.cfg, R = this.rng.R; this.isl = isl;
    this.buildGround(f, x, z, (ff, wx, wz, h, sl) => h >= MUD.lo && h <= MUD.hiCrab && sl <= MUD.slope && isMud(ff, wx, wz), 14);
    let k = 0; const spread = c.home * 0.3 + 0.3 * n;
    for (let t = 0; t < n * 10 && k < n; t++) {
      const a = R(0, TAU), r = spread * Math.sqrt(R(0.02, 1)), ix = x + Math.sin(a) * r, iz = z + Math.cos(a) * r;
      if (!this.okAt(ix, iz)) continue;
      const sz = R(c.size[0], c.size[1]) * sizeMul(this.sp);
      let near = false; for (let q = 0; q < k; q++) if (hyp2(this.x[q] - ix, this.z[q] - iz) < 0.6 * this.P.span * (this.size[q] + sz)) near = true;
      if (near) continue;
      this.x[k] = ix; this.z[k] = iz; this.hx[k] = ix; this.hz[k] = iz; this.bx[k] = ix; this.bz[k] = iz; this.g[k] = this.groundAt(ix, iz); this.nx[k] = this.gn[0]; this.ny[k] = this.gn[1]; this.nz[k] = this.gn[2];
      this.size[k] = sz; this.yaw[k] = R(0, TAU); this.v[k] = this.vt[k] = 0; this.dir[k] = this.rng.sign(); this.ph[k] = R(0, TAU); this.gph[k] = R(0, TAU);
      this.male[k] = R(0, 1) < c.male ? 1 : 0; this.hand[k] = this.rng.sign(); this.wph[k] = R(0, TAU); this.wsp[k] = R(2.6, 4.2); this.wamp[k] = this.wampT[k] = 0; this.fold[k] = this.foldT[k] = 0; this.hide[k] = this.hideT[k] = 0;
      this.st[k] = FEED; this.tm[k] = R(0, c.wait[1]); this.calm[k] = 0; this.wt[k] = R(0, 8); this.toWater[k] = 0; this.gone[k] = 0;
      this.len[k] = this.P.span * sz * 0.9;
      this.mesh.setColorAt(k, TINT.fiddlercrab(this.rng));
      k++;
    }
    if (k < Math.min(n, 3)) return false;
    // the water for the crabs that run into the sea: the nearest way down from the middle of the colony
    this.hasWater = false;
    const path = waterPath(f, x, z, isl.x, isl.z, 70);
    if (path) for (let q = 2; q < path.length; q += 2) if (f.heightAt(path[q], path[q + 1]) < -0.05) { this.ex = path[q]; this.ez = path[q + 1]; this.hasWater = true; break; }
    for (let i = 0; i < k; i++) {
      // a burrow ring at every home; the crabs stand next to theirs, and the male's claw is on its own side
      this.fem[i] = this.male[i] ? 0 : 1;
      const bs = this.size[i];
      _q.setFromUnitVectors(_up, _nv.set(this.nx[i], this.ny[i], this.nz[i])); _m.compose(_p.set(this.bx[i], this.g[i] + 0.002, this.bz[i]), _q, _s.setScalar(bs * 1.15)); this.burrows.setMatrixAt(i, _m);
      this.put(i); this.setI(i);
    }
    this.burrows.count = k; this.burrows.instanceMatrix.needsUpdate = true; this.burrows.visible = true;
    this.burrows.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, 0, z), c.home + 6); this.burrows.boundingSphere.center.y = this.g[0];
    let sy = 0; for (let i = 0; i < k; i++) sy += this.g[i];
    this.rad = c.home + 1.5 + this.P.span * c.size[1] * 0.5;
    this.finishSpawn(k, x, z, sy / k);
    this.night(phase === 'night');
    return true;
  }
  /** at night the crabs are in their burrows */
  night(on) { for (let i = 0; i < this.n; i++) if (on && this.st[i] !== HIDE && this.st[i] !== AWAY) { this.st[i] = RUN; this.toWater[i] = 0; this.tx[i] = this.bx[i]; this.tz[i] = this.bz[i]; this.vt[i] = this.cfg.run * 0.5 * TUNE.speed; } }
  put(i) {
    if (this.st[i] === AWAY) { _s.setScalar(0); _m.compose(_p.set(this.x[i], this.g[i], this.z[i]), _q.identity(), _s); this.mesh.setMatrixAt(i, _m); return; }
    const s = this.size[i];
    this.setM(i, this.x[i], this.g[i], this.z[i], s);
    this.px[i] = this.x[i]; this.py[i] = this.g[i] + this.P.body * s; this.pz[i] = this.z[i];
  }
  setI(i) {
    const a = this.attr.array, o = i * 4, J = this.attrJ.array, big = this.male[i] === 1;
    a[o] = this.v[i] > 0.001 ? this.dir[i] * Math.min(1, this.v[i] / (0.45 * this.cfg.walk[0])) : 0; a[o + 1] = this.wph[i]; a[o + 2] = this.hide[i]; a[o + 3] = this.gph[i];
    J[o] = big && this.hand[i] > 0 ? 1 : 0.3; J[o + 1] = big && this.hand[i] < 0 ? 1 / this.P.minor : 1; J[o + 2] = this.wamp[i]; J[o + 3] = this.fold[i];
  }
  /** is a female within 1.2 m? (a courting male waves faster)  */
  femaleNear(i) { for (let q = 0; q < this.n; q++) if (this.fem[q] === 1 && this.st[q] <= WALK && (this.x[q] - this.x[i]) ** 2 + (this.z[q] - this.z[i]) ** 2 < 1.44) return true; return false; }
  pickWalk(i) {
    const c = this.cfg, R = this.rng.R, x = this.x[i], z = this.z[i];
    for (let t = 0; t < 6; t++) {
      const a = R(0, TAU), d = R(c.hop[0], c.hop[1]) * (this.size[i] / c.size[0]), tx = x + Math.sin(a) * d, tz = z + Math.cos(a) * d;
      if ((tx - this.cx) ** 2 + (tz - this.cz) ** 2 > c.home * c.home || !this.lineOk(x, z, tx, tz)) continue;
      let crowd = false; for (let q = 0; q < this.n; q++) if (q !== i && hyp2(this.x[q] - tx, this.z[q] - tz) < 0.6 * this.P.span * (this.size[i] + this.size[q])) crowd = true;
      if (crowd) continue;
      this.tx[i] = tx; this.tz[i] = tz; this.vt[i] = R(c.walk[0], c.walk[1]) * TUNE.speed; this.st[i] = WALK; this.toWater[i] = 0; return true;
    }
    return false;
  }
  /** run for a burrow (its own, or the sea for one in five) */
  startRun(i) {
    const c = this.cfg, R = this.rng.R; this.calm[i] = 0;
    if (this.hasWater && R(0, 1) < c.water) { const a = R(0, TAU), j = R(0, 1.5); this.tx[i] = this.ex + Math.sin(a) * j; this.tz[i] = this.ez + Math.cos(a) * j; this.toWater[i] = 1; }
    else { this.tx[i] = this.bx[i]; this.tz[i] = this.bz[i]; this.toWater[i] = 0; }
    this.vt[i] = c.run * TUNE.speed * R(0.85, 1.1); this.st[i] = RUN; this.wampT[i] = 0; this.foldT[i] = 1;
  }
  tick(dt, now, sub, dc, reach, ctx) {
    if (this.held) return;
    const c = this.cfg, n = this.n, noticed = dc - this.rad <= reach * TUNE.shy + 0.5, lim2 = noticeLim2(reach), R = this.rng.R, isNight = ctx.phase === 'night', day = ctx.phase !== 'night';
    let dirtyM = false;
    for (let i = 0; i < n; i++) {
      let st = this.st[i];
      const s = this.size[i], v0 = this.v[i], y0 = this.yaw[i];
      if (st === AWAY) {   // in the sea: back out at the water's edge once it is day, the sub is away and calm
        if ((this.gone[i] -= dt) <= 0 && day && sub.speed < 3 && hyp2(this.ex - sub.pos.x, this.ez - sub.pos.z) > 25) {
          this.x[i] = this.ex; this.z[i] = this.ez; this.g[i] = this.groundAt(this.ex, this.ez); this.hide[i] = this.hideT[i] = 0; this.foldT[i] = 0; this.toWater[i] = 0;
          this.tx[i] = this.bx[i]; this.tz[i] = this.bz[i]; this.vt[i] = c.walk[1] * TUNE.speed; this.st[i] = WALK; this.put(i); dirtyM = true;
        }
        continue;
      }
      const f = noticed && near2(sub, this.px[i], this.pz[i], lim2) ? alarm(sub, this.px[i], this.py[i], this.pz[i], c.sens * TUNE.shy) : 0;
      const dsx = sub.pos.x - this.x[i], dsz = sub.pos.z - this.z[i], ds = hyp2(dsx, dsz);
      // --- decide ---
      if (st <= ALERT) {
        if (f > c.thr / TUNE.flee || ds < c.close * TUNE.shy * Math.min(1, TUNE.flee)) { this.startRun(i); st = this.st[i]; }
        else if (f > c.alert) { if (st !== ALERT) { this.st[i] = ALERT; this.vt[i] = 0; } this.calm[i] = 0; this.wampT[i] = 0; this.foldT[i] = 1; st = ALERT; }
        else if (st === ALERT && (this.calm[i] += dt) > 1.6) { this.st[i] = FEED; this.tm[i] = R(0.5, 2); this.foldT[i] = 0; st = FEED; }
        else if (isNight && st !== RUN) { this.startRun(i); this.toWater[i] = 0; this.tx[i] = this.bx[i]; this.tz[i] = this.bz[i]; this.vt[i] = c.run * 0.4 * TUNE.speed; st = RUN; }
      }
      if (st === FEED) {
        this.vt[i] = 0; this.tm[i] -= dt; this.foldT[i] = 0;
        // a male waves in bouts (about 6-20 s), then feeds a while; a female close by and a quiet sub make it quicker
        if (this.male[i] && TUNE.wave > 0) {
          if ((this.wt[i] -= dt) <= 0) { const on = this.wampT[i] < 0.5; this.wampT[i] = on ? 1 : 0; this.wt[i] = on ? R(6, 20) : R(3, 10); }
        } else this.wampT[i] = 0;
        if (this.tm[i] <= 0 && !this.pickWalk(i)) this.tm[i] = R(c.wait[0], c.wait[1]);
      } else if (st === HIDE) {
        this.tm[i] -= dt;
        if (this.tm[i] <= 0) { if (f < c.thr * 0.7 && !isNight) { this.hideT[i] = 0; if (this.hide[i] < 0.4) { this.st[i] = FEED; this.tm[i] = R(1, 4); this.foldT[i] = 0; } } else this.tm[i] = 2; }
      }
      // --- steer and move ---
      st = this.st[i];
      let wantYaw = this.yaw[i], go = 1;
      if (st === WALK || st === RUN) {
        const dx = this.tx[i] - this.x[i], dz = this.tz[i] - this.z[i], d = hyp2(dx, dz);
        if (d < 0.02 + 0.04 * s) {
          this.vt[i] = 0; this.v[i] = 0;
          if (st === RUN) {
            if (this.toWater[i]) { this.st[i] = AWAY; this.gone[i] = R(40, 100); this.hide[i] = this.hideT[i] = 1; bus.emit('splash', { x: this.x[i], y: sea.waterline(this.x[i], this.z[i]), z: this.z[i], power: 0.1, dir: 'in', vy: -0.8 }); this.setI(i); this.put(i); this.mesh.instanceMatrix.needsUpdate = true; this.attr.needsUpdate = true; this.attrJ.needsUpdate = true; continue; }
            this.st[i] = HIDE; this.hideT[i] = 1; this.tm[i] = R(c.rest[0], c.rest[1]);
          } else { this.st[i] = FEED; this.tm[i] = R(c.wait[0], c.wait[1]); }
        } else {
          const hd = Math.atan2(dx, dz), a1 = hd - Math.PI / 2, a2 = hd + Math.PI / 2;   // the model's +x or -x leads, whichever takes the smaller turn
          if (Math.abs(angDiff(this.yaw[i], a1)) <= Math.abs(angDiff(this.yaw[i], a2))) { wantYaw = a1; this.dir[i] = 1; } else { wantYaw = a2; this.dir[i] = -1; }
          go = clamp(1 - Math.abs(angDiff(this.yaw[i], wantYaw)) / 1.1, 0, 1);
        }
      } else if (st === ALERT || (st === FEED && this.wamp[i] > 0.5)) wantYaw = Math.atan2(dsx, dsz);   // faces the sub with its front (the waving male shows its claw to it)
      const ey = angDiff(this.yaw[i], wantYaw);
      if (ey !== 0) { const step = 7 * dt; this.yaw[i] += Math.abs(ey) <= step ? ey : Math.sign(ey) * step; }
      if (this.vt[i] > 0 || this.v[i] > 0) {
        const vt = this.vt[i] * go; this.v[i] += (vt - this.v[i]) * (1 - Math.exp(-dt * 9));
        if (vt === 0 && this.v[i] < 0.004) this.v[i] = 0;
        if (this.v[i] > 0) {
          const hd = this.yaw[i] + this.dir[i] * (Math.PI / 2), mv = this.v[i] * dt;
          this.x[i] += Math.sin(hd) * mv; this.z[i] += Math.cos(hd) * mv;
          this.gph[i] = (this.gph[i] + Math.min(40, (TAU * this.v[i]) / (4 * this.P.gait.stride * s)) * dt) % (TAU * 64);
          this.g[i] = this.groundAt(this.x[i], this.z[i]);
          const k = Math.min(1, dt * 6), l0 = this.nx[i] + (this.gn[0] - this.nx[i]) * k, l1 = this.ny[i] + (this.gn[1] - this.ny[i]) * k, l2 = this.nz[i] + (this.gn[2] - this.nz[i]) * k, l = Math.sqrt(l0 * l0 + l1 * l1 + l2 * l2);
          this.nx[i] = l0 / l; this.ny[i] = l1 / l; this.nz[i] = l2 / l;
        }
      }
      // --- pose: the claw wave (rate by the circumstances), the fold, the burrow ---
      st = this.st[i];
      if (this.male[i]) {
        let rate = this.wsp[i] * TUNE.wave;
        if (this.wamp[i] > 0.2) { if (this.femaleNear(i)) rate *= 1.8; if (dc > 25) rate *= 1.15; }
        if (this.wamp[i] > 0.01 || this.wampT[i] > 0) this.wph[i] = (this.wph[i] + rate * dt) % (TAU * 64);
      }
      const wt = st === FEED || (st === WALK && this.v[i] < 0.12) ? this.wampT[i] : 0, kw = 1 - Math.exp(-dt * 3);
      this.wamp[i] += (wt - this.wamp[i]) * kw; if (this.wamp[i] < 0.002 && wt === 0) this.wamp[i] = 0;
      this.fold[i] += (this.foldT[i] - this.fold[i]) * (1 - Math.exp(-dt * 6));
      const dh = (st === HIDE ? this.hideT[i] : 0) - this.hide[i];
      if (dh !== 0) { const r = (dh > 0 ? 3 : 0.8) * dt; this.hide[i] += Math.abs(dh) <= r ? dh : Math.sign(dh) * r; }
      if (this.v[i] > 0 || v0 > 0 || this.yaw[i] !== y0) { this.put(i); dirtyM = true; }
    }
    for (let i = 0; i < n; i++) this.setI(i);
    this.attr.needsUpdate = true; this.attrJ.needsUpdate = true;
    if (dirtyM) this.mesh.instanceMatrix.needsUpdate = true;
  }
  hold(pose) {
    if (pose === null) { this.held = false; return this; }
    this.held = true; const { wave = 0, fold = 0, hide = 0, speed = 0, phase } = pose;
    for (let i = 0; i < this.n; i++) { this.wamp[i] = wave; this.fold[i] = fold; this.hide[i] = hide; this.v[i] = speed; if (phase !== undefined) this.wph[i] = phase + i; this.setI(i); }
    this.attr.needsUpdate = true; this.attrJ.needsUpdate = true; return this;
  }
}

// ───────────────────────────── upside-down jellyfish ─────────────────────────────
class JellyPatch extends Patch {
  constructor(group) { super(group, 'cassiopea', ['react', 'rate', 'pphase']); this.pulseHeld = false; }
  spawn(f, isl, x, z, n) {
    const c = this.cfg, R = this.rng.R; this.isl = isl;
    this.buildGround(f, x, z, (ff, wx, wz, h, sl) => -h >= FLAT.lo - 0.05 && -h <= FLAT.hi + 0.2 && sl <= FLAT.slope, 2);
    let k = 0; const spread = 1.2 + 0.62 * Math.sqrt(n);
    for (let t = 0; t < n * 14 && k < n; t++) {
      const a = R(0, TAU), r = spread * Math.sqrt(R(0.03, 1)), ix = x + Math.sin(a) * r, iz = z + Math.cos(a) * r;
      if (!this.okAt(ix, iz)) continue;
      const sz = R(c.size[0], c.size[1]) * sizeMul(this.sp), dia = this.P.span * sz;
      let near = false; for (let q = 0; q < k; q++) if (hyp2(this.x[q] - ix, this.z[q] - iz) < 0.72 * (dia + this.P.span * this.size[q]) * 0.5) near = true;
      if (near) continue;
      // lies on the highest of nine samples under the bell, a little sunk
      const rr = this.P.rad * sz * 0.8; let top = -1e9, sx = 0, sy = 0, sz2 = 0;
      for (let q = 0; q < 9; q++) { const ox = q === 0 ? 0 : Math.cos((q / 8) * TAU) * rr, oz = q === 0 ? 0 : Math.sin((q / 8) * TAU) * rr, h = this.groundAt(ix + ox, iz + oz); if (h > top) top = h; if (q === 0) { sx = this.gn[0]; sy = this.gn[1]; sz2 = this.gn[2]; } }
      this.x[k] = ix; this.z[k] = iz; this.g[k] = top - 0.012 * sz; this.size[k] = sz;
      const tilt = 0.4; this.nx[k] = sx * tilt; this.ny[k] = 1 - (1 - sy) * tilt; this.nz[k] = sz2 * tilt;
      this.yaw[k] = R(0, TAU); this.react[k] = 0; this.pphase[k] = R(0, TAU); this.rate[k] = R(0.88, 1.14);
      this.len[k] = dia;
      this.mesh.setColorAt(k, TINT.cassiopea(this.rng));
      this.put(k); this.setI(k); k++;
    }
    if (k < Math.min(n, 3)) return false;
    let sy = 0, mx = 0, mz = 0; for (let i = 0; i < k; i++) { sy += this.g[i]; mx += this.x[i]; mz += this.z[i]; }
    this.rad = spread + this.P.span * c.size[1] * 0.6;
    this.finishSpawn(k, mx / k, mz / k, sy / k);
    return true;
  }
  put(i) { const s = this.size[i]; this.setM(i, this.x[i], this.g[i], this.z[i], s); this.px[i] = this.x[i]; this.py[i] = this.g[i] + 0.03 * s; this.pz[i] = this.z[i]; }
  setI(i) { const a = this.attr.array, o = i * 4; a[o] = this.react[i]; a[o + 1] = this.pphase[i]; a[o + 2] = this.rate[i]; a[o + 3] = 0; }
  tick(dt, now, sub, dc, reach) {
    if (this.held) return;
    const c = this.cfg, n = this.n, noticed = dc - this.rad <= reach * TUNE.shy + 0.5, lim2 = noticeLim2(reach);
    let dirty = false;
    for (let i = 0; i < n; i++) {
      const r0 = this.react[i];
      const f = noticed && near2(sub, this.px[i], this.pz[i], lim2) ? alarm(sub, this.px[i], this.py[i] + 0.2, this.pz[i], c.sens * TUNE.shy) : 0;
      if (f > c.thr) this.react[i] = Math.max(r0, clamp((f - c.thr) / 0.35, 0.2, 1));
      else if (r0 > 0) this.react[i] = Math.max(0, r0 - dt / 20);
      if (this.react[i] !== r0) { this.setI(i); dirty = true; }
    }
    if (dirty) this.attr.needsUpdate = true;
  }
  hold(pose) {
    if (pose === null) { this.held = false; return this; }
    this.held = true; const { react = 0 } = pose;
    for (let i = 0; i < this.n; i++) { this.react[i] = react; this.setI(i); }
    this.attr.needsUpdate = true; return this;
  }
}

// ───────────────────────────── the group ─────────────────────────────
const KINDS = { mudskipper: { cls: SkipperPatch, site: 'mud' }, fiddlercrab: { cls: FiddlerPatch, site: 'mud' }, cassiopea: { cls: JellyPatch, site: 'flat' } };
const IDS = Object.keys(KINDS);
const rngFor0 = (patch) => patch.rng;

class MangroveShoreGroup {
  constructor() { this.id = 'mangroveShore'; this.patches = []; this.mats = {}; this.defs = {}; this.plan = null; this.retry = {}; this.acc = 0; this.now = 0; this.phase = 'day'; this.bad = new Set(); this.field = null; this.game = null; this.scene = null; this.burrowGeo = null; this.burrowMat = null; this.warm = 0; }
  init(game) {
    this.game = game; this.field = game.field; this.scene = game.scene; const plan = this.plan = game.fauna.plan;
    this.burrowGeo = burrowGeometry(); this.burrowMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); this.burrowMat.color.setScalar(CFG.fiddlercrab.gain);
    for (const id of IDS) {
      baseGeometry(id);
      this.mats[id] = material(id, CFG[id]);
      for (let i = 0; i < CFG[id].patches; i++) this.patches.push(new KINDS[id].cls(this));
      this.retry[id] = 0;
      this.defs[id] = plan.define('mangroveShore.' + id, { dens: 0, cap: CFG[id].capSite, k: CFG[id].k, species: () => id });   // feature-bound: one entity site per site of a mangrove island (plan.entity), no cell sites
    }
    game.fauna.addGroup(this);
  }
  live(id) { let k = 0; for (const p of this.patches) if (p.active && p.id === id) k++; return k; }
  /** a patch is switched off by distance (or hidden): its site may be claimed again in the window, so a revisit shows the identical patch */
  retire(p) { this.plan.release(p.site); p.deactivate(); }
  rate(id, ctx) { const sp = SP[id]; return (sp.act ? sp.act[ctx.phase] ?? 1 : 1) * spawnMul(sp, 'mangroveShore'); }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1); this.now += dt; this.phase = ctx.phase;
    const now = this.now, rb = 3 + Math.pow(sub.speed, 1.4) * 3.2, nz = stealth.noise;
    for (const p of this.patches) {
      if (!p.active) continue;
      const dc = hyp2(p.cx - sub.pos.x, p.cz - sub.pos.z);
      if (dc > WAKE) { this.retire(p); continue; }
      if (dc - p.rad > p.cfg.act) continue;
      p.tick(dt, now, sub, dc, rb * p.cfg.sens * nz, ctx);
    }
    this.acc += dt;
    if (this.acc < 0.5) return;
    const step = this.acc, plan = this.plan; this.acc = 0;
    for (const id of IDS) {
      this.retry[id] -= step;
      if (this.retry[id] > 0 || this.live(id) >= CFG[id].target) continue;
      const rate = this.rate(id, ctx);
      if (!(rate > 0)) continue;
      const hit = this.findSite(id, sub, rate);
      if (!hit) continue;
      const { site, isl } = hit; plan.use(site);
      if (!this.spawn(id, isl, site.x, site.z, plan.rngOf(site).int(CFG[id].count[0], CFG[id].count[1]), site)) { plan.release(site); if (this.bad.size > 300) this.bad.clear(); this.bad.add(site.sid); this.retry[id] = 0.5; }   // (a site that cannot hold a patch is skipped for the rest of its window)
    }
  }
  crowded(id, x, z, r) { for (const p of this.patches) if (p.active && p.id === id && hyp2(p.cx - x, p.cz - z) < r) return true; return false; }
  /**
   * The next site of kind `id` to build: every site of a mangrove island has its own stable roll per window (plan.entity, island id and site number); of the admitted ones within RANGE of the sub on built ground and clear of the other
   * patches of the kind, the one with the lowest roll. null when there is none; the site carries the place in x, z (and `isl` the island record).
   */
  findSite(id, sub, rate) {
    const f = this.field, plan = this.plan, sx = sub.pos.x, sz = sub.pos.z, kind = KINDS[id].site, def = this.defs[id];
    let best = null, bx = 0, bz = 0, bi = null;
    for (const isl of islandsNear(f, sx, sz, RANGE + 150, ['mangrove'])) {
      if (hyp2(isl.x - sx, isl.z - sz) - (isl.rf || isl.r || 80) > RANGE) continue;
      const st = siteList(f, isl, kind, 140), s = st.s;
      for (let q = 0; q < s.length; q += 2) {
        const x = s[q], z = s[q + 1], d = hyp2(x - sx, z - sz);
        if (d > RANGE || d < 8) continue;
        const e = plan.entity(def, isl.id | 0, q >> 1);
        if (this.bad.has(e.sid) || !plan.admit(e, rate, climateMul(id, x, z)) || (best && e.u >= best.u) || this.crowded(id, x, z, 14) || !chunksLoaded(this.game, x, z, 12)) continue;
        best = e; bx = x; bz = z; bi = isl;
      }
    }
    if (best) { best.x = bx; best.z = bz; return { site: best, isl: bi }; }
    return null;
  }
  /** build a patch of kind `id` at (x, z) for `site` (a plan site or a debug site): a free patch, else recycle the farthest one of the kind (a recycled patch's site stays consumed); the patch draws from the site's stream from now on */
  spawn(id, isl, x, z, n, site) {
    const sp = this.game.sub.pos, far = (q) => hyp2(q.cx - sp.x, q.cz - sp.z);
    let p = null; for (const q of this.patches) if (q.id === id && (!p || (!q.active && p.active) || (q.active === p.active && far(q) > far(p)))) p = q;
    if (p.active) p.deactivate();
    p.rng = this.plan.rngOf(site); p.site = site; p.sid = site.sid; p.dbg = !site.def;
    if (p.spawn(this.field, isl, x, z, n, this.phase)) return p;
    p.site = null; return null;
  }
  /**
   * Every animal that is out and in view, with `info` for the stars: mudskippers { skip: in the air, sail: the dorsal fin up, ashore }, fiddler crabs { wave: the big claw up in its wave, fold: the claws pulled in, ashore },
   * Cassiopea { above: the camera looks down on it from the water above, relaxed: the arms not curled in }. Only the photo scorer (which provides emit.cam) sees them.
   */
  sightings(emit) {
    const cam = emit.cam; if (!cam) return;
    for (const p of this.patches) {
      if (!p.active) continue;
      const c = p.cfg, sp = p.sp;
      if (Math.hypot(p.cx - cam.x, p.cy - cam.y, p.cz - cam.z) - p.rad > c.maxDist || emit.occluded(p.cx, p.cy + 0.3, p.cz)) continue;
      for (let i = 0; i < p.n; i++) {
        let info;
        if (p.id === 'mudskipper') { if (p.st[i] === SWIM) continue; info = { skip: p.air[i] > 0.05 * p.size[i], sail: p.disp[i] > 0.7 && p.st[i] !== HOP && p.st[i] !== FLEE, ashore: true }; }
        else if (p.id === 'fiddlercrab') { if (p.hide[i] > 0.5 || p.st[i] === AWAY) continue; info = { wave: p.male[i] === 1 && p.wamp[i] > 0.7 && waveLift(p.wph[i]) > 0.6, fold: p.fold[i] > 0.6, ashore: true }; }
        else { const up = cam.y - p.py[i], hd = hyp2(cam.x - p.px[i], cam.z - p.pz[i]); info = { above: up > 0.5 && hd < 1.4 * up, relaxed: p.react[i] < 0.15 }; }
        emit(sp, 'big', p.len[i], p.px[i], p.py[i], p.pz[i], { maxDist: c.maxDist, minFrac: c.minFrac, checked: true, info });
      }
    }
  }
  hideAll() { for (const p of this.patches) if (p.active) this.retire(p); }
  /** Test / debug helper: the site positions ([x, z, ...] per mangrove island within 500 m of the sub) of a kind: 'mudskipper', 'fiddlercrab' or 'cassiopea' */
  sitesNear(kind = 'mudskipper', sub = this.game.sub) {
    const out = [];
    for (const isl of islandsNear(this.field, sub.pos.x, sub.pos.z, 500, ['mangrove'])) out.push({ id: isl.id, s: siteList(this.field, isl, KINDS[kind].site).s.slice() });
    return out;
  }
  /**
   * Test / debug helper (window.__game.mangroveShore.spawnNear): put a patch of `kind` (mudskipper, fiddlercrab, cassiopea) on the site of a mangrove island nearest to the point `dist` metres from the sub, `yawOff` radians off its
   * heading, on built ground (whatever the dice and the time of day say). Returns the patch (patch.hold({ ... }) freezes the animals in a pose) or null.
   */
  spawnNear(kind = 'mudskipper', dist = 12, yawOff = 0, sub = this.game.sub, n) {
    const f = this.field, sx = sub.pos.x, sz = sub.pos.z, head = Math.atan2(sub.fwd.x, sub.fwd.z) + yawOff, tx = sx + Math.sin(head) * dist, tz = sz + Math.cos(head) * dist, site = this.plan.debugSite(tx, tz), cfg = CFG[kind];
    const cand = [];
    for (const isl of islandsNear(f, sx, sz, 500, ['mangrove'])) { const s = siteList(f, isl, KINDS[kind].site).s; for (let q = 0; q < s.length; q += 2) cand.push([hyp2(s[q] - tx, s[q + 1] - tz), s[q], s[q + 1], isl]); }
    cand.sort((a, b) => a[0] - b[0]);
    for (const c of cand) {
      if (!chunksLoaded(this.game, c[1], c[2], 12)) continue;
      site.x = c[1]; site.z = c[2];
      const p = this.spawn(kind, c[3], c[1], c[2], n || site.rng.int(cfg.count[0], cfg.count[1]), site); if (p) return p;
    }
    return null;
  }
}

// Encyclopedia 3D view: the rest pose, tinted with the in-sea brightness gain
for (const id of IDS) registerModel(id, { geometry: () => staticGeometry(id), tint: new THREE.Color().setScalar(CFG[id].gain), kind: 'single' });

export const mangroveShore = new MangroveShoreGroup();
export default { name: 'mangroveShore', init(game) { mangroveShore.init(game); game.mangroveShore = mangroveShore; } };
