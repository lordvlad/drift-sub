/**
 * Splashes and the medium gate of the particle effects.
 *
 * Listens to bus 'splash' { x, y (waterline), z, power 0..1, dir 'in' | 'out', vy } (the sub's hull crossing the water; animals may emit it too) and draws it:
 * a crown of droplets plus a centre jet for 'in', a spray sheet for 'out' (pooled `THREE.Points`, droplets fly under gravity and die at the waterline),
 * foam rings that spread over the surface and fade in ~2 s (one instanced mesh, the whole animation runs in the vertex shader from a start time: no CPU
 * work after the spawn; the ring follows the same waves as the Surface plane), a plume of bubbles under the water for 'in' (Bubbles.burst), and a small
 * camera shake for the big ones. A bubble that reaches the waterline pops with a tiny ring (Bubbles.onPop).
 * Everything is pooled and allocation free per frame. Debug: `__game.splash.emit(x, z, power, dir)`.
 * `game.splash.hull(x, y, z, dx, dz, power, n)`: spray off a hull plus a small foam wash (features/wake.js: waves washing over and slapping the hull); a 'splash' event with `slap: true` is audio only.
 *
 * The same update gates marine snow and the sun shafts by the camera medium (`game.camWater`, see src/medium.js): both are gone above the water.
 * The droplets that splashes leave on the lens are src/features/lens.js.
 */
import * as THREE from 'three';
import { shared } from '../materials.js';
import { WAVES_GLSL, sea } from '../sea.js';
import { registerSetting } from '../settings.js';
import { camWater } from '../medium.js';
import { bus } from '../bus.js';

let K = 1;   // strength multiplier (surface.splash)
registerSetting({ id: 'surface.splash', group: 'Surface', label: 'Splash strength (x of the default; 0 = no splashes)', type: 'number', min: 0, max: 3, step: 0.1, value: 1, apply: (v) => { K = v; } });

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const rnd = Math.random;
const GRAVITY = 9.8;

// ---------- droplets ----------
const ND = 720;
const dp = new Float32Array(ND * 3), dv = new Float32Array(ND * 3), dSize = new Float32Array(ND), dAlpha = new Float32Array(ND), dBase = new Float32Array(ND);
const dAge = new Float32Array(ND).fill(9), dLife = new Float32Array(ND).fill(1);
let di = 0, clock = 0, busyUntil = 0, dirty = false;
const tint = new THREE.Color(), uTint = { value: tint };

function spawn(x, y, z, vx, vy, vz, size, life) {
  const i = di, j = i * 3; di = (di + 1) % ND;
  dp[j] = x; dp[j + 1] = y; dp[j + 2] = z; dv[j] = vx; dv[j + 1] = vy; dv[j + 2] = vz;
  dBase[i] = size; dAge[i] = 0; dLife[i] = life; dAlpha[i] = 0;
  if (clock + life > busyUntil) busyUntil = clock + life;
}

let drops = null, rings = null, pops = null, popRing = null;

function stepDrops(dt) {
  if (clock > busyUntil) { if (dirty) { dirty = false; dAlpha.fill(0); dSize.fill(0); drops.geometry.attributes.aAlpha.needsUpdate = true; drops.geometry.attributes.aSize.needsUpdate = true; } return; }
  dirty = true;
  const drag = 1 - 0.25 * dt;
  for (let i = 0; i < ND; i++) {
    if (dAge[i] >= dLife[i]) continue;
    dAge[i] += dt;
    const a = dAge[i] / dLife[i], j = i * 3;
    if (a >= 1) { dAlpha[i] = 0; dSize[i] = 0; continue; }
    dv[j + 1] -= GRAVITY * dt; dv[j] *= drag; dv[j + 2] *= drag;
    dp[j] += dv[j] * dt; dp[j + 1] += dv[j + 1] * dt; dp[j + 2] += dv[j + 2] * dt;
    if (dv[j + 1] < 0) {
      const wl = sea.waterline(dp[j], dp[j + 2]);
      if (dp[j + 1] <= wl) { dAge[i] = dLife[i]; dAlpha[i] = 0; dSize[i] = 0; if (dBase[i] > 0.05) popRing(dp[j], dp[j + 2], 0.12 + dBase[i] * 3, 0.7, 0.45); continue; }
    }
    dSize[i] = dBase[i] * (a > 0.8 ? 1 - (a - 0.8) * 2 : 1);
    dAlpha[i] = Math.min(1, dAge[i] * 14) * (a > 0.8 ? (1 - a) / 0.2 : 1);
  }
  const at = drops.geometry.attributes; at.position.needsUpdate = true; at.aSize.needsUpdate = true; at.aAlpha.needsUpdate = true;
}

