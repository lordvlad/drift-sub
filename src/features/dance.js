/**
 * A memory game with jellyfish, for any sub. Hold a jellyfish in the beam of the lamps for a few seconds: the jellies of that bloom that are in view
 * hover and play a sequence of hops (up, down, left, right - and from stage 10 also forward and back). Repeat it with the on-screen buttons (or
 * the keys) at your own pace; the sequence grows by one move every stage. Score = the highest stage cleared, top five kept in localStorage
 * 'drift-dance' (dance-records.jsx, shown on the Records tab of the Commissions panel). The rules and timing are the pure state machine in
 * dance-core.js (tools/dance/); this file is the jellies, the buttons, the tones and the glue.
 * While it runs the sub is held in place (Sub.pinned) and ignores the controls (Input.frozen), the HUD is hidden (mini-hud.js) and only the game's
 * own overlay stays: stage and status text, the move buttons (left / right at bottom left where the thumb rests, up / down at bottom right,
 * from stage 10 forward / back above the left pair) and a small (x) top right. Esc or (x) leaves and keeps the stages cleared so far.
 * The jellies are borrowed from their bloom (Bloom / JellyBloom: `frozen`, P, SZ, mesh); their positions are written back each frame after the
 * fauna update, so photos see the dancing positions. Hops are along the screen's axes (the camera's right and forward vectors, flattened).
 */
import * as THREE from 'three';
import { t } from '../i18n.js';
import { addStyle } from '../ui.js';
import { ib } from '../icons.js';
import { addRecord, best, fmtRounds } from './dance-records.jsx';
import { tone as mgTone } from './mg-tone.js';
import { DanceCore, DIRS, AXIS3, UP, DOWN, LEFT, RIGHT, FORWARD, BACK, keyDir, available, CFG as CORE } from './dance-core.js';

export const CFG = {
  lampMin: 0.3,              // lamp level that counts as lighting
  range: 12, coneDeg: 25,    // a jelly this close and this near the sub's heading is "in the beam"
  holdTime: 3, grace: 0.5,   // s of continuous lighting, and the flicker a lost criterion may have
  cooldown: 90,              // s after a game before the next can start
  maxJoin: 12, joinRange: 45, // jellies taking part: in view, nearest first
  moveTime: 0.6, amp: 2.0, ampDepth: 3.0,   // a hop of the sequence: duration, displacement across the screen / along the view axis (m)
  echoTime: 0.4, echoAmp: 0.75,             // the small hop that answers a press
  farDist: 25, lampOff: 6,   // abort: too far from the group; lamps not lighting for this long
  tether: 10, tetherRate: 0.6, // the group drifts after a sub that strays further than this (m, 1/s)
  afterglow: 8,
};

const TONES = [523.25, 261.63, 329.63, 392.0, 440.0, 293.66];   // C5 C4 E4 G4 A4 D4: one soft pentatonic voice per direction
const FLASH = { play: [0.5, 0.95, 1.0], ok: [0.25, 1.0, 0.5], bad: [1.0, 0.18, 0.12] };
const BASE = [0.1, 0.28, 0.38];
const MAXN = 12;
const R = (a, b) => a + Math.random() * (b - a);
const started = () => document.getElementById('intro')?.classList.contains('gone');
const PANELS = ['submarinePanel', 'album', 'bestiary', 'donate'];
const panelOpen = () => PANELS.some((id) => { const e = document.getElementById(id); return e && !e.hidden; });

let G, pool = [], ui, textEl, stageEl, dotsEl, cardEl, closeEl;
const bEls = [], bT = new Float32Array(6), bC = ['', '', '', '', '', ''];
let dots = [], dotCls = [];
const S = {
  phase: 'idle', cool: 0, hold: 0, miss: 0, bloom: null, n: 0, mi: new Int16Array(MAXN), core: null, seed: 0,
  H: new Float32Array(MAXN * 3), A: new Float32Array(MAXN), D: new Float32Array(MAXN), c: new THREE.Vector3(),
  lampOff: 0, pn: 0, pg: 1, pt: 0, flashD: 4.5, base: 0, flashK: 0, flashC: FLASH.play, ripple: -1, shake: 0, after: null, t: 0, result: null,
};
const B = Array.from({ length: 8 }, () => ({ on: false, x: 0, y: 0, z: 0, amp: 0, dur: 1, t: 0 }));
const _v = new THREE.Vector3(), _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere();

