/**
 * The water around a floating or cruising hull (the main sub and the mini sub, each with its own state).
 *
 *  - Ripples (src/ripples.js): rings from the bow while it moves (stronger and farther with speed), bobbing rings and the propeller's wash at the stern when it idles,
 *    and a ring for every bus 'splash' (landing from a leap, breaching animals, plunging birds). They are drawn by the Surface shader as displacement and normals.
 *  - Bow wave: a bulge of water piled in front of the hull (`hull` in ripples.js, bumped into the Surface), a foam crest at the bow that grows with speed, and a ribbon
 *    mesh that follows the sub's actual track (a ring buffer of bow positions, `NS` segments per hull): a V shaped wedge (arms at the Kelvin angle, 19.5 deg: the offset
 *    grows by 0.354 m per metre of track since the bow passed) and the foamy, turbulent wash behind the propeller. Arms live ~4 s, the wash ~5.5 s. The age is computed in the
 *    vertex shader from shared.uTime, so a segment is written once; only the live head segment is rewritten each frame. None in the air, fading as the hull leaves the water.
 *  - Hull spray: a wave crest washing over the hull (a sample sphere of Sub._medium going from dry to under) or the bow slapping into a wave throws droplets off the hull
 *    (features/splash.js `hull`: pooled, plus a small foam wash on the water) and a small 'splash' event with `slap: true` for the air audio. Overwash dries off over time.
 *  - Wet hull (src/wet.js): `model.wetU.uWet` is 1 after the sea has covered the hull (fully under, or washed over) and dries linearly over ~7 s above water.
 *
 * Everything is pooled and allocation free per frame. Settings (group 'Surface'): surface.bowwave, surface.hullspray (ripples: ripples.js, wet hull: wet.js).
 * Debug: `__game.wake.stats`, `__game.ripples.add(x, z, strength)`.
 */
import * as THREE from 'three';
import { shared } from '../materials.js';
import { WAVES_GLSL, sea } from '../sea.js';
import { registerSetting } from '../settings.js';
import { skyU, SKY_GLSL, SKY_NOISE } from '../sky.js';
import { bus } from '../bus.js';
import { ripples, hull, rippleU, RIPPLE_GLSL } from '../ripples.js';
import { wetCfg } from '../wet.js';

let BW = 1, HS = 1;
registerSetting({ id: 'surface.bowwave', group: 'Surface', label: 'Bow wave, foam crest and wake behind the hull (x of the default; 0 = none)', type: 'number', min: 0, max: 3, step: 0.1, value: 1, apply: (v) => { BW = v; } });
registerSetting({ id: 'surface.hullspray', group: 'Surface', label: 'Spray off the hull when waves wash over it or slap it (x of the default; 0 = none)', type: 'number', min: 0, max: 3, step: 0.1, value: 1, apply: (v) => { HS = v; } });

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rnd = Math.random;
const NS = 80, BLOCK = NS + 1, NSUB = 2, NI = NSUB * BLOCK;   // segments per hull (ring buffer) + one live head segment, hulls
const ARM_LIFE = 4.2, WASH_LIFE = 5.5, KELVIN = 0.354;

// ---------- the track ribbons: instanced quads, three strips (wash, left arm, right arm) per segment ----------
const aP0 = new Float32Array(NI * 4), aP1 = new Float32Array(NI * 4), aD = new Float32Array(NI * 4), aK = new Float32Array(NI * 4), aM = new Float32Array(NI);
const uSub = { value: [new THREE.Vector4(), new THREE.Vector4()] };   // per hull: x = arc length of the bow track so far (m), y = hull radius (m)
let ribbons = null, bow = null;
const bA = new Float32Array(NSUB * 4), bB = new Float32Array(NSUB * 4);

const FOAM_FS_COMMON = /* glsl */`
  uniform vec3 uLit, uHazeCol; uniform float uHazeD;
  vec3 foamCol(vec2 p, float n, float a){
    float d = length(vec3(p.x - cameraPosition.x, -cameraPosition.y, p.y - cameraPosition.z));
    float hz = 1. - exp(-pow(d * uHazeD, 2.));
    return mix(uLit * (.84 + .16 * n), uHazeCol, hz);
  }`;

