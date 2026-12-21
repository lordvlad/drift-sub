import { describe, expect, test } from 'bun:test';
import { MemoryDriver } from '../../src/sync/driver.js';
import { createManager, META_KEY } from '../../src/sync/manager.js';
import { fakeLs, fakeIdb, blobOf } from './helpers.mjs';

/** a manager on fake storage, a shared MemoryDriver as "the folder" and manual timers */
function rig(folder, { ls = fakeLs(), idb = fakeIdb(), started = true } = {}) {
  const timers = [], msgs = [], hooks = { installed: 0, uninstalled: 0, onDirty: null, suppress: (fn) => fn(), install(o) { this.installed++; this.onDirty = o.onDirty; this.isSame = o.isSame; }, uninstall() { this.uninstalled++; } };
  const reloads = { n: 0 };
  const Drv = { supported: () => true, pick: async () => folder, restore: async () => folder };
  folder.forget = async () => {};
  const listeners = {};
  const win = { addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); } }, doc = { hidden: false };
  const m = createManager({ ls, idb, drivers: { fsa: Drv }, hooks, win, doc, say: (x) => msgs.push(x), reload: () => { reloads.n++; }, started: () => started,
    setTimeout: (fn, ms) => { const t = { fn, ms, off: false }; timers.push(t); return t; }, clearTimeout: (t) => { if (t) t.off = true; } });
  const live = () => timers.filter((t) => !t.off);
  const fire = async (ms) => { const t = live().find((x) => x.ms === ms); t.off = true; await t.fn(); };
  return { m, ls, idb, timers, live, fire, msgs, hooks, reloads, listeners, win, doc };
}
const connect = async (r) => { await r.m.begin('fsa'); await r.m.choose(r.m.status.plan.type === 'empty' ? 'start' : 'replace'); };
const settle = (ms = 300) => new Promise((x) => setTimeout(x, ms));

