import * as THREE from 'three';
import { shared } from '../materials.js';
import { alarm } from '../fauna.js';
import { sizeMul } from '../species.js';
import { registerSetting } from '../settings.js';
import { baseGeometry, KRILL_MODEL_LEN } from '../models/crustaceans.js';
import { sea } from '../sea.js';
import { drift } from '../drift.js';

/**
 * A krill swarm (groups/crustaceans.js owns it): thousands of tiny translucent shrimps in ONE draw call. Every member is an instance of a 32 triangle body; the whole cloud is a function of two per-member vectors
 * (`aS` = home spot in the unit ball + phase, `aT` = yaw / pitch jitter, size jitter, speed) and a few uniforms, so the CPU only moves the swarm's centre: no per-member position, no per-member physics.
 * The vertex shader places a member at its home spot scaled to the cloud's radii, lets it drift on its own small orbit, swirls the cloud slowly and breathes it (pulse), flicks the tail (part 1 about the joint),
 * turns the body about the swarm's heading with its own jitter and finally pushes it out of up to four moving spheres (the sub, a whale, a dolphin pod, a shark): a member inside a sphere is placed on its surface, the ones
 * just outside bunch up a little, so the cloud parts round the hull and closes behind it. The swarm is a roaming 'animal' (`plan.follow`): it drifts at 0.3-0.5 m/s and migrates with the day (shallow at night, deeper by day), never
 * within `KRILL.clear` of the seabed, and is a sonar / hydrophone contact of kind 'school'. Whales and dolphins steer to it (src/fauna.js `feeders`).
 * Member size: the swarm cloud is oversized (wide and dense), the members are not: `KRILL.len` m long (setting size.krill scales it live), translucent, so they read as krill and not as small fish.
 */
export const KRILL = {
  members: 2600, len: 0.1, floor: 26, clear: 9, radii: [[5.5, 8], [2.4, 3.4], [5.5, 8]], speed: [0.3, 0.5],
  farK: 22,
  night: 7, day: [14, 26],   // centre depth (m): at night just under the surface, by day this much of the seabed's depth within these limits
  ring: 3,                   // swarms alive at once is the group's swarm pool
  drift: 1,                  // share of the local water flow (drift.js) that carries a swarm: krill drift with the water
};
let memberK = 1;
registerSetting({ id: 'krill.members', group: 'Misc', label: 'Krill swarm: members per swarm (x)', type: 'number', min: 0.1, max: 2.5, step: 0.05, value: 1, apply: (v) => { memberK = v; } });
let swarmK = 1;
registerSetting({ id: 'krill.radius', group: 'Misc', label: 'Krill swarm: size of the cloud (x)', type: 'number', min: 0.3, max: 3, step: 0.05, value: 1, apply: (v) => { swarmK = v; } });
const MAX = 4600;
const KSP = { id: 'krill' };
const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

const VERT_DECL = /* glsl */`
attribute vec3 aK;
attribute vec4 aD;
attribute vec4 aS;
attribute vec4 aT;
uniform float uLen, uBeat, uWob, uBreath, uFar;
uniform vec3 uR;
uniform vec4 uDist[4];
varying float vDepth;`;
const VERT_NORMAL = /* glsl */`
float kYaw = aT.x + 0.25 * sin(uTime * 0.45 + aS.w * 6.2831), kPit = aT.y + 0.2 * sin(uTime * 0.6 + aS.w * 11.0);
float kcy = cos(kYaw), ksy = sin(kYaw), kcp = cos(kPit), ksp = sin(kPit);
mat3 kR = mat3(kcy, 0.0, -ksy, 0.0, 1.0, 0.0, ksy, 0.0, kcy) * mat3(1.0, 0.0, 0.0, 0.0, kcp, ksp, 0.0, -ksp, kcp);
vec3 objectNormal = kR * vec3(normal);`;
const VERT_BEGIN = /* glsl */`
vec3 mp = position;
if (aK.x > 0.5) {
  float fl = sin(uTime * uBeat * (0.8 + 0.4 * aT.w) + aS.w * 6.2831) * 0.5 * aK.z;
  vec3 q = mp - aD.xyz; float c = cos(fl), s = sin(fl);
  mp = aD.xyz + vec3(q.x, q.y * c - q.z * s, q.y * s + q.z * c);
}
vec3 transformed = kR * (mp * (uLen * aT.z * uFar));
{
  vec3 h = aS.xyz * uR * (1.0 + uBreath * sin(uTime * 0.55 + length(aS.xyz) * 2.5));
  float sw = uTime * 0.05 * (1.25 - length(aS.xyz)), sc = cos(sw), ss = sin(sw);
  h.xz = vec2(h.x * sc - h.z * ss, h.x * ss + h.z * sc);
  vec3 pos = h + vec3(sin(uTime * 0.7 + aS.w * 40.0), sin(uTime * 0.5 + aS.w * 23.0), cos(uTime * 0.6 + aS.w * 31.0)) * uWob;
  float rnd = fract(aS.w * 91.7);
  for (int i = 0; i < 4; i++) {
    vec4 d = uDist[i];
    if (d.w > 0.0) {
      vec3 v = pos - d.xyz; float l = length(v) + 1e-4, r = d.w * (1.0 + 0.12 * rnd);
      pos = d.xyz + v / l * (l < r ? r * 1.09 : l + 0.3 * max(0.0, 1.3 * r - l));
    }
  }
  transformed += pos;
}
vDepth = 0.0;`;
const FRAG_EMISSIVE = /* glsl */`#include <emissivemap_fragment>
totalEmissiveRadiance += uGlow * vec3(1.0, 0.5, 0.22);`;