function buildRibbons(scene, surfaceU) {
  const pos = [], idx = [];
  for (let q = 0; q < 3; q++) for (let i = 0; i < 2; i++) for (let j = 0; j < 5; j++) pos.push(i, -1 + j * 0.5, q);
  for (let q = 0; q < 3; q++) for (let j = 0; j < 4; j++) { const a = q * 10 + j; idx.push(a, a + 5, a + 1, a + 1, a + 5, a + 6); }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx);
  const dyn = (arr, n) => new THREE.InstancedBufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aP0', dyn(aP0, 4)); geo.setAttribute('aP1', dyn(aP1, 4)); geo.setAttribute('aD', dyn(aD, 4)); geo.setAttribute('aK', dyn(aK, 4)); geo.setAttribute('aM', dyn(aM, 1));
  geo.instanceCount = NI;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, uSub, uAmp: surfaceU.uAmp, uFreq: surfaceU.uFreq, uSpeed: surfaceU.uSpeed, uGust: surfaceU.uGust, uLit: surfaceU.uLit, uHazeCol: surfaceU.uHazeCol, uHazeD: surfaceU.uHazeD, ...rippleU, ...skyU },
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, side: THREE.DoubleSide,
    vertexShader: `${WAVES_GLSL}
      ${RIPPLE_GLSL}
      attribute vec4 aP0, aP1, aD, aK; attribute float aM; uniform vec4 uSub[2];
      varying vec4 vA; varying vec3 vP; varying float vR;
      void main(){
        float u = position.x, v = position.y; int mode = int(position.z + .5);
        vec4 sb = uSub[int(aM + .5)];
        vec2 pc = mix(aP0.xy, aP1.xy, u), dr = mix(aD.xy, aD.zw, u); dr /= max(length(dr), 1e-4); vec2 nr = vec2(-dr.y, dr.x);
        float t = mix(aP0.z, aP1.z, u), s = mix(aP0.w, aP1.w, u), age = uTime - t, L = max(sb.x - s, 0.), R = sb.y;
        float str = mode == 0 ? mix(aK.z, aK.w, u) : mix(aK.x, aK.y, u);
        float a = age / (mode == 0 ? ${WASH_LIFE.toFixed(1)} : ${ARM_LIFE.toFixed(1)});
        if (a >= 1. || str < .004) { gl_Position = vec4(2., 2., 2., 1.); vA = vec4(0.); vP = vec3(0.); vR = 1.; return; }
        float lat, hw;
        if (mode == 0) { lat = 0.; hw = R * .62 + .085 * L; }
        else { lat = (mode == 1 ? -1. : 1.) * (R * .6 + ${KELVIN} * L); hw = R * .3 + .08 * L; }
        vec2 p = pc + nr * (lat + v * hw);
        gl_Position = projectionMatrix * viewMatrix * vec4(p.x, surfaceY(p) + .045, p.y, 1.);
        vA = vec4(v, a, float(mode), str); vP = vec3(p, L); vR = R;
      }`,
    fragmentShader: `${WAVES_GLSL}
      ${SKY_GLSL}
      ${SKY_NOISE}
      ${FOAM_FS_COMMON}
      varying vec4 vA; varying vec3 vP; varying float vR;
      void main(){
        float v = vA.x, a = vA.y, str = vA.w, cr = 1. - abs(v), L = vP.z, R = vR;
        float n = fbm(vP.xy * 1.1 + vec2(uTime * .05, -uTime * .04), 3), n2 = fbm(vP.xy * 3.3 - vec2(uTime * .08, 0.), 2), tex = n * .6 + n2 * .4, al;
        if (vA.z < .5) {   // wash: a turbulent patch behind the propeller, streaky along the track and breaking up as it ages
          float core = smoothstep(0., .9, cr), st = fbm(vec2(L * .45, v * 2.4 + L * .02), 3);
          float foam = smoothstep(.34, .62, tex * .6 + st * .4 + core * .34 + (1. - a) * .22 - .28);
          al = foam * smoothstep(0., .5, cr) * pow(1. - a, 1.35) * smoothstep(1.4 * R, 3.2 * R, L) * str * .85;
        } else {           // an arm of the wedge: a soft ridge of broken foam that spreads and fades along the track
          float ridge = pow(cr, 1.1);
          float foam = smoothstep(.3, .6, tex + ridge * .42 - .26 + (1. - a) * .12);
          al = (foam * .8 + ridge * .12) * ridge * pow(1. - a, 1.5) * smoothstep(0., 2. * R, L + R) * str / (1. + .045 * L);
        }
        gl_FragColor = vec4(foamCol(vP.xy, n, a), clamp(al, 0., 1.) * .9);
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 2; m.visible = false; scene.add(m);
  return m;
}

/** the foam crest at each bow: one instanced quad per hull; (x, z, dirX, dirZ), (length, width, strength) written each frame */
function buildBow(scene, surfaceU) {
  const g = new THREE.PlaneGeometry(1, 1, 1, 1); g.rotateX(-Math.PI / 2);
  const geo = new THREE.InstancedBufferGeometry(); geo.index = g.index; geo.setAttribute('position', g.attributes.position);
  geo.setAttribute('aA', new THREE.InstancedBufferAttribute(bA, 4).setUsage(THREE.DynamicDrawUsage)); geo.setAttribute('aB', new THREE.InstancedBufferAttribute(bB, 4).setUsage(THREE.DynamicDrawUsage));
  geo.instanceCount = NSUB;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, uAmp: surfaceU.uAmp, uFreq: surfaceU.uFreq, uSpeed: surfaceU.uSpeed, uGust: surfaceU.uGust, uLit: surfaceU.uLit, uHazeCol: surfaceU.uHazeCol, uHazeD: surfaceU.uHazeD, ...rippleU, ...skyU },
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -7, polygonOffsetUnits: -7, side: THREE.DoubleSide,
    vertexShader: `${WAVES_GLSL}
      ${RIPPLE_GLSL}
      attribute vec4 aA, aB; varying vec2 vL; varying float vS; varying vec2 vW;
      void main(){
        vS = aB.z; vL = vec2(position.x, -position.z) * 2.;
        if (aB.z < .004) { gl_Position = vec4(2., 2., 2., 1.); return; }
        vec2 dr = aA.zw, nr = vec2(-dr.y, dr.x);
        vec2 p = aA.xy + dr * (-position.z * aB.x) + nr * (position.x * aB.y); vW = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p.x, surfaceY(p) + .055, p.y, 1.);
      }`,
    fragmentShader: `${WAVES_GLSL}
      ${SKY_GLSL}
      ${SKY_NOISE}
      ${FOAM_FS_COMMON}
      varying vec2 vL; varying float vS; varying vec2 vW;
      void main(){
        float u = vL.y, v = vL.x;   // u: toward the bow (-1 stern .. 1 tip), v: across
        float n = fbm(vW * 2.1 + vec2(uTime * .3, -uTime * .2), 3);
        vec2 q = vec2((u - .05) * .9, v * 1.1); float r = length(q);
        float collar = smoothstep(.3, .56, r) * (1. - smoothstep(.62, .96, r)) * smoothstep(-.8, .05, u);   // the crest: a collar hugging the bow, flanks trailing back
        float tip = exp(-dot(vec2((u - .62) * 2.3, v * 2.2), vec2((u - .62) * 2.3, v * 2.2)));
        float foam = smoothstep(.32, .62, n * .85 + collar * .55 + tip * .3 - .3);
        float al = clamp((collar * .9 + tip * .6) * foam * vS, 0., 1.) * (1. - smoothstep(.9, 1., r));
        gl_FragColor = vec4(foamCol(vW, n, 0.), al * .92);
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 2; m.visible = false; scene.add(m);
  return m;
}

