/**
 * Navigation HUD (the Navigation shop item, fleet.js `nav`; the model is src/nav.js) and the minimap that the Sonar shares (equipment-hud.js Sonar).
 * Each part is hidden on the title screen, while a panel is open and in the camera view.
 *   - round minimap, top left, ALWAYS sub up: the arrow is fixed pointing up, the map and the N marker on the rim turn. What it shows depends on the gear:
 *       Navigation: discovered cells of game.seamap (colour by kind and depth), landmarks, buoys, target, the track of the last ten minutes (nav.js trackAt), the N marker on the
 *         rim and the position (latitude / longitude, monospace, no frame) right under the circle. A third, smaller and dimmer line under it is the sea surface temperature of the sub's place (climate.js `temp`, whole degrees, "27 °C"; written only when the rounded number changes). The terrain canvas is redrawn at 4 Hz and only turned by CSS in between.
 *       Sonar: the echoes of the automatic ping (animals as dots sized by the animal, places as gold diamonds; dots light up as the ping ring passes and fade), the ping ring
 *         and a dim arc around the rim that fills clockwise from the top while the next ping charges. Sonar alone has no terrain, no N marker and no position.
 *       Both: everything on the same circle. Neither: nothing.
 *     Gestures: a single tap toggles the bearing rail (nav.js setRail; the rail itself is drawn by equipment-hud.js), a double tap or double click opens the Full map (`game.openMap()`,
 *     only with the Full map item; Alt shows the badge 8 on the circle then). Resize: touch hold (0.4 s) then drag left / right, drag the rim handle (desktop, resize cursor),
 *     or focus the minimap and press + / - (arrow keys work too). 64..180 px, persisted in 'drift-nav-size', default 120 (104 on narrow or low screens); it is also kept clear of the top bar
 *     and of the touch levers. The size is published as the CSS variable --nm on the root element; `game.navHud.box` covers circle and position text.
 *   - target chip above the dock: arrow to the relative bearing, name, position, bearing, distance and depth difference, (x) clears. Fades after 6 s unless the
 *     target is within 150 m or was just set.
 *   - in-world marker: a DOM diamond with name and distance projected from the camera, fades in below 800 m (beacons below 400 m).
 *   - arrival: within CFG.arrive metres of the target a calm message, and the target is cleared.
 *   - beacon button in the dock (B, Navigation owned): drops a beacon at the active sub; a long press picks up the nearest beacon within 60 m.
 *   - the bearing rail (heading, ticks, letters, target and buoy diamonds) is not drawn here: it shares the top-centre arc with the hydrophone (equipment-hud.js HydrophoneHud),
 *     fed by `wps` (below).
 * Debug: `__game.navHud` = { wps, nav (the nav.js target / beacon functions), own, vis, sonar, mapS, box, redraw(), size(v), tap(), update(dt) (timing / allocation checks) }.
 * The world is round (world-size.js): targets, buoys, landmarks and seamap tiles are canonical; every `wps` entry keeps them in x, z and the copy nearest the sub in fx, fz (what the minimap, the chip
 * markers and the rail use); bearings and distances take the short way round; positions read as nav.js labels (latitude folds over the poles). No per-frame allocations except the style strings of moving DOM elements.
 */
import { addStyle, registerIcons } from '../ui.js';
import { ib } from '../icons.js';
import { t } from '../i18n.js';
import { registerSetting } from '../settings.js';
import { railOn, setRail, getTarget, setTarget, clearTarget, getBeacons, addBeacon, removeBeacon, MAX, beaconCap, setBeaconCap, bearing, dist, headingOf, angleDiff, fmtPos, fmtBearing, fmtDist, fmtDepthDiff, beaconName, targetName, trackLen, trackAt } from '../nav.js';
import { frameShift, delta } from '../world-size.js';
import { TILE, CELL } from '../seamap-store.js';
import { KIND_COLOR, SONAR } from './equipment-hud.js';
import { paintCells, chevrons } from './currents.js';
import { climateAt } from '../climate.js';
import { fmtTemp } from './climate.js';

const CFG = { radius: 200, arrive: 20 };
registerSetting({ id: 'nav.radius', group: 'Misc', label: 'Minimap radius (m)', type: 'number', min: 50, max: 1000, step: 10, value: 200, apply: (v) => { CFG.radius = v; } });
registerSetting({ id: 'nav.arrive', group: 'Misc', label: 'Waypoint arrival distance (m)', type: 'number', min: 5, max: 100, step: 1, value: 20, apply: (v) => { CFG.arrive = v; } });

registerIcons({ beacon: 'M12 3l8 9-8 9-8-9z M12 11.5h.01' });

const $ = (id) => document.getElementById(id);
const PANEL = '.fpanel:not([hidden]), #donate:not([hidden])';
const TAU = Math.PI * 2, PICK_RANGE = 60, CHIP_SHOW = 6, CHIP_NEAR = 150, MAP_HZ = 0.25, TOP_HZ = 0.1, TRACK_MS = 6e5, MAX_WP = MAX + 1;
const MIN_S = 64, MAX_S = 180, HOLD_MS = 400, DBL_MS = 280, SLOP = 10, GOLD = '#ffd21f', CYAN = '#7fdcff';
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

