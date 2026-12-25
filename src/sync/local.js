/**
 * This device's side of the sync: reads local items into log operations (`collect`), writes remote state into local storage (`apply`, `prune`), and lists
 * what exists (`listAll`). It knows the allow list and the adapters per domain (allowlist.js), nothing about folders. DOM free: it works on a
 * localStorage-like `ls` and an IndexedDB port (idbport.js in the browser, a Map based one in the unit scripts), so the same code is tested under bun.
 *
 * Item ids (what the dirty hooks mark): 'kv:<localStorage key>' · 'i:<domain>:<key>' · 'all:<domain>' (rescan one store) · 'tile:<seed>:<cx>:<cz>' · 'tiles-all:<seed>'.
 * Map tiles travel under their CANONICAL index (state.js tileIdx): a record stored under a frame index one lap away is read and written as the same tile.
 */
import { chunkHash, parseDataUrl, toDataUrl, crc32, utf8, fromUtf8, b64decode } from './codec.js';
import { classifyKey, BIG_KV, IDB_DOMAINS, SEED_KEY } from './allowlist.js';
import { stable, bundleKey, encodeBundle, decodeBundle, tileToWire, tileIdx } from './state.js';
import { mergeKv } from './merge.js';

const NUMERIC = new Set(['album', 'gallery']);   // domains whose record keys are numbers
const idKey = (d, k) => (NUMERIC.has(d) ? Number(k) : String(k));
const TILE_LINE = 1500;   // tiles per log operation

const split = (rec) => {
  const r = {}, b = {};
  for (const [k, v] of Object.entries(rec)) {
    if (typeof Blob !== 'undefined' && v instanceof Blob) b[k] = v;
    else r[k] = v;
  }
  return { r: JSON.parse(JSON.stringify(r)), b };
};

