/**
 * Map view engine (canvas, no Preact): draws the discovered map of `game.seamap` and everything on it. The panel (map-view.jsx) owns the DOM around it.
 *
 * Ground: the world is cut into blocks of 32 x 32 cells (512 m). A block is painted once into a 32 x 32 px canvas (1 px per 16 m cell, unknown cells transparent)
 * for the current layer and drawn scaled to the screen (crisp cells when zoomed in, 1/2 1/4 1/8 mip canvases when zoomed out), so panning is a few drawImage calls
 * and 100+ km2 of ground never means per-cell work per frame. Blocks are rebuilt lazily (budgeted per frame) when their tiles change.
 * Tiles come from `game.seamap.readRect` (the discovered extent in the background, nearest the view first); the tiles around the sub are re-read once a second
 * while the panel is open, so the ground fills in live. Drawing happens only when something changed (dirty flag, one rAF).
 */
import { t, nameOf } from '../i18n.js';
import { KIND, CELL } from '../seamap-store.js';
import { RARE_WRECKS } from '../wrecks/data.js';
import { toGeo, fromGeo, fmtLat, fmtLon, fmtDist, getBeacons, getTarget, trackLen, trackAt, beaconName, targetName } from '../nav.js';

const BC = 32, BM = BC * CELL, S2 = BC + 2, SENT = -32768;
const tk = (ti, tj) => (ti + 32768) * 65536 + (tj + 32768);
const bkey = (bx, bz) => (bx + 4096) * 8192 + (bz + 4096);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export const SCALE_MIN = 0.012, SCALE_MAX = 3;   // px per metre
export const LAYERS = ['terrain', 'depth', 'places'];

// ---- landmark types: [label key, icon, priority] (types of field.featuresNear) ----
const LM = {
  wreck: ['Wreck', 'ship', 3], volcano: ['Volcano', 'tri', 4], vent: ['Vent', 'flame', 2], magma: ['Magma rift', 'flame', 2],
  bigreef: ['Reef', 'ring', 2], garden: ['Rock garden', 'ring', 2], meadow: ['Seagrass meadow', 'ring', 1],
  cave: ['Cave', 'arch', 2], arch: ['Arch', 'arch', 2], bridge: ['Rock bridge', 'arch', 2], bluehole: ['Blue hole', 'arch', 2],
  canyon: ['Canyon', 'dia', 2], trench: ['Trench', 'dia', 2], dropoff: ['Drop-off', 'dia', 1], seamount: ['Seamount', 'dia', 2], terrace: ['Terrace', 'dia', 1],
  stacks: ['Sea stacks', 'dia', 1], basalt: ['Basalt field', 'dia', 1], mushroom: ['Mushroom rock', 'dia', 1],
  ruin: ['Ruin', 'col', 2], ruincity: ['Sunken city', 'col', 4], islet: ['Islet', 'isl', 4], volisland: ['Volcanic island', 'isl', 4], cay: ['Cay', 'isl', 4],
};
// 24 x 24 icon shapes, filled
export const ICON = {
  ship: { d: 'M2.5 14h19l-3 5.5h-13z M12.8 4l6 9h-6z M11.2 5.5V13H5z', c: '#e8f4ff' },
  tri: { d: 'M12 3.5l9.5 16.5h-19z', c: '#ff9a4a' },
  flame: { d: 'M12 2.5c.8 4.2 5.5 6.2 5.5 11.5a5.5 5.5 0 0 1-11 0c0-3 1.8-4.6 3-6.4.7 1.6 1.6 2 2.5-5.1z', c: '#ff6a3d' },
  ring: { d: 'M12 4.5a7.5 7.5 0 1 0 .01 0z', c: '#5fe0c0' },
  arch: { d: 'M3.5 20.5v-9a8.5 8.5 0 0 1 17 0v9h-5v-9a3.5 3.5 0 0 0-7 0v9z', c: '#b9a6ff' },
  dia: { d: 'M12 3l8.5 9-8.5 9-8.5-9z', c: '#9fb8d6' },
  col: { d: 'M5 4.5h14v3.2H5z M7.5 7.7h9v9.6h-9z M4 17.3h16v3.2H4z', c: '#f0d58a' },
  isl: { d: 'M12 4l9 15.5H3z', c: '#ffd21f' },
};
const WRECK_NAME = new Map(RARE_WRECKS.map((w) => [w.id, w.name]));
/** display name of a stored landmark: rare wrecks by their name, everything else by its type */
export function lmName(l) {
  if (l.type === 'wreck' && l.id && WRECK_NAME.has(l.id)) return nameOf('wrecks', l.id, WRECK_NAME.get(l.id));
  const e = LM[l.type]; return t(e ? e[0] : l.type);
}
const isRare = (l) => l.type === 'wreck' && !!l.id && WRECK_NAME.has(l.id);
/** { d, c } icon shape and colour of a stored landmark */
export function lmIcon(l) { const e = LM[l.type], ic = ICON[e ? e[1] : 'dia']; return isRare(l) ? { d: ic.d, c: '#ffd21f' } : ic; }
const lmPrio = (l) => (isRare(l) ? 5 : LM[l.type] ? LM[l.type][2] : 1);