let G, own = false, sonarOn = false, canMap = false, vis = false, mapOn = false, started = false, panelUp = false, dpr = 1, slowT = 0;
let root, bcn, wrap, mapBox, mapBtn, turn, mapCv, mc, topCv, tc, gripEl, posEl, chip, chipArr, chipName, chipPos, chipLine, world, markers = [];
let hd = 0, hx = 0, hz = -1, mapT = 0, topT = 0, uiT = 0, lastRot = -999, lastTopRot = -999, topDirty = true, chipT = 0, lastChipRot = -999;
let mapS = 120, pad = 12, rN = 8, userS = 0, wantS = -1, fontN = '700 10px sans-serif';
let posX = 1e9, posZ = 1e9, fontFam = 'sans-serif', lms = [], lmT = 0;
try { const v = +localStorage.getItem('drift-nav-size'); if (v >= MIN_S && v <= MAX_S) userS = Math.round(v); } catch {}

// ---- waypoints: the target first, then the beacons (rebuilt on nav events; distances are refreshed every frame without allocating). x, z are canonical (stored); fx, fz the copy nearest to the sub (the frame it moves in) ----
const wps = []; let wpN = 0;
function rebuild() {
  wps.length = 0; const tg = getTarget();
  if (tg) wps.push({ tg: true, id: tg.id, kind: tg.kind, name: targetName(tg), x: tg.x, z: tg.z, fx: tg.x, fz: tg.z, y: tg.y, hy: tg.y !== undefined, d: 0, brg: 0, key: -1, text: '' });
  for (const b of getBeacons()) if (!(tg && tg.kind === 'beacon' && tg.id === b.id)) wps.push({ tg: false, id: b.id, kind: 'beacon', name: beaconName(b), x: b.x, z: b.z, fx: b.x, fz: b.z, y: b.y, hy: true, d: 0, brg: 0, key: -1, text: '' });
  wpN = wps.length;
}
function refreshWps(px, pz) {
  for (let i = 0; i < wpN; i++) {
    const w = wps[i]; w.fx = w.x + frameShift(w.x, px); w.fz = w.z + frameShift(w.z, pz);
    w.d = dist(px, pz, w.x, w.z); w.brg = bearing(px, pz, w.x, w.z);   // the short way round the world
    const key = w.d < 1000 ? Math.round(w.d / 5) : 1e6 + Math.round(w.d / 50);   // the text only changes with this
    if (key !== w.key) { w.key = key; w.text = w.name + ' · ' + fmtDist(w.d); }
  }
}

// ---- minimap marker ----
function diamond(c, x, y, r, fill, alpha) {
  c.globalAlpha = alpha; c.fillStyle = fill; c.strokeStyle = 'rgba(4,20,31,.85)'; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); c.fill(); c.stroke(); c.globalAlpha = 1;
}