export function createLocal({ ls, idb, hash = chunkHash }) {
  const seedOf = () => { try { return ls.getItem(SEED_KEY); } catch { return null; } };
  const keptSeed = () => { const s = seedOf(); return s == null || s === '' || !Number.isFinite(Number(s)) ? null : Number(s) | 0; };
  const lsKeys = () => { const out = []; for (let i = 0; i < ls.length; i++) out.push(ls.key(i)); return out; };

  const api = {
    keptSeed,
    /** the numbers of the connect dialog for THIS device (same shape as state.js summarize) */
    async quickSummary() {
      const seed = seedOf(), out = { pearls: Number(ls.getItem('drift-pearls')) || 0, fleet: 0, pages: 0, stars: 0, pictures: 0, album: 0, gallery: 0, tiles: 0, seed };
      try { const f = JSON.parse(ls.getItem('drift-fleet') || 'null'); if (f && Array.isArray(f.owned)) out.fleet = f.owned.length; } catch { /* unreadable */ }
      for (const k of lsKeys()) {
        if (classifyKey(k, seed) !== 'enc') continue;
        try { for (const e of Object.values(JSON.parse(ls.getItem(k)) || {})) { out.pages++; out.stars += Math.max(1, Math.min(3, (e && e.stars) | 0 || 1)); } } catch { /* unreadable */ }
      }
      out.album = (await idb.keys('album')).length; out.gallery = (await idb.keys('gallery')).length; out.pictures = out.album + out.gallery;
      const s = keptSeed(); if (s != null) out.tiles = (await idb.tileKeys(s)).length;
      if (s != null) {   // the freshest of the device-local and the synced position record (src/resume.js)
        let best = null;
        for (const k of ['drift-pos-' + s, 'drift-resume-' + s]) { try { const r = JSON.parse(ls.getItem(k) || 'null'); if (r && Number.isFinite(r.x) && Number.isFinite(r.z) && (!best || r.t > best.t)) best = r; } catch { /* unreadable */ } }
        out.pos = best && { x: best.x, z: best.z };
      }
      return out;
    },

    /** every allow-listed item that exists here, as ids (stores are rescanned as a whole, tiles of the kept seed as bundles) */
    async listAll() {
      const seed = seedOf(), ids = [];
      for (const k of lsKeys()) if (classifyKey(k, seed)) ids.push('kv:' + k);
      for (const d of Object.keys(IDB_DOMAINS)) ids.push('all:' + d);
      const s = keptSeed(); if (s != null) ids.push('tiles-all:' + s);
      return ids;
    },

    /**
     * ids -> { ops, chunks: Map(hash -> bytes), handled: ids done, deferred: ids left for the next round }. `known` = the writer's last synced state (an item
     * that equals it yields no operation). Stops adding chunk bytes beyond `maxBytes` (a round carries at least one item). `fast`: a blob whose size and
     * type match the known entry is not read and hashed again (the full rescan after a repair).
     */
    async collect(ids, known, { maxBytes = 24 << 20, fast = false, onStep } = {}) {
      const ops = [], chunks = new Map(), handled = [], seed = seedOf();
      let bytes = 0, tiles = null;
      const queue = [];
      for (const id of ids) {
        if (id.startsWith('all:')) {
          const d = id.slice(4), cfg = IDB_DOMAINS[d]; if (!cfg) continue;
          const keys = new Set((await idb.keys(d)).map(String));
          for (const k of keys) queue.push('i:' + d + ':' + k);
          for (const k of Object.keys((known.idb && known.idb[d]) || {})) if (!keys.has(k)) queue.push('i:' + d + ':' + k);
        } else queue.push(id);
      }
      let i = 0;
      for (; i < queue.length; i++) {
        if (bytes >= maxBytes && handled.length) break;
        const id = queue[i];
        if (onStep) await onStep(i, queue.length);
        const put = (h, b) => { if (!chunks.has(h)) { chunks.set(h, b); bytes += b.length; } };
        if (id.startsWith('kv:')) {
          const k = id.slice(3), kind = classifyKey(k, seed), v = ls.getItem(k);
          if (kind === 'enc') await encOps(k, v, known, ops, put, hash);
          else if (kind === 'kv') {
            if (v == null) { if (k in known.kv || k in known.big) ops.push({ t: 'kv', k, del: 1 }); }
            else if (v.length > BIG_KV) {
              const b = utf8(v), h = await hash(b), cur = known.big[k];
              if (!cur || cur.h !== h) { put(h, b); ops.push({ t: 'big', k, h, n: v.length }); }
            } else if (known.kv[k] !== v) ops.push({ t: 'kv', k, v });
          } else if (v == null) {   // not (or no longer) allow-listed here: only a removal of something the folder still holds
            if (k in known.kv || k in known.big) ops.push({ t: 'kv', k, del: 1 });
            if (known.enc[k]) for (const eid of Object.keys(known.enc[k])) ops.push({ t: 'enc', k, id: eid, del: 1 });
          }
        } else if (id.startsWith('i:')) {
          const rest = id.slice(2), j = rest.indexOf(':'), d = rest.slice(0, j), k = rest.slice(j + 1);
          if (!IDB_DOMAINS[d]) continue;
          const rec = await idb.get(d, idKey(d, k)), old = known.idb[d] && known.idb[d][k];
          if (!rec) { if (old) ops.push({ t: 'idb', d, id: k, del: 1 }); }
          else {
            const { r, b } = split(rec), bm = {};
            for (const [f, blob] of Object.entries(b)) {
              const ob = old && old.b && old.b[f];
              if (fast && ob && ob.n === blob.size && ob.t === blob.type) { bm[f] = ob; continue; }
              const u8 = new Uint8Array(await blob.arrayBuffer()), h = await hash(u8);
              bm[f] = { h, t: blob.type, n: u8.length }; put(h, u8);
            }
            const entry = { r, b: bm };
            if (!old || stable(old) !== stable(entry)) ops.push({ t: 'idb', d, id: k, r, b: bm });
          }
        } else if (id.startsWith('tile:')) {
          const [, s, cx, cz] = id.split(':');
          if (Number(s) !== keptSeed()) { handled.push(id); continue; }
          const rec = await idb.get('tiles', s + ':' + cx + ':' + cz);
          if (rec && rec.d) { (tiles ||= []).push(tileToWire({ cx: rec.cx, cz: rec.cz, v: rec.v, z: rec.z, d: rec.d })); }
        } else if (id.startsWith('tiles-all:')) {
          const s = Number(id.slice(10));
          if (s !== keptSeed()) { handled.push(id); continue; }
          const keys = await idb.tileKeys(s), by = new Map();
          for (let o = 0; o < keys.length; o += 400) {
            for (const rec of await idb.getMany('tiles', keys.slice(o, o + 400))) {
              if (!rec || !rec.d) continue;
              const bk = bundleKey(rec.cx, rec.cz); (by.get(bk) || by.set(bk, []).get(bk)).push({ cx: rec.cx, cz: rec.cz, v: rec.v, z: rec.z, d: rec.d });
            }
            if (onStep) await onStep(i, queue.length);
          }
          for (const [bk, list] of by) {
            const enc = encodeBundle(list), h = await hash(enc), cur = known.tb[s] && known.tb[s][bk];
            if (!cur || cur[0] !== h) { put(h, enc); ops.push({ t: 'tbundle', s, bk, h, n: list.length }); }
          }
        }
        handled.push(id);
      }
      if (tiles) for (let o = 0; o < tiles.length; o += TILE_LINE) ops.push({ t: 'tiles', s: keptSeed(), a: tiles.slice(o, o + TILE_LINE) });
      return { ops, chunks, handled, deferred: queue.slice(i), bytes };
    },

    /**
     * The part of collect() that needs no await, for the one synchronous write while the page is going away: small kv values and encyclopedia entries
     * whose picture did not change. Returns { ops, handled } and leaves everything else (pictures, albums, tiles) for the next session.
     */
    collectSync(ids, known, maxChars = 48000) {
      const ops = [], handled = [], seed = seedOf();
      let size = 0;
      for (const id of ids) {
        if (!id.startsWith('kv:')) continue;
        const k = id.slice(3), kind = classifyKey(k, seed), v = ls.getItem(k), before = ops.length;
        if (kind === 'kv') {
          if (v == null) { if (k in known.kv || k in known.big) ops.push({ t: 'kv', k, del: 1 }); }
          else if (v.length > BIG_KV) continue;
          else if (known.kv[k] !== v) ops.push({ t: 'kv', k, v });
        } else if (kind === 'enc') {
          if (!encSync(k, v, known, ops)) { ops.length = before; continue; }
        }
        let n = 0; for (let i = before; i < ops.length; i++) n += JSON.stringify(ops[i]).length;
        if (size + n > maxChars) { ops.length = before; continue; }
        size += n; handled.push(id);
      }
      return { ops, handled };
    },

    /**
     * Write operations into local storage. Heavy ones (records, tiles) go first, the localStorage keys last: a cut-off apply leaves the old kv
     * state, which still matches the old synced state. `getChunk(hash)` -> Uint8Array. `suppress(fn)` wraps every write so the dirty hooks ignore it.
     * `merge`: a pulled kv value is combined with the local one by the rule of its key (merge.js; the progress of `drift-circ-<seed>` never goes back); a restore writes values as they are.
     */
    async apply(ops, { getChunk, onProgress, suppress = (fn) => fn(), merge = false } = {}) {
      const heavy = ops.filter((o) => o.t === 'idb' || o.t === 'tiles' || o.t === 'tbundle' || o.t === 'tseed');
      const light = ops.filter((o) => o.t === 'kv' || o.t === 'big' || o.t === 'enc');
      let done = 0; const total = heavy.length + light.length;
      const step = async () => { done++; if (onProgress) await onProgress(done, total); };
      for (const op of heavy) {
        if (op.t === 'idb') {
          if (!IDB_DOMAINS[op.d]) { await step(); continue; }
          if (op.del) await suppress(() => idb.delete(op.d, idKey(op.d, op.id)));
          else {
            const rec = { ...op.r };
            for (const [f, bm] of Object.entries(op.b || {})) rec[f] = new Blob([await getChunk(bm.h)], { type: bm.t || '' });
            await suppress(() => idb.put(op.d, rec));
          }
        } else if (op.t === 'tiles') {
          await suppress(() => idb.putMany('tiles', op.a.map(([cx, cz, v, z, d]) => { cx = tileIdx(cx); cz = tileIdx(cz); return { key: op.s + ':' + cx + ':' + cz, seed: op.s, cx, cz, v, z, d: b64decode(d) }; })));
        } else if (op.t === 'tbundle') {
          const tiles = decodeBundle(await getChunk(op.h));
          if (tiles) for (let o = 0; o < tiles.length; o += 400) await suppress(() => idb.putMany('tiles', tiles.slice(o, o + 400).map((t) => { const cx = tileIdx(t.cx), cz = tileIdx(t.cz); return { key: op.s + ':' + cx + ':' + cz, seed: op.s, cx, cz, v: t.v, z: t.z, d: t.d }; })));
        } else if (op.t === 'tseed') await suppress(() => idb.deleteSeed(op.s));
        await step();
      }
      // localStorage last, and only after every picture and long value it needs is in memory: a cut-off download leaves the old keys alone
      const bigVals = new Map(), encByKey = new Map();
      for (const op of light) {
        if (op.t === 'big') bigVals.set(op.k, fromUtf8(await getChunk(op.h)));
        else if (op.t === 'enc') {
          let e = null;
          if (!op.del) { e = { ...op.r }; if (op.i) e.img = toDataUrl(await getChunk(op.i), op.m || 'image/jpeg'); }
          (encByKey.get(op.k) || encByKey.set(op.k, []).get(op.k)).push([op.id, e]);
        }
        await step();
      }
      for (const op of light) {
        if (op.t === 'kv') suppress(() => (op.del ? ls.removeItem(op.k) : ls.setItem(op.k, merge ? mergeKv(op.k, ls.getItem(op.k), op.v) : op.v)));
        else if (op.t === 'big') suppress(() => ls.setItem(op.k, bigVals.get(op.k)));
      }
      for (const [k, list] of encByKey) {
        let map = {}; try { map = JSON.parse(ls.getItem(k) || '{}') || {}; } catch { map = {}; }
        for (const [id, e] of list) { if (e) map[id] = e; else delete map[id]; }
        suppress(() => (Object.keys(map).length ? ls.setItem(k, JSON.stringify(map)) : ls.removeItem(k)));
      }
    },

    /** restore: remove every allow-listed item that is not part of `target` (a state); tiles are never removed (the map only grows) */
    async prune(target, { suppress = (fn) => fn() } = {}) {
      const seed = target.kv[SEED_KEY] != null ? target.kv[SEED_KEY] : seedOf();
      for (const k of lsKeys()) {
        const kind = classifyKey(k, seed);
        if (kind === 'kv' && !(k in target.kv) && !(k in target.big)) suppress(() => ls.removeItem(k));
        else if (kind === 'enc' && !target.enc[k]) suppress(() => ls.removeItem(k));
      }
      for (const d of Object.keys(IDB_DOMAINS)) {
        const keep = target.idb[d] || {};
        for (const k of await idb.keys(d)) if (!(String(k) in keep)) await suppress(() => idb.delete(d, k));
      }
    },
  };
  return api;
}

