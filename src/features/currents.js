/**
 * Ocean currents, the game side (the water velocity field is src/currents.js, `field.currents`; the physics is in sub.js `_flow`, animals in src/drift.js, particles in features/current-fx.js).
 * This feature owns what the player learns about currents:
 *   - Discovery: while the active sub is inside a current (|flow| > 0.08 m/s at the hull) a 1 Hz scan finds the ribbon's centreline, follows it 450 m along and against the flow (40 m steps, until
 *     the flow stops: shallow water, the ribbon ends) and marks the 64 m cells within 85% of the ribbon's half-width around every step in a CurrentStore (src/currents-store.js). The store is
 *     per seed, kept in localStorage `drift-currents-<seed>` (only for a kept world), written in batches (5 s, and on pagehide) and is on the sync allow list. Only discovered currents
 *     show on the minimap (navigation kit) and in the Full map; the first discovery per seed brings a calm message.
 *   - HUD: a quiet arrow and speed in knots above the speed ruler while the hull is carried (the ruler itself keeps the speed through the water).
 *   - Debug: setting group 'Currents' (strength, widths, depths, animals; the teleport action lives here) and `__game.currents`:
 *       at(x, y, z, out), flow(x, z, out), discovered(x, z), nearest(x, z, maxR), clear(), store, scan(), flush(), stats(), centre(), field, drift (the animal carry helper)
 * Drawing helpers for the maps (shading per 16 m cell, chevrons per group) are `paintCells` and `chevrons` below, used by map-render.js and nav-hud.js.
 */
import { bus } from '../bus.js';
import { registerSetting } from '../settings.js';
import { addStyle } from '../ui.js';
import { t, locale } from '../i18n.js';
import { headingOf } from '../nav.js';
import { CurrentStore, CELL } from '../currents-store.js';
import { drift } from '../drift.js';

const REVEAL = { inside: 0.08, along: 450, step: 40, frac: 0.85, scanMs: 1000, minMove: 20, flushMs: 5000 };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const KN = 1.94384;

let G = null, cu = null, store = null, key = '', kept = false, flushTimer = 0, scanT = 0, lastX = 1e9, lastZ = 1e9, hudEl = null, hudArr = null, hudTxt = null, hudOn = false, hudT = 0, hudS = '', hudRot = -999, told = false;
const o1 = { cx: 0, cz: 0, dx: 0, dz: 0, V: 0, hw: 0, mask: 0, speed: 0, k: 0, ok: false }, o2 = { cx: 0, cz: 0, dx: 0, dz: 0, V: 0, hw: 0, mask: 0, speed: 0, k: 0, ok: false }, fo = { x: 0, z: 0, speed: 0 };
let nf1 = null;

// ---- storage ----
function save() {
  clearTimeout(flushTimer); flushTimer = 0;
  if (!kept || !store.dirty) return;
  store.dirty = false;
  try { const s = store.encode(); if (s) localStorage.setItem(key, s); else localStorage.removeItem(key); } catch { /* storage full: the memory copy still serves this session */ }
}
const soon = () => { if (!flushTimer && kept) flushTimer = setTimeout(save, REVEAL.flushMs); };

// ---- discovery ----
/** mark the cells around a point of the centreline: every 64 m cell whose centre lies within r of (x, z), at least the cell of the point */
function markDisc(x, z, r) {
  let n = store.mark(x, z) ? 1 : 0;
  if (r > CELL * 0.5) {
    const c0 = Math.floor((x - r) / CELL), c1 = Math.floor((x + r) / CELL), d0 = Math.floor((z - r) / CELL), d1 = Math.floor((z + r) / CELL), r2 = r * r;
    for (let j = d0; j <= d1; j++) for (let i = c0; i <= c1; i++) {
      const px = (i + 0.5) * CELL, pz = (j + 0.5) * CELL;
      if ((px - x) * (px - x) + (pz - z) * (pz - z) <= r2 && store.mark(px, pz)) n++;
    }
  }
  return n;
}
/** reveal the stretch of the ribbon the point (x, z) is in; returns the number of new cells */
function reveal(x, z) {
  if (!cu.centre(x, z, o1) || !o1.ok || o1.speed < 0.05) return 0;
  const k = o1.k; let n = markDisc(o1.cx, o1.cz, o1.hw * REVEAL.frac);
  for (let dir = -1; dir <= 1; dir += 2) {   // along and against the flow
    let px = o1.cx, pz = o1.cz, dx = o1.dx * dir, dz = o1.dz * dir;
    for (let s = REVEAL.step; s <= REVEAL.along; s += REVEAL.step) {
      cu.centre(px + dx * REVEAL.step, pz + dz * REVEAL.step, o2, k);   // (the same level line: the foot point of a step along the tangent)
      if (!o2.ok || o2.speed < 0.05) break;   // the current ends (or runs into shallow water): the stretch stops here
      n += markDisc(o2.cx, o2.cz, o2.hw * REVEAL.frac);
      dx = o2.dx * dir; dz = o2.dz * dir; px = o2.cx; pz = o2.cz;
    }
  }
  return n;
}
function scan() {
  if (!cu || !G) return;
  const a = G.active; if (!a || a.pinned) return;
  if (a.current < REVEAL.inside) return;
  if (Math.hypot(a.pos.x - lastX, a.pos.z - lastZ) < REVEAL.minMove && store.cells > 0 && store.has(a.pos.x, a.pos.z)) return;   // standing in a stretch that is known
  lastX = a.pos.x; lastZ = a.pos.z;
  const first = store.cells === 0;
  if (reveal(a.pos.x, a.pos.z) > 0) {
    soon(); bus.emit('currents');
    if (first && !told) { told = true; G.say('You are caught in a current. Let it carry you.', 6000); }
  }
}

