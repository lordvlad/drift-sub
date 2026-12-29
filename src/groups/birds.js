import * as THREE from 'three';
import { FAST } from '../spawnplan.js';
import { registerSpecies, spawnMul, sizeMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { registerModel } from '../models/registry.js';
import { registerSetting } from '../settings.js';
import { BIRD_SHEETS } from '../data/bird-sheets.js';
import * as BM from '../models/birds.js';
import { PELAGIC } from './pelagic.js';
import { sea } from '../sea.js';
import { climateMul } from '../climate.js';
import { bus } from '../bus.js';
import { shared } from '../materials.js';

/**
 * Seabirds (fauna.addGroup): brown-hooded and laughing gulls, brown booby, magnificent frigatebird, wandering albatross, Atlantic puffin, brown pelican.
 * One instanced mesh per species (a flap and wing-fold vertex shader, see birdMaterial), a pool of agents per species; birds come in small parties and exist only while the sub is near the surface
 * (no spawn work and everything hidden when it is deep). Per bird state: REST floats on the waves with folded wings, TAKEOFF, FLY (orbits a home point: a cay or islet when one is near, else the
 * spawn point; the albatross has none and glides along the wave crests), LAND, DIVE (booby and pelican: a steep plunge), UNDER (a short dive with a bubble trail), then it floats and rests.
 * Island-bound species (frigatebird, puffin, pelican) spawn near features of type islet / volisland / cay (field.featuresNear); without islands they simply do not appear. Gulls circle a cay when one is near
 * and otherwise rest on the water; booby and albatross need no island at all. Splashes go out on bus 'splash'; `leaping` is true while a bird is in its plunge (the photo scorer reads it).
 * Test helper: __game.birds.spawnNear(id, dist, n, mode) puts a party `dist` metres ahead of the sub (mode: 'rest' | 'fly' | 'dive', island species get a made-up home when no island is near).
 */

// Seeded: every party draws from the stream of the plan site (or island slot) it spawned at (spawnplan.js).
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const TAU = Math.PI * 2;

// zone: what the encyclopedia shows instead of a depth band; late: pages come after every other group's. isl: island types the species is bound to (it only spawns near one); pref: types it likes but does not need.
// cruise: m/s; alt: metres over the waves; rad: orbit radius; flap: wing beat (rad/s) and angle (rad); rest: share of parties that start on the water; hunt: plunge-dives; prof: spawn tilt by submarine.
export const BIRDS = [
  { id: 'browngull', name: 'Brown-hooded gull', cls: 'bird', bird: true, zone: 'Above the waves', where: 'at the surface and in the air', look: 'near the surface, over open water or near islands', late: true,
    min: 0, max: 0, value: 22, weight: 3, len: [0.36, 0.4], span: 0.9, count: [2, 7], pref: ['cay'], cruise: [7, 9], alt: [7, 22], rad: [20, 50], freq: 15, amp: 0.8, flap: 0.6, rest: 0.55,
    act: { night: 0.15, dawn: 0.9, morning: 1.4, day: 1.4, evening: 1 }, prof: { lemon: 1.3, manta: 1, barracuda: 0.8, squid: 0.6 } },
  { id: 'laughinggull', name: 'Laughing gull', cls: 'bird', bird: true, zone: 'Above the waves', where: 'at the surface and in the air', look: 'near the surface, over open water or near islands', late: true,
    min: 0, max: 0, value: 24, weight: 3, len: [0.38, 0.42], span: 1.05, count: [2, 8], pref: ['cay'], cruise: [7, 9.5], alt: [7, 24], rad: [20, 55], freq: 14, amp: 0.8, flap: 0.6, rest: 0.5,
    act: { night: 0.15, dawn: 0.9, morning: 1.4, day: 1.4, evening: 1 }, prof: { lemon: 1.4, manta: 1, barracuda: 0.8, squid: 0.5 } },
  { id: 'pelican', name: 'Brown pelican', cls: 'bird', bird: true, zone: 'Above the waves', where: 'at the surface and in the air', look: 'near the surface, over open water or near islands', late: true,
    min: 0, max: 0, value: 45, weight: 2, len: [1.05, 1.2], span: 2.1, count: [1, 4], isl: ['cay', 'islet'], cruise: [8, 10], alt: [8, 20], rad: [40, 90], freq: 8, amp: 0.55, flap: 0.35, rest: 0.4, hunt: 0.5,
    act: { night: 0.1, dawn: 1.2, morning: 1.4, day: 1.2, evening: 1.1 }, prof: { lemon: 1.4, manta: 1, barracuda: 0.7, squid: 0.4 } },
  { id: 'booby', name: 'Brown booby', cls: 'bird', bird: true, zone: 'Above the waves', where: 'at the surface and in the air', look: 'near the surface, over open water or near islands', late: true,
    min: 0, max: 0, value: 60, weight: 1.6, len: [0.7, 0.8], span: 1.4, count: [1, 3], cruise: [10, 12], alt: [10, 26], rad: [60, 130], freq: 11, amp: 0.55, flap: 0.8, rest: 0.2, hunt: 1,
    act: { night: 0.1, dawn: 1.3, morning: 1.4, day: 1.2, evening: 1.2 }, prof: { lemon: 1.2, manta: 0.8, barracuda: 1.4, squid: 0.6 } },
  { id: 'frigatebird', name: 'Magnificent frigatebird', cls: 'bird', bird: true, zone: 'Above the waves', where: 'at the surface and in the air', look: 'near the surface, over open water or near islands', late: true,
    min: 0, max: 0, value: 70, rare: true, weight: 1, len: [0.95, 1.05], span: 2.3, count: [1, 3], isl: ['cay', 'islet', 'volisland'], cruise: [8, 10], alt: [22, 48], rad: [40, 110], freq: 7, amp: 0.4, flap: 0.12, rest: 0,
    act: { night: 0.1, dawn: 1.2, morning: 1.3, day: 1.3, evening: 1.1 }, prof: { lemon: 1.3, manta: 1, barracuda: 0.8, squid: 0.5 } },
  { id: 'albatross', name: 'Wandering albatross', cls: 'bird', bird: true, zone: 'Above the waves', where: 'at the surface and in the air', look: 'near the surface, over open water or near islands', late: true,
    min: 0, max: 0, value: 110, rare: true, weight: 0.8, len: [1.1, 1.25], span: 3, count: [1, 1], wave: true, far: 500, cruise: [12, 15], alt: [1.2, 5], rad: [0, 0], freq: 6, amp: 0.45, flap: 0.1, rest: 0.25,
    act: { night: 0.3, dawn: 1.2, morning: 1.3, day: 1.2, evening: 1.2 }, prof: { lemon: 0.6, manta: 0.8, barracuda: 1.6, squid: 1.4 } },
  { id: 'puffin', name: 'Atlantic puffin', cls: 'bird', bird: true, zone: 'Above the waves', where: 'at the surface and in the air', look: 'near the surface, over open water or near islands', late: true,
    min: 0, max: 0, value: 90, rare: true, weight: 1, len: [0.28, 0.32], span: 0.55, count: [3, 8], isl: ['islet', 'iceberg'], cruise: [14, 17], alt: [2, 7], rad: [30, 80], freq: 55, amp: 0.9, flap: 1, rest: 0.45,
    act: { night: 0.1, dawn: 1.2, morning: 1.4, day: 1.3, evening: 1.1 }, prof: { lemon: 1, manta: 1, barracuda: 1, squid: 1 } },   // the cold-water bird: it follows the climate now (polar and temperate, northern hemisphere: data/climates.js), no longer the sub's profile
];
registerSpecies(PELAGIC.filter((sp) => sp.late));   // the flying fish page (groups/pelagic.js), then these: new pages come last
registerSpecies(BIRDS);
registerSheets(BIRD_SHEETS);
const GEO = { browngull: BM.browngullGeometry, laughinggull: BM.laughinggullGeometry, booby: BM.boobyGeometry, frigatebird: BM.frigatebirdGeometry, albatross: BM.albatrossGeometry, puffin: BM.puffinGeometry, pelican: BM.pelicanGeometry };
const GAIN = 1.15;   // the model colours are authored for a preview light; above the waves the sun is strong, a small gain keeps the plumage lively

let birdsK = 1;
registerSetting({ id: 'surface.birds', group: 'Surface', label: 'Seabird spawn rate (x, 0 = none)', type: 'number', min: 0, max: 10, step: 0.1, value: 1, toggle: true, apply: (v) => { birdsK = v; } });

// ───────────────────────────── material ─────────────────────────────
/**
 * Lambert with vertex colours plus per-instance wings: instanced attribute aWing = (flap 0..1, fold 0..1). Everything beyond |x| > uShoulder is wing: folded, its span shrinks toward the shoulder (a bird resting
 * on the water or diving); flapping, it rotates about the shoulder by sin(phase) * flap * uAmp with a little lag toward the tip.
 */
function birdMaterial(sp, shoulder) {
  const u = { uFreq: { value: sp.freq }, uAmp: { value: sp.amp }, uShoulder: { value: shoulder } };
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.userData.u = u;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u, { uTime: shared.uTime });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aWing;\nuniform float uTime, uFreq, uAmp, uShoulder;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float ax = abs(position.x), wing = smoothstep(uShoulder, uShoulder + 0.04, ax);
  float rx = max(ax - uShoulder, 0.0), fold = aWing.y;
  float ph = uTime * uFreq + float(gl_InstanceID) * 1.7;
  float ang = sin(ph) * aWing.x * uAmp;
  float run = rx * mix(1.0, 0.16, fold);
  float lag = sin(ph - rx * 3.2) * aWing.x * uAmp * 0.35 * rx;
  transformed.x = mix(position.x, sign(position.x) * (uShoulder + run * cos(ang)), wing);
  transformed.y = position.y + wing * (run * sin(ang) + lag - fold * 0.012);
}`);
  };
  mat.customProgramCacheKey = () => 'bird-wings';
  return mat;
}

// ───────────────────────────── spawn sites ─────────────────────────────
const _g = { x: 0, z: 0 };
const _pm = new THREE.Matrix4(), _pq = new THREE.Quaternion(), _pe = new THREE.Euler(0, 0, 0, 'YXZ'), _pv = new THREE.Vector3(), _ps = new THREE.Vector3();
const REST = 0, TAKEOFF = 1, FLY = 2, LAND = 3, DIVE = 4, UNDER = 5, PERCH = 6;   // PERCH: standing on a ledge of an iceberg (berg-local, game.ice), puffins of the polar north

/** islands near (x, z) of the wanted types (empty when the world has none: the features come from biomes.js islet / volisland / cay places) */
function islandsNear(field, x, z, types, radius) {
  if (!field.featuresNear) return [];
  const l = field.featuresNear(x, z, radius), out = [];
  for (let i = 0; i < l.length; i++) if (types.includes(l[i].type)) out.push(l[i]);
  return out;
}

// ───────────────────────────── one species ─────────────────────────────
class Flock {
  constructor(scene, sp) {
    this.sp = sp; this.cap = sp.count[1] * 2; const n = this.cap;
    this.geo = GEO[sp.id](); this.mat = birdMaterial(sp, BM.BIRD_SHOULDER[sp.id]);
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, n); this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.wing = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2); this.wing.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute('aWing', this.wing);
    this.mesh.renderOrder = 3; scene.add(this.mesh);
    this.P = new Float32Array(n * 3); this.HC = new Float32Array(n * 3); this.SP = new Float32Array(n); this.YAW = new Float32Array(n); this.PIT = new Float32Array(n); this.ROL = new Float32Array(n); this.YR = new Float32Array(n);
    this.ST = new Uint8Array(n); this.ALIVE = new Uint8Array(n); this.TM = new Float32Array(n); this.T2 = new Float32Array(n); this.RAD = new Float32Array(n); this.ALT = new Float32Array(n); this.DIR = new Float32Array(n);
    this.PH = new Float32Array(n); this.FL = new Float32Array(n); this.FLT = new Float32Array(n); this.FOLD = new Float32Array(n); this.SZ = new Float32Array(n); this.CR = new Float32Array(n); this.HT = new Float32Array(n);
    this.BB = new Float32Array(n); this.UD = new Float32Array(n); this.UT = new Float32Array(n); this.AB = new Float32Array(n); this.HOME = new Uint8Array(n);
    this.BG = new Array(n).fill(null); this.HID = new Float64Array(n); this.LX = new Float32Array(n); this.LY = new Float32Array(n); this.LZ = new Float32Array(n); this.LYW = new Float32Array(n);   // perch: the berg, its id, the local spot and heading
    this.RNG = new Array(n).fill(null); this.SID = new Array(n).fill(null);   // per bird: the stream and stable id of its party (shared by the party's members)
    this.nAlive = 0; this.hi = 0; this.scanT = 0; this.def = null; this.leaping = false; this.breaching = false; this.group = null;
  }
  free() { for (let i = 0; i < this.cap; i++) if (!this.ALIVE[i]) return i; return -1; }
  /** a party of n birds around (x, z); home = [x, z] orbit centre (null: free flight); mode 'rest' | 'fly' | 'dive'; the party's stream and id come from `site` */
  spawnParty(x, z, n, home, mode, sub, site, perch = null) {
    const sp = this.sp, col = this.mesh.instanceColor, c = new THREE.Color(), rng = site.rng, R = rng.R, yaw0 = R(0, TAU);
    let first = -1;
    for (let k = 0; k < n; k++) {
      const i = this.free(); if (i < 0) break;
      if (first < 0) first = i;
      const j = i * 3, a = R(0, TAU), d = k === 0 ? 0 : R(1.5, 7) * (mode === 'rest' ? 1 : 2.5);
      const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, wl = sea.waterline(px, pz);
      this.ALIVE[i] = 1; this.nAlive++; this.hi = Math.max(this.hi, i + 1); this.RNG[i] = rng; this.SID[i] = site.sid;
      this.SZ[i] = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.CR[i] = R(sp.cruise[0], sp.cruise[1]); this.PH[i] = R(0, TAU);
      this.RAD[i] = Math.max(R(sp.rad[0], sp.rad[1]), home && home[2] ? home[2] * 0.8 + 15 : 0); this.DIR[i] = rng.sign(); this.HOME[i] = home ? 1 : 0;
      this.HC[j] = home ? home[0] : 0; this.HC[j + 2] = home ? home[1] : 0; this.HC[j + 1] = 0;
      this.YAW[i] = yaw0 + R(-0.4, 0.4); this.PIT[i] = 0; this.ROL[i] = 0; this.YR[i] = 0; this.FOLD[i] = 0; this.FL[i] = 0; this.FLT[i] = 0; this.UD[i] = 0; this.UT[i] = 0; this.AB[i] = 0;
      this.ALT[i] = R(sp.alt[0], sp.alt[1]); this.HT[i] = R(4, 14);
      this.P[j] = px; this.P[j + 2] = pz;
      if (mode === 'rest' && perch) {   // on the ledges of the berg
        const s = perch.spots[Math.floor(R(0, perch.spots.length)) % perch.spots.length], lx = s.x + R(-1.2, 1.2), lz = s.z + R(-1.2, 1.2), h = perch.ice.topY(perch.berg, lx, lz);
        this.ST[i] = PERCH; this.BG[i] = perch.berg; this.HID[i] = perch.berg.id; this.LX[i] = lx; this.LZ[i] = lz; this.LY[i] = h > -1e8 ? h : s.y; this.LYW[i] = s.yaw + R(-1.4, 1.4); this.FOLD[i] = 1; this.TM[i] = R(40, 120); this.SP[i] = 0; this.PIT[i] = 0.3;
        perch.ice.toWorld(perch.berg, lx, this.LY[i] + this.SZ[i] * 0.1, lz, _pv); this.P[j] = _pv.x; this.P[j + 1] = _pv.y; this.P[j + 2] = _pv.z;
      } else if (mode === 'rest') { this.ST[i] = REST; this.P[j + 1] = wl + this.SZ[i] * 0.05; this.FOLD[i] = 1; this.TM[i] = R(12, 60); this.SP[i] = 0; }
      else if (mode === 'dive') { this.ST[i] = DIVE; this.ALT[i] = R(12, 20); this.P[j + 1] = wl + this.ALT[i]; this.SP[i] = this.CR[i] * 1.2; this.FOLD[i] = 1; this.PIT[i] = -0.9; }
      else { this.ST[i] = FLY; this.P[j + 1] = wl + this.ALT[i]; this.SP[i] = this.CR[i]; this.TM[i] = R(25, 90); this.FLT[i] = 1; this.FL[i] = 1; }
      c.setScalar(R(0.92, 1.08) * GAIN); col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true; this.mesh.count = this.hi;
    return first;   // the index of the party's first bird (-1: none could be placed)
  }
  kill(i) {
    this.ALIVE[i] = 0; this.nAlive--; this.RNG[i] = null; this.SID[i] = null; this.BG[i] = null; this.FOLD[i] = 0; this.FL[i] = 0; this.wing.array[i * 2] = 0; this.wing.array[i * 2 + 1] = 0;
    _pm.makeScale(0, 0, 0).toArray(this.mesh.instanceMatrix.array, i * 16);
    while (this.hi > 0 && !this.ALIVE[this.hi - 1]) this.hi--;
    this.mesh.count = this.hi; this.mesh.instanceMatrix.needsUpdate = true; this.wing.needsUpdate = true;
  }
  clear() { for (let i = 0; i < this.cap; i++) if (this.ALIVE[i]) this.kill(i); this.leaping = false; }
  update(dt, sub, game) {
    const sp = this.sp, arr = this.mesh.instanceMatrix.array, w2 = this.wing.array; let leap = false;
    const farD = sp.far || (sp.isl ? 520 : 230);
    for (let i = 0; i < this.hi; i++) {
      if (!this.ALIVE[i]) continue;
      const j = i * 3, rng = this.RNG[i], R = rng.R; let st = this.ST[i], x = this.P[j], y = this.P[j + 1], z = this.P[j + 2], yaw = this.YAW[i], v = this.SP[i], yr = 0, pit = this.PIT[i], rol = 0, L = this.SZ[i];
      const wl = sea.waveSlope(x, z, _g), dS = Math.hypot(x - sub.pos.x, z - sub.pos.z);
      this.TM[i] -= dt;
      if (st === PERCH) {
        const bg = this.BG[i];
        if (bg && bg.id === this.HID[i] && game.ice) { game.ice.toWorld(bg, this.LX[i], this.LY[i] + L * 0.1, this.LZ[i], _pv); x = _pv.x; y = _pv.y; z = _pv.z; yaw = this.LYW[i] + bg.yaw; }
        v = 0; pit = 0.3; this.FOLD[i] += (1 - this.FOLD[i]) * (1 - Math.exp(-dt * 4)); this.FLT[i] = 0;
        if (!bg || bg.id !== this.HID[i] || this.TM[i] <= 0 || (dS < 12 + sub.speed * 2 && sub.speed > 2) || (dS < 5 && sub.speed > 0.8)) { st = TAKEOFF; this.T2[i] = 0; this.BG[i] = null; v = 1.5; this.FLT[i] = 1; this.FL[i] = 1; yaw += R(-0.3, 0.3); }
      } else if (st === REST) {
        y = wl + L * 0.05; v = 0.12; this.FOLD[i] += (1 - this.FOLD[i]) * (1 - Math.exp(-dt * 4)); this.FLT[i] = 0;
        yaw += (0.08 * Math.sin(this.TM[i] * 0.3 + this.PH[i]) + 0.04 * Math.sin(this.TM[i] * 0.77)) * dt;
        const sy = Math.sin(yaw), cy = Math.cos(yaw);
        pit = Math.atan(_g.x * sy + _g.z * cy) * 0.8; rol = Math.atan(_g.x * cy - _g.z * sy) * 0.8;
        if (this.TM[i] <= 0 || (dS < 12 + sub.speed * 2 && sub.speed > 2) || (dS < 5 && sub.speed > 0.8)) { st = TAKEOFF; this.T2[i] = 0; if (L > 0.6) splash(x, wl, z, 0.08, 'out', 2); v = 1.5; this.FLT[i] = 1; this.FL[i] = 1; yaw += R(-0.3, 0.3); }
      } else if (st === TAKEOFF) {
        this.T2[i] += dt; v += (this.CR[i] - v) * (1 - Math.exp(-dt * 0.8)); this.FOLD[i] += (0 - this.FOLD[i]) * (1 - Math.exp(-dt * 3)); this.FLT[i] = 1;
        const want = wl + Math.min(this.ALT[i], 0.5 + 3 * this.T2[i]), dy = (want - y) * 1.4;
        y += clamp(dy, -3, 3) * dt; pit += (clamp(Math.atan2(clamp(dy, -3, 3), v), -0.5, 0.6) - pit) * (1 - Math.exp(-dt * 4));
        x += Math.sin(yaw) * v * dt; z += Math.cos(yaw) * v * dt;
        if (this.T2[i] > 2.2 && y > wl + 1.5) { st = FLY; this.TM[i] = R(25, 90); this.HT[i] = R(4, 14); }
      } else if (st === FLY) {
        this.FOLD[i] += (0 - this.FOLD[i]) * (1 - Math.exp(-dt * 3)); v += (this.CR[i] - v) * (1 - Math.exp(-dt * 0.8));
        // steering: orbit the home point (a cay, an islet, the spawn point), or a wandering straight track (albatross)
        let wantYaw;
        if (this.HOME[i]) {
          const bx = this.HC[j] - x, bz = this.HC[j + 2] - z, d = Math.hypot(bx, bz) || 1, e = clamp((d - this.RAD[i]) / (this.RAD[i] * 0.7 + 1), -1, 1);
          wantYaw = Math.atan2(bx, bz) + this.DIR[i] * (Math.PI / 2) * (1 - e);
        } else wantYaw = yaw + (0.5 * Math.sin(this.TM[i] * 0.11 + this.PH[i]) + 0.3 * Math.sin(this.TM[i] * 0.29)) * dt * 1.2;
        const tr = clamp(angDiff(yaw, wantYaw) * 1.2, -0.5, 0.5); this.YR[i] += (tr - this.YR[i]) * (1 - Math.exp(-dt * 1.5)); yr = this.YR[i]; yaw += yr * dt;
        // height: gulls and boobies hold their altitude with slow swells, the albatross rides the crests (height over the local waves)
        const altW = sp.wave ? this.ALT[i] * (0.6 + 0.8 * (0.5 + 0.5 * Math.sin(this.TM[i] * 0.22 + this.PH[i]))) : this.ALT[i] * (1 + 0.15 * Math.sin(this.TM[i] * 0.07 + this.PH[i]));
        const want = wl + altW, vy = clamp((want - y) * 0.8, -3.5, 3);
        y += vy * dt; pit += (clamp(Math.atan2(vy, v), -0.5, 0.5) - pit) * (1 - Math.exp(-dt * 3));
        x += Math.sin(yaw) * v * dt; z += Math.cos(yaw) * v * dt;
        // wing beats in bursts: a flap spell, then a glide (soaring birds almost never flap)
        this.T2[i] -= dt; if (this.T2[i] <= 0) { const flapping = rng() < sp.flap; this.FLT[i] = flapping ? 1 : 0; this.T2[i] = flapping ? R(1.5, 4) : R(2, 6); }
        if (sp.hunt && this.TM[i] > 0 && (this.HT[i] -= dt) <= 0 && rng() < sp.hunt) { st = DIVE; this.ALT[i] = Math.max(y - wl, 10); }
        else if (this.TM[i] <= 0) {
          if (rng() < sp.rest && this.canLand(game, x, z)) { st = LAND; this.T2[i] = 0; } else this.TM[i] = R(20, 60);
        }
      } else if (st === LAND) {
        this.T2[i] += dt; v += (3 - v) * (1 - Math.exp(-dt * 0.9)); this.FLT[i] = 0.7;
        const vy = clamp((wl + L * 0.05 - y) * 0.7, -3, 1); y += vy * dt; pit += (clamp(Math.atan2(vy, Math.max(v, 1)), -0.4, 0.3) - pit) * (1 - Math.exp(-dt * 3));
        x += Math.sin(yaw) * v * dt; z += Math.cos(yaw) * v * dt; this.FOLD[i] += ((y - wl < 0.6 ? 1 : 0) - this.FOLD[i]) * (1 - Math.exp(-dt * 3));
        if (y - wl < L * 0.05 + 0.1) { st = REST; this.TM[i] = R(25, 90); this.FLT[i] = 0; if (L > 0.6) splash(x, wl, z, 0.07, 'in', -1.5); }
        else if (this.T2[i] > 12) st = FLY, this.TM[i] = R(10, 30);
      } else if (st === DIVE) {   // folded wings, a steep plunge toward the water
        v += (this.CR[i] * 1.5 - v) * (1 - Math.exp(-dt * 1.2)); this.FOLD[i] += (1 - this.FOLD[i]) * (1 - Math.exp(-dt * 6)); this.FLT[i] = 0; pit += (-0.95 - pit) * (1 - Math.exp(-dt * 5));
        const cp = Math.cos(pit); x += Math.sin(yaw) * cp * v * dt; z += Math.cos(yaw) * cp * v * dt; y += Math.sin(pit) * v * dt;
        const wlN = sea.waterline(x, z);
        if (y <= wlN + L * 0.1) {   // the bird hits the water
          st = UNDER; this.UT[i] = 0; this.UD[i] = R(1.1, 1.8); this.AB[i] = R(1.2, 2.6) * (L > 0.9 ? 1.2 : 1); this.BB[i] = 0; y = wlN; v *= 0.7;
          splash(x, wlN, z, L > 0.9 ? 0.5 : 0.38, 'in', -Math.sin(-pit) * v);
        }
        if (this.ST[i] === DIVE && st === DIVE) leap = true;
      } else {   // UNDER: down along a short arc, then back up to float
        const q = this.UT[i] += dt, u = clamp(q / this.UD[i], 0, 1), wlN = sea.waterline(x, z);
        v += (1.2 - v) * (1 - Math.exp(-dt * 2.2)); this.FOLD[i] = 1; this.FLT[i] = 0; x += Math.sin(yaw) * v * dt; z += Math.cos(yaw) * v * dt;
        const yN = wlN - this.AB[i] * Math.sin(Math.PI * u), dy = (yN - y) / Math.max(dt, 1e-3); y = yN; pit += (clamp(Math.atan2(dy, Math.max(v, 2)), -1.1, 1.1) - pit) * (1 - Math.exp(-dt * 6));
        if ((this.BB[i] += dt) > 0.1) { this.BB[i] = 0; if (game.bubbles && game.bubbles.burst) game.bubbles.burst(x, y, z, 0.1, 0.35); }
        if (u < 0.55) leap = true;
        if (u >= 1) { st = REST; this.TM[i] = R(3, 7); y = wlN + L * 0.05; v = 0.1; if (L > 0.6) splash(x, wlN, z, 0.14, 'out', 2); }
      }
      this.ST[i] = st;
      // bank into turns; eased roll
      const want = st === REST || st === UNDER || st === PERCH ? rol : st === DIVE ? 0 : -clamp(Math.atan((v * yr) / 9.81) * 1.1, -0.9, 0.9);
      this.ROL[i] += (want - this.ROL[i]) * (1 - Math.exp(-dt * (st === REST ? 6 : 3)));
      this.FL[i] += (this.FLT[i] - this.FL[i]) * (1 - Math.exp(-dt * 5)); this.PIT[i] = pit; this.SP[i] = v; this.YAW[i] = yaw;
      this.P[j] = x; this.P[j + 1] = y; this.P[j + 2] = z;
      _pq.setFromEuler(_pe.set(-pit, yaw, this.ROL[i])); _pm.compose(_pv.set(x, y, z), _pq, _ps.setScalar(L)); _pm.toArray(arr, i * 16);
      w2[i * 2] = this.FL[i]; w2[i * 2 + 1] = this.FOLD[i];
      if (dS > farD) this.kill(i);
    }
    this.leaping = leap;
    if (this.hi > 0) { this.mesh.instanceMatrix.needsUpdate = true; this.wing.needsUpdate = true; }
  }
  /** open water below (not over a shoal or land) */
  canLand(game, x, z) { return game.field.heightAt(x, z) < -1.5; }
  sights(emit, sub) {
    const sp = this.sp;
    for (let i = 0; i < this.hi; i++) {
      if (!this.ALIVE[i]) continue;
      const j = i * 3, st = this.ST[i], flying = st !== REST && st !== UNDER && st !== PERCH, plunge = (st === DIVE && this.P[j + 1] - sea.waterline(this.P[j], this.P[j + 2]) < 3) || (st === UNDER && this.UT[i] < 0.6);
      emit(sp, 'bird', (flying ? sp.span * 0.8 : this.SZ[i] * 1.2), this.P[j], this.P[j + 1], this.P[j + 2], { maxDist: 260, minFrac: 0.004, flag: plunge ? this : null, info: plunge ? { plunge: true } : null });
    }
  }
}

// ───────────────────────────── the group ─────────────────────────────
const splash = (x, y, z, power, dir, vy) => bus.emit('splash', { x, y, z, power, dir, vy });

/** island parties a flock can have per island and 10-minute window (each is admitted by the spawn multiplier on its own roll) */
const ISLAND_SLOTS = 4;
/** candidate parties per km2 per window at multiplier 1 for the species that need no island, calibrated by simulation against the timer system this replaced (spawn counts of a cruising sub, see CONTRIBUTING.md) */
const DENS = { browngull: 0.61, laughinggull: 0.65, booby: 0.6, albatross: 0.83 };
/** share of the island slots admitted at multiplier 1 (`k` of the island-bound definitions, calibrated like DENS) */
const ISLAND_K = { pelican: 0.0605, frigatebird: 0.139, puffin: 0.252 };
const water = (site, rng, field) => field.heightAt(site.x, site.z) < -2.5;

/** the first bird of a party as a plan.follow anchor: alive while that bird still belongs to the party, x / z read live from the flock's arrays (made once per party, nothing per frame) */
class PartyAnchor {
  constructor(f, i, sid) { this.f = f; this.i = i; this.sid = sid; }
  get active() { return this.f.ALIVE[this.i] === 1 && this.f.SID[this.i] === this.sid; }
  get x() { return this.f.P[this.i * 3]; }
  get z() { return this.f.P[this.i * 3 + 2]; }
}

class BirdGroup {
  constructor() { this.id = 'birds'; this.flocks = []; this.game = null; this.by = {}; this.t = 0; this.isles = []; this.islT = 0; }
  init(game) {
    this.game = game; this.fauna = game.fauna;
    const plan = game.fauna.plan; let k = 0;
    for (const sp of BIRDS) {
      const f = new Flock(game.scene, sp); f.group = this; this.flocks.push(f); this.by[sp.id] = f; f.scanT = 0.13 * k++;
      // island-bound species: one site per island, slot and window (plan.entity); the others: cell sites on the old 70-190 m ring (the old island rule for gulls lives in spawnSite)
      f.def = plan.define(`birds.${sp.id}`, { dens: sp.isl ? 0 : DENS[sp.id], win: sp.isl ? undefined : FAST, k: sp.isl ? ISLAND_K[sp.id] : 1, cap: 3, minD: 70, maxD: 190, test: sp.isl ? null : water, species: () => sp.id, clim: sp });
    }
    game.fauna.addGroup(this);
  }
  /** spawn-rate multiplier of a species: time of day, species weight, the sub's profile, the user settings */
  rate(f, ctx) { const sp = f.sp; return (sp.act[ctx.phase] ?? 1) * (sp.prof[ctx.profile] ?? 1) * (sp.weight / 2) * spawnMul(sp, 'birds') * birdsK; }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1);
    if (sub.pos.y < -40) {   // deep: nothing above the waves is seen, nothing is simulated or spawned
      for (const f of this.flocks) if (f.nAlive) f.clear();
      return;
    }
    const shallow = sub.pos.y > -14, plan = this.fauna.plan;
    if (shallow && (this.islT -= dt) <= 0) { this.islT = 1; this.isles = ctx.field.featuresNear ? ctx.field.featuresNear(sub.pos.x, sub.pos.z, 420) : this.isles; }   // one island query a second for the three island species
    for (const f of this.flocks) {
      if (f.nAlive) f.update(dt, sub, this.game);
      if (!shallow || f.nAlive >= f.sp.count[1]) continue;   // new parties only while the sub is near the surface, one party at a time (per species)
      if ((f.scanT -= dt) > 0) continue;
      f.scanT = 0.5;
      const rate = this.rate(f, ctx);
      if (!(rate > 0)) continue;
      if (f.sp.isl) this.claimIsland(f, sub, ctx.field, rate);
      else { const site = plan.claim(f.def, sub, rate, ctx.field, ctx); if (site) this.spawnSite(f, site, sub, ctx.field); }
    }
  }
  /** the first island of the species' types near the sub (<= 420 m) with a fresh, admitted slot gets a party */
  claimIsland(f, sub, field, rate) {
    const plan = this.fauna.plan, types = f.sp.isl, L = this.isles;
    for (let i = 0; i < L.length; i++) {
      const it = L[i]; if (!types.includes(it.type)) continue;
      for (let k = 0; k < ISLAND_SLOTS; k++) {
        const s = plan.entity(f.def, (it.id ?? 0) | 0, k);
        if (!plan.admit(s, rate, climateMul(f.sp, it.x, it.z))) continue;   // the island's climate
        plan.use(s); plan.rngOf(s);
        this.spawnSite(f, s, sub, field, it);
        return;
      }
    }
  }
  /**
   * A party for `site` (a plan site, an island slot or a debug site): around island `it` for the island birds; gulls (`pref`) circle a cay within 250 m of the site when one is there and the party stays inside
   * the bird's despawn distance; the rest take the site itself. False when the island has no open water around it. All choices are drawn from site.rng.
   */
  spawnSite(f, site, sub, field, it = null, count = null, mode = null) {
    const sp = f.sp, rng = site.rng, R = rng.R, farD = sp.far || (sp.isl ? 520 : 230);
    let home = null, x = site.x, z = site.z;
    if (!it && sp.pref) {
      const l = islandsNear(field, x, z, sp.pref, 250);
      if (l.length) { const c = rng.pick(l); if (Math.hypot(c.x - sub.pos.x, c.z - sub.pos.z) < farD - 15) it = c; }
    }
    if (it) {
      let ok = false;
      const big = !!(it.f && it.f.big);
      home = [it.x, it.z, big ? it.r * 1.25 : it.r || 0];   // a big island: the circling flight stays outside its shore
      const a0 = big ? Math.atan2(sub.pos.z - it.z, sub.pos.x - it.x) : 0;   // ... and the party forms on the side the sub is on
      for (let k = 0; k < 10 && !ok; k++) { const a = big ? a0 + R(-0.6, 0.6) : R(0, TAU), d = (it.r || 0) * (big ? 1.02 + 0.03 * k : 0.6 + 0.12 * k) + R(5, 25); x = it.x + Math.cos(a) * d; z = it.z + Math.sin(a) * d; ok = field.heightAt(x, z) < -2.5; }
      if (!ok) return false;
    } else if (sp.isl) return false;   // island-bound and no island: the species does not appear
    else if (!sp.wave) home = [x + R(-30, 30), z + R(-30, 30)];
    const n = count ?? rng.int(sp.count[0], sp.count[1]);
    let perch = null;   // a party at an iceberg may sit on its ledges (the live berg and its spots, game.ice)
    if (it && it.type === 'iceberg' && this.game.ice) { const l = this._pb || (this._pb = []); this.game.ice.near(it.x, it.z, 12, l); for (const b of l) if (b.id === it.id) { const sl = this.game.ice.spots(b, 3); if (sl.length) perch = { ice: this.game.ice, berg: b, spots: sl }; break; } }
    const i0 = f.spawnParty(x, z, n, home, mode || (rng() < sp.rest ? 'rest' : 'fly'), sub, site, perch);
    if (i0 >= 0 && !it) this.fauna.plan.follow(site, new PartyAnchor(f, i0, site.sid));   // a party at a cell site: its first bird is the anchor (island parties belong to their island slot)
    return true;
  }
  sightings(emit) { for (const f of this.flocks) if (f.nAlive) f.sights(emit, this.game.active); }
  hideAll() { for (const f of this.flocks) f.clear(); }
  /** the whole party is out of the water: true while one of the birds plunges (booby, pelican) */
  get leaping() { return this.flocks.some((f) => f.leaping); }
  /**
   * Test helper (window.__game.birds.spawnNear): a party of `n` of species `id` `dist` metres ahead of the sub (+- `yawOff` radians), mode 'rest' | 'fly' | 'dive' (default: by species).
   * An island species gets a made-up home point when no island is near. Returns the flock. Uses a debug site: the plan's own sites are not touched.
   */
  spawnNear(id = 'laughinggull', dist = 40, n = 3, mode = null, yawOff = 0, sub = this.game.active) {
    const f = this.by[id], head = Math.atan2(sub.fwd.x, sub.fwd.z) + yawOff, x = sub.pos.x + Math.sin(head) * dist, z = sub.pos.z + Math.cos(head) * dist;
    const site = this.fauna.plan.debugSite(x, z), R = site.rng.R;
    f.spawnParty(x, z, n, f.sp.wave ? null : [x + R(-20, 20), z + R(-20, 20)], mode || (f.sp.rest > 0.5 ? 'rest' : 'fly'), sub, site);
    return f;
  }
}

for (const sp of BIRDS) registerModel(sp.id, { geometry: GEO[sp.id], tint: new THREE.Color().setScalar(GAIN), kind: 'single' });

export const birds = new BirdGroup();
export default { name: 'birds', init(game) { birds.init(game); game.birds = birds; } };
