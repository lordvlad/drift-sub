/**
 * Canyon run (hidden mini game): a run canyon (biomes.js, `f.run`) is a CREVICE 400-700 m long with a clear START and FINISH: a red smoker stands at each end of its centre line,
 * and the plane through the smoker, perpendicular to the canyon, is the marker line. Fly into the crevice across either line (from the open side, between the walls) and
 * that end is the start, the other end the finish: the run can be flown either way round. Progress = the distance along the centre line from the start. The run is over when the sub crosses the far
 * marker line (finished: the TIME is recorded), or when it leaves the corridor for a while, turns back, stalls, or the hull takes damage - then the sub is lifted out of the crevice on its own
 * (Sub.forceRise) and the DISTANCE reached is recorded. Repairs are locked while the run (and that ascent) lasts (fleet.repairLock). Records are one entry per canyon
 * (canyon-records.jsx: the best result, the latest run, a picture of the best run; the Records tab of the Commissions panel); the rules are the pure functions of canyon-logic.js (tools/canyon/).
 * Flow: crossing the line holds the sub where it is (Sub.pinned: it may still turn); the HUD shrinks to the throttle and dive controls plus the game's own readout (mini-hud.js);
 * the smoker pulses slowly while the instructions show; "Ready?"; three quick pulses with a soft tick; "Go!" - the sub is released and the timer starts only now. At the end the result
 * stays on screen for a few seconds (two slow tones), then the whole HUD comes back.
 * The smokers are modest on purpose (a thin plume, normal scene fog): they are found by exploring, visible from about 100-150 m, never from far away or from the air.
 */
import * as THREE from 'three';
import { t } from '../i18n.js';
import { addStyle } from '../ui.js';
import { tone as playTone } from './mg-tone.js';
import { shared } from '../materials.js';
import { captureView } from './capture-view.js';
import { addRecord, fmtTime, fmtResult } from './canyon-records.jsx';
import { RULES, makeCanyon, project, newProj, crossedIn, progress, dirOf, newRun, stepRun, insideCorridor, rimAt } from './canyon-logic.js';

export const CFG = {
  markRange: 220,        // m: an end whose marker line is this close to the sub gets a smoker (it is only visible from about 100-150 m anyway, normal fog)
  markDrop: 300,         // m: smokers further away than this are removed
  maxMarkers: 6,
  cooldown: 20,          // s before the same canyon can be started again
  riseMax: 15,           // s at most for the forced ascent
  riseClear: 1.8,        // m of clearance above the rim at which the sub is released
  smokeH: 26, smokeN: 140,
  intro: 6, ready: 1.6,  // s: instructions on show (the smoker pulses slowly), then "Ready?"
  quick: 0.4, slow: 1.3, // s between pulses: three quick ones before the start, slow ones during the instructions
  endGap: 1.0, endShow: 6.5,   // s: two slow tones at the end of a run, the result stays on screen this long, then the HUD comes back
};

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const started = () => document.getElementById('intro')?.classList.contains('gone');
const PANELS = ['submarinePanel', 'album', 'bestiary', 'donate', 'commissionsPanel', 'mapPanel', 'debugPanel'];
const panelOpen = () => PANELS.some((id) => { const e = document.getElementById(id); return e && !e.hidden; });
const HUD = 'canyon';

let G, hudEl, timeEl, distEl, barEl, msgEl;
const S = { phase: 'idle', c: null, e: 0, run: null, tm: 0, hit: false, dmg: 0, rise: 0, kind: '', cool: new Map(), scan: 0, near: [], pn: 0, pg: 0, pt: 0, fk: 0, fd: 4, endT: 0, px: NaN, pz: NaN, pt10: -1, pdm: -1, pend: null };
const P = newProj();

// ───────────────────────────── canyon geometry ─────────────────────────────
const infos = new Map();
/** derived data of a run canyon (public place from field.featuresNear): the line, its two ends, the logic of canyon-logic.js; cached by place id */
function infoOf(p) {
  let c = infos.get(p.id);
  if (!c || c.f !== p.f) {
    const f = p.f;
    c = makeCanyon(f.line, f.hwm); c.f = f; c.p = p; c.id = String(p.id);
    if (infos.size > 64) infos.clear();
    infos.set(p.id, c);
  }
  return c;
}
/** the higher of the two banks beside the (already projected) point P of canyon c */
function rimAtP(c) {
  const off = rimAt(c, clamp(P.s, 0, c.total)) + 2.5, f = G.field;
  return Math.max(f.heightAt(P.px + P.nx * off, P.pz + P.nz * off), f.heightAt(P.px - P.nx * off, P.pz - P.nz * off));
}

