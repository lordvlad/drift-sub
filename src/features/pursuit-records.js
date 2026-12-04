/**
 * Record list of the long chase: the five longest times with date, distance and the picture taken when the fish got away.
 * Meta data lives in localStorage 'drift-pursuit' (read synchronously by the Records tab); the JPEG blobs live in IndexedDB 'drift-pursuit'
 * (falls back to memory when IndexedDB is unavailable). Only the top five images are kept.
 */
import { t, locale } from '../i18n.js';
import { addStyle } from '../ui.js';

const KEY = 'drift-pursuit', DB = 'drift-pursuit', ST = 'best', KEEP = 5;

let list = [];   // [{ id, score (s), dist (m), t (Date.now()) }] best first
try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(j)) list = j.filter((r) => r && Number.isFinite(r.score) && r.id != null).slice(0, KEEP); } catch {}
const saveMeta = () => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} };

let db = null, mem = new Map(); const urls = new Map();
const ready = new Promise((res) => {
  try {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'id' });
    r.onsuccess = () => { db = r.result; res(); };
    r.onerror = r.onblocked = () => res();
  } catch { res(); }
});
const req = (mode, fn) => new Promise((res, rej) => {
  const tx = db.transaction(ST, mode), r = fn(tx.objectStore(ST));
  tx.oncomplete = () => res(r && r.result); tx.onerror = tx.onabort = () => rej(tx.error);
});

export const records = () => list.slice();
export const best = () => list[0] || null;
/** would `score` enter the list? */
export const qualifies = (score) => score > 0 && (list.length < KEEP || score > list[list.length - 1].score);

/** Store a finished chase. Returns { rank (1 = new best, 0 = not in the top five), best (previous best score or 0) }. */
export async function addRecord({ score, dist, t, blob }) {
  const prev = list.length ? list[0].score : 0;
  if (!qualifies(score)) return { rank: 0, prev };
  await ready;
  const id = `${t}-${Math.floor(Math.random() * 1e6)}`;
  list.push({ id, score, dist, t }); list.sort((a, b) => b.score - a.score);
  const dropped = list.splice(KEEP);
  saveMeta();
  try { if (db && blob) await req('readwrite', (s) => s.put({ id, blob })); else if (blob) mem.set(id, blob); } catch { if (blob) mem.set(id, blob); }
  for (const d of dropped) {
    const u = urls.get(d.id); if (u) { URL.revokeObjectURL(u); urls.delete(d.id); }
    mem.delete(d.id);
    try { if (db) await req('readwrite', (s) => s.delete(d.id)); } catch {}
  }
  return { rank: list.findIndex((r) => r.id === id) + 1, prev };
}

/** object URL of a record's picture ('' when it has none); cached for the page's lifetime (at most five) */
export async function imageUrl(id) {
  if (urls.has(id)) return urls.get(id);
  await ready;
  let blob = mem.get(id);
  if (!blob && db) { try { blob = (await req('readonly', (s) => s.get(id)))?.blob; } catch {} }
  if (!blob) return '';
  const u = URL.createObjectURL(blob); urls.set(id, u); return u;
}

/** m:ss */
export const fmtScore = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** True once a chase has been recorded (the Records tab keeps the section secret until then). */
export const hasRecords = () => list.length > 0;

/** Records-tab section: heading, the personal best with its date, distance and picture, the other entries smaller below. Nothing when there are none. */
let styled = false;
export function renderRecords(body) {
  if (!list.length) return;
  if (!styled) { styled = true; addStyle(`.pr-box{margin-top:8px;display:flex;flex-direction:column;gap:6px;opacity:.85}.pr-row{display:flex;align-items:center;gap:12px}
.pr-row img{width:96px;aspect-ratio:16/10;object-fit:cover;border-radius:8px;background:#041a28;flex:none}.pr-row.sm img{width:52px;border-radius:6px}.pr-row.sm{opacity:.7;font-size:12px}`); }
  const h = document.createElement('h3'); h.textContent = t('Hot pursuit'); body.appendChild(h);
  const box = document.createElement('div'); box.className = 'pr-box';
  const fmtDate = (ms) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
  const nbsp = '\u00a0', dist = (m) => (m >= 1000 ? (m / 1000).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + nbsp + 'km' : Math.round(m).toLocaleString(locale()) + nbsp + 'm');
  list.forEach((r, i) => {
    const row = document.createElement('div'); row.className = 'pr-row' + (i ? ' sm' : '');
    const im = document.createElement('img'); im.alt = ''; im.hidden = true; imageUrl(r.id).then((u) => { if (u) { im.src = u; im.hidden = false; } });
    const tx = document.createElement('div');
    const a = document.createElement('div'); a.textContent = i ? fmtScore(r.score) : t('Personal best: {time}', { time: fmtScore(r.score) });
    const b = document.createElement('div'); b.className = 'muted'; b.textContent = `${fmtDate(r.t)} · ${dist(r.dist)}`;
    tx.append(a, b); row.append(im, tx); box.appendChild(row);
  });
  body.appendChild(box);
}
