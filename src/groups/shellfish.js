import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm, stealth } from '../fauna.js';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { SHELLFISH_SHEETS } from '../data/shellfish-sheets.js';
import { SPECS, baseGeometry, staticGeometry } from '../models/shellfish.js';
import { registerModel } from '../models/registry.js';
import { DEFER } from '../spawnplan.js';

/**
 * Bivalves of the seabed (the "shellfish" fauna group): Pacific oyster, giant clam, hard clam, black-lip pearl oyster. Static animals that open and close.
 *   oyster       banks of 12-40 rough oysters on rock and reef, 2-30 m; they gape a little, clap shut when the sub is close or loud, one now and then on its own
 *   giantclam    solitary, 0.6-1.1 m, on reef and rock, 2-20 m; a slowly pulsing blue-green-violet mantle between wavy lips; closes partly (never fully) as the sub comes near
 *   hardclam     small, half buried in sand, 2-40 m, alone or in loose groups of 3-8; the siphon is out while it is calm, the shell shuts and the siphon is pulled in when something comes close
 *   pearloyster  RARE, solitary or in pairs on reef and rock edges, 4-40 m; dark shell, silvery-green nacre inside, a pearl in about half of them (decided at spawn). A loud sub makes it SNAP SHUT
 *                (alarm(): speed, boost and propeller noise through stealth.noise); it stays shut for 20-40 s. A slow approach keeps it open.
 * One InstancedMesh per patch (a bank, a group, a clam), one shared geometry and one shared material per species. A shell never moves: its ground and its pose are fixed at spawn, nothing probes the
 * terrain afterwards. The valves open in the vertex shader (instance attribute aI = gape, pearl flag, phase; see src/models/shellfish.js); the CPU only touches a patch whose sub is near
 * enough to matter or whose shells are still moving. A patch is recycled when the sub is 170 m away.
 * Photo hook: sightings() reports every shell with `info` ({ open, pearl, bank }); the pearl oyster's price depends on it (species.gape, src/photo.js).
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

// ───────────────────────────── species ─────────────────────────────
// gape: photo price multipliers of the pearl oyster (src/photo.js): shut x0.4; open and filling >= minFrac of the frame: x1.8, with the pearl in view x3
export const SHELLFISH = [
  { id: 'oyster', name: 'Pacific oyster', cls: 'shellfish', min: 2, max: 50, value: 12, weight: 3 },
  { id: 'giantclam', name: 'Giant clam', cls: 'shellfish', min: 2, max: 40, value: 90, weight: 1.2 },
  { id: 'hardclam', name: 'Hard clam', cls: 'shellfish', min: 2, max: 70, value: 10, weight: 3 },
  { id: 'pearloyster', name: 'Black-lip pearl oyster', cls: 'shellfish', min: 4, max: 60, value: 220, weight: 0.6, rare: true, gape: { closed: 0.4, open: 1.8, pearl: 3, minFrac: 0.08 } },
];
registerSpecies(SHELLFISH);
registerSheets(SHELLFISH_SHEETS);
const SP = Object.fromEntries(SHELLFISH.map((s) => [s.id, s]));

// patches: pooled InstancedMeshes (cap shells each); target: how many live at once (a free-slot check before every claim); ring: where a planned site may be built (m from the sub, the plan definition's ring; larger shells are seen from farther);
// size: model scale; sens: alarm() sensitivity; thr: fright (0..1) that shuts it; rest: seconds it stays shut; base: resting gape (rad); rate: [close, open] speed (rad/s); twitch: a random shell shuts by itself every few seconds
const CFG = {
  oyster: { cap: 40, patches: 9, target: 8, ring: [25, 105], size: [2.1, 5.1], sens: 0.8, thr: 0.45, rest: [5, 12], base: [0.04, 0.2], rate: [6, 0.5], twitch: [3, 9], maxDist: 60, minFrac: 0.008, gain: 1.5 },
  giantclam: { cap: 1, patches: 6, target: 4, ring: [20, 80], size: [1.2, 2.2], sens: 1, base: [0.95, 1.1], rate: [0.9, 0.25], maxDist: 90, minFrac: 0.01, gain: 1.35, pulse: 0.012 },
  hardclam: { cap: 8, patches: 10, target: 8, ring: [12, 55], size: [2.6, 4.4], sens: 0.7, thr: 0.4, rest: [6, 14], base: [0.11, 0.14], rate: [4, 0.35], twitch: [6, 16], maxDist: 40, minFrac: 0.006, gain: 1.5 },
  pearloyster: { cap: 2, patches: 3, target: 2, ring: [25, 105], size: [2, 3], sens: 0.5, thr: 0.35, rest: [20, 40], base: [0.5, 0.7], rate: [9, 0.3], maxDist: 60, minFrac: 0.01, gain: 1.7, facing: true },
};
// Plan densities: candidate sites per km2 per 10-minute window at spawn multiplier 1, calibrated by simulation against the timer system this replaced (spawn counts of a cruising sub, see CONTRIBUTING.md). The ground filter
// throws most candidates away (shells sit only where the ground suits), so these are many times the standing patches per km2.
const DENS = { oyster: 494, giantclam: 371, hardclam: 494, pearloyster: 82 };

// ───────────────────────────── material ─────────────────────────────
const VERT_DECL = /* glsl */`
attribute vec3 aK;
attribute vec3 aI;
uniform float uSplit, uPulse, uSiphRef;
uniform vec3 uSiph;
varying vec3 vObj;
varying vec3 vK;
vec3 shRot(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, p.y * c + p.z * s, -p.y * s + p.z * c); }
float shAng() { return aK.x > 0.5 && aK.x < 1.5 ? aI.x * (1.0 - uSplit) : -aI.x * uSplit; }`;
// the valves turn about the x axis through the hinge (the model origin); mantle pulse before, siphon retraction (follows the gape) and pearl flag
const VERT_NORMAL = /* glsl */`
objectNormal = shRot(objectNormal, shAng());
#include <defaultnormal_vertex>`;
const VERT_BODY = /* glsl */`
{
  vObj = position; vK = aK;
  vec3 p = transformed;
  if (aK.y > 0.0 && uPulse > 0.0) p += normal * uPulse * aK.y * sin(uTime * 1.3 + aI.z + position.x * 9.0 + position.z * 7.0);
  if (aK.x > 1.5 && aK.x < 2.5) p = uSiph + (p - uSiph) * mix(0.12, 1.0, smoothstep(0.0, uSiphRef, aI.x));
  if (aK.x > 2.5) p *= aI.y;
  transformed = shRot(p, shAng());
}
#include <project_vertex>`;
const FRAG_DECL = /* glsl */`
uniform float uRingF, uRingA, uAsp, uL, uShim, uMan, uTime;
varying vec3 vObj;
varying vec3 vK;
float shH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float shN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(shH(i), shH(i + vec2(1.0, 0.0)), f.x), mix(shH(i + vec2(0.0, 1.0)), shH(i + vec2(1.0, 1.0)), f.x), f.y); }`;
// growth rings about the hinge (grooves darken the albedo), a coarse speckle on the outer shell, and a slow shimmer travelling over the mantle / nacre
const FRAG_BODY = /* glsl */`#include <color_fragment>
{
  float rho = length(vec2(vObj.x * uAsp, vObj.z)) / uL;
  float nz = shN(vObj.xz * (7.0 / uL));
  float g = 0.5 + 0.5 * sin(rho * uRingF + 3.0 * nz);
  float o = vK.z;
  diffuseColor.rgb *= 1.0 - uRingA * smoothstep(0.6, 0.95, g) * o;
  diffuseColor.rgb *= 1.0 - 0.25 * o + 0.35 * o * shN(vObj.xz * (45.0 / uL) + vObj.y * 20.0);
  float sh = 0.5 + 0.5 * sin(uTime * 0.9 + vObj.x * 34.0 / uL + vObj.z * 24.0 / uL + 5.0 * nz);
  diffuseColor.rgb *= 1.0 + uShim * vK.y * (sh - 0.35) + uMan * vK.y;
  float fr = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.0);
  if (vK.x > 2.5) diffuseColor.rgb += vec3(0.3, 0.36, 0.38) * fr + 0.08;
  else diffuseColor.rgb += vec3(0.32, 0.18, 0.4) * fr * vK.y * uShim;
}`;

