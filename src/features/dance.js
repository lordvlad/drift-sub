/**
 * A memory game with jellyfish, for any sub. Drive the sub so that a lit jellyfish stays in the beam of the
 * lamps for a few seconds: the jellies of that bloom that are in view hover and start to play a sequence of bounces (up, down, left, right,
 * forward, back). Repeat it with the sub's movement (rise / dive, strafe - or turning, without the manoeuvring kit - and thrust) - one gesture
 * per move - and the sequence grows by one every round. Score = rounds completed, top five kept in localStorage 'drift-dance'
 * (dance-records.jsx, shown on the Records tab of the Commissions panel).
 * While it runs the sub's vertical thrust (and a bit of strafe, if it has the kit) is boosted so that every move visibly bumps the sub.
 * The jellies are borrowed from their bloom (Bloom / JellyBloom: `frozen`, P, SZ, mesh); their positions are written back each frame after the
 * fauna update, so photos see the dancing positions.
 */
import * as THREE from 'three';
import { t } from '../i18n.js';
import { addStyle } from '../ui.js';
import { addRecord, best, fmtRounds } from './dance-records.jsx';

export const CFG = {
  lampMin: 0.3,              // lamp level that counts as lighting
  range: 12, coneDeg: 25,    // a jelly this close and this near the sub's heading is "in the beam"
  holdTime: 3, grace: 0.5,   // s of continuous lighting, and the flicker a lost criterion may have
  cooldown: 90,              // s after a game before the next can start
  maxJoin: 12, joinRange: 45, // jellies taking part: in view, nearest first
  join: 1.1, lead: 0.7,      // s: settling + chime before the first round; pause before each playback
  moveTime: 0.55, gap: 0.35, amp: 1.35,   // playback: bounce duration, pause, displacement (m)
  echoTime: 0.38, echoAmp: 0.55,          // the jellies' echo of a registered move
  on: 0.6, off: 0.3, hold: 0.25,          // gesture: axis crossing, release level, hold time that registers by itself
  timeout: 6,                // s per player move
  farDist: 25, lampOff: 6,   // abort: too far from the group; lamps not lighting for this long
  tether: 10, tetherRate: 0.6, // the group drifts after a sub that strays further than this (m, 1/s): thrust moves of a heavy sub carry it a few metres each
  maxRounds: 24,
  vertBoost: 2.2, vertDamp: 0.85, latBoost: 1.5,   // handling while the game runs (Sub.vertBoost / vertDamp / latBoost)
  rippleTime: 1.2, failTime: 0.9, afterglow: 8, cardTime: 8,
};

export const DIRS = ['up', 'down', 'left', 'right', 'forward', 'back'];
const TONES = [523.25, 261.63, 329.63, 392.0, 440.0, 293.66];   // C5 C4 E4 G4 A4 D4: pentatonic
const FLASH = { play: [0.5, 0.95, 1.0], ok: [0.25, 1.0, 0.5], bad: [1.0, 0.18, 0.12] };
const BASE = [0.1, 0.28, 0.38];
const MAXN = 12;
const R = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const started = () => document.getElementById('intro')?.classList.contains('gone');
const PANELS = ['submarinePanel', 'album', 'bestiary', 'donate'];
const panelOpen = () => PANELS.some((id) => { const e = document.getElementById(id); return e && !e.hidden; });

let G, pool = [], rowEl, nEl, cardEl, cardT = 0;
const gEls = [], gT = new Float32Array(6), gC = ['', '', '', '', '', ''];
const S = {
  phase: 'idle', cool: 0, hold: 0, miss: 0, bloom: null, n: 0, mi: new Int16Array(MAXN),
  H: new Float32Array(MAXN * 3), A: new Float32Array(MAXN), D: new Float32Array(MAXN), c: new THREE.Vector3(),
  seq: [], round: 0, done: 0, played: 0, st: 0, ei: 0, tm: 0, to: 0, lampOff: 0,
  base: 0, flashK: 0, flashC: FLASH.play, ripple: -1, shake: 0, after: null, t: 0, result: null,
};
const B = Array.from({ length: 8 }, () => ({ on: false, x: 0, y: 0, z: 0, amp: 0, dur: 1, t: 0 }));
const _v = new THREE.Vector3(), _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere();

