/**
 * Navigation HUD (the Navigation shop item, fleet.js `nav`; the model is src/nav.js). Nothing shows until it is owned. One round button at the top left (N)
 * switches all overlays (nav.js overlayOn / setOverlay, persisted); each overlay is hidden on the title screen, while a panel is open and in the camera view.
 *   - compass ribbon, top centre under the message line: heading from the active sub's forward vector, ticks every 5 deg, diamonds for the target (gold)
 *     and the beacons (cyan) that slide along it, pinned to the edge when off the ribbon. Drops down a line per extra message and below the hydrophone arc.
 *   - round minimap, top left under the button: discovered cells of game.seamap (colour by kind and depth), landmarks, beacons, target, the track of the last
 *     ten minutes (nav.js trackAt), a sub arrow. The canvas is redrawn at 4 Hz north-up and only turned by CSS in heading-up mode (smooth, no redraw). Tap opens
 *     the map panel (game.openMap, Full map owned), the small corner control or a long press switches north-up / heading-up. Location chip under it (lat / lon).
 *   - target chip above the dock: arrow to the relative bearing, name, position, bearing, distance and depth difference, (x) clears. Fades after 6 s unless the
 *     target is within 150 m or was just set.
 *   - in-world marker: a DOM diamond with name and distance projected from the camera, fades in below 800 m (beacons below 400 m).
 *   - arrival: within CFG.arrive metres of the target a calm message, and the target is cleared.
 *   - beacon button in the dock (B, Navigation owned): drops a beacon at the active sub; a long press picks up the nearest beacon within 60 m.
 * Debug: `__game.navHud` = { wps, nav (the nav.js target / beacon functions), own, vis, redraw(), update(dt) (timing / allocation checks) }. No per-frame allocations except the style strings of moving DOM elements.
 */
import { addStyle, registerIcons } from '../ui.js';
import { ib } from '../icons.js';
import { t } from '../i18n.js';
import { registerSetting } from '../settings.js';
import { overlayOn, setOverlay, getTarget, setTarget, clearTarget, getBeacons, addBeacon, removeBeacon, MAX, beaconCap, setBeaconCap, bearing, headingOf, angleDiff, fmtPos, fmtBearing, fmtDist, fmtDepthDiff, beaconName, targetName, trackLen, trackAt } from '../nav.js';
import { TILE, CELL } from '../seamap-store.js';

const CFG = { radius: 200, arrive: 20 };
registerSetting({ id: 'nav.radius', group: 'Misc', label: 'Minimap radius (m)', type: 'number', min: 50, max: 1000, step: 10, value: 200, apply: (v) => { CFG.radius = v; } });
registerSetting({ id: 'nav.arrive', group: 'Misc', label: 'Waypoint arrival distance (m)', type: 'number', min: 5, max: 100, step: 1, value: 20, apply: (v) => { CFG.arrive = v; } });

const ROSE = 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z';
registerIcons({
  compass: ROSE, compassOff: ROSE + ' M3 3l18 18',   // compass rose; crossed out while the overlays are off
  beacon: 'M12 3l8 9-8 9-8-9z M12 11.5h.01',
  mapNorth: 'M8 18V6l8 12V6', mapHeading: 'M12 3l6 17-6-4-6 4z',
});

const $ = (id) => document.getElementById(id);
const PANEL = '.fpanel:not([hidden]), #donate:not([hidden])';
const TAU = Math.PI * 2, PICK_RANGE = 60, CHIP_SHOW = 6, CHIP_NEAR = 150, MAP_HZ = 0.25, TRACK_MS = 6e5, MAX_WP = MAX + 1;
const RIB_H = 58, RIB_SPAN = 110, GOLD = '#ffd21f', CYAN = '#7fdcff';
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

