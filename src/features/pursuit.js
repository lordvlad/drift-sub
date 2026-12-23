/**
 * A long chase after one Great barracuda. In any submarine, keep up with one of the fish for a while and it bolts; the sea is
 * then yours to race across until it outpaces you. The pursuit's length (seconds) is kept in a small top-five list (pursuit-records.jsx,
 * shown on the Records tab of the Commissions panel).
 * The fish is a single mesh drawn like a school member (pursuit-fish.js); its school slot is hidden through School.take().
 * Flow: when the chase triggers the sub is held (Sub.pinned: it may still turn) and the barracuda circles just ahead while the instructions show;
 * "Ready?"; three quick pulses (the fish flicks forward with a soft tick); "Go!" - it bolts, and the clock and distance start only now. At the end
 * the fish slows away and the final time pulses twice (with two soft tones) before the result messages.
 */
import * as THREE from 'three';
import { t, locale } from '../i18n.js';
import { addStyle } from '../ui.js';
import { PELAGIC } from '../groups/pelagic.js';
import { Flee, FishBody, PLAN, BAND_TOP, BAND_BOT } from './pursuit-fish.js';
import { tone as playTone } from './mg-tone.js';
import { addRecord, qualifies, best, fmtScore } from './pursuit-records.jsx';
import { captureView } from './capture-view.js';
import { Ball } from '../hull.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

export const CFG = {
  followTime: 5,          // seconds of genuine following before the fish bolts
  followDist: 18,         // m
  followCos: 0.85,        // velocity similarity
  followSpeed: 1.5,       // m/s, both
  followAhead: 0.5,       // cos(60 deg): the fish is within 60 deg of the sub's heading
  grace: 0.6,             // s a lost criterion may flicker before the follow timer resets
  cooldown: 120,          // s after a pursuit before the next can start
  loseDist: 70, loseTime: 3, idleTime: 10,
  swimAway: 4, fadeTime: 2.5,
  intro: 6, ready: 1.6,   // s: instructions on show (the fish circles), then "Ready?"
  quick: 0.4,             // s between the three quick pulses before the bolt
  holdDist: 8, holdR: 3, holdSpeed: 5, flick: 1.1, flickTime: 0.32,   // the hovering fish: m ahead of the sub, orbit radius, top speed (m/s), flick length (m) and duration (s)
  endGap: 1.0, endPause: 2.2,   // s: two slow pulses at the end of a chase, then the result messages
};

/** Detects "following one barracuda": returns the school / member index once the same fish has been followed for followTime seconds. */
export class Follower {
  constructor(cfg = CFG) { this.cfg = cfg; this.school = null; this.i = -1; this.time = 0; this.miss = 0; this.cur = {}; this.sv = [0, 0, 0]; }
  reset() { this.school = null; this.i = -1; this.time = 0; this.miss = 0; }
  /** does member i of school s qualify right now? (positions in m, velocities in m/s); the tracked fish is judged by its velocity averaged over ~0.4 s, so a flick does not break the follow */
  fits(sub, s, i, tracked) {
    const c = this.cfg, m = s.member(i, this.cur);
    const dx = m.x - sub.pos.x, dy = m.y - sub.pos.y, dz = m.z - sub.pos.z, d = Math.hypot(dx, dy, dz);
    if (d > c.followDist || d < 0.01) return false;
    const sv = this.sv, vx = tracked ? sv[0] : m.vx, vy = tracked ? sv[1] : m.vy, vz = tracked ? sv[2] : m.vz;
    const vs = sub.vel.length(), vf = Math.hypot(vx, vy, vz);
    if (vs < c.followSpeed || vf < c.followSpeed) return false;
    if ((sub.vel.x * vx + sub.vel.y * vy + sub.vel.z * vz) / (vs * vf) < c.followCos) return false;
    return (dx * sub.fwd.x + dy * sub.fwd.y + dz * sub.fwd.z) / d >= c.followAhead;
  }
  /** call every frame while the criteria may apply; returns { school, i } when the follow time is reached, else null */
  update(dt, sub, schools) {
    if (this.school && (!this.school.active || this.i >= this.school.n || this.i === this.school.hid)) this.reset();
    if (this.school) {
      const m = this.school.member(this.i, this.cur), k = 1 - Math.exp(-dt / 0.4), sv = this.sv;
      sv[0] += (m.vx - sv[0]) * k; sv[1] += (m.vy - sv[1]) * k; sv[2] += (m.vz - sv[2]) * k;
      if (!this.fits(sub, this.school, this.i, true)) {
        this.miss += dt;
        if (this.miss > this.cfg.grace) this.reset();
      } else this.miss = 0;
    }
    if (!this.school) {   // pick the nearest qualifying fish
      let bd = 1e9;
      for (const s of schools) {
        if (!s.active || s.sp.id !== 'gbarracuda') continue;
        for (let i = 0; i < s.n; i++) {
          if (i === s.hid || !this.fits(sub, s, i)) continue;
          const m = s.member(i, this.cur), d = Math.hypot(m.x - sub.pos.x, m.y - sub.pos.y, m.z - sub.pos.z);
          if (d < bd) { bd = d; this.school = s; this.i = i; this.time = 0; this.miss = 0; this.sv[0] = m.vx; this.sv[1] = m.vy; this.sv[2] = m.vz; }
        }
      }
      return null;
    }
    this.time += dt;
    return this.time >= this.cfg.followTime ? { school: this.school, i: this.i } : null;
  }
}

