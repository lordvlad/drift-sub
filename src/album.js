import { extensionTile } from './extension-tile.js';
import { ib, registerIcons } from './icons.js';
registerIcons({ share: 'M12 3v12 M7 8l5-5 5 5 M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6' });
import { bus } from './bus.js';
import { bridge, siteUrl } from './platform.js';
import { t, locale, nameOf, lang, tc } from './i18n.js';

const DB = 'drift-album', ST = 'shots';
/** Album capacity (live binding): 100 plus the album expansions owned; set through setMaxShots() by the equipment feature. */
export let MAX_SHOTS = 100;
/** portrait pictures are shown whole and centred in their (landscape) tile instead of cropped to a middle band; call with the tile and the image url */
export function markPortrait(el, url) { const im = new Image(); im.onload = () => { if (im.naturalHeight > im.naturalWidth) el.classList.add('portrait'); }; im.src = url; }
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
export class Wallet {
  constructor() {
    this.n = 0; this.sold = new Map();
    try { this.n = Number(localStorage.getItem('drift-pearls')) || 0; this.sold = new Map(JSON.parse(localStorage.getItem('drift-sold') || '[]').map(([k, v]) => [k, Array.isArray(v) ? v : [v, Date.now()]])); } catch {}
  }
  _save() { try { localStorage.setItem('drift-pearls', String(this.n)); localStorage.setItem('drift-sold', JSON.stringify([...this.sold])); } catch {} }
  add(v) { this.n += v; this._save(); }
  spend(v) { if (this.n < v) return false; this.n -= v; this._save(); return true; }
  /** earlier sales of this composition still counting against it: each COOLDOWN since the last sale forgives one */
  repeats(key) { const e = key && this.sold.get(key); return e ? Math.max(0, e[0] - (Date.now() - e[1]) / COOLDOWN) : 0; }
  mult(key) { return Math.max(0.1, Math.pow(0.55, this.repeats(key))); }
  price(rec) { return Math.max(1, Math.round((rec.value ?? 2) * this.mult(rec.key))); }
  markSold(key) {
    if (!key) return;
    const n = this.repeats(key); this.sold.delete(key); this.sold.set(key, [n + 1, Date.now()]); // re-insert = most recent
    while (this.sold.size > 400) this.sold.delete(this.sold.keys().next().value);
    this._save();
  }
}

