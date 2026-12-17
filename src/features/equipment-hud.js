import { registerSetting } from '../settings.js';
import { t } from '../i18n.js';
import { collectContacts, relBearing } from './equipment-contacts.js';
import { railOn, headingOf, angleDiff, fmtDist } from '../nav.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const dpr = () => Math.min(devicePixelRatio || 1, 2);
/** The one colour table of the hydrophone arc, the sonar echoes and the equipment legend: whale, dolphin pod, giant squid, fish school (sonar), place (sonar diamond), any other large animal. */
export const KIND_COLOR = { whale: '#8fd8ff', pod: '#9dffd0', giantsquid: '#ff9fc4', school: '#b8f0ff', landmark: '#ffcf6b', other: '#ffe08a' };
const KIND_PITCH = { whale: 98, pod: 196, giantsquid: 73 };

function makeCanvas(id, w, h) {
  const cv = document.createElement('canvas'), k = dpr();
  cv.id = id; cv.width = Math.round(w * k); cv.height = Math.round(h * k); cv.style.width = w + 'px'; cv.style.height = h + 'px';
  const cx = cv.getContext('2d'); cx.scale(k, k);
  return { cv, cx };
}

// ---- the rail: one arc across the top centre (hydrophone pips and / or the bearing scale), 300 x 64 px ----
const RW = 300, RH = 64, RAIL_TOP = 68, ARC_HW = RW / 2 - 14, HALF = 66, RAD = 180 / Math.PI, MID = RW / 2;   // HALF: degrees from the heading to either end of the arc while the bearing scale is drawn
const GOLD = '#ffd21f', CYAN = '#7fdcff', PANEL = '.fpanel:not([hidden]), #donate:not([hidden])', CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const ax = (u) => MID + u * ARC_HW, ay = (u) => 18 + 13 * u * u;
function diamond(c, x, y, r, fill, alpha) {
  c.globalAlpha = alpha; c.fillStyle = fill; c.strokeStyle = 'rgba(4,20,31,.85)'; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); c.fill(); c.stroke(); c.globalAlpha = 1;
}

/**
 * The rail, an arc across the top centre of the screen (canvas #hydroHud). Two things can be drawn on it, on the same arc:
 *  - Hydrophone (listen mode, `on`): a pip per large animal within 250 m at its bearing (centre = straight ahead, the ends = behind), bigger and brighter when closer,
 *    higher / lower when the animal is above / below, with its distance next to it; the nearest one also pings softly, panned by bearing, faster the closer it is.
 *  - Bearing scale (`bear`: the Navigation kit is owned, nav.js railOn() is on, no title screen or panel): ticks every 5 deg, N / NE / E ... letters, the heading as a number
 *    under a caret, diamonds for the target (gold) and the buoys (cyan, within 1.5 km) with name and distance (pinned to the end of the arc when off it). The arc then spans
 *    +-HALF degrees around the heading (not the whole circle), and the hydrophone pips use the same scale (an animal outside it is pinned dimly to the end).
 * The arc sits a little lower while a message is on screen (the messages stack above it) and, on narrow screens, below the minimap (#navMapBox, #navPos).
 */