// ---- map drawing helpers ----
const RGB_SLOW = [125, 232, 255], RGB_FAST = [255, 232, 140];
/**
 * Shade the discovered cells of a rectangle: calls `fn(i, j, r, g, b, a)` for every `step` m cell (i, j = cell indices in the unbounded frame, step m wide) that lies in a discovered 64 m cell
 * and has a flow above 0.03 m/s; alpha follows the speed. `flow` is the reused record of field.currents.flow. Returns the number of cells reported.
 */
export function paintCells(x0, z0, x1, z1, step, fn) {
  if (!store || !store.cells) return 0;
  let n = 0;
  const per = Math.max(1, Math.round(CELL / step)), j0 = Math.floor(z0 / CELL), j1 = Math.floor((z1 - 1e-6) / CELL), i0 = Math.floor(x0 / CELL), i1 = Math.floor((x1 - 1e-6) / CELL);
  for (let J = j0; J <= j1; J++) for (let I = i0; I <= i1; I++) {   // per 64 m cell of the store: only discovered ones are walked at `step` resolution
    if (!store.has((I + 0.5) * CELL, (J + 0.5) * CELL)) continue;
    for (let jj = 0; jj < per; jj++) for (let ii = 0; ii < per; ii++) {
      const i = I * per + ii, j = J * per + jj, x = (i + 0.5) * step, z = (j + 0.5) * step;
      if (x < x0 || x >= x1 || z < z0 || z >= z1) continue;
      cu.flow(x, z, fo);
      if (fo.speed < 0.03) continue;
      const f = clamp((fo.speed - 0.3) / 2.2, 0, 1), a = clamp(fo.speed / 0.35, 0, 1) * (0.3 + 0.4 * f);
      fn(i, j, RGB_SLOW[0] + (RGB_FAST[0] - RGB_SLOW[0]) * f, RGB_SLOW[1] + (RGB_FAST[1] - RGB_SLOW[1]) * f, RGB_SLOW[2] + (RGB_FAST[2] - RGB_SLOW[2]) * f, a); n++;
    }
  }
  return n;
}
const CC = { cx: 0, cz: 0, dx: 0, dz: 0, V: 0, hw: 0, mask: 0, speed: 0, k: 0, ok: false };
/**
 * Chevron positions: one candidate per `group` m square (aligned to the world grid) inside the rectangle whose chunk has discovered cells: the foot of the group centre on the nearest
 * ribbon centreline, kept when it lies inside the group, is discovered and flows above 0.12 m/s. `fn(x, z, dx, dz, speed)` gets the centreline point and the unit flow direction.
 */
export function chevrons(x0, z0, x1, z1, group, fn) {
  if (!store || !store.cells) return 0;
  let n = 0;
  const i0 = Math.floor(x0 / group), i1 = Math.floor(x1 / group), j0 = Math.floor(z0 / group), j1 = Math.floor(z1 / group);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const gx = (i + 0.5) * group, gz = (j + 0.5) * group;
    if (!store.near(gx, gz)) continue;
    cu.centre(gx, gz, CC);
    if (!CC.ok || CC.speed < 0.12 || Math.abs(CC.cx - gx) > group / 2 || Math.abs(CC.cz - gz) > group / 2 || !store.has(CC.cx, CC.cz)) continue;
    fn(CC.cx, CC.cz, CC.dx, CC.dz, CC.speed); n++;
  }
  return n;
}
/** compass bearing of the flow at (x, z) in degrees, or NaN when nothing flows there (what the map cursor shows) */
export function flowAt(x, z, out) {
  if (!cu) { out.speed = 0; return NaN; }
  cu.flow(x, z, out); if (out.speed < 0.05) return NaN;
  return headingOf(out.x, out.z);
}
export const currentsApi = () => G && G.currents;