// ---- ground colours ----
const PAL = [[52, 124, 138], [26, 62, 112], [70, 172, 150], [92, 192, 140], [212, 128, 70], [226, 78, 50], [116, 104, 150], [32, 34, 92], [150, 138, 110], [104, 170, 76]];   // by KIND index
const BANDS = [10, 25, 50, 100, 200, 400];
const BAND_RGB = [[196, 184, 138], [124, 214, 226], [78, 184, 206], [46, 148, 186], [32, 112, 168], [26, 78, 138], [22, 52, 102], [16, 30, 66]];   // land, then the depth bands
const bandOf = (hm) => { if (hm > -0.3) return 0; const d = -hm; let i = 0; while (i < BANDS.length && d >= BANDS[i]) i++; return i + 1; };
export const BAND_LABELS = BANDS;
export const bandColor = (i) => 'rgb(' + BAND_RGB[i].join() + ')';
const UNKNOWN = '#06141e';
const NICE = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
const GRID = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600];   // arc minutes

export class MapView {
  /** hooks: { onView(frac), onCursor(x, z | null), onLms(), onBounds(b) } */
  constructor(canvas, game, hooks = {}) {
    this.cv = canvas; this.g = canvas.getContext('2d', { alpha: false }); this.game = game; this.hk = hooks; this.sm = game.seamap;
    this.W = 300; this.H = 300; this.dpr = 1;
    this.cx = 0; this.cz = 0; this.scale = 0.5;
    this.layer = 'terrain'; this.track = true;
    this.tiles = new Map(); this.ver = new Map(); this.blocks = new Map();
    this.lms = []; this.lmVer = 0; this.lmT = 0;
    this.bounds = null; this.loading = false; this.reload = false; this.dead = false;
    this.cur = { on: false, x: 0, z: 0 }; this.touch = false;
    this._have = (cx, cz) => this.tiles.has(tk(cx, cz));
    this.raf = 0; this.frame = 0; this.more = false; this.loadT = 0;
    this._h = new Int16Array(S2 * S2); this._k = new Uint8Array(S2 * S2); this._img = new ImageData(BC, BC);
    this._lr = new Float32Array(4 * 160); this._nl = 0; this._o = {}; this._cell = { h: 0, kind: '' }; this._tp = { x: 0, z: 0, t: 0 };
    this.sub = { x: 0, z: 0, hd: 0 }; this.drawnSub = { x: 1e9, z: 1e9, hd: 0 };
    this.liveT = setInterval(() => this._live(), 1000);
    this.resize();
  }

