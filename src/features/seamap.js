/**
 * Discovered map (storage layer): remembers what the player has seen, as heights, terrain kind and landmarks, in IndexedDB (src/seamap-store.js).
 * The values are sampled once, when a cell comes within REVEAL metres of the sub (the mini sub counts while it is detached), and then frozen: later
 * changes to the world generator never touch a stored cell. The map view (features/map-view.jsx) reads it through `game.seamap.readRect` / `bounds`.
 *
 * The world is kept per seed (main.js keeps the seed in localStorage 'drift-seed'; `?seed=N` plays another one), like the region table (regions-store.js). Only when storage is unavailable (`game.worldKept` false) nothing is stored.
 * Cost: a 1 Hz scan that checks ~100 cells against a bit mask and samples at most MAX_SAMPLES new ones; the landmark query runs when the sub has moved
 * LM_STEP metres. Tiles are loaded on demand (cells are skipped until their tile is in memory), written in batches every FLUSH_MS and on pagehide.
 * Reading for a view: an index of the stored tile keys (one keys-only query, kept up to date while exploring) tells which tiles exist; readRect decodes
 * at most `budget` of them per call into a small LRU (tiles in memory are used as they are, they may be newer than the stored ones).
 * Debug: `__game.seamap` = { tiles, scan(), flush(), stats(), forget(), cell(x, z), landmarks(), readRect(), bounds(), stopped, enabled }.
 */
import { bus } from '../bus.js';
import { registerSetting } from '../settings.js';
import { FORMAT, TILE, CELLS, CELL, KIND, newTile, encode, decode, pack, unpack, openSeamap, tileKey, getRecord, getRecords, listKeys, putRecords, deleteSeed, seedStats } from '../seamap-store.js';

export const CFG = { reveal: 80, scanMs: 1000, maxSamples: 48, lmStep: 20, flushMs: 5000, keepTiles: 400, keepDist: 1500, keepRead: 8000 };
const KIND_MIN = 0.35;   // a biome weight below this does not name the cell

let game = null, db = null, seed = 0, enabled = false, stopped = false, persistAsked = false;
const tiles = new Map();   // key -> tile | null (loading)
const dirty = new Set();
const seenLm = new Set();  // type:x:z of landmarks already stored (this session)
const cache = new Map();   // key -> tile decoded for a map view (LRU by insertion order); a tile that changes in memory is dropped from it
const known = new Map();   // cx,cz (numeric) -> 1: every tile that has data (stored or new); bnd = their extent in tile units
const bnd = { c0: 1e9, r0: 1e9, c1: -1e9, r1: -1e9 };
let indexP = null;
const nk = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768);
function addKnown(cx, cz) {
  const k = nk(cx, cz); if (known.has(k)) return;
  known.set(k, 1);
  if (cx < bnd.c0) bnd.c0 = cx; if (cx > bnd.c1) bnd.c1 = cx; if (cz < bnd.r0) bnd.r0 = cz; if (cz > bnd.r1) bnd.r1 = cz;
}
/** the key index of the stored tiles of this seed: loaded once (keys only), merged with the tiles created since */
function loadIndex() {
  return indexP ||= (async () => {
    try { if (db) for (const key of await listKeys(db, seed)) { const p = String(key).split(':'); addKnown(+p[p.length - 2], +p[p.length - 1]); } } catch {}
  })();
}
let scanT = 0, lmX = 1e9, lmZ = 1e9, flushTimer = 0, flushing = false;
const W = {};

registerSetting({ id: 'misc.forgetMap', group: 'Misc', label: 'Forget the discovered map of this seed (stored tiles; the map is built again as you explore). Maps keep whatever world was live when the ground was seen, so changed debug settings stay in old tiles.', type: 'action', button: 'Forget map', run: () => game && game.seamap.forget() });

/** terrain kind id (index into KIND) at (x, z) from the live generator */
function kindAt(field, x, z) {
  field.biomeAt(x, z, W);
  let best = 0, bw = KIND_MIN;
  for (const [name, w] of [['vent', W.vent], ['magma', W.magma], ['cave', W.cave], ['trench', W.trench], ['wreck', W.wreck], ['bigreef', W.bigreef], ['reef', W.reef], ['meadow', W.meadow], ['deep', W.deep]]) {
    if (w > bw) { bw = w; best = KIND.indexOf(name); }
  }
  return best;
}

function ensure(cx, cz) {
  const key = tileKey(seed, cx, cz);
  if (tiles.has(key)) return tiles.get(key);
  tiles.set(key, null);
  (async () => {
    let t = null;
    try { const rec = db && await getRecord(db, key); const raw = rec && await unpack(rec); t = raw && decode(raw, cx, cz); } catch {}
    tiles.set(key, t || newTile(cx, cz));
  })();
  return null;
}

function markDirty(t) {
  t.dirty = true; dirty.add(t); addKnown(t.cx, t.cz); cache.delete(tileKey(seed, t.cx, t.cz));
  if (!flushTimer) flushTimer = setTimeout(() => flush(), CFG.flushMs);
}