// ---------- one hull ----------
const _ev = { x: 0, y: 0, z: 0, power: 0, dir: 'out', vy: 0, slap: true };
const OVERWASH = 0.93;   // a sample sphere of Sub._medium that is this submerged has its top under the surface: water over the hull

function makeState(idx) {
  return {
    idx, sub: null, fresh: true, active: false, hasLast: false, S: 0, bx: 0, bz: 0, ringI: 0,
    lx: 0, lz: 0, lt: 0, ls: 0, ldx: 0, ldz: 1, la: 0, lw: 0,
    ringT: 0, bobT: 0.5, propT: 0, airPrev: -99, ps: new Float32Array(4), cool: new Float32Array(4), trickle: 0, kw: 0, sk: 0, wet: 0, spray: 0,
  };
}

/** how much of the water effect a hull has: 0 in the air and well under the surface, 1 floating (or with its top just under the waterline) */
function nearK(sub) {
  if (sub.airborne) return 0;
  const R = sub.radius, s = clamp(R / 0.9, 0.3, 1.2), top = -(sub.air + R);   // top: how far the hull top is under the waterline (negative: above)
  return sstep(0.05, 0.4, sub.phi) * (1 - sstep(0.1 * s, 1.0 * s, top));
}

/** a burst of hull spray at sample j: 0 bow, 1 stern, 2 port, 3 starboard; P 0..1 */
function sprayAt(st, j, P, n, G) {
  const sub = st.sub, f = sub.fwd, R = sub.radius, hl = 0.6 * R, side = 0.7 * R;
  const hn = Math.hypot(f.x, f.z) || 1, dx = f.x / hn, dz = f.z / hn, rx = -Math.cos(sub.yaw), rz = Math.sin(sub.yaw);
  let ox = 0, oz = 0, ex = dx, ez = dz;   // offset of the sample from the hull centre, and the direction the spray leaves in
  if (j === 0) { ox = dx * (hl + R * 0.5); oz = dz * (hl + R * 0.5); }
  else if (j === 1) { ox = -dx * hl; oz = -dz * hl; ex = -dx * 0.3 + (rnd() - 0.5) * 0.6; ez = -dz * 0.3; }
  else { const sg = j === 2 ? -1 : 1; ox = rx * side * sg; oz = rz * side * sg; ex = rx * sg + dx * 0.5; ez = rz * sg + dz * 0.5; }
  const el = Math.hypot(ex, ez) || 1, x = sub.pos.x + ox, z = sub.pos.z + oz, y = sea.waterline(x, z) + 0.1;
  G.splash.hull(x, y, z, ex / el, ez / el, P, Math.round(n * HS));
  if (j === 0 && P > 0.1) G.splash.hull(x + dx * 0.1, y, z + dz * 0.1, dx, dz, P * 0.7, Math.round(n * 0.5 * HS));   // the bow throws some straight ahead too
  _ev.x = x; _ev.y = y; _ev.z = z; _ev.power = clamp(0.05 + 0.3 * P, 0.04, 0.35); bus.emit('splash', _ev);
  st.wet = 1;
}

