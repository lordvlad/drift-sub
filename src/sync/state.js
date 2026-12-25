/**
 * The synced state and its operations (docs/sync-design.md). Pure data, no DOM: the engine replays log lines into it, the unit scripts check it.
 *
 * Tile keys are CANONICAL (the world is a torus of WORLD_TILES = 1248 tiles a side, see world-size.js): every cx / cz that enters this file (an op, a bundle,
 * a wire tile) is wrapped into [-624, 624) by `tileIdx`, so a tile written from the frame one lap away lands on the same key. Old saves lie inside the range and are unchanged.
 *
 *   state = {
 *     kv:   { <localStorage key>: <string> },                         small values, as stored
 *     big:  { <localStorage key>: { h, n } },                         a value above BIG_KV: chunk hash and length in characters
 *     enc:  { <localStorage key>: { <entry id>: { r, i, ic, m } } },  entry maps with pictures: r = the entry without its picture,
 *                                                                     i = chunk hash of the picture ('' none), ic = crc32 of the data URL, m = mime when not jpeg
 *     idb:  { <domain>: { <record key>: { r, b } } },                 records: r = fields without Blobs, b = { field: { h, t, n } } chunk hash, type, size
 *     tiles:{ <seed>: { 'cx:cz': [v, z, base64] } },                  map tiles changed since the last fold (log deltas; canonical cx, cz)
 *     tb:   { <seed>: { 'bx:bz': [hash, count] } },                   map tile bundles (8 x 8 tiles) as chunks
 *   }
 *
 * Operations (the items of a log line's `o`):
 *   { t: 'kv', k, v } | { t: 'kv', k, del: 1 }       { t: 'big', k, h, n }
 *   { t: 'enc', k, id, r, i, ic, m? } | { t: 'enc', k, id, del: 1 }
 *   { t: 'idb', d, id, r, b } | { t: 'idb', d, id, del: 1 }
 *   { t: 'tiles', s, a: [[cx, cz, v, z, base64], ...] }     { t: 'tbundle', s, bk, h, n }     { t: 'tseed', s, del: 1 } (drop one seed's map)
 */
import { b64decode, b64encode } from './codec.js';
import { SEED_KEY, SEEDED_RE } from './allowlist.js';
import { WORLD_P } from '../world-size.js';

export const TB = 8;   // tiles per bundle edge (512 m)
/** 64 m map tiles around the world (1248) */
export const WORLD_TILES = WORLD_P / 64;
const HT = WORLD_TILES / 2;
/** a tile index wrapped into [-624, 624) (independent of the debug wrap switch: the folder format is always canonical) */
export const tileIdx = (i) => i - WORLD_TILES * Math.floor((i + HT) / WORLD_TILES);
export const emptyState = () => ({ kv: {}, big: {}, enc: {}, idb: {}, tiles: {}, tb: {} });
export const cloneState = (s) => JSON.parse(JSON.stringify(s));
export const bundleKey = (cx, cz) => Math.floor(tileIdx(cx) / TB) + ':' + Math.floor(tileIdx(cz) / TB);

const dom = (s, d) => s.idb[d] || (s.idb[d] = {});
const del = (o, k) => { delete o[k]; };
const sub = (o, k) => o[k] || (o[k] = {});

/** apply one operation to a state (replay and the writer's own bookkeeping share this) */
export function applyOp(s, op) {
  switch (op.t) {
    case 'kv': if (op.del) del(s.kv, op.k); else { s.kv[op.k] = op.v; del(s.big, op.k); } break;
    case 'big': s.big[op.k] = { h: op.h, n: op.n }; del(s.kv, op.k); break;
    case 'enc': {
      const m = sub(s.enc, op.k);
      if (op.del) { del(m, op.id); if (!Object.keys(m).length) del(s.enc, op.k); } else m[op.id] = op.m ? { r: op.r, i: op.i, ic: op.ic, m: op.m } : { r: op.r, i: op.i, ic: op.ic };
      break;
    }
    case 'idb': { const m = dom(s, op.d); if (op.del) del(m, op.id); else m[op.id] = { r: op.r, b: op.b }; break; }
    case 'tiles': {
      const m = sub(s.tiles, op.s);
      for (const [cx, cz, v, z, d] of op.a) m[tileIdx(cx) + ':' + tileIdx(cz)] = [v, z, d];
      break;
    }
    case 'tbundle': {
      sub(s.tb, op.s)[op.bk] = [op.h, op.n];
      const m = s.tiles[op.s];
      if (m) for (const k of Object.keys(m)) { const [cx, cz] = k.split(':'); if (bundleKey(+cx, +cz) === op.bk) del(m, k); }   // a bundle covers its deltas
      break;
    }
    case 'tseed': del(s.tiles, op.s); del(s.tb, op.s); break;
    default: break;   // an op of a newer format: ignored
  }
}
export function applyOps(s, ops) { for (const op of ops) applyOp(s, op); return s; }