// ---- minimap: terrain layer (navigation; turned by CSS) ----
const HUE = [195, 222, 168, 150, 22, 6, 268, 238, 44, 122, 78], SAT = [42, 50, 55, 62, 78, 82, 30, 45, 62, 48, 38];   // KIND order of seamap-store.js: open deep reef bigreef vent magma cave trench wreck meadow mangrove
const BANDS = 8, CELL_COL = HUE.map((hu, k) => Array.from({ length: BANDS }, (_, b) => `hsl(${hu} ${SAT[k]}% ${Math.round(60 - b * 5.6)}%)`)), LAND = 'hsl(44 45% 70%)';
function drawMap(px, pz) {
  const c = mc, S = mapS, h = S / 2, R = CFG.radius, k = (h - 3) / R, cs = CELL * k + 0.7, lim = R + CELL * 1.5, sc = Math.max(0.8, S / 120);
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, S, S);
  c.strokeStyle = 'rgba(159,227,255,.16)'; c.lineWidth = 1; c.beginPath(); c.arc(h, h, (h - 3) / 2, 0, TAU); c.stroke();
  const sm = G.seamap;
  if (sm) {
    const far = (R + TILE) * (R + TILE), lim2 = lim * lim;
    for (const tl of sm.tiles.values()) {   // tiles are canonical: placed at the copy nearest the sub
      if (!tl || !tl.m) continue;
      const ox = delta(px, tl.cx * TILE), oz = delta(pz, tl.cz * TILE), tx = ox + TILE / 2, tz = oz + TILE / 2;
      if (tx * tx + tz * tz > far) continue;
      for (let n = 0; n < 16; n++) {
        if (!(tl.m & (1 << n))) continue;
        const dx = ox + ((n & 3) + 0.5) * CELL, dz = oz + ((n >> 2) + 0.5) * CELL;
        if (dx * dx + dz * dz > lim2) continue;
        const ht = tl.h[n] / 10;
        c.fillStyle = ht > 0 ? LAND : (CELL_COL[tl.k[n]] || CELL_COL[0])[Math.min(BANDS - 1, ((-ht) / 25) | 0)];
        c.fillRect(h + (dx - CELL / 2) * k, h + (dz - CELL / 2) * k, cs, cs);
      }
    }
  }
  // discovered ocean currents: shading and chevrons (only what the sub has been in)
  if (G.currents && G.currents.store.cells) {
    curR = R; curK = k; curC = c; curH = h; curPx = px; curPz = pz; curSc = sc;
    paintCells(px - lim, pz - lim, px + lim, pz + lim, CELL, curCell);
    chevrons(px - R, pz - R, px + R, pz + R, 96, curChevron);
  }
  // track of the last ten minutes
  const cut = Date.now() - TRACK_MS; c.fillStyle = 'rgba(255,210,31,.85)';
  for (let i = trackLen() - 1; i >= 0; i--) {
    trackAt(i, tp); if (tp.t < cut) break;
    const dx = tp.x - px, dz = tp.z - pz; if (dx * dx + dz * dz < R * R) c.fillRect(h + dx * k - 1, h + dz * k - 1, 2, 2);
  }
  // landmarks
  for (let i = 0; i < lms.length; i++) {
    const l = lms[i], dx = delta(px, l.x), dz = delta(pz, l.z); if (dx * dx + dz * dz > R * R) continue;   // landmarks are canonical
    const x = h + dx * k, y = h + dz * k, ty = l.type;
    if (ty === 'volcano' || ty === 'magma' || ty === 'vent') { c.fillStyle = '#ff9a4d'; c.beginPath(); c.moveTo(x, y - 4 * sc); c.lineTo(x + 3.6 * sc, y + 3 * sc); c.lineTo(x - 3.6 * sc, y + 3 * sc); c.closePath(); c.fill(); }
    else if (ty === 'wreck') { c.fillStyle = '#f2fbff'; c.fillRect(x - 2.5 * sc, y - 2 * sc, 5 * sc, 4 * sc); }
    else { c.fillStyle = '#d8f3ff'; c.beginPath(); c.arc(x, y, 2.3 * sc, 0, TAU); c.fill(); }
  }
  // the autopilot's route: the rest of it as a thin cyan line from the sub (the minimap is drawn about the sub: plain differences in the frame)
  { const ap = G.autopilot;
    if (ap && ap.active && ap.route.length > 3) {
      const P = ap.route, n = P.length >> 1; let i0 = Math.min(ap.seg + 1, n - 1);
      c.strokeStyle = 'rgba(127,220,255,.85)'; c.lineWidth = Math.max(1, 1.4 * sc); c.setLineDash([4 * sc, 3 * sc]); c.beginPath(); c.moveTo(h, h);
      for (let i = i0; i < n; i++) c.lineTo(h + (P[2 * i] - px) * k, h + (P[2 * i + 1] - pz) * k);
      c.stroke(); c.setLineDash([]);
    } }
  // beacons and the target (the target stays pinned to the rim when out of range)
  for (let i = wpN - 1; i >= 0; i--) {
    const w = wps[i], dx = w.fx - px, dz = w.fz - pz, d2 = dx * dx + dz * dz;
    if (d2 > R * R) {
      if (!w.tg) continue;
      const a = Math.atan2(dx, -dz), x = h + Math.sin(a) * (h - 6), y = h - Math.cos(a) * (h - 6);
      diamond(c, x, y, 4.5 * sc, GOLD, 1); continue;
    }
    diamond(c, h + dx * k, h + dz * k, (w.tg ? 5.5 : 4) * sc, w.tg ? GOLD : CYAN, 1);
  }
}
const tp = { x: 0, z: 0, t: 0 };
// discovered ocean currents on the minimap: the shading per 16 m cell (8 colours x 8 alphas, prebuilt) and a chevron per 96 m group along the centreline
const CUR_STYLE = []; for (let ci = 0; ci < 8; ci++) for (let ai = 0; ai < 8; ai++) { const f = ci / 7; CUR_STYLE.push(`rgba(${Math.round(125 + 130 * f)},${Math.round(232)},${Math.round(255 - 115 * f)},${((ai + 1) / 8 * 0.46).toFixed(2)})`); }
let curR = 0, curK = 1, curC = null, curH = 0, curPx = 0, curPz = 0, curSc = 1;
const curCell = (i, j, r, g, b, a) => {
  const dx = (i + 0.5) * CELL - curPx, dz = (j + 0.5) * CELL - curPz; if (dx * dx + dz * dz > curR * curR) return;
  curC.fillStyle = CUR_STYLE[Math.min(7, ((r - 125) / 130 * 7 + 0.5) | 0) * 8 + Math.min(7, (a / 0.7 * 8) | 0)];
  const x0 = Math.round(curH + (dx - CELL / 2) * curK), y0 = Math.round(curH + (dz - CELL / 2) * curK);
  curC.fillRect(x0, y0, Math.round(curH + (dx + CELL / 2) * curK) - x0, Math.round(curH + (dz + CELL / 2) * curK) - y0);   // cells meet exactly: no seams, no doubled alpha
};
const curChevron = (x, z, dx, dz, sp) => {
  const px = x - curPx, pz = z - curPz; if (px * px + pz * pz > curR * curR) return;
  const c = curC, a = Math.atan2(dx, -dz), s = curSc * (2.4 + Math.min(1.6, sp * 0.6));
  c.save(); c.translate(curH + px * curK, curH + pz * curK); c.rotate(a);
  c.beginPath(); c.moveTo(-s, s * 0.55); c.lineTo(0, -s * 0.75); c.lineTo(s, s * 0.55);
  c.lineWidth = curSc * 2.6; c.strokeStyle = 'rgba(4,20,31,.7)'; c.stroke(); c.lineWidth = curSc * 1.2; c.strokeStyle = 'rgba(236,250,255,.92)'; c.stroke(); c.restore();
};