let G, own = false, mapOwn = false, vis = false, started = false, panelUp = false, dpr = 1, slowT = 0;
let root, btn, bcn, ribWrap, ribCv, rc, ribW = 360, mapBox, mapBtn, mapCv, mc, mapS = 140, arrow, modeBtn, posEl, chip, chipArr, chipName, chipPos, chipLine, world, markers = [];
let headingUp = true, hd = 0, lastRibHd = -999, ribT = 0, mapT = 0, uiT = 0, lastRot = -999, chipT = 0, lastChipRot = -999;
let posX = 1e9, posZ = 1e9, fontFam = 'sans-serif', lms = [], lmT = 0, ribOff = -1;
try { headingUp = localStorage.getItem('drift-nav-up') !== '0'; } catch {}

// ---- waypoints: the target first, then the beacons (rebuilt on nav events; distances are refreshed every frame without allocating) ----
const wps = []; let wpN = 0;
function rebuild() {
  wps.length = 0; const tg = getTarget();
  if (tg) wps.push({ tg: true, id: tg.id, kind: tg.kind, name: targetName(tg), x: tg.x, z: tg.z, y: tg.y, hy: tg.y !== undefined, d: 0, brg: 0, key: -1, text: '' });
  for (const b of getBeacons()) if (!(tg && tg.kind === 'beacon' && tg.id === b.id)) wps.push({ tg: false, id: b.id, kind: 'beacon', name: beaconName(b), x: b.x, z: b.z, y: b.y, hy: true, d: 0, brg: 0, key: -1, text: '' });
  wpN = wps.length;
}
function refreshWps(px, pz) {
  for (let i = 0; i < wpN; i++) {
    const w = wps[i]; w.d = Math.hypot(w.x - px, w.z - pz); w.brg = bearing(px, pz, w.x, w.z);
    const key = w.d < 1000 ? Math.round(w.d / 5) : 1e6 + Math.round(w.d / 50);   // the text only changes with this
    if (key !== w.key) { w.key = key; w.text = w.name + ' · ' + fmtDist(w.d); }
  }
}

// ---- compass ribbon ----
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
let cardTxt = CARD, hdgTxt = [];
const pill = (c, x, y, w, h) => { const r = h / 2; c.beginPath(); c.moveTo(x + r, y); c.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2); c.arc(x + r, y + r, r, Math.PI / 2, Math.PI * 1.5); c.closePath(); };
function diamond(c, x, y, r, fill, alpha) {
  c.globalAlpha = alpha; c.fillStyle = fill; c.strokeStyle = 'rgba(4,20,31,.85)'; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); c.fill(); c.stroke(); c.globalAlpha = 1;
}
const used = new Float32Array(2 * (MAX_WP + 1));
function drawRibbon() {
  const c = rc, W = ribW, mid = W / 2, ppd = W / RIB_SPAN;
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, RIB_H);
  pill(c, 0.5, 10, W - 1, 24); c.fillStyle = 'rgba(8,38,56,.5)'; c.fill(); c.lineWidth = 1; c.strokeStyle = 'rgba(159,227,255,.3)'; c.stroke();
  c.save(); pill(c, 0.5, 10, W - 1, 24); c.clip();
  const half = mid / ppd + 5, first = Math.ceil((hd - half) / 5) * 5;
  c.beginPath(); c.strokeStyle = 'rgba(223,246,255,.75)'; c.lineWidth = 1.2;
  for (let d = first; d <= hd + half; d += 5) { const x = mid + (d - hd) * ppd, major = ((d % 15) + 15) % 15 === 0; c.moveTo(x, major ? 26 : 29.5); c.lineTo(x, 34); }
  c.stroke();
  c.font = '600 11px ' + fontFam; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#eaf8ff';
  for (let d = Math.ceil((hd - half) / 45) * 45; d <= hd + half; d += 45) c.fillText(cardTxt[(((d / 45) % 8) + 8) % 8], mid + (d - hd) * ppd, 19.5);
  c.restore();
  c.fillStyle = '#eaf8ff'; c.beginPath(); c.moveTo(mid - 5, 1); c.lineTo(mid + 5, 1); c.lineTo(mid, 9); c.closePath(); c.fill();   // caret
  c.font = '600 12px ' + fontFam; c.fillStyle = '#eaf8ff'; c.fillText(hdgTxt[Math.round(hd) % 360], mid, 46);
  // waypoints: beacons within 1.5 km and the target; the label row skips what would sit on the heading number or another label
  let nu = 0; c.font = '11px ' + fontFam;
  for (let i = 0; i < wpN; i++) {
    const w = wps[i]; if (!w.tg && w.d > 1500) continue;
    const rel = angleDiff(hd, w.brg), x = mid + rel * ppd, on = Math.abs(rel) * ppd < mid - 9, col = w.tg ? GOLD : CYAN;
    if (on) diamond(c, x, 22, w.tg ? 6.5 : 5, col, 1);
    else {
      const px = rel > 0 ? W - 10 : 10; diamond(c, px, 22, w.tg ? 6.5 : 4, col, w.tg ? 0.95 : 0.55);
      if (w.tg) { c.fillStyle = col; c.beginPath(); c.moveTo(rel > 0 ? W - 1.5 : 1.5, 22); c.lineTo(rel > 0 ? W - 5.5 : 5.5, 18); c.lineTo(rel > 0 ? W - 5.5 : 5.5, 26); c.closePath(); c.fill(); }
    }
    if (!w.tg && !on) continue;
    const tw = c.measureText(w.text).width, lx = clamp(on ? x : (rel > 0 ? W - 10 - tw / 2 : 10 + tw / 2), tw / 2 + 2, W - tw / 2 - 2), a = lx - tw / 2, b = lx + tw / 2;
    if (a < mid + 24 && b > mid - 24) continue;
    let hit = false; for (let u = 0; u < nu; u++) if (a < used[u * 2 + 1] + 6 && b > used[u * 2]) { hit = true; break; }
    if (hit) continue;
    used[nu * 2] = a; used[nu * 2 + 1] = b; nu++;
    c.fillStyle = col; c.globalAlpha = w.tg ? 1 : 0.8; c.textAlign = 'center'; c.fillText(w.text, lx, 47); c.globalAlpha = 1;
  }
}