/** every swarm has its own material (own radii and disturbers in its uniforms) */
function material() {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.88, depthWrite: false, side: THREE.DoubleSide });
  const u = { uLen: { value: 0.1 }, uBeat: { value: 9 }, uWob: { value: 0.3 }, uBreath: { value: 0.05 }, uFar: { value: 1 }, uR: { value: new THREE.Vector3(8, 3, 8) }, uDist: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, 0)) }, uGlow: { value: 0 } };
  mat.userData.u = u;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u, { uTime: shared.uTime });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;\n' + VERT_DECL)
      .replace('#include <beginnormal_vertex>', VERT_NORMAL).replace('#include <begin_vertex>', VERT_BEGIN);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uGlow;').replace('#include <emissivemap_fragment>', FRAG_EMISSIVE);
  };
  mat.customProgramCacheKey = () => 'krill-swarm';
  return mat;
}

const UNIT = [[0.5, 0, 0], [-0.5, 0.1, 0.2], [0.1, 0.35, -0.5], [0.0, -0.2, 0.6], [0.55, -0.15, 0.45], [-0.45, 0.05, -0.5], [0.3, 0.1, 0.1], [-0.2, -0.1, 0.15], [0.7, 0.2, -0.2], [-0.7, -0.2, 0.0], [0.0, 0.0, -0.8], [0.1, 0.0, 0.85]];
const _v = new THREE.Vector3();