// ───────────────────────────── gestures ─────────────────────────────
/**
 * Turns the commanded axes [rise, strafe, thrust] into discrete moves. An axis that crosses `on` starts a gesture; it registers when the axis is
 * released (below `off`) or held for `hold` seconds, and is then ignored until released. While one gesture runs the other axes are ignored.
 * Returns a DIRS index (0 up, 1 down, 2 left, 3 right, 4 forward, 5 back) or -1.
 */
export class Gestures {
  constructor(c = CFG) { this.c = c; this.dir = [0, 0, 0]; this.t = [0, 0, 0]; this.armed = [true, true, true]; this.sgn = [0, 0, 0]; }
  reset(v) { for (let a = 0; a < 3; a++) { this.dir[a] = 0; this.t[a] = 0; this.armed[a] = Math.abs(v[a]) < this.c.off; this.sgn[a] = Math.sign(v[a]); } }
  update(dt, v) {
    const c = this.c; let out = -1;
    for (let a = 0; a < 3; a++) {
      const x = v[a], m = Math.abs(x);
      if (!this.armed[a]) { if (m < c.off || Math.sign(x) !== this.sgn[a]) this.armed[a] = true; continue; }   // released, or flipped to the other direction
      if (this.dir[a] === 0) {
        if (m < c.on || this.dir[0] || this.dir[1] || this.dir[2]) continue;
        this.dir[a] = Math.sign(x); this.t[a] = 0;
        for (let o = 0; o < 3; o++) if (o !== a && Math.abs(v[o]) >= c.off) { this.armed[o] = false; this.sgn[o] = Math.sign(v[o]); }   // a second axis pressed along with it does not count
        continue;
      }
      this.t[a] += dt;
      const released = m < c.off || Math.sign(x) !== this.dir[a], held = this.t[a] >= c.hold;
      if (released || held) {
        if (out < 0) out = a === 0 ? (this.dir[a] > 0 ? 0 : 1) : a === 1 ? (this.dir[a] > 0 ? 3 : 2) : (this.dir[a] > 0 ? 4 : 5);
        this.dir[a] = 0; this.t[a] = 0; if (!released) { this.armed[a] = false; this.sgn[a] = Math.sign(x); }
      }
    }
    return out;
  }
}
const gest = new Gestures();
let vfWas = false;
const vals = [0, 0, 0];
function readInput(g) {
  if (g.viewfinder) { vals[0] = vals[1] = vals[2] = 0; vfWas = true; return false; }
  const i = g.input; vals[0] = i.rise; vals[1] = g.sub.stats.lateral ? i.strafe : Math.max(-1, Math.min(1, -g.sub.yawRate / 0.55)); vals[2] = i.thrust;   // no manoeuvring kit: turning is the left / right gesture, read from the sub's turn so keys, mouse and touch drag all work
  if (vfWas) { vfWas = false; gest.reset(vals); }
  return true;
}

// ───────────────────────────── sound ─────────────────────────────
function tone(freq, when = 0, dur = 0.55, gain = 0.06, glide = 0) {
  const a = G.audio; if (!a || !a.ctx || a.muted || !a.master) return;
  const c = a.ctx, t0 = c.currentTime + when, o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain(), g2 = c.createGain();
  o.type = 'sine'; o2.type = 'sine'; o.frequency.setValueAtTime(freq, t0); o2.frequency.setValueAtTime(freq * 2, t0); g2.gain.value = 0.2;
  if (glide) { o.frequency.exponentialRampToValueAtTime(freq * glide, t0 + dur); o2.frequency.exponentialRampToValueAtTime(freq * 2 * glide, t0 + dur); }
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); o2.connect(g2); g2.connect(g); g.connect(a.master);
  o.start(t0); o2.start(t0); o.stop(t0 + dur + 0.05); o2.stop(t0 + dur + 0.05);
}
const chime = () => { tone(523.25, 0, 0.9, 0.05); tone(659.25, 0.16, 0.9, 0.05); tone(783.99, 0.32, 1.2, 0.05); };
const cheer = () => { tone(392.0, 0, 0.7, 0.045); tone(587.33, 0.14, 1.0, 0.045); };
const sorry = () => tone(220, 0, 0.7, 0.05, 0.7);