  // ---- view ----
  resize() {
    const r = this.cv.getBoundingClientRect(); if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = r.width; this.H = r.height; this.dpr = dpr;
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
    this._viewChanged(); this.invalidate();
  }
  get frac() { return Math.log(this.scale / SCALE_MIN) / Math.log(SCALE_MAX / SCALE_MIN); }
  setFrac(f) { this.setScale(SCALE_MIN * Math.pow(SCALE_MAX / SCALE_MIN, clamp(f, 0, 1))); }
  setScale(s, sx = this.W / 2, sz = this.H / 2) {
    s = clamp(s, SCALE_MIN, SCALE_MAX); if (s === this.scale) return;
    const wx = this.cx + (sx - this.W / 2) / this.scale, wz = this.cz + (sz - this.H / 2) / this.scale;
    this.scale = s; this.cx = wx - (sx - this.W / 2) / s; this.cz = wz - (sz - this.H / 2) / s;
    this._viewChanged(); this.invalidate();
  }
  zoomBy(f, sx, sz) { this.setScale(this.scale * f, sx, sz); }
  panPx(dx, dz) { this.cx -= dx / this.scale; this.cz -= dz / this.scale; this._viewChanged(); this.invalidate(); }
  centerOn(x, z) { this.cx = x; this.cz = z; this._viewChanged(); this.invalidate(); }
  /** frame the discovered ground (and the sub), at most 1 px per metre */
  fit(b) {
    const s = this.sub, x0 = Math.min(b ? b.x0 : s.x, s.x), x1 = Math.max(b ? b.x1 : s.x, s.x), z0 = Math.min(b ? b.z0 : s.z, s.z), z1 = Math.max(b ? b.z1 : s.z, s.z);
    const l = this.W > 700 ? 280 : 0, r = 70, tp = 56, bt = 56;   // keep clear of the target list (left), the zoom slider (right), the north marker and the scale bar
    this.scale = clamp(Math.min((this.W - l - r) / Math.max(x1 - x0, 200) / 1.1, (this.H - tp - bt) / Math.max(z1 - z0, 200) / 1.1), 0.03, 1);
    this.cx = (x0 + x1) / 2 - (l - r) / 2 / this.scale; this.cz = (z0 + z1) / 2 - (tp - bt) / 2 / this.scale; this._viewChanged(); this.invalidate();
  }
  toWorld(px, pz, o = this._o) { o.x = this.cx + (px - this.W / 2) / this.scale; o.z = this.cz + (pz - this.H / 2) / this.scale; return o; }
  _viewChanged() {
    if (this.hk.onView) this.hk.onView(this.frac);
    if (this.touch) { this.cur.on = true; this.cur.x = this.cx; this.cur.z = this.cz; if (this.hk.onCursor) this.hk.onCursor(this.cur.x, this.cur.z); }
    else if (this.cur.on && this.ptr) { this.toWorld(this.ptr.x, this.ptr.z, this.cur); if (this.hk.onCursor) this.hk.onCursor(this.cur.x, this.cur.z); }
    clearTimeout(this.loadT); this.loadT = setTimeout(() => this.load(), 140);
  }
  /** pointer at screen px (mouse hover) or null (left the map) */
  setPointer(px, pz) {
    if (px == null) { this.ptr = null; if (!this.touch) { this.cur.on = false; if (this.hk.onCursor) this.hk.onCursor(null); this.invalidate(); } return; }
    this.touch = false; this.ptr = { x: px, z: pz }; this.cur.on = true; this.toWorld(px, pz, this.cur);
    if (this.hk.onCursor) this.hk.onCursor(this.cur.x, this.cur.z); this.invalidate();
  }
  setTouch(on) { if (on === this.touch) return; this.touch = on; this.ptr = null; this.cur.on = on; if (on) { this.cur.x = this.cx; this.cur.z = this.cz; } if (this.hk.onCursor) this.hk.onCursor(on ? this.cur.x : null, this.cur.z); this.invalidate(); }
  setLayer(l) { if (l === this.layer) return; this.layer = l; for (const b of this.blocks.values()) { b.ok = false; b.mip = 0; } this.invalidate(); }
  setTrack(on) { this.track = on; this.invalidate(); }

  /** read the discovered extent, frame it and start reading tiles */
  async start() {
    this._readSub();
    if (this.sm && this.sm.enabled) { this.bounds = await this.sm.bounds(); if (this.dead) return; }
    if (this.hk.onBounds) this.hk.onBounds(this.bounds);
    this.fit(this.bounds); this.load();
  }