export class HydrophoneHud {
  constructor(game) {
    this.game = game; this.on = false; this.bear = false; this.contacts = []; this.acc = 1; this.pingT = 0.5; this.slowT = 1; this.off = -1; this.drawT = 1; this.lastHd = -999;
    this.card = CARD.map((c) => t(c)); this.hdg = Array.from({ length: 360 }, (_, i) => String(i).padStart(3, '0') + '°');
    this.top = new Float32Array(32); this.low = new Float32Array(128); this.nt = this.nl = 0; this.ck = null; this.cd = -1; this.cs = ''; this.cw = 0;
    const { cv, cx } = makeCanvas('hydroHud', RW, RH); this.cv = cv; this.cx = cx; cv.hidden = true;
    cv.style.transform = 'translate(-50%,0)'; cv.style.transition = 'transform .5s ease';
    document.body.appendChild(cv);
    game.bus.on('nav', () => this.refresh());
  }
  set(on) { this.on = on; if (!on) this.contacts = []; else this.acc = 1; this.refresh(); }
  /** 5 Hz: which parts show, and how far the arc has to move down for the message stack / the minimap */
  refresh() {
    const g = this.game, doc = document;
    this.bear = railOn() && g.fleet.has('nav') && doc.getElementById('intro').classList.contains('gone') && !((g.album && g.album.isOpen) || (g.encyclopedia && g.encyclopedia.isOpen) || doc.querySelector(PANEL));
    const show = this.on || this.bear;
    if (show === this.cv.hidden) { this.cv.hidden = !show; this.drawT = 1; }
    if (!show) return;
    const ink = this.bear ? 0 : 4, base = RAIL_TOP + ink;
    let need = 0;
    const msgs = doc.getElementById('msgs');
    if (msgs && msgs.firstElementChild) { const r = msgs.getBoundingClientRect(); if (r.height > 0) need = r.bottom + 2 - base; }
    const nv = g.navHud, box = nv && nv.box, tools = doc.getElementById('tools'), l = (innerWidth - RW) / 2;   // box: circle and position text of the minimap
    if (box) {
      const r = box.getBoundingClientRect();
      if (r.width > 0 && r.right + 8 > l) need = Math.max(need, r.bottom + 6 - base);
    }
    if (tools) {   // on phones the top-bar buttons wrap into rows that reach the centre
      const r = tools.getBoundingClientRect();
      if (r.width > 0 && r.left - 8 < l + RW && r.right + 8 > l) need = Math.max(need, r.bottom + 6 - base);
    }
    const off = Math.max(0, Math.round(need / 2) * 2);
    if (off !== this.off) { this.off = off; this.cv.style.transform = 'translate(-50%,' + off + 'px)'; }
  }
  update(dt) {
    this.slowT += dt; if (this.slowT >= 0.2) { this.slowT = 0; this.refresh(); }
    if (this.cv.hidden) return;
    const g = this.game, sub = g.active;
    if (!this.on) {   // bearing scale only: redraw when the heading moves or every 0.25 s (the distances)
      this.drawT += dt; const hd = headingOf(sub.fwd.x, sub.fwd.z);
      if (this.drawT > 0.25 || Math.abs(angleDiff(this.lastHd, hd)) > 0.08) { this.drawT = 0; this.draw(); }
      return;
    }
    this.acc += dt;
    if (this.acc > 0.25) { this.acc = 0; this.contacts = collectContacts(g, { range: 250, bigOnly: true, max: 12 }); }
    // distances / bearings are re-derived every frame from the sub's current position, so the pips glide as it turns
    this.draw();
    const n = this.contacts[0];
    this.pingT -= dt;
    if (n && this.pingT <= 0) {
      const d = Math.hypot(n.x - sub.pos.x, n.y - sub.pos.y, n.z - sub.pos.z), near = clamp(1 - d / 250, 0, 1);
      this.pingT = 1.1 + (1 - near) * 2.6;
      if (g.audio.ping) g.audio.ping(Math.sin(relBearing(sub, n.x, n.z)), 0.03 + 0.07 * near, KIND_PITCH[n.kind] || 130, 0.5);
    }
  }
  draw() {
    const c = this.cx, sub = this.game.active, bear = this.bear;
    c.clearRect(0, 0, RW, RH);
    this.nt = this.nl = 0;
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(159,227,255,.38)'; c.lineWidth = 1.5; c.beginPath();
    for (let i = 0; i <= 48; i++) { const u = i / 24 - 1; i ? c.lineTo(ax(u), ay(u)) : c.moveTo(ax(u), ay(u)); }
    c.stroke();
    let hd = 0;
    if (bear) { hd = this.lastHd = headingOf(sub.fwd.x, sub.fwd.z); this.scale(c, hd); this.waypoints(c, hd); }
    else {
      c.strokeStyle = 'rgba(223,246,255,.5)'; c.lineWidth = 1;
      for (let k = -2; k <= 2; k++) { const u = k / 2, x = ax(u), y = ay(u), l = u === 0 ? 7 : 4; c.beginPath(); c.moveTo(x, y - 2); c.lineTo(x, y - 2 - l); c.stroke(); }
      c.fillStyle = 'rgba(223,246,255,.55)'; c.font = '9px system-ui, sans-serif'; c.textAlign = 'center';
      c.fillText(t('ahead'), MID, ay(0) - 12); c.fillText(t('behind'), ax(-1) + 8, ay(-1) - 8); c.fillText(t('behind'), ax(1) - 8, ay(1) - 8);
    }
    if (this.on) this.pips(c, sub);
  }
  /** bearing scale: ticks, letters, heading under a caret */
  scale(c, hd) {
    c.shadowColor = 'rgba(2,14,22,.7)'; c.shadowBlur = 3;
    c.strokeStyle = 'rgba(223,246,255,.75)'; c.lineWidth = 1.2; c.beginPath();
    for (let d = Math.ceil((hd - HALF) / 5) * 5; d <= hd + HALF; d += 5) { const u = (d - hd) / HALF, x = ax(u), y = ay(u) + 2; c.moveTo(x, y); c.lineTo(x, y + (((d % 15) + 15) % 15 === 0 ? 6 : 3)); }
    c.stroke();
    c.font = '600 10.5px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#eaf8ff';
    for (let d = Math.ceil((hd - HALF) / 45) * 45; d <= hd + HALF; d += 45) {
      const u = (d - hd) / HALF, x = ax(u), y = ay(u) + 19;
      c.fillText(this.card[(((d / 45) % 8) + 8) % 8], x, y);
      this.low[this.nl++] = x - 11; this.low[this.nl++] = x + 11; this.low[this.nl++] = y - 6; this.low[this.nl++] = y + 6;   // taken space of the lower row: x0, x1, y0, y1
    }
    c.font = '600 12px system-ui, sans-serif'; c.fillText(this.hdg[Math.round(hd) % 360], MID, 5.5);
    c.fillStyle = '#eaf8ff'; c.beginPath(); c.moveTo(MID - 4, 11.5); c.lineTo(MID + 4, 11.5); c.lineTo(MID, 17); c.closePath(); c.fill();
    c.shadowBlur = 0; c.textBaseline = 'alphabetic';
  }
  /** target and buoy diamonds from the Navigation HUD's waypoint list (features/nav-hud.js, refreshed every frame): on the arc, or pinned to its end when off it */
  waypoints(c, hd) {
    const nv = this.game.navHud; if (!nv) return;
    const wps = nv.wps; c.font = '11px system-ui, sans-serif'; c.textAlign = 'center'; c.shadowColor = 'rgba(2,14,22,.7)'; c.shadowBlur = 3;
    for (let i = 0; i < wps.length; i++) {
      const w = wps[i]; if (!w.tg && w.d > 1500) continue;
      const rel = angleDiff(hd, w.brg), on = Math.abs(rel) <= HALF, u = clamp(rel / HALF, -1, 1), x = ax(u), y = ay(u), col = w.tg ? GOLD : CYAN, s = u > 0 ? 1 : -1;
      c.shadowBlur = 0; diamond(c, x, y, w.tg ? 6.5 : 5, col, on ? 1 : w.tg ? 0.9 : 0.5);
      if (!on && w.tg) { c.globalAlpha = 0.9; c.fillStyle = col; c.beginPath(); c.moveTo(x + s * 11, y); c.lineTo(x + s * 7, y - 4); c.lineTo(x + s * 7, y + 4); c.closePath(); c.fill(); c.globalAlpha = 1; }
      if (!w.tg && !on) continue;
      if (w.twt !== w.text) { w.twt = w.text; w.tw = c.measureText(w.text).width; }
      const tw = w.tw, ly = y - 12;
      let lx = on ? clamp(x, tw / 2 + 2, RW - tw / 2 - 2) : x - s * (9 + tw / 2);
      if (ly < 18 && lx + tw / 2 > MID - 24 && lx - tw / 2 < MID + 24) {   // the heading number and the caret: the label moves beside them, towards its diamond's side
        lx = MID + (x >= MID ? 1 : -1) * (24 + tw / 2);
        if (Math.abs(lx - x) > tw / 2 + 28 || lx - tw / 2 < 2 || lx + tw / 2 > RW - 2) continue;
      }
      const a = lx - tw / 2, b = lx + tw / 2;
      let hit = false; for (let k = 0; k < this.nt; k += 2) if (a < this.top[k + 1] + 6 && b > this.top[k]) { hit = true; break; }
      if (hit || this.nt >= this.top.length) continue;
      this.top[this.nt++] = a; this.top[this.nt++] = b;
      if (this.nl + 4 <= this.low.length) { this.low[this.nl++] = a; this.low[this.nl++] = b; this.low[this.nl++] = ly - 5; this.low[this.nl++] = ly + 7; }
      c.shadowBlur = 3; c.fillStyle = col; c.globalAlpha = w.tg ? 1 : 0.85; c.fillText(w.text, lx, ly + 3); c.globalAlpha = 1;
    }
    c.shadowBlur = 0;
  }
  /** hydrophone pips (whole circle on the arc, or the +-HALF scale of the bearing) with the distance next to each, and the caption of the nearest */
  pips(c, sub) {
    const bear = this.bear, list = this.contacts, low = this.low;
    let nearest = null, nd = 1e9;
    for (let i = 0; i < list.length; i++) {   // the pips first: their bodies are taken space for the labels
      const n = list[i]; n.vis = false;
      const dx = n.x - sub.pos.x, dy = n.y - sub.pos.y, dz = n.z - sub.pos.z, d = Math.hypot(dx, dy, dz);
      if (d > 260) continue;
      const rb = relBearing(sub, n.x, n.z), near = clamp(1 - d / 250, 0, 1), r = 2.5 + 4.5 * near, col = KIND_COLOR[n.kind] || KIND_COLOR.other;
      let u, y, pinned = false;
      if (bear) { const rel = rb * RAD; pinned = Math.abs(rel) > HALF; u = clamp(rel / HALF, -1, 1); y = ay(u) + 1 - clamp(dy / 40, -1, 1) * 3; }
      else { u = rb / Math.PI; y = ay(u) + 7 - clamp(dy / 40, -1, 1) * 5; }
      const x = ax(u);
      c.globalAlpha = (0.35 + 0.65 * near) * (pinned ? 0.55 : 1); c.fillStyle = col; c.shadowColor = col; c.shadowBlur = 8;
      c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fill();
      c.shadowBlur = 0; c.globalAlpha = 1;
      if (d < nd) { nd = d; nearest = n; }
      n.vis = !pinned; n.px = x; n.py = y; n.pr = r; n.pd = d; n.pc = col; n.ri = -1;
      if (!pinned && this.nl + 4 <= low.length) { n.ri = this.nl; low[this.nl++] = x - r; low[this.nl++] = x + r; low[this.nl++] = y - r; low[this.nl++] = y + r; }
    }
    const rd = Math.round(nd);
    c.textAlign = 'center'; c.font = '11px system-ui, sans-serif';
    if (nearest !== this.ck || rd !== this.cd) { this.ck = nearest; this.cd = rd; this.cs = nearest ? `${nearest.name}${nearest.count > 1 ? ' ×' + nearest.count : ''} · ${rd}\u00a0m` : t('listening…'); this.cw = c.measureText(this.cs).width; }
    c.fillStyle = 'rgba(223,246,255,.85)'; c.fillText(this.cs, MID, RH - 6);
    if (this.nl + 4 <= low.length) { low[this.nl++] = MID - this.cw / 2; low[this.nl++] = MID + this.cw / 2; low[this.nl++] = RH - 17; low[this.nl++] = RH - 3; }
    c.font = '9.5px system-ui, sans-serif';
    for (let i = 0; i < list.length; i++) {   // then the distance labels, nearest first: below the pip, else above it, else none
      const n = list[i]; if (!n.vis) continue;
      const d = n.pd, key = d < 1000 ? Math.round(d / 5) : 1e6 + Math.round(d / 50);
      if (n.key !== key) { n.key = key; n.txt = fmtDist(d); n.tw = c.measureText(n.txt).width; }
      const lx = clamp(n.px, n.tw / 2 + 2, RW - n.tw / 2 - 2), a = lx - n.tw / 2, b = lx + n.tw / 2;
      let ly = n.py + n.pr + 9;
      if (!this.free(a, b, ly, n.ri)) { ly = n.py - n.pr - 3; if (!this.free(a, b, ly, n.ri)) continue; }
      if (this.nl + 4 > low.length) continue;
      low[this.nl++] = a; low[this.nl++] = b; low[this.nl++] = ly - 8; low[this.nl++] = ly + 2;
      c.fillStyle = n.pc; c.globalAlpha = 0.85; c.fillText(n.txt, lx, ly); c.globalAlpha = 1;
    }
  }
  /** is the label box x0..x1, baseline ly clear of everything registered in the lower row (except rect `skip`, the label's own pip)? */
  free(x0, x1, ly, skip) {
    const low = this.low;
    for (let k = 0; k < this.nl; k += 4) if (k !== skip && x0 < low[k + 1] + 2 && x1 > low[k] - 2 && ly - 8 < low[k + 3] && ly + 2 > low[k + 2]) return false;
    return true;
  }
}