// ───────────────────────────── the feature ─────────────────────────────
let G, sp, body, follower, extra;
const S = { phase: 'idle', cool: 0, tau: 0, fish: null, subDist: 0, far: 0, farSince: 0, idle: 0, idleSince: 0, fade: 0, shown: 0, tm: 0, pn: 0, pg: 0, pt: 0, lt: 0, calm: false, pend: null, h: { a: 0, spin: 1, ax: 0, ay: 0, az: 0, dx: 0, dz: 1, v: 0 } };
const _p = new THREE.Vector3(), _v = new THREE.Vector3(), BALL = new Ball();
const nbsp = '\u00a0';
const fmtDist = (m) => m >= 1000 ? (m / 1000).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + nbsp + 'km' : Math.round(m).toLocaleString(locale()) + nbsp + 'm';
const started = () => document.getElementById('intro')?.classList.contains('gone');
const PANELS = ['submarinePanel', 'album', 'bestiary', 'donate'];
const panelOpen = () => PANELS.some((id) => { const e = document.getElementById(id); return e && !e.hidden; });
const tone = (...a) => playTone(G.audio, ...a);
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const holding = () => S.phase === 'intro' || S.phase === 'ready' || S.phase === 'count';
const PUSHED = [0, 0, 0];

// ---- environment for the fish: the world's height field, rock / coral colliders and compact landmarks ----
function env() {
  const e = S.env ||= {
    height: (x, z) => G.field.heightAt(x, z),
    blocked: (x, y, z, r) => { _p.set(x, y, z); _v.set(0, 0, 0); G.terrain.collide(_p, _v, BALL.set(r)); return Math.abs(_p.x - x) + Math.abs(_p.y - y) + Math.abs(_p.z - z) > 1e-3; },
    push: (x, y, z, r) => {   // slide out of a rock / coral collider: the corrected position, or null
      _p.set(x, y, z); _v.set(0, 0, 0); G.terrain.collide(_p, _v, BALL.set(r));
      if (Math.abs(_p.x - x) + Math.abs(_p.y - y) + Math.abs(_p.z - z) < 1e-3) return null;
      PUSHED[0] = _p.x; PUSHED[1] = _p.y; PUSHED[2] = _p.z; return PUSHED;
    },
    features: (x, z, r) => (G.field.featuresNear ? G.field.featuresNear(x, z, r) : []),
    pressure: 0,
  };
  return e;
}

