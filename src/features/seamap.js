/**
 * Discovered map (storage layer): remembers what the player has seen, as heights, terrain kind and landmarks, in IndexedDB (src/seamap-store.js).
 * The values are sampled once, when a cell comes within REVEAL metres of the sub (the mini sub counts while it is detached), and then frozen: later
 * changes to the world generator never touch a stored cell. The map view (features/map-view.jsx) reads it through `game.seamap.readRect` / `bounds`.
 *
 * The world is a torus (world-size.js): tiles are stored under CANONICAL indices cx, cz in [-624, 624) (`wrapIdx(i, 1248)`), landmarks under canonical x, z (`wrap`).
 * Everything that takes a position takes a FRAME coordinate (the unbounded one the sub moves in) and wraps it, so a reveal that straddles the seam touches the tiles on both
 * sides exactly once, and a second lap finds the ground already seen. Results carry canonical tiles / landmarks: show a copy with `frameShift(c, near)` added.
 *
 * The world is kept per seed (main.js keeps the seed in localStorage 'drift-seed'; `?seed=N` plays another one), like the region table (regions-store.js). Only when storage is unavailable (`game.worldKept` false) nothing is stored.
 * Cost: a 1 Hz scan that checks ~100 cells against a bit mask and samples at most MAX_SAMPLES new ones; the landmark query runs when the sub has moved
 * LM_STEP metres. Tiles are loaded on demand (cells are skipped until their tile is in memory), written in batches every FLUSH_MS and on pagehide.
 * Reading for a view: an index of the stored tile keys (one keys-only query, kept up to date while exploring) tells which tiles exist; readRect decodes
 * at most `budget` of them per call into a small LRU (tiles in memory are used as they are, they may be newer than the stored ones).
 * Records from before the world was round that lie outside [-624, 624) are folded into their canonical tile once, when the index loads.
 * Debug: `__game.seamap` = { tiles, scan(), flush(), stats(), forget(), cell(x, z), tileAt(cx, cz), tileCount(), percent(), onCount(fn), ready(), landmarks(), readRect(), bounds(), stopped, enabled }.
 */
import { bus } from '../bus.js';
import { registerSetting } from '../settings.js';
import { wrap, wrapIdx, wrapOn, shortest, frameShift, WORLD_P } from '../world-size.js';
import { FORMAT, TILE, CELLS, CELL, KIND, WORLD_TILES, TOTAL_TILES, newTile, mergeTile, encode, decode, pack, unpack, openSeamap, tileKey, getRecord, getRecords, listKeys, putRecords, deleteKeys, deleteSeed, seedStats } from '../seamap-store.js';

export const CFG = { reveal: 80, scanMs: 1000, maxSamples: 48, lmStep: 20, flushMs: 5000, keepTiles: 400, keepDist: 1500, keepRead: 8000 };
const KIND_MIN = 0.35;   // a biome weight below this does not name the cell
const HT = WORLD_TILES / 2;

