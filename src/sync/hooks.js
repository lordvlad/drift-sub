/**
 * Dirty hooks of the sync: ONE place that notices writes to allow-listed state, so the game's own save functions stay untouched.
 *   localStorage   Storage.prototype.setItem / removeItem / clear (only the page's own localStorage)
 *   IndexedDB      IDBObjectStore.prototype.put / add / delete / clear (only the sync's databases, see allowlist.js)
 * install() is called only while sync is on (boot.js / the manager); uninstall() puts the originals back, so a device that never uses sync runs with
 * the plain prototypes and no listeners. `onDirty(id)` gets item ids (see local.js); `isSame(key, value)` lets the manager drop a localStorage write whose
 * value is already synced (the fleet saves every 5 s). `suppress(fn)` runs fn with the hooks muted (the sync's own writes).
 */
import { classifyKey, DB_DOMAIN, SEED_KEY } from './allowlist.js';

let installed = null, muted = 0;
export const isInstalled = () => !!installed;
export function suppress(fn) { muted++; try { return fn(); } finally { muted--; } }

export function install({ onDirty, isSame }) {
  if (installed) return;
  const S = Storage.prototype, O = IDBObjectStore.prototype;
  const orig = { set: S.setItem, rem: S.removeItem, clr: S.clear, put: O.put, add: O.add, del: O.delete, clear: O.clear };
  const ls = (() => { try { return localStorage; } catch { return null; } })();
  const lsKey = (k, v, removed) => {
    const kind = classifyKey(k, ls.getItem(SEED_KEY));
    if (!kind) return;
    if (!removed && kind === 'kv' && isSame && isSame(k, v)) return;
    onDirty('kv:' + k);
  };
  S.setItem = function (k, v) {
    const r = orig.set.call(this, k, v);
    if (this === ls && !muted) { try { lsKey(String(k), String(v), false); } catch { /* never break the game's save */ } }
    return r;
  };
  S.removeItem = function (k) {
    const r = orig.rem.call(this, k);
    if (this === ls && !muted) { try { lsKey(String(k), null, true); } catch { /* ignore */ } }
    return r;
  };
  S.clear = function () {
    const r = orig.clr.call(this);
    if (this === ls && !muted) onDirty('clear');
    return r;
  };
  const domainOf = (store) => { try { return DB_DOMAIN[store.transaction.db.name] || null; } catch { return null; } };
  const wrapWrite = (fn) => function (...a) {
    const d = !muted && domainOf(this), r = fn.apply(this, a);
    if (d) r.addEventListener('success', () => onDirty(d === 'tiles' ? 'tile:' + String(r.result) : 'i:' + d + ':' + String(r.result)));
    return r;
  };
  O.put = wrapWrite(orig.put); O.add = wrapWrite(orig.add);
  O.delete = function (key) {
    const d = !muted && domainOf(this), r = orig.del.call(this, key);
    if (d && d !== 'tiles') r.addEventListener('success', () => onDirty(typeof key === 'string' || typeof key === 'number' ? 'i:' + d + ':' + key : 'all:' + d));
    return r;
  };
  O.clear = function () {
    const d = !muted && domainOf(this), r = orig.clear.call(this);
    if (d && d !== 'tiles') r.addEventListener('success', () => onDirty('all:' + d));
    return r;
  };
  installed = { orig, S, O };
}

export function uninstall() {
  if (!installed) return;
  const { orig, S, O } = installed;
  S.setItem = orig.set; S.removeItem = orig.rem; S.clear = orig.clr; O.put = orig.put; O.add = orig.add; O.delete = orig.del; O.clear = orig.clear;
  installed = null;
}