// ───────────────────────────── ui: glyph row, counter, end card ─────────────────────────────
const SV = (inner) => `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
const ST = 'fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"';
const GLYPHS = [
  SV('<path d="M12 5.5 20 18H4Z" fill="currentColor"/>'), SV('<path d="M12 18.5 20 6H4Z" fill="currentColor"/>'),
  SV(`<polyline points="15,5 8,12 15,19" ${ST}/>`), SV(`<polyline points="9,5 16,12 9,19" ${ST}/>`),
  SV(`<polyline points="5,12 12,5 19,12" ${ST}/><polyline points="5,20 12,13 19,20" ${ST}/>`), SV(`<polyline points="5,4 12,11 19,4" ${ST}/><polyline points="5,12 12,19 19,12" ${ST}/>`),
];
function buildUi() {
  addStyle(`#danceRow{position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:4;display:flex;align-items:center;gap:9px;pointer-events:none;opacity:0;transition:opacity .8s}
#danceRow.show{opacity:.9}
@media (max-width:820px){#danceRow{top:62px}}
#danceRow .dg{width:24px;height:24px;color:#dff6ff;opacity:.3;transition:opacity .25s,color .25s,filter .25s}
#danceRow .dg svg{display:block;width:100%;height:100%}
#danceRow .dg.on{opacity:1;color:#c4f2ff;filter:drop-shadow(0 0 6px #7fe3ffcc)}
#danceRow .dg.ok{opacity:1;color:#8dffb4;filter:drop-shadow(0 0 6px #5dff9acc)}
#danceRow .dg.bad{opacity:1;color:#ff9a8a;filter:drop-shadow(0 0 6px #ff5d4dcc)}
#danceN{width:20px;height:20px;margin-left:5px;border-radius:50%;border:1px solid #dff6ff66;font-size:11px;display:grid;place-items:center;opacity:.7;font-variant-numeric:tabular-nums;text-shadow:0 1px 6px #0008}
#danceCard{position:fixed;left:50%;bottom:132px;transform:translate(-50%,10px);z-index:25;max-width:min(300px,84vw);padding:9px 20px 10px;text-align:center;font-size:13px;line-height:1.5;color:#dff6ff;background:#0b2f44cc;border:1px solid #9fe3ff33;border-radius:999px;backdrop-filter:blur(6px);opacity:0;pointer-events:none;transition:opacity .8s,transform .8s;cursor:pointer}
#danceCard.show{opacity:1;transform:translate(-50%,0);pointer-events:auto}
#danceCard b{font-weight:500;font-size:16px}#danceCard .rec{color:#ffd21f}`);
  rowEl = document.createElement('div'); rowEl.id = 'danceRow'; rowEl.setAttribute('aria-hidden', 'true');
  GLYPHS.forEach((svg, i) => { const d = document.createElement('div'); d.className = 'dg'; d.innerHTML = svg; rowEl.appendChild(d); gEls[i] = d; });
  nEl = document.createElement('div'); nEl.id = 'danceN'; rowEl.appendChild(nEl); document.body.appendChild(rowEl);
  cardEl = document.createElement('div'); cardEl.id = 'danceCard'; document.body.appendChild(cardEl);
  cardEl.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); hideCard(); });
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && cardEl.classList.contains('show')) hideCard(); }, true);
}
function hideCard() { cardEl.classList.remove('show'); cardT = 0; }
function showCard({ rounds, rank, prev }) {
  cardEl.textContent = '';
  const l1 = document.createElement('div'); l1.textContent = t('The jellies drift off, glowing.'); cardEl.appendChild(l1);
  const l2 = document.createElement('div'); const b = document.createElement('b'); b.textContent = fmtRounds(rounds); l2.appendChild(b); cardEl.appendChild(l2);
  if (rank === 1 && rounds > prev) { const r = document.createElement('div'); r.className = 'rec'; r.textContent = t('New record!'); cardEl.appendChild(r); }
  void cardEl.offsetWidth; cardEl.classList.add('show'); cardT = CFG.cardTime;
}
function glyph(i, cls, dur) { gT[i] = dur; if (gC[i] !== cls) { gC[i] = cls; gEls[i].className = 'dg ' + cls; } }
function tickGlyphs(dt) { for (let i = 0; i < 6; i++) if (gT[i] > 0 && (gT[i] -= dt) <= 0) { gC[i] = ''; gEls[i].className = 'dg'; } }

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
function setBounceDir(b, d) {
  const y = G.sub.yaw, fx = Math.sin(y), fz = Math.cos(y), rx = -Math.cos(y), rz = Math.sin(y);
  b.x = b.y = b.z = 0;
  if (d === 0) b.y = 1; else if (d === 1) b.y = -1; else if (d === 2) { b.x = -rx; b.z = -rz; } else if (d === 3) { b.x = rx; b.z = rz; } else if (d === 4) { b.x = fx; b.z = fz; } else { b.x = -fx; b.z = -fz; }
}
function bounce(d, amp, dur) {
  let s = B.find((b) => !b.on) || B.reduce((a, b) => (b.t > a.t ? b : a));
  setBounceDir(s, d); s.amp = amp; s.dur = dur; s.t = 0; s.on = true;
}
function flash(kind, k = 1) { S.flashC = FLASH[kind]; S.flashK = k; }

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
  S.phase = 'join'; S.tm = 0; S.seq.length = 0; S.round = 0; S.done = 0; S.ei = 0; S.played = 0; S.lampOff = 0; S.ripple = -1; S.shake = 0; S.hold = 0; S.miss = 0;
  for (const b of B) b.on = false;
  sub.vertBoost = CFG.vertBoost; sub.vertDamp = CFG.vertDamp; sub.latBoost = CFG.latBoost;
  nEl.textContent = ''; rowEl.classList.add('show'); hideCard();
  flash('play', 0.8); chime();
}
/** restore the handling, release the jellies (they drift on, glowing for a while) and start the cool-down */
function teardown() {
  const sub = G.sub; sub.vertBoost = 1; sub.vertDamp = 1; sub.latBoost = 1;
  if (S.bloom) { S.bloom.frozen = false; S.after = { bloom: S.bloom, k: S.base }; }
  S.bloom = null; S.phase = 'idle'; S.cool = CFG.cooldown; S.hold = 0; S.miss = 0; S.ripple = -1; S.shake = 0;
  for (const b of B) b.on = false;
  rowEl.classList.remove('show');
}
/** stop without a score (sub swapped, left alone, lamps off, a panel opened ...) */
function cancel(reason = 'cancel') { if (S.phase === 'idle') return; S.result = { kind: 'cancel', reason, rounds: S.done }; teardown(); }
function finish(kind) {
  const rounds = S.done; S.result = { kind, rounds };
  teardown();
  const res = rounds > 0 ? addRecord({ rounds, t: Date.now() }) : { rank: 0, prev: best() ? best().rounds : 0 };
  showCard({ rounds, rank: res.rank, prev: res.prev });
}