/** diff one entry map (drift-bestiary, drift-enc-*) against the known state: picture chunks only for pictures that changed */
async function encOps(k, raw, known, ops, put, hash) {
  const old = known.enc[k] || {};
  let map = null;
  if (raw != null) { try { map = JSON.parse(raw); } catch { map = null; } if (!map || typeof map !== 'object' || Array.isArray(map)) return; }
  const cur = map || {};
  for (const id of Object.keys(old)) if (!(id in cur)) ops.push({ t: 'enc', k, id, del: 1 });
  for (const [id, e] of Object.entries(cur)) {
    if (!e || typeof e !== 'object') continue;
    const o = old[id], img = typeof e.img === 'string' ? e.img : '';
    const { img: _drop, ...rest } = e;
    let entry;
    if (img) {
      const ic = crc32(img).toString(16).padStart(8, '0');
      if (o && o.ic === ic && o.i) entry = { r: rest, i: o.i, ic, ...(o.m ? { m: o.m } : {}) };
      else {
        const p = parseDataUrl(img);
        if (p) { const h = await hash(p.bytes); put(h, p.bytes); entry = { r: rest, i: h, ic, ...(p.mime !== 'image/jpeg' ? { m: p.mime } : {}) }; }
        else entry = { r: e, i: '', ic: '' };   // not a base64 data URL: kept inline
      }
    } else entry = { r: e, i: '', ic: '' };
    if (!o || stable(o) !== stable(entry)) ops.push({ t: 'enc', k, id, ...entry });
  }
}
/** synchronous variant: false when an entry's picture changed (needs hashing) */
function encSync(k, raw, known, ops) {
  const old = known.enc[k] || {};
  let map = null;
  if (raw != null) { try { map = JSON.parse(raw); } catch { return false; } if (!map || typeof map !== 'object' || Array.isArray(map)) return false; }
  const cur = map || {}, out = [];
  for (const id of Object.keys(old)) if (!(id in cur)) out.push({ t: 'enc', k, id, del: 1 });
  for (const [id, e] of Object.entries(cur)) {
    if (!e || typeof e !== 'object') continue;
    const o = old[id], img = typeof e.img === 'string' ? e.img : '';
    const { img: _drop, ...rest } = e;
    let entry;
    if (img) {
      const ic = crc32(img).toString(16).padStart(8, '0');
      if (!(o && o.ic === ic && o.i)) return false;
      entry = { r: rest, i: o.i, ic, ...(o.m ? { m: o.m } : {}) };
    } else entry = { r: e, i: '', ic: '' };
    if (!o || stable(o) !== stable(entry)) out.push({ t: 'enc', k, id, ...entry });
  }
  for (const o of out) ops.push(o);
  return true;
}
