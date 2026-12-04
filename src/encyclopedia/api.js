/**
 * Encyclopedia sections (tabs). `Fauna` (the old bestiary) is built in; other tabs register here.
 *
 * registerSection({
 *   id: 'flora' | 'wrecks' | 'terrain' | ...,
 *   title: 'Flora',
 *   entries: [ { id, name, sci?, hint?, depth?: [min,max], facts?: [[label, value], ...],
 *                sheet: { text: [2-3 paragraphs], fun: 'fun fact', wiki: 'English Wikipedia page title' (lead image is fetched at runtime),
 *                         links?: [[label, url], ...] } } ],   // page number = index + 1; locked pages show only the number + `hint`
 *   unlockText?: 'Photograph ... to unlock'   // shown on locked pages
 * });
 *
 * The section's provider listens to bus 'snapshot' ({ rec, shot }) and, when its entry is in frame, calls
 *   enc.unlock(sectionId, entryId, rec, { x, y, frac })   // x,y: NDC centre of the subject in the snapshot, frac: its height as a fraction of frame height
 * (idempotent; a later better/larger shot replaces the picture). Returns a Promise<{ fresh: bool }>; the encyclopedia shows the toast and
 * stores the cropped picture. `enc.found(sectionId, entryId)` tells whether a page is unlocked, `enc.count(sectionId)` how many,
 * `enc.get(sectionId, entryId)` the stored { t, img, frac } record, `enc.onChange(fn)` subscribes to unlocks / new sections.
 * Section unlocks pay no pearls. Storage: localStorage `drift-enc-<section>` = { entryId: { t, img (jpeg data URL), frac } }.
 */
export const sections = [];
import { t, lang, tc, nameOf } from '../i18n.js';


const LS = 'drift-enc-';
const store = new Map();            // section id -> { entryId: record }
const listeners = new Set();
const emit = () => { for (const fn of [...listeners]) { try { fn(); } catch (e) { console.warn(e); } } };
const read = (id) => { let s = store.get(id); if (!s) { try { s = JSON.parse(localStorage.getItem(LS + id) || '{}') || {}; } catch { s = {}; } store.set(id, s); } return s; };
const write = (id) => { try { localStorage.setItem(LS + id, JSON.stringify(store.get(id) || {})); return true; } catch { return false; } };

let queue = Promise.resolve();      // unlocks are serialised: each one decodes a full-size JPEG
const NO_TOAST = { toast: null };

/** crop a 4:3 window around the subject (NDC x,y; frac = its height as a fraction of the frame) out of the snapshot: the decoded canvas of a fresh shot (rec.src), else the stored JPEG Blob */
async function crop(src, { x = 0, y = 0, frac = 0.3 } = {}) {
  const own = !(src instanceof HTMLCanvasElement), bmp = own ? await createImageBitmap(src) : src, w = bmp.width, h = bmp.height;
  try {
    let ch = Math.min(h, Math.max(h * 0.3, frac * h * 1.6)), cw = ch * 4 / 3;
    if (cw > w) { cw = w; ch = cw * 3 / 4; }
    const sx = Math.min(w - cw, Math.max(0, (x + 1) / 2 * w - cw / 2)), sy = Math.min(h - ch, Math.max(0, (1 - y) / 2 * h - ch / 2));
    const c = document.createElement('canvas'); c.width = 520; c.height = 390;
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, sx, sy, cw, ch, 0, 0, 520, 390);
    let url = c.toDataURL('image/jpeg', 0.8);
    if (url.length > 70000) url = c.toDataURL('image/jpeg', 0.62);   // keep a page picture under ~50 KB
    return url;
  } finally { if (own && bmp.close) bmp.close(); }
}

async function unlockNow(sectionId, entryId, rec, at) {
  const s = read(sectionId), old = s[entryId], frac = Math.max(0, at && at.frac || 0);
  if (old && !(frac > (old.frac || 0) * 1.05 && rec && rec.full)) return { fresh: false };
  let img = '';
  if (rec && rec.full) { try { img = await crop(rec.src || rec.full, at); } catch (e) { console.warn('encyclopedia crop failed', e); } }
  const prev = s[entryId], entry = { t: prev ? prev.t : Date.now(), frac: img ? frac : (prev ? prev.frac : frac), img: img || (prev ? prev.img : '') };
  s[entryId] = entry;
  if (!write(sectionId)) {                       // storage full: keep the unlock, drop the picture
    entry.img = prev ? prev.img : '';
    if (!write(sectionId)) { entry.img = ''; write(sectionId); }
  }
  const sec = sections.find((o) => o.id === sectionId), def = sec && sec.entries.find((e) => e.id === entryId);
  if (!prev && enc.hooks.toast) enc.hooks.toast(t('New page: {name}', { name: nameOf(sectionId, entryId, def ? def.name : entryId) }));
  emit();
  return { fresh: !prev };
}