function shellMaterial(id, cfg) {
  const P = SPECS[id], mat = makeCreatureMaterial({ amp: 0, freq: 1, wave: 1 }), u = mat.userData.u, base = mat.onBeforeCompile;
  Object.assign(u, {
    uSplit: { value: P.split }, uPulse: { value: cfg.pulse || 0 }, uSiphRef: { value: 0.1 }, uSiph: { value: new THREE.Vector3(-0.042, 0, 0.03) },
    uRingF: { value: P.ring[0] }, uRingA: { value: P.ring[1] }, uAsp: { value: P.ring[2] }, uL: { value: P.L }, uShim: { value: P.shim }, uMan: { value: id === 'giantclam' ? 0.7 : id === 'pearloyster' ? 0.12 : 0 },
  });
  mat.onBeforeCompile = (shader) => {
    base(shader);   // adds every uniform in `u`
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>' + VERT_DECL).replace('#include <defaultnormal_vertex>', VERT_NORMAL).replace('#include <project_vertex>', VERT_BODY);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>' + FRAG_DECL).replace('#include <color_fragment>', FRAG_BODY);
  };
  mat.customProgramCacheKey = () => 'shellfish';
  mat.color.setScalar(cfg.gain);
  return mat;
}

// ───────────────────────────── spawn sites ─────────────────────────────
const _b = {};
const UNSAFE = new Set(['cave', 'arch', 'wreck', 'vent', 'magma', 'volcano', 'trench', 'canyon']);
const slopeAt = (f, x, z, e = 1.2) => Math.hypot(f.heightAt(x + e, z) - f.heightAt(x - e, z), f.heightAt(x, z + e) - f.heightAt(x, z - e)) / (2 * e);
const edge = (v) => 1 - Math.abs(v - 0.45) / 0.45;   // 1 at the middle of a patch's rim, 0 inside or outside
/** how well the ground at (x, z) suits a kind, 0 = not at all (also 0 on steep, hot, flattened or landmark ground) */
const SUIT = {
  oyster(f, x, z) { const s = 0.25 + 0.75 * Math.max(f.rockAt(x, z), f.reefAt(x, z) * 0.9); return (f.rockAt(x, z) > 0.15 || f.reefAt(x, z) > 0.25) && slopeAt(f, x, z) < 0.9 ? s : 0; },
  giantclam(f, x, z) { const s = Math.max(f.reefAt(x, z), f.rockAt(x, z) * 0.8); return s > 0.2 && slopeAt(f, x, z) < 0.7 ? s : 0; },
  hardclam(f, x, z) { const s = 1 - Math.max(f.rockAt(x, z) * 1.5, f.reefAt(x, z) * 0.6) + 0.3 * (f.meadowAt ? f.meadowAt(x, z) : 0); return s > 0.45 && slopeAt(f, x, z) < 0.35 ? s : 0; },
  pearloyster(f, x, z) { const s = Math.max(edge(f.reefAt(x, z)), edge(f.rockAt(x, z))); return s > 0.3 && slopeAt(f, x, z) < 0.9 ? s : 0; },
};
/** a site for a kind: depth window of the species, suitable ground, outside landmark pads and hot spots */
function siteOk(f, id, x, z) {
  const sp = SP[id], d = -f.heightAt(x, z);
  if (d < sp.min + 0.3 || d > sp.max) return false;
  if (f.clearAt && f.clearAt(x, z)) return false;
  if (f.biomeAt) { const b = f.biomeAt(x, z, _b); if ((b.vent || 0) > 0.1 || (b.magma || 0) > 0.1 || (b.trench || 0) > 0.1) return false; }
  if (f.featuresNear) for (const ft of f.featuresNear(x, z, 4)) if (UNSAFE.has(ft.type)) return false;
  return SUIT[id](f, x, z) > 0;
}

