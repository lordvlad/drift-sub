import * as THREE from 'three';
import { makeCreatureMaterial } from './materials.js';

/**
 * Skin material of the octopuses and the nautilus (models/cephalopods.js writes the aC / aOc attributes it reads): the creature material
 * (src/materials.js) patched with a vertex pass for the arms and a fragment colour pass. Every animal owns one (its uniforms are the animal's state).
 *   crawl   arm tips step along z: swing forward while lifted, push back on the ground (uGait phase, uCrawl amplitude, negative = backing)
 *   idle    arms explore: slow sideways sway and curl (uIdle), front arms raised to look (uCurl)
 *   jet     arms gathered into a bundle streaming toward +z, i.e. trailing the jetting animal (uJet)
 *   tuck    arms drawn up close to the body (uTuck, in the den / when retracting)
 *   squeeze mantle and funnel contract / swell (uBr) about the height uSqC
 *   colour  camouflage toward the seabed colour uBg (uCam), red flush when startled (uStart; brown for the blue-ringed octopus), blanching (uPale),
 *           blue rings that flash (uRing, blue-ringed octopus only: painted as rings in a 3D cell pattern, glowing)
 * Frame of a model (see BLUERING_FRAME / NAUTILUS_FRAME in models/cephalopods.js): { rc: [x, z] arm roots, y0 arm root height, armL arm length, sq squeeze height }.
 */

const VERT_DECL = /* glsl */`
attribute vec3 aC;
attribute vec4 aOc;
uniform float uGait, uCrawl, uIdle, uJet, uTuck, uCurl, uBr, uSqC, uPh, uY0, uArmL;
uniform vec2 uRc;
varying vec3 vObj;
varying vec2 vSk;`;
const VERT_BODY = /* glsl */`
{
  vObj = position; vSk = aOc.zw;
  float w = aOc.x;
  if (w > 0.001) {
    float wq = w * w; vec3 c = aC, d = vec3(0.0);
    vec2 rv = c.xz - uRc; vec2 rd = rv / (length(rv) + 1e-4);
    float g = uGait + aOc.y;
    d.z += uCrawl * 0.26 * uArmL * w * cos(g);                                         // tips step along the body axis ...
    d.y += abs(uCrawl) * 0.12 * uArmL * w * max(0.0, -sin(g) * sign(uCrawl));          // ... lifting while they swing ahead
    float sw = sin(uTime * (0.9 + 0.3 * sin(aOc.y * 3.0)) + aOc.y * 1.7 + w * 2.6 + uPh);
    d.xz += vec2(-rd.y, rd.x) * sw * uIdle * 0.16 * uArmL * wq;                         // exploring: sway sideways, curl up and down
    d.y += uIdle * 0.11 * uArmL * wq * (0.5 + 0.5 * sin(uTime * 0.7 + aOc.y * 2.3 + uPh));
    d.y += uCurl * 0.3 * uArmL * wq * smoothstep(-0.05, 0.25, c.z - uRc.y);
    vec3 tj = vec3(uRc.x + (c.x - uRc.x) * 0.16 + sin(uTime * 14.0 + aOc.y + w * 7.0) * 0.03 * uArmL * w, uSqC + (c.y - uY0) * 0.25, uRc.y + 0.05 + 1.15 * uArmL * w);
    d = mix(d, tj - c, uJet * smoothstep(0.02, 0.3, w));                                // jet: bundle streaming behind the animal
    vec3 tt = vec3(uRc.x + (c.x - uRc.x) * 0.3, uY0 + (c.y - uY0) * 0.45, uRc.y + (c.z - uRc.y) * 0.3);
    d = mix(d, tt - c, uTuck * smoothstep(0.0, 0.2, w));                                // tucked up
    transformed += d;
  }
  float mq = aOc.w * uBr;
  transformed.x *= 1.0 + mq; transformed.y = uSqC + (transformed.y - uSqC) * (1.0 + mq);
}
#include <project_vertex>`;
const FRAG_DECL = /* glsl */`
uniform float uCam, uStart, uPale, uRing;
uniform vec3 uBg, uSeed;
varying vec3 vObj;
varying vec2 vSk;
float gRing = 0.0;
float ckH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float ckN(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(ckH(i), ckH(i + vec3(1., 0., 0.)), f.x), mix(ckH(i + vec3(0., 1., 0.)), ckH(i + vec3(1., 1., 0.)), f.x), f.y),
             mix(mix(ckH(i + vec3(0., 0., 1.)), ckH(i + vec3(1., 0., 1.)), f.x), mix(ckH(i + vec3(0., 1., 1.)), ckH(i + vec3(1., 1., 1.)), f.x), f.y), f.z);
}`;
const FRAG_BODY = /* glsl */`#include <color_fragment>
{
  float sk = vSk.x;
  vec3 p = vObj + uSeed;
  float n1 = ckN(p * vec3(26.0, 22.0, 26.0)), n2 = ckN(p * 70.0 + 7.3), mot = n1 * 0.65 + n2 * 0.35;
  vec3 col = diffuseColor.rgb;
  vec3 bg = uBg * (0.78 + 0.42 * mot);
  col = mix(col, bg, 0.82 * uCam * sk);
  col *= 1.0 - 0.42 * uCam * sk * smoothstep(0.55, 0.72, n1);
  col += 0.07 * uCam * sk * smoothstep(0.74, 0.84, n2);
  col = mix(col, vec3(0.8, 0.72, 0.64), 0.6 * uPale * sk);
  #ifdef RINGS
  col = mix(col, vec3(0.2, 0.11, 0.05) * (0.8 + 0.4 * n1), 0.75 * uStart * sk);
  {
    vec3 q = vObj * 13.0 + uSeed * 3.0, ci = floor(q), fq = q - ci;
    vec3 cen = vec3(0.5) + (vec3(ckH(ci + 1.7), ckH(ci + 3.1), ckH(ci + 5.3)) - 0.5) * 0.3;
    float dd = length(fq - cen), has = step(0.34, ckH(ci + 0.5));
    float outline = smoothstep(0.1, 0.13, dd) * (1.0 - smoothstep(0.27, 0.32, dd));
    float band = smoothstep(0.14, 0.17, dd) * (1.0 - smoothstep(0.22, 0.25, dd));
    col = mix(col, vec3(0.03, 0.02, 0.02), 0.85 * outline * has * sk * (0.35 + 0.65 * uRing));
    col = mix(col, vec3(0.06, 0.3, 0.95), band * has * sk * (0.55 + 0.45 * uRing));
    gRing = band * has * sk;
  }
  #else
  col = mix(col, vec3(0.42, 0.08, 0.05) * (0.8 + 0.4 * n1), 0.85 * uStart * sk);
  #endif
  diffuseColor.rgb = col;
}`;
const FRAG_EMISSIVE = /* glsl */`#include <emissivemap_fragment>
totalEmissiveRadiance += vec3(0.03, 0.34, 1.1) * gRing * uRing * uRing * 0.85;`;