// ───────────────────────────── red smokers ─────────────────────────────
const VERT = /* glsl */`
attribute vec4 aP;   // phase, rate, size, unused
attribute vec3 aR;   // random -1..1
uniform float uTime, uScale, uPulse;   // uPulse: the start pulses of this marker (0..1)
varying vec4 vCol;
#include <fog_pars_vertex>
void main(){
  float life = 30.0, t = uTime;
  float age = fract(aP.x + t * aP.y / life);
  vec3 p = vec3(0.0, pow(age, 0.85) * ${CFG.smokeH.toFixed(1)}, 0.0);   // the mesh's scale.y fits the column under the surface
  p.xz += vec2(0.9, 0.5) * age * age * 5.0 + aR.xz * (0.1 + age * 0.7)
        + 0.5 * age * vec2(sin(t * 0.3 + aR.y * 6.28 + age * 4.0), cos(t * 0.27 + aR.x * 6.28 + age * 3.5));
  float wsz = (0.45 + age * 2.4) * (0.7 + aP.z * 0.6) * (1.0 + uPulse * 0.9);   // a thin plume
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  float dist = max(-mvPosition.z, 0.1);
  float a = min(smoothstep(0.0, 0.05, age) * pow(1.0 - age, 1.1) * 0.5 * (1.0 + uPulse * 1.2), 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(wsz * uScale / dist, 1.0, 120.0);
  vCol = vec4(mix(mix(vec3(0.95, 0.045, 0.025), vec3(0.42, 0.02, 0.02), age), vec3(1.0, 0.4, 0.22), uPulse * 0.5), a);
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
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a);
}`;
let smokeGeo = null, smokeMat = null, canGeo = null, canMats = null;
const uScale = { value: 800 }, uPulse = { value: 0 };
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
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: shared.uTime, uScale, uPulse }]),
    vertexShader: VERT, fragmentShader: FRAG, fog: true, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  smokeMat.uniforms.uTime = shared.uTime; smokeMat.uniforms.uScale = uScale; smokeMat.uniforms.uPulse = uPulse;   // merge() clones: re-share the live objects
  canGeo = { body: new THREE.CylinderGeometry(0.26, 0.34, 1.5, 12), band: new THREE.CylinderGeometry(0.352, 0.352, 0.2, 12), cap: new THREE.SphereGeometry(0.26, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
    post: new THREE.CylinderGeometry(0.07, 0.09, 2.4, 8), knob: new THREE.SphereGeometry(0.13, 8, 6) };
  canMats = { body: new THREE.MeshStandardMaterial({ color: 0xc8281a, roughness: 0.6, emissive: 0x4a0a05 }), band: new THREE.MeshStandardMaterial({ color: 0xf0f0e8, roughness: 0.7 }), cap: new THREE.MeshBasicMaterial({ color: 0xff5a3a }),
    post: new THREE.MeshStandardMaterial({ color: 0xb02a1c, roughness: 0.7 }), knob: new THREE.MeshBasicMaterial({ color: 0xff5a3a }) };
}
const smokeBefore = (renderer, scene, camera) => {
  const rt = renderer.getRenderTarget();
  uScale.value = (rt ? rt.height : renderer.domElement.height) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
};
/** a flare canister on the seabed with a thin column of red smoke, and a short post on each side of the marker line (the rim half-width away) that read the line from close by */
function makeMarker(c, e) {
  smokeParts();
  const E = c.ends[e], f = G.field, y = f.heightAt(E.x, E.z), g = new THREE.Group(); g.position.set(E.x, y, E.z);
  const body = new THREE.Mesh(canGeo.body, canMats.body); body.position.y = 0.55;
  const band = new THREE.Mesh(canGeo.band, canMats.band); band.position.y = 0.7;
  const cap = new THREE.Mesh(canGeo.cap, canMats.cap); cap.position.y = 1.3;
  g.rotation.set((Math.random() - 0.5) * 0.12, Math.random() * 6.28, (Math.random() - 0.5) * 0.12);
  g.add(body, band, cap);
  const posts = new THREE.Group(), off = rimAt(c, e === 0 ? 0 : c.total) + 2;
  for (const sgn of [-1, 1]) {
    const px = E.x - E.dz * off * sgn, pz = E.z + E.dx * off * sgn, py = f.heightAt(px, pz);
    const post = new THREE.Mesh(canGeo.post, canMats.post), knob = new THREE.Mesh(canGeo.knob, canMats.knob);
    post.position.set(px, py + 1.0, pz); knob.position.set(px, py + 2.3, pz); posts.add(post, knob);
  }
  const sm = new THREE.Points(smokeGeo, smokeMat), m = { c, e, g, posts, sm, pulse: 0 };
  sm.position.set(E.x, y + 0.9, E.z); sm.frustumCulled = false; sm.renderOrder = 3;
  sm.onBeforeRender = (renderer, scene, camera) => { uPulse.value = m.pulse; smokeBefore(renderer, scene, camera); };   // the material is shared: each marker sets its own pulse before it draws
  sm.scale.y = clamp((-8 - (y + 0.9)) / CFG.smokeH, 0.08, 1);   // the column stops 8 m under the surface: from the air it is never seen
  G.scene.add(g, posts, sm);
  return m;
}
const markers = new Map();   // `${canyon id}:${end}` -> { c, e, g, posts, sm, pulse }
const mkey = (c, e) => c.id + ':' + e;
function dropMarker(m) { G.scene.remove(m.g, m.posts, m.sm); }
function clearMarkers() { for (const m of markers.values()) dropMarker(m); markers.clear(); }

