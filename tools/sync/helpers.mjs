// Shared test helpers of the sync unit scripts: a localStorage stand-in, a Map based IndexedDB port, and a "device" = local adapter + engine on a driver.
import { createLocal } from '../../src/sync/local.js';
import { SyncEngine } from '../../src/sync/engine.js';
import { IDB_DOMAINS, classifyKey } from '../../src/sync/allowlist.js';
import { stable } from '../../src/sync/state.js';

export function fakeLs(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, clear: () => m.clear(),
    map: m,
  };
}

/** Map based port with the interface of idbport.js; auto ids for 'album' like the game's store */
export function fakeIdb() {
  const stores = { tiles: new Map() };
  for (const d of Object.keys(IDB_DOMAINS)) stores[d] = new Map();
  let next = 1;
  return {
    stores,
    async keys(d) { return [...stores[d].keys()]; },
    async get(d, k) { return stores[d].get(k); },
    async getMany(d, keys) { return keys.map((k) => stores[d].get(k)); },
    async tileKeys(seed) { return [...stores.tiles.values()].filter((r) => r.seed === seed).map((r) => r.key); },
    async put(d, rec) { const key = IDB_DOMAINS[d] ? IDB_DOMAINS[d].key : 'key'; stores[d].set(rec[key], rec); },
    async putMany(d, recs) { for (const r of recs) stores[d].set(r.key, r); },
    async delete(d, k) { stores[d].delete(k); },
    async deleteSeed(seed) { for (const [k, r] of stores.tiles) if (r.seed === seed) stores.tiles.delete(k); },
    /** the game's Store.add: autoincrement id */
    addShot(rec) { rec.id = Math.max(next, ...[...stores.album.keys()].map((k) => k + 1)); next = rec.id + 1; stores.album.set(rec.id, rec); return rec.id; },
  };
}

export const jpeg = (n, len = 300) => { const u = new Uint8Array(len); for (let i = 0; i < len; i++) u[i] = (i * 31 + n * 17) & 255; u[0] = 0xff; u[1] = 0xd8; return u; };
export const blobOf = (n, len) => new Blob([jpeg(n, len)], { type: 'image/jpeg' });
export const dataUrl = (n, len = 400) => 'data:image/jpeg;base64,' + Buffer.from(jpeg(n, len)).toString('base64');
export const tile = (seed, cx, cz, n = 0) => ({ key: seed + ':' + cx + ':' + cz, seed, cx, cz, v: 1, z: 0, d: Uint8Array.from([n & 255, cx & 255, cz & 255, 7, 7, 7]) });

/** a device: storage + adapter + engine on the given driver */
export function device(driver, id, { ls, idb, mode = 'append', now } = {}) {
  ls = ls || fakeLs(); idb = idb || fakeIdb();
  const local = createLocal({ ls, idb });
  const engine = new SyncEngine({ driver, local, dev: id, mode, now });
  return { id, ls, idb, local, engine };
}

/** every allow-listed localStorage value and record of a device as plain data, for equality checks */
export async function dump(d) {
  const out = { ls: {}, idb: {} };
  const seed = d.ls.getItem('drift-seed');
  for (const k of [...d.ls.map.keys()].sort()) if (classifyKey(k, seed)) { const v = d.ls.getItem(k); let j = null; try { j = JSON.parse(v); } catch { /* plain string */ } out.ls[k] = j && typeof j === 'object' ? 'json:' + stable(j) : v; }
  for (const dom of Object.keys(IDB_DOMAINS)) {
    out.idb[dom] = {};
    for (const [k, r] of d.idb.stores[dom]) {
      const rec = {};
      for (const [f, v] of Object.entries(r)) rec[f] = v instanceof Blob ? 'blob:' + v.type + ':' + Buffer.from(await v.arrayBuffer()).toString('hex') : v;
      out.idb[dom][k] = rec;
    }
  }
  out.tiles = [...d.idb.stores.tiles.values()].filter((r) => String(r.seed) === seed).map((r) => [r.key, r.v, r.z, Buffer.from(r.d).toString('hex')]).sort();
  return out;
}
