/**
 * Ripples on the sea surface: expanding rings that the Surface shader (effects.js) turns into vertex displacement and normals.
 * A ring is a short wave packet that runs outward from (x, z): radius R = r0 + cg * age, crests move twice as fast as the packet (deep water), the amplitude
 * falls with the age and as 1 / sqrt(R). The list lives in two uniform arrays (`uRipA` = x, z, t0, amp; `uRipB` = r0, life, k, cg), so after `add` there is no CPU
 * work: the age is computed in the shader from `shared.uTime`. Allocation free; `NR` rings at most (the oldest is replaced).
 *
 * `ripples.add(x, z, strength, radius?)` is the API for everyone (strength 0..1.5, a hull landing is 1; radius = how far the ring reaches in m).
 * The displacement is capped at 5 cm (`MAX_AMP`), so `sea.waterline` (buoyancy, medium test) is left alone: the surface the sub floats on and the surface that is drawn
 * differ by at most that much from ripples. The bow bulge of a moving hull (`hull`, written by features/wake.js) is the one exception: up to 8 cm for the big hull,
 * scaled with its radius, drawn only (documented in CONTRIBUTING.md); the hull samples keep using `sea.waterline`.
 *
 * The fine patch's coarse heights come from a small CPU table (`fillTable`, 9 x 9 lattice points, `uTab`), so its vertex stage only interpolates and adds the rings.
 *
 * GLSL (`RIPPLE_GLSL`, after WAVES_GLSL): `ripples(p, g)` height + gradient of the rings, `hullBump(p, g)` the bow bulge, `coarseH(p)` the height of the coarse surface plane's
 * triangles at p (the fine patch and the wake ribbons ride on it, so they have no seams), `surfaceY(p)` = coarse height + windowed ripples + bulge (what is drawn), `rippleG(p, d)`
 * the gradient only, faded with the distance d to the camera (the fragment stage).
 */
import * as THREE from 'three';
import { shared } from './materials.js';
import { sea } from './sea.js';
import { registerSetting } from './settings.js';

export const NR = 32;
export const MAX_AMP = 0.05;
let K = 1;
registerSetting({ id: 'surface.ripples', group: 'Surface', label: 'Ripples around the hull and from splashes (x of the default; 0 = none)', type: 'number', min: 0, max: 3, step: 0.1, value: 1, apply: (v) => { K = v; } });

/** the ring store (a ring buffer, SA = x, z, t0, amp · SB = r0, life, k, cg) and, in A / B, the live rings packed to the front for the shaders (see `update`) */
const SA = new Float32Array(NR * 4), SB = new Float32Array(NR * 4), A = new Float32Array(NR * 4), B = new Float32Array(NR * 4);
for (let i = 0; i < NR; i++) { SA[i * 4 + 2] = -1e6; SB[i * 4 + 1] = 1; SB[i * 4 + 2] = 8; }
/** the bow bulge of up to two hulls: hull.a = (x, z, hx, hz) per hull, hull.b = (half length, half width, amplitude, 0); amplitude 0 = none */
export const hull = { a: new Float32Array(8), b: new Float32Array(8) };
for (let i = 0; i < 2; i++) { hull.a[i * 4 + 2] = 0; hull.a[i * 4 + 3] = 1; hull.b[i * 4] = 1; hull.b[i * 4 + 1] = 0.5; }

/** uniforms of the Surface (effects.js) and the wake ribbons (features/wake.js): the same objects everywhere. uHole = (x, z, half size, on): the fine patch around the sub */
/** TAB: the coarse plane's heights at the (TAB x TAB) lattice points under the fine patch, computed on the CPU (`fillTable`) so the patch's vertex stage does not evaluate the waves itself */
export const TAB = 9;
export const rippleU = {
  uRipA: { value: A }, uRipB: { value: B }, uRipC: { value: new THREE.Vector4() },
  uHullA: { value: hull.a }, uHullB: { value: hull.b }, uHole: { value: new THREE.Vector4() }, uCell: { value: 700 / 220 },
  uTab: { value: new Float32Array(Math.ceil(TAB * TAB / 4) * 4) }, uTabO: { value: new THREE.Vector4() },
};

