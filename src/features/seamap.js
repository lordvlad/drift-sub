/**
 * Discovered map (storage layer): remembers what the player has seen, as heights, terrain kind and landmarks, in IndexedDB (src/seamap-store.js).
 * The values are sampled once, when a cell comes within REVEAL metres of the sub (the mini sub counts while it is detached), and then frozen: later
 * changes to the world generator never touch a stored cell. Nothing is drawn yet; a map view reads `game.seamap`.
 *
 * Only fixed-seed worlds (`?seed=N`) are stored, like the region table (regions-store.js): a random seed is a new world on every load.
 * Cost: a 1 Hz scan that checks ~100 cells against a bit mask and samples at most MAX_SAMPLES new ones; the landmark query runs when the sub has moved
 * LM_STEP metres. Tiles are loaded on demand (cells are skipped until their tile is in memory), written in batches every FLUSH_MS and on pagehide.
 * Debug: `__game.seamap` = { tiles, scan(), flush(), stats(), forget(), cell(x, z), landmarks(), stopped, enabled }.
 */
import { registerSetting } from '../settings.js';
import { FORMAT, TILE, CELLS, CELL, KIND, newTile, encode, decode, pack, unpack, openSeamap, tileKey, getRecord, putRecords, deleteSeed, seedStats } from '../seamap-store.js';

export const CFG = { reveal: 80, scanMs: 1000, maxSamples: 48, lmStep: 20, flushMs: 5000, keepTiles: 400, keepDist: 1500 };
const KIND_MIN = 0.35;   // a biome weight below this does not name the cell

let game = null, db = null, seed = 0, enabled = false, stopped = false, persistAsked = false;
const tiles = new Map();   // key -> tile | null (loading)
const dirty = new Set();
const seenLm = new Set();  // type:x:z of landmarks already stored (this session)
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
  t.dirty = true; dirty.add(t);
  if (!flushTimer) flushTimer = setTimeout(() => flush(), CFG.flushMs);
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
    enabled = g.params.has('seed');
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
      async forget() { tiles.clear(); dirty.clear(); seenLm.clear(); lmX = lmZ = 1e9; if (db) await deleteSeed(db, seed); },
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
