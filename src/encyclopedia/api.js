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
 *
 * `sections` is a createRegistry() (src/ui/hooks.js): registerSection() registers the def, the open Encyclopedia (src/encyclopedia.js,
 * section-view.jsx) lists it through useRegistry. Every unlock / registration also emits bus 'encyclopedia' so the open panel re-renders.
 */
import { t, lang, tc, nameOf } from '../i18n.js';
import { bus } from '../bus.js';
import { createRegistry } from '../ui/hooks.js';
import { encode } from '../encoder.js';

export const sections = createRegistry();

// Locked pages sell hints for pearls (src/encyclopedia/hints.js), paid from enc.hooks.wallet.
const LS = 'drift-enc-';
const store = new Map();            // section id -> { entryId: record }
const listeners = new Set();
const emit = () => { for (const fn of [...listeners]) { try { fn(); } catch (e) { console.warn(e); } } bus.emit('encyclopedia'); };
const read = (id) => { let s = store.get(id); if (!s) { try { s = JSON.parse(localStorage.getItem(LS + id) || '{}') || {}; } catch { s = {}; } store.set(id, s); } return s; };
const write = (id) => { try { localStorage.setItem(LS + id, JSON.stringify(store.get(id) || {})); return true; } catch { return false; } };

let queue = Promise.resolve();      // unlocks are serialised: each one decodes a full-size JPEG
/** hooks the Encyclopedia sets: toast(text) shows a message, wallet is the pearl wallet the hint shop (hints.js) pays from */
const NO_TOAST = { toast: null, wallet: null };

/** crop a 4:3 window around the subject (NDC x,y; frac = its height as a fraction of the frame) out of the snapshot: the decoded picture of a fresh shot (rec.src, an ImageBitmap), else the stored JPEG Blob */
async function crop(src, { x = 0, y = 0, frac = 0.3 } = {}) {
  const own = src instanceof Blob, bmp = own ? await createImageBitmap(src) : src, w = bmp.width, h = bmp.height;
  try {
    let ch = Math.min(h, Math.max(h * 0.3, frac * h * 1.6)), cw = ch * 4 / 3;
    if (cw > w) { cw = w; ch = cw * 3 / 4; }
    const sx = Math.min(w - cw, Math.max(0, (x + 1) / 2 * w - cw / 2)), sy = Math.min(h - ch, Math.max(0, (1 - y) / 2 * h - ch / 2));
    const part = await createImageBitmap(bmp, Math.round(sx), Math.round(sy), Math.round(cw), Math.round(ch));   // the window only: the picture stays with the record for the next page
    return (await encode({ bmp: part, out: [{ w: 520, h: 390, q: 0.8, as: 'url', small: [70000, 0.62] }] })).out[0];   // keep a page picture under ~50 KB
  } finally { if (own) bmp.close(); }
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
  const sec = sections.list().find((o) => o.id === sectionId), def = sec && sec.entries.find((e) => e.id === entryId);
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
    const s = read(sectionId), sec = sections.list().find((o) => o.id === sectionId);
    return sec ? sec.entries.filter((e) => s[e.id]).length : Object.keys(s).length;
  },
  /** subscribe: fn() runs after an unlock or when a section is (re)registered; returns an unsubscribe function */
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

export function registerSection(def) {
  sections.register(def);
  emit();
}

// ---------------- shared page helpers (Fauna and generic section pages) ----------------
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
/** English Wikipedia article title of a page link's `url` ('' for any other link): such links can be upgraded to the German article */
export const wikiTitleOf = (url) => { const m = WIKI_EN.exec(url); return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : ''; };

/**
 * Where a page link points and what it reads. `de` = German article title of an English Wikipedia link ('' when there is none; null / undefined
 * while unknown): in German the main link reads 'Wikipedia (DE)' (or 'Wikipedia (EN)' without a German article); further links take the
 * German title as their label.
 */
export function linkTarget(label, url, main, de) {
  const plain = t(label);
  if (lang() !== 'de' || !wikiTitleOf(url) || de === null || de === undefined) return { href: url, text: plain };
  const href = de ? deUrl(de) : url;
  if (main) return { href, text: t(de ? 'Wikipedia (DE)' : 'Wikipedia (EN)') };
  return { href, text: de ? (/^Wikipedia: /.test(plain) ? t('Wikipedia (DE)') + ': ' + de : de) : plain };
}