let G = null, surf = null;
const states = [makeState(0), makeState(1)];
let tAny = -99;

function stepHull(st, dt, t) {
  const sub = st.sub, R = sub.radius, p = sub.pos, v = sub.vel, f = sub.fwd, model = sub.model;
  const speed = Math.hypot(v.x, v.z), kw = (st.kw = nearK(sub)), rs = Math.sqrt(R / 0.9);
  const sk = (st.sk = clamp((speed - 0.5) / (4.2 * rs), 0, 1));
  // heading of the wake: the way it is moving, or the way it points
  let dx = f.x, dz = f.z;
  if (speed > 0.6) { dx = v.x; dz = v.z; }
  const dn = Math.hypot(dx, dz) || 1; dx /= dn; dz /= dn;
  const bowL = R * 1.4, bx = p.x + dx * bowL, bz = p.z + dz * bowL;

  // ---------- ripples ----------
  const vrel = st.airPrev > -50 && dt > 1e-4 ? (sub.air - st.airPrev) / dt : 0; st.airPrev = sub.air;
  if (kw > 0.05) {
    st.ringT -= dt;
    if (st.ringT <= 0 && sk > 0.04) {   // rings from the bow while it moves: faster = more often, stronger, farther
      st.ringT = 0.42 - 0.2 * sk;
      const reach = (2.4 + 4.5 * sk) * rs, life = 1.8 + 0.7 * sk;
      ripples.ring(bx, bz, (0.012 + 0.032 * sk) * kw * rs, R * 0.4, life, 0.5 + 0.3 * sk, reach / life);
    }
    st.bobT -= dt;
    if (st.bobT <= 0 && sk < 0.7) {   // bobbing at rest: a gentle ring from the hull, stronger when the swell heaves it
      st.bobT = 1.5 + rnd() * 0.8;
      const reach = 2.2 * rs, life = 2.6;
      ripples.ring(p.x, p.z, (0.009 + 0.012 * Math.min(1, Math.abs(vrel) / 0.6)) * kw * rs, R * 1.0, life, 0.45, reach / life);
    }
    st.propT -= dt;
    const om = Math.abs(sub.omega);
    if (st.propT <= 0 && om > 3 && sub.phiProp > 0.3) {   // propeller wash at the stern
      st.propT = 0.34;
      const pp = sub.propPos, w = Math.min(1, om / 28), reach = 1.7 * rs, life = 1.4;
      ripples.ring(pp.x, pp.z, (0.007 + 0.013 * w) * sub.phiProp * kw * rs, 0.15 * rs, life, 0.38, reach / life);
    }
  }

  // ---------- bow bulge and foam crest ----------
  const arm = BW * kw * sk, wash = BW * kw * clamp(0.12 + 0.88 * Math.min(1, Math.abs(sub.omega) / 26) * sub.phiProp, 0, 1) * clamp(sk * 1.4 + Math.min(1, Math.abs(sub.omega) / 40) * 0.3, 0, 1);
  const ha = st.idx * 4, amp = Math.min(0.08 * rs * rs, 0.085 * rs * rs * arm * arm * (0.4 + 0.6 * arm));
  hull.a[ha] = bx - dx * bowL; hull.a[ha + 1] = bz - dz * bowL; hull.a[ha + 2] = dx; hull.a[ha + 3] = dz;
  hull.b[ha] = R * 1.5; hull.b[ha + 1] = R; hull.b[ha + 2] = amp > 0.004 ? amp : 0; hull.b[ha + 3] = 0;
  bA[ha] = bx - dx * R * 0.35; bA[ha + 1] = bz - dz * R * 0.35; bA[ha + 2] = dx; bA[ha + 3] = dz;
  const sc = 0.55 + 0.9 * sk; bB[ha] = R * 2.7 * sc; bB[ha + 1] = R * 3.6 * sc; bB[ha + 2] = arm > 0.03 ? clamp(arm * 1.25, 0, 1) : 0; bB[ha + 3] = 0;

  // ---------- the track ribbons ----------
  const base = st.idx * BLOCK;
  if (st.hasLast && Math.hypot(bx - st.bx, bz - st.bz) > 15) { st.hasLast = false; for (let i = 0; i < BLOCK; i++) { const k = (base + i) * 4; aK[k] = aK[k + 1] = aK[k + 2] = aK[k + 3] = 0; } }   // a jump (teleport, sub swap): drop the old trail
  const cs = st.S + (st.hasLast ? Math.hypot(bx - st.bx, bz - st.bz) : 0);
  st.bx = bx; st.bz = bz; st.S = cs;
  if (!st.hasLast) { st.hasLast = true; st.lx = bx; st.lz = bz; st.lt = t; st.ls = cs; st.ldx = dx; st.ldz = dz; st.la = arm; st.lw = wash; }
  const dist = Math.hypot(bx - st.lx, bz - st.lz);
  if (dist > 0.35 || (t - st.lt > 0.25 && dist > 0.04)) {
    seg(base + (st.ringI++ % NS), st, bx, bz, t, cs, dx, dz, arm, wash, st.idx);
    st.lx = bx; st.lz = bz; st.lt = t; st.ls = cs; st.ldx = dx; st.ldz = dz; st.la = arm; st.lw = wash;
  }
  seg(base + NS, st, bx, bz, t, cs, dx, dz, arm, wash, st.idx);   // the live head segment
  uSub.value[st.idx].set(cs, R, 0, 0);
  st.active = arm > 0.004 || wash > 0.004;
  if (st.active || st.la > 0.004 || st.lw > 0.004) tAny = t;

  // ---------- spray off the hull, wet ----------
  const medium = !sub.airborne && sub.phi < 0.985 && sub.air > -2.2 * R;
  stepSpray(st, dt, medium, speed, rs);
  // wetness: fully under = soaked; sprayed (st.wet set by sprayAt) = soaked; otherwise it dries linearly in 7 s
  if (sub.phi > 0.985) st.wet = 1;
  else if (st.wet > 0) st.wet = Math.max(0, st.wet - dt / 7);
  const U = model && model.wetU;
  if (U) { U.uWet.value = st.wet * wetCfg.k; U.uWetY.value = sub.water; }
}

