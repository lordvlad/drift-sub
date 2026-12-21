/**
 * IndexedDB port of the sync (the interface local.js works on): the five databases of the game (allowlist.js) opened with the SAME schema the game's own
 * modules create, so a fresh device that restores before the game ever opened a database ends up with the stores the game expects.
 * One connection per database is kept; it closes itself when the game wants to upgrade the database.
 */
import { IDB_DOMAINS, SEAMAP } from './allowlist.js';

const CFG = { ...IDB_DOMAINS, tiles: SEAMAP };
const conns = new Map();

function open(d) {
  let p = conns.get(d);
  if (p) return p;
  const cfg = CFG[d];
  p = new Promise((res, rej) => {
    const r = indexedDB.open(cfg.db, 1);
    r.onupgradeneeded = () => {
      const s = r.result.createObjectStore(cfg.store, d === 'tiles' ? { keyPath: 'key' } : cfg.auto ? { keyPath: cfg.key, autoIncrement: true } : { keyPath: cfg.key });
      if (d === 'tiles') s.createIndex('seed', 'seed');
    };
    r.onsuccess = () => { const db = r.result; db.onversionchange = () => { db.close(); conns.delete(d); }; res(db); };
    r.onerror = r.onblocked = () => { conns.delete(d); rej(r.error || new Error('IndexedDB blocked')); };
  });
  conns.set(d, p);
  p.catch(() => conns.delete(d));
  return p;
}
const wait = (q) => new Promise((res, rej) => { q.oncomplete = () => res(); q.onerror = q.onabort = () => rej(q.error); });
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

/** `hooks.suppress(fn)` runs a write so that the dirty hooks ignore it (set by hooks.js); the port itself only needs it around the store calls */
export function browserIdb(suppress = (fn) => fn()) {
  const tx = async (d, mode) => { const db = await open(d); return db.transaction(CFG[d].store, mode); };
  return {
    async keys(d) { return req((await tx(d, 'readonly')).objectStore(CFG[d].store).getAllKeys()); },
    async get(d, k) { return req((await tx(d, 'readonly')).objectStore(CFG[d].store).get(k)); },
    async getMany(d, keys) { const s = (await tx(d, 'readonly')).objectStore(CFG[d].store); return Promise.all(keys.map((k) => req(s.get(k)))); },
    async tileKeys(seed) { return req((await tx('tiles', 'readonly')).objectStore('tiles').index('seed').getAllKeys(IDBKeyRange.only(seed))); },
    async put(d, rec) { const q = await tx(d, 'readwrite'); suppress(() => q.objectStore(CFG[d].store).put(rec)); await wait(q); },
    async putMany(d, recs) { const q = await tx(d, 'readwrite'), s = q.objectStore(CFG[d].store); suppress(() => { for (const r of recs) s.put(r); }); await wait(q); },
    async delete(d, k) { const q = await tx(d, 'readwrite'); suppress(() => q.objectStore(CFG[d].store).delete(k)); await wait(q); },
    async deleteSeed(seed) {
      const q = await tx('tiles', 'readwrite'), s = q.objectStore('tiles');
      suppress(() => { s.index('seed').openKeyCursor(IDBKeyRange.only(seed)).onsuccess = (e) => { const c = e.target.result; if (c) { s.delete(c.primaryKey); c.continue(); } }; });
      await wait(q);
    },
    /** total bytes of the stores' Blob fields is not known cheaply: counts only */
    async count(d) { return req((await tx(d, 'readonly')).objectStore(CFG[d].store).count()); },
  };
}