// ---- minimap: top layer (not turned): sonar echoes and ping ring, guide rings, cooldown arc on the rim, N marker ----
function drawTop(px, pz) {
  const c = tc, S = mapS, h = S / 2, f = S / 120, fs = Math.max(0.75, f), R = CFG.radius, k = (h - 3) / R, T = S + 2 * pad, sn = G.equipment.sonar;
  c.setTransform(dpr, 0, 0, dpr, pad * dpr, pad * dpr); c.clearRect(-pad, -pad, T, T);
  if (sonarOn) {
    c.save(); c.beginPath(); c.arc(h, h, h - 1, 0, TAU); c.clip();
    if (!own) {   // no terrain to show the scale: faint rings at a third, two thirds and the ping range
      c.strokeStyle = 'rgba(159,227,255,.15)'; c.lineWidth = 1;
      for (let i = 1; i <= 2; i++) { c.beginPath(); c.arc(h, h, (h - 3) * i / 3, 0, TAU); c.stroke(); }
    }
    const clock = sn.clock, cts = sn.contacts, rng = SONAR.range, sw = SONAR.sweep, show = SONAR.show, rim = h - 3;
    for (let i = 0; i < cts.length; i++) {
      const o = cts[i], age = clock - o.born - o.d / rng * sw;
      if (age < 0 || age > show || clock > o.until) continue;
      const dx = o.x - px, dz = o.z - pz, fwd = dx * hx + dz * hz, right = -dx * hz + dz * hx;
      let x = right * k, y = -fwd * k; const m = Math.hypot(x, y); if (m > rim) { x *= rim / m; y *= rim / m; }
      const a = Math.exp(-age * 0.1) * (age < 1.2 ? 0.7 + 0.3 * Math.cos(age * 6) : 1) * clamp((show - age) / 2.5, 0, 1) * (Math.abs(o.y - G.active.pos.y) > 40 ? 0.55 : 1);
      x += h; y += h;
      if (o.kind === 'landmark') {
        const r = 5 * fs; c.globalAlpha = clamp(a, 0, 1); c.strokeStyle = KIND_COLOR.landmark; c.lineWidth = 1.5 * fs;
        c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); c.stroke();
      } else {
        const col = KIND_COLOR[o.kind] || KIND_COLOR.other, r = clamp(2 + 0.5 * Math.sqrt(o.len || 0), 2.6, 6) * fs * (age < 0.5 ? 1.5 - age : 1);
        c.fillStyle = col; c.globalAlpha = clamp(a * 0.28, 0, 1); c.beginPath(); c.arc(x, y, r * 1.9, 0, TAU); c.fill();
        c.globalAlpha = clamp(a, 0, 1); c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
      }
    }
    c.globalAlpha = 1;
    if (sn.t < sw) {   // the ping ring sweeping out of the sub
      const kk = sn.t / sw;
      c.strokeStyle = 'rgba(143,230,255,' + (0.85 * Math.pow(1 - kk, 1.2)).toFixed(2) + ')'; c.lineWidth = 1.6 * fs;
      c.beginPath(); c.arc(h, h, Math.max(1, kk * rng * k), 0, TAU); c.stroke();
    }
    c.restore();
    // the cooldown: a dim arc around the rim, filling clockwise from the top
    const ra = h + 3.5 * f, lw = Math.max(1.6, 2.4 * f), q = sn.charge;
    c.lineCap = 'round'; c.lineWidth = lw; c.strokeStyle = 'rgba(159,227,255,.12)'; c.beginPath(); c.arc(h, h, ra, 0, TAU); c.stroke();
    if (q > 0.002) { c.strokeStyle = 'rgba(159,227,255,.55)'; c.beginPath(); c.arc(h, h, ra, -Math.PI / 2, -Math.PI / 2 + q * TAU); c.stroke(); }
  }
  if (own) {   // the N marker: on the rim, where north is on the turning map
    const a = -hd * Math.PI / 180, x = h + Math.sin(a) * h, y = h - Math.cos(a) * h;
    c.fillStyle = 'rgba(4,20,31,.92)'; c.strokeStyle = 'rgba(159,227,255,.8)'; c.lineWidth = Math.max(1, 1.2 * f);
    c.beginPath(); c.arc(x, y, rN, 0, TAU); c.fill(); c.stroke();
    c.font = fontN; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#eaf8ff'; c.fillText('N', x, y + 0.5);
  }
}

// ---- size, layout ----
const defaultS = () => (innerWidth <= 520 || innerHeight <= 460 ? 104 : 120);
/** the largest size that keeps circle and position text clear of the top bar and of the touch levers / speed gauge at the bottom left */
function fitMax() {
  const sg = $('speedGauge'), tl = $('tools'), r = wrap.getBoundingClientRect();
  const bottom = sg && sg.offsetHeight ? sg.getBoundingClientRect().top : innerHeight - 198;
  const avail = bottom - 8 - r.top;
  let m = avail;
  if (own) { m = avail / 1.4021; if (m < 87) m = (avail - 29.8) / 1.06; }   // circle + gap (6 %) + two text lines (9.2 % of the size, at least 8 px, line height 1.3) + the temperature line (0.86 of that)
  if (tl && tl.offsetHeight) m = Math.min(m, tl.getBoundingClientRect().left - 8 - r.left);
  return m;
}
function layout() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  mapS = Math.round(clamp(userS || defaultS(), MIN_S, Math.max(MIN_S, fitMax())));
  const f = mapS / 120; pad = Math.ceil(Math.max(8, 9 * f) + 4); rN = Math.max(6.5, 8 * f);
  document.documentElement.style.setProperty('--nm', mapS + 'px');
  mapCv.width = mapCv.height = Math.round(mapS * dpr);
  const T = mapS + 2 * pad; topCv.width = topCv.height = Math.round(T * dpr);
  topCv.style.left = topCv.style.top = -pad + 'px'; topCv.style.width = topCv.style.height = T + 'px';
  fontN = '700 ' + (rN * 1.15).toFixed(1) + 'px ' + fontFam;
  mapT = 1; topDirty = true; lastRot = -999;
}
/** wanted size from a gesture / key; applied at the next frame (one canvas reallocation per frame at most); `save` stores it */
function setSize(v, save) {
  userS = clamp(Math.round(v), MIN_S, MAX_S); wantS = userS;
  if (save) try { localStorage.setItem('drift-nav-size', String(userS)); } catch {}
}