// ---- HUD: arrow + speed above the speed ruler ----
addStyle(`#sgCur{position:absolute;left:0;top:-34px;display:flex;align-items:center;gap:7px;color:#dff6ff;font-size:13px;font-weight:600;letter-spacing:.04em;white-space:nowrap;opacity:0;transition:opacity .8s ease;pointer-events:none}
#sgCur.on{opacity:.82}#sgCur svg{width:20px;height:20px;fill:#9fe8ff;stroke:#04141f;stroke-width:1.2;stroke-linejoin:round;filter:drop-shadow(0 1px 3px #0008);transition:transform .3s linear}
#sgCur[hidden]{display:none}`);
function hudInit() {
  const host = document.getElementById('speedGauge'); if (!host) return;
  hudEl = document.createElement('div'); hudEl.id = 'sgCur'; hudEl.hidden = true;
  hudEl.innerHTML = '<svg viewBox="-12 -12 24 24" aria-hidden="true"><path d="M0-10L7 8 0 4-7 8z"/></svg><span></span>';
  hudArr = hudEl.firstChild; hudTxt = hudEl.lastChild; host.appendChild(hudEl);
}
function hudUpdate(dt) {
  if (!hudEl) return;
  hudT += dt; if (hudT < 0.125) return; hudT = 0;
  const a = G.active, on = a.current > (hudOn ? 0.05 : 0.08);
  if (on !== hudOn) { hudOn = on; if (on) hudEl.hidden = false; hudEl.classList.toggle('on', on); if (!on) setTimeout(() => { if (!hudOn) hudEl.hidden = true; }, 900); }
  if (!on) return;
  const num = (nf1 ||= new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })).format(a.current * KN), s = t('{v} kn', { v: num });
  if (s !== hudS) { hudS = s; hudTxt.textContent = s; hudEl.title = t('The water around you flows at {v} kn', { v: num }); }
  const rel = Math.round(((headingOf(a.flow.x, a.flow.z) - headingOf(a.fwd.x, a.fwd.z) + 540) % 360 - 180) / 4) * 4;   // the way the water goes, seen from the nose (up = with the heading)
  if (rel !== hudRot) { hudRot = rel; hudArr.style.transform = 'rotate(' + rel + 'deg)'; }
}

export default {
  name: 'currents',
  init(game) {
    G = game; cu = game.field.currents; store = new CurrentStore();
    if (!cu) return;
    key = 'drift-currents-' + game.field.seed; kept = !!game.worldKept;
    if (kept) { try { const s = localStorage.getItem(key); if (s) store.decode(s); } catch { /* none */ } }
    store.dirty = false; told = store.cells > 0;
    hudInit();
    game.currents = {
      /** water velocity at (x, y, z): out.x / out.y / out.z m/s, out.speed (horizontal), out.k, out.t (0 centre .. 1 edge), out.mask (depth mask) */
      at: (x, y, z, out) => cu.at(x, y, z, out),
      /** the horizontal field at (x, z) (no vertical profile) */
      flow: (x, z, out) => cu.flow(x, z, out),
      /** has the player discovered the current at (x, z) */
      discovered: (x, z) => store.has(x, z),
      /** the strongest flowing centreline within maxR (default 3 km): { x, z, speed, dx, dz, k } (reused) or null */
      nearest: (x, z, maxR = 3000) => cu.nearest(x, z, maxR),
      /** forget every discovered current of this seed (the currents themselves stay: they are the sea) */
      clear() { store.clear(); store.dirty = true; told = false; lastX = lastZ = 1e9; if (kept) { try { localStorage.removeItem(key); } catch { /* none */ } } store.dirty = false; bus.emit('currents'); },
      centre: (x, z, out, k) => cu.centre(x, z, out, k),
      store, scan, flush: save, field: cu, drift,
      stats: () => ({ cells: store.cells, chunks: store.size, bytes: store.encode().length, full: store.full, key }),
    };
    registerSetting({ id: 'currents.goto', group: 'Currents', label: 'Teleport to the nearest current (strongest flowing ribbon within 3 km, onto its centreline, 15 m deep)', type: 'action', button: 'Go', run: () => {
      const s = game.sub, r = cu.nearest(s.pos.x, s.pos.z, 3000);
      if (!r) { game.toast('no current within 3 km'); return; }
      const sim = window.__sim; const x = r.x, z = r.z, dx = r.dx, dz = r.dz, sp = r.speed;
      if (sim && sim.gotoXZ) sim.gotoXZ(x, z, -15); else s.pos.set(x, -15, z);
      s.yaw = Math.atan2(dx, dz); s.pitch = 0; s.vel.set(0, 0, 0); s.throttle = 0;
      game.toast(`teleported into a current (${sp.toFixed(1)} m/s)`);
    } });
    addEventListener('pagehide', save);
    addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  },
  update(dt) {
    if (!cu) return;
    scanT += dt * 1000;
    if (scanT >= REVEAL.scanMs) { scanT = 0; scan(); }
    hudUpdate(dt);
  },
};