let head = 0, live = 0;
const _c = rippleU.uRipC.value;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export const ripples = {
  /** one ring: amp (m, capped at MAX_AMP), start radius r0, life s, wavelength m, group speed cg m/s */
  ring(x, z, amp, r0, life, lambda, cg) {
    if (K <= 0) return;
    const i = head; head = (head + 1) % NR; const a = i * 4;
    SA[a] = x; SA[a + 1] = z; SA[a + 2] = shared.uTime.value; SA[a + 3] = Math.min(MAX_AMP, amp * K);
    SB[a] = r0; SB[a + 1] = life; SB[a + 2] = 6.2832 / lambda; SB[a + 3] = cg;
  },
  /** a ring at (x, z): strength 0..1.5 (1 = a hull landing; the amplitude tops out at 5 cm, bigger values reach farther and last longer), radius = how far it reaches in m */
  add(x, z, strength = 1, radius) {
    const s = clamp(strength, 0, 1.5); if (s <= 0.01) return;
    const m = Math.min(s, 1), r = radius ?? 2.5 + 6 * Math.min(s, 1.2), life = 1.8 + 1.8 * Math.min(s, 1.2), r0 = 0.12 + 0.2 * s;
    this.ring(x, z, MAX_AMP * m, r0, life, 0.5 + 0.45 * m, Math.max(0.2, (r - r0) / life));
  },
  /** once per frame (after the emitters): packs the live rings to the front of the uniform arrays, and sets their count and the circle around them for the shader's early out */
  update() {
    const t = shared.uTime.value; let n = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < NR; i++) {
      const a = i * 4, age = t - SA[a + 2], life = SB[a + 1];
      if (age < 0 || age > life) continue;
      const o = n * 4; n++;
      A[o] = SA[a]; A[o + 1] = SA[a + 1]; A[o + 2] = SA[a + 2]; A[o + 3] = SA[a + 3]; B[o] = SB[a]; B[o + 1] = life; B[o + 2] = SB[a + 2]; B[o + 3] = SB[a + 3];
      const lam = 6.2832 / SB[a + 2], rnow = SB[a] + SB[a + 3] * age, reach = rnow + 2.6 * (1.2 * lam + 0.12 * rnow) + lam;   // (the circle follows the rings' present radius)
      if (SA[a] - reach < x0) x0 = SA[a] - reach; if (SA[a] + reach > x1) x1 = SA[a] + reach;
      if (SA[a + 1] - reach < z0) z0 = SA[a + 1] - reach; if (SA[a + 1] + reach > z1) z1 = SA[a + 1] + reach;
    }
    live = n;
    if (n) { const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5, r = Math.hypot(x1 - x0, z1 - z0) * 0.5; _c.set(cx, cz, r * r, n); } else _c.set(0, 0, 0, 0);
    return n;
  },
  /** the coarse plane's vertex heights at the TAB x TAB lattice points around (x, z) (`cell` m apart), for the patch; cam = the camera position (the plane flattens far from it) */
  fillTable(x, z, cell, cam) {
    const i0 = Math.round(x / cell) - (TAB >> 1), j0 = Math.round(z / cell) - (TAB >> 1), T = rippleU.uTab.value, f = clamp(cam.y + 1, 0, 1);
    for (let j = 0; j < TAB; j++) for (let i = 0; i < TAB; i++) {
      const px = (i0 + i) * cell, pz = (j0 + j) * cell, d = Math.hypot(px - cam.x, pz - cam.z), u = clamp((d - 250) / 90, 0, 1);
      T[j * TAB + i] = sea.waveHeight(px, pz, 4) * (1 - f * u * u * (3 - 2 * u));
    }
    rippleU.uTabO.value.set(i0, j0, 0, 1);
  },
  clear() { for (let i = 0; i < NR; i++) SA[i * 4 + 2] = -1e6; live = 0; _c.set(0, 0, 0, 0); },
  get live() { return live; },
  get scale() { return K; },
};