function buildDrops(scene, uScale) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(dp, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aSize', new THREE.BufferAttribute(dSize, 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aAlpha', new THREE.BufferAttribute(dAlpha, 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale, uTint }, transparent: true, depthWrite: false,
    vertexShader: `attribute float aSize; attribute float aAlpha; uniform float uScale; varying float vA;
      void main(){ vA=aAlpha; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(aSize*uScale/max(-mv.z,.1),1.5,70.); }`,
    fragmentShader: `uniform vec3 uTint; varying float vA;
      void main(){ vec2 c=gl_PointCoord-.5; float r=length(c)*2.; if(r>1.) discard;
        float body=smoothstep(1.,.5,r); float hl=smoothstep(.32,0.,length(c-vec2(-.14,-.14)));
        vec3 col=uTint*(mix(.8,1.,smoothstep(1.,.5,r))+.25*hl); gl_FragColor=vec4(col,(body*.7+hl*.3)*vA);
        #include <colorspace_fragment>
      }`,
  });
  const p = new THREE.Points(g, mat); p.frustumCulled = false; p.renderOrder = 3; scene.add(p);
  return p;
}

// ---------- foam rings ----------
/** `cap` rings in one instanced mesh; an entry is (x, z, max radius, life s, strength), its age is computed in the shader from shared.uTime */
class Rings {
  constructor(scene, surfaceU, cap) {
    this.cap = cap; this.i = 0;
    const disc = new THREE.RingGeometry(0.0001, 1, 28, 5); disc.rotateX(-Math.PI / 2);
    const geo = new THREE.InstancedBufferGeometry(); geo.index = disc.index; geo.setAttribute('position', disc.attributes.position);
    this.c = new Float32Array(cap * 3); this.p = new Float32Array(cap * 4);
    for (let i = 0; i < cap; i++) { this.p[i * 4 + 1] = 1; this.p[i * 4 + 2] = -1e6; }
    this.aC = new THREE.InstancedBufferAttribute(this.c, 3).setUsage(THREE.DynamicDrawUsage); this.aP = new THREE.InstancedBufferAttribute(this.p, 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aC', this.aC); geo.setAttribute('aP', this.aP); geo.instanceCount = cap;
    const s = surfaceU;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: shared.uTime, uAmp: s.uAmp, uFreq: s.uFreq, uSpeed: s.uSpeed, uGust: s.uGust, uTint },
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, side: THREE.DoubleSide,
      vertexShader: `${WAVES_GLSL}
        attribute vec3 aC; attribute vec4 aP; varying vec2 vL; varying float vAge; varying float vS;
        void main(){ float age=(uTime-aP.z)/aP.y; vAge=age; vL=position.xz; vS=aP.w;
          if(age<0.||age>1.){ gl_Position=vec4(2.,2.,2.,1.); return; }
          float r=aP.x*(.3+.7*(1.-pow(1.-age,2.5))); vec2 xz=aC.xz+position.xz*r; vec2 g; float h=waves(xz,4,g);
          gl_Position=projectionMatrix*viewMatrix*vec4(xz.x,h+.07,xz.y,1.); }`,
      fragmentShader: `uniform vec3 uTint; varying vec2 vL; varying float vAge; varying float vS;
        void main(){ float rr=length(vL); float an=atan(vL.y,vL.x);
          float band=smoothstep(.5,.88,rr)*(1.-smoothstep(.92,1.,rr));
          float n=.55+.25*sin(an*11.+rr*17.-vAge*4.)+.2*sin(an*5.-rr*9.+vAge*2.);
          float inner=(1.-smoothstep(.0,.95,rr))*(1.-smoothstep(0.,.45,vAge))*.55*(.7+.3*sin(an*7.+rr*23.));
          float a=(band*n+inner)*pow(1.-vAge,1.4)*min(1.,vAge*18.)*vS;
          gl_FragColor=vec4(uTint,a);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; scene.add(this.mesh);
  }
  add(x, z, radius, life, strength) {
    const i = this.i; this.i = (i + 1) % this.cap;
    this.c[i * 3] = x; this.c[i * 3 + 2] = z;
    const p = this.p, k = i * 4; p[k] = radius; p[k + 1] = life; p[k + 2] = shared.uTime.value; p[k + 3] = strength;
    this.aC.needsUpdate = true; this.aP.needsUpdate = true;
  }
}

// ---------- camera shake ----------
let shakeAmp = 0, G = null;
const _q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);

// ---------- events ----------
function crown(x, y, z, P) {
  const n = Math.round((14 + 80 * P) * K), r0 = 0.3 + 0.9 * P;
  for (let k = 0; k < n; k++) {
    const a = rnd() * 6.2832, sh = (1 + 2.6 * P) * (0.55 + 0.7 * rnd()), up = (2.2 + 6 * P) * (0.45 + 0.7 * rnd());
    spawn(x + Math.cos(a) * r0, y + 0.03, z + Math.sin(a) * r0, Math.cos(a) * sh, up, Math.sin(a) * sh, 0.02 + rnd() * rnd() * (0.03 + 0.04 * P), 3.5);
  }
  const m = Math.round((4 + 16 * P) * K);   // the centre jet
  for (let k = 0; k < m; k++) spawn(x + (rnd() - 0.5) * 0.3, y + 0.03, z + (rnd() - 0.5) * 0.3, (rnd() - 0.5) * (0.3 + P) * 1.6, (3.5 + 9 * P) * (0.6 + 0.5 * rnd()), (rnd() - 0.5) * (0.3 + P) * 1.6, 0.03 + rnd() * (0.03 + 0.04 * P), 3.5);
}
function spray(x, y, z, P, vy) {
  const n = Math.round((16 + 70 * P) * K), r0 = 0.3 + 0.5 * P, up0 = Math.max(2.5, Math.abs(vy) * 0.8);
  for (let k = 0; k < n; k++) {
    const a = rnd() * 6.2832, sh = (0.8 + 2 * P) * (0.5 + rnd());
    spawn(x + Math.cos(a) * r0, y + 0.03, z + Math.sin(a) * r0, Math.cos(a) * sh, up0 * (0.4 + 0.8 * rnd()), Math.sin(a) * sh, 0.022 + rnd() * rnd() * (0.035 + 0.045 * P), 3);
  }
}
/** spray thrown off a hull (features/wake.js): `n` droplets from (x, y, z), flung along the horizontal unit direction (dx, dz) with strength P 0..1, plus a short foam wash on the water there */
function hullSpray(x, y, z, dx, dz, P, n) {
  if (K <= 0 || !G) return;
  const m = Math.round(n * K);
  for (let k = 0; k < m; k++) {
    const sd = (rnd() - 0.5) * (0.8 + 2.2 * P), f = (0.2 + rnd()) * (0.7 + 3 * P), up = (1.4 + 5 * P) * (0.35 + 0.8 * rnd());
    spawn(x + (rnd() - 0.5) * 0.4, y, z + (rnd() - 0.5) * 0.4, dx * f - dz * sd, up, dz * f + dx * sd, 0.026 + rnd() * rnd() * (0.04 + 0.045 * P), 1.6 + rnd() * 0.9);
  }
  pops.add(x, z, 0.45 + 0.9 * P, 1.1, 0.35 + 0.35 * P);
}
function onSplash(e) {
  if (K <= 0 || !G || e.slap) return;   // e.slap: a wave slapping the hull (features/wake.js draws its own spray; only the audio listens)
  const P = clamp(+e.power || 0, 0, 1), x = e.x, z = e.z, y = e.y ?? sea.waterline(x, z), out = e.dir === 'out';
  if (out) { spray(x, y, z, P, e.vy || 0); rings.add(x, z, (0.9 + 2.2 * P) * K ** 0.5, 1.7, 0.7); }
  else {
    crown(x, y, z, P);
    rings.add(x, z, (1.4 + 3.8 * P) * K ** 0.5, 2.2, 0.9); rings.add(x, z, (0.8 + 2 * P) * K ** 0.5, 1.4, 0.7);
    G.bubbles.burst(x, y - 0.2, z, P, K);
  }
  if (P > 0.25) {   // big ones shake the camera a little, less the farther away it is
    const c = G.camera.position, dx = c.x - x, dy = c.y - y, dz = c.z - z, d2 = (dx * dx + dy * dy + dz * dz) / 196;
    const a = 0.07 * P * K * (out ? 0.5 : 1) / (1 + d2); if (a > shakeAmp) shakeAmp = a;
  }
}

function update(dt, game) {
  clock += dt;
  const { snow, shafts, daylight, weather } = game;
  const w = camWater(game);
  snow.u.uMed.value = w; snow.points.visible = w > 0.004;
  shafts.u.uMed.value = w; if (w < 0.004) shafts.mesh.visible = false;
  const L = daylight.cur, b = clamp((L.sunI * 0.5 + L.hemiI * 0.5) * (weather.cur.dim ?? 1) / 1.2, 0.18, 1);
  tint.setRGB(0.92, 0.97, 1).lerp(L.sun, 0.25).multiplyScalar(b);
  stepDrops(dt);
  if (shakeAmp > 0.0004) {   // a soft wobble that dies out in about half a second
    const t = clock, a = shakeAmp, c = game.camera;
    c.position.x += Math.sin(t * 41) * a; c.position.y += Math.sin(t * 33 + 1) * a * 0.8;
    c.quaternion.multiply(_q.setFromAxisAngle(Z, Math.sin(t * 27 + 2) * a * 0.18));
    shakeAmp *= Math.exp(-dt * 5);
  } else shakeAmp = 0;
}

export default {
  name: 'splash',
  init(game) {
    G = game;
    drops = buildDrops(game.scene, game.bubbles.uScale);
    rings = new Rings(game.scene, game.surface.u, 12);
    pops = new Rings(game.scene, game.surface.u, 40);
    popRing = (x, z, r, life, s) => pops.add(x, z, r, life, s);
    game.bubbles.onPop = (x, y, z, s) => pops.add(x, z, 0.12 + s * 2.5, 0.9, 0.55);
    bus.on('splash', onSplash);
    game.splash = {
      /** debug: a splash at (x, z) on the waterline; power 0..1; dir 'in' | 'out' */
      emit(x, z, power = 0.6, dir = 'in', vy = dir === 'out' ? power * 8 : -power * 8) { bus.emit('splash', { x, y: sea.waterline(x, z), z, power, dir, vy }); },
      hull: hullSpray, update: (dt) => update(dt, G), drops, rings, pops, get shake() { return shakeAmp; },
    };
  },
  update,
};