/** run canyons with an end near the sub (distance to the nearest end in .dist, to each end in .de), nearest first */
function scanNear(x, z) {
  const out = [];
  for (const p of G.field.featuresNear(x, z, CFG.markDrop + 20)) {
    if (p.type !== 'canyon' || !p.f.run) continue;   // only the run canyons carry markers
    const c = infoOf(p);
    c.de = [Math.hypot(c.ends[0].x - x, c.ends[0].z - z), Math.hypot(c.ends[1].x - x, c.ends[1].z - z)]; c.dist = Math.min(c.de[0], c.de[1]);
    if (c.dist < CFG.markDrop) out.push(c);
  }
  return out.sort((a, b) => a.dist - b.dist);
}
function syncMarkers(near) {
  const want = new Map();
  for (const c of near) for (let e = 0; e < 2; e++) if ((c.de[e] < CFG.markRange || markers.has(mkey(c, e))) && c.de[e] < CFG.markDrop && want.size < CFG.maxMarkers) want.set(mkey(c, e), [c, e]);
  for (const [k, m] of markers) if (!want.has(k)) { dropMarker(m); markers.delete(k); }
  for (const [k, [c, e]] of want) if (!markers.has(k)) markers.set(k, makeMarker(c, e));
}

// ───────────────────────────── HUD overlay (the game's own readout; everything else is hidden by mini-hud.js) ─────────────────────────────
function buildUi() {
  addStyle(`#canyonHud{position:fixed;left:0;right:0;top:calc(14px + var(--sat,0px));z-index:5;pointer-events:none;text-align:center;text-shadow:0 1px 6px #0008,0 0 10px #0009;font-variant-numeric:tabular-nums;color:#eaf8ff}
#canyonHud[hidden]{display:none}
#canyonHud .t{font-size:30px;letter-spacing:.1em;opacity:.9;line-height:1.1}
#canyonHud .d{font-size:13px;letter-spacing:.14em;opacity:.75;margin-top:3px}
#canyonHud i{display:block;width:min(240px,56vw);height:2px;margin:8px auto 0;border-radius:2px;background:#ffffff22;overflow:hidden}
#canyonHud i b{display:block;height:100%;width:0;background:#ff5a3acc}
#canyonHud .m{margin:14px auto 0;font-size:15px;letter-spacing:.04em;opacity:0;max-width:min(520px,86vw);line-height:1.5;transition:opacity .6s ease}
#canyonHud .m.on{opacity:.95}
#canyonHud.end .t{animation:canyonEnd 1s ease-in-out 2}
@keyframes canyonEnd{0%,100%{opacity:.9}50%{opacity:.45}}
body.mh-${HUD} #sgIcons{visibility:hidden !important}`);
  hudEl = document.createElement('div'); hudEl.id = 'canyonHud'; hudEl.hidden = true;
  timeEl = document.createElement('div'); timeEl.className = 't';
  distEl = document.createElement('div'); distEl.className = 'd';
  barEl = document.createElement('b'); const bar = document.createElement('i'); bar.append(barEl);
  msgEl = document.createElement('div'); msgEl.className = 'm';
  hudEl.append(timeEl, distEl, bar, msgEl); document.body.appendChild(hudEl);
}
/** the HUD shrinks to the throttle and dive controls (the touch joystick and lever, the speed and depth gauges) plus the readout */
function hudOn() {
  if (!G.miniHud) return;
  G.miniHud.enter(HUD, { keep: ['#touchui', '#speedGauge', '#gauge', '#canyonHud'], abortOnHide: true, onAbort: (reason) => endAll(reason) });
}
function hudOff() { if (G.miniHud) G.miniHud.leave(HUD); hudEl.hidden = true; hudEl.classList.remove('end'); msgEl.classList.remove('on'); S.pt10 = -1; }
const say = (text) => { msgEl.textContent = text; msgEl.classList.toggle('on', !!text); };
function paintRun(force) {
  const r = S.run, c = S.c, t10 = Math.floor(r.tau * 10), dm = Math.round(Math.min(r.far, c.total));
  if (!force && t10 === S.pt10 && dm === S.pdm) return;   // (the text is only built when a shown number changes)
  S.pt10 = t10; S.pdm = dm; timeEl.textContent = fmtTime(r.tau);
  distEl.textContent = `${dm} / ${Math.round(c.total)} m`;
  barEl.style.width = (clamp(r.far / c.total, 0, 1) * 100).toFixed(1) + '%';
}
function paintIdle() { timeEl.textContent = fmtTime(0); distEl.textContent = `0 / ${Math.round(S.c.total)} m`; barEl.style.width = '0%'; }