// ───────────────────────────── a patch ─────────────────────────────
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(), _up = new THREE.Vector3(0, 1, 0), _nv = new THREE.Vector3(), _c = new THREE.Vector3();
/** orientation: the model's up (y) onto the ground normal, then yaw about it, then a lean (pitch about x, roll about z) */
function orient(out, nrm, yaw, pitch, roll) {
  out.setFromUnitVectors(_up, _nv.set(nrm[0], nrm[1], nrm[2]));
  return out.multiply(_q2.setFromEuler(_e.set(pitch, yaw, roll, 'YXZ')));
}

// per shell tint (multiplies the vertex colours): every shell a little different, the giant clam's mantle in one of four colour schemes
const _tc = new THREE.Color(), GIANT_TINT = [[1, 1, 1], [0.8, 1.1, 1.15], [1.15, 0.85, 1.2], [0.92, 1.12, 0.8]];
const TINT = {
  oyster: (r) => _tc.setRGB(r.R(0.8, 1.15), r.R(0.8, 1.12), r.R(0.78, 1.1)),
  giantclam: (r) => _tc.setRGB(...GIANT_TINT[r.int(0, 3)]),
  hardclam: (r) => _tc.setScalar(r.R(0.85, 1.1)),
  pearloyster: (r) => _tc.setScalar(r.R(0.85, 1.15)),
};
/** the valves and the hinge of a shell kind (model space, shut): every point that can come to rest on the ground */
const LOWPTS = {};
function lowPoints(id) {
  if (LOWPTS[id]) return LOWPTS[id];
  const g = baseGeometry(id), p = g.attributes.position, k = g.attributes.aK, out = [];
  for (let i = 0; i < p.count; i++) if (k.getX(i) < 1.5) out.push(p.getX(i), p.getY(i), p.getZ(i));
  return (LOWPTS[id] = new Float32Array(out));
}
class Patch {
  constructor(group, id) {
    this.group = group; this.id = id; this.cfg = CFG[id]; this.P = SPECS[id]; this.sp = SP[id];
    const base = baseGeometry(id), cap = this.cfg.cap, g = new THREE.BufferGeometry();
    g.setIndex(base.index); for (const k of ['position', 'normal', 'color', 'aK']) g.setAttribute(k, base.getAttribute(k));   // one set of vertex buffers for every patch of a species
    g.boundingSphere = base.boundingSphere;
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); this.attr.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aI', this.attr);
    this.mesh = new THREE.InstancedMesh(g, group.mats[id], cap);
    this.mesh.matrixAutoUpdate = false; this.mesh.visible = false; this.mesh.count = 0; group.scene.add(this.mesh);
    this.active = false; this.n = 0; this.cx = 0; this.cy = 0; this.cz = 0; this.rad = 1; this.busy = false; this.tw = 0; this.held = false;
    this.rng = null; this.site = null; this.sid = '';   // the plan's site and its stream, set by the group before the layout runs
    for (const k of ['px', 'py', 'pz', 'len', 'base', 'open', 'until', 'fs', 'pearl']) this[k] = new Float32Array(cap);
    this.nrm = new Float32Array(cap * 3); this.gax = new Float32Array(cap * 3); this.size = new Float32Array(cap);
    this.low = lowPoints(id);
  }
  /** how far (model units, straight up) the hinge must be above the ground plane (normal `n`, through the hinge) for the shell, posed by `q`, to just touch it; the layouts sink it a little from there */
  lift(q, n = UP) {
    const e = _m.makeRotationFromQuaternion(q).elements, a = e[0] * n[0] + e[1] * n[1] + e[2] * n[2], b = e[4] * n[0] + e[5] * n[1] + e[6] * n[2], c = e[8] * n[0] + e[9] * n[1] + e[10] * n[2], p = this.low; let m = 0;   // the normal in the model's frame
    for (let i = 0; i < p.length; i += 3) { const d = a * p[i] + b * p[i + 1] + c * p[i + 2]; if (d < m) m = d; }
    return -m / n[1];
  }
  deactivate() { this.active = false; this.mesh.visible = false; this.mesh.count = 0; this.n = 0; this.held = false; }
  /** put instance i (shell scale s) at the ground point (x, g, z), pose q; `sink` metres (before scaling) along the world up; the model's origin is the hinge */
  put(i, x, g, z, q, s, sink, base, pearl = 0) {
    const L = this.P.L;
    _m.compose(_p.set(x, g + sink * s, z), q, _s.setScalar(s)); this.mesh.setMatrixAt(i, _m);
    _c.set(0, 0, L * 0.5).applyMatrix4(_m);   // the middle of the shell (reported to the photo scorer, scared by alarm())
    this.px[i] = _c.x; this.py[i] = _c.y; this.pz[i] = _c.z; this.len[i] = L * s; this.size[i] = s;
    _nv.set(0, 1, 0).applyQuaternion(q); this.nrm[i * 3] = _nv.x; this.nrm[i * 3 + 1] = _nv.y; this.nrm[i * 3 + 2] = _nv.z;   // the model's y (the lower valve's inner face) and
    _nv.set(0, 0, 1).applyQuaternion(q); this.gax[i * 3] = _nv.x; this.gax[i * 3 + 1] = _nv.y; this.gax[i * 3 + 2] = _nv.z;   // z (the direction the gape opens) in the world
    this.mesh.setColorAt(i, TINT[this.id](this.rng));
    this.base[i] = base; this.open[i] = base; this.until[i] = 0; this.fs[i] = 0; this.pearl[i] = pearl;
    this.attr.array[i * 3] = base; this.attr.array[i * 3 + 1] = pearl; this.attr.array[i * 3 + 2] = this.rng.R(0, 6.283);
  }
  /** finish a spawn with n shells placed: bounds, centre, uploads */
  commit(n, now) {
    this.n = n; this.mesh.count = n; this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true; this.attr.needsUpdate = true; this.mesh.boundingSphere = null; this.mesh.computeBoundingSphere();
    let sx = 0, sy = 0, sz = 0; for (let i = 0; i < n; i++) { sx += this.px[i]; sy += this.py[i]; sz += this.pz[i]; }
    this.cx = sx / n; this.cy = sy / n; this.cz = sz / n;
    let r = 0; for (let i = 0; i < n; i++) r = Math.max(r, Math.hypot(this.px[i] - this.cx, this.pz[i] - this.cz) + this.len[i] * 0.6);
    this.rad = r; this.active = true; this.mesh.visible = true; this.busy = false; this.held = false; this.tw = this.rng.R(1, 5); this.t0 = now;
  }
  /** one step; `reach` is how far the sub is noticed (m, already times this kind's sensitivity) */
  tick(dt, now, sub, dc, reach) {
    const c = this.cfg, n = this.n, R = this.rng.R;
    if (this.held) return;
    if (c.twitch && dc < 45) {   // a shell shuts for a moment on its own
      this.tw -= dt;
      if (this.tw <= 0) { this.tw = R(c.twitch[0], c.twitch[1]); const i = this.rng.int(0, n - 1); if (this.until[i] <= now) { this.until[i] = now + R(0.8, 2.5); this.busy = true; } }
    }
    if (!this.busy && dc - this.rad > reach + 0.5) return;   // nothing near, nothing moving: no work at all
    const a = this.attr.array; let dirty = false, busy = false, giant = this.id === 'giantclam';
    for (let i = 0; i < n; i++) {
      const f = alarm(sub, this.px[i], this.py[i], this.pz[i], c.sens);
      let target;
      if (giant) {   // never closes fully: a calm approach narrows the gape, a rush more
        this.fs[i] += (f - this.fs[i]) * (1 - Math.exp(-dt * (f > this.fs[i] ? 4 : 0.4)));
        target = this.base[i] * (1 - 0.7 * smooth(0.1, 0.7, this.fs[i]));
      } else {
        if (f > c.thr && this.until[i] <= now) this.until[i] = now + R(c.rest[0], c.rest[1]);   // SNAP; one frightened closing per rest period
        target = this.until[i] > now ? 0 : this.base[i];
        if (this.until[i] > now) busy = true;
      }
      const d = target - this.open[i];
      if (d !== 0) {
        const step = (d < 0 ? c.rate[0] : c.rate[1]) * dt;
        this.open[i] += Math.abs(d) <= step ? d : Math.sign(d) * step;
        a[i * 3] = this.open[i]; dirty = true;
        if (Math.abs(target - this.open[i]) > 1e-3) busy = true;
      }
      if (giant && this.fs[i] > 0.01) busy = true;
    }
    if (dirty) this.attr.needsUpdate = true;
    this.busy = busy;
  }
  /** test helper: freeze the shells at gape `v` (rad); hold(null) lets them behave again */
  hold(v) {
    if (v === null) { this.held = false; return this; }
    this.held = true; for (let i = 0; i < this.n; i++) { this.open[i] = v; this.attr.array[i * 3] = v; this.until[i] = 0; } this.attr.needsUpdate = true; return this;
  }
}

