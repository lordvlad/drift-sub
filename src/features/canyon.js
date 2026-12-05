/**
 * Canyon run: every canyon (a procedural place, see biomes.js) has a red smoke marker at its entrance - the first point of its line. Dive in
 * through the entrance and a timer starts; get as far along the canyon as fast as you can. Progress = the furthest distance reached along
 * the canyon's centre line. The run is complete at the far end; it also ends when the sub leaves the canyon for a while, when it stalls, or
 * the moment the hull takes damage - then the sub is lifted out of the canyon on its own (Sub.forceRise). Repairs are locked while the run
 * (and that ascent) lasts (fleet.repairLock). The best five runs with a picture are kept in canyon-records.jsx (Records tab of the Commissions panel).
 */
import * as THREE from 'three';
import { t } from '../i18n.js';
import { addStyle } from '../ui.js';
import { shared } from '../materials.js';
import { captureView } from './capture-view.js';
import { addRecord, best, fmtTime, fmtResult } from './canyon-records.jsx';

export const CFG = {
  markRange: 260,        // m: canyons whose entrance is this close to the sub get a smoke marker
  markDrop: 330,         // m: markers further away than this are removed
  maxMarkers: 4,
  gate: 24,              // m along the line within which the sub counts as "at the entrance"
  gateWidth: 1.5,        // x hw: lateral reach of the entrance
  outWidth: 2,           // x hw: further from the centre line (or ...
  outAbove: 4,           // ... m above the rim) counts as outside the canyon
  outTime: 2,            // s outside before the run ends
  stallTime: 60,         // s without progress before the run ends
  finishBefore: 12,      // m before the far end that count as through
  minDist: 30,           // m: shorter runs are not recorded
  cooldown: 20,          // s before the same canyon can be started again
  riseMax: 15,           // s at most for the forced ascent
  riseClear: 1.8,        // m of clearance above the rim at which the sub is released
  cardTime: 9,
  smokeH: 55, smokeN: 240,
};

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const started = () => document.getElementById('intro')?.classList.contains('gone');

let G, timerEl, barEl, textEl, cardEl, cardT = 0, cardUrl = '';
const S = { hit: false, phase: 'idle', c: null, tau: 0, far: 0, out: 0, stall: 0, dmg: 0, rise: 0, kind: '', shown: '', cool: new Map(), scan: 0, near: [], result: null };

// ───────────────────────────── canyon geometry ─────────────────────────────
const infos = new WeakMap();
/** derived data of a canyon feature (public place from field.featuresNear): the raw line plus cumulative lengths and the entrance */
function infoOf(p) {
  let c = infos.get(p);
  if (!c) {
    const f = p.f, L = f.line, cum = [0];
    for (let i = 0; i < L.len.length; i++) cum.push(cum[i] + L.len[i]);
    c = { p, id: p.id, pts: L.pts, len: L.len, cum, total: L.total, hw: f.hw, depth: f.depth, x0: L.pts[0], z0: L.pts[1] };
    infos.set(p, c);
  }
  return c;
}
const P = { d: 0, s: 0, px: 0, pz: 0, nx: 0, nz: 1 };
/** nearest point of the centre line to (x, z), searching only the segments that overlap [lo, hi] m along it: writes P (distance, along, point, unit normal) */
function project(c, x, z, lo = 0, hi = 1e9) {
  const p = c.pts; let bd = 1e18;
  for (let i = 0, s = 0; i + 3 < p.length; i += 2, s++) {
    if (c.cum[s + 1] < lo) continue;
    if (c.cum[s] > hi) break;
    const ax = p[i], az = p[i + 1], ex = p[i + 2] - ax, ez = p[i + 3] - az, l = c.len[s];
    let u = l > 0 ? ((x - ax) * ex + (z - az) * ez) / (l * l) : 0; u = u < 0 ? 0 : u > 1 ? 1 : u;
    const qx = ax + ex * u, qz = az + ez * u, dx = x - qx, dz = z - qz, d2 = dx * dx + dz * dz;
    if (d2 < bd) { bd = d2; P.s = c.cum[s] + u * l; P.px = qx; P.pz = qz; P.nx = l > 0 ? -ez / l : 0; P.nz = l > 0 ? ex / l : 1; }
  }
  P.d = Math.sqrt(bd);
  return P;
}
/** height of the canyon's rim beside the (already projected) point P: the higher of the two banks */
/** height the sub must stay below to count as inside: the rim, but never less than 6 m above the floor (the canyon mouth is shallow) */
const insideTop = (c, x, z) => Math.max(rimAtP(c), G.field.heightAt(x, z) + 6);
function rimAtP(c) {
  const off = c.hw * 2.2 + 2.5, f = G.field;
  return Math.max(f.heightAt(P.px + P.nx * off, P.pz + P.nz * off), f.heightAt(P.px - P.nx * off, P.pz - P.nz * off));
}