const ENDINGS = { done: '', left: 'You left the canyon.', stalled: 'You ran out of steam.' };
const tone = (...a) => playTone(G.audio, ...a);
const holding = () => S.phase === 'intro' || S.phase === 'ready' || S.phase === 'count';
/** n pulses of the start smoker `gap` s apart (quick: bright and short with a soft tick; slow: a long swell); S.pn counts the ones still to come */
function pulses(n, gap) { S.pn = n; S.pg = gap; S.pt = 0; }
function tickPulses(dt) {
  if (S.pn > 0 && (S.pt -= dt) <= 0) {
    const quick = S.pg < 0.8; S.pn--; S.pt = S.pg;
    S.fk = quick ? 1 : 0.7; S.fd = quick ? 7 : 1.8; if (quick) tone(783.99, 0, 0.18, 0.035);
  }
  if (S.fk > 0) { S.fk = S.fk > 0.004 ? S.fk * Math.exp(-S.fd * dt) : 0; const m = S.c && markers.get(mkey(S.c, S.e)); if (m) m.pulse = S.fk; }
}
function stopPulses() { S.pn = 0; S.fk = 0; if (S.c) for (const e of [0, 1]) { const m = markers.get(mkey(S.c, e)); if (m) m.pulse = 0; } }

// ───────────────────────────── state machine ─────────────────────────────
// phases: idle (waiting for a line) -> intro -> ready -> count (held at the line) -> run -> [rise (after damage)] -> end (the result on screen) -> idle
/** the line of end e was crossed into the canyon: the sub is held (it may still turn), the smoker pulses slowly while the instructions show */
function start(c, e) {
  const sub = G.sub;
  S.phase = 'intro'; S.c = c; S.e = e; S.tm = 0; S.hit = false; S.kind = ''; S.fk = 0; S.run = null; S.endT = 0; S.pend = null;
  G.fleet.repairLock = true;
  sub.pinned = true; G.input.lever = 0;
  hudOn(); hudEl.hidden = false; hudEl.classList.remove('end'); paintIdle();
  say(t('Canyon run - fly through the crevice to the red smoker at its other end. Keep clear of the walls.'));
  pulses(99, CFG.slow); tone(523.25, 0, 0.9, 0.05); tone(659.25, 0.16, 0.9, 0.05);
}
/** "Go!": release the sub and start the clock */
function go() {
  const c = S.c, sub = G.sub, dir = dirOf(S.e);
  project(c, sub.pos.x, sub.pos.z, -1e9, 1e9, P);
  S.run = newRun(dir, c.total, progress(dir, P.s, c.total));
  S.phase = 'run'; S.dmg = sub.damage; S.hit = false; S.pn = 0; S.pt10 = -1;
  sub.pinned = false; G.input.lever = 0; sub.calm = true;   // the water holds still for the run: no ocean current (Sub._flow)
  paintRun(true); say(t('Go!')); setTimeout(() => { if (S.phase === 'run') say(''); }, 1600); tone(1046.5, 0, 0.5, 0.05);
  G.bus.emit('canyonstart', { id: c.id, end: S.e });
}
/** unlock repairs, give the sub back its own water and controls */
function release() { S.rise = 0; G.sub.forceRise = 0; G.fleet.repairLock = false; G.sub.calm = false; }
/** back to waiting for the next line, the whole HUD is back */
function idle() { S.phase = 'idle'; S.pend = null; S.endT = 0; hudOff(); }
/** stop the held intro without a run (a panel opened, sub swapped ...): the sub is released, no record */
function abort(reason = 'cancel') {
  if (!holding()) return;
  G.sub.pinned = false; G.input.lever = 0; stopPulses();
  S.cool.set(S.c.id, CFG.cooldown);
  release(); idle();
}
/** every state ends without a (new) record: sub swapped, page hidden, a panel opened ... */
function endAll(reason = 'cancel') {
  if (S.phase === 'run') finish('cancel');
  else if (holding()) abort(reason);
  else if (S.phase !== 'idle') { release(); idle(); }
}
/** end the current run. kind: 'done' | 'left' | 'stalled' | 'damage' (the sub is then lifted out of the canyon) | 'cancel' (no record) */
function finish(kind) {
  if (S.phase !== 'run') return null;
  const c = S.c, r = S.run, sub = G.sub;
  const run = { dist: Math.min(r.far, c.total), time: r.tau, done: kind === 'done', t: Date.now() };
  S.cool.set(c.id, CFG.cooldown); S.kind = kind;
  sub.calm = false;
  if (kind === 'cancel' || run.dist < RULES.minDist) { release(); idle(); return run; }
  if (kind === 'damage') { S.phase = 'rise'; S.rise = 0; } else { release(); S.phase = 'end'; }
  S.endT = 0;
  // the end: the readout stays with the final result, two slow tones, the result text once the picture is stored
  hudEl.classList.remove('end'); void hudEl.offsetWidth; hudEl.classList.add('end'); paintRun(true);
  if (kind === 'done') { tone(523.25, 0, 0.9, 0.05); tone(659.25, CFG.endGap, 1.1, 0.05); } else { tone(392.0, 0, 0.9, 0.045, 0.85); tone(392.0, CFG.endGap, 0.9, 0.045, 0.85); }
  const meta = { id: c.id, x: c.cx, z: c.cz, total: c.total };
  const p = S.pend = { kind, run, res: null, shown: false };
  let pic; try { pic = captureView(G); } catch { pic = Promise.resolve(null); }
  Promise.resolve(pic).catch(() => null).then((blob) => addRecord(meta, { ...run, blob })).then((res) => { p.res = res; }).catch(() => {}).then(() => { if (S.pend === p) showResult(p); });
  return run;
}
/** the result on the readout: how it ended, the result, and whether it is the canyon's new best (or the best so far) */
function showResult(p) {
  const c = S.c, parts = [];
  if (p.kind === 'damage') parts.push(t('Hull damaged - rising out of the canyon.'));
  else if (ENDINGS[p.kind]) parts.push(t(ENDINGS[p.kind]));
  parts.push(fmtResult(p.run, c.total));
  const res = p.res;
  if (res) {
    if (res.isBest) parts.push(res.prev ? t('New record!') : t('First result!'));
    else if (res.entry) parts.push(t('Best: {result}', { result: fmtResult(res.entry.best, c.total) }));
  }
  say(parts.join(' · ')); p.shown = true; S.endT = 0;
}