let game = null, db = null, seed = 0, enabled = false, stopped = false, persistAsked = false;
const tiles = new Map();   // canonical key -> tile | null (loading)
const dirty = new Set();
const seenLm = new Set();  // type:x:z (canonical, rounded) of landmarks already stored (this session)
const cache = new Map();   // key -> tile decoded for a map view (LRU by insertion order); a tile that changes in memory is dropped from it
const known = new Map();   // cx,cz (numeric, canonical) -> 1: every tile that has data (stored or new)
const colN = new Int32Array(WORLD_TILES), rowN = new Int32Array(WORLD_TILES);   // known tiles per canonical column / row: the extent of the map is the circle minus its largest empty gap
const bnd = { c0: 1e9, r0: 1e9, c1: -1e9, r1: -1e9 };   // plain extent, only used while the debug switch world.wrap is off
const CNT = { tiles: 0, percent: 0 }, listeners = new Set();
let countDirty = false, indexP = null;
const nk = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768);
function addKnown(cx, cz) {
  const k = nk(cx, cz); if (known.has(k)) return;
  known.set(k, 1); countDirty = true;
  colN[cx + HT]++; rowN[cz + HT]++;   // (out of range indices, only with the wrap switch off, are ignored by the typed arrays)
  if (cx < bnd.c0) bnd.c0 = cx; if (cx > bnd.c1) bnd.c1 = cx; if (cz < bnd.r0) bnd.r0 = cz; if (cz > bnd.r1) bnd.r1 = cz;
}
const percent = () => (known.size / TOTAL_TILES) * 100;
function notify() {
  countDirty = false; CNT.tiles = known.size; CNT.percent = percent();
  for (const fn of listeners) { try { fn(CNT); } catch {} }
}
const inWorld = (c) => c >= -HT && c < HT;
/** the key index of the stored tiles of this seed: loaded once (keys only), merged with the tiles created since */
function loadIndex() {
  return indexP ||= (async () => {
    try {
      const legacy = [];
      if (db) for (const key of await listKeys(db, seed)) {
        const p = String(key).split(':'), cx = +p[p.length - 2], cz = +p[p.length - 1];
        if (!wrapOn() || (inWorld(cx) && inWorld(cz))) addKnown(cx, cz); else legacy.push(key, cx, cz);
      }
      if (legacy.length) await migrate(legacy);
    } catch {}
    notify();
  })();
}
/** records from the endless world that lie outside the canonical range: folded into their canonical tile (cells and landmarks only they have), then removed */
async function migrate(list) {
  const drop = [], puts = [];
  for (let i = 0; i < list.length; i += 3) {
    const lcx = list[i + 1], lcz = list[i + 2], cx = wrapIdx(lcx, WORLD_TILES), cz = wrapIdx(lcz, WORLD_TILES), ck = tileKey(seed, cx, cz);
    const old = decode(await unpack(await getRecord(db, list[i])), lcx, lcz);
    if (old) {
      let t = tiles.get(ck); const live = !!t;
      if (!t) { const raw = await unpack(await getRecord(db, ck)); t = (raw && decode(raw, cx, cz)) || newTile(cx, cz); }
      if (mergeTile(t, old)) { if (live) markDirty(t); else { addKnown(cx, cz); puts.push(t); } }
    }
    drop.push(list[i]);
  }
  if (puts.length) {
    const recs = [];
    for (const t of puts) { const p = await pack(encode(t)); recs.push({ key: tileKey(seed, t.cx, t.cz), seed, cx: t.cx, cz: t.cz, v: FORMAT, z: p.z, d: p.d }); }
    await putRecords(db, recs);
  }
  await deleteKeys(db, drop);
}
let scanT = 0, lmX = 1e9, lmZ = 1e9, flushTimer = 0, flushing = false;
const W = {};

registerSetting({ id: 'misc.forgetMap', group: 'Misc', label: 'Forget the discovered map of this seed (stored tiles; the map is built again as you explore). Maps keep whatever world was live when the ground was seen, so changed debug settings stay in old tiles.', type: 'action', button: 'Forget map', run: () => game && game.seamap.forget() });

/** terrain kind id (index into KIND) at (x, z) from the live generator */
function kindAt(field, x, z) {
  field.biomeAt(x, z, W);
  let best = 0, bw = KIND_MIN;
  for (const [name, w] of [['vent', W.vent], ['magma', W.magma], ['cave', W.cave], ['trench', W.trench], ['wreck', W.wreck], ['bigreef', W.bigreef], ['reef', W.reef], ['meadow', W.meadow], ['mangrove', W.mangrove], ['deep', W.deep]]) {
    if (w > bw) { bw = w; best = KIND.indexOf(name); }
  }
  return best;
}

/** the tile at CANONICAL indices (null while it loads) */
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

/** is the canonical index c inside the n tiles starting at the frame index s (a span of a whole lap or more holds every index) */
const inSpan = (c, s, n) => { if (!wrapOn()) return c >= s && c < s + n; if (n >= WORLD_TILES) return true; const d = c - s; return d - WORLD_TILES * Math.floor(d / WORLD_TILES) < n; };
/** does a copy of the canonical coordinate v (metres) fall inside the frame interval [a, b] */
function inRange(v, a, b) {
  if (!wrapOn()) return v >= a && v <= b;
  if (b - a >= WORLD_P) return true;
  const s = v + frameShift(v, (a + b) / 2);
  return s >= a && s <= b;
}

/**
 * The stored tiles inside the FRAME rectangle (metres; wider than a lap is fine, tiles repeat) that have data: { tiles: [tile], landmarks: [{ type, id, kind, x, z }], missing }.
 * Tiles and landmarks are canonical (tile.cx / cz in [-624, 624), landmark x, z = wrap): place a copy with `frameShift(c, near)`. Tiles in memory are returned as they
 * are (live, newer than the stored ones; read only), the others are decoded from IndexedDB into a small LRU, at most `budget` per call, nearest the rectangle centre
 * first; `missing` is how many are still to read (call again). `have(cx, cz)` (optional, canonical indices) names tiles the caller already holds: they are not returned again
 * (except live ones from memory), so a view that keeps its own tiles can read an area bigger than the LRU in successive calls. Never touches the generator and never blocks: all waits are IndexedDB reads.
 */