// ---- minimap ----
const HUE = [195, 222, 168, 150, 22, 6, 268, 238, 44, 122], SAT = [42, 50, 55, 62, 78, 82, 30, 45, 62, 48];   // KIND order of seamap-store.js: open deep reef bigreef vent magma cave trench wreck meadow
const BANDS = 8, CELL_COL = HUE.map((hu, k) => Array.from({ length: BANDS }, (_, b) => `hsl(${hu} ${SAT[k]}% ${Math.round(60 - b * 5.6)}%)`)), LAND = 'hsl(44 45% 70%)';
function drawMap(px, pz) {
  const c = mc, S = mapS, h = S / 2, R = CFG.radius, k = (h - 3) / R, cs = CELL * k + 0.7, lim = R + CELL * 1.5;
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, S, S);
  c.strokeStyle = 'rgba(159,227,255,.16)'; c.lineWidth = 1; c.beginPath(); c.arc(h, h, (h - 3) / 2, 0, TAU); c.stroke();
  const sm = G.seamap;
  if (sm) {
    const far = (R + TILE) * (R + TILE), lim2 = lim * lim;
    for (const tl of sm.tiles.values()) {
      if (!tl || !tl.m) continue;
      const tx = tl.cx * TILE + TILE / 2 - px, tz = tl.cz * TILE + TILE / 2 - pz;
      if (tx * tx + tz * tz > far) continue;
      for (let n = 0; n < 16; n++) {
        if (!(tl.m & (1 << n))) continue;
        const dx = tl.cx * TILE + ((n & 3) + 0.5) * CELL - px, dz = tl.cz * TILE + ((n >> 2) + 0.5) * CELL - pz;
        if (dx * dx + dz * dz > lim2) continue;
        const ht = tl.h[n] / 10;
        c.fillStyle = ht > 0 ? LAND : (CELL_COL[tl.k[n]] || CELL_COL[0])[Math.min(BANDS - 1, ((-ht) / 25) | 0)];
        c.fillRect(h + (dx - CELL / 2) * k, h + (dz - CELL / 2) * k, cs, cs);
      }
    }
  }
  // track of the last ten minutes
  const cut = Date.now() - TRACK_MS; c.fillStyle = 'rgba(255,210,31,.85)';
  for (let i = trackLen() - 1; i >= 0; i--) {
    trackAt(i, tp); if (tp.t < cut) break;
    const dx = tp.x - px, dz = tp.z - pz; if (dx * dx + dz * dz < R * R) c.fillRect(h + dx * k - 1, h + dz * k - 1, 2, 2);
  }
  // landmarks
  for (let i = 0; i < lms.length; i++) {
    const l = lms[i], dx = l.x - px, dz = l.z - pz; if (dx * dx + dz * dz > R * R) continue;
    const x = h + dx * k, y = h + dz * k, ty = l.type;
    if (ty === 'volcano' || ty === 'magma' || ty === 'vent') { c.fillStyle = '#ff9a4d'; c.beginPath(); c.moveTo(x, y - 4); c.lineTo(x + 3.6, y + 3); c.lineTo(x - 3.6, y + 3); c.closePath(); c.fill(); }
    else if (ty === 'wreck') { c.fillStyle = '#f2fbff'; c.fillRect(x - 2.5, y - 2, 5, 4); }
    else { c.fillStyle = '#d8f3ff'; c.beginPath(); c.arc(x, y, 2.3, 0, TAU); c.fill(); }
  }
  // beacons and the target (the target stays pinned to the rim when out of range)
  for (let i = wpN - 1; i >= 0; i--) {
    const w = wps[i], dx = w.x - px, dz = w.z - pz, d2 = dx * dx + dz * dz;
    if (d2 > R * R) {
      if (!w.tg) continue;
      const a = Math.atan2(dx, -dz), x = h + Math.sin(a) * (h - 6), y = h - Math.cos(a) * (h - 6);
      diamond(c, x, y, 4.5, GOLD, 1); continue;
    }
    diamond(c, h + dx * k, h + dz * k, w.tg ? 5.5 : 4, w.tg ? GOLD : CYAN, 1);
  }
  c.font = '700 10px ' + fontFam; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 3; c.strokeStyle = 'rgba(4,20,31,.9)';
  c.strokeText('N', h, 9); c.fillStyle = '#eaf8ff'; c.fillText('N', h, 9);
}
const tp = { x: 0, z: 0, t: 0 };
function sizeCanvases() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  ribW = Math.round(Math.min(innerWidth <= 520 ? innerWidth - 24 : 380, innerWidth - 24));
  ribCv.style.width = ribW + 'px'; ribCv.style.height = RIB_H + 'px'; ribCv.width = Math.round(ribW * dpr); ribCv.height = Math.round(RIB_H * dpr);
  mapS = mapBox.clientWidth || mapS; mapCv.width = mapCv.height = Math.round(mapS * dpr);
  lastRibHd = -999; mapT = 1;
}
function setMode(up) {
  headingUp = up; try { localStorage.setItem('drift-nav-up', up ? '1' : '0'); } catch {}
  ib(modeBtn, up ? 'mapHeading' : 'mapNorth', up ? 'Minimap: heading up (tap to switch)' : 'Minimap: north up (tap to switch)');
  lastRot = -999; mapT = 1;
}

