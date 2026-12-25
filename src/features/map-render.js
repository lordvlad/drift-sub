/**
 * Map view engine (canvas, no Preact): draws the discovered map of `game.seamap` and everything on it. The panel (map-view.jsx) owns the DOM around it.
 *
 * Ground: the world is cut into blocks of 32 x 32 cells (512 m). A block is painted once into a 32 x 32 px canvas (1 px per 16 m cell, unknown cells transparent)
 * for the current layer and drawn scaled to the screen (crisp cells when zoomed in, 1/2 1/4 1/8 mip canvases when zoomed out), so panning is a few drawImage calls
 * and 100+ km2 of ground never means per-cell work per frame. Blocks are rebuilt lazily (budgeted per frame) when their tiles change.
 * Layers: terrain, depth, places and climate (the discovered cells coloured by the climate zone weights of src/climate.js, sampled on a 9 x 9 grid per block and interpolated; repainted when the
 * debug setting `world.climate` changes the field).
 * Tiles come from `game.seamap.readRect` (the discovered extent in the background, nearest the view first); the tiles around the sub are re-read once a second
 * while the panel is open, so the ground fills in live. Drawing happens only when something changed (dirty flag, one rAF).
 *
 * The world is a torus (world-size.js): the view lives in the sub's unbounded frame and nothing is clamped, so panning across the seam just goes on. Tiles, blocks, landmarks, buoys and the
 * target are stored canonical; a block is painted once (cache keyed by canonical block index) and drawn at every visible copy, the other things likewise. The graticule follows the
 * latitude fold of nav.js (strips of 180 degrees, the longitude labels jump by 180 over a pole). Zoomed all the way out (`minScale`: one lap fits the stage) the map is the ATLAS: the whole
 * world once, framed, with the share of it discovered (`game.seamap.percent()`).
 */
import { t, nameOf, locale } from '../i18n.js';
import { KIND, CELL, TILE } from '../seamap-store.js';
import { RARE_WRECKS } from '../wrecks/data.js';
import { paintCells, chevrons } from './currents.js';
import { fmtLat, fmtLon, fmtDist, getBeacons, getTarget, trackLen, trackAt, beaconName, targetName, dist, navOrigin, DEG_PER_M, M_PER_DEG } from '../nav.js';
import { climateAt, climateEpoch } from '../climate.js';
import { WORLD_P, HALF, wrapOn, wrapIdx, frameShift } from '../world-size.js';

const BC = 32, BM = BC * CELL, S2 = BC + 2, SENT = -32768;
const TN = WORLD_P / TILE, BN = WORLD_P / BM;   // tiles (64 m) and blocks (512 m) around the world
const tk = (ti, tj) => (ti + 32768) * 65536 + (tj + 32768);
const bkey = (bx, bz) => (bx + 4096) * 8192 + (bz + 4096);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const JUMP = 3000;   // m: two track points further apart than this are a teleport, not a stretch of line

export const SCALE_MIN = 0.002, SCALE_MAX = 3;   // px per metre (the floor of the atlas scale, see MapView.minScale)
export const LAYERS = ['terrain', 'depth', 'places', 'climate'];