export const RIPPLE_GLSL = /* glsl */`
#define NR ${NR}
uniform vec4 uRipA[NR]; uniform vec4 uRipB[NR]; uniform vec4 uRipC; uniform vec4 uHullA[2]; uniform vec4 uHullB[2]; uniform vec4 uHole; uniform float uCell; uniform vec4 uTab[${Math.ceil(TAB * TAB / 4)}]; uniform vec4 uTabO;
float ripples(vec2 p, out vec2 g){
  g = vec2(0.);
  if (uRipC.w < .5) return 0.;
  vec2 q0 = p - uRipC.xy; if (dot(q0, q0) > uRipC.z) return 0.;
  float h = 0.; int cnt = int(uRipC.w + .5);
  for (int i = 0; i < NR; i++) {
    if (i >= cnt) break;
    vec4 a = uRipA[i]; float age = uTime - a.z; vec4 b = uRipB[i];
    if (age < 0. || age > b.y) continue;
    vec2 dv = p - a.xy; float d = length(dv), R = b.x + b.w * age, sw = 1.2 * 6.2832 / b.z + .12 * R, e = (d - R) / sw;
    if (abs(e) > 2.6) continue;
    float fade = 1. - age / b.y; fade *= fade * min(1., age * 6.);
    float am = a.w * fade * inversesqrt(1. + 1.2 * R) * exp(-e * e), ph = b.z * (d - 2. * b.w * age), c = cos(ph), s = sin(ph);
    h += am * c;
    g += (am * (-s * b.z - 2. * e / sw * c)) * dv / max(d, .02);
  }
  return h;
}
float hullBump(vec2 p, out vec2 g){
  g = vec2(0.); float h = 0.;
  for (int i = 0; i < 2; i++) {
    vec4 hb = uHullB[i]; if (hb.z <= 0.) continue;
    vec4 ha = uHullA[i]; vec2 hd = ha.zw, nr = vec2(-hd.y, hd.x), q = p - ha.xy;
    float L = hb.x, W = hb.y;
    if (dot(q, q) > 16. * L * L) continue;
    float u = dot(q, hd), v = dot(q, nr);
    float su = L * .75, sv = W * 1.6, eu = (u - L * 1.2) / su, ev = v / sv, bu = hb.z * exp(-eu * eu - ev * ev);
    float sw = W * .8, ew = (abs(v) - W * 1.45) / sw, eu2 = u / (L * 1.3), tr = -.35 * hb.z * exp(-ew * ew - eu2 * eu2);
    h += bu + tr;
    float du = bu * (-2. * eu / su) + tr * (-2. * eu2 / (L * 1.3)), dvv = bu * (-2. * ev / sv) + tr * (-2. * ew / sw) * sign(v);
    g += du * hd + dvv * nr;
  }
  return h;
}
float coarseAt(vec2 p){ vec2 gr; return waves(p, 4, gr) * (1. - clamp(cameraPosition.y + 1., 0., 1.) * smoothstep(250., 340., length(p - cameraPosition.xz))); }
float coarseP(ivec2 q){   // the plane's vertex at lattice point q: from the CPU table under the patch, else computed
  ivec2 t = q - ivec2(uTabO.xy);
  if (uTabO.w > .5 && t.x >= 0 && t.y >= 0 && t.x < ${TAB} && t.y < ${TAB}) { int k = t.y * ${TAB} + t.x; return uTab[k / 4][k - (k / 4) * 4]; }
  return coarseAt(vec2(q) * uCell);
}
float coarseH(vec2 p){
  vec2 c = p / uCell, i = floor(c), f = c - i; ivec2 q = ivec2(i);
  float b = coarseP(q + ivec2(0, 1)), d = coarseP(q + ivec2(1, 0));
  if (f.x + f.y <= 1.) { float a = coarseP(q); return a + f.x * (d - a) + f.y * (b - a); }
  float cc = coarseP(q + ivec2(1, 1)); return cc + (1. - f.x) * (b - cc) + (1. - f.y) * (d - cc);
}
float surfaceY(vec2 p){
  vec2 g, g2; vec2 dd = abs(p - uHole.xy);
  float win = uHole.w > .5 ? 1. - smoothstep(uHole.z - 3., uHole.z, max(dd.x, dd.y)) : 0.;
  float h = coarseH(p);
  if (win > 0.) h += (ripples(p, g) + hullBump(p, g2)) * win;
  return h;
}
vec2 rippleG(vec2 p, float d){
  vec2 g = vec2(0.), t; float k = 1. - smoothstep(18., 55., d);
  if (k <= 0.) return g;
  ripples(p, t); g += t; hullBump(p, t); g += t;
  return g * k;
}`;
