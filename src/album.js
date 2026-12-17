import { registerIcons } from './icons.js';
import { createRegistry } from './ui/index.js';
import { mountAlbum, unmountAlbum } from './album-view.jsx';
registerIcons({ share: 'M12 3v12 M7 8l5-5 5 5 M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6' });
import { registerSetting } from './settings.js';
import { bus } from './bus.js';
import { bridge, siteUrl } from './platform.js';
import { t, locale, nameOf, lang, tc } from './i18n.js';

const DB = 'drift-album', ST = 'shots';
/** Album capacity (live binding): 100 plus the album expansions owned; set through setMaxShots() by the equipment feature. */
export let MAX_SHOTS = 100;
export const setMaxShots = (n) => { MAX_SHOTS = Math.max(1, n | 0); };

/** Snapshot storage: IndexedDB (falls back to memory when unavailable). Oldest shots are dropped beyond MAX_SHOTS. */
export class Store {
  constructor() { this.db = null; this.mem = []; this.nextId = 1; this.ready = this._open(); }
  _open() {
    return new Promise((res) => {
      try {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'id', autoIncrement: true });
        r.onsuccess = () => { this.db = r.result; res(); };
        r.onerror = r.onblocked = () => res();
      } catch { res(); }
    });
  }
  _req(mode, fn) {
    return new Promise((res, rej) => {
      const tx = this.db.transaction(ST, mode), st = tx.objectStore(ST), r = fn(st);
      tx.oncomplete = () => res(r && r.result); tx.onerror = tx.onabort = () => rej(tx.error);
    });
  }
  async list() { // newest first
    await this.ready;
    const all = this.db ? await this._req('readonly', (s) => s.getAll()) : this.mem.slice();
    return all.sort((a, b) => b.id - a.id);
  }
  async count() {
    await this.ready;
    return this.db ? this._req('readonly', (s) => s.count()) : this.mem.length;
  }
  async add(rec) {
    await this.ready;
    if (!this.db) { rec.id = this.nextId++; this.mem.push(rec); while (this.mem.length > MAX_SHOTS) this.mem.shift(); return; }
    rec.id = await this._req('readwrite', (s) => s.add(rec));
    const keys = await this._req('readonly', (s) => s.getAllKeys());
    if (keys.length > MAX_SHOTS) await this._req('readwrite', (s) => { for (const k of keys.slice(0, keys.length - MAX_SHOTS)) s.delete(k); });
  }
  async remove(id) {
    await this.ready;
    if (!this.db) this.mem = this.mem.filter((r) => r.id !== id); else await this._req('readwrite', (s) => s.delete(id));
  }
  /** Persist changes to an already stored record (needs rec.id). */
  async update(rec) {
    await this.ready;
    if (rec.id == null) return;
    if (!this.db) { const i = this.mem.findIndex((r) => r.id === rec.id); if (i >= 0) this.mem[i] = rec; } else await this._req('readwrite', (s) => s.put(rec));
  }
}

/**
 * Pearls earned by selling snapshots (kept on this device only), plus a memory of which compositions were already sold:
 * each sale of a composition makes the next similar shot worth less (x0.55 per earlier sale, floor x0.1), and every repeat is forgiven again after
 * COOLDOWN (a composition left alone for a while sells like new). Stored as key -> [sales, time of the last sale]. Capped at 400 keys.
 */
const COOLDOWN = 20 * 60 * 1000;   // one earlier sale of a composition is forgotten per 20 minutes
// debug settings (cached, 1 = unchanged): final sale price factor, and the repeat-sale recovery time factor
let priceK = 1, cooldown = COOLDOWN;
registerSetting({ id: 'econ.priceMul', group: 'Economy', label: 'Snapshot price multiplier (x)', type: 'number', min: 0, max: 20, step: 0.1, value: 1, apply: (v) => { priceK = v; } });
registerSetting({ id: 'econ.repeatCooldown', group: 'Economy', label: 'Repeat-sale recovery time (x of 20 min per earlier sale)', type: 'number', min: 0.1, max: 10, step: 0.1, value: 1, apply: (v) => { cooldown = COOLDOWN * v; } });
export class Wallet {
  constructor() {
    this.n = 0; this.sold = new Map();
    try { this.n = Number(localStorage.getItem('drift-pearls')) || 0; this.sold = new Map(JSON.parse(localStorage.getItem('drift-sold') || '[]').map(([k, v]) => [k, Array.isArray(v) ? v : [v, Date.now()]])); } catch {}
  }
  _save() { try { localStorage.setItem('drift-pearls', String(this.n)); localStorage.setItem('drift-sold', JSON.stringify([...this.sold])); } catch {} bus.emit('wallet'); }
  add(v) { this.n += v; this._save(); }
  spend(v) { if (this.n < v) return false; this.n -= v; this._save(); return true; }
  /** earlier sales of this composition still counting against it: each COOLDOWN since the last sale forgives one */
  repeats(key) { const e = key && this.sold.get(key); return e ? Math.max(0, e[0] - (Date.now() - e[1]) / cooldown) : 0; }
  mult(key) { return Math.max(0.1, Math.pow(0.55, this.repeats(key))); }
  price(rec) { return Math.max(1, Math.round((rec.value ?? 2) * this.mult(rec.key) * priceK)); }
  markSold(key) {
    if (!key) return;
    const n = this.repeats(key); this.sold.delete(key); this.sold.set(key, [n + 1, Date.now()]); // re-insert = most recent
    while (this.sold.size > 400) this.sold.delete(this.sold.keys().next().value);
    this._save();
  }
}