function update(dt, g) {
  dt = Math.min(dt, 0.1);
  for (const [id, v] of S.cool) { if (v - dt <= 0) S.cool.delete(id); else S.cool.set(id, v - dt); }
  const sub = g.sub, x = sub.pos.x, z = sub.pos.z;
  if (!started()) return;
  S.scan -= dt;
  if (S.scan <= 0) { S.scan = 0.7; S.near = scanNear(x, z); syncMarkers(S.near); }
  if (S.pn > 0 || S.fk > 0) tickPulses(dt);
  const px = S.px, pz = S.pz; S.px = x; S.pz = z;
  if (S.phase === 'idle') {
    if (g.fleet.repairLock) g.fleet.repairLock = false;   // safety net: nothing else may keep repairs locked
    if (g.detached || sub.pinned || panelOpen() || !(px === px) || Math.abs(x - px) + Math.abs(z - pz) > 40) return;   // the main sub idles while the mini sub is out, another mini game may hold it, a jump (teleport) crosses no line
    for (const c of S.near) {
      if (S.cool.has(c.id)) continue;
      for (let e = 0; e < 2; e++) {
        if (c.de[e] > 90 || !crossedIn(c, e, px, pz, x, z)) continue;
        if (sub.pos.y > g.field.heightAt(x, z) + RULES.startAbove) continue;   // high over the line: not in the crevice
        start(c, e); return;
      }
    }
    return;
  }
  if (panelOpen()) { endAll('panel'); return; }   // (the panels are hidden with the HUD: a key that opens one ends the run)
  const c = S.c;
  if (holding()) {   // held at the line: nothing can end the run before it has started
    S.tm += dt;
    if (S.phase === 'intro') { if (S.tm >= CFG.intro) { S.phase = 'ready'; S.tm = 0; S.pn = 0; say(t('Ready?')); } }
    else if (S.phase === 'ready') { if (S.tm >= CFG.ready) { S.phase = 'count'; S.tm = 0; pulses(3, CFG.quick); say(''); } }
    else if (S.tm >= CFG.quick * 3 + 0.15) go();   // three quick pulses, then off
    return;
  }
  if (S.phase === 'rise') {   // lifted out of the canyon until clear of the rim
    S.rise += dt; sub.forceRise = 0.3;
    project(c, x, z, -1e9, 1e9, P);
    if (sub.pos.y > rimAtP(c) + sub.radius + CFG.riseClear || sub.pos.y > sub.water - 3 || S.rise > CFG.riseMax) { release(); S.phase = 'end'; }
    return;
  }
  if (S.phase === 'end') {   // the result stays up for a few seconds, then the HUD comes back
    if (S.pend && S.pend.shown) { S.endT += dt; if (S.endT > CFG.endShow) idle(); }
    return;
  }
  // phase 'run'
  const r = S.run;
  if (S.hit || sub.damage > S.dmg + 1e-6) { finish('damage'); return; }   // the 'hit' flag covers an already wrecked hull (damage capped at 1)
  const pf = r.far, d = r.dir, sLo = d > 0 ? pf - 25 : c.total - pf - 55, sHi = d > 0 ? pf + 55 : c.total - pf + 25;
  project(c, x, z, sLo, sHi, P);
  const inside = insideCorridor(c, P.s, P.d, sub.pos.y, rimAtP(c), g.field.heightAt(x, z));
  const kind = stepRun(r, dt, progress(d, P.s, c.total), inside);
  paintRun(false);
  if (kind) finish(kind);
}

export default {
  name: 'canyon',
  init(g) {
    G = g; buildUi();
    g.bus.on('hit', () => { if (S.phase === 'run') S.hit = true; });   // handled in update(): the picture must not be taken in the middle of the sub's own update
    g.bus.on('swap', () => { endAll('swap'); clearMarkers(); S.scan = 0; });
    g.canyon = { S, CFG, markers, infoOf, project, start, go, abort, finish, release, update, scanNear, rimAtP, P, endAll, get near() { return S.near; } };
    window.__canyon = g.canyon;
  },
  update,
};
