/**
 * Glowing plankton: at night and in the dark deep a faint cloud of bioluminescent plankton drifts around the camera. Anything that moves through
 * it (the sub, its propeller wash, the mini sub, fish, dolphins, whales ...) makes the plankton nearby glow blue-green; the glow fades over ~1.5 s,
 * so the sub draws a wake, a burst (Shift) a brighter one, and a whale lights up its whole length.
 *
 * One THREE.Points system (additive, no depth write) with two layers. Each layer is a lattice of fixed points inside a box that is wrapped around
 * the box centre in the vertex shader (the same mod() as Snow), so the points stand still in the water while the box moves over them:
 *   near  - a dense box around the camera: the sub's wake, bursts, passing fish.
 *   guest - a wider, sparser box around the nearest big animal (the whale first, then a pod or a shark ... within CFG.guestRange), so that an animal
 *           passing 20-40 m from the sub still lights its own plankton. It fades out and in when the guest changes, and is off when there is none.
 * Each point carries an energy (attribute aEnergy) that this module keeps on the CPU: every frame the disturbers (a small fixed list of spheres:
 * position, radius, strength, gathered without allocation) raise the energy of the points inside them, the rest decays. The CPU wraps the lattice
 * exactly like the shader, so the energies stay with their points. Cost: half the points x (3 wraps + a few sphere tests) per frame, no allocations.
 *
 * Visibility follows darkness (daylight.darkness, depth): none in bright shallow water, rising at dawn and dusk, full at night and below ~45 m.
 * Nothing runs while the title screen or a panel is up, or while the strength is zero. The pictures taken in the camera view include the plankton
 * (point sizes are re-aimed at the snapshot camera through the 'capture' event); scorePhoto does not know about it.
 * Debug: `__game.plankton` = { points, u, energy, strength, update(dt), disturbers, guest } (see the end of this file).
 */
import { registerSetting } from '../settings.js';
import * as THREE from 'three';
import { shared } from '../materials.js';
import { camWater } from '../medium.js';
import { rngFor } from '../rng.js';

export const CFG = {
  near: { count: 1000, box: 18 },
  guest: { count: 800, box: 36 },
  guestRange: 110,      // m: the farthest big animal that gets a cloud of its own
  ahead: 4,             // m: near box centre ahead of the camera (the sub sits in front of the chase camera)
  maxDisturbers: 28,
  rise: 9,              // 1/s: a lit point eases up to its target (soft, never a flash)
  fade: 0.65,           // s: e-folding time of the glow (~1.5 s to nearly nothing)
  base: 0.3,            // brightness of an undisturbed point (relative to a fully lit one); guest points are dimmer
  size: [0.05, 0.3],    // m: point size at rest / fully lit (drawn in pixels, scaled like Snow); guest points are a bit larger at rest
  color: 0x5fffd8,
  darkFrom: 0.15, darkTo: 0.75,   // daylight.darkness range that fades the cloud in
  deepFrom: 10, deepTo: 45,       // depth (m) range that fades it in by day
  deepK: 0.9,           // strength reached by depth alone
  ease: 1.2,            // 1/s: the visible strength follows its target slowly
  guestEase: 1.5,       // 1/s: the guest cloud fades in and out
  drift: [0.06, 0.012, 0.045],   // m/s: a slow current carries the whole cloud
};

registerSetting({ id: 'world.plankton', group: 'World', label: 'Glowing plankton density (share of the points drawn; 0.5 = default, 1 = all)', type: 'number', min: 0, max: 1, step: 0.05, value: 0.5, apply: (v) => { u.uDensity.value = v; } });
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const PANELS = ['submarinePanel', 'album', 'bestiary', 'donate'];

