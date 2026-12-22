/**
 * Persistent discovered-map tiles (features/seamap.js). One IndexedDB database 'drift-seamap', store 'tiles', keyPath 'key' = '<seed>:<cx>:<cz>', index 'seed'.
 * The key is CANONICAL: the world is a torus of WORLD_TILES x WORLD_TILES tiles (1248 = 79,872 m / 64 m), cx and cz are in [-624, 624) (`wrapIdx(i, WORLD_TILES)`); a reveal one lap away lands on the same key. Landmark x, z are canonical metres too.
 * A tile is one 64 m terrain chunk of 4 x 4 cells of 16 m. Heights and landmarks are frozen at discovery time: the world generator may change later,
 * stored tiles stay as they were seen.
 *
 * Record: { key, seed, cx, cz, v: FORMAT, z: 0 | 1 (deflated), d: Uint8Array }. `v` is checked on read: a record of another format is ignored (and replaced on the
 * next write) until a migration for it is added to `decode`.
 * Packed bytes (little endian): u8 landmark count, u16 seen mask (bit j*4+i = cell column i, row j), 16 x i16 height in decimetres, 16 x u8 terrain kind (KIND),
 * then per landmark three length-prefixed ASCII strings (type, id, kind) and f32 x, f32 z.
 */
import { WORLD_P, wrap } from './world-size.js';
export const FORMAT = 1, TILE = 64, CELLS = 4, CELL = TILE / CELLS;
/** tiles around the world per axis, and in the whole map */
export const WORLD_TILES = WORLD_P / TILE, TOTAL_TILES = WORLD_TILES * WORLD_TILES;
/** terrain kind per cell, by the dominant biome weight. APPEND ONLY. FORMAT rule: appending a kind (mangrove, v1.4) needs no bump, old records only hold the ids they were written with and read as before; bump FORMAT only when an existing entry changes meaning (a bump makes every stored tile unreadable). A record that holds an id this build does not know (written by a newer build, e.g. synced from another device) reads that cell as 'open' (`decode`). */
export const KIND = ['open', 'deep', 'reef', 'bigreef', 'vent', 'magma', 'cave', 'trench', 'wreck', 'meadow', 'mangrove'];

const DB = 'drift-seamap', ST = 'tiles';
const te = new TextEncoder(), td = new TextDecoder();

export const newTile = (cx, cz) => ({ cx, cz, h: new Int16Array(16), k: new Uint8Array(16), m: 0, lm: [], dirty: false });

/**
 * Fold `from` (a tile of the same place, e.g. an old record stored under an index outside [-624, 624)) into `into`: cells that only `from` has seen are copied,
 * landmarks `from` has and `into` lacks are added with canonical x, z. True when `into` changed.
 */
export function mergeTile(into, from) {
  let changed = false;
  for (let n = 0; n < 16; n++) {
    const bit = 1 << n;
    if ((from.m & bit) && !(into.m & bit)) { into.h[n] = from.h[n]; into.k[n] = from.k[n]; into.m |= bit; changed = true; }
  }
  for (const l of from.lm) {
    const x = wrap(l.x), z = wrap(l.z);
    if (into.lm.some((o) => o.type === l.type && Math.round(o.x) === Math.round(x) && Math.round(o.z) === Math.round(z))) continue;
    into.lm.push({ ...l, x, z }); changed = true;
  }
  return changed;
}

/** tile -> Uint8Array (uncompressed) */
export function encode(t) {
  const lms = t.lm.map((l) => [te.encode(l.type || ''), te.encode(l.id == null ? '' : String(l.id)), te.encode(l.kind || '')]);
  let n = 1 + 2 + 32 + 16;
  for (const s of lms) n += s[0].length + s[1].length + s[2].length + 3 + 8;
  const out = new Uint8Array(n), dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint8(o++, t.lm.length); dv.setUint16(o, t.m, true); o += 2;
  for (let i = 0; i < 16; i++) { dv.setInt16(o, t.h[i], true); o += 2; }
  out.set(t.k, o); o += 16;
  t.lm.forEach((l, i) => {
    for (const b of lms[i]) { dv.setUint8(o++, b.length); out.set(b, o); o += b.length; }
    dv.setFloat32(o, l.x, true); dv.setFloat32(o + 4, l.z, true); o += 8;
  });
  return out;
}

