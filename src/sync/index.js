/**
 * Browser wiring of the sync: the manager with the real localStorage, IndexedDB port, drivers and page hooks. Loaded lazily (boot.js when sync is on,
 * the title screen entry on click); a device that never uses sync never runs any of it.
 */
import { createManager } from './manager.js';
import * as hooks from './hooks.js';
import { browserIdb } from './idbport.js';
import { FsaDriver } from './drivers/dirhandle.js';
import { AndroidDriver } from './drivers/android.js';
import { bus } from '../bus.js';

let mgr = null, sayFn = null;
/** the game's quiet message line (main.js passes `notify`) */
export const setSay = (fn) => { sayFn = fn; };

export function getManager() {
  if (mgr) return mgr;
  mgr = createManager({
    ls: localStorage, idb: browserIdb(hooks.suppress), drivers: { android: AndroidDriver, fsa: FsaDriver, ...window.__driftSyncDrivers }, hooks,   // __driftSyncDrivers: a test hook (a page script may replace a driver kind)
    win: window, doc: document, session: sessionStorage, reload: () => location.reload(), started: () => { const i = document.getElementById('intro'); return !!(i && i.classList.contains('gone')); }, say: (m) => { if (sayFn) sayFn(m); },
    debug: (...a) => console.warn(...a),
  });
  mgr.onStatus = (s) => bus.emit('sync', s);
  window.__driftSync = Object.assign(window.__driftSync || {}, { manager: mgr });   // test hook (the Android driver keeps its own `done` here)
  return mgr;
}
