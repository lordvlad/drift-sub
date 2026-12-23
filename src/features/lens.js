/**
 * The lens at the waterline.
 *
 * - Meniscus: while the camera is within +-0.25 m of the local waterline, a thin soft line crosses the image where the water meets the lens
 *   (always level with the real horizon, so it tilts with the camera's roll; a camera looking straight up or down has none).
 * - Droplets: when the camera comes out of the water (and when a splash lands close to it) a few dozen drops cling to the lens and fade out over ~1.5 s,
 *   the big ones sliding down a little. Every drop shows the picture upside down and wide, like a real drop does (drawImage of the 3D canvas, clipped to the drop).
 * - Both are 2D canvas drawing: live on an overlay canvas (`#lensFx`, between the 3D view and the HUD, so it shows in the chase and the viewfinder view),
 *   and baked into snapshots the way the lens cracks are (`lensSnap` when the picture is taken, `drawLens` in developSnapshot, main.js).
 * Debug: `__game.lens.trigger(level)`; setting surface.droplets (x, 0 = none).
 */
import { sea } from '../sea.js';
import { shared } from '../materials.js';
import { registerSetting } from '../settings.js';
import { bus } from '../bus.js';
import { camWater, BAND } from '../medium.js';
import { mulberry32 } from '../noise.js';

let KD = 1;   // how many drops (surface.droplets)
registerSetting({ id: 'surface.droplets', group: 'Surface', label: 'Lens droplets after surfacing (x of the default; 0 = none)', type: 'number', min: 0, max: 2, step: 0.1, value: 1, apply: (v) => { KD = v; } });

const FADE = 1.5, TAU = Math.PI * 2, KR = 0.65, SY = 1.12;   // s for the droplets to dry; the drop's view is minified by KR (and flipped); drops are a little taller than wide
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------- the drops: a fixed pattern (the same ones in the live view and in the photo) ----------
const R = mulberry32(777);
const ND = 44, NM = 70;
const DX = new Float32Array(ND), DY = new Float32Array(ND), DR = new Float32Array(ND), DT = new Float32Array(ND);   // x, y (0..1), radius (share of the short side), threshold (0..1)
for (let i = 0; i < ND; i++) { DX[i] = R(); DY[i] = R(); DR[i] = 0.007 + 0.03 * Math.pow(R(), 2.2); DT[i] = R(); }
const MX = new Float32Array(NM), MY = new Float32Array(NM), MR = new Float32Array(NM), MT = new Float32Array(NM);   // fine mist: no refraction
for (let i = 0; i < NM; i++) { MX[i] = R(); MY[i] = R(); MR[i] = 0.0015 + 0.003 * R(); MT[i] = R(); }

// ---------- state ----------
let wet = 0, dose = 0, under = true, primed = false;
const MEN = { on: false, nx: 0, ny: 1, d: 0, a: 0 };

/** the meniscus line for a camera: the waterline's height under it and the screen direction of "up" */
function meniscusOf(cam, out) {
  const p = cam.position, q = cam.quaternion, x = q.x, y = q.y, z = q.z, w = q.w;
  const d = p.y - sea.waterline(p.x, p.z), ry = 2 * (x * y + w * z), uy = 1 - 2 * (x * x + z * z), ln = Math.hypot(ry, uy);
  out.d = d; out.nx = ry / (ln || 1); out.ny = uy / (ln || 1);
  out.a = (1 - sstep(BAND * 0.7, BAND * 1.08, Math.abs(d))) * sstep(0.12, 0.35, ln);
  out.on = out.a > 0.003;
  return out;
}