// ───────────────────────────── red smoke marker ─────────────────────────────
const VERT = /* glsl */`
attribute vec4 aP;   // phase, rate, size, unused
attribute vec3 aR;   // random -1..1
uniform float uTime, uScale;
varying vec4 vCol;
#include <fog_pars_vertex>
void main(){
  float life = 30.0, t = uTime;
  float age = fract(aP.x + t * aP.y / life);
  vec3 p = vec3(0.0, pow(age, 0.85) * 55.0, 0.0);   // the mesh's scale.y fits the column under the surface
  p.xz += vec2(0.9, 0.5) * age * age * 16.0 + aR.xz * (0.2 + age * 2.0)
        + 1.3 * age * vec2(sin(t * 0.3 + aR.y * 6.28 + age * 4.0), cos(t * 0.27 + aR.x * 6.28 + age * 3.5));
  float wsz = (1.4 + age * 5.5) * (0.7 + aP.z * 0.6);
  float a = smoothstep(0.0, 0.04, age) * pow(1.0 - age, 0.9) * 0.6;
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(wsz * uScale / max(-mvPosition.z, 0.1), 1.0, 260.0);
  vCol = vec4(mix(vec3(1.0, 0.17, 0.08), vec3(0.62, 0.1, 0.09), age), a);
  #include <fog_vertex>
}`;
const FRAG = /* glsl */`
varying vec4 vCol;
#include <fog_pars_fragment>
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  float shape = 1.0 - smoothstep(0.05, 1.0, r); shape *= shape;
  float a = vCol.a * shape;
  gl_FragColor = vec4(vCol.rgb, 1.0);
  #include <fog_fragment>
  gl_FragColor.rgb = mix(vCol.rgb, gl_FragColor.rgb, 0.3);   // the marker has to stay readable in the haze: only part of the fog applies
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a);
}`;
let smokeGeo = null, smokeMat = null, canGeo = null, canMats = null;
const uScale = { value: 800 };
function smokeParts() {
  if (smokeGeo) return;
  const n = CFG.smokeN, pos = new Float32Array(n * 3), aP = new Float32Array(n * 4), aR = new Float32Array(n * 3);
  let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < n; i++) {
    aP[i * 4] = (i + rnd() * 0.8) / n; aP[i * 4 + 1] = 0.85 + rnd() * 0.3; aP[i * 4 + 2] = rnd();
    aR[i * 3] = rnd() * 2 - 1; aR[i * 3 + 1] = rnd() * 2 - 1; aR[i * 3 + 2] = rnd() * 2 - 1;
  }
  smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  smokeGeo.setAttribute('aP', new THREE.BufferAttribute(aP, 4));
  smokeGeo.setAttribute('aR', new THREE.BufferAttribute(aR, 3));
  smokeMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: shared.uTime, uScale }]),
    vertexShader: VERT, fragmentShader: FRAG, fog: true, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  smokeMat.uniforms.uTime = shared.uTime; smokeMat.uniforms.uScale = uScale;   // merge() clones: re-share the live objects
  canGeo = { body: new THREE.CylinderGeometry(0.26, 0.34, 1.5, 12), band: new THREE.CylinderGeometry(0.352, 0.352, 0.2, 12), cap: new THREE.SphereGeometry(0.26, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2) };
  canMats = { body: new THREE.MeshStandardMaterial({ color: 0xc8281a, roughness: 0.6, emissive: 0x4a0a05 }), band: new THREE.MeshStandardMaterial({ color: 0xf0f0e8, roughness: 0.7 }), cap: new THREE.MeshBasicMaterial({ color: 0xff5a3a }) };
}
const smokeBefore = (renderer, scene, camera) => {
  const rt = renderer.getRenderTarget();
  uScale.value = (rt ? rt.height : renderer.domElement.height) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
};
/** a flare canister on the seabed with a tall column of red smoke */
function makeMarker(c) {
  smokeParts();
  const y = G.field.heightAt(c.x0, c.z0), g = new THREE.Group(); g.position.set(c.x0, y, c.z0);
  const body = new THREE.Mesh(canGeo.body, canMats.body); body.position.y = 0.55;
  const band = new THREE.Mesh(canGeo.band, canMats.band); band.position.y = 0.7;
  const cap = new THREE.Mesh(canGeo.cap, canMats.cap); cap.position.y = 1.3;
  g.rotation.set((Math.random() - 0.5) * 0.12, Math.random() * 6.28, (Math.random() - 0.5) * 0.12);
  g.add(body, band, cap);
  const sm = new THREE.Points(smokeGeo, smokeMat);
  sm.position.set(c.x0, y + 0.9, c.z0); sm.frustumCulled = false; sm.renderOrder = 3; sm.onBeforeRender = smokeBefore;
  sm.scale.y = clamp((-3 - (y + 0.9)) / CFG.smokeH, 0.08, 1);   // the column stops under the surface
  G.scene.add(g, sm);
  return { c, g, sm };
}
const markers = new Map();   // canyon id -> { c, g, sm }
function dropMarker(m) { G.scene.remove(m.g, m.sm); }
function clearMarkers() { for (const m of markers.values()) dropMarker(m); markers.clear(); }