const NN = CFG.near.count, N = NN + CFG.guest.count, MAXD = CFG.maxDisturbers;
const BOX0 = CFG.near.box, BOX1 = CFG.guest.box, WRAP = BOX0 * BOX1;   // the drift wraps at a common multiple of both boxes: no jump
const base = new Float32Array(N * 3), seed = new Float32Array(N), isGuest = new Float32Array(N), energy = new Float32Array(N);
const D = new Float64Array(MAXD * 5);    // per disturber: world x, y, z, r^2, strength (see add())
const DR = new Float64Array(MAXD * 5);   // the same relative to a layer's box centre (filled per layer)
let nd = 0;
const u = {
  uShift0: { value: new THREE.Vector3() }, uShift1: { value: new THREE.Vector3() }, uBox0: { value: BOX0 }, uBox1: { value: BOX1 },
  uCenter0: { value: new THREE.Vector3() }, uCenter1: { value: new THREE.Vector3() }, uGuestK: { value: 0 }, uTime: shared.uTime, uScale: { value: 800 },
  uStrength: { value: 0 }, uDensity: { value: 0.5 }, uFog: { value: 0.013 }, uColor: { value: new THREE.Color(CFG.color) }, uBase: { value: CFG.base }, uSize: { value: new THREE.Vector2(CFG.size[0], CFG.size[1]) },
};
const drift = [0, 0, 0], cen = new THREE.Vector3(), gc = new THREE.Vector3(), fwd = new THREE.Vector3(), sh0 = [0, 0, 0], sh1 = [0, 0, 0];
let points = null, cur = 0, G, intro = null, panels = null, scaleSaved = 0;
let guestOn = false, guestK = 0;   // the guest layer: has a centre, and how visible it is (0..1)
let bx = 0, by = 0, bz = 0, bd = 0, pdt = 0, phase = 0, guestLit = false;
const since = [0, 0];   // s since each half of the points was last refreshed   // best guest candidate of this frame

/** the lattice layout is a function of the world seed (the same clouds hang in the same water on every device); the shader's twinkle and bob stay unseeded (time driven) */
/**
 * The lattice is clustered, not uniform: each layer has a few swarms (gaussian blobs of unequal size, wrapped like the box so they drift with
 * the cloud) holding most of the points, and a thin scatter of strays between them. A point in the middle of a swarm sits close to its neighbours.
 */