// ---- timer and end messages ----
let timerEl;
function buildUi() {
  addStyle(`#pursuitTimer{position:fixed;left:max(16px,var(--sal,0px));top:calc(14px + var(--sat,0px));z-index:4;font-size:12px;letter-spacing:.14em;opacity:.5;pointer-events:none;text-shadow:0 1px 6px #0008;font-variant-numeric:tabular-nums;transition:opacity .6s}
#pursuitTimer[hidden]{display:none}
@keyframes pursuitEnd{0%,100%{opacity:.5}50%{opacity:1}}
#pursuitTimer.end{animation:pursuitEnd 1s ease-in-out 2}`);
  timerEl = document.createElement('div'); timerEl.id = 'pursuitTimer'; timerEl.hidden = true; document.body.appendChild(timerEl);
}
const ENDINGS = ['It slipped into the blue.', 'It melted into the deep.', 'The sea took it back.'];
/** the end of a chase goes to the normal message stack: how it ended, then the time and distance with the record */
function announce({ score, dist, kind, rank, prev }) {
  G.say(kind === 'idle' ? t('You let it go.') : t(ENDINGS[Math.floor(Math.random() * ENDINGS.length)]), 5200);
  const parts = [fmtScore(score), t('Distance {dist}', { dist: fmtDist(dist) })];
  if (rank === 1 && score > prev) parts.push(t('New record!'));
  else if (best()) parts.push(t('Personal best: {time}', { time: fmtScore(best().score) }));
  G.say(parts.join(' · '), 7000);
}