/** canyons around the sub (with their entrance and distance), nearest entrance first */
function scanNear(x, z) {
  const out = [];
  for (const p of G.field.featuresNear(x, z, CFG.markDrop + 140)) {
    if (p.type !== 'canyon' || !p.f.run) continue;   // only the long run canyons carry a marker
    const c = infoOf(p); c.dist = Math.hypot(c.x0 - x, c.z0 - z);
    if (c.dist < CFG.markDrop) out.push(c);
  }
  return out.sort((a, b) => a.dist - b.dist);
}
function syncMarkers(near) {
  const want = new Map();
  for (const c of near) if ((c.dist < CFG.markRange || markers.has(c.id)) && want.size < CFG.maxMarkers) want.set(c.id, c);
  for (const [id, m] of markers) if (!want.has(id)) { dropMarker(m); markers.delete(id); }
  for (const [id, c] of want) if (!markers.has(id)) markers.set(id, makeMarker(c));
}

// ───────────────────────────── timer and end card ─────────────────────────────
function buildUi() {
  addStyle(`#canyonTimer{position:fixed;left:max(16px,var(--sal,0px));top:calc(14px + var(--sat,0px));z-index:4;font-size:12px;letter-spacing:.14em;opacity:.6;pointer-events:none;text-shadow:0 1px 6px #0008;font-variant-numeric:tabular-nums;transition:opacity .6s;text-align:center}
#canyonTimer[hidden]{display:none}
#canyonTimer i{display:block;height:2px;margin-top:5px;border-radius:2px;background:#ff5a3acc;width:0}
#canyonCard{position:fixed;left:50%;bottom:132px;transform:translate(-50%,10px);width:min(264px,80vw);z-index:25;background:#0b2f44e6;border:1px solid #9fe3ff44;border-radius:18px;padding:10px 10px 12px;text-align:center;font-size:13px;line-height:1.5;opacity:0;pointer-events:none;transition:opacity .6s,transform .6s;color:#dff6ff;backdrop-filter:blur(6px);cursor:pointer}
#canyonCard.show{opacity:1;transform:translate(-50%,0);pointer-events:auto}
#canyonCard img{display:block;width:100%;border-radius:10px;margin-bottom:8px;background:#041a28}
#canyonCard .l1{font-size:14px;opacity:.9;margin-bottom:2px}#canyonCard b{font-weight:500;font-size:17px}#canyonCard .l2{opacity:.75;font-size:12px}#canyonCard .rec{color:#ffd21f;margin-top:2px}`);
  timerEl = document.createElement('div'); timerEl.id = 'canyonTimer'; timerEl.hidden = true;
  textEl = document.createElement('span'); barEl = document.createElement('i'); timerEl.append(textEl, barEl); document.body.appendChild(timerEl);
  cardEl = document.createElement('div'); cardEl.id = 'canyonCard'; document.body.appendChild(cardEl);
  cardEl.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); hideCard(); });
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && cardEl.classList.contains('show')) hideCard(); }, true);
}
function hideCard() { cardEl.classList.remove('show'); cardT = 0; }
const ENDINGS = { done: 'Through the canyon!', damage: 'The hull took a knock.', left: 'You left the canyon.', stalled: 'You ran out of steam.' };
function showCard({ kind, run, rank, url }) {
  cardEl.textContent = '';
  if (url) { if (cardUrl) URL.revokeObjectURL(cardUrl); cardUrl = url; const im = document.createElement('img'); im.src = url; im.alt = ''; cardEl.appendChild(im); }
  const l1 = document.createElement('div'); l1.className = 'l1'; l1.textContent = t(ENDINGS[kind] || ENDINGS.left); cardEl.appendChild(l1);
  const l2 = document.createElement('div'); const b = document.createElement('b'); b.textContent = fmtResult(run); l2.appendChild(b); cardEl.appendChild(l2);
  if (!run.done) { const l3 = document.createElement('div'); l3.className = 'l2'; l3.textContent = t('Time {time}', { time: fmtTime(run.time) }); cardEl.appendChild(l3); }
  const rec = document.createElement('div');
  if (rank === 1) { rec.className = 'rec'; rec.textContent = t('New record!'); cardEl.appendChild(rec); }
  else if (best()) { rec.className = 'l2'; rec.textContent = t('Best: {result}', { result: fmtResult(best()) }); cardEl.appendChild(rec); }
  void cardEl.offsetWidth; cardEl.classList.add('show'); cardT = CFG.cardTime;
}
function paintTimer(force) {
  const c = S.c, s = `${fmtTime(S.tau)} · ${Math.round(S.far)} / ${Math.round(c.total)} m`;
  if (force || s !== S.shown) { S.shown = s; textEl.textContent = s; barEl.style.width = (clamp(S.far / c.total, 0, 1) * 100).toFixed(1) + '%'; }
}