// ───────────────────────────── sound ─────────────────────────────
const tone = (freq, when, dur, gain, glide) => mgTone(G.audio, freq, when, dur, gain, glide);
const chime = () => { tone(523.25, 0, 0.9, 0.05); tone(659.25, 0.16, 0.9, 0.05); tone(783.99, 0.32, 1.2, 0.05); };
const cheer = () => { tone(392.0, 0, 0.7, 0.045); tone(587.33, 0.14, 1.0, 0.045); tone(783.99, 0.28, 1.1, 0.04); };
const sorry = () => tone(220, 0, 0.7, 0.04, 0.8);

// ───────────────────────────── ui: status text, move buttons, the way out ─────────────────────────────
const SV = (inner, fill = 'none') => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="${fill}" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
/** flat arrows for the screen's plane; forward / back are drawn on a ground plane in perspective (a road to a vanishing point) so they read as depth, not as up / down */
const GLYPHS = [
  SV('<path d="M12 19V5M6 11l6-6 6 6"/>'), SV('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  SV('<path d="M19 12H5M11 6l-6 6 6 6"/>'), SV('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  SV('<path d="M9.5 3.5h5L21.5 20.5h-19Z" stroke-width="1.5" opacity=".5"/><path d="M12 18.5v-8M9.2 13l2.8-3.6 2.8 3.6"/>'),
  SV('<path d="M9.5 3.5h5L21.5 20.5h-19Z" stroke-width="1.5" opacity=".5"/><path d="M12 6.5v8M8.2 12.5 12 17.5l3.8-5"/>'),
];
const LABELS = ['Hop up', 'Hop down', 'Hop left', 'Hop right', 'Hop forward', 'Hop back'];
const KEYS = ['R ↑', 'F ↓', 'A ←', 'D →', 'W', 'S'];
function buildUi() {
  addStyle(`#danceUi{position:fixed;inset:0;z-index:30;pointer-events:none;opacity:0;visibility:hidden;transition:opacity .6s;--b:60px;color:#dff6ff;user-select:none;-webkit-user-select:none;text-shadow:0 1px 6px #0009}
body.touch #danceUi{--b:68px}
#danceUi.show{opacity:1;visibility:visible}
#danceUi:not(.show) *{pointer-events:none !important}
#danceUi .dTop{position:absolute;left:50%;top:max(16px,env(safe-area-inset-top));transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;width:min(60vw,420px);transition:opacity .4s}
#danceUi.intro .dTop{opacity:0}
#danceUi .dStage{font-size:13px;letter-spacing:.18em;text-transform:uppercase;opacity:.65;min-height:1.3em}
#danceUi .dMsg{font-size:24px;font-weight:300;letter-spacing:.05em;min-height:1.3em;transition:opacity .3s,color .3s}
#danceUi .dMsg.ok{color:#9dffbd}#danceUi .dMsg.bad{color:#ffc2b8}
#danceUi .dDots{display:flex;flex-wrap:wrap;justify-content:center;gap:7px;min-height:12px;max-width:100%}
#danceUi .dDots i{width:10px;height:10px;border-radius:50%;border:1.5px solid #dff6ff88;transition:background .2s,border-color .2s,transform .2s}
#danceUi .dDots i.on{background:#bff1ff;border-color:#bff1ff;transform:scale(1.25)}
#danceUi .dDots i.ok{background:#8dffb4;border-color:#8dffb4}
#danceUi .dCard{position:absolute;left:50%;top:max(80px,env(safe-area-inset-top));transform:translateX(-50%);width:min(520px,calc(100vw - 32px));box-sizing:border-box;padding:16px 20px;border-radius:18px;background:#041c2bcc;border:1px solid #9fe3ff33;backdrop-filter:blur(8px);font-size:15px;line-height:1.55;text-align:center;opacity:0;transition:opacity .5s}
#danceUi .dCard.show{opacity:1}
#danceUi.news .dCard{top:max(128px,env(safe-area-inset-top))}
#danceUi .dCard h3{margin:0 0 6px;font-weight:500;font-size:18px;letter-spacing:.06em}
#danceUi .dCard p{margin:6px 0}#danceUi .dCard .keys{font-size:14px;opacity:.9}
#danceUi .dCard kbd{background:#ffffff1a;border:1px solid #ffffff33;border-radius:5px;padding:1px 7px;font:inherit;font-size:12px}
#danceUi .dCl,#danceUi .dCr{position:absolute;bottom:max(26px,env(safe-area-inset-bottom));display:grid;gap:12px;grid-template-columns:var(--b)}
#danceUi .dCl{left:max(22px,env(safe-area-inset-left));grid-template-columns:repeat(2,var(--b))}
#danceUi .dCr{right:max(22px,env(safe-area-inset-right))}
#danceUi .dbtn{position:relative;width:var(--b);height:var(--b);padding:0;border-radius:50%;display:grid;place-items:center;color:#dff6ff;background:#0b2f4499;border:1.5px solid #9fe3ff66;backdrop-filter:blur(4px);cursor:pointer;pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent;font:inherit;transition:opacity .3s,background .15s,border-color .15s,box-shadow .15s,transform .12s}
#danceUi .dbtn svg{width:46%;height:46%;display:block}
#danceUi .dbtn.d3 svg{width:56%;height:56%}
#danceUi.wait .dbtn,#danceUi.intro .dbtn{opacity:.5}
#danceUi .dbtn:active{transform:scale(.94)}
#danceUi .dbtn.lit{opacity:1 !important;background:#6fd6ffaa;border-color:#e6faff;box-shadow:0 0 22px #7fe3ffcc;color:#06222f}
#danceUi .dbtn.ok{opacity:1 !important;background:#5dff9a88;border-color:#c9ffdc;box-shadow:0 0 20px #5dff9acc}
#danceUi .dbtn.bad{opacity:1 !important;background:#ff5d4d88;border-color:#ffd0c9;box-shadow:0 0 20px #ff5d4dcc}
#danceUi .dbtn.d3{visibility:hidden;opacity:0}
#danceUi.s3 .dbtn.d3{visibility:visible;opacity:1}
#danceUi.s3.wait .dbtn.d3,#danceUi.s3.intro .dbtn.d3{opacity:.5}
#danceUi.news .dbtn.d3{animation:dNew 1.2s ease-in-out infinite}
@keyframes dNew{50%{box-shadow:0 0 24px #ffd21fcc;border-color:#ffd21f}}
#danceUi .dX{position:absolute;right:max(14px,env(safe-area-inset-right));top:max(14px,env(safe-area-inset-top));width:46px;height:46px;border-radius:50%;padding:0;display:grid;place-items:center;color:#dff6ff;background:#0b2f4455;border:1px solid #9fe3ff44;backdrop-filter:blur(4px);cursor:pointer;pointer-events:auto;font:inherit}
body.touch #danceUi .dX{width:52px;height:52px}
body.kbhint #danceUi [data-key]:not([data-key=""])::after{top:auto;bottom:5px;transform:translate(-50%,0);font-size:11px;line-height:1.3;padding:0 6px}
body.kbhint #danceUi .dX[data-key]::after{top:auto;bottom:-4px;transform:translate(-50%,100%);font-size:12px;padding:1px 7px}
@media (orientation:landscape) and (max-height:520px){
#danceUi .dCard{width:calc(100vw - 380px);top:max(14px,env(safe-area-inset-top));padding:10px 14px;font-size:13.5px;line-height:1.45}
#danceUi.news .dCard{top:max(104px,env(safe-area-inset-top))}
#danceUi .dMsg{font-size:21px}
#danceUi .dTop{gap:3px}
#danceUi .dCard h3{font-size:16px;margin-bottom:2px}
#danceUi .dCard p{margin:4px 0}}
@media (max-width:480px){#danceUi .dMsg{font-size:22px}}`);
  ui = document.createElement('div'); ui.id = 'danceUi';
  ui.innerHTML = '<div class="dTop"><div class="dStage"></div><div class="dMsg"></div><div class="dDots"></div></div><div class="dCard"></div><div class="dCl"></div><div class="dCr"></div>';
  stageEl = ui.querySelector('.dStage'); textEl = ui.querySelector('.dMsg'); dotsEl = ui.querySelector('.dDots'); cardEl = ui.querySelector('.dCard');
  const mk = (d, host) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'dbtn' + (d >= 4 ? ' d3' : ''); b.innerHTML = GLYPHS[d]; b.dataset.key = KEYS[d]; b.dataset.d = String(d);
    b.title = t(LABELS[d]); b.setAttribute('aria-label', t(LABELS[d])); host.appendChild(b); bEls[d] = b;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); press(d); });
    b.addEventListener('click', (e) => { if (e.detail === 0) press(d); });   // the keyboard activates a focused button with a click that has no pointer
  };
  const L = ui.querySelector('.dCl'), Rr = ui.querySelector('.dCr');
  mk(FORWARD, L); mk(BACK, L); mk(LEFT, L); mk(RIGHT, L); mk(UP, Rr); mk(DOWN, Rr);
  closeEl = document.createElement('button'); closeEl.type = 'button'; closeEl.className = 'dX'; closeEl.dataset.key = 'Esc'; ib(closeEl, 'close', 'Leave the dance (Esc)'); closeEl.classList.remove('ib');
  closeEl.addEventListener('click', () => finish('quit')); ui.appendChild(closeEl);
  document.body.appendChild(ui);
}
const setText = (s, kind = '') => { textEl.textContent = s; textEl.className = 'dMsg' + (kind ? ' ' + kind : ''); };
const uiClass = (cls, on) => ui.classList.toggle(cls, on);
function lightBtn(d, cls, dur) { bT[d] = dur; if (bC[d] !== cls) { bC[d] = cls; bEls[d].className = 'dbtn' + (d >= 4 ? ' d3' : '') + ' ' + cls; } }
function tickBtns(dt) { for (let i = 0; i < 6; i++) if (bT[i] > 0 && (bT[i] -= dt) <= 0) { bC[i] = ''; bEls[i].className = 'dbtn' + (i >= 4 ? ' d3' : ''); } }
function buildDots(n) {
  dotsEl.textContent = ''; dots.length = 0; dotCls.length = 0;
  for (let i = 0; i < n; i++) { const e = document.createElement('i'); dotsEl.appendChild(e); dots.push(e); dotCls.push(''); }
}
function setDots(upTo, cls) {   // dots 0..upTo-1 get `cls`, the rest none
  for (let i = 0; i < dots.length; i++) { const c = i < upTo ? cls : ''; if (dotCls[i] !== c) { dotCls[i] = c; dots[i].className = c; } }
}
const kbd = (...ks) => ks.map((k) => `<kbd>${k}</kbd>`).join(' ');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
function showCard(html, on) { if (html != null) cardEl.innerHTML = html; cardEl.classList.toggle('show', on); }
function introCard() {
  const touch = G.input.touchUI;
  return `<h3>${esc(t('Dance along'))}</h3><p>${esc(t('Remember the order in which the jelly hops and tap it back. Left and right are on the left, up and down on the right.'))}</p>`
    + (touch ? '' : `<p class="keys">${t('Left / right: {keys}', { keys: kbd('A', 'D') + ' / ' + kbd('←', '→') })} &nbsp; ${t('Up / down: {keys}', { keys: kbd('R', 'F') + ' / ' + kbd('↑', '↓') })}<br>${esc(t('Hold Alt to see the keys on the buttons.'))}</p>`)
    + `<p>${esc(t('From stage 10 the jelly also hops forward and back. Two more buttons then appear on the left.'))}${touch ? '' : ' ' + t('Forward / back: {keys}', { keys: kbd('W', 'S') })}</p>`
    + `<p class="keys">${esc(t('Take your time: a mistake only means another look. Leave with the ✕ whenever you like.'))}</p>`;
}
function newsCard() {
  const touch = G.input.touchUI;
  return `<h3>${esc(t('New: forward and back!'))}</h3><p>${esc(t('The jelly now also hops away from you and towards you. Use the two new buttons on the left.'))}${touch ? '' : ' ' + t('Forward / back: {keys}', { keys: kbd('W', 'S') })}</p>`;
}
/** the end of a game goes to the normal message stack: the jellies' farewell, then the stages with the record */
function announce({ rounds, rank, prev }) {
  G.say(t('The jellies drift off, glowing.'), 5200);
  if (rounds <= 0) return;
  const parts = [fmtRounds(rounds)];
  if (rank === 1 && rounds > prev) parts.push(t('New record!'));
  else if (best()) parts.push(t('Personal best: {rounds}', { rounds: fmtRounds(best().rounds) }));
  G.say(parts.join(' · '), 7000);
}

