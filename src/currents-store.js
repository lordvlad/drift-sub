/**
 * Discovered ocean currents (the player's memory of where the water flows, not the currents themselves: those are a pure function of the seed, src/currents.js).
 * A set of 64 m cells of the canonical (wrapped) world: a cell is marked when the sub has been in the stretch of a ribbon that covers it (features/currents.js). The cells are grouped in
 * 16 x 16 chunks (1024 m, 32 bytes of bitmap, 78 x 78 chunks make the round world), kept in a Map; a chunk carries a version that the map views compare to know what to repaint.
 * Persistence: localStorage `drift-currents-<seed>` = 'v1:' + base64 of the chunks, each [ci, cj, 4 bytes mask of the non-zero bitmap bytes, the non-zero bytes]: a handful of KB for hours of
 * drifting, bounded at MAX_CHUNKS (3500 chunks, about 130 KB binary: more is ignored, never an error). Pure module (no DOM): the unit script imports it.
 */
import { WORLD_P, HALF, wrap } from './world-size.js';

export const CELL = 64, CH = 16, NC = WORLD_P / CELL / CH, MAX_CHUNKS = 3500, VERSION = 'v1:';   // 1248 cells and 78 chunks per side
const cellOf = (v) => Math.floor((wrap(v) + HALF) / CELL);   // 0..1247

export class CurrentStore {
  constructor() { this.chunks = new Map(); this.ver = 0; this.cells = 0; this.dirty = false; this.full = false; }
  /** chunk record or undefined; ci, cj in 0..NC-1 */
  chunk(ci, cj) { return this.chunks.get(ci * NC + cj); }
  /** is the 64 m cell holding (x, z) (frame coordinates) discovered */
  has(x, z) {
    const ix = cellOf(x), iz = cellOf(z), c = this.chunks.get((ix >> 4) * NC + (iz >> 4));
    if (!c) return false;
    const n = (iz & 15) * 16 + (ix & 15); return (c.b[n >> 3] & (1 << (n & 7))) !== 0;
  }
  /** version of the 1024 m chunk that holds (x, z): 0 when it has no cells; changes whenever a cell of it is added (map caches compare it) */
  verAt(x, z) { const c = this.chunks.get((cellOf(x) >> 4) * NC + (cellOf(z) >> 4)); return c ? c.ver : 0; }
  /** does any cell of the 1024 m chunk that holds (x, z) exist */
  near(x, z) { return this.chunks.has((cellOf(x) >> 4) * NC + (cellOf(z) >> 4)); }
  /** mark the cell holding (x, z); true when it was new */
  mark(x, z) {
    const ix = cellOf(x), iz = cellOf(z), key = (ix >> 4) * NC + (iz >> 4);
    let c = this.chunks.get(key);
    if (!c) {
      if (this.chunks.size >= MAX_CHUNKS) { this.full = true; return false; }
      c = { ci: ix >> 4, cj: iz >> 4, b: new Uint8Array(32), ver: 0 }; this.chunks.set(key, c);
    }
    const n = (iz & 15) * 16 + (ix & 15), m = 1 << (n & 7);
    if (c.b[n >> 3] & m) return false;
    c.b[n >> 3] |= m; c.ver = ++this.ver; this.cells++; this.dirty = true; return true;
  }
  clear() { this.chunks.clear(); this.ver++; this.cells = 0; this.dirty = true; this.full = false; }
  /** string for localStorage ('' when empty) */
  encode() {
    if (!this.chunks.size) return '';
    const out = [];
    for (const c of this.chunks.values()) {
      let mask = 0; for (let i = 0; i < 32; i++) if (c.b[i]) mask |= 1 << i;   // (bit 31 makes the mask negative: it is written as 4 bytes below)
      out.push(c.ci, c.cj, mask & 255, (mask >>> 8) & 255, (mask >>> 16) & 255, (mask >>> 24) & 255);
      for (let i = 0; i < 32; i++) if (c.b[i]) out.push(c.b[i]);
    }
    let s = ''; for (let i = 0; i < out.length; i += 8192) s += String.fromCharCode.apply(null, out.slice(i, i + 8192));
    return VERSION + (typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'latin1').toString('base64'));
  }
  /** replace the content from a stored string; false (and an empty set) when it is not a valid v1 string */
  decode(str) {
    this.clear(); this.dirty = false;
    if (typeof str !== 'string' || !str.startsWith(VERSION)) return false;
    try {
      const raw = typeof atob === 'function' ? atob(str.slice(VERSION.length)) : Buffer.from(str.slice(VERSION.length), 'base64').toString('latin1');
      let p = 0; const n = raw.length;
      while (p + 6 <= n && this.chunks.size < MAX_CHUNKS) {
        const ci = raw.charCodeAt(p++), cj = raw.charCodeAt(p++), mask = raw.charCodeAt(p) | (raw.charCodeAt(p + 1) << 8) | (raw.charCodeAt(p + 2) << 16) | (raw.charCodeAt(p + 3) << 24); p += 4;
        if (ci >= NC || cj >= NC) throw new Error('chunk out of range');
        const b = new Uint8Array(32);
        for (let i = 0; i < 32; i++) if (mask & (1 << i)) { if (p >= n) throw new Error('short'); b[i] = raw.charCodeAt(p++); this.cells += popcount(b[i]); }
        this.chunks.set(ci * NC + cj, { ci, cj, b, ver: ++this.ver });
      }
      return true;
    } catch { this.chunks.clear(); this.cells = 0; this.ver++; return false; }
  }
  get size() { return this.chunks.size; }
}
const popcount = (v) => { v = v - ((v >> 1) & 0x55); v = (v & 0x33) + ((v >> 2) & 0x33); return (v + (v >> 4)) & 0x0f; };