// ───────────────────────────── state machine ─────────────────────────────
function start(c) {
  const sub = G.sub;
  S.phase = 'run'; S.c = c; S.tau = 0; S.far = project(c, sub.pos.x, sub.pos.z).s; S.out = 0; S.stall = 0; S.dmg = sub.damage; S.hit = false; S.kind = '';
  G.fleet.repairLock = true;
  timerEl.hidden = false; paintTimer(true); hideCard();
  G.say(t('Canyon run! Go as far as you can.'), 3200);
  G.bus.emit('canyonstart', { id: c.id });
}
/** unlock repairs and go back to waiting for the next entrance */
function release() {
  S.phase = 'idle'; S.rise = 0; G.sub.forceRise = 0; G.fleet.repairLock = false;
}
/** end the current run. kind: 'done' | 'left' | 'stalled' | 'damage' (the sub is then lifted out of the canyon) | 'cancel' (no record) */
function finish(kind) {
  if (S.phase !== 'run') return null;
  const c = S.c, sub = G.sub;
  const run = { dist: Math.min(S.far, c.total), time: S.tau, done: kind === 'done', total: c.total, t: Date.now() };
  S.cool.set(c.id, CFG.cooldown); S.kind = kind; S.result = run;
  timerEl.hidden = true;
  if (kind === 'damage') { S.phase = 'rise'; S.rise = 0; G.say(t('Hull damaged - rising out of the canyon.'), 4200); } else release();
  if (kind === 'cancel') return run;
  if (run.dist < CFG.minDist) return run;
  let pic; try { pic = captureView(G); } catch { pic = Promise.resolve(null); }
  Promise.resolve(pic).catch(() => null).then(async (blob) => {
    const res = await addRecord({ ...run, blob });
    showCard({ kind, run, rank: res.rank, url: blob ? URL.createObjectURL(blob) : '' });
  });
  return run;
}