// ───────────────────────────── the jellies ─────────────────────────────
/** the bloom's member that is closest to the beam axis inside the cone, or null: { bloom, i } */
const lit = { bloom: null, i: -1 };
function jellyInBeam(sub) {
  const f = sub.fwd, cosMin = Math.cos(THREE.MathUtils.degToRad(CFG.coneDeg)); let bestCos = cosMin; lit.bloom = null; lit.i = -1;
  for (const b of pool) {
    if (!b.active || b.mesh.count === 0 || Math.hypot(b.c.x - sub.pos.x, b.c.y - sub.pos.y, b.c.z - sub.pos.z) > b.radius * 2 + CFG.range + 4) continue;
    for (let i = 0; i < b.n; i++) {
      const j = i * 3, dx = b.P[j] - sub.pos.x, dy = b.P[j + 1] - sub.pos.y, dz = b.P[j + 2] - sub.pos.z, d = Math.hypot(dx, dy, dz);
      if (d > CFG.range || d < 0.5) continue;
      const cs = (dx * f.x + dy * f.y + dz * f.z) / d;
      if (cs > bestCos) { bestCos = cs; lit.bloom = b; lit.i = i; }
    }
  }
  return lit.bloom !== null;
}
/** a hop's direction on the screen's axes: the camera's right vector and the view direction, both flattened (no diagonals, no tilt) */
function setBounceDir(b, d) {
  const e = G.camera.matrixWorld.elements; b.x = b.y = b.z = 0;
  if (d < 2) { b.y = d === 0 ? 1 : -1; return; }
  let x, z;
  if (d < 4) { x = e[0]; z = e[2]; } else { x = -e[8]; z = -e[10]; }   // right = column 0, view direction = -column 2
  const l = Math.hypot(x, z) || 1, s = d === 2 || d === 5 ? -1 : 1;   // left and back are the opposites of right and forward
  b.x = (s * x) / l; b.z = (s * z) / l;
}
function bounce(d, amp, dur) {
  const s = B.find((b) => !b.on) || B.reduce((a, b) => (b.t > a.t ? b : a));
  setBounceDir(s, d); s.amp = amp * (d >= 4 ? CFG.ampDepth / CFG.amp : 1); s.dur = dur; s.t = 0; s.on = true;
}
function flash(kind, k = 1, decay = 4.5) { S.flashC = FLASH[kind]; S.flashK = k; S.flashD = decay; }
/** the slow swell while the instructions show; S.pn counts the pulses still to come */
function pulses(n, gap) { S.pn = n; S.pg = gap; S.pt = 0; }
function tickPulses(dt) {
  if (S.pn <= 0 || (S.pt -= dt) > 0) return;
  S.pn--; S.pt = S.pg; flash('ok', 0.7, 1.8);
}