function nextRound() {
  let d; do { d = Math.floor(Math.random() * 6); } while (S.seq.length >= 2 && S.seq[S.seq.length - 1] === d && S.seq[S.seq.length - 2] === d);   // never three alike in a row
  S.seq.push(d); S.round = S.seq.length; nEl.textContent = String(S.round);
  S.phase = 'show'; S.played = 0; S.st = -CFG.lead; S.ei = 0;
}
function beginWait() { S.phase = 'wait'; S.to = CFG.timeout; S.ei = 0; gest.reset(vals); }
function playMove(i) {
  const d = S.seq[i]; bounce(d, CFG.amp, CFG.moveTime); glyph(d, 'on', CFG.moveTime); flash('play'); tone(TONES[d], 0, 0.6, 0.06);
}
function onMove(d) {
  bounce(d, CFG.echoAmp, CFG.echoTime);
  if (d === S.seq[S.ei]) {
    glyph(d, 'ok', 0.4); flash('ok'); tone(TONES[d], 0, 0.5, 0.05); S.ei++; S.to = CFG.timeout;
    if (S.ei >= S.seq.length) { S.done = S.round; S.phase = 'ripple'; S.tm = 0; S.ripple = 0; flash('ok', 0.9); cheer(); }
  } else { glyph(d, 'bad', 0.7); flash('bad'); sorry(); S.phase = 'fail'; S.tm = 0; S.shake = 1; }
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
  S.base += ((running ? 1 : 0) - S.base) * (1 - Math.exp(-dt * 2)); S.flashK *= Math.exp(-dt * 4.5);
  if (running) {
    const u = S.bloom.mat.userData.u, fc = S.flashC, k = S.flashK * (S.phase === 'fail' ? 0.5 + 0.5 * Math.random() : 1);
    u.uBoost.value = 1.2 * S.base; u.uFlash.value.set(BASE[0] * S.base + fc[0] * k * 0.8, BASE[1] * S.base + fc[1] * k * 0.8, BASE[2] * S.base + fc[2] * k * 0.8);
    S.bloom.mat.userData.u.uFreq.value = 1.2;   // pulse gently, whatever the sub does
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
  const ok = S.cool <= 0 && g.lampLevel > CFG.lampMin && !g.viewfinder && started() && !panelOpen();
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
  const live = readInput(g);
  S.tm += dt;
  switch (S.phase) {
    case 'join': if (S.tm >= CFG.join) nextRound(); break;
    case 'show': {
      S.st += dt; const step = CFG.moveTime + CFG.gap;
      if (S.st >= 0) {
        const k = Math.floor(S.st / step);
        while (S.played < S.seq.length && S.played <= k) playMove(S.played++);
        if (S.st >= S.seq.length * step + 0.2) beginWait();
      }
      break;
    }
    case 'wait': {
      if (live) { S.to -= dt; const d = gest.update(dt, vals); if (d >= 0) onMove(d); }
      if (S.phase === 'wait' && S.to <= 0) return finish('timeout');
      break;
    }
    case 'ripple': if (S.tm >= CFG.rippleTime) { S.ripple = -1; if (S.round >= CFG.maxRounds) return finish('max'); nextRound(); } break;
    case 'fail': S.shake = Math.max(0, 1 - S.tm / CFG.failTime); if (S.tm >= CFG.failTime) return finish('wrong'); break;
  }
}
function update(dt, g) {
  dt = Math.min(dt, 0.1); S.t += dt;
  if (cardT > 0 && (cardT -= dt) <= 0) hideCard();
  tickGlyphs(dt);
  if (S.phase === 'idle') idle(dt, g); else run(dt, g);
  if (S.phase !== 'idle') place(dt, g);
  glow(dt);
}

export default {
  name: 'dance',
  init(g) {
    G = g; pool = [...(g.deep ? g.deep.blooms : []), ...(g.jellies ? g.jellies.blooms : [])];
    buildUi();
    g.bus.on('swap', () => cancel('swap'));
    g.dance = { S, CFG, DIRS, gest, update, start, cancel, finish, place, jellyInBeam, get pool() { return pool; } };
    window.__dance = g.dance;
  },
  update,
};
