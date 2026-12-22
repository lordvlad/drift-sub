/**
 * The sky seen from above the water: one box that never moves (the vertex shader keeps only the view rotation and pins the depth to the far
 * plane, so it needs no radius and no far plane), drawn last among the opaque objects with depth writes off, so it only fills the pixels nothing
 * else covered. Everything is analytic: zenith / horizon gradient and a sun halo from `daylight.sky`, a sun disc, a moon disc with the real
 * phase, stars at night, cloud bands (cheap value noise) driven by the weather (`weather.cur.cloud`, `dim`) and the polar aurora (`AURORA`, strength `uAur` = `daylight.sky.aurora`, skipped entirely while 0). Below the horizon it shows the
 * water colour, so the transparent surface (effects.js Surface) lets the open sea show through where no sea floor is drawn.
 * Under the water (`surface.snell`) the same dome is drawn only inside Snell's window: the view ray is refracted through the wave facet it meets
 * on its way up (the sea sampled once, at the calm-level crossing), the sky for that direction is tinted by the water path like everything else
 * seen through the surface (red first, then the fog colour) and fades into the water colour as the window is fogged away (`surface.snellDepth`).
 * Every other pixel is left to the clear colour (discard), so views outside the window are the ones the game always had; the surface mirrors there.
 * `SKY_GLSL` (the gradient and the uniforms) is shared with the surface shader, which reflects it.
 */
import * as THREE from 'three';
import { shared } from './materials.js';
import { WAVES_GLSL } from './sea.js';
import { RIPPLE_GLSL, rippleU } from './ripples.js';
import { registerSetting } from './settings.js';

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
  uAur: { value: 0 },   // aurora strength 0..1 (daylight.sky.aurora, the debug setting sky.aurora): 0 skips the whole curtain code in the dome shader
  uAir: { value: 0 },   // 1 while the camera is above the water (the surface shades its top side, the dome is drawn), else 0
  uDepth: { value: 0 }, uSnell: { value: 1 }, uSnellD: { value: 60 }, uRefr: { value: 1 },   // camera depth under the waterline (m); surface.snell, .snellDepth, .snellRefract: Snell's window seen from below
};
let snell = 1, snellD = 60, aurForce = -1;
registerSetting({ id: 'surface.snell', group: 'Surface', label: 'Snell window: from below the surface is transparent in a circle of the sky and a mirror outside it (1 = on, 0 = the opaque ceiling)', type: 'number', min: 0, max: 1, step: 1, value: 1, apply: (v) => { snell = v; skyU.uSnell.value = v; } });
registerSetting({ id: 'surface.snellDepth', group: 'Surface', label: 'Snell window: depth where the sky is fogged away and no longer drawn (m)', type: 'number', min: 5, max: 300, step: 5, value: 60, apply: (v) => { snellD = v; skyU.uSnellD.value = v; } });
registerSetting({ id: 'sky.aurora', group: 'Surface', label: 'Aurora strength (-1 = by climate and night: polar sea, deep dusk and night; 0..1 forces it anywhere, any hour; clouds still dim it)', type: 'number', min: -1, max: 1, step: 0.05, value: -1, apply: (v) => { aurForce = v; } });
registerSetting({ id: 'surface.snellRefract', group: 'Surface', label: 'Snell window: refract the sky through the waves (0 = the plain sky behind the surface)', type: 'number', min: 0, max: 1, step: 1, value: 1, apply: (v) => { skyU.uRefr.value = v; } });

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

/** aurora: two curtains on a circle in the noise lattice (the azimuth `nd` has no seam): each has a lower edge elevation and a height that wander along the azimuth, a patchy brightness,
 *  vertical rays (two octaves) that shimmer with the time, green at the low edge fading to violet and a pink-red fringe on top. 2 lattice reads per curtain (edge, height) and 3 more (patch, rays) inside it, 2 curtains; a curtain
 *  reads the rest only where the pixel is inside it. Called only where uAur > 0 (a strict no-op otherwise), for d.y > 0. */