  // ---- data ----
  /** frozen cell { h metres, kind } at (x, z) or null; the returned object is reused */
  cellAt(x, z) {
    const gi = Math.floor(x / CELL), gj = Math.floor(z / CELL), t0 = this.tiles.get(tk(gi >> 2, gj >> 2));
    if (!t0) return null;
    const n = (gj & 3) * 4 + (gi & 3); if (!(t0.m & (1 << n))) return null;
    this._cell.h = t0.h[n] / 10; this._cell.kind = KIND[t0.k[n]]; return this._cell;
  }
  /** true once any cell of the loaded tiles was seen */
  hasGround() { for (const t0 of this.tiles.values()) if (t0.m) return true; return false; }
  _merge(list) {
    let changed = false;
    for (const t0 of list) {
      const k = tk(t0.cx, t0.cz), v = t0.m + t0.lm.length * 65536, old = this.tiles.get(k);
      if (old === t0 && this.ver.get(k) === v) continue;
      this.tiles.set(k, t0); this.ver.set(k, v); changed = true;
      const key = bkey(t0.cx >> 3, t0.cz >> 3); let b = this.blocks.get(key);
      if (!b) this.blocks.set(key, b = { bx: t0.cx >> 3, bz: t0.cz >> 3, c: null, ctx: null, ok: false, mip: 0, mc: [], used: 0 });
      b.ok = false; b.mip = 0;
    }
    if (changed) { this._lmSoon(); this.invalidate(); }
  }
  _lmSoon() { if (!this.lmT) this.lmT = setTimeout(() => { this.lmT = 0; this._lmBuild(); }, 250); }
  _lmBuild() {
    const out = [];
    for (const t0 of this.tiles.values()) for (const l of t0.lm) out.push({ x: l.x, z: l.z, type: l.type, id: l.id, name: lmName(l), icon: lmIcon(l), rare: isRare(l), prio: lmPrio(l), w: 0, key: l.type + ':' + Math.round(l.x) + ':' + Math.round(l.z) });
    out.sort((a, b) => b.prio - a.prio);
    this.lms = out; this.lmVer++; if (this.hk.onLms) this.hk.onLms(); this.invalidate();
  }
  /** read the tiles around the view (the whole discovered extent when it is small), nearest the view first; coarse zoom levels see everything anyway */
  async load() {
    if (this.dead || !this.sm || !this.sm.enabled) return;
    if (this.loading) { this.reload = true; return; }
    this.loading = true;
    try {
      do {
        this.reload = false;
        const hw = this.W / this.scale / 2, hh = this.H / this.scale / 2;
        let x0 = this.cx - hw * 2, x1 = this.cx + hw * 2, z0 = this.cz - hh * 2, z1 = this.cz + hh * 2;
        const b = this.bounds;
        if (b && b.tiles <= 4000) { x0 = Math.min(x0, b.x0); x1 = Math.max(x1, b.x1); z0 = Math.min(z0, b.z0); z1 = Math.max(z1, b.z1); }
        let r;
        do {
          r = await this.sm.readRect(x0, z0, x1, z1, { budget: 192, have: this._have });
          if (this.dead) return;
          this._merge(r.tiles);
          if (r.missing) await new Promise((res) => setTimeout(res, 16));
        } while (r.missing && !this.reload && !this.dead);
      } while (this.reload && !this.dead);
    } catch {}
    this.loading = false;
  }
  /** once a second: the sub's own surroundings (new ground comes in live) and the nearest the extent */
  async _live() {
    if (this.dead || !this.sm || !this.sm.enabled) return;
    const p = this.game.active.pos, R = this.sm.CFG.reveal + 24;
    try { const r = await this.sm.readRect(p.x - R, p.z - R, p.x + R, p.z + R, { budget: 24 }); if (!this.dead) this._merge(r.tiles); } catch {}
    if (this.dead) return;
    const b = await this.sm.bounds(); if (b && (!this.bounds || b.tiles !== this.bounds.tiles)) { this.bounds = b; if (this.hk.onBounds) this.hk.onBounds(b); }
    this._readSub(); const d = this.drawnSub;
    if (Math.abs(this.sub.x - d.x) > 0.5 / this.scale || Math.abs(this.sub.z - d.z) > 0.5 / this.scale || Math.abs(this.sub.hd - d.hd) > 1) this.invalidate();
  }
  _readSub() {
    const a = this.game.active, f = a.fwd; this.sub.x = a.pos.x; this.sub.z = a.pos.z;
    this.sub.hd = ((Math.atan2(f.x, -f.z) * 180 / Math.PI) + 360) % 360;
  }