const SWARM = { near: { n: 7, sigma: 1.5, share: 0.82 }, guest: { n: 6, sigma: 3.2, share: 0.86 } };
function build(seedValue) {
  const rng = rngFor(seedValue, 'plankton'), rand = rng, gauss = rng.gauss;
  for (const [layer, i0, i1, b] of [[SWARM.near, 0, NN, BOX0], [SWARM.guest, NN, N, BOX1]]) {
    const cl = Array.from({ length: layer.n }, () => ({ x: rand() * b, y: rand() * b, z: rand() * b, s: layer.sigma * (0.55 + 0.9 * rand()), w: 0.4 + rand() }));
    const tw = cl.reduce((a, c) => a + c.w, 0), wrap = (v) => ((v % b) + b) % b;
    for (let i = i0; i < i1; i++) {
      isGuest[i] = i < NN ? 0 : 1; seed[i] = rand();
      if (rand() > layer.share) { base[i * 3] = rand() * b; base[i * 3 + 1] = rand() * b; base[i * 3 + 2] = rand() * b; continue; }
      let r = rand() * tw, c = cl[0]; for (const k of cl) { r -= k.w; if (r <= 0) { c = k; break; } }
      base[i * 3] = wrap(c.x + gauss() * c.s); base[i * 3 + 1] = wrap(c.y + gauss() * c.s * 0.7); base[i * 3 + 2] = wrap(c.z + gauss() * c.s);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(base, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  g.setAttribute('aGuest', new THREE.BufferAttribute(isGuest, 1));
  g.setAttribute('aEnergy', new THREE.BufferAttribute(energy, 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float aSeed; attribute float aGuest; attribute float aEnergy; uniform vec3 uShift0, uShift1, uCenter0, uCenter1;
      uniform float uBox0, uBox1, uGuestK, uTime, uScale, uStrength, uFog, uBase, uDensity; uniform vec2 uSize; varying float vA; varying float vE;
      void main(){
        if (fract(aSeed*91.7) > uDensity) { vA = 0.; vE = 0.; gl_PointSize = 0.; gl_Position = vec4(2., 2., 2., 1.); return; }   // thinned out (debug setting plankton.density): the clusters stay, the points fade away at random
        float bx = mix(uBox0, uBox1, aGuest);
        vec3 q = mod(position + mix(uShift0, uShift1, aGuest) + bx*.5, bx) - bx*.5;   // same wrap as the CPU (plankton.js): the energy stays with its point
        float e = aEnergy, ph = aSeed * 6.2831;
        vec3 w = q + mix(uCenter0, uCenter1, aGuest) + vec3(sin(uTime*.5+ph), cos(uTime*.43+ph*1.7), sin(uTime*.37+ph*2.3)) * (.1 + .3*e);   // a slow bob, a swirl when lit
        vec4 mv = viewMatrix * vec4(w, 1.);
        gl_Position = projectionMatrix * mv;
        float dist = length(mv.xyz), tw = .7 + .3*sin(uTime*(1.1+aSeed*1.6)+ph*3.);
        float fade = (1. - smoothstep(bx*.3, bx*.5, length(q))) * smoothstep(.5, 3., -mv.z) * exp(-pow(uFog*dist, 2.)) * mix(1., uGuestK, aGuest) * smoothstep(.3, -.7, w.y);   // none above the water
        vA = uStrength * fade * (uBase*(1.-.7*aGuest)*tw + e*(.75 + .25*tw)); vE = e;
        gl_PointSize = clamp(uScale * (uSize.x*(1.+aGuest) + (uSize.y - uSize.x)*e) * (.6 + aSeed*.8) / max(-mv.z, .1), 1., 16.);
      }`,
    fragmentShader: `uniform vec3 uColor; varying float vA; varying float vE;
      void main(){ vec2 c = gl_PointCoord - .5; float r = length(c) * 2.; if (r > 1.) discard;
        float a = exp(-r*r*3.2) * vA; vec3 col = mix(uColor, vec3(.82, 1., .95), clamp(vE, 0., 1.) * .35);
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`,
  });
  points = new THREE.Points(g, mat); points.frustumCulled = false; points.visible = false; points.renderOrder = 2;
  return points;
}

/** a disturber: a sphere (world position, radius, strength 0..1) that lights the plankton inside it; ignored when it is outside both boxes */
function add(x, y, z, r, s) {
  if (nd >= MAXD || s < 0.01) return;
  const r0 = BOX0 / 2 + r, dx = x - cen.x, dy = y - cen.y, dz = z - cen.z;
  let hit = dx < r0 && dx > -r0 && dy < r0 && dy > -r0 && dz < r0 && dz > -r0;
  if (!hit && guestOn) { const r1 = BOX1 / 2 + r, ex = x - gc.x, ey = y - gc.y, ez = z - gc.z; hit = ex < r1 && ex > -r1 && ey < r1 && ey > -r1 && ez < r1 && ez > -r1; }
  if (!hit) return;
  const j = nd++ * 5; D[j] = x; D[j + 1] = y; D[j + 2] = z; D[j + 3] = r * r; D[j + 4] = s;
}

/** a sub moving through the water: its hull, and the propeller wash behind it */
function addSub(s, boost) {
  const sp = s.speed, f = s.fwd, p = s.pos, k = sstep(0.25, 3.5, sp) * (boost && sp > 2 ? 1 : 0.7), r = (2.2 + sp * 0.12) * (boost ? 1.3 : 1);
  add(p.x + f.x * 0.9, p.y + f.y * 0.9, p.z + f.z * 0.9, r, k);
  add(p.x - f.x * 0.9, p.y - f.y * 0.9, p.z - f.z * 0.9, r, k);
  const w = sstep(2, 24, Math.abs(s.omega)), pp = s.propPos;
  add(pp.x - f.x * 0.7, pp.y - f.y * 0.7, pp.z - f.z * 0.7, 1.4 + w * 1.6 * (boost ? 1.3 : 1), w * (boost ? 1 : 0.85));
}

/** a candidate for the guest cloud: the nearest to the camera wins (`bias` < 1 favours it) */
function candidate(x, y, z, bias) {
  const d = Math.hypot(x - cen.x, y - cen.y, z - cen.z) * bias;
  if (d < bd) { bd = d; bx = x; by = y; bz = z; }
}

const SPINE = [0.3, 0.15, 0, -0.15, -0.3];   // whale body: spheres along the axis, in body lengths from its centre
function gather(game) {
  nd = 0;
  const { sub, fauna, input } = game, act = game.active, boost = !!input.boost;
  bd = CFG.guestRange;
  const w = fauna.whale;
  if (w.active) candidate(w.pos.x, w.pos.y, w.pos.z, 0.4);
  for (const p of fauna.pods) if (p.active) candidate(p.pos.x, p.pos.y, p.pos.z, 0.8);
  const th = fauna.threats;   // sharks, pod leaders, giant squid and the plug-in groups' big animals (entry 0 is the sub)
  for (let i = 1; i < th.length; i++) candidate(th[i].x, th[i].y, th[i].z, 1);
  guestStep(game);   // the guest cloud's centre must be known before the disturbers are culled against it
  addSub(sub, boost && act === sub);
  if (act !== sub) addSub(act, false);
  if (w.active) {
    const cp = Math.cos(w.pitch), ax = Math.sin(w.yaw) * cp, ay = Math.sin(w.pitch), az = Math.cos(w.yaw) * cp, L = w.len, r = L * 0.4;   // a whale pushes a lot of water: its glow reaches well beyond the skin
    for (let i = 0; i < SPINE.length; i++) add(w.pos.x + ax * SPINE[i] * L, w.pos.y + ay * SPINE[i] * L, w.pos.z + az * SPINE[i] * L, r, 0.65);
    if (w.hasCalf && w.calfMesh.visible) add(w.calfPos.x, w.calfPos.y, w.calfPos.z, L * 0.15, 0.6);
  }
  for (const p of fauna.pods) if (p.active) for (let i = 0; i < p.n; i++) add(p.P[i * 3], p.P[i * 3 + 1], p.P[i * 3 + 2], Math.max(2, p.SC[i] * 0.9), 0.6);
  for (let i = 1; i < th.length; i++) add(th[i].x, th[i].y, th[i].z, clamp(th[i].r * 0.25, 1.5, 4.5), 0.6);
  for (const s of fauna.swarms) if (s.active) add(s.c.x, s.c.y, s.c.z, clamp(s.radius * 0.5, 2.5, 6), 0.3);   // a school of fish stirs the water gently
}

/** the guest cloud follows the best candidate; when the candidate changes (jumps), it fades out, moves and fades in again */
function guestStep(game) {
  const found = bd < CFG.guestRange, dt = pdt, k = 1 - Math.exp(-dt * CFG.guestEase);
  if (found && guestOn && Math.hypot(bx - gc.x, by - gc.y, bz - gc.z) < 18) { gc.set(bx, by, bz); guestK += (1 - guestK) * k; }   // the same animal (or one next to it)
  else if (guestOn) { guestK -= guestK * k * 1.5; if (guestK < 0.02) { guestK = 0; guestOn = false; } }                              // lost or replaced: fade out
  else if (found) { gc.set(bx, by, bz); guestOn = true; guestK = 0.001; }                                                         // a new guest: start its cloud there
  u.uGuestK.value = guestK;
}

/** one layer of the cloud (points i0..i1, wrapped box `box` around centre c, shift `sh`): raise the energy of the points inside a disturber, let the rest fade */
function layer(i0, i1, box, c, sh, rise, decay) {
  const half = box / 2, inv = 1 / box, sx = sh[0] + half, sy = sh[1] + half, sz = sh[2] + half;
  for (let k = 0, m = 0; k < nd; k++, m += 5) { DR[m] = D[m] - c.x; DR[m + 1] = D[m + 1] - c.y; DR[m + 2] = D[m + 2] - c.z; DR[m + 3] = D[m + 3]; DR[m + 4] = D[m + 4]; }
  for (let i = i0, j = i0 * 3; i < i1; i++, j += 3) {
    let x = base[j] + sx, y = base[j + 1] + sy, z = base[j + 2] + sz;
    x -= box * Math.floor(x * inv) + half; y -= box * Math.floor(y * inv) + half; z -= box * Math.floor(z * inv) + half;   // position relative to the box centre (shader: q)
    let tin = 0;
    for (let k = 0, m = 0; k < nd; k++, m += 5) {
      const dx = x - DR[m], dy = y - DR[m + 1], dz = z - DR[m + 2], d2 = dx * dx + dy * dy + dz * dz, r2 = DR[m + 3];
      if (d2 < r2) { const f = Math.min(1, (1 - d2 / r2) * 1.8), v = DR[m + 4] * f; if (v > tin) tin = v; }
    }
    let e = energy[i];
    if (tin > e) e += (tin - e) * rise; else { e *= decay; if (e < 0.004) e = 0; }
    energy[i] = e;
  }
}

/** the shader's wrap offset for a box centred on c: the drifted lattice minus the centre, folded into one box length */
function wrap(out, c, box) {
  out[0] = (drift[0] - c.x) % box; if (out[0] < 0) out[0] += box;
  out[1] = (drift[1] - c.y) % box; if (out[1] < 0) out[1] += box;
  out[2] = (drift[2] - c.z) % box; if (out[2] < 0) out[2] += box;
}

function step(dt, game) {
  const { camera } = game, dr = CFG.drift;
  pdt = dt;
  camera.getWorldDirection(fwd);
  cen.copy(camera.position).addScaledVector(fwd, CFG.ahead);
  for (let a = 0; a < 3; a++) drift[a] = (drift[a] + dr[a] * dt) % WRAP;
  { const fl = game.active && game.active.flow; if (fl) { drift[0] = (drift[0] + fl.x * dt) % WRAP; drift[2] = (drift[2] + fl.z * dt) % WRAP; } }   // the plankton is carried by the water: inside a current it streams past a hull that holds still (ocean currents)
  gather(game);
  wrap(sh0, cen, BOX0); u.uShift0.value.set(sh0[0], sh0[1], sh0[2]); u.uCenter0.value.copy(cen);
  // every frame refreshes one half of each layer (alternating), with the time since that half was last refreshed: half the CPU, the same glow
  const h = phase; phase ^= 1; since[0] += dt; since[1] += dt; const sdt = since[h]; since[h] = 0;
  const rise = 1 - Math.exp(-sdt * CFG.rise), decay = Math.exp(-sdt / CFG.fade), nh = NN >> 1, gh = NN + ((N - NN) >> 1);
  layer(h ? nh : 0, h ? NN : nh, BOX0, cen, sh0, rise, decay);
  if (guestOn) { guestLit = true; wrap(sh1, gc, BOX1); u.uShift1.value.set(sh1[0], sh1[1], sh1[2]); u.uCenter1.value.copy(gc); layer(h ? gh : NN, h ? N : gh, BOX1, gc, sh1, rise, decay); }
  else if (guestLit) { guestLit = false; energy.fill(0, NN); }   // a dark layer holds no glow: a new guest starts from rest
  points.geometry.attributes.aEnergy.needsUpdate = true;
}

function started() { return (intro ||= document.getElementById('intro'))?.classList.contains('gone'); }
function panelOpen() { panels ||= PANELS.map((id) => document.getElementById(id)); for (const e of panels) if (e && !e.hidden) return true; return false; }

/** how much plankton the water carries right now: darkness (night, dusk, dawn) or depth */
function target(game) {
  const dark = sstep(CFG.darkFrom, CFG.darkTo, game.daylight.darkness), deep = sstep(CFG.deepFrom, CFG.deepTo, -game.camera.position.y) * CFG.deepK;
  return Math.max(dark, deep);
}

function update(dt, game) {
  const want = started() ? target(game) : 0, med = camWater(game);   // the camera medium (1 under, 0 in the air) fades the cloud with the waterline
  cur += (want - cur) * (1 - Math.exp(-dt * CFG.ease));
  if (want === 0 && cur < 0.004) { cur = 0; if (points.visible) { points.visible = false; energy.fill(0); guestOn = false; guestK = 0; guestLit = false; points.geometry.attributes.aEnergy.needsUpdate = true; } return; }
  if (med < 0.004) { points.visible = false; return; }
  points.visible = true; u.uStrength.value = cur * med;
  if (panelOpen()) return;
  u.uFog.value = game.scene.fog.density;
  u.uScale.value = game.renderer.domElement.height * 0.5 / Math.tan(THREE.MathUtils.degToRad(game.camera.fov) / 2);
  step(Math.min(dt, 0.1), game);
}

export default {
  name: 'plankton',
  init(game) {
    G = game; game.scene.add(build(game.field.seed));
    game.bus.on('capture', (e) => {   // the picture shows the plankton: point sizes follow the snapshot camera and its render height
      if (e.phase === 'before') { scaleSaved = u.uScale.value; u.uScale.value = e.h * 0.5 / Math.tan(THREE.MathUtils.degToRad(e.cam.fov) / 2); }
      else u.uScale.value = scaleSaved;
    });
    game.plankton = { points, u, energy, get strength() { return cur; }, set strength(v) { cur = v; }, update: (dt) => update(dt, G), get disturbers() { return nd; }, get guest() { return guestOn ? guestK : -1; } };
  },
  update,
};