// ---- overlay state ----
function btnIcon() { const on = overlayOn(); ib(btn, on ? 'compass' : 'compassOff', on ? 'Navigation: on (N)' : 'Navigation: off (N)'); }
function toggle() { if (!own) return; setOverlay(!overlayOn()); btnIcon(); G.say(overlayOn() ? 'navigation on' : 'navigation off'); }
function drop() {
  if (!own) return;
  const s = G.active, b = addBeacon(s.pos.x, s.pos.z, s.pos.y);
  if (b) G.say(t('Buoy placed: {name}', { name: beaconName(b) }));
  else G.say(t(beaconCap() < MAX ? 'All {n} buoys are out. Pick one up (hold the buoy button next to it) or add more in the submarine menu.' : 'All {n} buoys are out. Pick one up (hold the buoy button next to it).', { n: beaconCap() }));
}
function pickUp() {
  const s = G.active; let best = null, bd = PICK_RANGE;
  for (const b of getBeacons()) { const d = Math.hypot(b.x - s.pos.x, b.z - s.pos.z); if (d < bd) { bd = d; best = b; } }
  if (!best) { G.say(t('No buoy within {n} m', { n: PICK_RANGE })); return; }
  const nm = beaconName(best); removeBeacon(best.id); G.say(t('Buoy picked up: {name}', { name: nm }));
}
const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
const panelOpen = () => G.album.isOpen || G.encyclopedia.isOpen || !!document.querySelector(PANEL);