// ---------- drawing ----------
const grads = new WeakMap();
function gradsOf(ctx) {
  let g = grads.get(ctx);
  if (!g) {
    const rim = ctx.createRadialGradient(0, 0, 0.6, 0, 0, 1); rim.addColorStop(0, 'rgba(0,25,40,0)'); rim.addColorStop(1, 'rgba(0,25,40,0.3)');
    const top = ctx.createLinearGradient(0, -1, 0, 0.3); top.addColorStop(0, 'rgba(0,25,40,0.45)'); top.addColorStop(1, 'rgba(0,25,40,0)');   // the upper edge of a drop is dark
    const hl = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); hl.addColorStop(0, 'rgba(255,255,255,0.9)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
    const low = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); low.addColorStop(0, 'rgba(235,250,255,0.55)'); low.addColorStop(1, 'rgba(235,250,255,0)');
    g = { rim, top, hl, low }; grads.set(ctx, g);
  }
  return g;
}

function drawDrop(ctx, g, src, sw, sh, w, h, cx, cy, rad, a) {
  ctx.save(); ctx.globalAlpha = a;
  if (src) {   // the picture seen through the drop: flipped, minified
    ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, rad, rad * SY, 0, 0, TAU); ctx.clip();
    const Rr = rad * SY / KR; ctx.setTransform(-KR, 0, 0, -KR, cx * (1 + KR), cy * (1 + KR));
    ctx.drawImage(src, (cx - Rr) * sw / w, (cy - Rr) * sh / h, 2 * Rr * sw / w, 2 * Rr * sh / h, cx - Rr, cy - Rr, 2 * Rr, 2 * Rr);
    ctx.restore();
  }
  ctx.translate(cx, cy); ctx.scale(rad, rad * SY);
  ctx.fillStyle = g.rim; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill();
  ctx.fillStyle = g.top; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill();
  ctx.save(); ctx.translate(0.32, 0.5); ctx.scale(0.55, 0.3); ctx.fillStyle = g.low; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill(); ctx.restore();   // light gathered at the low side
  ctx.save(); ctx.translate(-0.34, -0.4); ctx.rotate(-0.7); ctx.scale(0.3, 0.17); ctx.fillStyle = g.hl; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.fill(); ctx.restore();   // the window highlight
  ctx.lineWidth = 0.05; ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.beginPath(); ctx.arc(0, 0, 0.97, 0, TAU); ctx.stroke();
  ctx.restore();
}