/** pick the members in view (nearest first, at most maxJoin) of the bloom holding the lit jelly and take them over */
function start(bloom, lead) {
  const camera = G.camera, sub = G.sub; camera.updateMatrixWorld();
  _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse.copy(camera.matrixWorld).invert()); _fr.setFromProjectionMatrix(_pm);
  const cand = [];
  for (let i = 0; i < bloom.n; i++) {
    const j = i * 3; _v.set(bloom.P[j], bloom.P[j + 1], bloom.P[j + 2]);
    const d = _v.distanceTo(sub.pos);
    if (i === lead || (d < CFG.joinRange && _fr.intersectsSphere(_sph.set(_v, bloom.SZ[i] * 0.6)))) cand.push([i === lead ? -1 : d, i]);
  }
  cand.sort((a, b) => a[0] - b[0]); cand.length = Math.min(cand.length, CFG.maxJoin);
  S.n = cand.length; S.c.set(0, 0, 0);
  cand.forEach(([, i], k) => {
    const j = i * 3; S.mi[k] = i; S.H[k * 3] = bloom.P[j]; S.H[k * 3 + 1] = bloom.P[j + 1]; S.H[k * 3 + 2] = bloom.P[j + 2];
    S.A[k] = R(0.92, 1.08); S.D[k] = R(0, 0.06); S.c.x += bloom.P[j]; S.c.y += bloom.P[j + 1]; S.c.z += bloom.P[j + 2];
  });
  S.c.multiplyScalar(1 / S.n);
  if (S.after && S.after.bloom !== bloom) { const u = S.after.bloom.mat.userData.u; u.uBoost.value = 0; u.uFlash.value.set(0, 0, 0); }
  S.bloom = bloom; bloom.frozen = true; S.after = null;
  S.lampOff = 0; S.ripple = -1; S.shake = 0; S.hold = 0; S.miss = 0;
  for (const b of B) b.on = false;
  sub.pinned = true; G.input.lever = 0;   // held in place; the controls belong to the game (mini-hud freeze)
  const seed = S.seed || (Math.floor(Math.random() * 0xffffffff) >>> 0);
  const core = S.core = new DanceCore(seed); core.on = onCore; S.phase = core.phase;
  G.miniHud.enter('dance', { keep: ['#danceUi'], freeze: true, cursor: true, onAbort: (r) => { if (S.phase !== 'idle') cancel(r, true); } });
  stageEl.textContent = ''; setText(''); buildDots(0); uiClass('s3', false); uiClass('news', false); uiClass('wait', false); uiClass('intro', true);
  for (let d = 0; d < 6; d++) { bC[d] = ''; bT[d] = 0; bEls[d].className = 'dbtn' + (d >= 4 ? ' d3' : ''); }
  showCard(introCard(), true); ui.classList.add('show');
  pulses(99, 1.6); chime();
}
/** restore the handling, release the jellies (they drift on, glowing for a while) and start the cool-down */
function teardown(fromHud = false) {
  const sub = G.sub; sub.pinned = false; G.input.lever = 0; S.pn = 0;
  if (S.bloom) { S.bloom.frozen = false; S.after = { bloom: S.bloom, k: S.base }; }
  S.bloom = null; S.phase = 'idle'; S.cool = CFG.cooldown; S.hold = 0; S.miss = 0; S.ripple = -1; S.shake = 0; S.core = null;
  for (const b of B) b.on = false;
  ui.classList.remove('show'); showCard(null, false);
  if (!fromHud) G.miniHud.leave('dance');
}
/** stop without a score (sub swapped, left alone, lamps off, a panel opened ...) */
function cancel(reason = 'cancel', fromHud = false) {
  if (S.phase === 'idle') return;
  S.result = { kind: 'cancel', reason, rounds: S.core ? S.core.cleared : 0 }; teardown(fromHud);
}
function finish(kind) {
  if (S.phase === 'idle') return;
  const rounds = S.core ? S.core.cleared : 0; S.result = { kind, rounds };
  teardown();
  const res = rounds > 0 ? addRecord({ rounds, t: Date.now() }) : { rank: 0, prev: best() ? best().rounds : 0 };
  announce({ rounds, rank: res.rank, prev: res.prev });
}