const num = (v = 0) => ({ value: v });
/** A fresh skin material; `rings` = blue-ringed octopus (ring pattern + brown startle flush); frame: see the header */
export function cephalopodSkin({ rings = false, frame }) {
  const mat = makeCreatureMaterial({ amp: 0, freq: 1, wave: 1 }), u = mat.userData.u, base = mat.onBeforeCompile;
  Object.assign(u, {
    uGait: num(), uCrawl: num(), uIdle: num(), uJet: num(), uTuck: num(), uCurl: num(), uBr: num(), uPh: num(Math.random() * 6.28),
    uSqC: num(frame.sq), uY0: num(frame.y0), uArmL: num(frame.armL), uRc: { value: new THREE.Vector2(frame.rc[0], frame.rc[1]) },
    uCam: num(), uStart: num(), uPale: num(), uRing: num(), uBg: { value: new THREE.Color(0.6, 0.5, 0.35) }, uSeed: { value: new THREE.Vector3(Math.random() * 60, Math.random() * 60, Math.random() * 60) },
  });
  mat.onBeforeCompile = (shader) => {
    base(shader);   // adds every uniform in `u`
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>' + VERT_DECL).replace('#include <project_vertex>', VERT_BODY);
    shader.fragmentShader = (rings ? '#define RINGS\n' : '') + shader.fragmentShader.replace('#include <common>', '#include <common>' + FRAG_DECL).replace('#include <color_fragment>', FRAG_BODY).replace('#include <emissivemap_fragment>', FRAG_EMISSIVE);
  };
  mat.customProgramCacheKey = () => (rings ? 'cephalopod-rings' : 'cephalopod');
  return mat;
}

/** the part of an animal's state the shader shows: eased toward targets by the owner, written with set() */
export function setSkin(u, s) {
  u.uGait.value = s.gait; u.uCrawl.value = s.crawl; u.uIdle.value = s.idle; u.uJet.value = s.jet; u.uTuck.value = s.tuck; u.uCurl.value = s.curl; u.uBr.value = s.br;
  u.uCam.value = s.cam; u.uStart.value = s.start; u.uPale.value = s.pale; u.uRing.value = s.ring;
}
/** a new skin state (all zero) */
export const newSkinState = () => ({ gait: 0, crawl: 0, idle: 0, jet: 0, tuck: 0, curl: 0, br: 0, cam: 0, start: 0, pale: 0, ring: 0 });
