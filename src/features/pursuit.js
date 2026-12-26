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
import { Follower, FOLLOW } from './pursuit-follow.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

export const CFG = {
  cooldown: 120,          // s after a pursuit before the next can start
  loseDist: 70, loseTime: 3, idleTime: 10,
  swimAway: 4, fadeTime: 2.5,
  intro: 6, ready: 1.6,   // s: instructions on show (the fish circles), then "Ready?"
  quick: 0.4,             // s between the three quick pulses before the bolt
  holdDist: 8, holdR: 3, holdSpeed: 5, flick: 1.1, flickTime: 0.32,   // the hovering fish: m ahead of the sub, orbit radius, top speed (m/s), flick length (m) and duration (s)
  endGap: 1.0, endPause: 2.2,   // s: two slow pulses at the end of a chase, then the result card
  cardTime: 8,            // s the result card stays before the HUD returns
};

// ───────────────────────────── the feature ─────────────────────────────
let G, sp, body, follower, extra;
const S = { phase: 'idle', cool: 0, tau: 0, fish: null, subDist: 0, far: 0, farSince: 0, idle: 0, idleSince: 0, fade: 0, shown: 0, tm: 0, pn: 0, pg: 0, pt: 0, lt: 0, calm: false, pend: null, hud: 0, shownT: -1, shownD: -1, h: { a: 0, spin: 1, ax: 0, ay: 0, az: 0, dx: 0, dz: 1, v: 0 } };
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