/**
 * The stored tiles inside the rectangle (metres) that have data: { tiles: [tile], landmarks: [{ type, id, kind, x, z }], missing }. Tiles in memory are returned as they
 * are (live, newer than the stored ones; read only), the others are decoded from IndexedDB into a small LRU, at most `budget` per call, nearest the rectangle centre
 * first; `missing` is how many are still to read (call again). `have(cx, cz)` (optional) names tiles the caller already holds: they are not returned again
 * (except live ones from memory), so a view that keeps its own tiles can read an area bigger than the LRU in successive calls. Never touches the generator and never blocks: all waits are IndexedDB reads.
 */
async function readRect(x0, z0, x1, z1, { budget = 256, have } = {}) {
  const out = { tiles: [], landmarks: [], missing: 0 };
  if (!enabled || !db) return out;
  await loadIndex();
  const c0 = Math.floor(x0 / TILE), c1 = Math.floor(x1 / TILE), r0 = Math.floor(z0 / TILE), r1 = Math.floor(z1 / TILE);
  const want = [];
  if ((c1 - c0 + 1) * (r1 - r0 + 1) <= known.size * 2) { for (let cz = r0; cz <= r1; cz++) for (let cx = c0; cx <= c1; cx++) if (known.has(nk(cx, cz))) want.push(cx, cz); }
  else for (const k of known.keys()) { const cx = Math.floor(k / 65536) - 32768, cz = (k % 65536) - 32768; if (cx >= c0 && cx <= c1 && cz >= r0 && cz <= r1) want.push(cx, cz); }
  const need = [];
  for (let i = 0; i < want.length; i += 2) {
    const cx = want[i], cz = want[i + 1], key = tileKey(seed, cx, cz), mem = tiles.get(key);
    if (mem) { if (mem.m || mem.lm.length) out.tiles.push(mem); continue; }
    if (have && have(cx, cz)) continue;   // the caller keeps this one already
    const c = cache.get(key);
    if (c) { cache.delete(key); cache.set(key, c); out.tiles.push(c); continue; }
    need.push(cx, cz);
  }
  if (need.length) {
    const mx = (x0 + x1) / 2 / TILE - 0.5, mz = (z0 + z1) / 2 / TILE - 0.5, order = [];
    for (let i = 0; i < need.length; i += 2) order.push([need[i], need[i + 1], Math.hypot(need[i] - mx, need[i + 1] - mz)]);
    order.sort((a, b) => a[2] - b[2]);
    const take = order.slice(0, Math.max(1, budget)); out.missing = order.length - take.length;
    try {
      const recs = await getRecords(db, take.map((o) => tileKey(seed, o[0], o[1])));
      for (let i = 0; i < take.length; i += 64) {
        const part = take.slice(i, i + 64), raws = await Promise.all(part.map((o, j) => unpack(recs[i + j]).catch(() => null)));
        part.forEach((o, j) => {
          const key = tileKey(seed, o[0], o[1]), mem = tiles.get(key);
          if (mem) { out.tiles.push(mem); return; }
          const t = raws[j] && decode(raws[j], o[0], o[1]);
          if (t) { cache.set(key, t); out.tiles.push(t); }
        });
      }
    } catch { out.missing = 0; }
    while (cache.size > CFG.keepRead) cache.delete(cache.keys().next().value);
  }
  for (const t of out.tiles) for (const l of t.lm) if (l.x >= x0 && l.x <= x1 && l.z >= z0 && l.z <= z1) out.landmarks.push(l);
  return out;
}

/** the extent of the discovered tiles in metres { x0, z0, x1, z1, tiles }, or null when nothing is stored */
async function bounds() {
  if (!enabled || !db) return null;
  await loadIndex();
  return known.size ? { x0: bnd.c0 * TILE, z0: bnd.r0 * TILE, x1: (bnd.c1 + 1) * TILE, z1: (bnd.r1 + 1) * TILE, tiles: known.size } : null;
}

/** reveal the ground around (x, z): sample the cells that were never seen, up to the per-scan budget */
function reveal(x, z) {
  const R = CFG.reveal, field = game.field;
  let budget = CFG.maxSamples;
  const c0 = Math.floor((x - R) / TILE), c1 = Math.floor((x + R) / TILE), r0 = Math.floor((z - R) / TILE), r1 = Math.floor((z + R) / TILE);
  for (let cz = r0; cz <= r1; cz++) for (let cx = c0; cx <= c1; cx++) {
    const t = ensure(cx, cz);
    if (!t || t.m === 0xffff) continue;
    for (let j = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) {
      const bit = 1 << (j * CELLS + i);
      if (t.m & bit) continue;
      const wx = cx * TILE + (i + 0.5) * CELL, wz = cz * TILE + (j + 0.5) * CELL;
      if (Math.hypot(wx - x, wz - z) > R) continue;
      if (budget-- <= 0) return;
      t.h[j * CELLS + i] = Math.max(-32768, Math.min(32767, Math.round(field.heightAt(wx, wz) * 10)));
      t.k[j * CELLS + i] = kindAt(field, wx, wz);
      t.m |= bit; markDirty(t);
    }
  }
}