const fmt = (n) => n.toLocaleString(locale());
/**
 * Snapshot descriptors are stored in English and shown in the active language:
 *   "25 m deep · evening · calm seas", "at the surface · day · calm seas" (eye within 0.3 m of the local waterline), "2.4 m above the waves · day · calm seas" (eye higher: a leap).
 * `rel` = eye height over the local waterline (m, negative under water), `depth` = depth of the sub's centre (m).
 */
export function metaLine({ rel, depth, phase, state }) {
  const tail = ` · ${phase} · ${state} seas`;
  if (rel > 0.3) return `${rel >= 10 ? Math.round(rel) : rel.toFixed(1)} m above the waves${tail}`;
  if (rel >= -0.3) return `at the surface${tail}`;
  return `${Math.max(0, Math.round(depth))} m deep${tail}`;
}
export function metaText(meta) {
  let m = /^(\d+) m deep · (\w+) · (\w+) seas$/.exec(meta || '');
  if (m) return t('{d} m deep · {phase} · {state} seas', { d: m[1], phase: t(m[2]), state: t(m[3]) });
  if ((m = /^at the surface · (\w+) · (\w+) seas$/.exec(meta || ''))) return t('at the surface · {phase} · {state} seas', { phase: t(m[1]), state: t(m[2]) });
  if ((m = /^([\d.]+) m above the waves · (\w+) · (\w+) seas$/.exec(meta || ''))) return t('{h} m above the waves · {phase} · {state} seas', { h: (+m[1]).toLocaleString(locale(), { maximumFractionDigits: 1 }), phase: t(m[2]), state: t(m[3]) });
  return meta || '';
}
const pad = (n) => String(n).padStart(2, '0');
export const fileName = (t) => { const d = new Date(t); return `drift-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.jpg`; };
export function download(rec) {
  // The WebView can't download blobs: the app saves the JPEG itself (Pictures/Drift).
  if (bridge) { const r = new FileReader(); r.onload = () => bridge.saveImage(String(r.result).split(',')[1], fileName(rec.t)); r.readAsDataURL(rec.full); return; }
  const u = URL.createObjectURL(rec.full), a = document.createElement('a');
  a.href = u; a.download = fileName(rec.t); document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}

/**
 * Album overlay controller: the data (`items`, newest first) and the UI state (`tab` = active tab id, `cur` = index of the open picture,
 * -1 = grid) live here; the Preact view (album-view.jsx) re-renders on the bus event 'album' (emitted by every state change and by updateTabs()).
 * Tab bar: Snapshots (built in) plus whatever features add through addTab. A tab is { id, title, count(): string, View, back(): boolean }
 * (count / back optional): `View` is a component rendered while the tab is active (it is unmounted when another tab or the album closes, so clean up
 * in effects), `back` closes a tab-local overlay on Esc (returns true when it did). Features put buttons into the viewer's action row with
 * addViewAction({ id, order, View }): `View` is a component that receives `{ rec }`, the picture on show.
 */