function drawDrops(ctx, w, h, level, slide, src) {
  const unit = Math.min(w, h), g = gradsOf(ctx), sw = src ? src.width : 0, sh = src ? src.height : 0;
  ctx.fillStyle = 'rgb(215,238,246)';
  for (let i = 0; i < NM; i++) {   // mist
    const a = clamp((level - MT[i]) / 0.15, 0, 1); if (a <= 0) continue;
    ctx.globalAlpha = a * 0.3; ctx.beginPath(); ctx.arc(MX[i] * w, MY[i] * h, MR[i] * unit, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < ND; i++) {
    const a = clamp((level - DT[i]) / 0.15, 0, 1); if (a <= 0) continue;
    const rad = DR[i] * unit * (0.75 + 0.25 * a), cy = DY[i] * h + slide * DR[i] * unit * 5;   // the big ones run down as they go
    if (rad < 3.2 || !src) { ctx.save(); ctx.globalAlpha = a * 0.55; ctx.fillStyle = 'rgb(225,244,250)'; ctx.beginPath(); ctx.arc(DX[i] * w, cy, Math.max(rad, 1), 0, TAU); ctx.fill(); ctx.restore(); continue; }
    drawDrop(ctx, g, src, sw, sh, w, h, DX[i] * w, cy, rad, a);
  }
}

function drawMeniscus(ctx, w, h, m, t) {
  const sc = Math.min(w, h) / 1080 + 0.0001, hx = Math.abs(m.nx) * w / 2 + Math.abs(m.ny) * h / 2, s = -(m.d / BAND) * hx;
  const tx = -m.ny, ty = m.nx, L = Math.hypot(w, h) / 2 + 20, N = 48, cx = w / 2, cy = h / 2;
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const [dy, lw, col] of [[0, 18, 'rgba(190,235,250,0.07)'], [0, 6, 'rgba(200,240,252,0.13)'], [3, 2, 'rgba(0,30,50,0.18)'], [0, 1.6, 'rgba(240,252,255,0.6)']]) {
    ctx.beginPath(); ctx.lineWidth = Math.max(1, lw * sc); ctx.strokeStyle = col; ctx.globalAlpha = m.a;
    for (let k = 0; k <= N; k++) {
      const u = (k / N * 2 - 1) * L, rip = (Math.sin(u * 0.013 + t * 1.7) + 0.5 * Math.sin(u * 0.031 - t * 2.3)) * 2.2 * sc, off = s + rip - dy * sc;
      const px = cx + m.nx * off + tx * u, py = cy - (m.ny * off + ty * u);
      if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** whether drawLens would draw anything for the lens state `s` (from lensSnap; null: none) */
export const hasLens = (s) => !!s && (s.level > 0.003 || s.men.on);

/** draws the lens effects of `s` (from lensSnap, or the live state) onto ctx (w x h px); src = the canvas the drops refract (omit: plain drops) */
export function drawLens(ctx, w, h, s, src) {
  if (s.level > 0.003) drawDrops(ctx, w, h, s.level, s.slide, src);
  if (s.men.on) drawMeniscus(ctx, w, h, s.men, shared.uTime.value);
}

/** the lens state for a picture taken by `cam` right now (a snapshot object, kept until developSnapshot bakes it) */
export function lensSnap(cam) {
  const m = meniscusOf(cam, { on: false, nx: 0, ny: 1, d: 0, a: 0 });
  return { level: wet * KD, slide: dose - wet, men: m };
}

// ---------- live ----------
let cv = null, cx = null, gl = null, queued = false, drawn = false, cw = 0, ch = 0;
const LIVE = { level: 0, slide: 0, men: MEN };

function liveDraw() {
  queued = false;
  if (cw !== innerWidth || ch !== innerHeight) { cw = cv.width = innerWidth; ch = cv.height = innerHeight; }
  cx.clearRect(0, 0, cw, ch);
  LIVE.level = wet * KD; LIVE.slide = dose - wet;
  const any = LIVE.level > 0.003 || MEN.on;
  if (any) { drawLens(cx, cw, ch, LIVE, LIVE.level > 0.003 ? gl : null); cv.style.display = 'block'; drawn = true; }
  else if (drawn) { cv.style.display = 'none'; drawn = false; }
}

function update(dt, game) {
  const w = camWater(game);
  if (!primed) { primed = true; under = w > 0.5; }
  if (w > 0.9) under = true;
  else if (under && w < 0.3) { under = false; if (KD > 0) { wet = dose = 1; } }   // came out of the water: the lens is wet
  if (w > 0.5) wet = Math.max(0, wet - dt / 0.25);   // under water they wash off
  else wet = Math.max(0, wet - dt / FADE);
  if (wet === 0) dose = 0;
  meniscusOf(game.camera, MEN);
  if ((wet > 0.003 || MEN.on || drawn) && !queued) { queued = true; requestAnimationFrame(liveDraw); }   // after this frame's render, so the drops can show the picture
}

function onSplash(e) {   // spray from a splash close to a camera that is out of the water
  if (!G || KD <= 0 || e.slap || camWater(G) > 0.5) return;   // (e.slap: a wave slapping the hull, audio only)
  const c = G.camera.position, d = Math.hypot(c.x - e.x, c.y - (e.y ?? 0), c.z - e.z), v = clamp((e.power || 0) * (1 - d / 18) * 1.4, 0, 1);
  if (v > wet) { wet = dose = v; }
}

let G = null;
export default {
  name: 'lens',
  init(game) {
    G = game; gl = game.renderer.domElement;
    cv = document.createElement('canvas'); cv.id = 'lensFx'; cx = cv.getContext('2d');
    cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:3;display:none';
    gl.after(cv);
    bus.on('splash', onSplash);
    game.lens = { trigger(v = 1) { wet = dose = v; }, get wet() { return wet; }, men: MEN, canvas: cv, snap: lensSnap, draw: drawLens, update: (dt) => update(dt, G) };
  },
  update,
};
