/**
 * The sky seen from above the water: one box that never moves (the vertex shader keeps only the view rotation and pins the depth to the far
 * plane, so it needs no radius and no far plane), drawn last among the opaque objects with depth writes off, so it only fills the pixels nothing
 * else covered. Everything is analytic: zenith / horizon gradient and a sun halo from `daylight.sky`, a sun disc, a moon disc with the real
 * phase, stars at night and cloud bands (cheap value noise) driven by the weather (`weather.cur.cloud`, `dim`). Below the horizon it shows the
 * water colour, so the transparent surface (effects.js Surface) lets the open sea show through where no sea floor is drawn.
 * `SKY_GLSL` (the gradient and the uniforms) is shared with the surface shader, which reflects it.
 */
import * as THREE from 'three';
import { shared } from './materials.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
/** 256 x 256 lattice of random values (seeded, so every run and device sees the same sky): the cloud noise samples it instead of hashing in the shader,
 *  because the arithmetic hash breaks into straight-edged shards on some phone GPUs */
function makeNoise() {
  const d = new Uint8Array(256 * 256 * 4); let a = 0x9e3779b9;
  for (let i = 0; i < d.length; i++) { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; d[i] = ((t ^ (t >>> 14)) >>> 0) & 255; }
  const tx = new THREE.DataTexture(d, 256, 256, THREE.RGBAFormat); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.magFilter = tx.minFilter = THREE.LinearFilter; tx.generateMipmaps = false; tx.needsUpdate = true;
  return tx;
}
/** uniforms of the dome, shared by the Sky material and the Surface material (the same objects) */
export const skyU = {
  uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uSunDisc: { value: new THREE.Color() }, uWaterCol: { value: new THREE.Color() },
  uSunDir: { value: V3(0, 1, 0) }, uMoonDir: { value: V3(0, 1, 0) }, uMoonCol: { value: new THREE.Color(0.95, 0.97, 1) }, uMoonR: { value: V3(1, 0, 0) }, uMoonU: { value: V3(0, 1, 0) },
  uSky: { value: new THREE.Vector4(1, 0, 0.3, 0) },   // sunUp, moonUp, cloud cover, storm darkness
  uSky2: { value: V3(0, 0, 0) },                       // stars, moon phase angle (rad), lit fraction of the moon
  uSkyT: shared.uTime,
  uNoise: { value: makeNoise() },
  uAir: { value: 0 },   // 1 while the camera is above the water (the surface shades its top side, the dome is drawn), else 0
};

export const SKY_GLSL = /* glsl */`
uniform vec3 uZenith, uHorizon, uSunDisc, uWaterCol, uSunDir, uMoonDir, uMoonCol, uMoonR, uMoonU, uSky2;
uniform vec4 uSky;
uniform float uSkyT, uAir;
/** the sky gradient with its sun and moon halo for a unit direction with y >= 0 (no clouds, no discs): what the water reflects */
vec3 skyGrad(vec3 d){
  float t = clamp(d.y, 0., 1.);
  vec3 c = mix(uHorizon, uZenith, pow(t, .42));
  float sd = max(dot(d, uSunDir), 0.), cl = 1. - uSky.z * .55;
  c = mix(c, uSunDisc, clamp(pow(sd, 3.) * (1. - t) * (1. - t) * .4 * uSky.x * cl, 0., 1.));
  c += uSunDisc * (pow(sd, 5.) * .2 + pow(sd, 48.) * .16) * uSky.x * cl;
  float md = max(dot(d, uMoonDir), 0.);
  c += uMoonCol * pow(md, 90.) * .08 * uSky.y * uSky2.z * cl;
  return c;
}`;

export const SKY_NOISE = /* glsl */`
uniform sampler2D uNoise;
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return texture2D(uNoise, (mod(i, 256.) + f + .5) / 256.).r; }
float fbm(vec2 p, int n){ float a = .5, s = 0.; for (int i = 0; i < 4; i++) { if (i >= n) break; s += a * vn(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
float h13(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 stars(vec3 d){
  vec3 p = d * 110., ip = floor(p), fp = fract(p) - .5;
  float h = h13(ip); if (h < .94) return vec3(0.);
  vec3 o = (vec3(h13(ip + 1.7), h13(ip + 5.3), h13(ip + 9.1)) - .5) * .55;
  float b = smoothstep(.14, 0., length(fp - o)) * (h - .94) / .06;
  return mix(vec3(.75, .85, 1.), vec3(1., .9, .75), h13(ip + 3.3)) * b * (.7 + .3 * sin(uSkyT * 2. + h * 90.));
}`;