/** canonical JSON (sorted keys): equal values give equal text whatever the insertion order */
export function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
}
const same = (a, b) => a === b || stable(a) === stable(b);

/**
 * The operations that turn state a into state b (null a = empty). Deletions first. Used to apply a remote state to this device (`a` = what this
 * device last synced), to restore (`a` empty) and to compare in the unit scripts. Tile deltas of b that a did not have, and bundles whose hash differs.
 */
export function diffState(a, b) {
  a = a || emptyState();
  const ops = [];
  for (const k of Object.keys(a.kv)) if (!(k in b.kv) && !(k in b.big)) ops.push({ t: 'kv', k, del: 1 });
  for (const k of Object.keys(a.big)) if (!(k in b.kv) && !(k in b.big)) ops.push({ t: 'kv', k, del: 1 });
  for (const [k, v] of Object.entries(b.kv)) if (a.kv[k] !== v) ops.push({ t: 'kv', k, v });
  for (const [k, e] of Object.entries(b.big)) if (!a.big[k] || a.big[k].h !== e.h) ops.push({ t: 'big', k, h: e.h, n: e.n });
  for (const [k, m] of Object.entries(a.enc)) {
    const n = b.enc[k] || {};
    for (const id of Object.keys(m)) if (!(id in n)) ops.push({ t: 'enc', k, id, del: 1 });
  }
  for (const [k, m] of Object.entries(b.enc)) {
    const o = a.enc[k] || {};
    for (const [id, e] of Object.entries(m)) if (!o[id] || !same(o[id], e)) ops.push({ t: 'enc', k, id, ...e });
  }
  for (const d of new Set([...Object.keys(a.idb), ...Object.keys(b.idb)])) {
    const o = a.idb[d] || {}, n = b.idb[d] || {};
    for (const id of Object.keys(o)) if (!(id in n)) ops.push({ t: 'idb', d, id, del: 1 });
    for (const [id, e] of Object.entries(n)) if (!o[id] || !same(o[id], e)) ops.push({ t: 'idb', d, id, r: e.r, b: e.b });
  }
  for (const s of Object.keys(a.tb)) if (!(s in b.tb) && !(s in b.tiles)) ops.push({ t: 'tseed', s: +s, del: 1 });
  for (const [s, m] of Object.entries(b.tb)) {
    const o = a.tb[s] || {};
    for (const [bk, [h, n]] of Object.entries(m)) if (!o[bk] || o[bk][0] !== h) ops.push({ t: 'tbundle', s: +s, bk, h, n });
  }
  for (const [s, m] of Object.entries(b.tiles)) {
    const o = a.tiles[s] || {}, add = [];
    for (const [k, v] of Object.entries(m)) if (!o[k] || o[k][0] !== v[0] || o[k][1] !== v[1] || o[k][2] !== v[2]) { const [cx, cz] = k.split(':'); add.push([+cx, +cz, v[0], v[1], v[2]]); }
    if (add.length) ops.push({ t: 'tiles', s: +s, a: add });
  }
  return ops;
}

/** drop everything that belongs to a seed other than `seed` (the kept world): per-seed keys and map tiles; returns true when something was removed */
export function pruneSeeds(s, seed) {
  let changed = false;
  const keep = String(seed);
  for (const o of [s.kv, s.big]) for (const k of Object.keys(o)) { const m = SEEDED_RE.exec(k); if (m && m[1] !== keep) { del(o, k); changed = true; } }
  for (const o of [s.tiles, s.tb]) for (const k of Object.keys(o)) if (k !== keep) { del(o, k); changed = true; }
  return changed;
}