// ---- landmark types: [label key, icon, priority] (types of field.featuresNear) ----
const LM = {
  wreck: ['Wreck', 'ship', 3], volcano: ['Volcano', 'tri', 4], vent: ['Vent', 'flame', 2], magma: ['Magma rift', 'flame', 2],
  bigreef: ['Reef', 'ring', 2], garden: ['Rock garden', 'ring', 2], meadow: ['Seagrass meadow', 'ring', 1],
  cave: ['Cave', 'arch', 2], arch: ['Arch', 'arch', 2], bridge: ['Rock bridge', 'arch', 2], bluehole: ['Blue hole', 'arch', 2],
  canyon: ['Canyon', 'dia', 2], trench: ['Trench', 'dia', 2], dropoff: ['Drop-off', 'dia', 1], seamount: ['Seamount', 'dia', 2], terrace: ['Terrace', 'dia', 1],
  stacks: ['Sea stacks', 'dia', 1], basalt: ['Basalt field', 'dia', 1], mushroom: ['Mushroom rock', 'dia', 1],
  ruin: ['Ruin', 'col', 2], ruincity: ['Sunken city', 'col', 4], islet: ['Islet', 'isl', 4], volisland: ['Volcanic island', 'isl', 4], cay: ['Cay', 'isl', 4], mangrove: ['Mangrove coast', 'isl', 4], iceberg: ['Iceberg', 'isl', 3],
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
const PAL = [[52, 124, 138], [26, 62, 112], [70, 172, 150], [92, 192, 140], [212, 128, 70], [226, 78, 50], [116, 104, 150], [32, 34, 92], [150, 138, 110], [104, 170, 76], [122, 138, 70]];   // by KIND index (mangrove: murky olive green)
const BANDS = [10, 25, 50, 100, 200, 400];
const BAND_RGB = [[196, 184, 138], [124, 214, 226], [78, 184, 206], [46, 148, 186], [32, 112, 168], [26, 78, 138], [22, 52, 102], [16, 30, 66]];   // land, then the depth bands
const bandOf = (hm) => { if (hm > -0.3) return 0; const d = -hm; let i = 0; while (i < BANDS.length && d >= BANDS[i]) i++; return i + 1; };
export const BAND_LABELS = BANDS;
export const bandColor = (i) => 'rgb(' + BAND_RGB[i].join() + ')';
const UNKNOWN = '#06141e';
const ZONE_RGB = [[206, 232, 246], [118, 146, 178], [176, 202, 96], [44, 192, 162]];   // climate layer: polar pale ice-blue, temperate soft blue-grey, subtropical yellow-green, tropical warm turquoise-green (order of ZONES in data/climates.js)
/** css colour of a zone id of the climate layer (the legend of the panel) */
export const ZONE_COLOR = { polar: 'rgb(' + ZONE_RGB[0] + ')', temperate: 'rgb(' + ZONE_RGB[1] + ')', subtropical: 'rgb(' + ZONE_RGB[2] + ')', tropical: 'rgb(' + ZONE_RGB[3] + ')' };
const NICE = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
const GRID = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600, 1200, 2700, 5400];   // arc minutes (1 arc minute = 3.7 m; the last steps are 20, 45 and 90 degrees for the atlas)

export class MapView {
  /** hooks: { onView(frac), onCursor(x, z | null), onLms(), onBounds(b) } */
  constructor(canvas, game, hooks = {}) {
    this.cv = canvas; this.g = canvas.getContext('2d', { alpha: false }); this.game = game; this.hk = hooks; this.sm = game.seamap;
    this.W = 300; this.H = 300; this.dpr = 1;
    this.cx = 0; this.cz = 0; this.scale = 0.5; this.atlas = false; this.pct = -1;
    this.layer = 'terrain'; this.track = true; this.showCur = true;
    this.cblocks = new Map(); this._cimg = new ImageData(BC, BC); this._cox = 0; this._coz = 0;
    this.tiles = new Map(); this.ver = new Map(); this.blocks = new Map();
    this.lms = []; this.lmVer = 0; this.lmT = 0;
    this.bounds = null; this.loading = false; this.reload = false; this.dead = false;
    this.cur = { on: false, x: 0, z: 0 }; this.touch = false;
    this._have = (cx, cz) => this.tiles.has(tk(cx, cz));
    this.raf = 0; this.frame = 0; this.more = false; this.loadT = 0;
    this._h = new Int16Array(S2 * S2); this._k = new Uint8Array(S2 * S2); this._img = new ImageData(BC, BC);
    this._lr = new Float32Array(4 * 160); this._nl = 0; this._o = {}; this._cell = { h: 0, kind: '' }; this._tp = { x: 0, z: 0, t: 0 };
    this._cg = new Float32Array(9 * 9 * 4); this._cs = { w: {} }; this._ce = -1;   // climate layer: zone weights on a 9 x 9 grid of 64 m over a block, the sampler, the climate epoch the blocks were painted at
    this._r = { bx0: 0, bx1: 0, bz0: 0, bz1: 0 };
    this.sub = { x: 0, z: 0, hd: 0 }; this.drawnSub = { x: 1e9, z: 1e9, hd: 0 };
    this.liveT = setInterval(() => this._live(), 1000);
    this.resize();
  }

