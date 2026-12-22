/**
 * Region profiles: which submarine kind's terrain character made each 256 m cell of the world (312 x 312 cells around: indices wrap, see world-size.js).
 *
 * The world is a pure function of (seed, region profiles, x, z). A cell is given the active sub's profile the first time anything looks at it
 * (together with its eight neighbours, so a cell's blend never depends on a later decision) and keeps it for good: swapping subs only changes
 * cells nobody has looked at yet. The table is persisted per seed (see regions-store.js), so revisiting an area after a reload gives the same
 * ground. A player who never swaps has one profile everywhere, which is bit-identical to the old single-profile world.
 *
 * Where cells of different profiles meet, the base seabed blends over a band of about 2 * BAND metres across the border (the border itself is
 * made wavy by a slow noise so it does not follow the grid). `at(x, z)` returns the profile when there is nothing to blend, else null with the
 * weights in `n` / `ids` / `ws` (valid until the next `at` call).
 */
import { wrapCell } from './world-size.js';
export const CELL = 256;
const INV = 1 / CELL;
const BAND = 60, JIT = 30;                 // blend half-width and border wobble (m); JIT + BAND <= CELL / 2 keeps the cell centres pure
const MAX_CELLS = 100000;                  // bound of the table: a whole world has 97,344 cells (312 x 312), so nothing is ever forgotten; the oldest decisions would go first
const PURE = BAND + JIT;
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const ckey = (ix, iz) => (wrapCell(ix) + 32768) * 65536 + (wrapCell(iz) + 32768);   // the world is periodic: cells one lap apart are the same cell

/**
 * @param profs array of profile objects indexed by their `id`
 * @param wobble (x, z) -> [-1, 1], a slow smooth noise
 */
export function createRegions(profs, wobble) {
  const table = new Map();                 // cell key -> profile id (insertion order = age)
  const infos = new Map();                 // cell key -> { id, uni }: own id and whether all eight neighbours share it
  let lastKey = NaN, lastInfo = null;
  let mx = NaN, mz = NaN, mP = null;       // the last point that had a single profile (heightAt, rockAt and reefAt ask for the same point in a row)
  const R = {
    active: profs[0],
    version: 0,                            // bumps whenever a cell is decided
    onDirty: null,                         // called (no arguments) whenever a cell is decided
    n: 0, ids: new Int8Array(9), ws: new Float64Array(9),
    get size() { return table.size; },
  };

  function resolve(ix, iz) {
    const k = ckey(ix, iz);
    let v = table.get(k);
    if (v === undefined) {
      v = R.active.id; table.set(k, v); R.version++;
      if (table.size > MAX_CELLS) evict();
      if (R.onDirty) R.onDirty();
    }
    return v;
  }
  function evict() {
    let drop = table.size - Math.floor(MAX_CELLS * 0.9);
    for (const k of table.keys()) { if (drop-- <= 0) break; table.delete(k); }
    infos.clear(); lastKey = NaN; lastInfo = null; mx = NaN;
  }
  function infoOf(ix, iz) {
    const k = ckey(ix, iz);
    if (k === lastKey) return lastInfo;
    let inf = infos.get(k);
    if (inf === undefined) {
      const id = resolve(ix, iz); let uni = true;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (resolve(ix + dx, iz + dz) !== id) uni = false;
      inf = { id, uni };
      if (infos.size >= 8192) infos.clear();
      infos.set(k, inf);
    }
    lastKey = k; lastInfo = inf;
    return inf;
  }

  /** the profile of cell (ix, iz) (decides it and its neighbours if nobody has yet) */
  R.cell = (ix, iz) => profs[infoOf(ix, iz).id];
  /** decide cell (ix, iz) and its neighbours now (with the active profile) */
  R.touch = (ix, iz) => { infoOf(ix, iz); };

  R.at = (x, z) => {
    if (x === mx && z === mz) return mP;
    const ix = Math.floor(x * INV), iz = Math.floor(z * INV), inf = infoOf(ix, iz);
    if (inf.uni) { mx = x; mz = z; return mP = profs[inf.id]; }
    const lx = x - ix * CELL, lz = z - iz * CELL;
    if (lx >= PURE && lx <= CELL - PURE && lz >= PURE && lz <= CELL - PURE) { mx = x; mz = z; return mP = profs[inf.id]; }
    mx = NaN;
    const j = wobble(x, z) * JIT, ids = R.ids, ws = R.ws;
    let n = 0, sum = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const x0 = (ix + dx) * CELL, z0 = (iz + dz) * CELL;
      const ex = Math.max(x0 - x, x - (x0 + CELL)), ez = Math.max(z0 - z, z - (z0 + CELL));
      const sd = ex < 0 && ez < 0 ? Math.max(ex, ez) : Math.hypot(Math.max(ex, 0), Math.max(ez, 0));   // signed distance to the cell (negative inside)
      const w = 1 - sstep(-BAND, BAND, sd + j);
      if (w <= 0) continue;
      const id = resolve(ix + dx, iz + dz);
      let s = 0; while (s < n && ids[s] !== id) s++;
      if (s === n) { ids[n] = id; ws[n] = 0; n++; }
      ws[s] += w; sum += w;
    }
    if (n === 1) return profs[ids[0]];   // (not memoised: only the single-profile cases above are)
    for (let i = 0; i < n; i++) ws[i] /= sum;
    R.n = n;
    return null;
  };

  /** compact, JSON-safe snapshot: rows of [iz, ix0, len, id, ix0, len, id, ...] (runs of equal profile along x) */
  R.export = () => {
    const rows = new Map();
    for (const [k, id] of table) {
      const ix = Math.floor(k / 65536) - 32768, iz = (k % 65536) - 32768;
      let r = rows.get(iz); if (!r) rows.set(iz, r = []);
      r.push(ix, id);
    }
    const out = [];
    for (const iz of [...rows.keys()].sort((a, b) => a - b)) {
      const r = rows.get(iz), idx = []; for (let i = 0; i < r.length; i += 2) idx.push(i);
      idx.sort((a, b) => r[a] - r[b]);
      const row = [iz];
      let i = 0;
      while (i < idx.length) {
        const ix0 = r[idx[i]], id = r[idx[i] + 1]; let len = 1;
        while (i + len < idx.length && r[idx[i + len]] === ix0 + len && r[idx[i + len] + 1] === id) len++;
        row.push(ix0, len, id); i += len;
      }
      out.push(row);
    }
    return { v: 1, r: out };
  };
  /** load a snapshot made by export(); cells already decided keep their profile. Returns the number of cells added. */
  R.import = (data) => {
    let added = 0;
    if (!data || data.v !== 1 || !Array.isArray(data.r)) return 0;
    for (const row of data.r) {
      if (!Array.isArray(row)) continue;
      const iz = row[0];
      for (let i = 1; i + 2 < row.length; i += 3) for (let k = 0; k < row[i + 1]; k++) {
        const key = ckey(row[i] + k, iz);
        if (!profs[row[i + 2]] || table.has(key)) continue;
        table.set(key, row[i + 2]); added++;
      }
    }
    if (added) { infos.clear(); lastKey = NaN; lastInfo = null; mx = NaN; R.version++; }
    return added;
  };
  return R;
}