// ---- state machine ----
/** the chase triggers: the sub is held, the fish circles just ahead while the instructions show */
function start(target) {
  const m = target.school.member(target.i), sub = G.sub;
  const yaw = Math.atan2(m.dx, m.dz), pitch = Math.asin(clamp(m.dy, -1, 1));
  S.fish = new Flee({ x: m.x, y: m.y, z: m.z, yaw, pitch, v: Math.hypot(m.vx, m.vy, m.vz), size: m.size }, Math.random);
  target.school.take(target.i);
  body.show(m.size, { r: m.r, g: m.g, b: m.b });
  body.place(m.x, m.y, m.z, yaw, pitch);
  S.phase = 'intro'; S.tm = 0; S.pn = 0; S.lt = 0; S.calm = false; S.tau = 0; S.subDist = 0; S.far = 0; S.farSince = 0; S.idle = 0; S.idleSince = 0; S.fade = 0; S.shown = -1;
  const h = S.h; h.a = Math.random() * TAU; h.spin = 1; h.v = S.fish.v;
  h.dx = sub.fwd.x; h.dz = sub.fwd.z; const l = Math.hypot(h.dx, h.dz) || 1; h.dx /= l; h.dz /= l;
  h.ax = sub.pos.x + h.dx * CFG.holdDist; h.az = sub.pos.z + h.dz * CFG.holdDist; h.ay = sub.pos.y;
  follower.reset();
  sub.pinned = true; G.input.lever = 0;
  G.say(t('It is about to bolt - swim after it and stay on its tail for as long as you can.'), (CFG.intro - 1) * 1000);   // gone before "Ready?"
  tone(523.25, 0, 0.9, 0.05); tone(659.25, 0.16, 0.9, 0.05);
}
/** release the sub and the controls (every way out of the held intro, and "Go!") */
function unhold() { const sub = G.sub; sub.pinned = false; G.input.lever = 0; S.pn = 0; }
/** "Go!": the fish bolts, the clock and the distance start */
function go() {
  const f = S.fish;
  unhold(); f.tau = 0; f.v = Math.max(f.v, 2);
  S.phase = 'run'; S.tau = 0; S.subDist = 0; S.far = 0; S.farSince = 0; S.idle = 0; S.idleSince = 0; S.shown = -1;
  timerEl.hidden = false; timerEl.classList.remove('end'); timerEl.style.opacity = ''; timerEl.textContent = '0 s';
  G.say(t('Go!'), 1800); tone(1046.5, 0, 0.5, 0.05);
}
/** stop without a score (sub swapped, a panel opened ...): the fish just swims on and fades */
function cancel() {
  if (holding()) { unhold(); S.phase = 'fade'; S.fade = 0; } else if (S.phase === 'run') { S.phase = 'fade'; S.fade = 0; }
  timerEl.hidden = true; follower.reset();
}
async function finish(kind, score) {
  S.phase = 'fade'; S.fade = 0; S.cool = CFG.cooldown; S.calm = true; follower.reset(); S.result = { kind, score, dist: S.subDist };
  // the end: the fish slows away, the final time pulses twice (two soft tones), then the result messages
  timerEl.textContent = fmtScore(score); timerEl.classList.remove('end'); void timerEl.offsetWidth; timerEl.classList.add('end');
  if (kind === 'lost') { tone(392.0, 0, 0.9, 0.045, 0.85); tone(392.0, CFG.endGap, 0.9, 0.045, 0.85); } else { tone(523.25, 0, 0.9, 0.04); tone(440.0, CFG.endGap, 1.1, 0.04); }
  const dist = S.subDist, p = S.pend = { kind, score, dist, rank: 0, prev: 0, ready: false, t: 0 };
  const blob = await captureView(G).catch(() => null);
  const res = await addRecord({ score, dist, t: Date.now(), blob });
  p.rank = res.rank; p.prev = res.prev; p.ready = true;
}
/** the result messages follow once the picture is stored and the end pause is over */
function tickPending(dt) {
  const p = S.pend; p.t += dt;
  if (!p.ready || p.t < CFG.endPause) return;
  S.pend = null; announce(p);
  if (S.phase !== 'run' && !holding()) { timerEl.hidden = true; timerEl.classList.remove('end'); }
}
/** pulses: n quick ones `gap` s apart; each one flicks the fish forward with a soft tick */
function pulses(n, gap) { S.pn = n; S.pg = gap; S.pt = 0; }
function tickPulses(dt) {
  if (S.pn > 0 && (S.pt -= dt) <= 0) { S.pn--; S.pt = S.pg; S.lt = CFG.flickTime; tone(783.99, 0, 0.18, 0.035); }
  if (S.lt > 0) S.lt = Math.max(0, S.lt - dt);
}
/** the fish hovers: circles slowly ahead of the sub (a spot that follows the sub's heading), then turns its back for the bolt */
function hover(dt, sub, f, e) {
  const h = S.h, ease = 1 - Math.exp(-dt * 1.5);
  h.spin += ((S.phase === 'intro' ? 1 : 0) - h.spin) * ease; h.a += 0.6 * h.spin * dt;
  const fl = Math.hypot(sub.fwd.x, sub.fwd.z); if (fl > 0.2) { h.dx = sub.fwd.x / fl; h.dz = sub.fwd.z / fl; }
  h.ax += (sub.pos.x + h.dx * CFG.holdDist - h.ax) * ease; h.az += (sub.pos.z + h.dz * CFG.holdDist - h.az) * ease; h.ay += (sub.pos.y - h.ay) * ease;
  const tx = h.ax + Math.cos(h.a) * CFG.holdR, tz = h.az + Math.sin(h.a) * CFG.holdR;
  const ty = clamp(Math.max(h.ay + 0.7 * Math.sin(h.a * 2), e.height(tx, tz) + f.size * 0.45 + 2), BAND_BOT + 1, BAND_TOP - 0.5);
  const dx = tx - f.x, dy = ty - f.y, dz = tz - f.z, d = Math.hypot(dx, dy, dz) || 1, sp = Math.min(d * 2.5, CFG.holdSpeed), st = Math.min(d, sp * dt);
  f.x += dx / d * st; f.y += dy / d * st; f.z += dz / d * st;
  const o = e.push(f.x, f.y, f.z, 0.9 + f.size * 0.2); if (o) { f.x = o[0]; f.y = o[1]; f.z = o[2]; }
  h.v += (st / Math.max(dt, 1e-3) - h.v) * ease; f.v = Math.max(h.v, 2);
  const want = h.spin > 0.5 ? Math.atan2(-Math.sin(h.a), Math.cos(h.a)) : Math.atan2(f.x - sub.pos.x, f.z - sub.pos.z);   // orbit tangent, then away from the sub
  f.yaw += clamp(angDiff(f.yaw, want) * 2.5 * dt, -1.6 * dt, 1.6 * dt);
  f.pitch += (clamp(Math.atan2(dy / d * st, Math.hypot(dx / d * st, dz / d * st) + 1e-4), -0.4, 0.4) - f.pitch) * (1 - Math.exp(-dt * 3));
  const fk = S.lt > 0 ? Math.sin(Math.PI * (1 - S.lt / CFG.flickTime)) : 0, ox = Math.sin(f.yaw) * CFG.flick * fk, oz = Math.cos(f.yaw) * CFG.flick * fk;
  body.place(f.x + ox, f.y, f.z + oz, f.yaw, f.pitch);
  body.beat(f.beat() + 6 * fk, dt);
}
/** the held phases: intro -> ready -> count -> go */
function hold(dt, sub, e) {
  if (panelOpen()) return cancel();
  S.tm += dt;
  if (S.phase === 'intro') { if (S.tm >= CFG.intro) { S.phase = 'ready'; S.tm = 0; S.pn = 0; G.say(t('Ready?'), CFG.ready * 1000 + 600); } }
  else if (S.phase === 'ready') { if (S.tm >= CFG.ready) { S.phase = 'count'; S.tm = 0; pulses(3, CFG.quick); } }
  else if (S.tm >= CFG.quick * 3 + 0.15) return go();   // three quick pulses, then the bolt
  tickPulses(dt); hover(dt, sub, S.fish, e);
}
const idleFollow = (sub, f) => {   // is the sub heading for the fish at a useful speed?
  const dx = f.x - sub.pos.x, dy = f.y - sub.pos.y, dz = f.z - sub.pos.z, d = Math.hypot(dx, dy, dz) || 1, vs = sub.vel.length();
  return vs > 2 && (sub.vel.x * dx + sub.vel.y * dy + sub.vel.z * dz) / (vs * d) >= 0.5;
};