const fmt = (n) => n.toLocaleString(locale());
/** Snapshot descriptors are stored in English ("25 m deep · evening · calm seas"): shown in the active language. */
export function metaText(meta) {
  const m = /^(\d+) m deep · (\w+) · (\w+) seas$/.exec(meta || '');
  return m ? t('{d} m deep · {phase} · {state} seas', { d: m[1], phase: t(m[2]), state: t(m[3]) }) : meta || '';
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
 * Album overlay: tab bar (Snapshots built in; features add more through addTab, e.g. the Gallery) + thumbnail grid + single-image
 * viewer with download / delete. A tab is { id, title, count(): string, render(el), back(): boolean, leave() } (everything but id/title/render optional):
 * `back` closes a tab-local overlay on Esc (returns true when it did), `leave` runs when the tab is hidden or the album closes.
 */
export class AlbumUI {
  constructor(store, wallet, onChange, say) {
    this.store = store; this.wallet = wallet; this.onChange = onChange; this.say = say; this.urls = []; this.items = []; this.cur = -1; this.fullUrl = null; this.tab = 0;
    const $ = (id) => document.getElementById(id);
    this.root = $('album'); this.grid = $('albumGrid'); this.tabsEl = $('albumTabs'); this.viewer = $('albumView'); this.img = $('albumImg'); this.cap = $('albumCap'); this.coins = $('albumCoins'); this.sellBtn = $('viewSell');
    this.tabs = [{ id: 'snaps', title: 'Snapshots', count: () => `${this.items.length} / ${MAX_SHOTS}` }]; this.root.dataset.tab = 'snaps'; this._drawTabs();
    ib($('albumClose'), 'close', 'Close album'); ib($('viewClose'), 'close', 'Back to album'); ib($('viewPrev'), 'chevL', 'Older'); ib($('viewNext'), 'chevR', 'Newer');
    ib($('viewShare'), 'share', 'Share'); ib($('viewDl'), 'download', 'Download'); ib($('viewDel'), 'trash', 'Delete'); ib($('viewSell'), 'coin', 'Sell this snapshot');
    $('albumEmpty').innerHTML = t('No snapshots yet — press {key} or the camera button.', { key: '<kbd>P</kbd>' });
    $('albumClose').addEventListener('click', () => this.close());
    $('viewClose').addEventListener('click', () => this.closeViewer());
    $('viewPrev').addEventListener('click', () => this.show(this.cur + 1));   // list is newest-first: "previous" = older
    $('viewNext').addEventListener('click', () => this.show(this.cur - 1));
    $('viewShare').addEventListener('click', () => this.share(this.items[this.cur]));
    $('viewDl').addEventListener('click', () => download(this.items[this.cur]));
    $('viewDel').addEventListener('click', () => this.del());
    this.sellBtn.addEventListener('click', () => this.sell());
    addEventListener('keydown', (e) => {
      if (this.root.hidden) return;
      const gone = () => { e.stopPropagation(); e.preventDefault(); };
      if (e.code === 'Escape') { if (!this.viewer.hidden) this.closeViewer(); else if (!this.tabs[this.tab].back?.()) this.close(); }
      else if (e.code === 'PageDown' || e.code === 'PageUp') { this.setTab((this.tab + (e.code === 'PageUp' ? -1 : 1) + this.tabs.length) % this.tabs.length); gone(); }
      else if (!this.viewer.hidden && e.code === 'ArrowLeft') this.show(this.cur + 1);
      else if (!this.viewer.hidden && e.code === 'ArrowRight') this.show(this.cur - 1);
    }, true);
  }
  get isOpen() { return !this.root.hidden; }
  get activeTab() { return this.tabs[this.tab].id; }
  /** register an extra tab (see above); returns its content element */
  addTab(def) {
    const el = document.createElement('section'); el.className = 'atab'; el.id = `albumTab-${def.id}`; el.hidden = true;
    this.root.insertBefore(el, this.viewer); this.tabs.push({ ...def, el }); this._drawTabs(); return el;
  }
  _drawTabs() {
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    this.tabsEl.textContent = ''; this.tabsEl.hidden = this.tabs.length < 2;
    this.tabs.forEach((v, i) => {
      const b = document.createElement('button'), title = t(v.title);
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', i === this.tab); b.className = i === this.tab ? 'on' : '';
      b.innerHTML = `${esc(title)} <em>${esc(v.count ? v.count() : '')}</em>`; b.title = `${title} (Tab)`;
      b.addEventListener('click', () => this.setTab(i)); this.tabsEl.appendChild(b);
    });
  }
  /** refresh the count chips (features call this when their count changes) */
  updateTabs() { this._drawTabs(); }
  async setTab(i) {
    this.closeViewer(); this.tabs[this.tab].leave?.(); this.tab = i;
    const v = this.tabs[i]; this.root.dataset.tab = v.id; this.grid.hidden = i !== 0;
    this.tabs.forEach((x, j) => { if (x.el) x.el.hidden = j !== i; });
    this._drawTabs(); if (v.render) await v.render(v.el);
  }
  async open() {
    if (document.exitPointerLock) document.exitPointerLock();
    this.root.hidden = false; await this.refresh(); if (this.tab !== 0) await this.setTab(0);   // always opens on Snapshots
  }
  close() { this.closeViewer(); this.tabs[this.tab].leave?.(); this.root.hidden = true; this._revoke(); this.grid.textContent = ''; }
  _revoke() { for (const u of this.urls) URL.revokeObjectURL(u); this.urls = []; }
  async refresh() {
    this.items = await this.store.list(); this._revoke(); this.grid.textContent = '';
    this.updateTabs(); this.updateCoins();
    this.root.classList.toggle('empty', !this.items.length);
    this.items.forEach((rec, i) => {
      const u = URL.createObjectURL(rec.thumb); this.urls.push(u);
      const b = document.createElement('button'); b.className = 'thumb'; b.style.backgroundImage = `url(${u})`; b.title = new Date(rec.t).toLocaleString(locale());
      markPortrait(b, u); b.addEventListener('click', () => this.show(i)); this.grid.appendChild(b);
    });
    const tile = extensionTile(this.fleet, this.wallet, 'album', { say: this.say, onBought: () => this.refresh() }); if (tile) this.grid.appendChild(tile);
    this.onChange(this.items.length);
  }
  show(i) {
    if (i < 0 || i >= this.items.length) return;
    this.cur = i; const rec = this.items[i];
    if (this.fullUrl) URL.revokeObjectURL(this.fullUrl);
    this.fullUrl = URL.createObjectURL(rec.full); this.img.src = this.fullUrl;
    this.cap.textContent = [new Date(rec.t).toLocaleString(locale()), metaText(rec.meta), this.speciesList(rec).join(', ')].filter(Boolean).join(' · ');
    this.viewer.hidden = false;
    bus.emit('album:view', { rec, bar: document.getElementById('viewBar'), before: this.sellBtn });   // lets features (gallery Pin) add viewer buttons
  }
  /** the recognised animals and reef organisms as a plain list (older snapshots without a descriptor list their species) */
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
  closeViewer() { this.viewer.hidden = true; this.img.removeAttribute('src'); if (this.fullUrl) { URL.revokeObjectURL(this.fullUrl); this.fullUrl = null; } }
  updateCoins() {
    this.coins.textContent = t('◎ {n} pearls', { n: fmt(this.wallet.n) });
  }
  async sell() {
    const rec = this.items[this.cur]; if (!rec) return;
    const bonus = rec.bonus || 0, v = this.wallet.price(rec) + bonus;   // bonus: commission payment attached to this snapshot (src/features/commissions.js)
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