async function readRect(x0, z0, x1, z1, { budget = 256, have } = {}) {
  const out = { tiles: [], landmarks: [], missing: 0 };
  if (!enabled || !db) return out;
  await loadIndex();
  const c0 = Math.floor(x0 / TILE), c1 = Math.floor(x1 / TILE), r0 = Math.floor(z0 / TILE), r1 = Math.floor(z1 / TILE), nc = c1 - c0 + 1, nr = r1 - r0 + 1;
  const want = [];
  if (nc * nr <= known.size * 2) {   // few cells in the rectangle: ask the index for each (a lap or more of tiles repeats: visit each canonical tile once)
    const wc = wrapOn() ? Math.min(nc, WORLD_TILES) : nc, wr = wrapOn() ? Math.min(nr, WORLD_TILES) : nr;
    for (let j = 0; j < wr; j++) for (let i = 0; i < wc; i++) {
      const cx = wrapIdx(c0 + i, WORLD_TILES), cz = wrapIdx(r0 + j, WORLD_TILES);
      if (known.has(nk(cx, cz))) want.push(cx, cz);
    }
  } else for (const k of known.keys()) { const cx = Math.floor(k / 65536) - 32768, cz = (k % 65536) - 32768; if (inSpan(cx, c0, nc) && inSpan(cz, r0, nr)) want.push(cx, cz); }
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
    const mxm = (x0 + x1) / 2, mzm = (z0 + z1) / 2, order = [];
    for (let i = 0; i < need.length; i += 2) order.push([need[i], need[i + 1], Math.hypot(shortest((need[i] + 0.5) * TILE - mxm), shortest((need[i + 1] + 0.5) * TILE - mzm))]);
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
  for (const t of out.tiles) for (const l of t.lm) if (inRange(l.x, x0, x1) && inRange(l.z, z0, z1)) out.landmarks.push(l);
  return out;
}

/** the smallest arc of the circle of n tile indices that holds every non-empty one: [start index (0..n-1), length] (the complement of the largest empty gap) */
function arcOf(cnt) {
  const n = WORLD_TILES;
  let best = 0, bs = 0, run = 0, rs = 0;
  for (let i = 0; i < 2 * n; i++) {
    if (cnt[i % n] === 0) { if (!run) rs = i; if (++run > best && run < n) { best = run; bs = rs; } } else run = 0;
  }
  return best ? [(bs + best) % n, n - best] : [0, n];
}
/** the arc as frame metres nearest `near`: [lo, hi] */
function arcM(cnt, near) {
  const [s, len] = arcOf(cnt), lo = (s - HT) * TILE, w = len * TILE;
  const at = lo + frameShift(lo + w / 2, near);
  return [at, at + w];
}
/**
 * the extent of the discovered tiles in FRAME metres { x0, z0, x1, z1, tiles }, or null when nothing is stored: the smallest rectangle of the torus that holds every known
 * tile (so a map that crosses the seam is one block, not the whole world), placed on the copy nearest (nearX, nearZ) (default: the active sub)
 */
async function bounds(nearX, nearZ) {
  if (!enabled || !db) return null;
  await loadIndex();
  if (!known.size) return null;
  if (!wrapOn()) return { x0: bnd.c0 * TILE, z0: bnd.r0 * TILE, x1: (bnd.c1 + 1) * TILE, z1: (bnd.r1 + 1) * TILE, tiles: known.size };
  const p = game.active.pos, nx = nearX == null ? p.x : nearX, nz = nearZ == null ? p.z : nearZ;
  const [x0, x1] = arcM(colN, nx), [z0, z1] = arcM(rowN, nz);
  return { x0, z0, x1, z1, tiles: known.size };
}

/** reveal the ground around the FRAME position (x, z): sample the cells that were never seen, up to the per-scan budget (tiles one lap away are the same tiles) */
function reveal(x, z) {
  const R = CFG.reveal, field = game.field;
  let budget = CFG.maxSamples;
  const c0 = Math.floor((x - R) / TILE), c1 = Math.floor((x + R) / TILE), r0 = Math.floor((z - R) / TILE), r1 = Math.floor((z + R) / TILE);
  for (let rz = r0; rz <= r1; rz++) for (let rx = c0; rx <= c1; rx++) {
    const t = ensure(wrapIdx(rx, WORLD_TILES), wrapIdx(rz, WORLD_TILES));
    if (!t || t.m === 0xffff) continue;
    for (let j = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) {
      const bit = 1 << (j * CELLS + i);
      if (t.m & bit) continue;
      const wx = rx * TILE + (i + 0.5) * CELL, wz = rz * TILE + (j + 0.5) * CELL;   // frame metres: the generator wraps them itself
      if (Math.hypot(wx - x, wz - z) > R) continue;
      if (budget-- <= 0) return;
      t.h[j * CELLS + i] = Math.max(-32768, Math.min(32767, Math.round(field.heightAt(wx, wz) * 10)));
      t.k[j * CELLS + i] = kindAt(field, wx, wz);
      t.m |= bit; markDirty(t);
    }
  }
}

