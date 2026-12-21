/**
 * The sync manager: everything between the engine and the page. Meta data (device local, localStorage 'drift-sync'), dirty tracking, the debounced
 * automatic flush, the final write when the page goes away, start-up pull, the connect / restore / split brain flows the dialogs drive, status and calm
 * messages, the zip export / import fallback. Idle when off: boot.js only imports this file when meta says sync is on, the title screen imports it on click.
 * `createManager(env)` takes its environment (storage, drivers, hooks, timers) so the unit scripts run it without a browser; the browser build is
 * `getManager()` at the bottom.
 *
 * Meta: { v, on, dev, kind: 'fsa' | 'android', mode: 'append' | 'files', folder (display name), last (ms of the last confirmed flush), sig (listing signature of
 * the other devices' files at the last check), dirty: [ids], pf: { seq, ids } (a synchronous final write that was not confirmed) }.
 * Status: { state: 'off' | 'connecting' | 'idle' | 'syncing' | 'error' | 'permission', code, progress, plan, last, folder }; every change emits `onStatus`.
 */
import { SyncEngine } from './engine.js';
import { createLocal } from './local.js';
import { randomId } from './codec.js';
import { summarize } from './state.js';

export const META_KEY = 'drift-sync';
/** tunables (the debug menu group 'Sync' changes `debounce`) */
export const config = { debounce: 25000, retry: [60000, 180000, 600000], settle: 400 };

const MSG = {
  EUNAVAIL: 'The sync folder is not reachable right now. Your game is safe on this device.',
  EACCES: 'The sync folder needs permission again.',
  ENOSPC: 'There is no space left in the sync folder.',
  ECORRUPT: 'Something in the sync folder looks damaged. Your game is safe on this device.',
};
export const messageFor = (code) => MSG[code] || 'Syncing hit a problem. Your game is safe on this device.';

export function readMeta(ls) {
  try { const m = JSON.parse(ls.getItem(META_KEY) || 'null'); if (m && typeof m === 'object') return { v: 1, on: false, dirty: [], ...m }; } catch { /* unreadable: start clean */ }
  return { v: 1, on: false, dirty: [] };
}