  // ---- drawing ----
  invalidate() { if (this.dead || this.raf) return; this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); }
  _build(b) {
    const hb = this._h, kb = this._k, tiles = this.tiles, gi0 = b.bx * BC - 1, gj0 = b.bz * BC - 1;
    for (let jj = 0; jj < S2; jj++) {
      const gj = gj0 + jj, tj = gj >> 2, lj = gj & 3;
      for (let ii = 0; ii < S2; ii++) {
        const gi = gi0 + ii, t0 = tiles.get(tk(gi >> 2, tj)), n = lj * 4 + (gi & 3), o = jj * S2 + ii;
        if (t0 && (t0.m & (1 << n))) { hb[o] = t0.h[n]; kb[o] = t0.k[n]; } else hb[o] = SENT;
      }
    }
    const img = this._img, d = img.data, layer = this.layer;
    for (let jj = 1; jj <= BC; jj++) for (let ii = 1; ii <= BC; ii++) {
      const o = jj * S2 + ii, p = ((jj - 1) * BC + ii - 1) * 4, h = hb[o];
      if (h === SENT) { d[p] = d[p + 1] = d[p + 2] = d[p + 3] = 0; continue; }
      let hw = hb[o - 1], he = hb[o + 1], hn = hb[o - S2], hs = hb[o + S2];
      if (hw === SENT) hw = h; if (he === SENT) he = h; if (hn === SENT) hn = h; if (hs === SENT) hs = h;
      const hm = h / 10, lit = ((he - hw) + (hs - hn)) / 10;   // light from the north west: ground rising towards the south east is lit
      let r, g, bl;
      if (layer === 'depth') {
        const bd = bandOf(hm), c = BAND_RGB[bd], sh = 1 + clamp(lit * 0.025, -0.2, 0.2);
        const be = he === h ? bd : bandOf(he / 10), bs = hs === h ? bd : bandOf(hs / 10), k = be !== bd || bs !== bd ? 0.78 : 1;
        r = c[0] * sh * k; g = c[1] * sh * k; bl = c[2] * sh * k;
      } else if (layer === 'places') {
        const sh = 1 + clamp(lit * 0.03, -0.25, 0.25);
        if (hm > -0.3) { r = 96 * sh; g = 92 * sh; bl = 72 * sh; } else { r = 28 * sh; g = 66 * sh; bl = 86 * sh; }
      } else {
        const sh = 1 + clamp(lit * 0.05, -0.38, 0.38);
        if (hm > -0.3) { r = 205 * sh; g = 190 * sh; bl = 140 * sh; }
        else {
          const c = PAL[kb[o]] || PAL[0], dim = 1 - 0.3 * clamp(-hm / 220, 0, 1), sal = clamp(1 - -hm / 25, 0, 1) * 0.28;   // deeper darker, shallows lighter
          r = (c[0] * (1 - sal) + 150 * sal) * sh * dim; g = (c[1] * (1 - sal) + 225 * sal) * sh * dim; bl = (c[2] * (1 - sal) + 225 * sal) * sh * dim;
        }
      }
      d[p] = r; d[p + 1] = g; d[p + 2] = bl; d[p + 3] = 255;
    }
    if (!b.c) { b.c = document.createElement('canvas'); b.c.width = b.c.height = BC; b.ctx = b.c.getContext('2d'); }
    b.ctx.putImageData(img, 0, 0); b.ok = true; b.mip = 0;
  }
  _mip(b, L) {
    for (let l = b.mip + 1; l <= L; l++) {
      const sz = BC >> l; let c = b.mc[l];
      if (!c) { c = b.mc[l] = document.createElement('canvas'); c.width = c.height = sz; }
      const cx = c.getContext('2d'); cx.clearRect(0, 0, sz, sz); cx.imageSmoothingEnabled = true;
      cx.drawImage(l === 1 ? b.c : b.mc[l - 1], 0, 0, sz * 2, sz * 2, 0, 0, sz, sz);
    }
    if (L > b.mip) b.mip = L;
  }
  draw() {
    if (this.dead) return;
    const g = this.g, W = this.W, H = this.H, dpr = this.dpr, s = this.scale; this.frame++; this.more = false;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = UNKNOWN; g.fillRect(0, 0, W, H);
    this._readSub();
    const ox = this.cx - W / 2 / s, oz = this.cz - H / 2 / s;
    this._ground(g, ox, oz);
    this._graticule(g, ox, oz);
    this._unexplored(g, ox, oz);
    this._overlay(g, ox, oz);
    this._chrome(g);
    this.drawnSub.x = this.sub.x; this.drawnSub.z = this.sub.z; this.drawnSub.hd = this.sub.hd;
    if (this.blocks.size > 1500) this._prune();
    if (this.more) this.invalidate();
  }
  _ground(g, ox, oz) {
    const s = this.scale, W = this.W, H = this.H, dpr = this.dpr, bs = BM * s;
    const bx0 = Math.floor(ox / BM), bx1 = Math.floor((ox + W / s) / BM), bz0 = Math.floor(oz / BM), bz1 = Math.floor((oz + H / s) / BM);
    const cellPx = CELL * s, lvl = cellPx >= 1 ? 0 : Math.min(3, Math.floor(Math.log2(1 / cellPx)));
    g.imageSmoothingEnabled = cellPx < 2;
    let budget = 24;
    const one = (b) => {
      if (!b.ok) { if (budget > 0) { budget--; this._build(b); } else { this.more = true; if (!b.c) return; } }
      b.used = this.frame;
      if (lvl > 0) this._mip(b, lvl);
      const x = Math.round((b.bx * BM - ox) * s * dpr) / dpr, z = Math.round((b.bz * BM - oz) * s * dpr) / dpr;
      const x2 = Math.round(((b.bx * BM - ox) * s + bs) * dpr) / dpr, z2 = Math.round(((b.bz * BM - oz) * s + bs) * dpr) / dpr;
      const src = lvl === 0 ? b.c : b.mc[lvl]; if (src && b.ok) g.drawImage(src, x, z, x2 - x, z2 - z);
    };
    if ((bx1 - bx0 + 1) * (bz1 - bz0 + 1) <= this.blocks.size) { for (let bz = bz0; bz <= bz1; bz++) for (let bx = bx0; bx <= bx1; bx++) { const b = this.blocks.get(bkey(bx, bz)); if (b) one(b); } }
    else for (const b of this.blocks.values()) if (b.bx >= bx0 && b.bx <= bx1 && b.bz >= bz0 && b.bz <= bz1) one(b);
  }
  _prune() {
    for (const b of this.blocks.values()) if (b.c && b.used < this.frame - 60) { b.c = null; b.ctx = null; b.mc.length = 0; b.ok = false; b.mip = 0; }
  }
  _graticule(g, ox, oz) {
    const s = this.scale, W = this.W, H = this.H, o = this._o;
    const top = toGeo(ox + W / s / 2, oz, o).lat, bot = toGeo(ox, oz + H / s, o).lat, left = toGeo(ox, oz, o).lon, right = toGeo(ox + W / s, oz, o).lon;
    const mLat = 1852 * s, mLon = (fromGeo(0, 1, o).x - fromGeo(0, 0, o).x) / 60 * s;
    let sLat = GRID[GRID.length - 1], sLon = sLat;
    for (const v of GRID) if (v * mLat >= 120) { sLat = v; break; }
    for (const v of GRID) if (v * mLon >= 120) { sLon = v; break; }
    g.save(); g.lineWidth = 1; g.strokeStyle = 'rgba(159,227,255,.16)'; g.fillStyle = 'rgba(190,235,255,.62)'; g.font = '11px system-ui,sans-serif'; g.textBaseline = 'alphabetic';
    g.beginPath();
    for (let m = Math.ceil(bot * 60 / sLat); m <= Math.floor(top * 60 / sLat); m++) {
      const sy = Math.round((fromGeo(m * sLat / 60, 0, o).z - oz) * s) + 0.5; g.moveTo(0, sy); g.lineTo(W, sy);
    }
    for (let m = Math.ceil(left * 60 / sLon); m <= Math.floor(right * 60 / sLon); m++) {
      const sx = Math.round((fromGeo(0, m * sLon / 60, o).x - ox) * s) + 0.5; g.moveTo(sx, 0); g.lineTo(sx, H);
    }
    g.stroke();
    g.textAlign = 'left';
    for (let m = Math.ceil(bot * 60 / sLat); m <= Math.floor(top * 60 / sLat); m++) {
      const sy = (fromGeo(m * sLat / 60, 0, o).z - oz) * s; g.fillText(fmtLat(m * sLat / 60), 8, sy - 3);
    }
    for (let m = Math.ceil(left * 60 / sLon); m <= Math.floor(right * 60 / sLon); m++) {
      const sx = (fromGeo(0, m * sLon / 60, o).x - ox) * s; g.fillText(fmtLon(m * sLon / 60), sx + 4, 14);
    }
    g.restore();
  }
  /** a quiet "still unexplored" where the map shows nothing: the first unseen spot of a fixed screen grid */
  _unexplored(g) {
    const W = this.W, H = this.H;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 5; i++) {
      const px = W * (0.4 + i * 0.12), pz = H * (0.3 + j * 0.2); this.toWorld(px, pz);
      if (this.cellAt(this._o.x, this._o.z)) continue;
      g.save(); g.textAlign = 'center'; g.fillStyle = 'rgba(159,227,255,.30)'; g.font = '600 26px system-ui,sans-serif'; g.fillText('?', px, pz); g.font = '12px system-ui,sans-serif'; g.fillStyle = 'rgba(159,227,255,.34)'; g.fillText(t('still unexplored'), px, pz + 20); g.restore();
      return;
    }
  }
  _claim(x, y, w, h) {   // reserve a label rectangle; false when it overlaps one that is placed
    const a = this._lr, n = this._nl;
    for (let i = 0; i < n; i++) { const k = i * 4; if (x < a[k] + a[k + 2] && x + w > a[k] && y < a[k + 1] + a[k + 3] && y + h > a[k + 1]) return false; }
    if (n < 160) { const k = n * 4; a[k] = x; a[k + 1] = y; a[k + 2] = w; a[k + 3] = h; this._nl = n + 1; }
    return true;
  }
  _label(g, text, sx, sy, up, color, w) {
    if (!w) w = g.measureText(text).width;
    const x = sx - w / 2, y = up ? sy - 12 - 15 : sy + 10;
    if (!this._claim(x - 2, y, w + 4, 15)) return;
    g.lineWidth = 3; g.strokeStyle = 'rgba(3,20,32,.85)'; g.strokeText(text, sx, y + 12); g.fillStyle = color; g.fillText(text, sx, y + 12);
  }
  _icon(g, ic, sx, sy, size, dim) {
    const k = size / 24, dpr = this.dpr;
    g.setTransform(dpr * k, 0, 0, dpr * k, dpr * (sx - 12 * k), dpr * (sy - 12 * k));
    g.lineWidth = 2 / k; g.strokeStyle = 'rgba(3,20,32,.9)'; g.fillStyle = ic.c; g.globalAlpha = dim ? 0.7 : 1;
    const path = ic.p || (ic.p = new Path2D(ic.d)); g.stroke(path); g.fill(path); g.globalAlpha = 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  _overlay(g, ox, oz) {
    const s = this.scale, W = this.W, H = this.H, o = this._o, sub = this.sub, tg = getTarget(), places = this.layer === 'places';
    this._nl = 0;
    g.save(); g.font = '12px system-ui,sans-serif'; g.textAlign = 'center';
    const sx0 = (sub.x - ox) * s, sz0 = (sub.z - oz) * s;
    // track: a dotted line of where the sub has been
    if (this.track && trackLen() > 1) {
      g.beginPath(); g.lineCap = 'round'; g.lineWidth = 2.4; g.strokeStyle = 'rgba(255,210,31,.8)'; g.setLineDash([0.1, 6]);
      const p = this._tp;
      for (let i = 0, n = trackLen(); i < n; i++) { trackAt(i, p); const x = (p.x - ox) * s, y = (p.z - oz) * s; if (i) g.lineTo(x, y); else g.moveTo(x, y); }
      g.lineTo(sx0, sz0); g.stroke(); g.setLineDash([]);
    }
    // route to the target
    if (tg) {
      const tx = (tg.x - ox) * s, tz = (tg.z - oz) * s;
      g.beginPath(); g.lineWidth = 2; g.strokeStyle = 'rgba(255,210,31,.9)'; g.setLineDash([9, 6]); g.moveTo(sx0, sz0); g.lineTo(tx, tz); g.stroke(); g.setLineDash([]);
      this._label(g, targetName(tg) + ' \u00b7 ' + fmtDist(Math.hypot(tg.x - sub.x, tg.z - sub.z)), tx, tz, true, '#ffd21f');
    }
    // beacons
    const bc = getBeacons();
    for (let i = 0; i < bc.length; i++) {
      const b = bc[i], x = (b.x - ox) * s, y = (b.z - oz) * s; if (x < -40 || y < -40 || x > W + 40 || y > H + 40) continue;
      this._diamond(g, x, y, 8, '#7fe3ff');
      this._label(g, beaconName(b), x, y, true, '#bdf0ff');
    }
    // landmarks, the rarest first (they claim their labels first)
    const lms = this.lms, minPrio = s < 0.05 ? 3 : 0, labelAll = s > 0.25 || (places && s > 0.07), labelMain = s > 0.1 || (places && s > 0.04);
    for (let i = 0; i < lms.length; i++) {
      const l = lms[i]; if (l.prio < minPrio) break;
      const x = (l.x - ox) * s, y = (l.z - oz) * s; if (x < -30 || y < -30 || x > W + 30 || y > H + 40) continue;
      this._icon(g, l.icon, x, y, l.prio >= 4 ? 18 : l.prio === 3 ? 16 : 14, false);
      if (labelAll || (labelMain && l.prio >= 2) || (l.prio >= 4 && s > 0.04)) { if (!l.w) l.w = g.measureText(l.name).width; this._label(g, l.name, x, y, true, l.rare ? '#ffd21f' : '#eaf8ff', l.w); }
    }
    // the target ring
    if (tg) { const tx = (tg.x - ox) * s, tz = (tg.z - oz) * s; g.beginPath(); g.lineWidth = 2; g.strokeStyle = '#ffd21f'; g.arc(tx, tz, 13, 0, 6.2832); g.stroke(); if (tg.kind === 'point') { g.beginPath(); g.arc(tx, tz, 2.5, 0, 6.2832); g.fillStyle = '#ffd21f'; g.fill(); } }
    // the sub: reveal radius and arrow
    const rr = this.sm && this.sm.CFG ? this.sm.CFG.reveal * s : 0;
    if (rr > 8) { g.beginPath(); g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,.22)'; g.arc(sx0, sz0, rr, 0, 6.2832); g.stroke(); }
    g.save(); g.translate(sx0, sz0); g.rotate(sub.hd * Math.PI / 180);
    g.beginPath(); g.moveTo(0, -12); g.lineTo(8, 10); g.lineTo(0, 5.5); g.lineTo(-8, 10); g.closePath();
    g.lineWidth = 2; g.strokeStyle = 'rgba(3,20,32,.9)'; g.lineJoin = 'round'; g.stroke(); g.fillStyle = '#fff'; g.fill(); g.restore();
    // cursor: a small crosshair (mouse) or the map centre (touch)
    if (this.cur.on) {
      const cx = (this.cur.x - ox) * s, cz = (this.cur.z - oz) * s;
      g.beginPath(); g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,255,255,.85)';
      g.moveTo(cx - 11, cz); g.lineTo(cx - 4, cz); g.moveTo(cx + 4, cz); g.lineTo(cx + 11, cz); g.moveTo(cx, cz - 11); g.lineTo(cx, cz - 4); g.moveTo(cx, cz + 4); g.lineTo(cx, cz + 11); g.stroke();
    }
    g.restore();
  }
  _diamond(g, x, y, r, c) {
    g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r * 0.8, y); g.lineTo(x, y + r); g.lineTo(x - r * 0.8, y); g.closePath();
    g.lineWidth = 2; g.strokeStyle = 'rgba(3,20,32,.9)'; g.stroke(); g.fillStyle = c; g.fill();
  }
  /** scale bar (bottom left) and north marker (top right) */
  _chrome(g) {
    const W = this.W, H = this.H, s = this.scale;
    let len = NICE[0]; for (const n of NICE) if (n * s <= 150) len = n;
    const px = len * s, x = 16, y = H - 24;
    g.save(); g.lineWidth = 2; g.strokeStyle = '#dff6ff'; g.fillStyle = '#dff6ff'; g.font = '12px system-ui,sans-serif'; g.textAlign = 'left';
    g.shadowColor = 'rgba(3,20,32,.9)'; g.shadowBlur = 3;
    g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x, y); g.lineTo(x + px, y); g.lineTo(x + px, y - 5); g.stroke();
    g.fillText(fmtDist(len), x, y - 9);
    const nx = W - (W < 520 ? 62 : 84), ny = 40;
    g.shadowBlur = 0; g.beginPath(); g.arc(nx, ny, 17, 0, 6.2832); g.fillStyle = 'rgba(3,20,32,.55)'; g.fill(); g.lineWidth = 1; g.strokeStyle = 'rgba(159,227,255,.35)'; g.stroke();
    g.beginPath(); g.moveTo(nx, ny - 11); g.lineTo(nx + 4.5, ny + 1); g.lineTo(nx - 4.5, ny + 1); g.closePath(); g.fillStyle = '#ff6a5a'; g.fill();
    g.fillStyle = '#dff6ff'; g.textAlign = 'center'; g.font = '600 11px system-ui,sans-serif'; g.fillText('N', nx, ny + 13);
    g.restore();
  }

  // ---- picking ----
  /** the landmark or beacon under a screen point within `r` px: { kind: 'landmark' | 'beacon', ref } or null */
  pick(px, pz, r = 20) {
    const s = this.scale, ox = this.cx - this.W / 2 / s, oz = this.cz - this.H / 2 / s;
    let best = null, bd = r * r;
    const bc = getBeacons();
    for (let i = 0; i < bc.length; i++) { const dx = (bc[i].x - ox) * s - px, dz = (bc[i].z - oz) * s - pz, d = dx * dx + dz * dz; if (d <= bd) { bd = d; best = { kind: 'beacon', ref: bc[i] }; } }
    const minPrio = s < 0.05 ? 3 : 0;
    for (let i = 0; i < this.lms.length; i++) {
      const l = this.lms[i]; if (l.prio < minPrio) break;
      const dx = (l.x - ox) * s - px, dz = (l.z - oz) * s - pz, d = dx * dx + dz * dz; if (d <= bd) { bd = d; best = { kind: 'landmark', ref: l }; }
    }
    return best;
  }

  destroy() {
    this.dead = true; cancelAnimationFrame(this.raf); clearInterval(this.liveT); clearTimeout(this.loadT); clearTimeout(this.lmT);
    this.tiles.clear(); this.ver.clear(); this.blocks.clear(); this.lms = [];
  }
}