function seg(slot, st, cx, cz, ct, cs, cdx, cdz, ca, cw, idx) {
  const k = slot * 4;
  aP0[k] = st.lx; aP0[k + 1] = st.lz; aP0[k + 2] = st.lt; aP0[k + 3] = st.ls;
  aP1[k] = cx; aP1[k + 1] = cz; aP1[k + 2] = ct; aP1[k + 3] = cs;
  aD[k] = st.ldx; aD[k + 1] = st.ldz; aD[k + 2] = cdx; aD[k + 3] = cdz;
  aK[k] = st.la; aK[k + 1] = ca; aK[k + 2] = st.lw; aK[k + 3] = cw; aM[slot] = idx;
}

function stepSpray(st, dt, medium, speed, rs) {
  const sub = st.sub, R = sub.radius, ps = st.ps, cool = st.cool;
  if (st.fresh) { st.fresh = false; ps[0] = sub.sBow; ps[1] = sub.sStern; ps[2] = sub.sPort; ps[3] = sub.sStar; return; }
  let over = 0;
  for (let j = 0; j < 4; j++) {
    const s = j === 0 ? sub.sBow : j === 1 ? sub.sStern : j === 2 ? sub.sPort : sub.sStar;
    const prev = ps[j], ds = dt > 1e-4 ? (s - prev) / dt : 0; ps[j] = s;
    if (cool[j] > 0) cool[j] -= dt;
    if (!medium || HS <= 0) continue;
    const rise = ds * 2 * R;   // how fast the water climbs the hull there, m/s
    if (s >= OVERWASH) over = Math.max(over, s);
    if (prev < OVERWASH && s >= OVERWASH && cool[j] <= 0 && rise > 0.25) {   // a crest washes over the hull
      cool[j] = 0.5; sprayAt(st, j, clamp(0.12 + rise * 0.16 + speed * 0.04, 0.1, 0.8), (10 + 22 * clamp(rise / 2, 0, 1)) * (0.5 + rs * 0.5), G);
    } else if (j === 0 && cool[0] <= 0 && rise > 0.8 && s > 0.3 && s < OVERWASH && speed > 1) {   // the bow slaps into a wave
      cool[0] = 0.35; sprayAt(st, 0, clamp(0.08 + rise * 0.1 + speed * 0.03, 0.08, 0.6), (8 + 14 * clamp(rise / 2.5, 0, 1)) * (0.5 + rs * 0.5), G);
    }
  }
  if (over > 0 && medium && HS > 0) {   // water running off the deck while it is awash
    st.trickle += dt * 16 * (over - OVERWASH) / (1 - OVERWASH);
    while (st.trickle >= 1) { st.trickle -= 1; sprayAt(st, rnd() < 0.5 ? 0 : rnd() < 0.5 ? 2 : 3, 0.06, 2, G); }
  } else st.trickle = 0;
  st.spray = over;
}