export function createManager(env) {
  const { ls, idb, drivers, hooks } = env;
  const now = env.now || Date.now, setT = env.setTimeout || setTimeout, clearT = env.clearTimeout || clearTimeout;
  const local = createLocal({ ls, idb });
  const meta = readMeta(ls);
  const dirty = new Set(meta.dirty || []);
  const status = { state: meta.on ? 'connecting' : 'off', code: '', progress: null, plan: null, last: meta.last || 0, folder: meta.folder || '' };
  let tileMarks = 0, driver = null, engine = null, timer = 0, saveTimer = 0, retryTimer = 0, running = null, rerun = false, retries = 0, errShown = '', attached = false, connecting = null;
  const api = { meta, status, dirty, local, config, late: false, onStatus: null, get engine() { return engine; }, get driver() { return driver; } };

  const emit = () => { if (api.onStatus) api.onStatus(status); };
  const set = (patch) => { Object.assign(status, patch); emit(); };
  const say = (m) => { if (env.say) env.say(m); };
  let inflight = [];   // ids of the flush in progress: they stay in the saved list until the folder confirmed them
  const save = () => { clearT(saveTimer); saveTimer = 0; meta.dirty = [...new Set([...dirty, ...inflight])]; if (engine && engine.loaded && engine.hasChain) meta.seq = engine.seq; try { ls.setItem(META_KEY, JSON.stringify(meta)); } catch { /* storage full: sync keeps working this session */ } };
  const saveSoon = () => { if (!saveTimer) saveTimer = setT(save, 1500); };
  const progress = (p) => { status.progress = p; emit(); };

  function makeEngine(d, mode) {
    return new SyncEngine({ driver: d, local, dev: meta.dev, mode: mode || meta.mode || 'append', now, onProgress: progress });
  }
  const codeOf = (e) => (e && e.code) || 'EIO';

  // ------------------------------------------------------------ dirty tracking and the automatic flush
  function markDirty(id) {
    // Writes before the first dive are the game normalising what it loaded (a restored logbook, the map tiles at the spawn point): not the player's changes,
    // and counting them would make every restored device look "changed" to the others. Local data stays as it is; the next real save syncs it.
    if (!meta.on || (env.started && !env.started())) return;
    dirty.add(id);
    if (id.startsWith('tile:') && ++tileMarks > 1500) {   // a long stretch offline: one rescan of the map instead of thousands of ids in the saved list
      for (const d of [...dirty]) if (d.startsWith('tile:')) dirty.delete(d);
      const s = local.keptSeed(); if (s != null) dirty.add('tiles-all:' + s);
      tileMarks = 0;
    }
    saveSoon(); schedule();
  }
  const isSame = (k, v) => !!(engine && engine.loaded && engine.known.kv[k] === v && !dirty.has('kv:' + k));
  function schedule(delay) {
    if (timer || !meta.on || !engine || status.plan || status.state === 'permission') return;
    timer = setT(() => { timer = 0; return flush('auto'); }, delay == null ? config.debounce : delay);
  }

  /** the folder as the engine sees it: loaded once per session (own chain), then kept in step by the engine */
  async function ensureReady() {
    if (!engine.loaded) {
      await engine.load();
      if (meta.pf) { if (engine.seq < meta.pf.seq) for (const id of meta.pf.ids) dirty.add(id); meta.pf = null; save(); }
      if (engine.hasChain && meta.seq && engine.seq < meta.seq) { for (const id of await engine.allIds()) dirty.add(id); meta.seq = engine.seq; save(); }   // the folder lost lines this device wrote: rescan everything against it
    }
    if (!engine.hasChain) {   // the folder was emptied: publish this device again when nobody else is there, else ask
      const { peers } = await engine.peers();
      if (!peers.length) { await engine.publishLocal('first'); say('The sync folder was empty: your game is in it again.'); }
      else { set({ state: 'idle', plan: { ...(await buildPlan(meta.kind, null)), connecting: false } }); throw Object.assign(new Error('choose'), { code: 'ECHOOSE' }); }
    }
  }

  function flush(reason = 'auto') {
    if (!meta.on || !engine) return Promise.resolve(false);
    if (running) { rerun = true; return running; }
    running = (async () => {
      const ids = [...dirty]; for (const id of ids) dirty.delete(id);
      inflight = ids;
      set({ state: 'syncing', code: '', progress: null });
      try {
        if (status.plan) { for (const id of ids) dirty.add(id); return false; }
        await ensureReady();
        if (status.plan) { for (const id of ids) dirty.add(id); return false; }
        if (ids.includes('clear')) { ids.splice(ids.indexOf('clear'), 1); ids.push(...await engine.allIds()); }   // localStorage.clear(): look at everything
        tileMarks = 0;
        await engine.flush(ids);
        inflight = []; meta.last = now(); status.last = meta.last; retries = 0; clearT(retryTimer); retryTimer = 0; save();
        if (errShown) { errShown = ''; say('Back in sync with the folder.'); }
        if (reason === 'now') say('Saved to the folder.');
        set({ state: 'idle', code: '', progress: null });
        return true;
      } catch (e) {
        for (const id of ids) dirty.add(id);
        inflight = [];
        save();
        if (codeOf(e) === 'ECHOOSE') { set({ state: 'idle' }); return false; }
        fail(e, reason);
        return false;
      } finally {
        running = null; inflight = [];
        if (rerun) { rerun = false; if (dirty.size) schedule(1000); }
      }
    })();
    return running;
  }

  function fail(e, reason) {
    const code = codeOf(e);
    if (env.debug) env.debug('sync error', e);
    set({ state: code === 'EACCES' ? 'permission' : 'error', code, progress: null });
    if (errShown !== code || reason === 'now') { errShown = code; say(messageFor(code)); }
    if (code !== 'EACCES' && meta.on) {
      const wait = config.retry[Math.min(retries++, config.retry.length - 1)];
      clearT(retryTimer); retryTimer = setT(() => { retryTimer = 0; if (dirty.size || status.state === 'error') { if (engine) engine.loaded = false; return flush('retry'); } }, wait);
    }
  }

  // ------------------------------------------------------------ page lifecycle
  /** hidden / pagehide: one synchronous line with what needs no await; whatever is heavy is flushed asynchronously (it may be cut off and stays dirty) */
  function leaving(final) {
    if (!meta.on || !engine) return;
    try {
      if (engine.loaded && engine.hasChain && !status.plan && status.state !== 'permission') {
        const handled = engine.finalLine(dirty);
        for (const id of handled) dirty.delete(id);
        meta.pf = engine.pendingFinal ? { seq: engine.pendingFinal.seq, ids: engine.pendingFinal.ids } : meta.pf;
      }
    } catch (e) { if (env.debug) env.debug('sync final line failed', e); }
    save();
    if (!final && dirty.size && !running) flush('hidden');
  }
  function attachLifecycle() {
    if (attached || !env.win) return;
    attached = true;
    env.win.addEventListener('visibilitychange', () => { if (env.doc.hidden) leaving(false); else if (status.state === 'error' && engine) { engine.loaded = false; flush('retry'); } });
    env.win.addEventListener('pagehide', () => leaving(true));
  }

  // ------------------------------------------------------------ start-up
  /** boot: hooks first (nothing may be missed), then the folder check. Resolves with 'ready' | 'pulled' (the page is reloading) | 'pending' (dialog needed) | 'off' | 'down' */
  async function startup() {
    if (!meta.on) return 'off';
    hooks.install({ onDirty: markDirty, isSame });
    try {
      const D = drivers[meta.kind];
      driver = D && (await D.restore());
      if (!driver) { set({ state: 'error', code: 'EUNAVAIL' }); return 'down'; }
      engine = makeEngine(driver);
      if (!(await driver.persisted())) { set({ state: 'permission', code: 'EACCES' }); return 'down'; }
      const sc = await engine.scan();
      if (sc.sig === meta.sig) { set({ state: 'idle', code: '' }); if (dirty.size) schedule(3000); return 'ready'; }
      await ensureReady();
      const { peers, sig } = await engine.peers();
      const plan = engine.assess(peers, dirty.size > 0);
      if (plan.kind === 'ff' && !api.late) { await pull(plan); return 'pulled'; }
      if (plan.kind !== 'current') {   // a split, or a newer game found after the title screen stopped waiting: the player decides (never a reload mid dive)
        await describeSplit(plan);
        if (api.late && env.started && env.started()) say('A newer game is waiting in the sync folder. Restart to look at it.');
        return 'pending';
      }
      meta.sig = sig; save();
      set({ state: 'idle', code: '' });
      if (dirty.size) schedule(3000);
      return 'ready';
    } catch (e) {
      if (codeOf(e) === 'ECHOOSE') return 'pending';
      fail(e, 'start'); return 'down';
    }
  }

  async function pull(plan, { split = false } = {}) {
    set({ state: 'syncing' });
    const ids = split ? [...dirty] : null;
    await engine.adopt(plan.peer, { dirty: ids, suppress: hooks.suppress, onProgress: progress });
    for (const id of dirty) dirty.delete(id);
    const sc = await engine.scan(); meta.sig = sc.sig; meta.last = now();
    try { env.session && env.session.setItem('drift-sync-note', 'pulled'); } catch { /* none */ }
    save();
    env.reload();
    await new Promise(() => {});   // the page is going away
  }

  async function describeSplit(plan) {
    const theirs = plan.peers.map((p) => ({ dev: p.dev, t: p.t, summary: summarize(p.state) }));
    set({ state: 'idle', plan: { type: 'split', mine: await local.quickSummary(), mineAt: meta.last || 0, theirs, newest: plan.peer.dev, _plan: plan } });
  }

  // ------------------------------------------------------------ the dialogs' calls
  const supported = () => Object.entries(drivers).filter(([, D]) => D.supported && D.supported()).map(([k]) => k);

  /** look into the picked folder and say what the dialog should offer */
  async function buildPlan(kind, probed) {
    const own = await engine.load(), { peers, sig } = await engine.peers();
    let plan;
    if (own) {   // this device was in this folder before: it continues; everything local is rescanned
      const a = engine.assess(peers, true);
      plan = a.kind === 'split' ? { type: 'split', _plan: a } : { type: 'resume', _plan: a };
      if (a.kind === 'split') { plan.theirs = a.peers.map((p) => ({ dev: p.dev, t: p.t, summary: summarize(p.state) })); plan.mine = await local.quickSummary(); plan.newest = a.peer.dev; }
    } else if (!peers.length) plan = { type: 'empty' };
    else {
      const live = engine.heads(peers);
      plan = { type: 'existing', theirs: live.map((p) => ({ dev: p.dev, t: p.t, summary: summarize(p.state) })), newest: live[0].dev, _peers: live };
      plan.mine = await local.quickSummary();
    }
    plan.kind = kind; plan.sig = sig; plan.mode = engine.mode;
    return plan;
  }

  /** step 1 of connecting: ask for a folder, look into it. Resolves with the plan the dialog shows (or null when the player cancelled the picker). */
  async function begin(kind) {
    const D = drivers[kind];
    set({ code: '', progress: null });
    try {
      const d = await D.pick();
      if (!d) return null;
      meta.dev = meta.dev || randomId(8);
      driver = d; engine = makeEngine(d);
      engine.mode = await engine.probe();
      const plan = await buildPlan(kind);
      set({ plan: { ...plan, connecting: true } });
      return status.plan;
    } catch (e) {
      driver = null; engine = null;
      set({ plan: null });
      throw e;
    }
  }

  function activate(plan) {
    meta.on = true; meta.kind = plan.kind; meta.mode = engine.mode; meta.folder = driver.name; meta.last = now(); meta.sig = plan.sig; meta.pf = null;
    for (const id of dirty) dirty.delete(id);
    save();
    hooks.install({ onDirty: markDirty, isSame });
    attachLifecycle();
    set({ state: 'idle', code: '', progress: null, plan: null, folder: driver.name, last: meta.last });
  }

  /**
   * step 2: the player's choice. 'start' (empty folder) / 'replace' (keep this device, overwrite the folder) / 'restore' (take the folder) / 'resume'
   * (this device was here before) / 'theirs' (split brain: take the other side) / 'mine' (split brain: keep this device).
   */
  async function choose(choice, dev) {
    const plan = status.plan; if (!plan) return;
    const connecting = !!plan.connecting;
    set({ state: 'syncing', progress: null });
    try {
      if (choice === 'start') { await engine.publishLocal('first'); activate(plan); say('Syncing is on. Your game is in the folder.'); }
      else if (choice === 'replace') { await engine.publishLocal('replace', { base: Object.fromEntries(plan._peers.map((p) => [p.dev, p.seq])) }); activate(plan); say('Syncing is on. Your game is in the folder.'); }
      else if (choice === 'restore') {
        const peer = plan._peers.find((p) => p.dev === (dev || plan.newest));
        await engine.adopt(peer, { wipe: true, suppress: hooks.suppress, onProgress: progress });
        activate(plan);
        try { env.session && env.session.setItem('drift-sync-note', 'restored'); } catch { /* none */ }
        env.reload(); await new Promise(() => {});
      } else if (choice === 'resume') {
        activate(plan);
        for (const id of await engine.allIds()) dirty.add(id);
        save(); schedule(1000); say('Syncing is on again.');
      } else if (choice === 'mine') {
        const a = plan._plan;
        if (connecting) activate(plan);
        await engine.keepMine(a.peers);
        meta.sig = (await engine.scan()).sig; meta.last = now(); save();
        set({ state: 'idle', plan: null, last: meta.last, progress: null });
        say('Syncing is on. Your game is in the folder.');
      } else if (choice === 'theirs') {
        const a = plan._plan;
        if (connecting) { activate(plan); for (const id of await engine.allIds()) dirty.add(id); }
        await pull(a, { split: true });
      }
    } catch (e) {
      if (!meta.on) { driver = null; engine = null; }
      set({ state: meta.on ? 'error' : 'off', code: codeOf(e), progress: null });
      throw e;
    }
  }

  /** leave the dialog without connecting: forget the picked folder (only a folder that was not set up yet) */
  async function cancel() {
    if (!meta.on) { try { if (driver && driver.forget) await driver.forget(); } catch { /* nothing remembered */ } driver = null; engine = null; }
    set({ plan: null, state: meta.on ? status.state === 'connecting' ? 'idle' : status.state : 'off', progress: null });
  }

  /** 'Sync now': flush, then look at the folder again (a newer game from another device is offered or taken) */
  async function syncNow() {
    if (!meta.on || !engine) return false;
    if (status.state === 'permission') return false;
    const ok = await flush('now');
    if (!ok || status.plan) return ok;
    try {
      const { peers, sig } = await engine.peers();
      const plan = engine.assess(peers, dirty.size > 0);
      if (plan.kind === 'ff') { await pull(plan); return true; }
      if (plan.kind === 'split') { await describeSplit(plan); return true; }
      meta.sig = sig; save();
    } catch (e) { fail(e, 'now'); return false; }
    return ok;
  }

  async function reconnect() {
    if (!driver || !driver.reconnect) return false;
    const ok = await driver.reconnect();
    if (ok) { set({ state: 'idle', code: '' }); if (engine) engine.loaded = false; flush('now'); }
    return ok;
  }

  async function stop() {
    try { if (engine && engine.loaded && status.state !== 'error' && status.state !== 'permission') await flush('stop'); } catch { /* best effort */ }
    clearT(timer); timer = 0; clearT(retryTimer); retryTimer = 0;
    hooks.uninstall();
    try { if (driver && driver.forget) await driver.forget(); } catch { /* nothing remembered */ }
    meta.on = false; meta.dirty = []; meta.sig = ''; meta.pf = null; for (const id of dirty) dirty.delete(id);
    driver = null; engine = null;
    save();
    set({ state: 'off', code: '', plan: null, progress: null, folder: '' });
  }

  /** files / bytes in the folder (for the dialog) */
  async function measure() {
    if (!driver) return null;
    try {
      const a = await driver.list(''), b = await driver.list('chunks');
      return { files: a.length + b.length, bytes: [...a, ...b].reduce((n, f) => n + (f.size || 0), 0) };
    } catch { return null; }
  }

  // ------------------------------------------------------------ zip fallback (browsers without a folder picker)
  /** the whole game as one zip: the engine writes a normal folder into memory, the zip is that folder */
  async function exportZip() {
    const { MemoryDriver } = await import('./driver.js'), { zipFolder } = await import('./zip.js');
    const mem = new MemoryDriver('backup');
    const e = new SyncEngine({ driver: mem, local, dev: randomId(8), now, onProgress: progress });
    await e.load(); await e.publishLocal('first');
    const bytes = await zipFolder(mem, { deflate: true, onProgress: (p) => progress({ phase: 'zip', done: p.done, total: p.total }) });
    progress(null);
    return bytes;
  }
  async function importZip(bytes) {
    const { MemoryDriver } = await import('./driver.js'), { unzipToFolder } = await import('./zip.js');
    const mem = new MemoryDriver('backup');
    await unzipToFolder(bytes, mem);
    const e = new SyncEngine({ driver: mem, local, dev: randomId(8), now, onProgress: progress });
    await e.load();
    const { peers } = await e.peers();
    const live = e.heads(peers);
    if (!live.length) { const err = new Error('empty backup'); err.code = 'ECORRUPT'; throw err; }
    return { summary: summarize(live[0].state), at: live[0].t, apply: async () => {
      await e.adopt(live[0], { wipe: true, suppress: hooks.suppress, onProgress: progress });
      try { env.session && env.session.setItem('drift-sync-note', 'restored'); } catch { /* none */ }
      env.reload(); await new Promise(() => {});
    } };
  }

  Object.assign(api, { startup, begin, choose, cancel, syncNow, stop, reconnect, flush, measure, exportZip, importZip, supported, markDirty, leaving, attachLifecycle, save, set });
  return api;
}