const AURORA = /* glsl */`
vec3 aurora(vec3 d){
  vec2 nd = normalize(d.xz + vec2(1e-4, 0.)), tt = vec2(uSkyT * .009, uSkyT * .004);
  vec3 acc = vec3(0.);
  for (int i = 0; i < 2; i++) {
    float fi = float(i);
    vec2 o = vec2(fi * 7.3 + 3.1, fi * 4.7 + 1.9), c = nd * 2.3 + o + tt * (1. - 1.7 * fi);
    float e0 = .07 + .36 * vn(c) + .09 * fi, h = d.y - e0;
    float hh = .1 + .42 * vn(c * .7 + 11.);
    if (h > 0. && h < hh) {
      float u = h / hh, pat = smoothstep(.28, .7, vn(nd * 1.4 + o + 23. + tt * 1.6));
      float r = .55 * vn(nd * 14. + o * 3. + vec2(uSkyT * .06, uSkyT * .11 * (1. + fi))) + .45 * vn(nd * 37. + o * 5. + vec2(uSkyT * .17, 4.));
      r = .25 + 1.1 * smoothstep(.22, .72, r);
      float b = smoothstep(0., .03, h) * exp(-2.6 * u) * (1. - smoothstep(.6, 1., u)) * pat * r * (.85 + .15 * sin(uSkyT * 1.9 + r * 9. + fi * 2.));
      vec3 col = mix(vec3(.08, 1., .38), vec3(.48, .2, 1.), smoothstep(.12, .62, u));
      col = mix(col, vec3(1., .12, .38), smoothstep(.55, .95, u) * .55);
      acc += col * b * (1. - .35 * fi);
    }
  }
  return acc * .52;
}`;