// ---------- events ----------
function onSplash(e) {
  if (e.slap) return;
  const P = clamp(+e.power || 0, 0, 1); if (P < 0.06) return;
  const out = e.dir === 'out';
  ripples.add(e.x, e.z, (out ? 0.6 : 1.1) * P, 2.5 + 7 * P);
  if (!out && P > 0.5) ripples.ring(e.x, e.z, 0.03 * P, 0.4, 3.2, 1.1, 5 / 3.2);   // the big ones send a long swell after the first ring
}

function update(dt, game) {
  G = game; const t = shared.uTime.value;
  const main = game.sub, mini = game.mini;
  const a = states[0], b = states[1];
  if (a.sub !== main) { a.sub = main; a.hasLast = false; a.fresh = true; }
  const msub = mini && mini.on ? mini.sub : null;
  if (b.sub !== msub) { b.sub = msub; b.hasLast = false; b.fresh = true; hull.b[6] = 0; bB[6] = 0; }
  if (a.sub) stepHull(a, dt, t);
  if (b.sub) stepHull(b, dt, t);
  else { hull.b[6] = 0; bB[6] = 0; }
  const live = ripples.update();
  const bump = hull.b[2] > 0 || hull.b[6] > 0;
  const trail = t - tAny < Math.max(ARM_LIFE, WASH_LIFE) + 0.3;
  ribbons.visible = trail; bow.visible = bB[2] > 0 || bB[6] > 0;
  if (trail || bow.visible) {
    const g = ribbons.geometry.attributes;
    g.aP0.needsUpdate = g.aP1.needsUpdate = g.aD.needsUpdate = g.aK.needsUpdate = g.aM.needsUpdate = true;
    const bg = bow.geometry.attributes; bg.aA.needsUpdate = bg.aB.needsUpdate = true;
  }
  const f = game.active || main;
  surf.place(f.pos.x, f.pos.z, live > 0 || bump, game.camera.position);
}

export default {
  name: 'wake',
  init(game) {
    G = game; surf = game.surface;
    ribbons = buildRibbons(game.scene, surf.u); bow = buildBow(game.scene, surf.u);
    bus.on('splash', onSplash);
    game.ripples = ripples;
    game.wake = { states, update: (dt) => update(dt, G), ribbons, bow, get stats() { return states.map((s) => ({ on: s.active, kw: s.kw, sk: s.sk, wet: s.wet, S: s.S, spray: s.spray })); } };
  },
  update,
};