// ---- the chase's own overlay: while it runs the whole HUD is hidden (mini-hud.js) except this and the throttle / dive controls ----
let ui, uiMsgs, uiT, uiD, uiRead, uiCard;
const pad2 = (n) => (n < 10 ? '0' : '') + n;
/** mm:ss.s (the clock of the chase; the record itself stays whole seconds, see pursuit-records.jsx fmtScore) */
const fmtClock = (s) => { const k = Math.floor(Math.max(0, s) * 10 + 1e-6), m = Math.floor(k / 600), r = k - m * 600; return `${pad2(m)}:${pad2(Math.floor(r / 10))}.${r % 10}`; };
function buildUi() {
  addStyle(`#pursuitUi{position:fixed;inset:0;z-index:30;pointer-events:none;color:#e6f7ff;text-shadow:0 1px 3px #000c,0 0 10px #0009;user-select:none;-webkit-user-select:none}
#pursuitUi[hidden]{display:none}
#pursuitUi .pMsgs{position:absolute;left:50%;top:max(18px,calc(var(--sat,0px) + 14px));transform:translateX(-50%);width:min(86vw,560px);display:flex;flex-direction:column;align-items:center;gap:2px}
#pursuitUi .pm{font-size:16px;letter-spacing:.04em;text-align:center;opacity:0;transform:translateY(-8px);max-height:0;overflow:hidden;transition:opacity .8s ease,transform .8s ease,max-height .8s ease}
#pursuitUi .pm.in{opacity:.95;transform:none;max-height:6em}
#pursuitUi .pRead{position:absolute;left:max(18px,var(--sal,0px));top:max(18px,calc(var(--sat,0px) + 14px));display:grid;grid-template-columns:auto auto;gap:2px 12px;align-items:baseline;opacity:0;transition:opacity .6s;font-variant-numeric:tabular-nums}
#pursuitUi .pRead.on{opacity:.8}
#pursuitUi .pRead span{font-size:10px;letter-spacing:.2em;text-transform:uppercase;opacity:.7}
#pursuitUi .pRead b{font-size:20px;font-weight:300;letter-spacing:.06em;text-align:right}
@keyframes pursuitEnd{0%,100%{opacity:.8}50%{opacity:1}}
#pursuitUi .pRead.end{animation:pursuitEnd 1s ease-in-out 2}
#pursuitUi .pCard{position:absolute;left:50%;top:max(22%,calc(var(--sat,0px) + 70px));transform:translate(-50%,-6px);text-align:center;opacity:0;transition:opacity 1s ease,transform 1s ease;width:min(86vw,420px)}
#pursuitUi .pCard.on{opacity:1;transform:translate(-50%,0)}
#pursuitUi .pCard .pTitle{font-size:15px;letter-spacing:.05em;opacity:.9}
#pursuitUi .pCard .pBig{font-size:46px;font-weight:200;letter-spacing:.08em;margin:6px 0 2px;font-variant-numeric:tabular-nums}
#pursuitUi .pCard .pLine{font-size:14px;letter-spacing:.04em;opacity:.85;margin-top:3px}
#pursuitUi .pCard .pNew{color:#bff6c9;opacity:1}
@media (max-height:480px){#pursuitUi .pCard{top:max(16%,calc(var(--sat,0px) + 54px))}#pursuitUi .pCard .pBig{font-size:34px}}`);
  ui = document.createElement('div'); ui.id = 'pursuitUi'; ui.hidden = true;
  ui.innerHTML = '<div class="pMsgs"></div><div class="pRead"><span></span><b class="pT">00:00.0</b><span></span><b class="pD"></b></div><div class="pCard"></div>';
  document.body.appendChild(ui);
  uiMsgs = ui.querySelector('.pMsgs'); uiRead = ui.querySelector('.pRead'); uiT = ui.querySelector('.pT'); uiD = ui.querySelector('.pD'); uiCard = ui.querySelector('.pCard');
}
/** one line on the chase's own message stack (the normal one is hidden with the rest of the HUD) */
function say(text, ms) {
  while (uiMsgs.children.length > 2) uiMsgs.firstChild.remove();
  const m = document.createElement('div'); m.className = 'pm'; m.textContent = text; uiMsgs.appendChild(m);
  requestAnimationFrame(() => requestAnimationFrame(() => m.classList.add('in')));
  setTimeout(() => { m.classList.remove('in'); setTimeout(() => m.remove(), 1000); }, ms);
}
/** the chase begins: hide the HUD but the throttle and dive controls (the touch joystick and lever, or the keyboard thrust lever on the speed ruler) */
function hudOn() {
  const lab = uiRead.querySelectorAll('span'); lab[0].textContent = t('Time'); lab[1].textContent = t('Distance');
  uiMsgs.textContent = ''; uiCard.classList.remove('on'); uiCard.textContent = ''; uiRead.classList.remove('on', 'end'); uiT.textContent = fmtClock(0); uiD.textContent = fmtDist(0); S.hud = 0; S.shownT = -1; S.shownD = -1;
  ui.hidden = false;
  G.miniHud.enter('pursuit', { keep: ['#pursuitUi', G.input.touchUI ? '#touchui' : '#speedGauge'], abortOnHide: true, onAbort: () => { if (S.phase !== 'idle' || S.hud > 0) cancel(); } });
}
/** back to the normal HUD (every way out: end, cancel, sub swap, page hide) */
function hudOff() {
  S.hud = 0; ui.hidden = true; uiMsgs.textContent = ''; uiCard.classList.remove('on'); uiRead.classList.remove('on', 'end');
  G.miniHud.leave('pursuit');
}
const ENDINGS = ['It slipped into the blue.', 'It melted into the deep.', 'The sea took it back.'];
/** the end of a chase: a calm card with how it ended, the time and the distance (and the record); the HUD returns when it has faded */
function announce({ score, dist, kind, rank, prev }) {
  const add = (cls, txt) => { const e = document.createElement('div'); e.className = cls; e.textContent = txt; uiCard.appendChild(e); };
  const fresh = rank === 1 && score > prev;
  uiCard.textContent = '';
  add('pTitle', kind === 'idle' ? t('You let it go.') : t(ENDINGS[Math.floor(Math.random() * ENDINGS.length)]));
  add('pBig', fmtClock(score));
  add('pLine', t('Distance {dist}', { dist: fmtDist(dist) }));
  if (fresh) add('pLine pNew', t('New record!')); else if (best()) add('pLine', t('Personal best: {time}', { time: fmtScore(best().score) }));
  uiCard.classList.add('on'); S.hud = CFG.cardTime;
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
  hudOn();
  say(t('It is about to bolt - swim after it and stay on its tail for as long as you can.'), (CFG.intro - 1) * 1000);   // gone before "Ready?"
  tone(523.25, 0, 0.9, 0.05); tone(659.25, 0.16, 0.9, 0.05);
}
/** release the sub and the controls (every way out of the held intro, and "Go!") */
function unhold() { const sub = G.sub; sub.pinned = false; G.input.lever = 0; S.pn = 0; }
/** "Go!": the fish bolts, the clock and the distance start */
function go() {
  const f = S.fish;
  unhold(); f.tau = 0; f.v = Math.max(f.v, 2);
  S.phase = 'run'; S.tau = 0; S.subDist = 0; S.far = 0; S.farSince = 0; S.idle = 0; S.idleSince = 0; S.shown = -1;
  uiRead.classList.remove('end'); uiRead.classList.add('on'); S.shownT = S.shownD = -1;
  say(t('Go!'), 1800); tone(1046.5, 0, 0.5, 0.05);
}
/** stop without a score (sub swapped, a panel opened ...): the fish just swims on and fades */
function cancel() {
  if (holding()) { unhold(); S.phase = 'fade'; S.fade = 0; } else if (S.phase === 'run') { S.phase = 'fade'; S.fade = 0; }
  S.pend = null; follower.reset(); hudOff();
}
async function finish(kind, score) {
  S.phase = 'fade'; S.fade = 0; S.cool = CFG.cooldown; S.calm = true; follower.reset(); S.result = { kind, score, dist: S.subDist };
  // the end: the fish slows away, the final time pulses twice (two soft tones), then the result messages
  uiT.textContent = fmtClock(score); uiRead.classList.remove('end'); void uiRead.offsetWidth; uiRead.classList.add('end');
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
  S.tm += dt;
  if (S.phase === 'intro') { if (S.tm >= CFG.intro) { S.phase = 'ready'; S.tm = 0; S.pn = 0; say(t('Ready?'), CFG.ready * 1000 + 600); } }
  else if (S.phase === 'ready') { if (S.tm >= CFG.ready) { S.phase = 'count'; S.tm = 0; pulses(3, CFG.quick); } }
  else if (S.tm >= CFG.quick * 3 + 0.15) return go();   // three quick pulses, then the bolt
  tickPulses(dt); hover(dt, sub, S.fish, e);
}
const idleFollow = (sub, f) => {   // is the sub heading for the fish at a useful (ground) speed?
  const dx = f.x - sub.pos.x, dy = f.y - sub.pos.y, dz = f.z - sub.pos.z, d = Math.hypot(dx, dy, dz) || 1, vs = sub.gspeed, v = sub.gvel;
  return vs > 2 && (v.x * dx + v.y * dy + v.z * dz) / (vs * d) >= 0.5;
};