/**
 * Sonar: pings by itself (no button, no key). Every SONAR.cooldown seconds a ring sweeps out through the water (SONAR.sweep s, up to SONAR.range m: a thin
 * 3D ring around the sub) and the animals and places in range become `contacts` (world positions, `born` = sonar clock of their ping), shown for SONAR.show s.
 * The minimap (features/nav-hud.js) draws them as echoes that light up as the ring passes and fade out, and a dim arc on its rim shows `charge` (0..1, the
 * cooldown filling up). A contact of an older ping stays until the new ring has passed its place (`until`), so the picture never blinks out between pings.
 * Debug settings (group Sonar): sonar.cooldown, sonar.show, sonar.range.
 */
export const SONAR = { range: 120, sweep: 3.2, show: 18, cooldown: 12 };
registerSetting({ id: 'sonar.cooldown', group: 'Sonar', label: 'Seconds between pings', type: 'number', min: 2, max: 60, step: 1, value: 12, apply: (v) => { SONAR.cooldown = v; } });
registerSetting({ id: 'sonar.show', group: 'Sonar', label: 'Seconds the pinged animals and places stay shown', type: 'number', min: 3, max: 60, step: 1, value: 18, apply: (v) => { SONAR.show = v; } });
registerSetting({ id: 'sonar.range', group: 'Sonar', label: 'Ping range (m)', type: 'number', min: 30, max: 400, step: 10, value: 120, apply: (v) => { SONAR.range = v; } });
export class Sonar {
  constructor(game) {
    const { THREE, scene } = game;
    this.game = game; this.owned = false; this.fresh = false; this.clock = 0; this.t = 1e9; this.cool = 0; this.contacts = [];
    const flat = new THREE.RingGeometry(0.97, 1, 96, 1).rotateX(-Math.PI / 2);   // thin ring on the horizontal plane at the sub's depth
    const wall = new THREE.CylinderGeometry(1, 1, 0.16, 96, 2, true);          // soft translucent wall around the sub (fades to nothing at top and bottom)
    { const p = wall.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = Math.max(0, 1 - Math.abs(p.getY(i)) / 0.08); wall.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
    const mk = (o) => new THREE.MeshBasicMaterial({ color: 0x8fe6ff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false, ...o });
    this.mat = mk({}); this.matWall = mk({ vertexColors: true });
    this.ring = new THREE.Group(); this.ring.add(new THREE.Mesh(flat, this.mat), new THREE.Mesh(wall, this.matWall));
    for (const m of this.ring.children) { m.frustumCulled = false; m.renderOrder = 5; }
    this.ring.visible = false; scene.add(this.ring);
  }
  /** how far the next ping has charged: 0 right after a ping, 1 when it is due */
  get span() { return this.fresh ? 2 : SONAR.cooldown; }
  get charge() { return this.owned ? clamp(1 - this.cool / this.span, 0, 1) : 0; }
  /** the sub has (or loses) a sonar; a new one pings after 2 s */
  set(on) {
    if (on === this.owned) return;
    this.owned = on;
    if (on) { this.cool = 2; this.fresh = true; }
    else { this.contacts = []; this.t = 1e9; this.ring.visible = false; }
  }
  ping() {
    const g = this.game, s = g.active, fresh = collectContacts(g, { range: SONAR.range, landmarks: true, max: 40 });
    const keep = [];
    for (const o of this.contacts) {   // earlier echoes: kept until the new ring has swept past where they were
      if (this.clock - o.born > SONAR.show) continue;
      o.until = this.clock + Math.hypot(o.x - s.pos.x, o.z - s.pos.z) / SONAR.range * SONAR.sweep; keep.push(o);
    }
    for (const c of fresh) { c.born = this.clock; c.until = Infinity; keep.push(c); }
    this.contacts = keep; this.cool = SONAR.cooldown; this.fresh = false; this.t = 0;
    this.ring.position.set(s.pos.x, s.pos.y, s.pos.z); this.ring.rotation.y = Math.atan2(s.fwd.x, s.fwd.z); this.ring.scale.setScalar(1); this.ring.visible = true;
    if (g.audio.ping) g.audio.ping(0, 0.1, 620, 1.4);
    g.bus.emit('equipment', { kind: 'sonar', contacts: fresh });
  }
  /** `can`: the game is running (not on the title screen, no panel open); a due ping waits for it */
  update(dt, can) {
    if (!this.owned) return;
    this.clock += dt;
    if (this.cool > this.span) this.cool = this.span;
    if (this.cool > 0) this.cool = Math.max(0, this.cool - dt);
    else if (can) this.ping();
    if (this.t > SONAR.show + SONAR.sweep) { this.ring.visible = false; if (this.contacts.length) this.contacts = []; return; }   // the last echo (the ring reaches it after up to `sweep` s) has been shown for `show` s
    this.t += dt;
    const k = clamp(this.t / SONAR.sweep, 0, 1);
    this.ring.scale.setScalar(Math.max(1, k * SONAR.range * 1.04));
    this.mat.opacity = k < 1 ? 0.75 * Math.pow(1 - k, 1.3) : 0; this.matWall.opacity = this.mat.opacity * 0.55;
    this.ring.visible = k < 1;
  }
}