export const enc = {
  hooks: { ...NO_TOAST },
  /** unlock (or improve) a page from a snapshot; resolves { fresh } */
  unlock(sectionId, entryId, rec, at) {
    const p = queue.then(() => unlockNow(sectionId, entryId, rec, at)).catch((e) => { console.warn('encyclopedia unlock failed', e); return { fresh: false }; });
    queue = p;
    return p;
  },
  found: (sectionId, entryId) => !!read(sectionId)[entryId],
  get: (sectionId, entryId) => read(sectionId)[entryId] || null,
  count(sectionId) {
    const s = read(sectionId), sec = sections.find((o) => o.id === sectionId);
    return sec ? sec.entries.filter((e) => s[e.id]).length : Object.keys(s).length;
  },
  /** subscribe: fn() runs after an unlock or when a section is (re)registered; returns an unsubscribe function */
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

export function registerSection(def) {
  const i = sections.findIndex((s) => s.id === def.id);
  if (i >= 0) sections[i] = def; else sections.push(def);
  emit();
}

// ---------------- shared page helpers (Fauna and generic section pages) ----------------
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const wikiUrl = (t) => 'https://en.wikipedia.org/wiki/' + encodeURIComponent(String(t).replace(/ /g, '_'));
const jget = (k) => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const pending = new Map();

/** Lead image of a Wikipedia article (REST summary API, cached on this device in `drift-wikiimg`). */
export function wikiImage(title) {
  const cache = jget('drift-wikiimg');
  if (cache[title]) return Promise.resolve(cache[title]);
  if (pending.has(title)) return pending.get(title);
  const p = (async () => {
    const r = await fetch('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title.replace(/ /g, '_')));
    if (!r.ok) throw new Error('wiki ' + r.status);
    const j = await r.json(), src = (j.thumbnail || j.originalimage || {}).source;
    if (!src) throw new Error('no image');
    const c = jget('drift-wikiimg'); c[title] = src; try { localStorage.setItem('drift-wikiimg', JSON.stringify(c)); } catch {}
    return src;
  })().finally(() => pending.delete(title));
  pending.set(title, p);
  return p;
}

/** fill `box` (an element) with the Wikipedia lead image of `title`; `alive()` tells whether the page is still shown */
export function showWikiImage(box, title, alt, alive = () => true) {
  wikiImage(title).then((src) => {
    if (!alive()) return;
    const img = new Image(); img.alt = t('{name} (photo)', { name: alt }); img.referrerPolicy = 'no-referrer'; img.src = src;
    img.onerror = () => { box.innerHTML = `<span>${esc(t('image unavailable'))}</span>`; };
    box.textContent = ''; box.appendChild(img);
  }).catch(() => { if (alive()) box.innerHTML = `<span>${esc(t('web image unavailable (offline?)'))}</span>`; });
}

// ---------------- language-aware content and links ----------------
/**
 * Page fields of entry `id` of `kind` ('fauna' | 'flora' | 'terrain' | 'wrecks') in the active language: the localized content table
 * (src/locales) where it has the field, the English `base` (name, sci, hint, facts) / `sheet` (text, fun) otherwise.
 * English fact labels and values pass through t() so a dictionary can still cover them.
 */
export function pageOf(kind, id, base = {}, sheet = {}) {
  const c = tc(kind, id) || {};
  return {
    name: c.name || base.name,
    sci: c.sci || base.sci || '',
    hint: c.hint || base.hint || '',
    text: c.text && c.text.length ? c.text : (sheet.text || []),
    fun: c.fun || sheet.fun || '',
    facts: c.facts || (base.facts || []).map(([k, v]) => [t(k), t(v)]),
  };
}

const DE_KEY = 'drift-wikide';
const deUrl = (title) => 'https://de.wikipedia.org/wiki/' + encodeURIComponent(String(title).replace(/ /g, '_'));
const dePending = new Map();

/**
 * German Wikipedia title of the English article `title` ('' when there is none), from the langlinks API (CORS: origin=*).
 * Answers are cached on this device in `drift-wikide`; a failed request is not cached. Resolves null when it could not be asked.
 */
export function wikiDeTitle(title) {
  const key = String(title).replace(/_/g, ' '), cache = jget(DE_KEY);
  if (key in cache) return Promise.resolve(cache[key]);
  if (dePending.has(key)) return dePending.get(key);
  const p = (async () => {
    const r = await fetch('https://en.wikipedia.org/w/api.php?action=query&prop=langlinks&lllang=de&redirects=1&formatversion=2&format=json&origin=*&titles=' + encodeURIComponent(key));
    if (!r.ok) throw new Error('wikide ' + r.status);
    const j = await r.json(), page = ((j.query || {}).pages || [])[0], de = (page && page.langlinks && page.langlinks[0] && page.langlinks[0].title) || '';
    const c = jget(DE_KEY); c[key] = de; try { localStorage.setItem(DE_KEY, JSON.stringify(c)); } catch {}
    return de;
  })().catch((e) => { console.warn(e); return null; }).finally(() => dePending.delete(key));
  dePending.set(key, p);
  return p;
}

const WIKI_EN = /^https:\/\/en\.wikipedia\.org\/wiki\/([^#?]+)/;
/** `<a>` markup for a page link; English Wikipedia links carry their article title so German pages can upgrade them (see localizeWikiLinks) */
export function linkHtml(label, url, main = false) {
  const m = WIKI_EN.exec(url);
  const wiki = m ? ` data-wiki="${esc(decodeURIComponent(m[1]).replace(/_/g, ' '))}"${main ? ' data-main="1"' : ''}` : '';
  return `<a target="_blank" rel="noopener" href="${esc(url)}"${wiki}><span>${esc(t(label))}</span> ↗</a>`;
}

/**
 * German only: point the English-Wikipedia links under `root` (made by linkHtml) at the German article when it exists. The main link reads
 * 'Wikipedia (DE)' (or 'Wikipedia (EN)' when there is no German article); further links take the German title as their label.
 */
export function localizeWikiLinks(root, alive = () => true) {
  if (lang() !== 'de') return;
  for (const a of root.querySelectorAll('a[data-wiki]')) {
    const en = a.dataset.wiki, label = a.firstElementChild, plain = label.textContent;
    wikiDeTitle(en).then((de) => {
      if (de === null || !alive()) return;
      if (de) a.href = deUrl(de);
      if (a.dataset.main) label.textContent = t(de ? 'Wikipedia (DE)' : 'Wikipedia (EN)');
      else if (de) label.textContent = /^Wikipedia: /.test(plain) ? t('Wikipedia (DE)') + ': ' + de : de;
    });
  }
}