function update(dt, g) {
  dt = Math.min(dt, 0.1);
  if (cardT > 0) { cardT -= dt; if (cardT <= 0 || document.querySelector('.fpanel:not([hidden]), #album:not([hidden]), #bestiary:not([hidden])')) hideCard(); }   // a panel opening clears the end card
  for (const [id, v] of S.cool) { if (v - dt <= 0) S.cool.delete(id); else S.cool.set(id, v - dt); }
  const sub = g.sub, x = sub.pos.x, z = sub.pos.z;
  if (!started()) return;
  S.scan -= dt;
  if (S.scan <= 0) { S.scan = 0.7; S.near = scanNear(x, z); syncMarkers(S.near); }

  if (S.phase === 'idle') {
    if (g.fleet.repairLock) g.fleet.repairLock = false;   // safety net: nothing else may keep repairs locked
    for (const c of S.near) {
      if (c.dist > CFG.markRange || S.cool.has(c.id)) continue;
      if (Math.abs(x - c.x0) > 80 || Math.abs(z - c.z0) > 80) continue;
      project(c, x, z, 0, CFG.gate + 4);
      if (P.d > c.hw * CFG.gateWidth || P.s > CFG.gate) continue;
      if (sub.pos.y > insideTop(c, x, z) + 0.5) continue;   // inside the mouth, not passing over it
      start(c); break;
    }
    return;
  }
  const c = S.c;
  if (S.phase === 'rise') {   // lifted out of the canyon until clear of the rim
    S.rise += dt; sub.forceRise = 0.3;
    project(c, x, z);
    if (sub.pos.y > rimAtP(c) + sub.radius + CFG.riseClear || sub.pos.y > sub.ceil - 0.6 || S.rise > CFG.riseMax) release();
    return;
  }
  // phase 'run'
  S.tau += dt;
  if (S.hit || sub.damage > S.dmg + 1e-6) { finish('damage'); return; }   // the 'hit' flag covers an already wrecked hull (damage capped at 1)
  project(c, x, z, Math.max(0, S.far - 25), S.far + 55);
  const inside = P.d <= c.hw * CFG.outWidth && sub.pos.y <= insideTop(c, x, z) + CFG.outAbove;
  if (inside) {
    S.out = 0;
    if (P.s > S.far) { if (P.s > S.far + 0.5) S.stall = 0; S.far = P.s; }
  } else S.out += dt;
  S.stall += dt;
  paintTimer(false);
  if (S.far >= c.total - CFG.finishBefore) finish('done');
  else if (S.out > CFG.outTime) finish('left');
  else if (S.stall > CFG.stallTime) finish('stalled');
}

export default {
  name: 'canyon',
  init(g) {
    G = g; buildUi();
    g.bus.on('hit', () => { if (S.phase === 'run') S.hit = true; });   // handled in update(): the picture must not be taken in the middle of the sub's own update
    g.bus.on('swap', () => {
      if (S.phase === 'run') finish('cancel'); else if (S.phase === 'rise') release();
      clearMarkers(); S.scan = 0;
    });
    g.canyon = { S, CFG, markers, infoOf, project, start, finish, release, update, scanNear, rimAtP, P, get near() { return S.near; } };
    window.__canyon = g.canyon;
  },
  update,
};