// ───────────────────────────── layouts (what a spawn puts where) ─────────────────────────────
const STEP = 1.6;   // terrain.js builds the ground as a 1.6 m grid of field.heightAt, every quad split along its b-c diagonal
const UP = [0, 1, 0], _gn = [0, 1, 0];
/** the height of the ground MESH at (x, z) (a shell must sit on what is drawn, not on the smooth field); its face normal is left in _gn */
function groundAt(f, x, z) {
  const gx = x / STEP, gz = z / STEP, i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j, x0 = i * STEP, z0 = j * STEP;
  const ha = f.heightAt(x0, z0), hb = f.heightAt(x0 + STEP, z0), hc = f.heightAt(x0, z0 + STEP);
  let h, dx, dz;
  if (fx + fz <= 1) { dx = hb - ha; dz = hc - ha; h = ha + dx * fx + dz * fz; }
  else { const hd = f.heightAt(x0 + STEP, z0 + STEP); dx = hd - hc; dz = hd - hb; h = hd + (hc - hd) * (1 - fx) + (hb - hd) * (1 - fz); }
  const l = Math.hypot(dx, STEP, dz); _gn[0] = -dx / l; _gn[1] = STEP / l; _gn[2] = -dz / l;
  return h;
}
const LAYOUT = {
  /** 12-40 oysters heaped in a disc, the middle piled higher, leaning every way (none inside a boulder) */
  oyster(patch, f, x, z, n, now) {
    const cfg = patch.cfg, R = patch.rng.R, K = sizeMul(patch.sp), G = cfg.size[0] * K / 0.7, Rb = (0.1 + 0.07 * Math.sqrt(n)) * G, q = new THREE.Quaternion(); let k = 0;
    for (let i = 0; i < n; i++) {
      const r = Rb * Math.sqrt((i + R(0.1, 0.9)) / n), a = i * 2.39996 + R(-0.5, 0.5), ix = x + Math.sin(a) * r, iz = z + Math.cos(a) * r, s = R(cfg.size[0], cfg.size[1]) * K;
      if (patch.group.blocked(ix, iz, 0.25 * G)) continue;
      const pile = 0.12 * G * Math.pow(1 - r / Rb, 1.4), g = groundAt(f, ix, iz);
      orient(q, _gn, R(0, 6.283), -R(0.05, 1.25), R(-0.6, 0.6));
      patch.put(k++, ix, g + pile, iz, q, s, patch.lift(q, _gn) - patch.P.Hl * R(0.1, 0.3), R(cfg.base[0], cfg.base[1]));   // resting on the ground, the hinge edge a little sunk
    }
    if (k < 6) return false;
    patch.commit(k, now); return true;
  },
  /** one giant clam, hinge down in the ground, the valves a V that opens upward */
  giantclam(patch, f, x, z, n, now) {
    const cfg = patch.cfg, R = patch.rng.R, q = new THREE.Quaternion(), s = R(cfg.size[0], cfg.size[1]) * sizeMul(patch.sp);
    if (patch.group.blocked(x, z, s * 0.6)) return false;
    const g = groundAt(f, x, z);
    orient(q, _gn, R(0, 6.283), -Math.PI / 2 + R(-0.12, 0.12), R(-0.1, 0.1));
    patch.put(0, x, g, z, q, s, patch.lift(q, _gn) - 0.04, R(cfg.base[0], cfg.base[1]));   // the hinge a hand deep in the ground
    patch.commit(1, now); return true;
  },
  /** 1 or 3-8 hard clams standing in the sand, hinge up, siphons out toward the side */
  hardclam(patch, f, x, z, n, now) {
    const cfg = patch.cfg, R = patch.rng.R, K = sizeMul(patch.sp), G = cfg.size[0] * K / 0.75, q = new THREE.Quaternion(), spread = n > 1 ? (0.7 + 0.3 * n) * (1 + 0.45 * (G - 1)) : 0; let k = 0;
    for (let i = 0; i < n; i++) {
      const r = n > 1 ? spread * Math.sqrt(R(0.05, 1)) : 0, a = R(0, 6.283), ix = x + Math.sin(a) * r, iz = z + Math.cos(a) * r, s = R(cfg.size[0], cfg.size[1]) * K;
      if (patch.group.blocked(ix, iz, 0.15 * G)) continue;
      const g = groundAt(f, ix, iz);
      orient(q, [0, 1, 0], R(0, 6.283), Math.PI / 2 + R(-0.25, 0.25), R(-0.3, 0.3));
      patch.put(k++, ix, g, iz, q, s, patch.lift(q) - patch.P.L * 0.33, R(cfg.base[0], cfg.base[1]));   // standing in the sand, a third of the shell buried
    }
    if (!k) return false;
    patch.commit(k, now); return true;
  },
  /** one pearl oyster or a pair, lying on the rock edge, the gape tilted up toward the viewer; about half hold a pearl */
  pearloyster(patch, f, x, z, n, now) {
    const cfg = patch.cfg, R = patch.rng.R, K = sizeMul(patch.sp), G = cfg.size[0] * K / 0.8, q = new THREE.Quaternion(), yaw0 = R(0, 6.283); let k = 0;
    for (let i = 0; i < n; i++) {
      const a = yaw0 + i * 2.4 + R(-0.5, 0.5), r = i ? R(0.45, 0.8) * G : 0, ix = x + Math.sin(a) * r, iz = z + Math.cos(a) * r, s = R(cfg.size[0], cfg.size[1]) * K;
      if (patch.group.blocked(ix, iz, 0.3 * G)) continue;
      const g = groundAt(f, ix, iz);
      orient(q, _gn, R(0, 6.283), -R(0.25, 0.7), R(-0.2, 0.2));
      patch.put(k++, ix, g, iz, q, s, patch.lift(q, _gn) - patch.P.Hl * 0.2, R(cfg.base[0], cfg.base[1]), patch.rng() < 0.5 ? 1 : 0);   // resting on the rock, the hinge edge a little sunk
    }
    if (!k) return false;
    patch.commit(k, now); return true;
  },
};
const COUNT = {
  oyster: (r) => r.int(12, 40), giantclam: () => 1, hardclam: (r) => (r() < 0.4 ? 1 : r.int(3, 8)), pearloyster: (r) => (r() < 0.4 ? 2 : 1),
};
/** patch footprint radius used to keep a spawn out of the sub's way */
const FOOT = { oyster: (n) => 0.1 + 0.07 * Math.sqrt(n) + 0.15, giantclam: () => 0.7, hardclam: (n) => (n > 1 ? 0.7 + 0.3 * n : 0.1), pearloyster: (n) => (n > 1 ? 1.0 : 0.2) };