// ───────────────────────────── the game, from the core's events ─────────────────────────────
/** a press of a button or key (also the debug hook `__dance.press(dir)`): immediate feedback, then the core judges it */
function press(d) {
  const core = S.core; if (!core || S.phase === 'idle') return false;
  if (core.phase === 'intro') { core.press(d); return false; }
  if (core.phase !== 'input' || !available(d, core.stage)) return false;
  return core.press(d);
}
function onCore(type, a, b) {
  const core = S.core;
  switch (type) {
    case 'phase':
      S.phase = a;
      if (a === 'ready') { S.pn = 0; uiClass('intro', false); uiClass('wait', true); showCard(null, false); setText(t('Ready?')); chime(); }
      else if (a === 'go') { setText(t('Go!')); flash('play', 1, 3); tone(1046.5, 0, 0.5, 0.05); }
      else if (a === 'stage') {
        stageEl.textContent = ''; setText(t('Stage {n}', { n: core.stage })); buildDots(core.seq.length); uiClass('wait', true);
        if (core.news) { uiClass('s3', true); uiClass('news', true); showCard(newsCard(), true); }
      }
      else if (a === 'watch') { stageEl.textContent = t('Stage {n}', { n: core.stage }); uiClass('news', false); showCard(null, false); uiClass('wait', true); setText(t('Watch')); setDots(0, ''); }
      else if (a === 'wrong') { setText(t('Again'), 'bad'); uiClass('wait', true); }
      break;
    case 'pulse': flash('play', 1, 7); tone(783.99, 0, 0.18, 0.035); break;
    case 'step': bounce(a, CFG.amp, CFG.moveTime); lightBtn(a, 'lit', CFG.moveTime); flash('play'); tone(TONES[a], 0, 0.6, 0.06); setDots(b + 1, 'on'); break;
    case 'turn': setText(t('Your turn')); uiClass('wait', false); setDots(0, ''); tone(659.25, 0, 0.5, 0.04); break;
    case 'accept': bounce(a, CFG.echoAmp, CFG.echoTime); lightBtn(a, 'ok', 0.35); flash('ok', 0.8); tone(TONES[a], 0, 0.5, 0.055); setDots(b, 'ok'); break;
    case 'reject': bounce(a, CFG.echoAmp, CFG.echoTime); lightBtn(a, 'bad', 0.6); flash('bad'); sorry(); S.shake = 1; break;
    case 'timeout': flash('bad', 0.6); sorry(); S.shake = 0.7; break;
    case 'cleared': setText(t('Well done!'), 'ok'); uiClass('wait', true); S.ripple = 0; cheer(); setDots(dots.length, 'ok'); break;
    case 'end': finish(a === 'idle' ? 'idle' : 'max'); break;
  }
}