const VERT = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
  gl_Position.z = gl_Position.w;   // the far plane: behind everything that was drawn, no radius needed
}`;

/** the sky colour for a unit direction (gradient, clouds with `q1` octaves (shading `q2`), stars, sun disc, moon disc), without the sea colour under the horizon */
const DOME = /* glsl */`
uniform float uAur;
${AURORA}
vec3 skyDome(vec3 d, int q1, int q2){
  vec3 col = skyGrad(normalize(vec3(d.x, max(d.y, 0.), d.z)));
  float cd = 0.;
  if (d.y > 0.) {
    float e = d.y;
    // clouds: noise on a plane projected from the dome, lit from the sun's side, darker and denser in a storm
    vec2 cuv = d.xz / (e + .14) * .55 + vec2(uSkyT * .006, uSkyT * .0023);
    float n = fbm(cuv, q1), t0 = mix(.69, .26, uSky.z), dens = smoothstep(t0, t0 + .22, n);
    if (dens > .002) {
      float sh = clamp((n - fbm(cuv + uSunDir.xz * .12 / max(uSunDir.y, .25), q2)) * 3.2 + .5, 0., 1.);
      vec3 lit = uHorizon * 1.15 + uSunDisc * uSky.x * .35 + uZenith * .15 + uMoonCol * uSky.y * uSky2.z * .045 + .004;
      vec3 ccol = mix(uZenith * .5 + uHorizon * .2, lit, sh) * (1. - .5 * uSky.w);
      ccol = mix(uHorizon, ccol, smoothstep(0., .3, e));
      cd = dens * smoothstep(0., .1, e);
      col = mix(col, ccol, cd * .96);
    }
    // stars (the moon and the clouds put them out)
    if (uSky2.x > .01) col += stars(d) * uSky2.x * (1. - cd) * (1. - uSky.z * .8) * (1. - .55 * uSky.y * uSky2.z) * smoothstep(0., .08, e);
    // aurora (polar night): over the stars and clouds' gaps, put out by cover and a bright moon like the stars
    if (uAur > .002) col += aurora(d) * uAur * (1. - cd) * (1. - uSky.z * .8) * (1. - .35 * uSky.y * uSky2.z);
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
  return col;
}`;

const FRAG = /* glsl */`
${WAVES_GLSL}
${RIPPLE_GLSL}
${SKY_GLSL}
${SKY_NOISE}
${DOME}
uniform float uDepth, uSnellD, uRefr, uDensity;
varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  vec3 col;
  if (uAir < .5) {
    // under the water (surface.snell): only the window of the surface is the sky. Outside it (and below the horizon) the pixel is left to the clear colour, exactly as it was
    // without the dome; the surface (effects.js) mirrors there. The window's rim is where sin(air angle) = 1.33 sin(water angle) reaches 1; the 1.15 leaves room for tilted waves.
    if (d.y <= 0. || 1.33 * sqrt(max(1. - d.y * d.y, 0.)) > 1.15) discard;
    float L = max(uDepth, .05) / d.y;   // the way through the water to the calm waterline
    vec3 t = d;
    if (uRefr > .5) {   // refract the view ray through the wave facet it meets (the sea is sampled once, at the calm-level crossing): the window shows the compressed, rippling sky
      vec2 hp = cameraPosition.xz + d.xz * L, g; waves(hp, 6, g); g += rippleG(hp, L);
      t = refract(d, -normalize(vec3(-g.x, 1., -g.y)), 1.33);
      if (dot(t, t) < .5) t = normalize(vec3(d.x, .02, d.z));   // total reflection on this facet: the horizon
    }
    col = skyDome(t, 3, 2);
    // the water path tints it like everything else seen through the surface (fog patch): red goes first, then the fog colour takes over
    float f = 1. - exp(-pow(L * uDensity, 2.));
    col = mix(uWaterCol, mix(col * exp(-L * vec3(.030, .0065, .0018)), uWaterCol, f), 1. - smoothstep(.55 * uSnellD, uSnellD, uDepth));
  } else {
    col = skyDome(d, 4, 3);
    // under the horizon: the colour of the sea; the surface plane blends over it
    col = mix(col, uWaterCol, smoothstep(0., .02, -d.y));
  }
  gl_FragColor = vec4(col, 1.);
  #include <colorspace_fragment>
}`;

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const _v = new THREE.Vector3();
/** is any of the sky the underwater dome shades (above 30 degrees of elevation, see FRAG) in the view of `cam`, with a margin? the zenith on screen, or a corner / edge midpoint of the frustum above 26.7 degrees */
function windowInView(cam) {
  const tv = Math.tan(cam.fov * Math.PI / 360), th = tv * cam.aspect, e = cam.matrixWorldInverse.elements;
  if (e[6] < 0 && Math.abs(e[4]) < -e[6] * th && Math.abs(e[5]) < -e[6] * tv) return true;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if ((i || j) && _v.set(i * th, j * tv, -1).transformDirection(cam.matrixWorld).y > 0.45) return true;
  return false;
}
const _g = new THREE.Color(), _up = new THREE.Vector3(0, 1, 0), _R = skyU.uMoonR.value, _U = skyU.uMoonU.value;

export class Sky {
  /** `seaU`: the Surface's uniforms (waves, density): the window of the surface shades the sky through the same sea */
  constructor(scene, seaU) {
    this.u = skyU;
    const u = { ...skyU, ...rippleU, uTime: shared.uTime, uAmp: seaU.uAmp, uFreq: seaU.uFreq, uSpeed: seaU.uSpeed, uGust: seaU.uGust, uDensity: seaU.uDensity };
    this.mat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, depthWrite: false, depthTest: true, fog: false });
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 10000; this.mesh.visible = false; scene.add(this.mesh);
    this.under = false;
    scene.onBeforeRender = (renderer, scn, cam) => { if (this.under) this.mesh.visible = windowInView(cam); };   // under the water the dome is only drawn when the window can be on screen (every frame, every camera: the snapshots too)
  }
  /** the medium of the camera that renders next: the dome is drawn and the surface shades its top side only in the air. `depth`: metres under the local waterline of a camera that is
   *  under the water; the dome is drawn there too (the window of the surface, `surface.snell`) until the window is fogged away (`surface.snellDepth`). */
  setAir(air, depth = 0) {
    this.under = !air && snell > 0 && depth < snellD; this.mesh.visible = air || this.under; skyU.uAir.value = air ? 1 : 0; skyU.uDepth.value = depth;
  }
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
    u.uAur.value = aurForce >= 0 ? aurForce : S.aurora;
    const a = S.moonPhase * Math.PI * 2; u.uSky2.value.set(S.stars, a, (1 - Math.cos(a)) * 0.5);
  }
}