describe('manager', () => {
  test('off: nothing is installed, no timers, no listeners', async () => {
    const r = rig(new MemoryDriver());
    expect(await r.m.startup()).toBe('off');
    expect(r.hooks.installed).toBe(0); expect(r.timers.length).toBe(0); expect(Object.keys(r.listeners).length).toBe(0);
    r.m.markDirty('kv:drift-pearls');   // a stray call changes nothing
    expect(r.timers.length).toBe(0); expect(r.m.dirty.size).toBe(0);
  });

  test('connect to an empty folder, debounced flush: one timer however many writes', async () => {
    const folder = new MemoryDriver(), r = rig(folder);
    r.ls.setItem('drift-seed', '11'); r.ls.setItem('drift-pearls', '10');
    await r.m.begin('fsa'); expect(r.m.status.plan.type).toBe('empty');
    await r.m.choose('start');
    expect(r.m.meta.on).toBe(true); expect(r.hooks.installed).toBe(1); expect(r.m.status.plan).toBe(null);
    expect(JSON.parse(r.ls.getItem(META_KEY)).on).toBe(true);
    expect(r.live().length).toBe(0);   // idle: no timer
    r.ls.setItem('drift-pearls', '11'); r.hooks.onDirty('kv:drift-pearls'); r.hooks.onDirty('kv:drift-pearls'); r.hooks.onDirty('kv:drift-fleet');
    expect(r.live().filter((t) => t.ms === r.m.config.debounce).length).toBe(1);
    await r.fire(r.m.config.debounce);
    expect(r.m.dirty.size).toBe(0); expect(r.m.status.state).toBe('idle'); expect(r.m.meta.last).toBeGreaterThan(0);
    expect([...folder.files.keys()].some((n) => n.startsWith('log-'))).toBe(true);
  });

  test('writes before the first dive are not counted as changes', async () => {
    const r = rig(new MemoryDriver(), { started: false });
    r.ls.setItem('drift-seed', '11'); await connect(r);
    r.hooks.onDirty('kv:drift-pearls');
    expect(r.m.dirty.size).toBe(0);
  });

  test('unreachable folder: calm message once, ids stay dirty, retry timer, calm message when back', async () => {
    const folder = new MemoryDriver(), r = rig(folder);
    r.ls.setItem('drift-seed', '11'); await connect(r);
    r.ls.setItem('drift-pearls', '5'); r.hooks.onDirty('kv:drift-pearls');
    folder.inject.gone = true;
    await r.fire(r.m.config.debounce);
    expect(r.m.status.state).toBe('error'); expect(r.m.status.code).toBe('EUNAVAIL'); expect(r.m.dirty.has('kv:drift-pearls')).toBe(true);
    expect(r.msgs.filter((x) => /not reachable/.test(x)).length).toBe(1);
    expect(r.live().some((t) => t.ms === r.m.config.retry[0])).toBe(true);
    await r.fire(r.m.config.retry[0]);   // still gone: no second message
    expect(r.msgs.filter((x) => /not reachable/.test(x)).length).toBe(1);
    folder.inject.gone = false;
    await r.fire(r.m.config.retry[1]);
    expect(r.m.status.state).toBe('idle'); expect(r.m.dirty.size).toBe(0); expect(r.msgs.some((x) => /Back in sync/.test(x))).toBe(true);
    expect(r.ls.getItem('drift-pearls')).toBe('5');
  });

  test('quota error has its own message, permission error its own state', async () => {
    const folder = new MemoryDriver(), r = rig(folder);
    r.ls.setItem('drift-seed', '11'); await connect(r);
    r.ls.setItem('drift-pearls', '5'); r.hooks.onDirty('kv:drift-pearls');
    folder.inject.full = true; await r.fire(r.m.config.debounce);
    expect(r.m.status.code).toBe('ENOSPC'); expect(r.msgs.some((x) => /no space/.test(x))).toBe(true);
    folder.inject.full = false; folder.inject.denied = true; await r.m.flush('now');
    expect(r.m.status.state).toBe('permission');
  });

  test('page hidden: one final line for the cheap changes, the rest stays dirty', async () => {
    const folder = new MemoryDriver(), r = rig(folder);
    r.ls.setItem('drift-seed', '11'); await connect(r);
    r.ls.setItem('drift-pearls', '99'); r.hooks.onDirty('kv:drift-pearls');
    r.idb.stores.gallery.set(1, { pid: 1, full: blobOf(1, 50), thumb: blobOf(2, 20) }); r.hooks.onDirty('i:gallery:1');
    r.m.leaving(true);
    expect(r.m.dirty.has('kv:drift-pearls')).toBe(false); expect(r.m.dirty.has('i:gallery:1')).toBe(true);
    expect(JSON.parse(r.ls.getItem(META_KEY)).dirty).toEqual(['i:gallery:1']);
    await settle(20);
    expect([...folder.files.keys()].some((n) => n.startsWith('log-'))).toBe(true);
  });

  test('restore reloads; start-up fast-forwards a newer game; a split waits for the player', async () => {
    const folder = new MemoryDriver();
    const a = rig(folder); a.ls.setItem('drift-seed', '11'); a.ls.setItem('drift-pearls', '1'); await connect(a);
    const b = rig(folder); await b.m.begin('fsa');
    expect(b.m.status.plan.type).toBe('existing');
    b.m.choose('restore'); await settle();
    expect(b.reloads.n).toBe(1); expect(b.ls.getItem('drift-pearls')).toBe('1');
    // A plays on; B starts again over its storage: fast-forward
    a.ls.setItem('drift-pearls', '2'); a.hooks.onDirty('kv:drift-pearls'); await a.fire(a.m.config.debounce);
    const b2 = rig(folder, { ls: b.ls, idb: b.idb });
    b2.m.startup(); await settle();
    expect(b2.reloads.n).toBe(1); expect(b2.ls.getItem('drift-pearls')).toBe('2');
    // A plays on again; B has unflushed work of its own: split brain, paused until chosen
    a.ls.setItem('drift-pearls', '3'); a.hooks.onDirty('kv:drift-pearls'); await a.fire(a.m.config.debounce);
    const b4 = rig(folder, { ls: b2.ls, idb: b2.idb });
    b4.m.dirty.add('kv:drift-pearls');
    expect(await b4.m.startup()).toBe('pending');
    expect(b4.m.status.plan.type).toBe('split'); expect(b4.reloads.n).toBe(0);
    await b4.m.flush('now'); expect(b4.m.dirty.has('kv:drift-pearls')).toBe(true);   // paused while the player has not chosen
    await b4.m.choose('mine');
    expect(b4.m.status.plan).toBe(null);
  });

  test('lines lost from the folder: this device rescans against it instead of silently taking the other side', async () => {
    const folder = new MemoryDriver();
    const a = rig(folder); a.ls.setItem('drift-seed', '11'); a.ls.setItem('drift-pearls', '1'); await connect(a);
    const b = rig(folder); await b.m.begin('fsa'); b.m.choose('restore'); await settle();
    a.ls.setItem('drift-pearls', '500'); a.hooks.onDirty('kv:drift-pearls'); await a.fire(a.m.config.debounce);   // line 2 of A
    b.ls.setItem('drift-pearls', '9'); const b2 = rig(folder, { ls: b.ls, idb: b.idb });
    b2.m.startup(); await settle();   // B takes A's 500 ...
    b2.ls.setItem('drift-pearls', '700'); b2.hooks.onDirty('kv:drift-pearls'); await b2.fire(b2.m.config.debounce);   // ... and plays on: B is ahead of A now
    for (const [n, f] of folder.files) if (/^log-/.test(n) && n.includes(a.m.meta.dev)) f.bytes = f.bytes.slice(0, 0);   // the folder loses all of A's lines
    const a2 = rig(folder, { ls: a.ls, idb: a.idb });
    expect(await a2.m.startup()).toBe('pending');
    expect(a2.reloads.n).toBe(0); expect(a2.ls.getItem('drift-pearls')).toBe('500');   // A's own value is untouched until the player picks
  });

  test('stop: hooks removed, meta cleared, no timers left', async () => {
    const folder = new MemoryDriver(), r = rig(folder);
    r.ls.setItem('drift-seed', '11'); await connect(r);
    r.hooks.onDirty('kv:drift-pearls');
    await r.m.stop();
    expect(r.hooks.uninstalled).toBe(1); expect(r.m.meta.on).toBe(false); expect(r.live().length).toBe(0); expect(r.m.status.state).toBe('off');
  });

  test('zip fallback: export a backup, import it on fresh storage', async () => {
    const r = rig(new MemoryDriver());
    r.ls.setItem('drift-seed', '11'); r.ls.setItem('drift-pearls', '314'); r.idb.addShot({ t: 1, full: blobOf(1, 400), thumb: blobOf(2, 40), meta: 'x', value: 1, key: 'k', species: [], up: 1 });
    const bytes = await r.m.exportZip();
    const o = rig(new MemoryDriver());
    const imp = await o.m.importZip(bytes);
    expect(imp.summary.pearls).toBe(314); expect(imp.summary.album).toBe(1);
    imp.apply(); await settle(200);
    expect(o.ls.getItem('drift-pearls')).toBe('314'); expect(o.idb.stores.album.size).toBe(1); expect(o.reloads.n).toBe(1);
  });
});