const VERT = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
  gl_Position.z = gl_Position.w;   // the far plane: behind everything that was drawn, no radius needed
}`;

const FRAG = /* glsl */`
${SKY_GLSL}
${SKY_NOISE}
varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  vec3 col = skyGrad(normalize(vec3(d.x, max(d.y, 0.), d.z)));
  float cd = 0.;
  if (d.y > 0.) {
    float e = d.y;
    // clouds: noise on a plane projected from the dome, lit from the sun's side, darker and denser in a storm
    vec2 cuv = d.xz / (e + .14) * .55 + vec2(uSkyT * .006, uSkyT * .0023);
    float n = fbm(cuv, 4), t0 = mix(.69, .26, uSky.z), dens = smoothstep(t0, t0 + .22, n);
    if (dens > .002) {
      float sh = clamp((n - fbm(cuv + uSunDir.xz * .12 / max(uSunDir.y, .25), 3)) * 3.2 + .5, 0., 1.);
      vec3 lit = uHorizon * 1.15 + uSunDisc * uSky.x * .35 + uZenith * .15 + uMoonCol * uSky.y * uSky2.z * .045 + .004;
      vec3 ccol = mix(uZenith * .5 + uHorizon * .2, lit, sh) * (1. - .5 * uSky.w);
      ccol = mix(uHorizon, ccol, smoothstep(0., .3, e));
      cd = dens * smoothstep(0., .1, e);
      col = mix(col, ccol, cd * .96);
    }
    // stars (the moon and the clouds put them out)
    if (uSky2.x > .01) col += stars(d) * uSky2.x * (1. - cd) * (1. - uSky.z * .8) * (1. - .55 * uSky.y * uSky2.z) * smoothstep(0., .08, e);
    // sun disc
    float sdot = dot(d, uSunDir);
    col = mix(col, uSunDisc * 1.5 + .2, smoothstep(.99973, .99981, sdot) * uSky.x * (1. - cd * .85) * smoothstep(0., .01, e));
    // moon disc with its phase: n is the normal of the lit ball, L the direction of the light in the moon's frame
    if (dot(d, uMoonDir) > .998) {
      vec2 q = vec2(dot(d, uMoonR), dot(d, uMoonU)) / .03;
      float rr = dot(q, q);
      if (rr < 1.) {
        vec3 nn = uMoonR * q.x + uMoonU * q.y - uMoonDir * sqrt(1. - rr);
        vec3 L = uMoonR * sin(uSky2.y) + uMoonDir * cos(uSky2.y);
        float lit = smoothstep(-.03, .05, dot(nn, L)), mar = fbm(q * 2.2 + 3.1, 3);
        vec3 mc = uMoonCol * (.05 + lit) * (.62 + .42 * mar);
        col = mix(col, mc, smoothstep(1., .94, rr) * uSky.y * (1. - cd * .9) * smoothstep(0., .01, e));
      }
    }
  }
  // under the horizon: the colour of the sea; the surface plane blends over it
  col = mix(col, uWaterCol, smoothstep(0., .02, -d.y));
  gl_FragColor = vec4(col, 1.);
  #include <colorspace_fragment>
}`;

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const _g = new THREE.Color(), _up = new THREE.Vector3(0, 1, 0), _R = skyU.uMoonR.value, _U = skyU.uMoonU.value;

export class Sky {
  constructor(scene) {
    this.u = skyU;
    this.mat = new THREE.ShaderMaterial({ uniforms: skyU, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, depthWrite: false, depthTest: true, fog: false });
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 10000; this.mesh.visible = false; scene.add(this.mesh);
  }
  /** the medium of the camera that renders next: the dome is drawn and the surface shades its top side only in the air */
  setAir(air) { this.mesh.visible = air; skyU.uAir.value = air ? 1 : 0; }
  /** once per frame: daylight (`daylight.sky`, `daylight.cur`), weather (`cloud`, `dim`) and the sea colour at the camera (what is under the horizon) */
  update(daylight, W, water) {
    const S = daylight.sky, u = skyU, cover = clamp(W.cloud ?? 0.3, 0, 1), storm = clamp((1 - W.dim) / 0.4, 0, 1);
    const lz = S.zenith.r * 0.2126 + S.zenith.g * 0.7152 + S.zenith.b * 0.0722, lh = S.horizon.r * 0.2126 + S.horizon.g * 0.7152 + S.horizon.b * 0.0722;
    u.uZenith.value.copy(S.zenith).lerp(_g.setRGB(lz, lz, lz), cover * 0.4).multiplyScalar(1 - 0.45 * storm);
    u.uHorizon.value.copy(S.horizon).lerp(_g.setRGB(lh, lh, lh), cover * 0.4).multiplyScalar(1 - 0.35 * storm);
    u.uSunDisc.value.copy(S.sunDisc); u.uWaterCol.value.copy(water);
    u.uSunDir.value.copy(S.sunDir); u.uMoonDir.value.copy(S.moonDir);
    _R.crossVectors(S.moonDir, _up).normalize(); _U.crossVectors(_R, S.moonDir);
    u.uSky.value.set(S.sunUp, S.moonUp, cover, storm);
    const a = S.moonPhase * Math.PI * 2; u.uSky2.value.set(S.stars, a, (1 - Math.cos(a)) * 0.5);
  }
}