  // ---- view ----
  resize() {
    const r = this.cv.getBoundingClientRect(); if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = r.width; this.H = r.height; this.dpr = dpr; if (this.scale < this.minScale) this.scale = this.minScale;
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
    this._viewChanged(); this.invalidate();
  }
  /** the smallest scale: one whole lap fits the stage (the atlas); without wrapping the old floor */
  get minScale() { return wrapOn() ? clamp((Math.min(this.W, this.H) - 120) / WORLD_P, SCALE_MIN, 0.06) : 0.012; }
  get frac() { const m = this.minScale; return Math.log(this.scale / m) / Math.log(SCALE_MAX / m); }
  setFrac(f) { const m = this.minScale; this.setScale(m * Math.pow(SCALE_MAX / m, clamp(f, 0, 1))); }
  setScale(s, sx = this.W / 2, sz = this.H / 2) {
    s = clamp(s, this.minScale, SCALE_MAX); if (s === this.scale) return;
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
  setLayer(l) { if (l === this.layer) return; this.layer = l; this._ce = climateEpoch(); for (const b of this.blocks.values()) { b.ok = false; b.mip = 0; } this.invalidate(); }
  setTrack(on) { this.track = on; this.invalidate(); }
  /** the ocean currents layer (only what the sub has discovered) on / off */
  setCurrents(on) { this.showCur = on; this.invalidate(); }

  /** read the discovered extent, frame it and start reading tiles */
  async start() {
    this._readSub();
    if (this.sm && this.sm.enabled) { if (this.sm.ready) await this.sm.ready(); this.bounds = await this.sm.bounds(); if (this.dead) return; }
    if (this.hk.onBounds) this.hk.onBounds(this.bounds);
    this.fit(this.bounds); this.load();
  }

  // ---- data ----
  /** frozen cell { h metres, kind } at (x, z) or null; the returned object is reused */
  cellAt(x, z) {
    const gi = Math.floor(x / CELL), gj = Math.floor(z / CELL), t0 = this.tiles.get(tk(wrapIdx(gi >> 2, TN), wrapIdx(gj >> 2, TN)));   // x, z: frame metres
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
          r = await this.sm.readRect(x0, z0, x1, z1, { budget: this.atlas ? 640 : 192, have: this._have });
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
    { const st = this.game.currents && this.game.currents.store; if (st && st.ver !== this.curVer) { this.curVer = st.ver; if (this.showCur) this.invalidate(); } }
    this._readSub(); const d = this.drawnSub;
    if (Math.abs(this.sub.x - d.x) > 0.5 / this.scale || Math.abs(this.sub.z - d.z) > 0.5 / this.scale || Math.abs(this.sub.hd - d.hd) > 1) this.invalidate();
    if (this.atlas && this._pctNow() !== this.pct) this.invalidate();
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
      const gj = gj0 + jj, tj = wrapIdx(gj >> 2, TN), lj = gj & 3;
      for (let ii = 0; ii < S2; ii++) {
        const gi = gi0 + ii, t0 = tiles.get(tk(wrapIdx(gi >> 2, TN), tj)), n = lj * 4 + (gi & 3), o = jj * S2 + ii;
        if (t0 && (t0.m & (1 << n))) { hb[o] = t0.h[n]; kb[o] = t0.k[n]; } else hb[o] = SENT;
      }
    }
    const img = this._img, d = img.data, layer = this.layer, cg = this._cg;
    if (layer === 'climate') this._climGrid(b);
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
      } else if (layer === 'climate') {   // zone colours by the blended weights of the field (bilinear between the 64 m grid points), hillshade and depth lightly
        const cu = (ii - 0.5) / 4, cv = (jj - 0.5) / 4, i0 = cu | 0, j0 = cv | 0, fu = cu - i0, fv = cv - j0, q = (j0 * 9 + i0) * 4;
        const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
        let cr = 0, cgr = 0, cbl = 0;
        for (let k = 0; k < 4; k++) { const w = w00 * cg[q + k] + w10 * cg[q + 4 + k] + w01 * cg[q + 36 + k] + w11 * cg[q + 40 + k], c = ZONE_RGB[k]; cr += w * c[0]; cgr += w * c[1]; cbl += w * c[2]; }
        const sh = 1 + clamp(lit * 0.03, -0.22, 0.22);
        if (hm > -0.3) { r = (cr * 0.45 + 84) * sh; g = (cgr * 0.45 + 78) * sh; bl = (cbl * 0.45 + 64) * sh; }
        else { const dim = 1 - 0.18 * clamp(-hm / 220, 0, 1); r = cr * sh * dim; g = cgr * sh * dim; bl = cbl * sh * dim; }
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
  /** the climate layer's zone weights of a block on a 9 x 9 grid of 64 m (81 `climateAt` calls instead of one per cell: the weights vary over ~900 m); frame coordinates of the canonical block */
  _climGrid(b) {
    const cg = this._cg, o = this._cs, x0 = b.bx * BM, z0 = b.bz * BM, st = BM / 8;
    for (let j = 0; j < 9; j++) for (let i = 0; i < 9; i++) {
      climateAt(x0 + i * st, z0 + j * st, o); const p = (j * 9 + i) * 4, w = o.w;
      cg[p] = w.polar; cg[p + 1] = w.temperate; cg[p + 2] = w.subtropical; cg[p + 3] = w.tropical;
    }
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
  _isAtlas() { return wrapOn() && this.scale <= this.minScale * 1.001; }
  _pctNow() { const sm = this.sm; return sm && sm.percent ? Math.round(sm.percent() * 1000) / 1000 : 0; }
  /** the block indices (frame) the view covers; in the atlas only the one lap around the centre */
  _range(ox, oz) {
    const s = this.scale, r = this._r; let x0 = ox, x1 = ox + this.W / s, z0 = oz, z1 = oz + this.H / s;
    if (this.atlas) { x0 = Math.max(x0, this.cx - HALF); x1 = Math.min(x1, this.cx + HALF); z0 = Math.max(z0, this.cz - HALF); z1 = Math.min(z1, this.cz + HALF); }
    r.bx0 = Math.floor(x0 / BM); r.bx1 = Math.floor(x1 / BM); r.bz0 = Math.floor(z0 / BM); r.bz1 = Math.floor(z1 / BM); return r;
  }
  /** atlas caption under the framed world */
  _atlasText(g) {
    const W = this.W, H = this.H, p = this.pct = this._pctNow(), d = p < 0.1 ? 3 : p < 10 ? 2 : 1;
    const txt = t('{p} % of the world discovered', { p: p.toLocaleString(locale(), { minimumFractionDigits: d, maximumFractionDigits: d }) });
    g.save(); g.textAlign = 'center'; g.font = '600 14px system-ui,sans-serif'; g.fillStyle = '#dff6ff'; g.shadowColor = 'rgba(3,20,32,.9)'; g.shadowBlur = 4;
    g.fillText(txt, W / 2, Math.min(H - 12, H / 2 + WORLD_P * this.scale / 2 + 26)); g.restore();
  }
  draw() {
    if (this.dead) return;
    const g = this.g, W = this.W, H = this.H, dpr = this.dpr, s = this.scale; this.frame++; this.more = false;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = UNKNOWN; g.fillRect(0, 0, W, H);
    if (this.layer === 'climate') { const ce = climateEpoch(); if (ce !== this._ce) { this._ce = ce; for (const b of this.blocks.values()) { b.ok = false; b.mip = 0; } } }   // the debug setting world.climate changed the field
    this._readSub();
    const ox = this.cx - W / 2 / s, oz = this.cz - H / 2 / s, atlas = this.atlas = this._isAtlas(), L = WORLD_P * s;
    if (atlas) { g.save(); g.beginPath(); g.rect(W / 2 - L / 2, H / 2 - L / 2, L, L); g.clip(); }   // the atlas shows one lap, once
    this._ground(g, ox, oz);
    if (this.showCur) this._currents(g, ox, oz);
    this._graticule(g, ox, oz);
    if (!atlas) this._unexplored(g, ox, oz);
    if (this.showCur) this._arrows(g, ox, oz);
    this._overlay(g, ox, oz);
    if (atlas) { g.restore(); g.lineWidth = 1; g.strokeStyle = 'rgba(159,227,255,.45)'; g.strokeRect(W / 2 - L / 2 - 0.5, H / 2 - L / 2 - 0.5, L + 1, L + 1); }
    this._chrome(g);
    this.drawnSub.x = this.sub.x; this.drawnSub.z = this.sub.z; this.drawnSub.hd = this.sub.hd;
    if (this.blocks.size > 1500) this._prune();
    if (this.more) this.invalidate();
  }
  _ground(g, ox, oz) {
    const s = this.scale, dpr = this.dpr, bs = BM * s, on = wrapOn(), r = this._range(ox, oz), bx0 = r.bx0, bx1 = r.bx1, bz0 = r.bz0, bz1 = r.bz1;
    const cellPx = CELL * s, lvl = cellPx >= 1 ? 0 : Math.min(3, Math.floor(Math.log2(1 / cellPx)));
    g.imageSmoothingEnabled = cellPx < 2;
    let budget = 24;
    const one = (b, bx, bz) => {   // b: the canonical block (painted once); bx, bz: the block index of the copy to draw, in the frame of the view
      if (!b.ok) { if (budget > 0) { budget--; this._build(b); } else { this.more = true; if (!b.c) return; } }
      b.used = this.frame;
      if (lvl > 0) this._mip(b, lvl);
      const x = Math.round((bx * BM - ox) * s * dpr) / dpr, z = Math.round((bz * BM - oz) * s * dpr) / dpr;
      const x2 = Math.round(((bx * BM - ox) * s + bs) * dpr) / dpr, z2 = Math.round(((bz * BM - oz) * s + bs) * dpr) / dpr;
      const src = lvl === 0 ? b.c : b.mc[lvl]; if (src && b.ok) g.drawImage(src, x, z, x2 - x, z2 - z);
    };
    if ((bx1 - bx0 + 1) * (bz1 - bz0 + 1) <= this.blocks.size) { for (let bz = bz0; bz <= bz1; bz++) for (let bx = bx0; bx <= bx1; bx++) { const b = this.blocks.get(bkey(wrapIdx(bx, BN), wrapIdx(bz, BN))); if (b) one(b, bx, bz); } }
    else {
      const N = on ? BN : 1e9;   // every copy of a loaded block that the view covers
      for (const b of this.blocks.values()) {
        const kx0 = Math.ceil((bx0 - b.bx) / N), kx1 = Math.floor((bx1 - b.bx) / N), kz0 = Math.ceil((bz0 - b.bz) / N), kz1 = Math.floor((bz1 - b.bz) / N);
        for (let kz = kz0; kz <= kz1; kz++) for (let kx = kx0; kx <= kx1; kx++) one(b, b.bx + kx * N, b.bz + kz * N);
      }
    }
  }
  _cpaint = (i, j, r, g, b, a) => {   // one 16 m cell of a currents block
    const d = this._cimg.data, p = ((j - this._coz) * BC + (i - this._cox)) * 4;
    d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = a * 255;
  };
  /** discovered currents: a 32 x 32 px canvas per 512 m block (1 px per 16 m cell, the flow speed shades it), drawn smoothed under the graticule; blocks are rebuilt when the chunk's version changes */
  _currents(g, ox, oz) {
    const cu = this.game.currents, st = cu && cu.store; if (!st || !st.cells) return;
    const s = this.scale, dpr = this.dpr, bs = BM * s, r = this._range(ox, oz), bx0 = r.bx0, bx1 = r.bx1, bz0 = r.bz0, bz1 = r.bz1;
    g.imageSmoothingEnabled = true; let budget = 10;
    for (let bz = bz0; bz <= bz1; bz++) for (let bx = bx0; bx <= bx1; bx++) {
      const cbx = wrapIdx(bx, BN), cbz = wrapIdx(bz, BN), x0 = cbx * BM, z0 = cbz * BM, ver = st.verAt(x0 + BM / 2, z0 + BM / 2);   // the canonical block: painted once, drawn at every copy
      if (!ver) continue;
      const key = bkey(cbx, cbz); let b = this.cblocks.get(key);
      if (!b) this.cblocks.set(key, b = { c: null, ver: -1, used: 0 });
      if (b.ver !== ver) {
        if (budget <= 0) { this.more = true; if (!b.c) continue; } else {
          budget--; const img = this._cimg; img.data.fill(0); this._cox = cbx * BC; this._coz = cbz * BC;
          paintCells(x0, z0, x0 + BM, z0 + BM, CELL, this._cpaint);
          if (!b.c) { b.c = document.createElement('canvas'); b.c.width = b.c.height = BC; }
          b.c.getContext('2d').putImageData(img, 0, 0); b.ver = ver;
        }
      }
      b.used = this.frame;
      const x = Math.round((bx * BM - ox) * s * dpr) / dpr, z = Math.round((bz * BM - oz) * s * dpr) / dpr;
      g.drawImage(b.c, x, z, bs + 0.5, bs + 0.5);
    }
    if (this.cblocks.size > 800) for (const [k, b] of this.cblocks) if (b.used < this.frame - 60) this.cblocks.delete(k);
  }
  /** chevrons along the discovered centrelines, one per group (128 m grid doubled until the groups are ~56 px apart on screen) */
  _arrows(g, ox, oz) {
    const cu = this.game.currents, st = cu && cu.store; if (!st || !st.cells) return;
    const s = this.scale; let G = 128; while (G * s < 56) G *= 2;
    if (G * s > 520) return;
    g.save(); g.lineJoin = 'round'; g.lineCap = 'round';
    chevrons(ox, oz, ox + this.W / s, oz + this.H / s, G, (x, z, dx, dz, sp) => {
      const sz = Math.min(11, 6 + sp * 1.6);
      g.save(); g.translate((x - ox) * s, (z - oz) * s); g.rotate(Math.atan2(dx, -dz));
      g.beginPath(); g.moveTo(-sz * 0.8, sz * 0.5); g.lineTo(0, -sz * 0.7); g.lineTo(sz * 0.8, sz * 0.5);
      g.lineWidth = 3.4; g.strokeStyle = 'rgba(3,20,32,.62)'; g.stroke(); g.lineWidth = 1.7; g.strokeStyle = 'rgba(236,250,255,.9)'; g.stroke(); g.restore();
    });
    g.restore();
  }
  _prune() {
    for (const b of this.blocks.values()) if (b.c && b.used < this.frame - 60) { b.c = null; b.ctx = null; b.mc.length = 0; b.ok = false; b.mip = 0; }
  }
  _graticule(g, ox, oz) {
    const s = this.scale, W = this.W, H = this.H, D = DEG_PER_M, og = navOrigin(this._o), lat0 = og.lat, lon0 = og.lon;
    const mm = M_PER_DEG / 60 * s, lx = this.atlas ? W / 2 - WORLD_P * s / 2 + 6 : 8;   // px per arc minute, the same on both axes; the latitude labels sit inside the framed world in the atlas
    let st = GRID[GRID.length - 1]; for (const v of GRID) if (v * mm >= 120) { st = v; break; }
    const phiTop = lat0 - oz * D, phiBot = lat0 - (oz + H / s) * D, lonL = lon0 + ox * D, lonR = lon0 + (ox + W / s) * D;
    g.save(); g.lineWidth = 1; g.strokeStyle = 'rgba(159,227,255,.16)'; g.fillStyle = 'rgba(190,235,255,.62)'; g.font = '11px system-ui,sans-serif'; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    // the latitude is a triangle wave: every strip n (180 degrees of unfolded latitude phi, from -90 + 180 n) is one hemisphere-wide band; odd strips are mirrored and their longitudes are 180 off
    for (let n = Math.floor((phiBot + 90) / 180), n1 = Math.floor((phiTop + 90) / 180); n <= n1; n++) {
      const phA = Math.min(phiTop, 180 * n + 90), phB = Math.max(phiBot, 180 * n - 90); if (phA <= phB) continue;
      const odd = n & 1, sg = odd ? -1 : 1, flip = odd ? 180 : 0;
      const yA = Math.max(0, ((lat0 - phA) / D - oz) * s), yB = Math.min(H, ((lat0 - phB) / D - oz) * s);   // the part of the strip on screen
      const la = sg * (phA - 180 * n), lb = sg * (phB - 180 * n), m0 = Math.ceil(Math.min(la, lb) * 60 / st - 1e-7), m1 = Math.floor(Math.max(la, lb) * 60 / st + 1e-7);
      const k0 = Math.ceil((lonL + flip) * 60 / st - 1e-7), k1 = Math.floor((lonR + flip) * 60 / st + 1e-7);
      g.beginPath();
      for (let m = m0; m <= m1; m++) { const y = Math.round(((lat0 - (180 * n + sg * (m * st / 60))) / D - oz) * s) + 0.5; g.moveTo(0, y); g.lineTo(W, y); }
      for (let m = k0; m <= k1; m++) { const x = Math.round(((m * st / 60 - lon0 - flip) / D - ox) * s) + 0.5; g.moveTo(x, yA); g.lineTo(x, yB); }
      g.stroke();
      for (let m = m0; m <= m1; m++) { const y = ((lat0 - (180 * n + sg * (m * st / 60))) / D - oz) * s; g.fillText(fmtLat(m * st / 60), lx, y - 3); }
      for (let m = k0; m <= k1; m++) { const x = ((m * st / 60 - lon0 - flip) / D - ox) * s; g.fillText(fmtLon(m * st / 60), x + 4, yA + 14); }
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
    const s = this.scale, W = this.W, H = this.H, sub = this.sub, tg = getTarget(), places = this.layer === 'places';
    const P = wrapOn() ? WORLD_P : 1e12, vx1 = ox + W / s, vz1 = oz + H / s, mg = 40 / s;   // P: the world's width (every object is drawn at each copy that is on screen); mg: a margin in metres
    this._nl = 0;
    g.save(); g.font = '12px system-ui,sans-serif'; g.textAlign = 'center';
    const sx0 = (sub.x - ox) * s, sz0 = (sub.z - oz) * s;
    // track: a dotted line of where the sub has been (the sub's own frame, drawn at every copy; a teleport breaks the line)
    if (this.track && trackLen() > 1) {
      g.lineCap = 'round'; g.lineWidth = 2.4; g.strokeStyle = 'rgba(255,210,31,.8)'; g.setLineDash([0.1, 6]);
      const p = this._tp, n = trackLen(), ext = 12000;
      for (let kz = Math.ceil((oz - ext - sub.z) / P), kz1 = Math.floor((vz1 + ext - sub.z) / P); kz <= kz1; kz++) for (let kx = Math.ceil((ox - ext - sub.x) / P), kx1 = Math.floor((vx1 + ext - sub.x) / P); kx <= kx1; kx++) {
        const cx = kx * P - ox, cz = kz * P - oz; let lx = 0, lz = 0;
        g.beginPath();
        for (let i = 0; i < n; i++) { trackAt(i, p); const x = (p.x + cx) * s, y = (p.z + cz) * s; if (i && Math.abs(p.x - lx) + Math.abs(p.z - lz) < JUMP) g.lineTo(x, y); else g.moveTo(x, y); lx = p.x; lz = p.z; }
        if (Math.abs(sub.x - lx) + Math.abs(sub.z - lz) < JUMP) g.lineTo((sub.x + cx) * s, (sub.z + cz) * s);
        g.stroke();
      }
      g.setLineDash([]);
    }
    // route to the target: the copy of it nearest the sub; while the autopilot flies, its planned route (the rest of it, in the sub's frame) instead of the straight line
    if (tg) {
      const tx = (tg.x + frameShift(tg.x, sub.x) - ox) * s, tz = (tg.z + frameShift(tg.z, sub.z) - oz) * s, ap = this.game.autopilot, R = ap && ap.active && ap.route.length > 3 ? ap.route : null;
      g.beginPath(); g.lineWidth = 2; g.setLineDash([9, 6]);
      if (R) { g.strokeStyle = 'rgba(127,220,255,.95)'; g.moveTo(sx0, sz0); for (let i = Math.min(ap.seg + 1, (R.length >> 1) - 1); i < R.length >> 1; i++) g.lineTo((R[2 * i] - ox) * s, (R[2 * i + 1] - oz) * s); }
      else { g.strokeStyle = 'rgba(255,210,31,.9)'; g.moveTo(sx0, sz0); g.lineTo(tx, tz); }
      g.stroke(); g.setLineDash([]);
      this._label(g, targetName(tg) + ' \u00b7 ' + fmtDist(dist(sub.x, sub.z, tg.x, tg.z)), tx, tz, true, '#ffd21f');
    }
    // beacons
    const bc = getBeacons();
    for (let i = 0; i < bc.length; i++) {
      const b = bc[i];
      for (let kz = Math.ceil((oz - mg - b.z) / P), kz1 = Math.floor((vz1 + mg - b.z) / P); kz <= kz1; kz++) for (let kx = Math.ceil((ox - mg - b.x) / P), kx1 = Math.floor((vx1 + mg - b.x) / P); kx <= kx1; kx++) {
        const x = (b.x + kx * P - ox) * s, y = (b.z + kz * P - oz) * s;
        this._diamond(g, x, y, 8, '#7fe3ff');
        this._label(g, beaconName(b), x, y, true, '#bdf0ff');
      }
    }
    // landmarks, the rarest first (they claim their labels first)
    const lms = this.lms, minPrio = s < 0.05 ? 3 : 0, labelAll = s > 0.25 || (places && s > 0.07), labelMain = s > 0.1 || (places && s > 0.04);
    for (let i = 0; i < lms.length; i++) {
      const l = lms[i]; if (l.prio < minPrio) break;
      for (let kz = Math.ceil((oz - mg - l.z) / P), kz1 = Math.floor((vz1 + mg - l.z) / P); kz <= kz1; kz++) for (let kx = Math.ceil((ox - mg - l.x) / P), kx1 = Math.floor((vx1 + mg - l.x) / P); kx <= kx1; kx++) {
        const x = (l.x + kx * P - ox) * s, y = (l.z + kz * P - oz) * s;
        this._icon(g, l.icon, x, y, l.prio >= 4 ? 18 : l.prio === 3 ? 16 : 14, false);
        if (labelAll || (labelMain && l.prio >= 2) || (l.prio >= 4 && s > 0.04)) { if (!l.w) l.w = g.measureText(l.name).width; this._label(g, l.name, x, y, true, l.rare ? '#ffd21f' : '#eaf8ff', l.w); }
      }
    }
    // the target ring (every copy)
    if (tg) {
      for (let kz = Math.ceil((oz - mg - tg.z) / P), kz1 = Math.floor((vz1 + mg - tg.z) / P); kz <= kz1; kz++) for (let kx = Math.ceil((ox - mg - tg.x) / P), kx1 = Math.floor((vx1 + mg - tg.x) / P); kx <= kx1; kx++) {
        const tx = (tg.x + kx * P - ox) * s, tz = (tg.z + kz * P - oz) * s;
        g.beginPath(); g.lineWidth = 2; g.strokeStyle = '#ffd21f'; g.arc(tx, tz, 13, 0, 6.2832); g.stroke();
        if (tg.kind === 'point') { g.beginPath(); g.arc(tx, tz, 2.5, 0, 6.2832); g.fillStyle = '#ffd21f'; g.fill(); }
      }
    }
    // the sub: reveal radius and arrow (every copy that is on screen)
    const rr = this.sm && this.sm.CFG ? this.sm.CFG.reveal * s : 0, ms = mg + (this.sm && this.sm.CFG ? this.sm.CFG.reveal : 0);
    for (let kz = Math.ceil((oz - ms - sub.z) / P), kz1 = Math.floor((vz1 + ms - sub.z) / P); kz <= kz1; kz++) for (let kx = Math.ceil((ox - ms - sub.x) / P), kx1 = Math.floor((vx1 + ms - sub.x) / P); kx <= kx1; kx++) {
      const ax = sx0 + kx * P * s, az = sz0 + kz * P * s;
      if (rr > 8) { g.beginPath(); g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,.22)'; g.arc(ax, az, rr, 0, 6.2832); g.stroke(); }
      g.save(); g.translate(ax, az); g.rotate(sub.hd * Math.PI / 180);
      g.beginPath(); g.moveTo(0, -12); g.lineTo(8, 10); g.lineTo(0, 5.5); g.lineTo(-8, 10); g.closePath();
      g.lineWidth = 2; g.strokeStyle = 'rgba(3,20,32,.9)'; g.lineJoin = 'round'; g.stroke(); g.fillStyle = '#fff'; g.fill(); g.restore();
    }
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
    if (this.atlas) this._atlasText(g);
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
    const s = this.scale, ox = this.cx - this.W / 2 / s, oz = this.cz - this.H / 2 / s, wx = ox + px / s, wz = oz + pz / s;   // the copy of each object nearest the pointer
    let best = null, bd = r * r;
    const bc = getBeacons();
    for (let i = 0; i < bc.length; i++) { const dx = (bc[i].x + frameShift(bc[i].x, wx) - ox) * s - px, dz = (bc[i].z + frameShift(bc[i].z, wz) - oz) * s - pz, d = dx * dx + dz * dz; if (d <= bd) { bd = d; best = { kind: 'beacon', ref: bc[i] }; } }
    const minPrio = s < 0.05 ? 3 : 0;
    for (let i = 0; i < this.lms.length; i++) {
      const l = this.lms[i]; if (l.prio < minPrio) break;
      const dx = (l.x + frameShift(l.x, wx) - ox) * s - px, dz = (l.z + frameShift(l.z, wz) - oz) * s - pz, d = dx * dx + dz * dz; if (d <= bd) { bd = d; best = { kind: 'landmark', ref: l }; }
    }
    return best;
  }

  destroy() {
    this.dead = true; cancelAnimationFrame(this.raf); clearInterval(this.liveT); clearTimeout(this.loadT); clearTimeout(this.lmT);
    this.tiles.clear(); this.ver.clear(); this.blocks.clear(); this.cblocks.clear(); this.lms = [];
  }
}