/** store the landmarks whose disc reaches the reveal radius, once each, in the tile that holds their centre */
function landmarks(x, z) {
  for (const f of game.field.featuresNear(x, z, CFG.reveal) || []) {
    const k = f.type + ':' + Math.round(f.x) + ':' + Math.round(f.z);
    if (seenLm.has(k)) continue;
    const t = ensure(Math.floor(f.x / TILE), Math.floor(f.z / TILE));
    if (!t) { lmX = 1e9; continue; }   // tile still loading: ask again on the next scan
    seenLm.add(k);
    if (t.lm.some((l) => l.type === f.type && Math.round(l.x) === Math.round(f.x) && Math.round(l.z) === Math.round(f.z))) continue;
    const raw = f.f || {};
    t.lm.push({ type: String(f.type), id: f.id == null ? undefined : String(f.id), kind: raw.kind ? String(raw.kind) : undefined, x: f.x, z: f.z });
    markDirty(t);
  }
}

function evict(x, z) {
  if (tiles.size <= CFG.keepTiles) return;
  for (const [key, t] of tiles) {
    if (!t || t.dirty) continue;
    if (Math.hypot((t.cx + 0.5) * TILE - x, (t.cz + 0.5) * TILE - z) > CFG.keepDist) tiles.delete(key);
  }
}

/** write the dirty tiles in one batch; `sync` (pagehide) skips compression so the put is issued before the page goes */
async function flush(sync) {
  clearTimeout(flushTimer); flushTimer = 0;
  if (!db || stopped || flushing || !dirty.size) return;
  flushing = true;
  const batch = [...dirty]; dirty.clear();
  try {
    const recs = [];
    for (const t of batch) {
      t.dirty = false;
      const raw = encode(t), p = sync ? { z: 0, d: raw } : await pack(raw);
      recs.push({ key: tileKey(seed, t.cx, t.cz), seed, cx: t.cx, cz: t.cz, v: FORMAT, z: p.z, d: p.d });
    }
    const put = putRecords(db, recs);
    if (!persistAsked) { persistAsked = true; try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch {} }
    await put;
  } catch (e) {
    for (const t of batch) { t.dirty = true; dirty.add(t); }
    if (e && (e.name === 'QuotaExceededError' || (e.name === 'AbortError' && /quota/i.test(String(e.message))))) stopped = true;   // out of room: stop writing, nothing shown
  }
  flushing = false;
  if (dirty.size && !stopped && !flushTimer) flushTimer = setTimeout(() => flush(), CFG.flushMs);
}

function scan() {
  if (!enabled || !db || stopped) return;
  const p = game.active.pos, x = p.x, z = p.z;
  reveal(x, z);
  if (Math.hypot(x - lmX, z - lmZ) >= CFG.lmStep) { lmX = x; lmZ = z; landmarks(x, z); }
  evict(x, z);
}

export default {
  name: 'seamap',
  async init(g) {
    game = g; seed = g.field.seed;
    enabled = g.worldKept;
    g.seamap = {
      tiles, scan, flush: () => flush(), get stopped() { return stopped; }, get enabled() { return enabled && !!db; }, CFG,
      /** { tiles, bytes, deflated } stored for this seed */
      stats: async () => (db ? seedStats(db, seed) : null),
      /** frozen { h (m), kind } of the cell holding (x, z), or null when it was never seen */
      cell(x, z) {
        const cx = Math.floor(x / TILE), cz = Math.floor(z / TILE), t = tiles.get(tileKey(seed, cx, cz));
        if (!t) return null;
        const i = Math.min(CELLS - 1, Math.floor((x - cx * TILE) / CELL)), j = Math.min(CELLS - 1, Math.floor((z - cz * TILE) / CELL)), n = j * CELLS + i;
        return t.m & (1 << n) ? { h: t.h[n] / 10, kind: KIND[t.k[n]] } : null;
      },
      /** every stored landmark of the tiles in memory */
      landmarks() { const out = []; for (const t of tiles.values()) if (t) out.push(...t.lm); return out; },
      readRect, bounds,
      async forget() { tiles.clear(); dirty.clear(); seenLm.clear(); cache.clear(); known.clear(); indexP = null; bnd.c0 = bnd.r0 = 1e9; bnd.c1 = bnd.r1 = -1e9; lmX = lmZ = 1e9; if (db) await deleteSeed(db, seed); bus.emit('seamap'); },
    };
    if (!enabled) return;
    db = await openSeamap();
    addEventListener('pagehide', () => flush(true));
    addEventListener('visibilitychange', () => { if (document.hidden) flush(true); });
  },
  update(dt) {
    scanT += dt * 1000;
    if (scanT < CFG.scanMs) return;
    scanT = 0; scan();
  },
};