/** Uint8Array -> tile (null when the bytes do not fit the layout) */
export function decode(d, cx, cz) {
  try {
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength), t = newTile(cx, cz);
    let o = 0; const nl = dv.getUint8(o++); t.m = dv.getUint16(o, true); o += 2;
    for (let i = 0; i < 16; i++) { t.h[i] = dv.getInt16(o, true); o += 2; }
    t.k.set(d.subarray(o, o + 16)); o += 16;
    for (let i = 0; i < 16; i++) if (t.k[i] >= KIND.length) t.k[i] = 0;   // an id of a newer build reads as 'open'
    const str = () => { const n = dv.getUint8(o++), s = td.decode(d.subarray(o, o + n)); o += n; return s; };
    for (let i = 0; i < nl; i++) {
      const type = str(), id = str(), kind = str(), x = dv.getFloat32(o, true), z = dv.getFloat32(o + 4, true); o += 8;
      t.lm.push({ type, id: id || undefined, kind: kind || undefined, x, z });
    }
    return t;
  } catch { return null; }
}

const canZip = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
async function pipe(bytes, stream) {
  const r = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await r.arrayBuffer());
}
/** raw bytes -> { z, d }: deflated only when that is smaller */
export async function pack(raw) {
  if (!canZip) return { z: 0, d: raw };
  try { const c = await pipe(raw, new CompressionStream('deflate')); return c.length < raw.length ? { z: 1, d: c } : { z: 0, d: raw }; } catch { return { z: 0, d: raw }; }
}
export async function unpack(rec) {
  if (!rec || rec.v !== FORMAT || !rec.d) return null;
  if (!rec.z) return rec.d;
  if (!canZip) return null;
  try { return await pipe(rec.d, new DecompressionStream('deflate')); } catch { return null; }
}

let dbp = null;
/** the database, or null when IndexedDB is unavailable (private mode ...) */
export function openSeamap() {
  if (dbp) return dbp;
  dbp = new Promise((res) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { const s = r.result.createObjectStore(ST, { keyPath: 'key' }); s.createIndex('seed', 'seed'); };
      r.onsuccess = () => res(r.result);
      r.onerror = r.onblocked = () => res(null);
    } catch { res(null); }
  });
  return dbp;
}

export const tileKey = (seed, cx, cz) => seed + ':' + cx + ':' + cz;
const done = (q) => new Promise((res, rej) => { q.oncomplete = () => res(); q.onerror = q.onabort = () => rej(q.error); });
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function getRecord(db, key) { return req(db.transaction(ST).objectStore(ST).get(key)); }
/** the primary keys of every stored tile of one seed (keys only, no values are read) */
export async function listKeys(db, seed) { return req(db.transaction(ST).objectStore(ST).index('seed').getAllKeys(IDBKeyRange.only(seed))); }
/** several records in one transaction (undefined for a key that is not stored) */
export async function getRecords(db, keys) {
  const s = db.transaction(ST).objectStore(ST);
  return Promise.all(keys.map((k) => req(s.get(k))));
}
/** one transaction for the whole batch; rejects with the IndexedDB error (QuotaExceededError ...) */
export async function putRecords(db, recs) {
  const q = db.transaction(ST, 'readwrite'), s = q.objectStore(ST);
  for (const r of recs) s.put(r);
  await done(q);
}
export async function deleteSeed(db, seed) {
  const q = db.transaction(ST, 'readwrite');
  q.objectStore(ST).index('seed').openKeyCursor(IDBKeyRange.only(seed)).onsuccess = (e) => { const c = e.target.result; if (c) { q.objectStore(ST).delete(c.primaryKey); c.continue(); } };
  await done(q);
}
/** delete records by key (one transaction) */
export async function deleteKeys(db, keys) {
  const q = db.transaction(ST, 'readwrite'), s = q.objectStore(ST);
  for (const k of keys) s.delete(k);
  await done(q);
}
/** { tiles, bytes, rawBytes } of one seed: the stored size (deflated where it helped) and what it would be uncompressed */
export async function seedStats(db, seed) {
  const out = { tiles: 0, bytes: 0, deflated: 0 };
  await new Promise((res, rej) => {
    const r = db.transaction(ST).objectStore(ST).index('seed').openCursor(IDBKeyRange.only(seed));
    r.onsuccess = () => { const c = r.result; if (!c) return res(); out.tiles++; out.bytes += c.value.d.length; if (c.value.z) out.deflated++; c.continue(); };
    r.onerror = () => rej(r.error);
  });
  return out;
}