// ---- gestures: tap = rail, double tap = Full map, hold + drag (touch) / rim handle (mouse) / + - = size ----
const gs = { id: -1, grip: false, rs: false, moved: false, x0: 0, y0: 0, s0: 0, timer: 0 };
let tapT = 0, tapTimer = 0;
function railToggle() { if (own) setRail(!railOn()); }
function tap(at) {
  const now = at === undefined ? performance.now() : at;   // the event's own time stamp: a late handler (busy frame) does not break a double tap
  if (tapT && now - tapT < DBL_MS) { tapT = 0; clearTimeout(tapTimer); if (canMap) G.openMap(); return; }   // a double tap never toggles the rail
  tapT = now; clearTimeout(tapTimer); tapTimer = setTimeout(() => { tapT = 0; railToggle(); }, DBL_MS);
}
function gDown(e) {
  if (gs.id !== -1 || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const el = e.currentTarget;
  gs.id = e.pointerId; gs.grip = el === gripEl; gs.rs = gs.grip; gs.moved = false; gs.x0 = e.clientX; gs.y0 = e.clientY; gs.s0 = mapS;
  try { el.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone: the gesture still works without capture */ }
  e.preventDefault(); clearTimeout(gs.timer);
  if (!gs.grip && e.pointerType !== 'mouse') gs.timer = setTimeout(() => { if (gs.id !== -1 && !gs.moved) { gs.rs = true; mapBtn.classList.add('rs'); } }, HOLD_MS);
}
function gMove(e) {
  if (e.pointerId !== gs.id) return;
  const dx = e.clientX - gs.x0, dy = e.clientY - gs.y0;
  if (gs.rs) setSize(gs.s0 + (gs.grip ? (dx + dy) * 0.585 : dx), false);   // the handle sits on the lower right of the rim: its path grows the circle by about 1.7 px per px
  else if (dx * dx + dy * dy > SLOP * SLOP) { gs.moved = true; clearTimeout(gs.timer); }
}
function gUp(e) {
  if (e.pointerId !== gs.id) return;
  clearTimeout(gs.timer); const rs = gs.rs, moved = gs.moved; gs.id = -1; gs.rs = false; mapBtn.classList.remove('rs');
  if (rs) setSize(userS, true);
  else if (!moved && e.type === 'pointerup') tap(e.timeStamp);
  e.currentTarget.blur();
}
function setTitle() {
  const parts = [];
  if (own) parts.push(t('Tap: show or hide the bearing rail'));
  if (canMap) parts.push(t('Double tap: Full map'));
  parts.push(t('Hold and drag or press + and − to resize'));
  mapBtn.title = parts.join(' · ');
}

// ---- helpers ----
function drop() {
  if (!own) return;
  const s = G.active, b = addBeacon(s.pos.x, s.pos.z, s.pos.y);
  if (b) G.say(t('Buoy placed: {name}', { name: beaconName(b) }));
  else G.say(t(beaconCap() < MAX ? 'All {n} buoys are out. Pick one up (hold the buoy button next to it) or add more in the submarine menu.' : 'All {n} buoys are out. Pick one up (hold the buoy button next to it).', { n: beaconCap() }));
}
function pickUp() {
  const s = G.active; let best = null, bd = PICK_RANGE;
  for (const b of getBeacons()) { const d = dist(s.pos.x, s.pos.z, b.x, b.z); if (d < bd) { bd = d; best = b; } }
  if (!best) { G.say(t('No buoy within {n} m', { n: PICK_RANGE })); return; }
  const nm = beaconName(best); removeBeacon(best.id); G.say(t('Buoy picked up: {name}', { name: nm }));
}
const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
const panelOpen = () => G.album.isOpen || G.encyclopedia.isOpen || !!document.querySelector(PANEL);

/** slow checks (5 Hz): gear, panels, title screen */
function slow() {
  const o = G.fleet.has('nav'), sn = !!(G.equipment && G.equipment.sonar.owned), cm = o && G.fleet.has('map');
  let changed = false;
  if (o !== own) { own = o; bcn.hidden = !o; posEl.hidden = turn.hidden = !o; if (o) rebuild(); changed = true; }
  if (sn !== sonarOn) { sonarOn = sn; changed = true; }
  if (cm !== canMap) { canMap = cm; mapBox.classList.toggle('canmap', cm); if (!cm) mapBox.removeAttribute('data-key'); changed = true; }
  if (changed) setTitle();
  started = $('intro').classList.contains('gone'); panelUp = panelOpen();
  const mv = (own || sonarOn) && started && !panelUp, nv = own && started && !panelUp;
  if (mv !== mapOn) { mapOn = mv; root.hidden = wrap.hidden = !mv; if (mv) layout(); }
  else if (mv && changed) layout();
  if (nv !== vis) { vis = nv; chip.hidden = world.hidden = !nv; if (nv) { chipT = CHIP_SHOW; lastChipRot = -999; } }
}

// ---- target chip, position text, world markers ----
function chipUpdate(px, pz, py) {
  const w = wpN && wps[0].tg ? wps[0] : null;
  const ap = G.autopilot, apOn = !!(ap && ap.active), show = !!w && (chipT > 0 || w.d < CHIP_NEAR || apOn);
  chip.classList.toggle('on', show);
  if (!w) return;
  if (chipName.textContent !== w.name) chipName.textContent = w.name;
  const g = fmtPos(w.x, w.z), p = g.lat + ' ' + g.lon; if (chipPos.textContent !== p) chipPos.textContent = p;
  const ln = apOn && ap.line ? ap.line : t('Bearing') + ' ' + fmtBearing(w.brg) + ' · ' + fmtDist(w.d) + (w.hy ? ' · ' + fmtDepthDiff(w.y - py) : '');
  apBtnUpdate(w, ap, apOn);
  if (chipLine.textContent !== ln) chipLine.textContent = ln;
  const rel = Math.round(angleDiff(hd, w.brg) / 2) * 2;
  if (rel !== lastChipRot) { lastChipRot = rel; chipArr.style.transform = 'rotate(' + rel + 'deg)'; }
}
/** the autopilot button of the chip: there when the item is owned and a target is set, lit while it flies, greyed while the sub cannot use it */
function apBtnUpdate(w, ap, apOn) {
  const own = !!(ap && ap.owned), vis = own && !!w, dis = vis && !apOn && !ap.usable, k = (vis ? 1 : 0) | (apOn ? 2 : 0) | (dis ? 4 : 0);
  if (k === apBtnK) return; apBtnK = k;
  apBtn.hidden = !vis; apBtn.classList.toggle('on', apOn); apBtn.disabled = dis;
  apBtn.title = apBtn.ariaLabel = t(apOn ? 'Autopilot: on (N)' : 'Autopilot (N)');
}
let apBtn = null, apBtnK = -1;
const tmp = { w: {} };
let tempR = 1e9;
function posUpdate(px, pz) {
  if (Math.abs(px - posX) < 3 && Math.abs(pz - posZ) < 3) return;
  posX = px; posZ = pz; const g = fmtPos(px, pz), kids = posEl.children;
  if (kids[0].textContent !== g.lat) kids[0].textContent = g.lat;
  if (kids[1].textContent !== g.lon) kids[1].textContent = g.lon;
  const r = Math.round(climateAt(px, pz, tmp).temp);   // sea temperature of the sub's place: whole degrees, the text is written only when the number changes
  if (r !== tempR) { tempR = r; kids[2].textContent = fmtTemp(r); }
}
let _v;
function placeMarkers(py) {
  const cam = G.camera; cam.updateMatrixWorld();
  const W = innerWidth, H = innerHeight;
  for (let i = 0; i < MAX_WP; i++) {
    const el = markers[i];
    if (i >= wpN) { if (el._a !== 0) { el._a = 0; el.style.opacity = 0; } continue; }
    const w = wps[i];
    let a = clamp(((w.tg ? 800 : 400) - w.d) / (w.tg ? 200 : 120), 0, 1) * clamp((w.d - 6) / 10, 0, 1);   // in below 800 m (beacons 400 m), out again right at the sub
    if (a > 0) {
      _v.set(w.fx, w.hy ? w.y : py, w.fz).applyMatrix4(cam.matrixWorldInverse);
      if (_v.z > -1) a = 0;
      else { _v.applyMatrix4(cam.projectionMatrix); if (Math.abs(_v.x) > 1.05 || Math.abs(_v.y) > 1.05) a = 0; }
    }
    a = Math.round(a * 10) / 10;
    if (a !== el._a) { el._a = a; el.style.opacity = a; }
    if (a === 0) continue;
    el.style.transform = 'translate(' + ((_v.x * 0.5 + 0.5) * W).toFixed(1) + 'px,' + ((-_v.y * 0.5 + 0.5) * H).toFixed(1) + 'px)';
    if (el._k !== w.text || el._g !== w.tg) { el._k = w.text; el._g = w.tg; el.lastChild.textContent = w.text; el.className = 'nw' + (w.tg ? ' tg' : ''); }
  }
}

addStyle(`body.vf #navHud{display:none!important}
#dock .dl,#dock .dr{gap:8px}
#navHud{position:fixed;inset:0;z-index:4;pointer-events:none;color:#dff6ff;font-variant-numeric:tabular-nums}#navHud[hidden]{display:none}
#navWrap{position:absolute;left:calc(12px + var(--sal,0px));top:calc(12px + var(--sat,0px));display:flex;flex-direction:column;align-items:center}#navWrap[hidden]{display:none}
#navMapBox{position:relative;width:var(--nm,120px);height:var(--nm,120px)}
body.kbhint #navMapBox[data-key]::after{left:auto;right:7%;top:7%;transform:translate(50%,-50%);z-index:2}
#navMap{position:absolute;inset:0;width:100%;height:100%;padding:0;border-radius:50%;overflow:hidden;border:1.5px solid #9fe3ff55;background:radial-gradient(circle,#0c3447cc,#04141fe6);pointer-events:auto;cursor:pointer;display:block;-webkit-tap-highlight-color:transparent;touch-action:none;user-select:none;-webkit-user-select:none;color:inherit;font:inherit}
#navMap.rs{border-color:#ffd21faa}#navMap:focus-visible{outline:2px solid #ffd21f;outline-offset:3px}
#navTurn{position:absolute;inset:0;display:block;will-change:transform}#navTurn[hidden]{display:none}#navTurn canvas{display:block;width:100%;height:100%}
#navArrow{position:absolute;left:50%;top:50%;width:calc(var(--nm,120px)*.17);height:calc(var(--nm,120px)*.17);transform:translate(-50%,-50%);pointer-events:none;fill:#fff;stroke:#04141f;stroke-width:1.4;stroke-linejoin:round}
#navTop{position:absolute;pointer-events:none}
#navGrip{position:absolute;left:calc(var(--nm,120px)*.8536);top:calc(var(--nm,120px)*.8536);width:clamp(13px,calc(var(--nm,120px)*.15),18px);height:clamp(13px,calc(var(--nm,120px)*.15),18px);transform:translate(-50%,-50%);border-radius:50%;background:#04141fb3;border:1px solid #9fe3ff55;pointer-events:auto;cursor:nwse-resize;touch-action:none;display:grid;place-items:center;opacity:.55;transition:opacity .2s}
#navGrip:hover{opacity:1}#navGrip svg{width:70%;height:70%;stroke:#ffd21f;stroke-width:1.6;stroke-linecap:round;fill:none}
body.touch #navGrip{display:none}
#navPos{margin-top:calc(var(--nm,120px)*.06);display:flex;flex-direction:column;align-items:center;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'DejaVu Sans Mono',monospace;font-size:max(8px,calc(var(--nm,120px)*.092));line-height:1.3;white-space:nowrap;text-shadow:0 1px 3px #000b,0 0 8px #0008}#navPos[hidden]{display:none}
#navPos .tp{font-size:.86em;opacity:.72;letter-spacing:.02em}
#navChip{position:absolute;left:50%;bottom:calc(max(24px,env(safe-area-inset-bottom)) + 88px);transform:translateX(-50%);display:flex;align-items:center;gap:10px;padding:6px 8px 6px 12px;border-radius:999px;background:#0b2f44aa;border:1px solid #9fe3ff44;backdrop-filter:blur(6px);max-width:min(400px,calc(100vw - 24px));box-sizing:border-box;opacity:0;transition:opacity .9s ease;pointer-events:none;text-shadow:0 1px 4px #0008}
#navChip[hidden]{display:none}#navChip.on{opacity:1;pointer-events:auto;transition-duration:.3s}
#navChipArr{flex:none;width:28px;height:28px;fill:${GOLD};stroke:#04141f;stroke-width:1.2;stroke-linejoin:round}
#navChip .nm{min-width:0;display:flex;flex-direction:column;gap:1px;font-size:12px;line-height:1.3}#navChip .l1{display:flex;gap:8px;align-items:baseline;min-width:0}
#navChip b{font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#navChip i{font-style:normal;font-size:11px;opacity:.75;white-space:nowrap}#navChip .l2{font-weight:600;white-space:nowrap}
#navChipAp{flex:none;color:#dff6ff;background:#ffffff1a;border:1px solid #9fe3ff33;cursor:pointer;font:inherit;width:32px!important;height:32px!important}#navChipAp svg{width:18px;height:18px}#navChipAp[hidden]{display:none}#navChipAp.on{background:#7fdcff33;border-color:#7fdcffaa;color:#7fdcff}#navChipAp:disabled{opacity:.4;cursor:default}
#navChipX{flex:none;color:#dff6ff;background:#ffffff1a;border:1px solid #9fe3ff33;cursor:pointer;font:inherit;width:32px!important;height:32px!important}#navChipX svg{width:16px;height:16px}
#navWorld{position:absolute;inset:0;overflow:hidden}#navWorld[hidden]{display:none}
.nw{position:absolute;left:0;top:0;width:0;height:0;opacity:0;pointer-events:none;will-change:transform,opacity}
.nw::before{content:'';position:absolute;left:-6px;top:-6px;width:12px;height:12px;box-sizing:border-box;border:2px solid ${CYAN};background:#04141f66;transform:rotate(45deg)}
.nw.tg::before{border-color:${GOLD};background:#ffd21f55;left:-7px;top:-7px;width:14px;height:14px}
.nw span{position:absolute;bottom:14px;left:0;transform:translateX(-50%);white-space:nowrap;font-size:12px;letter-spacing:.03em;color:${CYAN};text-shadow:0 1px 3px #000c,0 0 8px #0009}.nw.tg span{color:${GOLD};font-size:13px}
@media (max-width:520px){#navChip{bottom:calc(max(26px,env(safe-area-inset-bottom)) + 184px)}body.lat #navChip{bottom:calc(max(26px,env(safe-area-inset-bottom)) + 266px)}}
@media (max-height:460px){#navChip{padding:4px 6px 4px 10px}}`);

const feature = {
  name: 'nav-hud',
  init(game) {
    G = game; _v = new G.THREE.Vector3(); fontFam = getComputedStyle(document.body).fontFamily || 'sans-serif';
    // beacon button: the dock, right of the lamps
    bcn = document.createElement('button'); bcn.id = 'beaconBtn'; bcn.className = 'ib'; bcn.hidden = true; bcn.dataset.key = 'B'; ib(bcn, 'beacon', 'Drop a buoy (B), hold to pick one up');
    document.getElementById('dock').querySelector('.dr').appendChild(bcn);
    { let timer = 0, held = false;
      bcn.addEventListener('pointerdown', () => { held = false; clearTimeout(timer); timer = setTimeout(() => { held = true; pickUp(); }, 600); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) bcn.addEventListener(ev, () => clearTimeout(timer));
      bcn.addEventListener('contextmenu', (e) => e.preventDefault());
      bcn.addEventListener('click', (e) => { e.currentTarget.blur(); if (held) { held = false; return; } drop(); }); }
    root = document.createElement('div'); root.id = 'navHud'; root.hidden = true;
    root.innerHTML = '<div id="navWrap" hidden><div id="navMapBox"><button id="navMap" type="button"><span id="navTurn"><canvas></canvas></span></button>'
      + '<svg id="navArrow" viewBox="-10 -10 20 20" aria-hidden="true"><path d="M0-8L6 7 0 4-6 7z"/></svg><canvas id="navTop"></canvas>'
      + '<i id="navGrip" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M4 12L12 4M8 13.5L13.5 8"/></svg></i></div>'
      + '<div id="navPos" hidden><span></span><span></span><span class="tp"></span></div></div>'
      + '<div id="navChip" hidden><svg id="navChipArr" viewBox="-12 -12 24 24" aria-hidden="true"><path d="M0-10L8 9 0 5-8 9z"/></svg><div class="nm"><div class="l1"><b></b><i></i></div><div class="l2"></div></div><button id="navChipAp" class="ib" type="button" data-key="N" hidden></button><button id="navChipX" class="ib" type="button"></button></div>'
      + '<div id="navWorld" hidden></div>';
    document.body.appendChild(root);
    wrap = $('navWrap'); mapBox = $('navMapBox'); mapBtn = $('navMap'); turn = $('navTurn'); mapCv = turn.firstChild; mc = mapCv.getContext('2d'); topCv = $('navTop'); tc = topCv.getContext('2d'); gripEl = $('navGrip');
    posEl = $('navPos'); chip = $('navChip'); chipArr = $('navChipArr'); chipName = chip.querySelector('b'); chipPos = chip.querySelector('i'); chipLine = chip.querySelector('.l2'); world = $('navWorld');
    for (let i = 0; i < MAX_WP; i++) { const el = document.createElement('div'); el.className = 'nw'; el._a = 0; el.appendChild(document.createElement('span')); world.appendChild(el); markers.push(el); }
    apBtn = $('navChipAp'); ib(apBtn, 'autopilot', 'Autopilot (N)'); apBtn.addEventListener('click', (e) => { if (G.autopilot) G.autopilot.toggle(); e.currentTarget.blur(); });
    ib($('navChipX'), 'close', 'Clear target'); $('navChipX').addEventListener('click', (e) => { clearTarget(); e.currentTarget.blur(); });
    mapBtn.setAttribute('aria-label', t('Minimap')); setTitle();
    for (const el of [mapBtn, gripEl]) { el.addEventListener('pointerdown', gDown); el.addEventListener('pointermove', gMove); el.addEventListener('pointerup', gUp); el.addEventListener('pointercancel', gUp); }
    mapBtn.addEventListener('contextmenu', (e) => e.preventDefault());
    mapBtn.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const up = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd' || e.code === 'ArrowUp' || e.code === 'ArrowRight';
      const dn = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract' || e.code === 'ArrowDown' || e.code === 'ArrowLeft';
      if (up || dn) { e.preventDefault(); e.stopPropagation(); setSize((wantS >= 0 ? userS : mapS) + (up ? 8 : -8), true); }
      else if (e.code === 'Space') e.preventDefault();   // Space is the camera key; it never clicks the minimap
    });
    mapBtn.addEventListener('keyup', (e) => { if (e.code === 'Space') e.preventDefault(); });
    mapBtn.addEventListener('click', (e) => { if (e.detail === 0) railToggle(); else e.currentTarget.blur(); });   // keyboard Enter; taps with a pointer are handled in gUp
    addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !own || !started || typing() || panelOpen()) return;
      if (e.code === 'KeyB') drop();
    });
    addEventListener('resize', () => { if (mapOn) layout(); });
    G.bus.on('nav', (e) => { rebuild(); if (e.what === 'target') { chipT = CHIP_SHOW; lastChipRot = -999; } });
    G.fleet.onChange(() => { setBeaconCap(G.fleet.stats().buoys); slow(); if (mapOn) layout(); });
    setBeaconCap(G.fleet.stats().buoys); rebuild(); slow();
    G.navHud = { wps, nav: { setTarget, clearTarget, addBeacon, removeBeacon, getBeacons }, get own() { return own; }, get vis() { return vis; }, get sonar() { return sonarOn; }, get mapS() { return mapS; }, box: wrap, redraw() { mapT = 1; topDirty = true; }, size: (v) => { setSize(v, true); }, tap, update: (dt) => feature.update(dt) };
  },
  update(dt) {
    slowT += dt; if (slowT >= 0.2) { slowT = 0; slow(); }
    if (!(own || sonarOn) || !started) return;
    const s = G.active, px = s.pos.x, pz = s.pos.z, py = s.pos.y;
    hd = headingOf(s.fwd.x, s.fwd.z);
    { const fl = Math.hypot(s.fwd.x, s.fwd.z) || 1; hx = s.fwd.x / fl; hz = s.fwd.z / fl; }
    if (own) {
      refreshWps(px, pz);
      uiT += dt;
      if (uiT >= 0.25) {   // arrival, chip text, position, landmarks: 4 Hz
        uiT = 0;
        // (the autopilot keeps its target and says 'destination reached' itself)
        if (wpN && wps[0].tg && wps[0].d < CFG.arrive && !(G.autopilot && G.autopilot.holdsTarget)) { const nm = wps[0].name; clearTarget(); G.say(t('You have arrived at {name}.', { name: nm })); }
        lmT += 0.25; if (lmT >= 2 && G.seamap) { lmT = 0; lms = G.seamap.landmarks(); }
        if (chipT > 0) chipT -= 0.25;
        if (vis) { chipUpdate(px, pz, py); posUpdate(px, pz); }
      }
    }
    if (!mapOn) return;
    if (wantS >= 0) { wantS = -1; layout(); }
    if (own) {
      mapT += dt;
      if (mapT >= MAP_HZ) { mapT = 0; drawMap(px, pz); }
    }
    const rot = Math.round(hd);
    if (rot !== lastRot) { lastRot = rot; if (own) turn.style.transform = 'rotate(' + -rot + 'deg)'; }
    topT += dt;
    if (topDirty || topT >= TOP_HZ && sonarOn || own && rot !== lastTopRot) { topDirty = false; topT = 0; lastTopRot = rot; drawTop(px, pz); }
    if (vis) placeMarkers(py);
  },
};
export default feature;