function update(dt, g) {
  dt = Math.min(dt, 0.1);
  const sub = g.sub;
  if (S.pend) tickPending(dt);
  if (S.hud > 0 && (S.hud -= dt) <= 0) hudOff();   // the result card has been on long enough
  if (S.phase !== 'idle' && !ui.hidden && panelOpen()) cancel();   // (the panels are hidden with the HUD: a key that opens one ends the chase)
  if (S.phase === 'idle') {
    S.cool = Math.max(0, S.cool - dt);
    if (S.cool > 0 || !started() || panelOpen() || g.detached || sub.pinned || sub.calm) { follower.reset(); return; }   // (no chase starts while the mini sub is out or another game holds the sub)
    const hit = follower.update(dt, sub, g.pelagic.schools);
    if (hit) start(hit);
    return;
  }
  const fish = S.fish, e = env();
  if (holding()) return hold(dt, sub, e);
  if (S.phase === 'run') {
    const dx = fish.x - sub.pos.x, dy = fish.y - sub.pos.y, dz = fish.z - sub.pos.z, d = Math.hypot(dx, dy, dz);
    e.pressure = smooth(45, 12, d);
    S.tau += dt; S.subDist += sub.gspeed * dt;   // over the ground (a current carries the sub too)
    if (d > CFG.loseDist) { if (!S.far) S.farSince = S.tau; S.far += dt; } else S.far = 0;
    if (idleFollow(sub, fish)) S.idle = 0; else { if (!S.idle) S.idleSince = S.tau; S.idle += dt; }
    const tk = Math.floor(S.tau * 10), dm = Math.floor(S.subDist);
    if (tk !== S.shownT) { S.shownT = tk; uiT.textContent = fmtClock(S.tau); }
    if (dm !== S.shownD) { S.shownD = dm; uiD.textContent = fmtDist(S.subDist); }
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
    g.pursuit = { S, CFG, FOLLOW, PLAN, Flee, Follower, follower, start, go, cancel, finish, update, captureView: () => captureView(G), qualifies, get body() { return body; } };
    window.__pursuit = g.pursuit;
  },
  update,
};