/** write the members' positions (hold + bounces + a slow hover) into the bloom and its instance matrices */
function place(dt, g) {
  const b = S.bloom, el = b.mesh.instanceMatrix.array, field = g.field, t = S.t;
  const sub = g.sub, ddx = S.c.x - sub.pos.x, ddz = S.c.z - sub.pos.z, dd = Math.hypot(ddx, ddz);
  if (dd > CFG.tether) {   // the jellies keep the dancer company: they trail a sub that strays from them
    const k = ((dd - CFG.tether) * CFG.tetherRate * dt) / dd, sx = -ddx * k, sz = -ddz * k;
    for (let q = 0; q < S.n; q++) { S.H[q * 3] += sx; S.H[q * 3 + 2] += sz; }
    S.c.x += sx; S.c.z += sz;
  }
  for (const s of B) if (s.on && (s.t += dt) > s.dur + 0.15) s.on = false;
  if (S.ripple >= 0) S.ripple += dt;
  if (S.shake > 0) S.shake = Math.max(0, S.shake - dt / 0.9);
  for (let k = 0; k < S.n; k++) {
    const i = S.mi[k], j = k * 3, ph = b.PH[i];
    let ox = 0.06 * Math.sin(t * 0.7 + ph), oy = 0.1 * Math.sin(t * 0.9 + ph * 1.3), oz = 0.06 * Math.cos(t * 0.6 + ph);
    for (const s of B) {
      if (!s.on) continue;
      const u = (s.t - S.D[k]) / s.dur; if (u <= 0 || u >= 1) continue;
      const sn = Math.sin(Math.PI * u), kk = sn * sn * s.amp * S.A[k]; ox += s.x * kk; oy += s.y * kk; oz += s.z * kk;
    }
    if (S.ripple >= 0) { const u = (S.ripple - k * 0.05) / 0.5; if (u > 0 && u < 1) { const sn = Math.sin(Math.PI * u); oy += 0.5 * sn * sn; } }
    if (S.shake > 0) { ox += (Math.random() - 0.5) * 0.14 * S.shake; oy += (Math.random() - 0.5) * 0.14 * S.shake; oz += (Math.random() - 0.5) * 0.14 * S.shake; }
    const x = S.H[j] + ox, z = S.H[j + 2] + oz, y = Math.max(S.H[j + 1] + oy, field.heightAt(x, z) + 0.9 * b.SZ[i] + 0.4), p = i * 3;
    b.P[p] = x; b.P[p + 1] = y; b.P[p + 2] = z;
    el[i * 16 + 12] = x; el[i * 16 + 13] = y; el[i * 16 + 14] = z;
  }
  b.mesh.instanceMatrix.needsUpdate = true;
}
/** glow: a quiet base while the game runs, flashes for every move, the afterglow when it is over */
function glow(dt) {
  const running = S.phase !== 'idle';
  S.base += ((running ? 1 : 0) - S.base) * (1 - Math.exp(-dt * 2)); S.flashK *= Math.exp(-dt * (S.flashD || 4.5));
  if (running) {
    const u = S.bloom.mat.userData.u, fc = S.flashC, k = S.flashK * (S.shake > 0 ? 0.5 + 0.5 * Math.random() : 1);
    u.uBoost.value = 1.2 * S.base; u.uFlash.value.set(BASE[0] * S.base + fc[0] * k * 0.8, BASE[1] * S.base + fc[1] * k * 0.8, BASE[2] * S.base + fc[2] * k * 0.8);
    u.uFreq.value = 1.2;   // pulse gently, whatever the sub does
  } else if (S.after) {
    const a = S.after, u = a.bloom.mat.userData.u; a.k *= Math.exp(-dt * Math.log(50) / CFG.afterglow);   // fades to 2% over `afterglow` seconds
    if (a.k <= 0.02) { u.uBoost.value = 0; u.uFlash.value.set(0, 0, 0); S.after = null; }
    else { u.uBoost.value = 1.2 * a.k; u.uFlash.value.set(BASE[0] * a.k, BASE[1] * a.k, BASE[2] * a.k); }
  }
}