// ---- tile bundles ----
/** tiles [{ cx, cz, v, z, d (Uint8Array) }] -> bytes (sorted: equal sets give equal bytes and so equal hashes) */
export function encodeBundle(tiles) {
  const by = new Map();   // canonical tiles: one lap apart = the same tile (a record that already had the canonical key wins)
  for (const t of tiles) {
    const cx = tileIdx(t.cx), cz = tileIdx(t.cz), k = cx * 4096 + cz, prev = by.get(k), own = cx === t.cx && cz === t.cz;
    if (!prev || (own && !prev.own)) by.set(k, { cx, cz, v: t.v, z: t.z, d: t.d, own });
  }
  const list = [...by.values()].sort((p, q) => p.cx - q.cx || p.cz - q.cz);
  let n = 4; for (const t of list) n += 12 + t.d.length;
  const out = new Uint8Array(n), dv = new DataView(out.buffer);
  dv.setUint32(0, list.length, true);
  let o = 4;
  for (const t of list) { dv.setInt32(o, t.cx, true); dv.setInt32(o + 4, t.cz, true); dv.setUint8(o + 8, t.v); dv.setUint8(o + 9, t.z); dv.setUint16(o + 10, t.d.length, true); out.set(t.d, o + 12); o += 12 + t.d.length; }
  return out;
}
/** bytes -> [{ cx, cz, v, z, d }] (null when the bytes do not fit the layout) */
export function decodeBundle(bytes) {
  try {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = dv.getUint32(0, true), out = [];
    let o = 4;
    for (let i = 0; i < n; i++) {
      const len = dv.getUint16(o + 10, true);
      if (o + 12 + len > bytes.length) return null;
      out.push({ cx: dv.getInt32(o, true), cz: dv.getInt32(o + 4, true), v: dv.getUint8(o + 8), z: dv.getUint8(o + 9), d: bytes.slice(o + 12, o + 12 + len) });
      o += 12 + len;
    }
    return o === bytes.length ? out : null;
  } catch { return null; }
}
export const tileToWire = (t) => [tileIdx(t.cx), tileIdx(t.cz), t.v, t.z, b64encode(t.d)];
export const tileFromWire = ([cx, cz, v, z, d]) => ({ cx: tileIdx(cx), cz: tileIdx(cz), v, z, d: b64decode(d) });

// ---- encyclopedia progress bitmap ----
/**
 * 2 bits per entry (0 closed, 1..3 stars) over the sorted entry ids of one entry map: `{ ids, bm }` (bm = base64, entry i in bits 2 * (i % 4) of byte i >> 2).
 * Entries without a stars field count as 1 (an opened page). The log carries the full records; the bitmap is the compact progress used for counts, the
 * folder summary and the check that two devices agree.
 */
export function starsBitmap(map) {
  const ids = Object.keys(map).sort(), bytes = new Uint8Array((ids.length + 3) >> 2);
  ids.forEach((id, i) => { const e = map[id], st = Math.max(1, Math.min(3, (e && (e.r ? e.r.stars : e.stars)) | 0 || 1)); bytes[i >> 2] |= st << ((i & 3) * 2); });
  return { ids, bm: b64encode(bytes) };
}
export function readBitmap({ ids, bm }) {
  const b = b64decode(bm), out = {};
  ids.forEach((id, i) => { out[id] = (b[i >> 2] >> ((i & 3) * 2)) & 3; });
  return out;
}

// ---- summaries for the dialogs ----
/** the numbers shown side by side in the first connection and split brain dialogs */
export function summarize(s) {
  let pages = 0, stars = 0;
  for (const m of Object.values(s.enc)) for (const e of Object.values(m)) { pages++; stars += Math.max(1, Math.min(3, e.r.stars | 0 || 1)); }
  let owned = 0;
  try { const f = JSON.parse(s.kv['drift-fleet'] || 'null'); if (f && f.owned) owned = Array.isArray(f.owned) ? f.owned.length : Object.keys(f.owned).filter((k) => f.owned[k]).length; } catch { /* unreadable fleet */ }
  let tiles = 0;
  for (const m of Object.values(s.tb)) for (const [, n] of Object.values(m)) tiles += n;
  for (const m of Object.values(s.tiles)) tiles += Object.keys(m).length;
  const pearls = Number(s.kv['drift-pearls']) || 0, album = Object.keys(s.idb.album || {}).length, frames = Object.keys(s.idb.gallery || {}).length;
  const seed = s.kv[SEED_KEY];
  let pos = null;   // where the sub was left (src/resume.js), shown as a place in the dialogs
  try { const r = JSON.parse(s.kv['drift-resume-' + (Number(seed) | 0)] || 'null'); if (r && Number.isFinite(r.x) && Number.isFinite(r.z)) pos = { x: r.x, z: r.z }; } catch { /* unreadable */ }
  return { pearls, fleet: owned, pages, stars, pictures: album + frames, album, gallery: frames, tiles, seed, pos };
}
