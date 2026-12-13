import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm } from '../fauna.js';
import { registerSpecies, spawnMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { CUTTLEFISH_SHEETS } from '../data/cuttlefish-sheets.js';
import { cuttlefishGeometry } from '../models/cuttlefish.js';
import { registerModel } from '../models/registry.js';

/**
 * Common cuttlefish (Sepia officinalis), a fauna group (fauna.addGroup) with two parties of one or two animals; every animal has its own mesh and its own skin material.
 *   hover  0.5-2 m above the seabed, drifting slowly forward and backward on the ripple of the fin skirt, camouflaged (mottled, blended toward the colour of the seabed beneath) while still;
 *          now and then passing-cloud zebra bands run down the body
 *   swim   a short trip to another spot
 *   face   a calm sub within ~17 m: it turns to face it, keeps 3-5 m away, waves its arms and shows the zebra bands
 *   jet    a sub rushing close: it flashes dark, releases a puff of ink (a short-lived cloud of particles) and jets backward, tail-first, head toward the sub
 * Skin shader: the creature material (src/materials.js) patched with a fin-skirt wave, arm waving, mantle breathing / jet squeeze and a fragment colour pass (camouflage, zebra, startle flush).
 * Mantle length 0.25-0.45 m; the model (total length 1, mantle 0.72) is scaled by len / 0.72.
 */

const R = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const TAU = Math.PI * 2;
/** squared travel (m) after which a cached seabed value may be wrong by the clearance `cl` the animal keeps above it (terrain slope up to about 1.5); 0 when it has no clearance left */
const clipTravel = (cl) => (cl > 0 ? Math.min(2.25, cl * cl * 0.44) : 0);

// ───────────────────────────── species ─────────────────────────────
export const CUTTLEFISH = [
  { id: 'cuttlefish', name: 'Common cuttlefish', cls: 'cuttlefish', min: 3, max: 40, value: 90, weight: 3, len: [0.25, 0.45], party: [1, 2], sens: 0.4,
    first: [8, 30], next: [35, 100], act: { night: 1.2, dawn: 1.3, morning: 1, day: 0.9, evening: 1.3 } },
];
const SP = CUTTLEFISH[0];
const GAIN = 1.45;   // the vertex colours are authored for the model preview; the sea is darker
const MANTLE = 0.72; // share of the model's length that is mantle
registerSpecies(CUTTLEFISH);
registerSheets(CUTTLEFISH_SHEETS);

// ───────────────────────────── skin material ─────────────────────────────
const VERT_DECL = /* glsl */`
attribute vec2 aSk;
uniform float uFinPh, uFinA, uArmPh, uArm, uSpread, uBr;
varying vec3 vObj;
varying vec3 vSk;`;
// fin skirt: a travelling wave along z, growing toward the free edge; mantle: breathing / jet squeeze; arms: sway and splay, growing toward the tips
const VERT_BODY = /* glsl */`
{
  vObj = position; vSk = vec3(aSk.y, aSk.x, normal.y);
  float fa = aSk.x * aSk.x;
  transformed.y += sin(position.z * 21.0 + uFinPh) * uFinA * fa * (0.45 + 0.55 * smoothstep(0.2, -0.3, position.z));
  float mz = smoothstep(0.26, 0.14, position.z) * (1.0 - aSk.x);
  transformed.xy *= 1.0 + uBr * mz;
  float aw = smoothstep(0.34, 0.5, position.z), aq = aw * aw;
  transformed.x = transformed.x * (1.0 + uSpread * aw * 1.7) + sin(uArmPh + position.z * 10.0 + position.x * 45.0) * uArm * aq;
  transformed.y = transformed.y * (1.0 + uSpread * aw * 1.3) + cos(uArmPh * 0.83 + position.z * 9.0 + position.y * 45.0 + 1.3) * uArm * aq * 0.8;
}
#include <project_vertex>`;
const FRAG_DECL = /* glsl */`
uniform float uCam, uZeb, uZph, uStart;
uniform vec3 uBg, uSeed;
varying vec3 vObj;
varying vec3 vSk;
float ckH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float ckN(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(ckH(i), ckH(i + vec3(1., 0., 0.)), f.x), mix(ckH(i + vec3(0., 1., 0.)), ckH(i + vec3(1., 1., 0.)), f.x), f.y),
             mix(mix(ckH(i + vec3(0., 0., 1.)), ckH(i + vec3(1., 0., 1.)), f.x), mix(ckH(i + vec3(0., 1., 1.)), ckH(i + vec3(1., 1., 1.)), f.x), f.y), f.z);
}`;
// colour pass (linear albedo, so fog and lighting treat it like every other creature and the terrain):
//  camouflage  blend toward the albedo of the seabed below (uBg, same colours as src/terrain.js) with dark mottles and pale speckles
//  zebra       dark bands wobbling across the back and travelling toward the tail ("passing clouds")
//  startle     dark flush over the whole skin with a pale rim on the fin skirt
const FRAG_BODY = /* glsl */`#include <color_fragment>
{
  float dors = smoothstep(-0.25, 0.45, vSk.z) * vSk.x;
  float front = smoothstep(0.34, 0.2, vObj.z);
  vec3 p = vObj + uSeed;
  float n1 = ckN(p * vec3(26.0, 20.0, 26.0)), n2 = ckN(p * 62.0 + 7.3), mot = n1 * 0.65 + n2 * 0.35;
  vec3 col = diffuseColor.rgb;
  float cam = uCam * vSk.x * mix(0.6, 1.0, dors);
  vec3 bg = uBg * (0.8 + 0.45 * mot);
  col = mix(col, bg, 0.84 * cam);
  col *= 1.0 - 0.4 * cam * smoothstep(0.5, 0.68, n1) * dors;
  col += 0.1 * cam * smoothstep(0.72, 0.82, n2) * dors;
  float ph = vObj.z * 40.0 + vObj.x * 7.0 + uZph + 3.0 * ckN(vec3(vObj.x * 9.0, 0.3, vObj.z * 4.0) + uSeed);
  float sn = sin(ph), zk = uZeb * dors * mix(0.55, 1.0, front);
  col = mix(col, min(col * 1.6 + 0.03, vec3(1.0)), 0.5 * smoothstep(-0.2, -0.85, sn) * zk);
  col = mix(col, vec3(0.05, 0.034, 0.026), 0.78 * smoothstep(0.2, 0.75, sn) * zk);
  float st = uStart * vSk.x;
  col = mix(col, vec3(0.05, 0.034, 0.03), 0.92 * st * mix(0.65, 1.0, dors));
  col = mix(col, vec3(0.7, 0.64, 0.55), 0.75 * st * smoothstep(0.78, 1.0, vSk.y));
  diffuseColor.rgb = col;
}`;

function skinMaterial() {
  const mat = makeCreatureMaterial({ amp: 0, freq: 1, wave: 1 }), u = mat.userData.u, base = mat.onBeforeCompile;
  Object.assign(u, {
    uFinPh: { value: 0 }, uFinA: { value: 0 }, uArmPh: { value: 0 }, uArm: { value: 0 }, uSpread: { value: 0 }, uBr: { value: 0 },
    uCam: { value: 0 }, uZeb: { value: 0 }, uZph: { value: 0 }, uStart: { value: 0 }, uBg: { value: new THREE.Color(0.6, 0.5, 0.35) }, uSeed: { value: new THREE.Vector3() },
  });
  mat.onBeforeCompile = (shader) => {
    base(shader);   // adds every uniform in `u`
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>' + VERT_DECL).replace('#include <project_vertex>', VERT_BODY);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>' + FRAG_DECL).replace('#include <color_fragment>', FRAG_BODY);
  };
  mat.customProgramCacheKey = () => 'cuttlefish';
  return mat;
}

// ───────────────────────────── seabed colour (what the skin blends toward) ─────────────────────────────
const SAND = new THREE.Color(0xe3cf9a), DEEP = new THREE.Color(0x6b7378), ROCK = new THREE.Color(0x7d7872), REEFSAND = new THREE.Color(0xcdc196);
const _s = { k: 0, r: 0, g: 0, b: 0, glow: 0 };
/** The terrain's own albedo at (x, z) (same recipe as buildTerrain in src/terrain.js, without the fine noise). */
function seabedTone(f, x, z, out) {
  const h = f.heightAt(x, z), dx = f.heightAt(x + 1.6, z) - f.heightAt(x - 1.6, z), dz = f.heightAt(x, z + 1.6) - f.heightAt(x, z - 1.6), ny = 3.2 / Math.hypot(dx, 3.2, dz);
  const rm = f.rockAt(x, z), reef = f.reefAt(x, z), dep = clamp((-h - 18) / 55, 0, 1);
  out.copy(SAND).lerp(REEFSAND, reef * 0.6).lerp(DEEP, dep * 0.75);
  out.lerp(ROCK, Math.max(clamp((0.93 - ny) / 0.12, 0, 1), rm * 0.55 * clamp((0.985 - ny) / 0.05, 0, 1)));
  if (f.surfaceAt) { _s.k = 0; f.surfaceAt(x, z, _s); if (_s.k > 0) { out.r += (_s.r - out.r) * _s.k; out.g += (_s.g - out.g) * _s.k; out.b += (_s.b - out.b) * _s.k; } }
  return out;
}

// ───────────────────────────── ink ─────────────────────────────
/** A pool of soft dark sprites; a release is a handful of them billowing apart, drifting up a little and fading out in about six seconds. */
function puffTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  for (const [x, y, r, a] of [[32, 32, 30, 0.8], [24, 28, 18, 0.5], [40, 36, 17, 0.5], [34, 22, 14, 0.4], [28, 42, 15, 0.4]]) {   // a lumpy blob with a soft rim
    const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(0.55, `rgba(255,255,255,${a * 0.55})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; return tex;
}
class Ink {
  constructor(scene, n = 40) {
    const tex = puffTexture();
    this.p = Array.from({ length: n }, () => {
      const mesh = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0x2b1e14, transparent: true, opacity: 0, depthWrite: false }));
      mesh.frustumCulled = false; mesh.visible = false; scene.add(mesh);
      return { mesh, age: 9, life: 1, r0: 0.1, r1: 0.5, vel: new THREE.Vector3(), sq: 1, alive: false };
    });
    this.next = 0;
  }
  /** release a cloud at (x, y, z): `n` puffs of about `size` metres */
  emit(x, y, z, size, n = 9) {
    for (let i = 0; i < n; i++) {
      const q = this.p[this.next++ % this.p.length], m = q.mesh;
      q.age = 0; q.life = R(4.5, 6.5); q.r0 = size * R(0.15, 0.25); q.r1 = size * R(0.55, 0.95); q.alive = true;
      m.position.set(x + R(-0.5, 0.5) * size * 0.4, y + R(-0.3, 0.3) * size * 0.3, z + R(-0.5, 0.5) * size * 0.4);
      q.vel.set(R(-1, 1), R(-0.2, 0.6), R(-1, 1)).multiplyScalar(size * 0.9 * R(0.3, 1));
      q.sq = R(0.75, 1); m.material.rotation = R(0, TAU); m.visible = true;
    }
  }
  update(dt) {
    for (const q of this.p) {
      if (!q.alive) continue;
      q.age += dt; const k = q.age / q.life, m = q.mesh;
      if (k >= 1) { q.alive = false; m.visible = false; m.material.opacity = 0; continue; }
      m.position.addScaledVector(q.vel, dt); q.vel.multiplyScalar(Math.exp(-dt * 1.7)); m.position.y += dt * 0.07;
      const r = q.r0 + (q.r1 - q.r0) * (1 - (1 - k) * (1 - k));
      m.scale.set(r * 2, r * 2 * q.sq, 1);
      m.material.opacity = 0.34 * smooth(0, 0.07, k) * (1 - smooth(0.4, 1, k));
    }
  }
  clear() { for (const q of this.p) { q.alive = false; q.mesh.visible = false; } }
}

// ───────────────────────────── one animal ─────────────────────────────
const _bg = new THREE.Color();
class Cuttle {
  constructor(scene, geo) {
    this.mat = skinMaterial(); this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.rotation.order = 'YXZ'; scene.add(this.mesh);
    this.pos = new THREE.Vector3(); this.active = false; this.len = 0.35; this.size = this.len / MANTLE;
    this.force = null;   // test helper: { cam?, zeb?, start? } pins skin values
    this.bgTarget = new THREE.Color();
    this.fc = 0; this.cG = { ok: false, f: 0, x: 0, z: 0, v: 0, yaw: 0 }; this.cW = { ok: false, f: 0, x: 0, z: 0, hdg: 0, bad: false };   // cached seabed probes (groundY, heading window check)
  }
  /** (re)start as a fresh animal at (x, z) */
  reset(x, z, g, yaw) {
    const u = this.mat.userData.u;
    this.len = R(SP.len[0], SP.len[1]); this.size = this.len / MANTLE; this.mesh.scale.setScalar(this.size);
    this.pos.set(x, g + R(0.6, 1.6), z); this.yaw = yaw; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.v = 0; this.jv = 0;
    this.state = 'hover'; this.st = R(12, 40); this.t = R(0, 100); this.phi = R(0, TAU); this.alt = R(0.7, 1.6);
    this.hdg = yaw; this.hdgT = R(6, 16); this.fs = 0; this.faceCool = R(0, 20); this.inkCool = 0; this.jetT = 0; this.pulse2 = false;
    this.cam = 0.6; this.zeb = 0; this.zebT = R(10, 40); this.zebDur = 0; this.zebAmt = 0.8; this.zebSpd = 3; this.zph = R(0, TAU); this.start = 0;
    this.arm = 0; this.spread = 0; this.armPh = R(0, TAU); this.finPh = R(0, TAU); this.finDir = 1; this.br = 0; this.tone = 0; this.wp = null; this.safe = { x, z };
    this.cG.ok = this.cW.ok = false; this.force = null; this.off = [R(0.8, 1.6) * (Math.random() < 0.5 ? -1 : 1), -R(0.5, 1.4)];
    u.uSeed.value.set(R(0, 60), R(0, 60), R(0, 60));
    this.mat.color.setRGB(GAIN * R(0.92, 1.08), GAIN * R(0.92, 1.05), GAIN * R(0.88, 1.05));
    this.pushUniforms(0);
  }
  activate() { this.active = true; this.mesh.visible = true; this.place(); }
  deactivate() { this.active = false; this.mesh.visible = false; }
  place() { this.mesh.position.copy(this.pos); this.mesh.rotation.set(-this.pitch, this.yaw, this.roll); }
  distTo(sub) { return Math.hypot(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z); }
  /**
   * seabed height under and around the body, in the direction of travel. Cached: re-probed every 8 frames when it drifts (every 4 above 0.8 m/s, every frame in a jet), at once when
   * the animal travelled far enough to eat its clearance over the seabed (at most 0.25 m, see clipTravel) or turned by more than 0.3 rad since.
   */
  groundY(f) {
    const c = this.cG, dx = this.pos.x - c.x, dz = this.pos.z - c.z, av = Math.abs(this.v);
    if (c.ok && this.fc < c.f && dx * dx + dz * dz < Math.min(0.0625, clipTravel(this.pos.y - c.v - 0.3)) && Math.abs(this.yaw - c.yaw) < 0.3) return c.v;
    const L = this.size, ax = Math.sin(this.yaw), az = Math.cos(this.yaw), x = this.pos.x, z = this.pos.z, e = 0.45 * L + 0.3 + av * 0.8, s = Math.sign(this.v) || 1;
    let g = f.heightAt(x, z);
    g = Math.max(g, f.heightAt(x + ax * e, z + az * e), f.heightAt(x - ax * e, z - az * e), f.heightAt(x + ax * e * 3 * s, z + az * e * 3 * s), f.heightAt(x + az * 0.3 * L, z - ax * 0.3 * L), f.heightAt(x - az * 0.3 * L, z + ax * 0.3 * L));
    c.ok = true; c.x = x; c.z = z; c.v = g; c.yaw = this.yaw; c.f = this.fc + (av > 2 ? 1 : av > 0.8 ? 4 : 8);
    return g;
  }
  inWindow(f, x, z) { const d = -f.heightAt(x, z); return d >= SP.min + 0.5 && d <= SP.max; }
  startJet(sub, group) {
    this.state = 'jet'; this.jetT = 0; this.st = R(2.4, 3.0); this.jv = R(3.3, 3.9); this.pulse2 = false; this.fs *= 0.4; this.zebT = R(10, 30); this.zebDur = 0;
    if (this.inkCool <= 0) {
      const ax = Math.sin(this.yaw), az = Math.cos(this.yaw);
      group.ink.emit(this.pos.x + ax * 0.2 * this.size, this.pos.y - 0.02, this.pos.z + az * 0.2 * this.size, 0.3 + 0.9 * this.size, 8);
      this.inkCool = R(7, 12);
    }
  }
  /** one step of behaviour; `lead` is the first animal of the party (this animal itself if it leads) */
  update(dt, sub, f, lead, group) {
    this.fc++; this.t += dt; this.st -= dt; this.hdgT -= dt; this.zebT -= dt; this.faceCool -= dt; this.inkCool -= dt;
    const e1 = (k) => 1 - Math.exp(-dt * k);
    const fr = alarm(sub, this.pos.x, this.pos.y, this.pos.z, SP.sens);
    this.fs += (fr - this.fs) * e1(fr > this.fs ? 3 : 0.4);
    const bx = sub.pos.x - this.pos.x, bz = sub.pos.z - this.pos.z, ds = Math.hypot(bx, bz), toSub = Math.atan2(bx, bz);
    const dist3 = Math.hypot(ds, sub.pos.y - this.pos.y);
    // ---- state changes ----
    if (this.state !== 'jet' && this.fs > 0.45) this.startJet(sub, group);
    else if (this.state === 'jet' && this.st <= 0) { this.state = 'hover'; this.st = R(12, 30); this.faceCool = R(12, 30); }
    else if ((this.state === 'hover') && this.faceCool <= 0 && dist3 < 17 && sub.speed < 2.6 && this.fs < 0.2) { this.state = 'face'; this.st = R(14, 28); this.zebT = Math.min(this.zebT, 0.5); }
    else if (this.state === 'face' && (this.st <= 0 || dist3 > 24 || sub.speed > 3.4 || this.fs > 0.3)) { this.state = 'hover'; this.st = R(15, 40); this.faceCool = R(35, 80); }
    else if (this.state === 'swim' && (this.st <= 0 || !this.wp || Math.hypot(this.wp.x - this.pos.x, this.wp.z - this.pos.z) < 1.5)) { this.state = 'hover'; this.st = R(18, 45); this.wp = null; }
    else if (this.state === 'hover' && this.st <= 0) {
      if (lead === this && Math.random() < 0.6 && this.pickWp(f)) { this.state = 'swim'; this.st = 45; } else this.st = R(10, 25);   // only a leader sets out; its partner keeps station beside it
    }
    if (Math.floor(this.t * 0.5) !== Math.floor((this.t - dt) * 0.5) && this.inWindow(f, this.pos.x, this.pos.z)) this.safe = { x: this.pos.x, z: this.pos.z };
    // ---- what it wants: heading, signed speed (negative = tail first), agility ----
    let wantYaw = this.yaw, wantV = 0, turn = 0.7, agile = 1.4, acc = 0.9, targetPitch = 0;
    const st = this.state;
    if (st === 'jet') {
      this.jetT += dt;
      if (!this.pulse2 && this.jetT > 1.0 && dist3 < 10) { this.jv = Math.max(this.jv, R(2.3, 2.9)); this.pulse2 = true; }
      this.jv *= Math.exp(-dt / 0.8); wantV = -this.jv; this.v = wantV;
      wantYaw = toSub; turn = 3.4; agile = 5; targetPitch = 0.12;
    } else if (st === 'face') {
      wantYaw = toSub; turn = 1.5; agile = 2;
      const hold = 3.6 + 0.8 * Math.sin(this.phi);
      wantV = clamp((ds - hold) * 0.45, -0.45, 0.5); acc = 1.2;
      targetPitch = clamp((sub.pos.y - this.pos.y) / Math.max(1, ds), -0.3, 0.3) * 0.6;
    } else {
      if (this.hdgT <= 0) { this.hdgT = R(9, 24); this.hdg = this.yaw + R(-1.3, 1.3); }
      const fx = Math.sin(this.hdg), fz = Math.cos(this.hdg);
      const cw = this.cW;   // does the heading keep to the depth window? re-checked every 10 frames, when the heading changes or after 1 m of travel
      if (!cw.ok || this.fc >= cw.f || cw.hdg !== this.hdg || (this.pos.x - cw.x) ** 2 + (this.pos.z - cw.z) ** 2 > 1) { cw.ok = true; cw.f = this.fc + 10; cw.x = this.pos.x; cw.z = this.pos.z; cw.hdg = this.hdg; cw.bad = !this.inWindow(f, this.pos.x + fx * 5, this.pos.z + fz * 5) || !this.inWindow(f, this.pos.x - fx * 5, this.pos.z - fz * 5); }
      if (cw.bad) { this.hdg = Math.atan2(this.safe.x - this.pos.x, this.safe.z - this.pos.z) + R(-0.3, 0.3); this.hdgT = R(6, 12); }
      wantYaw = this.hdg; wantV = 0.17 * Math.sin(this.t * 0.11 + this.phi) + 0.07 * Math.sin(this.t * 0.37 + this.phi * 2);
      if (st === 'swim') {
        wantYaw = Math.atan2(this.wp.x - this.pos.x, this.wp.z - this.pos.z); wantV = 0.45; turn = 0.9; acc = 1.1;
      } else if (lead !== this) {   // a pair stays together: keep a loose station beside the leader
        const cy = Math.cos(lead.yaw), sy = Math.sin(lead.yaw), tx = lead.pos.x + cy * this.off[0] + sy * this.off[1], tz = lead.pos.z - sy * this.off[0] + cy * this.off[1], d = Math.hypot(tx - this.pos.x, tz - this.pos.z);
        if (d > 1.0) { wantYaw = Math.atan2(tx - this.pos.x, tz - this.pos.z); wantV = clamp((d - 0.6) * 0.5, 0, 0.7); } else { wantYaw = lead.yaw; wantV = lead.v * 0.9; }
      }
      if (this.fs > 0.08 && ds < 4) { wantYaw = toSub; wantV = -0.4; turn = 1.2; }   // an uneasy cuttlefish backs off while keeping the intruder in view
    }
    // ---- motion ----
    if (st !== 'jet') this.v += clamp(wantV - this.v, -acc * dt, acc * dt);
    this.yawRate += (clamp(angDiff(this.yaw, wantYaw), -1, 1) * turn - this.yawRate) * e1(agile);
    this.yaw += this.yawRate * dt;
    this.pos.x += Math.sin(this.yaw) * this.v * dt; this.pos.z += Math.cos(this.yaw) * this.v * dt;
    const g = this.groundY(f), alt = this.alt + 0.3 * Math.sin(this.t * 0.17 + this.phi) + (st === 'jet' ? 0.35 : 0), ty = g + alt, dy = ty - this.pos.y;
    this.pos.y += dy * Math.min(1, dt * (dy > 0 ? 4 : 1.2));
    if (this.pos.y < g + 0.3) this.pos.y = g + 0.3;
    if (this.pos.y > -1.4) this.pos.y = -1.4;
    this.pitch += (targetPitch + clamp(-dy * 0.05, -0.15, 0.15) - this.pitch) * e1(2.5);
    this.roll += (clamp(-this.yawRate * 0.25, -0.25, 0.25) - this.roll) * e1(2);
    this.place();
    // ---- skin and fins ----
    this.skin(dt, st, ds, g, f);
    if (ds > 195) return false;
    return true;
  }
  /** choose a trip target 8-25 m away on seabed inside the depth window */
  pickWp(f) {
    for (let k = 0; k < 8; k++) {
      const a = k < 5 ? this.yaw + R(-1.2, 1.2) : R(0, TAU), d = R(6, 16), x = this.pos.x + Math.sin(a) * d, z = this.pos.z + Math.cos(a) * d;
      if (this.inWindow(f, x, z) && this.inWindow(f, (x + this.pos.x) / 2, (z + this.pos.z) / 2)) { this.wp = { x, z }; return true; }
    }
    return false;
  }
  skin(dt, st, ds, g, f) {
    const e1 = (k) => 1 - Math.exp(-dt * k), u = this.mat.userData.u, still = Math.abs(this.v) < 0.25, jet = st === 'jet', face = st === 'face', F = this.force;
    // zebra bands: a random display now and then, always while facing a calm sub
    if (this.zebDur > 0) { this.zebDur -= dt; if (this.zebDur <= 0) this.zebAmt = 0; }
    else if (this.zebT <= 0 && !jet) { this.zebDur = R(5, 11); this.zebAmt = R(0.5, 1); this.zebSpd = R(2, 4.5); this.zebT = this.zebDur + R(14, 45); }
    const zebTarget = jet ? 0 : face ? Math.max(this.zebAmt, 0.7) : this.zebDur > 0 ? this.zebAmt : 0;
    this.zeb += (zebTarget - this.zeb) * e1(zebTarget > this.zeb ? 1.3 : 0.5); this.zph += dt * (this.zebSpd + 0.5 * Math.abs(this.v));
    // startle flush: a little when something fast is near, full in a jet, then a slow fade
    const startTarget = jet ? 1 : clamp((this.fs - 0.08) / 0.35, 0, 1) * 0.75;
    this.start += (startTarget - this.start) * e1(startTarget > this.start ? 7 : 0.35);
    // camouflage: only when still, calm and not displaying
    const camTarget = still && !jet && !face && this.fs < 0.08 && this.start < 0.12 && this.zeb < 0.15 ? 1 : 0;
    this.cam += (camTarget - this.cam) * e1(camTarget > this.cam ? 0.45 : 1.6);
    if (Math.floor((this.t + this.phi) * 2) !== Math.floor((this.t + this.phi - dt) * 2)) seabedTone(f, this.pos.x, this.pos.z, this.bgTarget);   // every 0.5 s (partners out of step)
    _bg.copy(this.bgTarget); u.uBg.value.lerp(_bg, e1(1.2));
    // fins: a wave along the skirt, toward the tail when moving ahead and toward the head when backing; arms: wave when facing the sub, otherwise held together
    const sp = Math.min(1, Math.abs(this.v) / 0.6);
    if (Math.abs(this.v) > 0.03) this.finDir = this.v >= 0 ? 1 : -1;
    this.finPh += dt * this.finDir * (4.2 + 5 * sp + (jet ? 3 : 0)); u.uFinPh.value = this.finPh;
    u.uFinA.value += ((jet ? 0.005 : 0.012 + 0.02 * sp) - u.uFinA.value) * e1(3);
    this.armPh += dt * (face ? 4.2 : 1.6); u.uArmPh.value = this.armPh;
    this.arm += ((face ? 0.05 : jet ? 0 : 0.008) - this.arm) * e1(2.5); this.spread += ((face ? 0.45 + 0.4 * Math.sin(this.t * 1.1 + this.phi) : 0) - this.spread) * e1(2.5);
    this.br += ((jet ? -0.11 * clamp(this.jv / 3.4, 0, 1) : 0.011 * Math.sin(this.t * 2.3 + this.phi)) - this.br) * e1(jet ? 12 : 6);
    this.pushUniforms(dt, F);
  }
  pushUniforms(dt, F = this.force) {
    const u = this.mat.userData.u;
    u.uCam.value = F && F.cam !== undefined ? F.cam : this.cam; u.uZeb.value = F && F.zeb !== undefined ? F.zeb : this.zeb; u.uStart.value = F && F.start !== undefined ? F.start : this.start;
    u.uZph.value = this.zph; u.uArm.value = this.arm; u.uSpread.value = this.spread; u.uBr.value = this.br;
  }
  /** sphere-chain collision with the sub (see Animal.hit in groups/pelagic.js); a bump startles it */
  hit(pos, vel, radius) {
    if (!this.active) return 0;
    const L = this.size, cp = Math.cos(this.pitch), fx = Math.sin(this.yaw) * cp, fy = Math.sin(this.pitch), fz = Math.cos(this.yaw) * cp;
    if (Math.abs(pos.x - this.pos.x) > L + radius || Math.abs(pos.z - this.pos.z) > L + radius || Math.abs(pos.y - this.pos.y) > L + radius) return 0;
    let best = 0;
    for (const [z, r0] of CHAIN) {
      const r = r0 * L + radius, sx = this.pos.x + fx * z * L, sy = this.pos.y + fy * z * L, sz = this.pos.z + fz * z * L;
      const ox = pos.x - sx, oy = pos.y - sy, oz = pos.z - sz, d2 = ox * ox + oy * oy + oz * oz;
      if (d2 >= r * r) continue;
      const d = Math.sqrt(d2) || 1e-4, nx = ox / d, ny = oy / d, nz = oz / d;
      pos.x = sx + nx * r; pos.y = sy + ny * r; pos.z = sz + nz * r;
      const vn = (vel.x - fx * this.v) * nx + (vel.y - fy * this.v) * ny + (vel.z - fz * this.v) * nz;
      if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; best = Math.max(best, -vn); }
    }
    if (best > 0) this.fs = Math.max(this.fs, 0.8);
    return best;
  }
}
const CHAIN = [[0.0, 0.12], [-0.2, 0.11], [0.24, 0.07], [0.4, 0.03]];   // [z, radius] in model units

// ───────────────────────────── a party: one or two animals ─────────────────────────────
class Party {
  constructor(group, scene, geo) {
    this.group = group; this.members = [new Cuttle(scene, geo), new Cuttle(scene, geo)];
    this.n = 0; this.active = false; this.timer = R(SP.first[0], SP.first[1]);
  }
  get live() { return this.members.slice(0, this.n); }
  spawn(spot, sub, n) {
    this.n = n;
    const yaw = R(0, TAU);
    this.members.forEach((m, i) => {
      if (i >= n) { if (m.active) m.deactivate(); return; }
      const a = R(0, TAU), d = i ? R(1.2, 2.4) : 0, x = spot.x + Math.sin(a) * d, z = spot.z + Math.cos(a) * d;
      m.reset(x, z, this.group.field.heightAt(x, z), yaw + R(-0.3, 0.3)); m.activate();
    });
    this.active = true;
  }
  despawn() { this.active = false; for (const m of this.members) if (m.active) m.deactivate(); this.timer = R(SP.next[0], SP.next[1]); }
  update(dt, sub, ctx) {
    const lead = this.members[0]; let gone = false;
    for (const m of this.live) if (!m.update(dt, sub, ctx.field, lead, this.group)) gone = true;
    if (gone) this.despawn();
  }
}

// ───────────────────────────── spawn sites ─────────────────────────────
const _b = {};
function biomeOf(f, x, z) {
  if (f.biomeAt) return f.biomeAt(x, z, _b);
  const reef = f.reefAt(x, z), rock = f.rockAt(x, z);
  _b.reef = reef; _b.bigreef = 0; _b.open = Math.max(0, 1 - reef - rock * 0.5); _b.vent = 0; _b.magma = 0; _b.trench = 0;
  return _b;
}
/** Sandy flats, seagrass meadows and reef edges suit it; vents, lava and trenches do not; steep seabed is skipped. */
function suitability(f, x, z) {
  const b = biomeOf(f, x, z);
  if ((b.vent || 0) > 0.2 || (b.magma || 0) > 0.2 || (b.trench || 0) > 0.2) return 0;
  const sx = (f.heightAt(x + 4, z) - f.heightAt(x - 4, z)) / 8, sz = (f.heightAt(x, z + 4) - f.heightAt(x, z - 4)) / 8;
  if (Math.hypot(sx, sz) > 0.5) return 0;
  const meadow = f.meadowAt ? f.meadowAt(x, z) : 0;
  return 0.5 + 0.5 * Math.max(meadow, (b.reef || 0) * 0.7, f.rockAt(x, z) * 0.4);
}
/** a place 85-140 m from the sub (never in plain sight) with seabed inside the depth window */
function findSpot(f, sub, minD = 85, maxD = 140) {
  const head = Math.atan2(sub.fwd.x, sub.fwd.z); let best = null;
  for (let i = 0; i < 10; i++) {
    const a = head + R(-2.4, 2.4), d = R(minD, maxD), x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, g = f.heightAt(x, z);
    if (-g < SP.min || -g > SP.max) continue;
    const s = suitability(f, x, z) * R(0.75, 1);
    if (s > 0.2 && (!best || s > best.s)) best = { x, z, g, s };
  }
  return best;
}

// ───────────────────────────── the group ─────────────────────────────
class CuttlefishGroup {
  constructor() { this.id = 'cuttlefish'; this.parties = []; this.fauna = null; this.field = null; this.ink = null; }
  init(game) {
    this.fauna = game.fauna; this.field = game.field; this.game = game;
    const geo = cuttlefishGeometry();
    this.ink = new Ink(game.scene);
    for (let i = 0; i < 2; i++) { const p = new Party(this, game.scene, geo); if (i) p.timer += R(30, 80); this.parties.push(p); }
    game.fauna.addGroup(this);
  }
  /** spawn-rate multiplier: time of day and species weight */
  rate(ctx) { return (SP.act[ctx.phase] ?? 1) * (SP.weight / 2) * spawnMul(SP, 'cuttlefish'); }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1);
    for (const p of this.parties) {
      if (p.active) { p.update(dt, sub, ctx); continue; }
      p.timer -= dt * this.rate(ctx);
      if (p.timer > 0) continue;
      const spot = findSpot(ctx.field, sub);
      if (spot) p.spawn(spot, sub, Math.random() < 0.35 ? 2 : 1); else p.timer = R(3, 9);
    }
    this.ink.update(dt);
  }
  threats(push) { for (const p of this.parties) if (p.active) for (const m of p.live) push({ x: m.pos.x, y: m.pos.y, z: m.pos.z, r: 2 }); }
  collide(pos, vel, radius) { let best = 0; for (const p of this.parties) if (p.active) for (const m of p.live) best = Math.max(best, m.hit(pos, vel, radius)); return best; }
  /** the skin blends into the seabed while it holds still, so it is only recognised from closer by; a sighting reports the whole animal (arm tips to mantle end) */
  sightings(emit) {
    for (const p of this.parties) if (p.active) for (const m of p.live) if (m.active) emit(SP, 'big', m.size * 1.05, m.pos.x, m.pos.y, m.pos.z, { maxDist: 44 - 14 * m.cam, minFrac: 0.012 });
  }
  hideAll() { for (const p of this.parties) if (p.active) p.despawn(); this.ink.clear(); }
  /**
   * Test / debug helper (window.__game.cuttlefish.spawnNear): put a party of n (1-2) cuttlefish `dist` metres from the sub, `yawOff` radians off its heading, on seabed inside the depth window.
   * Returns the party, or null if no seabed in the window was found.
   */
  spawnNear(id = 'cuttlefish', dist = 8, n = 1, yawOff = 0, sub = this.game.sub) {
    const f = this.field, p = this.parties[0]; if (p.active) p.despawn();
    const head = Math.atan2(sub.fwd.x, sub.fwd.z);
    for (let k = 0; k < 40; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d, g = f.heightAt(x, z);
      if (-g >= SP.min && -g <= SP.max) { p.spawn({ x, z, g }, sub, n); return p; }
    }
    return null;
  }
  /** Test / debug helper: pin the skin of every live animal ({ cam, zeb, start } 0..1; any field omitted stays automatic; pose(null) releases). */
  pose(skin) { for (const p of this.parties) for (const m of p.live) { m.force = skin ? { ...skin } : null; m.pushUniforms(0); } }
}

// Encyclopedia 3D view: the same model, tinted with the in-sea brightness gain
registerModel(SP.id, { geometry: () => cuttlefishGeometry(), tint: new THREE.Color().setScalar(GAIN), kind: 'single' });

export const cuttlefish = new CuttlefishGroup();
export default { name: 'cuttlefish', init(game) { cuttlefish.init(game); game.cuttlefish = cuttlefish; } };