// ───────────────────────────── per-frame ─────────────────────────────
function idle(dt, g) {
  S.cool = Math.max(0, S.cool - dt);
  const sub = g.sub;
  const ok = S.cool <= 0 && g.lampLevel > CFG.lampMin && !g.viewfinder && !g.detached && !sub.pinned && !sub.calm && started() && !panelOpen() && !(g.miniHud && g.miniHud.on);
  if (ok && jellyInBeam(sub)) { S.hold += dt; S.miss = 0; }
  else if (ok && S.hold > 0 && (S.miss += dt) <= CFG.grace) { /* a short flicker: keep the timer */ }
  else { S.hold = 0; S.miss = 0; }
  if (S.hold >= CFG.holdTime && lit.bloom) start(lit.bloom, lit.i);
}
function run(dt, g) {
  const sub = g.sub, b = S.bloom;
  if (!b.active) return cancel('gone');
  if (panelOpen()) return cancel('panel');
  S.lampOff = g.lampLevel > CFG.lampMin ? 0 : S.lampOff + dt;
  if (S.lampOff >= CFG.lampOff) return cancel('lamps');
  if (Math.hypot(S.c.x - sub.pos.x, S.c.y - sub.pos.y, S.c.z - sub.pos.z) > CFG.farDist) return cancel('far');
  G.input.lever = 0;
  S.core.update(dt);
}
function update(dt, g) {
  dt = Math.min(dt, 0.1); S.t += dt;
  tickBtns(dt); if (S.phase !== 'idle') tickPulses(dt);
  if (S.phase === 'idle') idle(dt, g); else run(dt, g);
  if (S.phase !== 'idle') place(dt, g);
  glow(dt);
}

/** keys while a game runs: they belong to the game (Esc leaves). Capture phase and stopPropagation keep them from the sub's own key handling */
function onKey(e) {
  if (S.phase === 'idle' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) finish('quit'); return; }
  const d = keyDir(e.code); if (d < 0) return;
  e.preventDefault(); e.stopPropagation();
  if (!e.repeat) press(d);
}

export default {
  name: 'dance',
  init(g) {
    G = g; pool = [...(g.deep ? g.deep.blooms : []), ...(g.jellies ? g.jellies.blooms : [])];
    buildUi();
    addEventListener('keydown', onKey, true);
    g.bus.on('swap', () => cancel('swap'));
    g.dance = { S, CFG, DIRS, AXIS3, CORE, update, start, cancel, finish, press, place, jellyInBeam, get core() { return S.core; }, get pool() { return pool; } };
    window.__dance = g.dance;
  },
  update,
};