/** slow checks (5 Hz): ownership, panels, title screen, message stack and hydrophone offset of the ribbon */
function slow() {
  const o = G.fleet.has('nav'), m = G.fleet.has('map');
  if (o !== own) { own = o; btn.hidden = bcn.hidden = !own; if (own) { btnIcon(); rebuild(); } }
  if (m !== mapOwn) { mapOwn = m; mapBtn.tabIndex = m ? 0 : -1; mapBtn.classList.toggle('open', m); }
  started = $('intro').classList.contains('gone'); panelUp = panelOpen();
  const v = own && overlayOn() && started && !panelUp;
  if (v !== vis) { vis = v; root.hidden = !v; document.body.classList.toggle('navrib', v); if (v) { sizeCanvases(); mapT = 1; lastRibHd = -999; chipT = CHIP_SHOW; } }
  if (!vis) return;
  let live = 0; for (const m2 of $('msgs').children) if (!m2.classList.contains('out')) live++;
  const hy = !!(G.equipment && G.equipment.hydro.on), off = (hy ? 62 : 0) + Math.max(0, live - 1) * 24;
  if (off !== ribOff) { ribOff = off; ribWrap.style.transform = off ? 'translateY(' + off + 'px)' : ''; }
}

// ---- target chip, position chip, world markers ----
function chipUpdate(px, pz, py) {
  const w = wpN && wps[0].tg ? wps[0] : null;
  const show = !!w && (chipT > 0 || w.d < CHIP_NEAR);
  chip.classList.toggle('on', show);
  if (!w) return;
  if (chipName.textContent !== w.name) chipName.textContent = w.name;
  const g = fmtPos(w.x, w.z), p = g.lat + ' ' + g.lon; if (chipPos.textContent !== p) chipPos.textContent = p;
  const ln = t('Bearing') + ' ' + fmtBearing(w.brg) + ' · ' + fmtDist(w.d) + (w.hy ? ' · ' + fmtDepthDiff(w.y - py) : '');
  if (chipLine.textContent !== ln) chipLine.textContent = ln;
  const rel = Math.round(angleDiff(hd, w.brg) / 2) * 2;
  if (rel !== lastChipRot) { lastChipRot = rel; chipArr.style.transform = 'rotate(' + rel + 'deg)'; }
}
function posUpdate(px, pz) {
  if (Math.abs(px - posX) < 3 && Math.abs(pz - posZ) < 3) return;
  posX = px; posZ = pz; const g = fmtPos(px, pz);
  if (posEl.firstChild.textContent !== g.lat) posEl.firstChild.textContent = g.lat;
  if (posEl.lastChild.textContent !== g.lon) posEl.lastChild.textContent = g.lon;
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
      _v.set(w.x, w.hy ? w.y : py, w.z).applyMatrix4(cam.matrixWorldInverse);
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

addStyle(`#navBtn{position:fixed;left:calc(12px + var(--sal,0px));top:calc(12px + var(--sat,0px));z-index:5;color:#dff6ff;background:#0b2f4433;border:1px solid #9fe3ff2a;backdrop-filter:blur(6px);cursor:pointer;font:inherit}
#navBtn:hover{background:#0b2f4466}#navBtn[hidden]{display:none!important}
body.kbhint #navBtn[data-key]::after{top:auto;bottom:-4px;transform:translate(-50%,100%)}
body.vf #navBtn,body.vf #navHud{display:none!important}
#dock .dl,#dock .dr{gap:8px}
#navHud{--nm:140px;position:fixed;inset:0;z-index:4;pointer-events:none;color:#dff6ff;font-variant-numeric:tabular-nums}#navHud[hidden]{display:none}
#navRibWrap{position:absolute;left:0;right:0;top:calc(94px + var(--sat,0px));display:flex;justify-content:center;transition:transform .5s ease}#navRibWrap canvas{display:block}
#navMapBox{position:absolute;left:calc(12px + var(--sal,0px));top:calc(62px + var(--sat,0px));width:var(--nm);height:var(--nm)}
#navMap{position:absolute;inset:0;width:100%;height:100%;padding:0;border-radius:50%;overflow:hidden;border:1.5px solid #9fe3ff55;background:radial-gradient(circle,#0c3447cc,#04141fe6);pointer-events:auto;cursor:default;display:block;-webkit-tap-highlight-color:transparent}
#navMap.open{cursor:pointer}#navMap canvas{display:block;width:100%;height:100%;will-change:transform}
#navArrow{position:absolute;left:50%;top:50%;width:20px;height:20px;margin:-10px 0 0 -10px;pointer-events:none;fill:#fff;stroke:#04141f;stroke-width:1.4;stroke-linejoin:round}
#navMapMode{position:absolute;right:-4px;bottom:-4px;width:30px!important;height:30px!important;pointer-events:auto;color:#dff6ff;background:#0b2f44cc;border:1px solid #9fe3ff55;cursor:pointer;font:inherit}
#navMapMode::before{content:'';position:absolute;inset:-8px}#navMapMode svg{width:16px;height:16px}
#navPos{position:absolute;left:calc(12px + var(--sal,0px));top:calc(62px + var(--nm) + 8px + var(--sat,0px));width:var(--nm);box-sizing:border-box;display:flex;flex-direction:column;align-items:center;padding:4px 8px;border-radius:14px;background:#0b2f4455;border:1px solid #9fe3ff2a;font-size:12px;line-height:1.35;letter-spacing:.02em;text-shadow:0 1px 4px #0008;white-space:nowrap}
#navChip{position:absolute;left:50%;bottom:calc(max(24px,env(safe-area-inset-bottom)) + 88px);transform:translateX(-50%);display:flex;align-items:center;gap:10px;padding:6px 8px 6px 12px;border-radius:999px;background:#0b2f44aa;border:1px solid #9fe3ff44;backdrop-filter:blur(6px);max-width:min(400px,calc(100vw - 24px));box-sizing:border-box;opacity:0;transition:opacity .9s ease;pointer-events:none;text-shadow:0 1px 4px #0008}
#navChip.on{opacity:1;pointer-events:auto;transition-duration:.3s}
#navChipArr{flex:none;width:28px;height:28px;fill:${GOLD};stroke:#04141f;stroke-width:1.2;stroke-linejoin:round}
#navChip .nm{min-width:0;display:flex;flex-direction:column;gap:1px;font-size:12px;line-height:1.3}#navChip .l1{display:flex;gap:8px;align-items:baseline;min-width:0}
#navChip b{font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#navChip i{font-style:normal;font-size:11px;opacity:.75;white-space:nowrap}#navChip .l2{font-weight:600;white-space:nowrap}
#navChipX{flex:none;color:#dff6ff;background:#ffffff1a;border:1px solid #9fe3ff33;cursor:pointer;font:inherit;width:32px!important;height:32px!important}#navChipX svg{width:16px;height:16px}
#navWorld{position:absolute;inset:0;overflow:hidden}
.nw{position:absolute;left:0;top:0;width:0;height:0;opacity:0;pointer-events:none;will-change:transform,opacity}
.nw::before{content:'';position:absolute;left:-6px;top:-6px;width:12px;height:12px;box-sizing:border-box;border:2px solid ${CYAN};background:#04141f66;transform:rotate(45deg)}
.nw.tg::before{border-color:${GOLD};background:#ffd21f55;left:-7px;top:-7px;width:14px;height:14px}
.nw span{position:absolute;bottom:14px;left:0;transform:translateX(-50%);white-space:nowrap;font-size:12px;letter-spacing:.03em;color:${CYAN};text-shadow:0 1px 3px #000c,0 0 8px #0009}.nw.tg span{color:${GOLD};font-size:13px}
body.navrib #sonarView{top:176px}
@media (max-width:520px){#navHud{--nm:104px}#navRibWrap{top:calc(216px + var(--sat,0px))}#navChip{bottom:calc(max(26px,env(safe-area-inset-bottom)) + 184px)}body.lat #navChip{bottom:calc(max(26px,env(safe-area-inset-bottom)) + 266px)}#navPos{font-size:11px}}
@media (max-height:460px){#navHud{--nm:92px}#navMapBox{top:calc(58px + var(--sat,0px))}#navPos{top:calc(58px + var(--nm) + 6px + var(--sat,0px))}#navPos{font-size:10.5px;line-height:1.25;padding:2px 6px}#navChip{padding:4px 6px 4px 10px}}`);

const feature = {
  name: 'nav-hud',
  init(game) {
    G = game; _v = new G.THREE.Vector3(); fontFam = getComputedStyle(document.body).fontFamily || 'sans-serif';
    for (let i = 0; i < 360; i++) hdgTxt.push(String(i).padStart(3, '0') + '°');
    cardTxt = CARD.map((c) => t(c));
    btn = document.createElement('button'); btn.id = 'navBtn'; btn.hidden = true; btn.dataset.key = 'N'; document.body.appendChild(btn);
    btn.addEventListener('click', (e) => { toggle(); e.currentTarget.blur(); });
    // beacon button: the dock, right of the lamps
    bcn = document.createElement('button'); bcn.id = 'beaconBtn'; bcn.className = 'ib'; bcn.hidden = true; bcn.dataset.key = 'B'; ib(bcn, 'beacon', 'Drop a buoy (B), hold to pick one up');
    document.getElementById('dock').querySelector('.dr').appendChild(bcn);
    { let timer = 0, held = false;
      bcn.addEventListener('pointerdown', () => { held = false; clearTimeout(timer); timer = setTimeout(() => { held = true; pickUp(); }, 600); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) bcn.addEventListener(ev, () => clearTimeout(timer));
      bcn.addEventListener('contextmenu', (e) => e.preventDefault());
      bcn.addEventListener('click', (e) => { e.currentTarget.blur(); if (held) { held = false; return; } drop(); }); }
    root = document.createElement('div'); root.id = 'navHud'; root.hidden = true;
    root.innerHTML = '<div id="navRibWrap"><canvas id="navRibbon"></canvas></div>'
      + '<div id="navMapBox"><button id="navMap" type="button" tabindex="-1"><canvas></canvas></button><svg id="navArrow" viewBox="-10 -10 20 20" aria-hidden="true"><path d="M0-8L6 7 0 4-6 7z"/></svg><button id="navMapMode" class="ib" type="button"></button></div>'
      + '<div id="navPos"><span></span><span></span></div>'
      + '<div id="navChip"><svg id="navChipArr" viewBox="-12 -12 24 24" aria-hidden="true"><path d="M0-10L8 9 0 5-8 9z"/></svg><div class="nm"><div class="l1"><b></b><i></i></div><div class="l2"></div></div><button id="navChipX" class="ib" type="button"></button></div>'
      + '<div id="navWorld"></div>';
    document.body.appendChild(root);
    ribWrap = $('navRibWrap'); ribCv = $('navRibbon'); rc = ribCv.getContext('2d');
    mapBox = $('navMapBox'); mapBtn = $('navMap'); mapCv = mapBtn.firstChild; mc = mapCv.getContext('2d'); arrow = $('navArrow'); modeBtn = $('navMapMode');
    posEl = $('navPos'); chip = $('navChip'); chipArr = $('navChipArr'); chipName = chip.querySelector('b'); chipPos = chip.querySelector('i'); chipLine = chip.querySelector('.l2'); world = $('navWorld');
    for (let i = 0; i < MAX_WP; i++) { const el = document.createElement('div'); el.className = 'nw'; el._a = 0; el.appendChild(document.createElement('span')); world.appendChild(el); markers.push(el); }
    ib($('navChipX'), 'close', 'Clear target'); $('navChipX').addEventListener('click', (e) => { clearTarget(); e.currentTarget.blur(); });
    mapBtn.setAttribute('aria-label', t('Minimap')); mapBtn.title = t('Open the map (8)');
    setMode(headingUp);
    { let timer = 0, long = false;
      modeBtn.addEventListener('click', (e) => { setMode(!headingUp); e.currentTarget.blur(); });
      mapBtn.addEventListener('pointerdown', () => { long = false; clearTimeout(timer); timer = setTimeout(() => { long = true; setMode(!headingUp); }, 550); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) mapBtn.addEventListener(ev, () => clearTimeout(timer));
      mapBtn.addEventListener('contextmenu', (e) => e.preventDefault());
      mapBtn.addEventListener('click', (e) => { e.currentTarget.blur(); if (long) { long = false; return; } if (mapOwn && G.openMap) G.openMap(); }); }
    addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !own || !started || typing() || panelOpen()) return;
      if (e.code === 'KeyN') toggle(); else if (e.code === 'KeyB') drop();
    });
    addEventListener('resize', () => { if (vis) sizeCanvases(); });
    G.bus.on('nav', (e) => { rebuild(); if (e.what === 'target') { chipT = CHIP_SHOW; lastChipRot = -999; } if (e.what === 'overlay') { btnIcon(); slow(); } });
    G.fleet.onChange(() => { setBeaconCap(G.fleet.stats().buoys); slow(); });
    setBeaconCap(G.fleet.stats().buoys); rebuild(); slow(); btnIcon();
    G.navHud = { wps, nav: { setTarget, clearTarget, addBeacon, removeBeacon, getBeacons }, get own() { return own; }, get vis() { return vis; }, redraw() { mapT = 1; lastRibHd = -999; }, update: (dt) => feature.update(dt) };
  },
  update(dt) {
    slowT += dt; if (slowT >= 0.2) { slowT = 0; slow(); }
    if (!own || !started) return;
    const s = G.active, px = s.pos.x, pz = s.pos.z, py = s.pos.y;
    hd = headingOf(s.fwd.x, s.fwd.z);
    refreshWps(px, pz);
    uiT += dt;
    if (uiT >= 0.25) {   // arrival, chip text, position, landmarks: 4 Hz
      uiT = 0;
      if (wpN && wps[0].tg && wps[0].d < CFG.arrive) { const nm = wps[0].name; clearTarget(); G.say(t('You have arrived at {name}.', { name: nm })); }
      lmT += 0.25; if (lmT >= 2 && G.seamap) { lmT = 0; lms = G.seamap.landmarks(); }
      if (chipT > 0) chipT -= 0.25;
      if (vis) { chipUpdate(px, pz, py); posUpdate(px, pz); }
    }
    if (!vis) return;
    ribT += dt;
    if (Math.abs(angleDiff(lastRibHd, hd)) > 0.08 || ribT > 0.25) { ribT = 0; lastRibHd = hd; drawRibbon(); }
    mapT += dt;
    if (mapT >= MAP_HZ) { mapT = 0; drawMap(px, pz); }
    const rot = Math.round(hd);
    if (rot !== lastRot) { lastRot = rot; mapCv.style.transform = headingUp ? 'rotate(' + -rot + 'deg)' : ''; arrow.style.transform = headingUp ? '' : 'rotate(' + rot + 'deg)'; }
    placeMarkers(py);
  },
};
export default feature;