/** store the landmarks whose disc reaches the reveal radius, once each, with canonical x, z in the tile that holds their centre */
function landmarks(x, z) {
  for (const f of game.field.featuresNear(x, z, CFG.reveal) || []) {
    const wx = wrap(f.x), wz = wrap(f.z), k = f.type + ':' + Math.round(wx) + ':' + Math.round(wz);
    if (seenLm.has(k)) continue;
    const t = ensure(Math.floor(wx / TILE), Math.floor(wz / TILE));
    if (!t) { lmX = 1e9; continue; }   // tile still loading: ask again on the next scan
    seenLm.add(k);
    if (t.lm.some((l) => l.type === f.type && Math.round(l.x) === Math.round(wx) && Math.round(l.z) === Math.round(wz))) continue;
    const raw = f.f || {};
    t.lm.push({ type: String(f.type), id: f.id == null ? undefined : String(f.id), kind: raw.kind ? String(raw.kind) : undefined, x: wx, z: wz });
    markDirty(t);
  }
}

function evict(x, z) {
  if (tiles.size <= CFG.keepTiles) return;
  for (const [key, t] of tiles) {
    if (!t || t.dirty) continue;
    if (Math.hypot(shortest((t.cx + 0.5) * TILE - x), shortest((t.cz + 0.5) * TILE - z)) > CFG.keepDist) tiles.delete(key);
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
  if (countDirty) notify();
}

export default {
  name: 'seamap',
  async init(g) {
    game = g; seed = g.field.seed;
    enabled = g.worldKept;
    g.seamap = {
      tiles, scan, flush: () => flush(), get stopped() { return stopped; }, get enabled() { return enabled && !!db; }, CFG,
      /** { tiles, bytes, deflated, percent } stored for this seed (bytes = what IndexedDB holds, deflated where that helped; percent of the whole map, unflushed tiles included). `{ bytes: false }` skips the cursor over every record (seconds for 100k tiles): { tiles, percent } from the key index */
      stats: async ({ bytes = true } = {}) => { if (!db) return null; await loadIndex(); const s = bytes ? await seedStats(db, seed) : { tiles: known.size }; return { ...s, percent: percent() }; },
      /** frozen { h (m), kind } of the cell holding the FRAME position (x, z), or null when it was never seen (tiles in memory only) */
      cell(x, z) {
        const wx = wrap(x), wz = wrap(z), cx = Math.floor(wx / TILE), cz = Math.floor(wz / TILE), t = tiles.get(tileKey(seed, cx, cz));
        if (!t) return null;
        const i = Math.min(CELLS - 1, Math.floor((wx - cx * TILE) / CELL)), j = Math.min(CELLS - 1, Math.floor((wz - cz * TILE) / CELL)), n = j * CELLS + i;
        return t.m & (1 << n) ? { h: t.h[n] / 10, kind: KIND[t.k[n]] } : null;
      },
      /** the tile in memory at ANY integer frame tile indices (wrapped), or null */
      tileAt: (cx, cz) => tiles.get(tileKey(seed, wrapIdx(cx, WORLD_TILES), wrapIdx(cz, WORLD_TILES))) || null,
      /** known tiles (stored and new, cached: 0 until `ready()` resolved), the whole map has TOTAL_TILES (1248 x 1248) */
      tileCount: () => known.size, TOTAL_TILES,
      /** explored share of the map in percent (0..100) */
      percent,
      /** `fn({ tiles, percent })` when the count changed (at most once a second) and once the index is loaded; returns the function that removes it. The object is reused */
      onCount(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      /** resolves once the key index is loaded (tileCount / percent / bounds are complete from then on) */
      ready: () => (enabled && db ? loadIndex() : Promise.resolve()),
      /** every stored landmark of the tiles in memory (canonical x, z) */
      landmarks() { const out = []; for (const t of tiles.values()) if (t) out.push(...t.lm); return out; },
      readRect, bounds,
      async forget() { tiles.clear(); dirty.clear(); seenLm.clear(); cache.clear(); known.clear(); colN.fill(0); rowN.fill(0); indexP = null; bnd.c0 = bnd.r0 = 1e9; bnd.c1 = bnd.r1 = -1e9; lmX = lmZ = 1e9; if (db) await deleteSeed(db, seed); notify(); bus.emit('seamap'); },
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