export class AlbumUI {
  constructor(store, wallet, onChange, say) {
    this.store = store; this.wallet = wallet; this.onChange = onChange; this.say = say; this.items = []; this.cur = -1; this.tab = 'snaps'; this.ready = false;
    this.root = document.getElementById('album');
    this.tabReg = createRegistry(); this.viewActions = createRegistry();
    this.snapsTab = { id: 'snaps', title: 'Snapshots', count: () => `${this.items.length} / ${MAX_SHOTS}` };
    addEventListener('keydown', (e) => {
      if (this.root.hidden) return;
      const gone = () => { e.stopPropagation(); e.preventDefault(); };
      if (e.code === 'Escape') { if (this.cur >= 0) this.closeViewer(); else if (!this._tab().back?.()) this.close(); }
      else if (e.code === 'PageDown' || e.code === 'PageUp') { const l = this.tabList(); this.setTab(l[(l.findIndex((x) => x.id === this.tab) + (e.code === 'PageUp' ? -1 : 1) + l.length) % l.length].id); gone(); }
      else if (!e.ctrlKey && !e.metaKey && !e.altKey && /^(?:Digit|Numpad)[1-9]$/.test(e.code) && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement ? document.activeElement.tagName : '')) { const x = this.tabList()[+e.code.slice(-1) - 1]; if (x) { this.setTab(x.id); gone(); } }
      else if (this.cur >= 0 && e.code === 'ArrowLeft') this.show(this.cur - 1);   // Google Photos: Left = newer picture
      else if (this.cur >= 0 && e.code === 'ArrowRight') this.show(this.cur + 1);   // Right = older picture
    }, true);
  }
  get isOpen() { return !this.root.hidden; }
  get activeTab() { return this.tab; }
  tabList() { return [this.snapsTab, ...this.tabReg.list()]; }
  _tab() { const l = this.tabList(); return l.find((x) => x.id === this.tab) || l[0]; }
  _emit() { bus.emit('album'); }
  /** register an extra tab (see above) */
  addTab(def) { return this.tabReg.register(def); }
  /** register a button for the viewer's action row (see above) */
  addViewAction(def) { return this.viewActions.register(def); }
  /** re-render the tab bar (features call this when their count changes) */
  updateTabs() { this._emit(); }
  setTab(id) { if (id === this.tab) return; this.cur = -1; this.tab = id; this._emit(); }
  async open() {
    if (document.exitPointerLock) document.exitPointerLock();
    this.tab = 'snaps'; this.cur = -1; this.items = []; this.ready = false; this.root.hidden = false; mountAlbum(this.root, this);   // always opens on Snapshots
    await this.refresh();
  }
  close() {
    if (this.root.hidden) return;
    unmountAlbum(this.root); this.root.hidden = true; this.cur = -1; this.items = []; this.ready = false;   // unmounting revokes the object URLs
  }
  async refresh() {
    const items = await this.store.list(); if (this.root.hidden) return;
    this.items = items; this.ready = true; this._emit(); this.onChange(items.length);
  }
  show(i) { if (i < 0 || i >= this.items.length) return; this.cur = i; this._emit(); }
  closeViewer() { if (this.cur < 0) return; this.cur = -1; this._emit(); }
  /** date, depth / time / sea state and the recognised animals and reef organisms as a plain list (older snapshots without a descriptor list their species) */
  caption(rec) { return [new Date(rec.t).toLocaleString(locale()), metaText(rec.meta), this.speciesList(rec).join(', ')].filter(Boolean).join(' · '); }
  speciesList(rec) {
    const spots = (rec.shot && rec.shot.spots) || [];
    const names = (spots.length ? spots.map((sp) => nameOf('fauna', sp.id, sp.name)) : rec.species || []).concat(((rec.shot && rec.shot.flora) || []).filter((f) => f.name).map((f) => nameOf('flora', f.id, f.name)));
    return [...new Set(names.filter(Boolean))];
  }
  /** native share sheet: the snapshot plus a short text naming the most prominent animal, with a link to the game */
  async share(rec) {
    if (!rec) return;
    const top = ((rec.shot && rec.shot.spots) || []).slice().sort((a, b) => (b.frac || 0) - (a.frac || 0))[0];
    const name = top ? nameOf('fauna', top.id, top.name) : '';
    const url = siteUrl;
    const text = name ? t('Look at {the} {name}! What will you discover in Drift?', { the: lang() === 'de' ? ({ m: 'den', f: 'die', n: 'das' }[(tc('fauna', top.id) || {}).gender] || 'den') : 'the', name }) : t('Look at my snapshot! What will you discover in Drift?');
    const data = { title: 'Drift', text, url };
    try {
      const file = new File([rec.full], fileName(rec.t), { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) data.files = [file];
    } catch {}
    try {
      if (navigator.share) await navigator.share(data);
      else { await navigator.clipboard.writeText(`${text} ${url}`); this.say(t('Link copied to the clipboard')); }
    } catch (e) { if (e && e.name !== 'AbortError') { try { await navigator.clipboard.writeText(`${text} ${url}`); this.say(t('Link copied to the clipboard')); } catch {} } }
  }
  download(rec) { download(rec); }
  async sell() {
    const rec = this.items[this.cur]; if (!rec || (this.saleLocked && this.saleLocked(rec))) return;   // a picture pinned to the gallery cannot be sold
    const price = this.wallet.price(rec), bonus = this.commissionBonus ? this.commissionBonus(rec, price) : 0, v = price + bonus;   // bonus: commission payment, a fraction of this snapshot's price (set by src/features/commissions.js)
    this.wallet.add(v); this.wallet.markSold(rec.key); await this.store.remove(rec.id);
    const next = Math.min(this.cur, this.items.length - 2);
    await this.refresh(); next >= 0 ? this.show(next) : this.closeViewer();
    const ct = bonus && this.commissionTitle ? this.commissionTitle(rec) : '';   // name of the commission that paid the bonus (set by features/commissions.js)
    this.say(bonus ? (ct ? t('Sold for ◎ {n} (commission \u201C{title}\u201D: bonus ◎ {bonus}) · {m} pearls', { n: fmt(v), title: ct, bonus: fmt(bonus), m: fmt(this.wallet.n) }) : t('Sold for ◎ {n} (commission bonus ◎ {bonus}) · {m} pearls', { n: fmt(v), bonus: fmt(bonus), m: fmt(this.wallet.n) })) : t('Sold for ◎ {n} · {m} pearls', { n: fmt(v), m: fmt(this.wallet.n) }));
    bus.emit('sold', { rec, price: v, bonus });
  }
  async del() {
    const rec = this.items[this.cur]; if (!rec) return;
    await this.store.remove(rec.id); const next = Math.min(this.cur, this.items.length - 2);
    await this.refresh(); next >= 0 ? this.show(next) : this.closeViewer();
  }
}