// ───────────────────────────── the group ─────────────────────────────
class ShellfishGroup {
  constructor() { this.id = 'shellfish'; this.patches = []; this.mats = {}; this.defs = {}; this.plan = null; this.retry = {}; this.acc = 0; this.now = 0; this.field = null; this.game = null; this.scene = null; }
  init(game) {
    this.game = game; this.field = game.field; this.scene = game.scene; const plan = this.plan = game.fauna.plan;
    for (const id of Object.keys(CFG)) {
      this.mats[id] = shellMaterial(id, CFG[id]);
      for (let i = 0; i < CFG[id].patches; i++) this.patches.push(new Patch(this, id));
      this.retry[id] = 0;
      this.defs[id] = plan.define('shellfish.' + id, { dens: DENS[id], minD: CFG[id].ring[0], maxD: CFG[id].ring[1], test: (s, r, f, g) => g.testSite(id, s, f), species: () => id, clim: id });
    }
    game.fauna.addGroup(this);
  }
  live(id) { let k = 0; for (const p of this.patches) if (p.active && p.id === id) k++; return k; }
  /** a patch is switched off by distance (or hidden): its site may be claimed again in the window, so a revisit shows the identical bank */
  retire(p) { this.plan.release(p.site); p.deactivate(); }
  update(dt, sub) {
    dt = Math.min(dt, 0.1); this.now += dt;
    const now = this.now, rb = 3 + Math.pow(sub.speed, 1.4) * 3.2, nz = stealth.noise;
    for (const p of this.patches) {
      if (!p.active) continue;
      const dc = Math.hypot(p.cx - sub.pos.x, p.cz - sub.pos.z);
      if (dc > 170) { this.retire(p); continue; }
      p.tick(dt, now, sub, dc, rb * p.cfg.sens * nz);
    }
    this.acc += dt;
    if (this.acc < 0.5) return;
    const step = this.acc, plan = this.plan; this.acc = 0;
    for (const id of Object.keys(CFG)) {
      this.retry[id] -= step;   // a site whose patch could not be built waits a moment before the next claim (it comes back identical, so asking again at once would only repeat the build)
      if (this.retry[id] > 0 || this.live(id) >= CFG[id].target) continue;
      const site = plan.claim(this.defs[id], sub, spawnMul(SP[id], 'shellfish'), this.field, this);
      if (!site) continue;
      if (!this.spawn(id, site.x, site.z, COUNT[id](site.rng), site)) { plan.release(site); this.retry[id] = 2; }
    }
  }
  /**
   * The plan's test of a site of kind `id`, once per site: the terrain under it is built (else not decidable yet), no live patch within 14 m (one that is alive stays while the sub is near, so the site would stay
   * crowded: it is dropped for the window), then the depth window, ground and hot-spot filters. Small shells and giant clams are planned nearer (their ring) than banks: they are only seen within a few tens of metres.
   */
  testSite(id, s, f) {
    if (!this.loaded(s.x, s.z)) return DEFER;
    return !this.crowded(s.x, s.z, 14) && siteOk(f, id, s.x, s.z);
  }
  crowded(x, z, r) { for (const p of this.patches) if (p.active && Math.hypot(p.cx - x, p.cz - z) < r) return true; return false; }
  /** build a patch at (x, z) for `site` (a plan site or a debug site): a free patch, else recycle the farthest one of the kind (a recycled patch's site stays consumed); the patch draws from the site's stream from now on */
  spawn(id, x, z, n, site) {
    const sp = this.game.sub.pos, far = (q) => Math.hypot(q.cx - sp.x, q.cz - sp.z);
    let p = null; for (const q of this.patches) if (q.id === id && (!p || (!q.active && p.active) || (q.active === p.active && far(q) > far(p)))) p = q;
    if (p.active) p.deactivate();
    p.rng = this.plan.rngOf(site); p.site = site; p.sid = site.sid;
    if (LAYOUT[id](p, this.field, x, z, n, this.now)) return p;
    p.site = null; return null;
  }
  /** is (x, z) inside a boulder of the terrain's decor (terrain.js keeps those as colliders [x, y, z, r, k]; a shell may not sit in or on one)? */
  blocked(x, z, pad) {
    const t = this.game.terrain, cx = Math.floor(x / 64), cz = Math.floor(z / 64);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const ch = t.chunks.get(t.key(cx + dx, cz + dz)); if (!ch) continue;
      const c = ch.colliders;
      for (let i = 0; i < c.length; i += 5) { const r = c[i + 3] * 1.25 + pad; if ((c[i] - x) ** 2 + (c[i + 2] - z) ** 2 < r * r) return true; }
    }
    return false;
  }
  /** the terrain under (x, z) is built (a shell on unbuilt ground would float in the void once it is) */
  loaded(x, z) { const t = this.game.terrain; return t.chunks.has(t.key(Math.floor(x / 64), Math.floor(z / 64))); }
  /** sphere collision of the giant clam (the only shell big enough to bump into); a bump shuts it a little */
  collide(pos, vel, radius) {
    let best = 0;
    for (const p of this.patches) {
      if (!p.active || p.id !== 'giantclam' || Math.abs(pos.x - p.cx) > 2.5 || Math.abs(pos.z - p.cz) > 2.5) continue;
      const r = 0.38 * p.size[0] + radius, ox = pos.x - p.px[0], oy = pos.y - p.py[0], oz = pos.z - p.pz[0], d2 = ox * ox + oy * oy + oz * oz;
      if (d2 >= r * r) continue;
      const d = Math.sqrt(d2) || 1e-4, nx = ox / d, ny = oy / d, nz = oz / d;
      pos.x = p.px[0] + nx * r; pos.y = p.py[0] + ny * r; pos.z = p.pz[0] + nz * r;
      const vn = vel.x * nx + vel.y * ny + vel.z * nz;
      if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; best = Math.max(best, -vn); p.fs[0] = Math.max(p.fs[0], 0.7); p.busy = true; }
    }
    return best;
  }
  /**
   * Every live shell in view, with `info` for the price and the stars: oyster { bank: shells in its bank }, hard clam { open: siphon out }, pearl oyster { open (gape >= 0.3 rad and the camera can look into it), pearl (also in line of sight) }.
   * Only the photo scorer (which provides emit.cam) sees them: shells are too small and too many for the sonar.
   */
  sightings(emit) {
    const cam = emit.cam; if (!cam) return;
    for (const p of this.patches) {
      if (!p.active) continue;
      const c = p.cfg, sp = p.sp;
      if (Math.hypot(p.cx - cam.x, p.cy - cam.y, p.cz - cam.z) - p.rad > c.maxDist || emit.occluded(p.cx, p.cy + 0.3, p.cz)) continue;
      for (let i = 0; i < p.n; i++) {
        let info;
        if (p.id === 'oyster') info = { bank: p.n };
        else if (p.id === 'hardclam') info = { open: p.open[i] > 0.05 };
        else if (p.id === 'pearloyster') {
          const dx = cam.x - p.px[i], dy = cam.y - p.py[i], dz = cam.z - p.pz[i];
          // the camera's angle in the plane across the hinge, from the lower valve (0) toward the upper valve (the gape o): the pearl lies on the lower valve and shows from just below the upper
          // valve's rim down to the lower valve's own plane; from farther above the raised upper valve covers it, from behind or below the shell looks shut
          const phi = Math.atan2(dx * p.nrm[i * 3] + dy * p.nrm[i * 3 + 1] + dz * p.nrm[i * 3 + 2], dx * p.gax[i * 3] + dy * p.gax[i * 3 + 1] + dz * p.gax[i * 3 + 2]), o = p.open[i];
          const open = o >= 0.3 && phi > -0.3 && phi < o + 0.5;
          info = { open, pearl: open && p.pearl[i] > 0.5 && phi > 0 && phi < o + 0.15 };
        }
        emit(sp, 'big', p.len[i], p.px[i], p.py[i], p.pz[i], { maxDist: c.maxDist, minFrac: c.minFrac, checked: true, info });
      }
    }
  }
  hideAll() { for (const p of this.patches) if (p.active) this.retire(p); }
  /**
   * Test / debug helper (window.__game.shellfish.spawnNear): put a patch of species `id` (n shells: banks 12-40, hard clams 1-8, pearl oysters 1-2) `dist` metres from the sub, `yawOff` radians off its heading,
   * on ground that is inside the depth window (the ground need not suit the species). Never closer than the sub's collision radius plus the patch. Returns the patch (patch.hold(gape) freezes the shells), or null.
   */
  spawnNear(id, dist = 8, n, yawOff = 0, sub = this.game.sub) {
    const f = this.field, sp = SP[id], site = this.plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R, count = n || COUNT[id](site.rng), head = Math.atan2(sub.fwd.x, sub.fwd.z), min = (sub.radius ?? 0.9) + FOOT[id](count) * sizeMul(sp) + 1.5;
    for (let k = 0; k < 40; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = Math.max(min, dist) + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, depth = -f.heightAt(x, z);
      if (depth >= sp.min + 0.3 && depth <= sp.max) { site.x = x; site.z = z; const p = this.spawn(id, x, z, count, site); if (p) return p; }
    }
    return null;
  }
}

// Encyclopedia 3D view: the shell opened, tinted with the in-sea brightness gain
for (const id of Object.keys(CFG)) registerModel(id, { geometry: () => staticGeometry(id), tint: new THREE.Color().setScalar(CFG[id].gain), kind: 'single' });

export const shellfish = new ShellfishGroup();
export default { name: 'shellfish', init(game) { shellfish.init(game); game.shellfish = shellfish; } };