export class KrillSwarm {
  constructor(group, sp) {
    this.group = group; this.sp = sp; this.active = false; this.sid = ''; this.site = null; this.rng = null;
    const base = baseGeometry('krill'), g = new THREE.InstancedBufferGeometry();
    g.setIndex(base.index); for (const k of ['position', 'normal', 'color', 'aK', 'aD']) g.setAttribute(k, base.getAttribute(k));
    this.S = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); this.T = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
    g.setAttribute('aS', this.S); g.setAttribute('aT', this.T); g.instanceCount = 0;
    this.geo = g;
    const m = material(), u = m.userData.u;
    this.u = u; this.mat = m;
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = true; this.mesh.visible = false; this.mesh.renderOrder = 2; group.scene.add(this.mesh);
    this.c = new THREE.Vector3(); this.yaw = 0; this.v = 0; this.n = 0; this.R = new THREE.Vector3(8, 3, 8); this.radius = 9; this.len = 9;
    this.tx = 0; this.ty = 0; this.fear = 0; this.hole = 0; this.whaleNear = false; this.sink = false; this.t = 0; this.dbg = false;
    this.dr = new Float32Array(4);   // eased radius of each disturber slot: sub, whale, pod, shark
    this.holeAny = 0;
  }
  deactivate() { this.active = false; this.mesh.visible = false; this.geo.instanceCount = 0; this.dr.fill(0); }
  /** a swarm at the site, or for a debug site (opt.dbg) at the given depth; false when there is no room (the sea floor too close under the cloud) */
  spawn(field, site, sub, opt = {}) {
    const G = this.group, rng = this.rng = site.def ? G.plan.rngOf(site) : site.rng, R = rng.R; this.site = site; this.sid = site.sid; this.dbg = !!opt.dbg;
    const K = swarmK, rx = R(...KRILL.radii[0]) * K, ry = R(...KRILL.radii[1]) * K, rz = R(...KRILL.radii[2]) * K;
    this.R.set(rx, ry, rz); this.radius = Math.max(rx, rz) * 1.05;
    const n = Math.min(MAX, Math.round((opt.n || KRILL.members) * memberK)), S = this.S.array, T = this.T.array;
    for (let i = 0; i < n; i++) {   // a point in the unit ball, denser toward the middle
      let x, y, z, l2; do { x = R(-1, 1); y = R(-1, 1); z = R(-1, 1); l2 = x * x + y * y + z * z; } while (l2 > 1 || l2 < 1e-6);
      const k = Math.pow(l2, 0.12) ; S[i * 4] = x * k; S[i * 4 + 1] = y * k; S[i * 4 + 2] = z * k; S[i * 4 + 3] = R(0, 1);
      T[i * 4] = R(-0.6, 0.6); T[i * 4 + 1] = R(-0.4, 0.4); T[i * 4 + 2] = R(0.8, 1.25); T[i * 4 + 3] = R(0.8, 1.25);
    }
    this.S.needsUpdate = true; this.T.needsUpdate = true; this.n = n; this.geo.instanceCount = n;
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.max(rx, ry, rz) * 1.5 + 4);
    const g = field.heightAt(site.x, site.z), y0 = opt.y !== undefined ? opt.y : this.targetY(g, G.phase);
    this.c.set(site.x, y0, site.z); this.yaw = R(0, TAU); this.v = R(...KRILL.speed); this.t = R(0, 100); this.fear = 0; this.dr.fill(0); this.holeAny = 0; this.whaleNear = false;
    this.ty = y0; this.sink = !!opt.dbg;
    this.len = this.radius; this.mesh.position.copy(this.c); this.mesh.rotation.y = this.yaw; this.mesh.visible = true; this.active = true;
    this.u.uR.value.copy(this.R); this.u.uDist.value.forEach((d) => d.set(0, 0, 0, 0));
    return true;
  }
  /** where the cloud's centre wants to be: just under the surface at night, deeper by day (by dusk and dawn in between), never within KRILL.clear of the seabed */
  targetY(ground, phase) {
    const night = phase === 'night' ? 1 : phase === 'dawn' || phase === 'evening' ? 0.6 : 0, floor = -ground, day = clamp(floor * 0.5, KRILL.day[0], KRILL.day[1]);
    const depth = night * KRILL.night + (1 - night) * day + 0 * floor;
    return Math.max(-Math.max(depth, this.R.y + 3.5), ground + this.R.y + KRILL.clear);
  }
  /** a disturber slot: where (world x, y, z) and how big (radius r, 0 = none); eased in and out, written in the swarm's frame */
  slot(k, dt, x, y, z, r) {
    this.dr[k] += (r - this.dr[k]) * (1 - Math.exp(-dt * (r > this.dr[k] ? 5 : 1.2)));
    const d = this.u.uDist.value[k], rr = this.dr[k] < 0.05 ? 0 : this.dr[k];
    if (rr === 0) { d.w = 0; return; }
    _v.set(x - this.c.x, y - this.c.y, z - this.c.z); _v.applyAxisAngle(THREE.Object3D.DEFAULT_UP, -this.yaw);
    d.set(_v.x, _v.y, _v.z, rr);
  }
  update(dt, sub, G, ctx) {
    const field = G.field, fauna = G.game.fauna, act = G.game.active || sub;
    this.t += dt;
    // --- drift: slow, with a gently wandering heading; away from a sub that rushes at it ---
    const f = alarm(act, this.c.x, this.c.y, this.c.z, 0.9);
    this.fear += (f - this.fear) * (1 - Math.exp(-dt * (f > this.fear ? 3 : 0.4)));
    const away = Math.atan2(this.c.x - act.pos.x, this.c.z - act.pos.z);
    let want = this.yaw + 0.25 * Math.sin(this.t * 0.05) + 0.15 * Math.sin(this.t * 0.13 + 1);
    if (this.fear > 0.1) want = away;
    const e = angDiff(this.yaw, want); this.yaw += clamp(e, -0.1 * dt, 0.1 * dt) * (1 + this.fear * 3);
    const sp = this.v * (1 + this.fear * 1.2);
    this.c.x += Math.sin(this.yaw) * sp * dt; this.c.z += Math.cos(this.yaw) * sp * dt;
    drift.carry(this.c, KRILL.drift, dt);
    const g = Math.max(field.heightAt(this.c.x, this.c.z), field.heightAt(this.c.x + this.R.x, this.c.z), field.heightAt(this.c.x - this.R.x, this.c.z), field.heightAt(this.c.x, this.c.z + this.R.z), field.heightAt(this.c.x, this.c.z - this.R.z));
    if (!this.dbg) this.ty = this.targetY(g, G.phase);
    else this.ty = Math.max(this.ty, g + this.R.y + 3);
    const dy = clamp(this.ty - this.c.y, -1, 1) * 0.12; this.c.y += dy * dt * 4;   // up to ~0.5 m/s toward its depth, slower near it
    const cap = sea.waterline(this.c.x, this.c.z) - this.R.y - 1.2; if (this.c.y > cap) this.c.y = cap;
    this.mesh.position.copy(this.c); this.mesh.rotation.y = this.yaw;
    // --- the disturbers: the sub, a whale, the nearest pod, the nearest shark ---
    const reach = this.radius + 8, dx0 = act.pos.x - this.c.x, dz0 = act.pos.z - this.c.z, dsub = Math.hypot(dx0, act.pos.y - this.c.y, dz0);
    this.slot(0, dt, act.pos.x, act.pos.y, act.pos.z, dsub < reach + (act.radius ?? 1) ? 1.6 + (act.radius ?? 0.9) * 1.2 + act.speed * 0.5 : 0);
    const w = fauna.whale; let wr = 0;
    if (w.active && Math.hypot(w.pos.x - this.c.x, w.pos.y - this.c.y, w.pos.z - this.c.z) < reach + w.len * 0.5) wr = w.len * 0.3 + 1.6;
    this.slot(1, dt, w.pos.x, w.pos.y, w.pos.z, wr);
    let pod = null, pd = 1e9; for (const p of fauna.pods) if (p.active) { const d = Math.hypot(p.pos.x - this.c.x, p.pos.y - this.c.y, p.pos.z - this.c.z); if (d < pd) { pd = d; pod = p; } }
    this.slot(2, dt, pod ? pod.pos.x : 0, pod ? pod.pos.y : 0, pod ? pod.pos.z : 0, pod && pd < reach + pod.len * 2 ? pod.len * 1.2 + 1.6 : 0);
    let sh = null, sd = 1e9; for (const s of fauna.sharks) if (s.active) { const d = Math.hypot(s.pos.x - this.c.x, s.pos.y - this.c.y, s.pos.z - this.c.z); if (d < sd) { sd = d; sh = s; } }
    this.slot(3, dt, sh ? sh.pos.x : 0, sh ? sh.pos.y : 0, sh ? sh.pos.z : 0, sh && sd < reach + sh.len ? sh.len * 0.4 + 1.4 : 0);
    this.holeAny = this.dr[0] > 1.2 && this.dr[0] > 0 ? Math.max(this.holeAny - dt, 0) + (this.u.uDist.value[0].w > 0 ? 2 * dt : 0) : 0;
    this.hole = this.u.uDist.value[0].w > 0 ? 1 : 0;
    this.whaleNear = (wr > 0 && Math.hypot(w.pos.x - this.c.x, w.pos.z - this.c.z) < this.radius + w.len * 0.5) || (pod !== null && pd < this.radius + pod.len * 2);
    // --- the look: size of the members, glow at night, a little fewer members far away ---
    const u = this.u, K = sizeMul(KSP);
    u.uLen.value = (KRILL.len * K) / KRILL_MODEL_LEN;
    const cam = G.game.camera.position; u.uFar.value = clamp(Math.hypot(cam.x - this.c.x, cam.y - this.c.y, cam.z - this.c.z) / KRILL.farK, 1, 2);   // far away the members grow a little, so the cloud stays a cloud and does not thin out to dust
    const dark = G.game.daylight ? G.game.daylight.darkness : 0, depthK = clamp((-this.c.y - 8) / 30, 0, 1);
    u.uGlow.value = 0.28 + 0.5 * Math.max(dark, depthK * 0.6);
    this.geo.instanceCount = Math.round(this.n * clamp(1.2 - Math.hypot(dx0, dz0) / 170, 0.4, 1));
    // --- gone: far behind ---
    if (Math.hypot(dx0, dz0) > 210) this.deactivate();
  }
  /** a sonar / hydrophone contact (no camera): the swarm as one school of n; the photo scorer (cam) gets a dozen sample points over the cloud */
  sights(emit, cam) {
    if (!cam) { emit(this.sp, 'school', 0, this.c.x, this.c.y, this.c.z, { count: this.n }); return; }
    const sp = this.sp;
    if (Math.hypot(this.c.x - cam.x, this.c.y - cam.y, this.c.z - cam.z) - this.radius > 100 || emit.occluded(this.c.x, this.c.y, this.c.z)) return;
    const ca = Math.cos(this.yaw), sa = Math.sin(this.yaw), info = { hole: this.hole > 0, whale: this.whaleNear };
    for (const [ux, uy, uz] of UNIT) {
      const lx = ux * this.R.x * 0.6, lz = uz * this.R.z * 0.6;
      emit(sp, 'school', this.radius * 0.5, this.c.x + lx * ca + lz * sa, this.c.y + uy * this.R.y, this.c.z - lx * sa + lz * ca, { maxDist: 110, minFrac: 0.012, checked: true, info });
    }
  }
}
