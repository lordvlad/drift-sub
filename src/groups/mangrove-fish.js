import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { enableBend, bendInstance, resetBend } from '../bend.js';
import { alarm } from '../fauna.js';
import { registerSpecies, spawnMul, sizeMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { MANGROVE_FISH_SHEETS } from '../data/mangrove-fish-sheets.js';
import * as M from '../models/mangrove-fish.js';
import { sharkGeometry } from '../models/shark.js';
import { registerModel } from '../models/registry.js';
import { registerSetting } from '../settings.js';
import { sea } from '../sea.js';
import { bus } from '../bus.js';
import { Breach } from '../breach.js';
import { ripples } from '../ripples.js';
import { rngFor } from '../rng.js';
import { climateMul } from '../climate.js';
import { WINDOW, FRESH } from '../spawnplan.js';
import { islandsNear, loaded } from '../shore.js';
import { inFlat } from '../mangrove.js';

/**
 * Fish and sharks of the mangrove coast (the "mangrovefish" fauna group): archerfish, mangrove fry, tarpon and juvenile lemon sharks.
 * Every one of them belongs to a mangrove island (`mangrove` place of biomes-islands.js, found with shore.js `islandsNear`): each island has a few fixed *slots* per kind (`SLOTS`),
 * a slot is a deterministic spot in the flat found from (world seed, island seed, kind, slot) alone (`slotSpot`), and what lives there in the current spawn-plan window is the entity site
 * `plan.entity(def, island id, slot)` (key `mangrovefish.<kind>`), admitted by the time of day, the species weight and the climate. A party is built when the sub comes within `TUNE.spawnR`
 * of its slot and the terrain there is built, and given back (`plan.release`) at `TUNE.keepR`, so a revisit in the same window finds the same school at home: they are view-distance caches of the place.
 *   archerfish   Shoal, 4-10 just under the surface; now and then one rises, aims and spits a thin jet of water at an insect over the creek (`JetFx`, a pooled Points system) and a ring spreads
 *   nurseryfish  Shoal, 30-80 fry in a tight glinting ball under the roots; the whole ball turns at once (the flash runs through it), scatters at a threat and gathers again
 *   tarpon       Herd, one or a pair patrolling the rim of the flat; now and then it rises, rolls at the surface (a lazy roll with a ring, a splash and a glint) or, rarely, leaps clear (breach.js)
 *   lemonpup     Herd, 2-5 pups circling round a point of the flat; shy, they bolt from a sub and come back to circle
 * All meshes, particles and threat records are allocated once; nothing is allocated per frame.
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const TAU = Math.PI * 2;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _p = new THREE.Vector3(), _s = new THREE.Vector3();

// ───────────────────────────── species ─────────────────────────────
// zone / where / look: what the encyclopedia shows instead of a depth band; over: how much larger than life the animal is drawn (the oversize of clams and crabs: photogenic); count / party: group size.
export const MANGROVE_FISH = [
  { id: 'archerfish', name: 'Banded archerfish', clade: 'bony', cls: 'school', zone: 'In the mangrove creeks', where: 'in the creeks and shallows of mangrove coasts', look: 'along mangrove coasts, just under the surface of the creeks',
    min: 0, max: 3, value: 18, weight: 2, len: [0.16, 0.24], over: 1.4, count: [4, 10], act: { night: 0.2, dawn: 1, morning: 1.3, day: 1.4, evening: 1 } },
  { id: 'nurseryfish', name: 'Mangrove fry', clade: 'bony', cls: 'school', zone: 'Under the mangrove roots', where: 'among the roots of mangrove coasts', look: 'in the shallow water between the roots, close to the land',
    min: 0, max: 2, value: 8, weight: 2, len: [0.045, 0.06], over: 1.5, count: [30, 80], act: { night: 0.7, dawn: 1, morning: 1, day: 1, evening: 1.2 } },
  { id: 'tarpon', name: 'Atlantic tarpon', clade: 'bony', cls: 'tarpon', zone: 'At the mangrove channels', where: 'in the channels and along the rim of mangrove flats', look: 'near the surface, along the channels and the edge of a mangrove flat',
    min: 0, max: 8, value: 85, weight: 1, rare: true, len: [1.2, 2.0], over: 1, act: { night: 1.2, dawn: 1.5, morning: 1, day: 0.8, evening: 1.6 } },
  { id: 'lemonpup', name: 'Juvenile lemon shark', clade: 'sharks', cls: 'shark', zone: 'On the mangrove flats', where: 'in the shallow flats of mangrove coasts', look: 'over the shallow flat of a mangrove coast, among the roots',
    min: 0, max: 3, value: 55, weight: 1.2, len: [0.6, 1.0], over: 1.3, party: [2, 5], act: { night: 1.3, dawn: 1.3, morning: 1, day: 0.9, evening: 1.3 } },
];
const [ARCHER, NURSERY, TARPON, PUP] = MANGROVE_FISH;
registerSpecies(MANGROVE_FISH);
registerSheets(MANGROVE_FISH_SHEETS);

/** debug-menu numbers (settings 'mangrovefish.*'): every one is exactly neutral at its default */
export const TUNE = { spit: 1, roll: 1, leap: 0.2, shy: 1, spawnR: 125, keepR: 200 };
const SET = 'Surface';
registerSetting({ id: 'mangrovefish.spit', group: SET, label: 'Archerfish: time between spits (x)', type: 'number', min: 0.1, max: 5, step: 0.1, value: 1, apply: (v) => { TUNE.spit = v; } });
registerSetting({ id: 'mangrovefish.roll', group: SET, label: 'Tarpon: time between rolls at the surface (x)', type: 'number', min: 0.1, max: 5, step: 0.1, value: 1, apply: (v) => { TUNE.roll = v; } });
registerSetting({ id: 'mangrovefish.leap', group: SET, label: 'Tarpon: share of the rolls that become a leap', type: 'number', min: 0, max: 1, step: 0.05, value: TUNE.leap, apply: (v) => { TUNE.leap = v; } });
registerSetting({ id: 'mangrovefish.shy', group: SET, label: 'Lemon shark pups: how far they notice the sub (x)', type: 'number', min: 0.2, max: 4, step: 0.1, value: 1, apply: (v) => { TUNE.shy = v; } });
registerSetting({ id: 'mangrovefish.range', group: SET, label: 'Mangrove fish: distance at which a school or party is built (m)', type: 'number', min: 40, max: 160, step: 5, value: TUNE.spawnR, apply: (v) => { TUNE.spawnR = v; TUNE.keepR = v + 75; } });

/** the school / pack kinds: slots per island, the share of slots admitted at rate 1 (`k` of the plan definition), pool size, and the least water (m) a debug spawn needs */
const KINDS = {
  archerfish: { sp: ARCHER, slots: 3, k: 0.65, pool: 3, need: 0.5 },
  nurseryfish: { sp: NURSERY, slots: 4, k: 0.75, pool: 3, need: 0.4 },
  tarpon: { sp: TARPON, slots: 2, k: 0.35, pool: 2, need: 2.4 },
  lemonpup: { sp: PUP, slots: 2, k: 0.55, pool: 2, need: 1.0 },
};
const ALIAS = { archer: 'archerfish', nursery: 'nurseryfish', fry: 'nurseryfish', lemon: 'lemonpup', pup: 'lemonpup', shark: 'lemonpup' };
const INFO_SPIT = Object.freeze({ spit: true }), INFO_ROLL = Object.freeze({ roll: true }), INFO_CIRCLE = Object.freeze({ circle: true });

// ───────────────────────────── slots: the places of the island where a kind lives ─────────────────────────────
const landDist = (f, x, z, max) => {   // distance (m) to the nearest dry ground (6 directions every 3 m), Infinity when there is none within `max`
  for (let d = 3; d <= max; d += 3) for (let a = 0; a < 6; a++) if (f.heightAt(x + Math.cos(a * 1.0472) * d, z + Math.sin(a * 1.0472) * d) > 0.02) return d;
  return Infinity;
};
/** canonical spot of a slot: a pure function of the island and the stream `r` (null: the island has no good place for it) */
function findSlot(f, c, kind, r) {
  for (let t = 0; t < 70; t++) {
    const a = r.R(0, TAU), ca = Math.cos(a), sa = Math.sin(a);
    if (kind === 'tarpon') {   // the rim of the flat, where the water is deep enough for a fish of a metre and a half
      const d = c.rf + r.R(-6, 12), x = c.x + ca * d, z = c.z + sa * d, depth = -f.heightAt(x, z);
      if (depth >= 1.5 && depth <= 9) return { x, z, ring: d };
      continue;
    }
    const d = c.rf * Math.sqrt(r.R(0.05, 1)), x = c.x + ca * d, z = c.z + sa * d, depth = -f.heightAt(x, z);
    if (kind === 'archerfish') { if (depth >= 0.55 && depth <= 3.1 && inFlat(f, c, x, z) && landDist(f, x, z, 16) <= 15) return { x, z }; }
    else if (kind === 'nurseryfish') { if (depth >= 0.35 && depth <= 1.9 && inFlat(f, c, x, z) && landDist(f, x, z, 12) <= 12) return { x, z }; }
    else if (depth >= 0.95 && depth <= 3 && inFlat(f, c, x, z)) {   // a pup circle: the whole ring of the circle must be wading water
      const rc = r.R(3.5, 5.5); let ok = true;
      for (let k = 0; k < 8 && ok; k++) { const dd = -f.heightAt(x + Math.cos(k * 0.7854) * rc, z + Math.sin(k * 0.7854) * rc); if (dd < 0.75 || dd > 3.3) ok = false; }
      if (ok) return { x, z, rc };
    }
  }
  return null;
}
const SLOT = new Map();
function slotSpot(f, seed, isl, kind, k) {
  const fx = isl.sx || 0, fz = isl.sz || 0, key = isl.id + '|' + fx + '|' + fz + '|' + kind + '|' + k;
  let s = SLOT.get(key); if (s !== undefined) return s;
  const can = { x: isl.x - fx, z: isl.z - fz, rf: isl.rf, wob: isl.wob || 0 };   // worked out around the canonical island (the same numbers in every lap), shifted into the frame of the copy
  s = findSlot(f, can, kind, rngFor(seed, 'mgfish', kind, isl.seed | 0, k));
  if (s) { s.x += fx; s.z += fz; }
  if (SLOT.size > 400) SLOT.clear();
  SLOT.set(key, s);
  return s;
}

// ───────────────────────────── the archerfish's jet (pooled points) ─────────────────────────────
const JN = 10, PER = JN + 1 + 5, G = 9.8, REL = 0.016;   // per jet: droplets of the thread, the insect, the puff where the jet lands
/**
 * One slot per archerfish school. arm(): the insect appears over the water; fire(): a thread of JN droplets leaves the fish at intervals of REL s and flies a ballistic arc of T s to the insect;
 * at the hit the insect drops, a small puff flies off, and when the insect reaches the water a ring spreads. Everything is pure arithmetic over pooled arrays (one THREE.Points, uScale and
 * uTint shared with the splash droplets, so the thread is lit and scaled like them, in a shot too).
 */
class JetFx {
  constructor(scene, uScale, uTint, slots) {
    this.slots = slots; const n = slots * PER;
    this.pos = new Float32Array(n * 3); this.size = new Float32Array(n); this.alpha = new Float32Array(n); this.col = new Float32Array(n * 3).fill(1);
    this.st = new Uint8Array(slots); this.t = new Float32Array(slots); this.ta = new Float32Array(slots); this.T = new Float32Array(slots);
    this.S = new Float32Array(slots * 3); this.V = new Float32Array(slots * 3); this.Tg = new Float32Array(slots * 3);
    this.I = new Float32Array(slots * 6); this.P = new Float32Array(slots * 5 * 6); this.th = new Float32Array(slots);
    for (let s = 0; s < slots; s++) { const k = (s * PER + JN) * 3; this.col[k] = this.col[k + 1] = this.col[k + 2] = 0.05; }   // the insect is dark
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uScale, uTint }, transparent: true, depthWrite: false,
      vertexShader: `attribute float aSize; attribute float aAlpha; attribute vec3 aCol; uniform float uScale; varying float vA; varying vec3 vC;
        void main(){ vA=aAlpha; vC=aCol; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(aSize*uScale/max(-mv.z,.1),1.5,40.); }`,
      fragmentShader: `uniform vec3 uTint; varying float vA; varying vec3 vC;
        void main(){ vec2 c=gl_PointCoord-.5; float r=length(c)*2.; if(r>1.) discard;
          float body=smoothstep(1.,.5,r); float hl=smoothstep(.32,0.,length(c-vec2(-.14,-.14)));
          vec3 col=vC*uTint*(mix(.8,1.,smoothstep(1.,.5,r))+.25*hl); gl_FragColor=vec4(col,(body*.7+hl*.3)*vA);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, mat); this.points.frustumCulled = false; this.points.renderOrder = 3; scene.add(this.points);
    this.busyN = 0;
  }
  busy(s) { return this.st[s] !== 0; }
  /** the insect appears at (x, y, z) */
  arm(s, x, y, z) {
    this.st[s] = 1; this.ta[s] = 0; this.t[s] = 0; this.th[s] = Math.random() * 6;
    this.Tg[s * 3] = x; this.Tg[s * 3 + 1] = y; this.Tg[s * 3 + 2] = z; this.busyN++;
  }
  /** the thread leaves (sx, sy, sz) and reaches the insect after T seconds */
  fire(s, sx, sy, sz, T) {
    const j = s * 3, Tg = this.Tg;
    this.S[j] = sx; this.S[j + 1] = sy; this.S[j + 2] = sz; this.T[s] = T; this.t[s] = 0; this.st[s] = 2;
    this.V[j] = (Tg[j] - sx) / T; this.V[j + 1] = (Tg[j + 1] - sy) / T + 0.5 * G * T; this.V[j + 2] = (Tg[j + 2] - sz) / T;
  }
  /** the middle of the thread now (for the photo), false when no thread is in the air */
  mid(s, out) {
    if (this.st[s] !== 2 && this.st[s] !== 3) return false;
    const k = Math.min(JN - 1, Math.max(0, Math.round((this.t[s] - this.T[s] * 0.5) / REL))), tau = Math.min(this.T[s], Math.max(0, this.t[s] - k * REL)), j = s * 3;
    out.x = this.S[j] + this.V[j] * tau; out.y = this.S[j + 1] + this.V[j + 1] * tau - 0.5 * G * tau * tau; out.z = this.S[j + 2] + this.V[j + 2] * tau; return this.t[s] < this.T[s] + JN * REL;
  }
  update(dt) {
    if (this.busyN === 0) return;
    const pos = this.pos, size = this.size, alpha = this.alpha;
    for (let s = 0; s < this.slots; s++) {
      const st = this.st[s]; if (st === 0) continue;
      const b = s * PER, j = s * 3, ii = (b + JN) * 3, ip = s * 6, T = this.T[s];
      this.ta[s] += dt; const ta = this.ta[s];
      if (st >= 2) this.t[s] += dt;
      const t = this.t[s];
      // the thread
      for (let i = 0; i < JN; i++) {
        const q = b + i, o = q * 3, tau = t - i * REL;
        if (st < 2 || tau < 0 || tau > T) { alpha[q] = 0; size[q] = 0; continue; }
        pos[o] = this.S[j] + this.V[j] * tau; pos[o + 1] = this.S[j + 1] + this.V[j + 1] * tau - 0.5 * G * tau * tau; pos[o + 2] = this.S[j + 2] + this.V[j + 2] * tau;
        size[q] = 0.05 * (1 - 0.3 * i / JN); alpha[q] = 0.95;
      }
      // the insect: sits (a little restless), then falls when the first droplet hits
      const q = b + JN;
      if (st === 3) {
        const I = this.I; I[ip + 4] -= G * dt; I[ip] += I[ip + 3] * dt; I[ip + 1] += I[ip + 4] * dt; I[ip + 2] += I[ip + 5] * dt;
        pos[ii] = I[ip]; pos[ii + 1] = I[ip + 1]; pos[ii + 2] = I[ip + 2];
        if (I[ip + 1] <= sea.waterline(I[ip], I[ip + 2]) && alpha[q] > 0) { alpha[q] = 0; size[q] = 0; ripples.add(I[ip], I[ip + 2], 0.22, 1.5); }
      } else {
        const th = this.th[s] + ta * 9;
        pos[ii] = this.Tg[j] + 0.012 * Math.sin(th); pos[ii + 1] = this.Tg[j + 1] + 0.01 * Math.sin(th * 1.3); pos[ii + 2] = this.Tg[j + 2] + 0.012 * Math.cos(th * 0.8);
        size[q] = 0.05; alpha[q] = Math.min(1, ta * 3);
      }
      if (st === 2 && t >= T) {   // the hit: the insect drops, a puff flies off the spot
        this.st[s] = 3; const I = this.I, P = this.P;
        I[ip] = this.Tg[j]; I[ip + 1] = this.Tg[j + 1]; I[ip + 2] = this.Tg[j + 2]; I[ip + 3] = (Math.random() - 0.5) * 0.5; I[ip + 4] = 0.35; I[ip + 5] = (Math.random() - 0.5) * 0.5;
        for (let k = 0; k < 5; k++) { const o = (s * 5 + k) * 6, a = Math.random() * TAU, sp = 0.6 + Math.random() * 1.2; P[o] = this.Tg[j]; P[o + 1] = this.Tg[j + 1]; P[o + 2] = this.Tg[j + 2]; P[o + 3] = Math.cos(a) * sp; P[o + 4] = 0.8 + Math.random() * 1.2; P[o + 5] = Math.sin(a) * sp; }
        this.t[s] = T;   // (the thread keeps flying: the later droplets arrive after the first)
      }
      // the puff
      for (let k = 0; k < 5; k++) {
        const qq = b + JN + 1 + k, o = qq * 3, po = (s * 5 + k) * 6, P = this.P;
        if (this.st[s] !== 3) { alpha[qq] = 0; size[qq] = 0; continue; }
        const age = this.t[s] - T;
        if (age > 0.7) { alpha[qq] = 0; size[qq] = 0; continue; }
        if (age < 0) continue;
        P[po + 4] -= G * dt; P[po] += P[po + 3] * dt; P[po + 1] += P[po + 4] * dt; P[po + 2] += P[po + 5] * dt;
        pos[o] = P[po]; pos[o + 1] = P[po + 1]; pos[o + 2] = P[po + 2]; size[qq] = 0.028; alpha[qq] = 0.8 * (1 - age / 0.7);
      }
      // (t keeps advancing above for st >= 2)
      if (st === 3 && alpha[q] === 0 && t > T + JN * REL + 0.8) {   // done
        this.st[s] = 0; this.busyN--;
        for (let i = 0; i < PER; i++) { alpha[b + i] = 0; size[b + i] = 0; }
      }
    }
    const at = this.points.geometry.attributes; at.position.needsUpdate = true; at.aSize.needsUpdate = true; at.aAlpha.needsUpdate = true;
  }
  clear() { this.st.fill(0); this.busyN = 0; this.alpha.fill(0); this.size.fill(0); const at = this.points.geometry.attributes; at.aSize.needsUpdate = true; at.aAlpha.needsUpdate = true; }
  /** end the jet of one slot at once (its school fled or was recycled) */
  stop(s) { if (this.st[s] === 0) return; this.st[s] = 0; this.busyN--; const b = s * PER; for (let i = 0; i < PER; i++) { this.alpha[b + i] = 0; this.size[b + i] = 0; } const at = this.points.geometry.attributes; at.aSize.needsUpdate = true; at.aAlpha.needsUpdate = true; }
}

// ───────────────────────────── instanced schools: archerfish, mangrove fry ─────────────────────────────
// roam: how far the school wanders from its slot (m); r0 / rk / rmax: school radius = r0 + cbrt(n) * rk; shape: the blob's x / y / z stretch; dmin / dmax: water depth the school keeps to (m); top / clr: how far under the surface
// and above the ground a member stays (m); turn: how sharply the school steers (rad/s); scatter: how far the ball opens up at a threat; mill: the spin of the ball (rad/s); shy: threat reach (x)
const SHOAL = {
  archerfish: { cruise: [0.45, 0.8], roam: 16, r0: 0.9, rk: 0.5, rmax: 3, shape: [1, 0.2, 1.25], dmin: 0.5, dmax: 3.4, top: 0.07, clr: 0.12, turn: 0.9, amp: 0.12, freq: 12, gain: 1.15, shy: 0.9, scatter: 1.2, mill: 0, spit: true },
  nurseryfish: { cruise: [0.3, 0.55], roam: 7, r0: 0.5, rk: 0.13, rmax: 1.7, shape: [1, 0.55, 1], dmin: 0.3, dmax: 2.3, top: 0.2, clr: 0.1, turn: 1.3, amp: 0.16, freq: 20, gain: 1.4, shy: 0.8, scatter: 2.4, mill: 0.3, glint: true },
};
const _jm = { x: 0, y: 0, z: 0 };
class Shoal {
  constructor(group, sp, geo, slot) {
    this.group = group; this.sp = sp; this.cfg = SHOAL[sp.id]; this.slot = slot; this.cap = sp.count[1];
    this.mat = makeCreatureMaterial({ amp: this.cfg.amp, freq: this.cfg.freq, wave: 6 });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, this.cap); this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.setColorAt(0, new THREE.Color(1, 1, 1)); group.scene.add(this.mesh);
    const n = this.cap;
    this.P = new Float32Array(n * 3); this.V = new Float32Array(n * 3); this.D = new Float32Array(n * 3); this.O = new Float32Array(n * 3);
    this.W = new Float32Array(n); this.PH = new Float32Array(n); this.SZ = new Float32Array(n); this.BC = new Float32Array(n);
    this.GH = new Float32Array(n); this.GX = new Float32Array(n); this.GZ = new Float32Array(n);
    this.c = new THREE.Vector3(); this.vc = new THREE.Vector3(); this.home = { x: 0, z: 0 }; this.wp = { x: 0, z: 0 };
    this.active = false; this.n = 0; this.t = 0; this.yaw = 0; this.fs = 0; this.radius = 1; this.size = 0.2; this.cruise = 0.5; this.wpT = 0; this.side = 1; this.yd = 0.25; this.wlc = 0;
    this.bt = 0; this.turnSide = 1; this.turnT = 5; this.stag = slot * 2;
    this.rng = null; this.sid = ''; this.site = null; this.key = ''; this.ph = 0; this.si = -1; this.spT = 0; this.st = 0; this.spA0 = 0; this.spA1 = 1; this.spFlag = 0;
    this.th = { x: 0, y: 0, z: 0, r: 0 };
    this.fx = null; this.jet = slot;
  }
  get cx() { return this.c.x; }
  get cz() { return this.c.z; }
  spawn(site, spot, sub, ctx, forceN) {
    const cfg = this.cfg, sp = this.sp, rng = this.rng = site.rng, R = rng.R, f = ctx.field; this.site = site; this.sid = site.sid;
    const n = this.n = forceN ?? rng.int(sp.count[0], sp.count[1]);
    this.size = R(sp.len[0], sp.len[1]) * sp.over * sizeMul(sp);
    this.radius = clamp(cfg.r0 + Math.cbrt(n) * cfg.rk, cfg.r0, cfg.rmax);
    this.cruise = R(cfg.cruise[0], cfg.cruise[1]); this.t = R(0, 100); this.fs = 0; this.side = rng.sign(); this.yd = R(0.15, 0.4);
    this.home.x = spot.x; this.home.z = spot.z; this.yaw = R(0, TAU); this.wpT = 0; this.bt = 0; this.turnT = R(3, 9);
    this.ph = 0; this.si = -1; this.spT = R(2.5, 6) * TUNE.spit; this.spFlag = 0;
    const wlc = this.wlc = sea.waterline(spot.x, spot.z), g = f.heightAt(spot.x, spot.z);
    this.c.set(spot.x, this.centreY(wlc, g), spot.z); this.vc.set(0, 0, 0); this.pickWp(f);
    const col = this.mesh.instanceColor, ca = Math.cos(this.yaw), sa = Math.sin(this.yaw), [sx, sy, sz] = cfg.shape;
    for (let i = 0; i < n; i++) {
      const j = i * 3; let x, y, z; do { x = R(-1, 1); y = R(-1, 1); z = R(-1, 1); } while (x * x + y * y + z * z > 1);
      this.O[j] = x; this.O[j + 1] = y; this.O[j + 2] = z; this.W[i] = R(0.3, 0.9) * rng.sign(); this.PH[i] = R(0, TAU); this.SZ[i] = this.size * R(0.88, 1.12);
      this.BC[i] = R(0.88, 1.12) * cfg.gain; col.setXYZ(i, this.BC[i], this.BC[i], this.BC[i]);
      const px = this.c.x + (x * sx * ca + z * sz * sa) * this.radius, pz = this.c.z + (-x * sx * sa + z * sz * ca) * this.radius, g0 = f.heightAt(px, pz);
      this.P[j] = px; this.P[j + 2] = pz; this.P[j + 1] = Math.max(Math.min(this.c.y + y * sy * this.radius, wlc - cfg.top), g0 + cfg.clr);
      this.V[j] = 0; this.V[j + 1] = 0; this.V[j + 2] = 0; this.D[j] = sa; this.D[j + 1] = 0; this.D[j + 2] = ca; this.GH[i] = g0; this.GX[i] = px; this.GZ[i] = pz;
    }
    col.needsUpdate = true; this.mesh.count = n; this.active = true;
    this.update(1e-4, 0, sub, ctx);   // (writes the instance matrices)
  }
  /** a school's centre height: archerfish just under the waves, fry in the upper part of the water */
  centreY(wlc, g) {
    if (this.cfg.spit) return Math.max(wlc - this.yd - 0.05 * Math.sin(this.t * 0.7), g + 0.15);
    return Math.max(g + 0.15, Math.min(wlc - 0.25, Math.max(wlc - 1.2, g + (wlc - g) * 0.45)));
  }
  /** the next place to swim to: inside `roam` of home, in water of the school's depth */
  pickWp(f) {
    const cfg = this.cfg, R = this.rng.R, wl = this.wlc;
    for (let k = 0; k < 8; k++) {
      const a = R(0, TAU), d = R(0.3, 1) * cfg.roam, x = this.home.x + Math.cos(a) * d, z = this.home.z + Math.sin(a) * d, depth = wl - f.heightAt(x, z);
      if (depth >= cfg.dmin + 0.15 && depth <= cfg.dmax - 0.2) { this.wp.x = x; this.wp.z = z; this.wpT = R(5, 12); return; }
    }
    this.wp.x = this.home.x; this.wp.z = this.home.z; this.wpT = 4;
  }
  update(dt, frame, sub, ctx) {
    const cfg = this.cfg, field = ctx.field, th = ctx.threats, R = this.rng.R; this.t += dt; const t = this.t;
    const wlc = this.wlc = sea.waterline(this.c.x, this.c.z);
    // fear: threats (the sub, tarpon, pups ...) scaled by the shyness; the ball's size widens the reach
    let fx = 0, fz = 0, f = 0;
    for (let q = 0; q < th.length; q++) {
      const k = th[q], dx = this.c.x - k.x, dy = this.c.y - k.y, dz = this.c.z - k.z, d = Math.hypot(dx, dy, dz), reach = k.r * cfg.shy + this.radius * 0.7;
      if (d < reach) { const m = 1 - d / reach; if (m > f) f = m; fx += (dx / (d + 0.1)) * m; fz += (dz / (d + 0.1)) * m; }
    }
    this.fs += (f - this.fs) * (1 - Math.exp(-dt * (f > this.fs ? 4 : 0.5)));
    const fs = this.fs;
    // --- the centre: wanders between waypoints inside the shallows, turns away from shoals and deeps, and the ball of fry turns all at once now and then ---
    this.wpT -= dt;
    if (this.wpT <= 0 || Math.hypot(this.wp.x - this.c.x, this.wp.z - this.c.z) < 1.2) this.pickWp(field);
    let want = Math.atan2(this.wp.x - this.c.x, this.wp.z - this.c.z);
    if (fs > 0.05 && (fx !== 0 || fz !== 0)) want = Math.atan2(fx, fz);
    let yr = clamp(angDiff(this.yaw, want), -1, 1) * cfg.turn * (1 + fs * 2.5), burst = 1;
    if (cfg.glint) {
      this.turnT -= dt;
      if (this.turnT <= 0 && this.bt <= 0) { this.bt = 0.55; this.turnSide = this.rng.sign(); this.turnT = R(4, 11); }
      if (this.bt > 0) { this.bt -= dt; yr = this.turnSide * 3.4; burst = 3; }
    }
    this.yaw += yr * dt;
    let spd = this.cruise * (1 + fs * 3) * burst;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw), la = spd * 0.9 + 1.4, dAhead = wlc - field.heightAt(this.c.x + ax * la, this.c.z + az * la);
    if (dAhead < cfg.dmin || dAhead > cfg.dmax) { this.yaw += this.side * 2.2 * dt; spd *= 0.25; if (this.wpT > 0.3) this.wpT = 0.3; }
    this.vc.x = ax * spd; this.vc.z = az * spd;
    this.c.x += this.vc.x * dt; this.c.z += this.vc.z * dt;
    const gC = field.heightAt(this.c.x, this.c.z), wantY = this.centreY(wlc, gC);
    this.vc.y = (wantY - this.c.y) * 0.8; this.c.y += (wantY - this.c.y) * (1 - Math.exp(-dt * 1.2));
    if (cfg.spit) this.spitStep(dt, field);
    // --- members ---
    const [sx, sy, sz] = cfg.shape, R0 = this.radius * (1 + fs * cfg.scatter), ca = Math.cos(this.yaw), sa = Math.sin(this.yaw);
    const mill = cfg.mill * t, cm = Math.cos(mill), sm = Math.sin(mill), maxSp = spd * 1.5 + 0.5 + fs * 2.5, arr = this.mesh.instanceMatrix.array, col = this.mesh.instanceColor.array;
    const dartR = 0.6 + Math.pow(sub.speed, 1.3) * 0.9, dartK = 1.2 + sub.speed * 2, kd = 1 - Math.exp(-dt * (3 + fs * 4)), kdir = 1 - Math.exp(-dt * 6), top = wlc - cfg.top;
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
      const shooter = i === this.si && this.ph > 0 && this.ph < 3;
      if (shooter) { vx *= 0.15; vz *= 0.15; vy = (wlc - 0.04 - this.P[j + 1]) * 3; lim = 1; }   // the spitting fish hangs at the surface, nose up
      const vm = Math.sqrt(vx * vx + vy * vy + vz * vz); if (vm > lim) { const s = lim / vm; vx *= s; vy *= s; vz *= s; }
      this.V[j] += (vx - this.V[j]) * kd; this.V[j + 1] += (vy - this.V[j + 1]) * kd; this.V[j + 2] += (vz - this.V[j + 2]) * kd;
      this.P[j] += this.V[j] * dt; this.P[j + 1] += this.V[j + 1] * dt; this.P[j + 2] += this.V[j + 2] * dt;
      const gx = this.P[j] - this.GX[i], gz = this.P[j + 2] - this.GZ[i];
      if ((i + frame + this.stag) % 5 === 0 || gx * gx + gz * gz > 1.2) { this.GH[i] = field.heightAt(this.P[j] + this.V[j] * 0.3, this.P[j + 2] + this.V[j + 2] * 0.3); this.GX[i] = this.P[j]; this.GZ[i] = this.P[j + 2]; }
      if (this.P[j + 1] > (shooter ? wlc - 0.02 : top)) { this.P[j + 1] = shooter ? wlc - 0.02 : top; if (this.V[j + 1] > 0) this.V[j + 1] = 0; }
      const fl = this.GH[i] + cfg.clr; if (this.P[j + 1] < fl) { this.P[j + 1] = fl; if (this.V[j + 1] < 0) this.V[j + 1] = 0; }
      const sm2 = Math.sqrt(this.V[j] * this.V[j] + this.V[j + 1] * this.V[j + 1] + this.V[j + 2] * this.V[j + 2]);
      if (shooter) {   // the nose points up at the insect
        const hx = this.spA0, hz = this.spA1, hl = Math.hypot(hx, hz) || 1;
        this.D[j] += (hx / hl * 0.74 - this.D[j]) * kdir; this.D[j + 1] += (0.67 - this.D[j + 1]) * kdir; this.D[j + 2] += (hz / hl * 0.74 - this.D[j + 2]) * kdir;
      } else if (sm2 > 0.1) {
        this.D[j] += (this.V[j] / sm2 - this.D[j]) * kdir; this.D[j + 1] += (this.V[j + 1] / sm2 - this.D[j + 1]) * kdir; this.D[j + 2] += (this.V[j + 2] / sm2 - this.D[j + 2]) * kdir;
      } else {
        this.D[j] += (sa - this.D[j]) * kdir * 0.5; this.D[j + 1] += (0 - this.D[j + 1]) * kdir * 0.5; this.D[j + 2] += (ca - this.D[j + 2]) * kdir * 0.5;
      }
      let dx = this.D[j], dy = this.D[j + 1], dz = this.D[j + 2]; const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      let rx = dz, rz = -dx; const rl = Math.sqrt(rx * rx + rz * rz) || 1; rx /= rl; rz /= rl;
      const ux = dy * rz, uy = dz * rx - dx * rz, uz = -dy * rx, s = this.SZ[i], m = i * 16;
      arr[m] = rx * s; arr[m + 1] = 0; arr[m + 2] = rz * s; arr[m + 3] = 0;
      arr[m + 4] = ux * s; arr[m + 5] = uy * s; arr[m + 6] = uz * s; arr[m + 7] = 0;
      arr[m + 8] = dx * s; arr[m + 9] = dy * s; arr[m + 10] = dz * s; arr[m + 11] = 0;
      arr[m + 12] = this.P[j]; arr[m + 13] = this.P[j + 1]; arr[m + 14] = this.P[j + 2]; arr[m + 15] = 1;
      if (cfg.glint) {   // a fish that is out of step with the ball (it just turned) flashes its flank; a few sparkle by themselves
        const dev = clamp((1 - (dx * sa + dz * ca)) * 1.1, 0, 1), tw = Math.max(0, Math.sin(t * 2.6 + this.PH[i] * 5)), b = this.BC[i] * (0.7 + 1.7 * dev + 0.9 * tw * tw * tw * tw * tw * tw);
        col[j] = col[j + 1] = col[j + 2] = b;
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true; if (cfg.glint) this.mesh.instanceColor.needsUpdate = true;
    this.mat.userData.u.uFreq.value = Math.min(cfg.freq * 1.4, cfg.freq * (0.6 + spd / Math.max(0.2, this.cruise) * 0.4));
  }
  /** archerfish: every few seconds one fish rises to the surface, turns its nose up to an insect over the water and spits (idle 0, aim 1, fire 2, after 3) */
  spitStep(dt, field) {
    const fx = this.fx; if (!fx) return;
    const wlc = this.wlc;
    if (this.ph === 0) {
      this.spT -= this.fs < 0.05 ? dt : 0;
      if (this.spT <= 0 && this.n >= 3 && !fx.busy(this.jet) && TUNE.spit > 0 && wlc - field.heightAt(this.c.x, this.c.z) > 0.35) this.beginSpit();
      this.spFlag = 0;
    } else if (this.ph === 1) {
      this.st -= dt; if (this.fs > 0.5) { this.ph = 0; fx.stop(this.jet); this.spT = this.rng.R(4, 9) * TUNE.spit; return; }
      if (this.st <= 0) {
        const j = this.si * 3, ax = this.spA0, az = this.spA1, hl = Math.hypot(ax, az) || 1;
        fx.fire(this.jet, this.P[j] + ax / hl * this.size * 0.5, wlc - 0.015, this.P[j + 2] + az / hl * this.size * 0.5, 0.34);
        ripples.add(this.P[j], this.P[j + 2], 0.16, 1.3);
        this.ph = 2; this.st = 0.34 + JN * REL;
      }
    } else if (this.ph === 2) { this.st -= dt; if (this.st <= 0) { this.ph = 3; this.st = 1.2; } }
    else if (this.ph === 3) { this.st -= dt; if (this.st <= 0 && !fx.busy(this.jet)) { this.ph = 0; this.spT = this.rng.R(7, 18) * TUNE.spit; } }
    this.spFlag = this.ph === 2 || (this.ph === 1 && this.st < 0.7) || (this.ph === 3 && this.st > 0.5) ? 1 : 0;
  }
  beginSpit() {
    const R = this.rng.R, i = this.si = this.rng.int(0, this.n - 1), j = i * 3, a = R(0, TAU), dh = R(1.3, 2.4);
    this.spA0 = Math.sin(a); this.spA1 = Math.cos(a);
    this.fx.arm(this.jet, this.P[j] + this.spA0 * dh, this.wlc + R(1.5, 2.3), this.P[j + 2] + this.spA1 * dh);
    this.ph = 1; this.st = R(0.9, 1.4);
  }
  /** debug: start a spit now */
  spitNow() { if (this.active && this.ph === 0 && this.fx && !this.fx.busy(this.jet)) { this.beginSpit(); return true; } return false; }
  despawn() { this.active = false; this.mesh.count = 0; this.ph = 0; if (this.fx) this.fx.stop(this.jet); }
  threat() {}
  collide() { return 0; }
  sights(emit) {
    if (emit.occluded(this.c.x, this.c.y, this.c.z)) return;
    const sp = this.sp, len = 1.1;
    for (let i = 0; i < this.n; i++) emit(sp, 'fish', len * this.SZ[i], this.P[i * 3], this.P[i * 3 + 1], this.P[i * 3 + 2], { checked: true, maxDist: 70, minFrac: 0.006 });
    if (this.spFlag && this.fx && this.fx.mid(this.jet, _jm)) emit(sp, 'fish', 0.5, _jm.x, _jm.y, _jm.z, { checked: true, maxDist: 40, minFrac: 0.01, info: INFO_SPIT });   // the thread in the air speaks for the shot: the archerfish is spitting
    else if (this.spFlag && this.si >= 0 && this.ph > 0) emit(sp, 'fish', len * this.SZ[this.si] * 1.6, this.P[this.si * 3], this.P[this.si * 3 + 1], this.P[this.si * 3 + 2], { checked: true, maxDist: 40, minFrac: 0.01, info: INFO_SPIT });
  }
}

// ───────────────────────────── individually driven fish: tarpon and lemon shark pups ─────────────────────────────
/** the shared body of a few instanced animals with their own position, heading, pitch, roll, speed and length; `chain` = [z, r, ...] in body lengths for the collision spheres */
class Herd {
  constructor(group, sp, geo, cap, mat, gain, chain) {
    this.group = group; this.sp = sp; this.cap = cap; this.chain = chain;
    this.mat = makeCreatureMaterial({ ...mat, bend: true }); this.mat.color.setScalar(gain);
    this.mesh = new THREE.InstancedMesh(geo, this.mat, cap); this.mesh.frustumCulled = false; this.mesh.count = 0; enableBend(this.mesh, cap); group.scene.add(this.mesh);
    this.X = new Float32Array(cap); this.Y = new Float32Array(cap); this.Z = new Float32Array(cap); this.YAW = new Float32Array(cap); this.PIT = new Float32Array(cap); this.ROL = new Float32Array(cap);
    this.V = new Float32Array(cap); this.YR = new Float32Array(cap); this.LEN = new Float32Array(cap); this.PH = new Float32Array(cap); this.FS = new Float32Array(cap);
    this.ths = Array.from({ length: cap }, () => ({ x: 0, y: 0, z: 0, r: 0 }));
    this.active = false; this.n = 0; this.t = 0; this.fs = 0; this.rng = null; this.sid = ''; this.site = null; this.key = ''; this.leaping = false; this.breaching = false;
  }
  get cx() { return this.X[0]; }
  get cz() { return this.Z[0]; }
  put(i) {
    _e.set(-this.PIT[i], this.YAW[i], this.ROL[i], 'YXZ'); _q.setFromEuler(_e); _s.setScalar(this.LEN[i]); _p.set(this.X[i], this.Y[i], this.Z[i]);
    _m.compose(_p, _q, _s).toArray(this.mesh.instanceMatrix.array, i * 16);
    bendInstance(this.mesh, i, this.X[i], this.Y[i], this.Z[i], this.YAW[i], this.PIT[i], this.LEN[i], BEND_CAP);
  }
  flush() { this.mesh.instanceMatrix.needsUpdate = true; }
  /** the common step of a member: steer toward wantYaw (turn = rate cap, rad/s), ease the speed toward spd, climb toward wantY (at most vyMax m/s); the body banks into the turn */
  drive(i, dt, wantYaw, spd, wantY, turn, vyMax) {
    const tgt = clamp(angDiff(this.YAW[i], wantYaw), -1, 1) * turn;
    this.YR[i] += (tgt - this.YR[i]) * (1 - Math.exp(-dt * 1.8)); this.YAW[i] += this.YR[i] * dt;
    this.V[i] += (spd - this.V[i]) * (1 - Math.exp(-dt * (spd > this.V[i] ? 1.1 : 0.7)));
    const vy = clamp((wantY - this.Y[i]) * 0.9, -vyMax, vyMax);
    this.PIT[i] += (Math.atan2(vy, Math.max(0.5, this.V[i])) - this.PIT[i]) * (1 - Math.exp(-dt * 2.2));
    this.X[i] += Math.sin(this.YAW[i]) * this.V[i] * dt; this.Z[i] += Math.cos(this.YAW[i]) * this.V[i] * dt; this.Y[i] += vy * dt;
    this.ROL[i] += (-this.YR[i] * 0.7 - this.ROL[i]) * (1 - Math.exp(-dt * 2));
  }
  despawn() { this.active = false; this.mesh.count = 0; this.leaping = this.breaching = false; resetBend(this.mesh); }
  threat(push, r) { for (let i = 0; i < this.n; i++) { const t = this.ths[i]; t.x = this.X[i]; t.y = this.Y[i]; t.z = this.Z[i]; t.r = r; push(t); } }
  /** sphere chain of every member (the same contract as Animal.hit in pelagic.js): pushes `pos` out, cancels the inward velocity, returns the impact speed */
  collide(pos, vel, radius) {
    let best = 0;
    for (let i = 0; i < this.n; i++) {
      const L = this.LEN[i]; if (Math.abs(pos.x - this.X[i]) > L || Math.abs(pos.z - this.Z[i]) > L || Math.abs(pos.y - this.Y[i]) > L) continue;
      const cp = Math.cos(this.PIT[i]), fx = Math.sin(this.YAW[i]) * cp, fy = Math.sin(this.PIT[i]), fz = Math.cos(this.YAW[i]) * cp, speed = this.V[i];
      for (let k = 0; k < this.chain.length; k += 2) {
        const r = this.chain[k + 1] * L + radius, sx = this.X[i] + fx * this.chain[k] * L, sy = this.Y[i] + fy * this.chain[k] * L, sz = this.Z[i] + fz * this.chain[k] * L;
        const ox = pos.x - sx, oy = pos.y - sy, oz = pos.z - sz, d2 = ox * ox + oy * oy + oz * oz;
        if (d2 >= r * r) continue;
        const d = Math.sqrt(d2) || 1e-4, nx = ox / d, ny = oy / d, nz = oz / d;
        pos.x = sx + nx * r; pos.y = sy + ny * r; pos.z = sz + nz * r;
        const vn = (vel.x - fx * speed) * nx + (vel.y - fy * speed) * ny + (vel.z - fz * speed) * nz;
        if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; best = Math.max(best, -vn); }
      }
    }
    return best;
  }
}
const BEND_CAP = [0.7, 0.45];

/** Atlantic tarpon: patrols the rim of the flat (a ring round the island), now and then rises, rolls at the surface or leaps, flees a quick sub */
class TarponHerd extends Herd {
  constructor(group, slot) {
    super(group, TARPON, M.tarponGeometry(), 2, { amp: 0.06, freq: 4.2, wave: 4 }, 1.5, [0.34, 0.1, 0.1, 0.13, -0.15, 0.1, -0.35, 0.05]);
    this.slot = slot; this.ring = { x: 0, z: 0, r: 0, lo: 0, hi: 0 }; this.dirn = 1; this.state = 'cruise'; this.st = 0; this.rollT = 20; this.glint = 0; this.rolling = false;
    this.br = new Breach(); this.side = 1; this.jump = false; this.ev = 0;
  }
  /** spot: { x, z } on the ring round `ring` ({ x, z }); n: 1 or 2 (a pair) */
  spawn(site, spot, ring, sub, ctx, forceN) {
    const rng = this.rng = site.rng, R = rng.R, sp = this.sp; this.site = site; this.sid = site.sid;
    this.n = forceN ?? (rng() < 0.3 ? 2 : 1);
    const L0 = R(sp.len[0], sp.len[1]) * sp.over * sizeMul(sp), r = Math.hypot(spot.x - ring.x, spot.z - ring.z);
    this.ring.x = ring.x; this.ring.z = ring.z; this.ring.r = r; this.ring.lo = r - 5; this.ring.hi = r + 10;
    this.dirn = rng.sign(); this.side = rng.sign();
    const a = Math.atan2(spot.z - ring.z, spot.x - ring.x), yaw = Math.atan2(-Math.sin(a) * this.dirn, Math.cos(a) * this.dirn), wl = sea.waterline(spot.x, spot.z);
    for (let i = 0; i < this.n; i++) {
      this.LEN[i] = L0 * (i ? R(0.85, 0.97) : 1); this.PH[i] = R(0, TAU);
      this.X[i] = spot.x - Math.sin(yaw) * i * L0 * 0.9 + Math.cos(yaw) * i * L0 * 0.6; this.Z[i] = spot.z - Math.cos(yaw) * i * L0 * 0.9 - Math.sin(yaw) * i * L0 * 0.6;
      this.Y[i] = wl - R(0.5, 0.9); this.YAW[i] = yaw + R(-0.05, 0.05); this.PIT[i] = 0; this.ROL[i] = 0; this.V[i] = 0.8; this.YR[i] = 0; this.FS[i] = 0;
    }
    this.state = 'cruise'; this.st = 0; this.rollT = R(6, 22) * TUNE.roll; this.glint = 0; this.rolling = this.leaping = this.breaching = false; this.fs = 0; this.t = 0;
    this.mesh.count = this.n; this.active = true;
    for (let i = 0; i < this.n; i++) this.put(i);
    this.flush();
  }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1); const f = ctx.field, R = this.rng.R, X = this.X, Y = this.Y, Z = this.Z, L = this.LEN[0]; this.t += dt;
    let fear = 0; for (let i = 0; i < this.n; i++) fear = Math.max(fear, alarm(sub, X[i], Y[i], Z[i], 0.9));
    this.fs += (fear - this.fs) * (1 - Math.exp(-dt * (fear > this.fs ? 3 : 0.4)));
    this.glint = Math.max(0, this.glint - dt * 1.3); this.mat.emissive.setScalar(this.glint * 0.5);
    const wl = sea.waterline(X[0], Z[0]), need = L * 0.55 + 0.35;
    const g0 = f.heightAt(X[0], Z[0]), st = this.state, ring = this.ring;
    if (st === 'cruise' || st === 'rise' || st === 'flee') {
      if (st !== 'flee' && this.fs > 0.25) { this.state = 'flee'; this.st = R(5, 9); this.rolling = false; }
    }
    // the ring: a point a few metres ahead along the rim; where the water is too shallow ahead the ring moves out, where it is far too deep it comes back in
    const rx = X[0] - ring.x, rz = Z[0] - ring.z, rd = Math.hypot(rx, rz) || 1, a1 = Math.atan2(rz, rx) + this.dirn * 7 / Math.max(rd, 12);
    let wantYaw = Math.atan2(ring.x + Math.cos(a1) * ring.r - X[0], ring.z + Math.sin(a1) * ring.r - Z[0]), spd = 0.85, wantY = wl - 0.55 - 0.2 * Math.sin(this.t * 0.2 + this.PH[0]);
    const la = 4 + this.V[0] * 1.2, dAhead = wl - f.heightAt(X[0] + Math.sin(this.YAW[0]) * la, Z[0] + Math.cos(this.YAW[0]) * la);
    if (dAhead < need) { ring.r = Math.min(ring.hi, ring.r + 5 * dt); wantYaw = Math.atan2(rx, rz); spd = 0.55; }
    else if (dAhead > 14) ring.r = Math.max(ring.lo, ring.r - 2 * dt);
    this.step(dt, f, sub, wl, g0, wantYaw, spd, wantY, rx, rz);
    for (let i = 0; i < this.n; i++) {   // body clearance: above the ground, under the surface unless the animal is rolling or leaping
      const g = i === 0 ? g0 : f.heightAt(X[i], Z[i]), lo = g + this.LEN[i] * 0.28 + 0.08, w = sea.waterline(X[i], Z[i]);
      if (this.state !== 'jump' && this.state !== 'roll') Y[i] = Math.min(Math.max(Y[i], lo), w - this.LEN[i] * 0.1 - 0.04);
      else Y[i] = Math.max(Y[i], lo);
      this.put(i);
    }
    this.flush();
    this.mat.userData.u.uFreq.value = 2.6 + this.V[0] * 1.6;
  }
  /** the state machine of the party: the leader's pose (and a pair's follower beside it) for this frame */
  step(dt, f, sub, wl, g0, wantYaw, spd, wantY, rx, rz) {
    const R = this.rng.R, X = this.X, Y = this.Y, Z = this.Z, L = this.LEN[0];
    switch (this.state) {
      case 'flee': {
        this.st -= dt;
        const away = Math.atan2(X[0] - sub.pos.x, Z[0] - sub.pos.z);
        const d2 = wl - f.heightAt(X[0] + Math.sin(away) * 5, Z[0] + Math.cos(away) * 5);
        this.drive(0, dt, d2 < L * 0.55 + 0.35 ? Math.atan2(rx, rz) : away, 3.4, wl - 0.9, 1.1, 0.6);
        if (this.st <= 0 && this.fs < 0.12) { this.state = 'cruise'; this.rollT = Math.max(this.rollT, R(20, 50) * TUNE.roll); }
        break;
      }
      case 'rise': {
        this.st -= dt; wantY = wl - L * 0.12 - 0.05;
        this.drive(0, dt, wantYaw, 0.5, wantY, 0.5, 0.7);
        if (Math.abs(Y[0] - wantY) < 0.14 || this.st <= 0) {
          if (wl - g0 >= L * 0.8 + 0.6) this.beginRoll(wl, f.heightAt(X[0], Z[0]));
          else { this.state = 'cruise'; this.rollT = R(8, 20) * TUNE.roll; }
        }
        break;
      }
      case 'roll': {   // a lazy roll: the nose and the back come up, the body tips onto its side showing the silver flank, and it slips back under: a ring on the way up, a splash and a glint on the way down
        this.st += dt; const u = Math.min(1, this.st / 1.9), s = Math.sin(Math.PI * u);
        Y[0] = wl - L * 0.12 + L * 0.2 * s; this.PIT[0] = 0.4 * Math.cos(Math.PI * u); this.ROL[0] = this.side * 0.95 * s;
        this.V[0] += (0.7 - this.V[0]) * (1 - Math.exp(-dt)); X[0] += Math.sin(this.YAW[0]) * this.V[0] * dt; Z[0] += Math.cos(this.YAW[0]) * this.V[0] * dt;
        this.leaping = this.rolling = u > 0.18 && u < 0.84;
        if (this.ev === 0 && u > 0.18) { this.ev = 1; this.glint = 1; ripples.add(X[0], Z[0], 0.3, 2.4); bus.emit('splash', { x: X[0], y: wl, z: Z[0], power: 0.1, dir: 'out', vy: 1.2 }); }
        if (this.ev === 1 && u > 0.84) { this.ev = 2; ripples.add(X[0], Z[0], 0.45, 3); bus.emit('splash', { x: X[0], y: wl, z: Z[0], power: 0.16, dir: 'in', vy: -1.5 }); }
        if (u >= 1) { this.state = 'cruise'; this.rolling = this.leaping = false; this.rollT = R(40, 110) * TUNE.roll; this.ROL[0] = 0; }
        break;
      }
      case 'jump': {
        const b = this.br, alive = b.step(dt);
        X[0] = b.x; Y[0] = b.y; Z[0] = b.z; this.PIT[0] = b.pitch; this.ROL[0] = b.roll; this.YAW[0] = b.yaw; this.V[0] = b.vh;
        this.breaching = this.leaping = b.out;
        if (!alive) { this.state = 'cruise'; this.breaching = this.leaping = false; this.rollT = R(50, 120) * TUNE.roll; this.PIT[0] = 0; this.ROL[0] = 0; this.V[0] = 0.8; this.glint = 0.8; }
        break;
      }
      default: {   // cruise
        this.rollT -= dt;
        this.drive(0, dt, wantYaw, spd, wantY, 0.7, 0.4);
        if (this.rollT <= 0 && this.fs < 0.08 && wl - g0 >= L * 0.8 + 0.6) { this.state = 'rise'; this.st = 8; }
      }
    }
    if (this.n > 1) {   // the second fish keeps to the leader's flank, a body behind, and copies its roll
      const cy = Math.cos(this.YAW[0]), sy = Math.sin(this.YAW[0]), tx = X[0] - sy * L * 1.0 + cy * L * 0.7 * this.side, tz = Z[0] - cy * L * 1.0 - sy * L * 0.7 * this.side, d = Math.hypot(tx - X[1], tz - Z[1]);
      const roll = this.state === 'roll' || this.state === 'jump';
      this.drive(1, dt, d > 1.2 ? Math.atan2(tx - X[1], tz - Z[1]) : this.YAW[0], clamp(this.V[0] + (d - 0.6) * 0.6, 0.2, 3.6), roll ? Y[0] : Y[0] + 0.1, 1, 0.8);
      if (roll) this.ROL[1] += (this.ROL[0] * 0.8 - this.ROL[1]) * (1 - Math.exp(-dt * 3));
    }
  }
  beginRoll(wl, g) {
    const R = this.rng.R, L = this.LEN[0]; this.ev = 0; this.side = this.rng.sign();
    const leap = this.forceLeap || R(0, 1) < TUNE.leap; this.forceLeap = false;
    if (leap && wl - g >= 1.6) {
      this.state = 'jump'; this.br.start(this.rng, this.X[0], this.Y[0], this.Z[0], this.YAW[0], L * 3.4, Math.max(0.4, wl - this.Y[0]), 3.2, 0.45, 0.55); this.glint = 1;
    } else { this.state = 'roll'; this.st = 0; }
  }
  /** debug: rise and roll (or leap) now */
  rollNow(jump = false) { if (!this.active || this.state === 'roll' || this.state === 'jump') return false; this.state = 'rise'; this.st = 8; this.rollT = 0; this.forceLeap = jump; return true; }
  sights(emit) {
    for (let i = 0; i < this.n; i++) emit(this.sp, 'big', this.LEN[i] * 1.12, this.X[i], this.Y[i], this.Z[i], { maxDist: 140, minFrac: 0.012, flag: this, info: this.rolling || this.leaping ? INFO_ROLL : undefined });
  }
}

/** Juvenile lemon sharks: 2-5 pups circle round a point of the flat, each on its own radius and phase; any of them bolts from a sub that comes too near and the pack follows, then comes back to circle */
class PupHerd extends Herd {
  constructor(group, slot) {
    super(group, PUP, sharkGeometry('lemon'), 5, { amp: 0.075, freq: 5, wave: 5 }, 1.25, [0.36, 0.08, 0.2, 0.11, 0.02, 0.11, -0.2, 0.07]);
    this.slot = slot; this.cen = { x: 0, z: 0, rc: 4.5 }; this.dirn = 1; this.flee = 0; this.circling = true; this.SP = new Float32Array(5); this.RD = new Float32Array(5); this.PHI = new Float32Array(5);
  }
  spawn(site, spot, sub, ctx, forceN) {
    const rng = this.rng = site.rng, R = rng.R, sp = this.sp, f = ctx.field; this.site = site; this.sid = site.sid;
    this.n = clamp(forceN ?? rng.int(sp.party[0], sp.party[1]), 1, 5);
    this.cen.x = spot.x; this.cen.z = spot.z; this.cen.rc = spot.rc ?? R(3.5, 5.5); this.dirn = rng.sign(); this.flee = 0; this.fs = 0; this.circling = true; this.t = R(0, 50);
    const wl = sea.waterline(spot.x, spot.z), L0 = R(sp.len[0], sp.len[1]) * sp.over * sizeMul(sp);
    for (let i = 0; i < this.n; i++) {
      this.LEN[i] = L0 * R(0.88, 1.1); this.SP[i] = R(0.9, 1.12); this.RD[i] = this.cen.rc * R(0.8, 1.2); this.PHI[i] = (i / this.n) * TAU + R(-0.3, 0.3); this.PH[i] = R(0, TAU);
      const a = this.PHI[i], x = spot.x + Math.cos(a) * this.RD[i], z = spot.z + Math.sin(a) * this.RD[i], g = f.heightAt(x, z);
      this.X[i] = x; this.Z[i] = z; this.Y[i] = Math.max(g + this.LEN[i] * 0.15 + 0.1, wl - 2); this.YAW[i] = Math.atan2(-Math.sin(a) * this.dirn, Math.cos(a) * this.dirn); this.PIT[i] = 0; this.ROL[i] = 0; this.V[i] = 0.6; this.YR[i] = 0; this.FS[i] = 0;
    }
    this.mesh.count = this.n; this.active = true;
    for (let i = 0; i < this.n; i++) this.put(i);
    this.flush();
  }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1); const f = ctx.field, R = this.rng.R, cen = this.cen, X = this.X, Y = this.Y, Z = this.Z; this.t += dt;
    let fear = 0;
    for (let i = 0; i < this.n; i++) { const a = alarm(sub, X[i], Y[i], Z[i], 1.5 * TUNE.shy); this.FS[i] += (a - this.FS[i]) * (1 - Math.exp(-dt * (a > this.FS[i] ? 3 : 0.5))); fear = Math.max(fear, this.FS[i]); }
    if (fear > 0.22 && this.flee <= 0) { this.flee = R(6, 11); this.circling = false; }
    else if (this.flee > 0) { this.flee -= dt; if (this.flee <= 0) this.circling = true; else if (fear > 0.4) this.flee = Math.max(this.flee, 3); }
    const omega = 0.62 / Math.max(2.5, cen.rc);
    for (let i = 0; i < this.n; i++) {
      const L = this.LEN[i], wl = sea.waterline(X[i], Z[i]), g = f.heightAt(X[i], Z[i]), depth = wl - g, tight = depth < L * 0.3 + 0.35;
      let wantYaw, spd;
      if (this.flee > 0) {
        const away = Math.atan2(X[i] - sub.pos.x, Z[i] - sub.pos.z) + 0.35 * Math.sin(this.PH[i] + this.t * 0.6);
        const ah = wl - f.heightAt(X[i] + Math.sin(away) * 4, Z[i] + Math.cos(away) * 4);
        wantYaw = ah < L * 0.3 + 0.45 ? Math.atan2(cen.x - X[i], cen.z - Z[i]) : away; spd = 2.6 * this.SP[i];
      } else {
        const ph = this.PHI[i] + this.dirn * omega * this.SP[i] * this.t + this.dirn * 0.42, tx = cen.x + Math.cos(ph) * this.RD[i], tz = cen.z + Math.sin(ph) * this.RD[i], dd = Math.hypot(tx - X[i], tz - Z[i]);
        wantYaw = tight ? Math.atan2(cen.x - X[i], cen.z - Z[i]) : Math.atan2(tx - X[i], tz - Z[i]); spd = clamp(0.5 * this.SP[i] * (0.7 + dd * 0.5), 0.35, 1.5);
      }
      const hi = wl - L * 0.12 - 0.08, lo = g + L * 0.14 + 0.08, wantY = Math.max(lo, Math.min(hi, Math.max(g + 0.3 + L * 0.2 + 0.1 * Math.sin(this.t * 0.4 + this.PH[i]), wl - 3.5)));
      this.drive(i, dt, wantYaw, spd, wantY, this.flee > 0 ? 1.5 : 0.9, 0.5);
      Y[i] = Math.max(lo, Math.min(Y[i], hi));
      this.put(i);
    }
    this.flush();
    this.mat.userData.u.uFreq.value = 3.6 + this.V[0] * 1.5;
  }
  sights(emit) {
    for (let i = 0; i < this.n; i++) emit(this.sp, 'shark', this.LEN[i] * 1.12, this.X[i], this.Y[i], this.Z[i], { maxDist: 100, minFrac: 0.01, info: this.circling && this.n >= 2 ? INFO_CIRCLE : undefined });
  }
}

// ───────────────────────────── the group ─────────────────────────────
class MangroveFishGroup {
  constructor() { this.id = 'mangrovefish'; this.pools = null; this.live = new Map(); this.fx = null; this.scan = 0.5; this.defs = {}; this.scene = null; this.game = null; this.field = null; this.plan = null; this.all = []; }
  init(game) {
    this.game = game; this.field = game.field; this.scene = game.scene; this.plan = game.fauna.plan;
    const archerGeo = M.archerfishGeometry(), fryGeo = M.fryGeometry();
    this.pools = {
      archerfish: Array.from({ length: KINDS.archerfish.pool }, (_, i) => new Shoal(this, ARCHER, archerGeo, i)),
      nurseryfish: Array.from({ length: KINDS.nurseryfish.pool }, (_, i) => new Shoal(this, NURSERY, fryGeo, i)),
      tarpon: Array.from({ length: KINDS.tarpon.pool }, (_, i) => new TarponHerd(this, i)),
      lemonpup: Array.from({ length: KINDS.lemonpup.pool }, (_, i) => new PupHerd(this, i)),
    };
    for (const k in KINDS) {
      this.defs[k] = this.plan.define('mangrovefish.' + k, { dens: 0, cap: 1, k: KINDS[k].k, win: WINDOW });   // island-bound: one entity site per island, slot and window (dens 0: no cell sites)
      for (const p of this.pools[k]) { p.kind = k; this.all.push(p); }
    }
    game.fauna.addGroup(this);
  }
  /** the jet pool needs the splash feature's uniforms, which init after the groups: made on the first update */
  ensureFx() {
    const g = this.game; if (this.fx || !g.splash || !g.splash.drops) return;
    this.fx = new JetFx(this.scene, g.bubbles.uScale, g.splash.drops.material.uniforms.uTint, this.pools.archerfish.length);
    for (const s of this.pools.archerfish) s.fx = this.fx;
  }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1); this.ensureFx();
    for (let i = 0; i < this.all.length; i++) {
      const p = this.all[i]; if (!p.active) continue;
      if (p instanceof Shoal) p.update(dt, ctx.frame, sub, ctx); else p.update(dt, sub, ctx);
      if (Math.hypot(p.cx - sub.pos.x, p.cz - sub.pos.z) > TUNE.keepR) this.retire(p);
    }
    if (this.fx) this.fx.update(dt);
    if ((this.scan -= dt) <= 0) { this.scan = 0.8; if (sub.pos.y > -40) this.scanIslands(sub, ctx); }
  }
  retire(p) { if (p.key) this.live.delete(p.key); if (p.site) this.plan.release(p.site); p.site = null; p.despawn(); }
  /** the slots of the mangrove islands near the sub that are due in this window (a site admitted by the time of day, the climate and the species weight) and not built yet */
  scanIslands(sub, ctx) {
    const f = ctx.field, plan = this.plan, list = islandsNear(f, sub.pos.x, sub.pos.z, 330, ['mangrove']); let budget = 1;
    for (let q = 0; q < list.length; q++) {
      const isl = list[q]; if (Math.hypot(isl.x - sub.pos.x, isl.z - sub.pos.z) - (isl.rf + 20) > TUNE.spawnR) continue;
      for (const kind in KINDS) {
        const K = KINDS[kind], rate = (K.sp.act[ctx.phase] ?? 1) * spawnMul(K.sp, 'mangrovefish'); if (!(rate > 0)) continue;
        for (let k = 0; k < K.slots; k++) {
          const site = plan.entity(this.defs[kind], isl.id | 0, k); if (site.st !== FRESH) continue;
          if (!plan.admit(site, rate, climateMul(K.sp, isl.x, isl.z))) continue;
          const key = isl.id + '|' + (isl.sx || 0) + '|' + (isl.sz || 0) + '|' + kind + '|' + k; if (this.live.has(key)) continue;
          const spot = SLOT.has(key) ? SLOT.get(key) : budget-- > 0 ? slotSpot(f, plan.seed, isl, kind, k) : undefined;   // (one new place worked out per scan; the key is the one of slotSpot)
          if (spot === undefined) continue;
          if (!spot || Math.hypot(spot.x - sub.pos.x, spot.z - sub.pos.z) > TUNE.spawnR || !loaded(this.game, spot.x, spot.z, 5)) continue;
          const p = this.pools[kind].find((a) => !a.active); if (!p) continue;
          plan.use(site); plan.rngOf(site); p.key = key; this.live.set(key, p);
          this.build(p, kind, site, spot, isl, sub, ctx);
        }
      }
    }
  }
  build(p, kind, site, spot, isl, sub, ctx, n) {
    if (kind === 'tarpon') p.spawn(site, spot, isl, sub, ctx, n);
    else p.spawn(site, spot, sub, ctx, n);
  }
  threats(push) { for (let i = 0; i < this.all.length; i++) { const p = this.all[i]; if (p.active && p.kind === 'tarpon') p.threat(push, 3.5); else if (p.active && p.kind === 'lemonpup') p.threat(push, 2.5); } }
  collide(pos, vel, radius) { let best = 0; for (let i = 0; i < this.all.length; i++) { const p = this.all[i]; if (p.active && p.kind !== 'archerfish' && p.kind !== 'nurseryfish') best = Math.max(best, p.collide(pos, vel, radius)); } return best; }
  sightings(emit) { for (let i = 0; i < this.all.length; i++) if (this.all[i].active) this.all[i].sights(emit); }
  hideAll() { for (const p of this.all) if (p.active) this.retire(p); if (this.fx) this.fx.clear(); }
  /**
   * Test / debug helper (window.__game.mangroveFish.spawnNear): put a school or party of `kind` ('archerfish' | 'nurseryfish' | 'tarpon' | 'lemonpup', short names work) `dist` metres from the sub,
   * `yawOff` radians off its heading, on the first spot with water deep enough for it (`KINDS.need`); n forces the count. Returns the party, or null if there is no such water. It lives where it is:
   * the home of a tarpon is a ring through that spot round the point 14 m to its left.
   */
  spawnNear(kind = 'archerfish', dist = 12, yawOff = 0, sub = this.game.sub, n) {
    kind = ALIAS[kind] || kind; const K = KINDS[kind]; if (!K) return null;
    const f = this.field, head = Math.atan2(sub.fwd.x, sub.fwd.z), site = this.plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R, ctx = { field: f, phase: 'day', threats: this.game.fauna.threats, frame: 0 };
    this.ensureFx();
    for (let k = 0; k < 80; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.6, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, depth = sea.waterline(x, z) - f.heightAt(x, z);
      if (depth < K.need) continue;
      const p = this.pools[kind].find((q) => !q.active) || this.pools[kind][0]; if (p.active) this.retire(p);
      p.key = ''; p.site = null;
      this.build(p, kind, site, kind === 'tarpon' ? { x, z } : { x, z, rc: undefined }, { x: x - Math.cos(a) * 14, z: z + Math.sin(a) * 14 }, sub, ctx, n);
      return p;
    }
    return null;
  }
  /** debug: the slots of the mangrove island `isl` (a record of `field.featuresNear`): [{ kind, slot, x, z, sid, u, admitted }] in the current window (a pure function of the seed, the island and the window) */
  slots(isl) {
    const out = [], plan = this.plan;
    for (const kind in KINDS) for (let k = 0; k < KINDS[kind].slots; k++) { const s = slotSpot(this.field, plan.seed, isl, kind, k), e = plan.entity(this.defs[kind], isl.id | 0, k); out.push({ kind, slot: k, x: s ? +s.x.toFixed(2) : null, z: s ? +s.z.toFixed(2) : null, sid: e.sid, u: +e.u.toFixed(5) }); }
    return out;
  }
}

// Encyclopedia 3D view: the same models, with the in-sea brightness gain
registerModel('archerfish', { geometry: () => M.archerfishGeometry(), tint: new THREE.Color().setScalar(1.15), kind: 'school-member' });
registerModel('nurseryfish', { geometry: () => M.fryGeometry(), tint: new THREE.Color().setScalar(1.3), kind: 'school-member' });
registerModel('tarpon', { geometry: () => M.tarponGeometry(), tint: new THREE.Color().setScalar(1.5), kind: 'single' });
registerModel('lemonpup', { geometry: () => sharkGeometry('lemon'), tint: new THREE.Color().setScalar(1.25), kind: 'single' });

export const mangroveFish = new MangroveFishGroup();
export default { name: 'mangroveFish', init(game) { mangroveFish.init(game); game.mangroveFish = mangroveFish; } };