function update(dt, g) {
  dt = Math.min(dt, 0.1);
  const sub = g.sub;
  if (S.pend) tickPending(dt);
  if (S.phase === 'idle') {
    S.cool = Math.max(0, S.cool - dt);
    if (S.cool > 0 || !started() || panelOpen() || g.detached) { follower.reset(); return; }   // (no chase starts while the mini sub is out)
    const hit = follower.update(dt, sub, g.pelagic.schools);
    if (hit) start(hit);
    return;
  }
  const fish = S.fish, e = env();
  if (holding()) return hold(dt, sub, e);
  if (S.phase === 'run') {
    const dx = fish.x - sub.pos.x, dy = fish.y - sub.pos.y, dz = fish.z - sub.pos.z, d = Math.hypot(dx, dy, dz);
    e.pressure = smooth(45, 12, d);
    S.tau += dt; S.subDist += sub.speed * dt;
    if (d > CFG.loseDist) { if (!S.far) S.farSince = S.tau; S.far += dt; } else S.far = 0;
    if (idleFollow(sub, fish)) S.idle = 0; else { if (!S.idle) S.idleSince = S.tau; S.idle += dt; }
    const sec = Math.floor(S.tau);
    if (sec !== S.shown) { S.shown = sec; timerEl.textContent = sec + ' s'; }
    if (S.far >= CFG.loseTime) finish('lost', S.farSince);
    else if (S.idle >= CFG.idleTime) finish('idle', S.idleSince);
  } else e.pressure = 0;
  if (S.calm) fish.slow += (0.3 - fish.slow) * (1 - Math.exp(-dt * 1.2));   // the fish slows away at the end
  // the fish swims on (also while fading)
  fish.step(dt, e);
  body.place(fish.x, fish.y, fish.z, fish.yaw, fish.pitch);
  body.beat(fish.beat(), dt);
  if (S.phase === 'fade') {
    S.fade += dt;
    const k = 1 - smooth(CFG.swimAway, CFG.swimAway + CFG.fadeTime, S.fade);
    body.setFade(k);
    if (k <= 0) { body.hide(); S.phase = 'idle'; S.fish = null; }
  }
}

export default {
  name: 'pursuit',
  init(g) {
    G = g; sp = PELAGIC.find((s) => s.id === 'gbarracuda');
    body = new FishBody(g.scene, g.pelagic.geos.gbarracuda, sp, 1.35);
    follower = new Follower();
    extra = { sights(emit) {
      if (!body.active || !S.fish || emit.occluded(S.fish.x, S.fish.y, S.fish.z)) return;
      emit(sp, 'fish', 1.1 * body.size * body.fade, S.fish.x, S.fish.y, S.fish.z, { checked: true, maxDist: 120, minFrac: 0.006 });
    } };
    g.pelagic.extras.push(extra);
    g.bus.on('swap', () => cancel());
    buildUi();
    g.pursuit = { S, CFG, PLAN, Flee, Follower, follower, start, go, cancel, finish, update, captureView: () => captureView(G), qualifies, get body() { return body; } };
    window.__pursuit = g.pursuit;
  },
  update,
};
