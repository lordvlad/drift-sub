/**
 * Record list of the canyon run: the five best runs (completed runs first, fastest first; then by distance along the canyon, further first).
 * Meta data lives in localStorage 'drift-canyon'; the JPEG blobs live in IndexedDB 'drift-canyon' (memory fallback). Only the top five images are kept.
 * A record is { id, t (Date.now()), dist (m along the canyon), time (s), done (bool), total (canyon length, m) }.
 */
import { t, locale } from '../i18n.js';
import { bus } from '../bus.js';
import { Section } from '../ui/index.js';
import { recordSections, PictureRow, fmtDate } from './records-ui.jsx';

const KEY = 'drift-canyon', DB = 'drift-canyon', ST = 'best', KEEP = 5;

let list = [];
try {
  const j = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (Array.isArray(j)) list = j.filter((r) => r && r.id != null && Number.isFinite(r.dist) && Number.isFinite(r.time)).slice(0, KEEP);
} catch {}
const saveMeta = () => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} };

let db = null; const mem = new Map(), urls = new Map();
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

/** negative when run a ranks above run b: completed first (fastest first), then further, then faster */
export const compare = (a, b) => (a.done !== b.done ? (a.done ? -1 : 1) : a.done ? a.time - b.time : b.dist - a.dist || a.time - b.time);

export const records = () => list.slice();
export const best = () => list[0] || null;
export const hasRecords = () => list.length > 0;
/** would this run enter the list? */
export const qualifies = (run) => run.dist > 1 && (list.length < KEEP || compare(run, list[list.length - 1]) < 0);

/** Store a finished run. Returns { rank (1 = new best, 0 = not in the top five), prev (previous best record or null) }. */
export async function addRecord({ dist, time, done, total, t: at, blob }) {
  const prev = list[0] || null;
  if (!qualifies({ dist, time, done })) return { rank: 0, prev };
  await ready;
  const id = `${at}-${Math.floor(Math.random() * 1e6)}`;
  list.push({ id, t: at, dist, time, done: !!done, total }); list.sort(compare);
  const dropped = list.splice(KEEP);
  saveMeta();
  try { if (db && blob) await req('readwrite', (s) => s.put({ id, blob })); else if (blob) mem.set(id, blob); } catch { if (blob) mem.set(id, blob); }
  for (const d of dropped) {
    const u = urls.get(d.id); if (u) { URL.revokeObjectURL(u); urls.delete(d.id); }
    mem.delete(d.id);
    try { if (db) await req('readwrite', (s) => s.delete(d.id)); } catch {}
  }
  bus.emit('records', { game: 'canyon' });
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
export const fmtTime = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** 'Through in 1:42' for a completed run, '184 of 230 m' otherwise */
export const fmtResult = (r) => (r.done
  ? t('Through in {time}', { time: fmtTime(r.time) })
  : t('{dist} of {total} m', { dist: Math.round(r.dist).toLocaleString(locale()), total: Math.round(r.total).toLocaleString(locale()) }));

/** Records-tab section: the personal best with its picture and date, the other entries smaller below. Hidden while there are no records (the game stays secret until found). */
function CanyonRecords() {
  return (
    <Section title={t('Canyon run')} class="pr-box cn">
      {list.map((r, i) => (
        <PictureRow key={r.id} small={i > 0} image={() => imageUrl(r.id)} title={fmtResult(r)}
          meta={`${fmtDate(r.t)} · ${r.done ? Math.round(r.total) + '\u00a0m' : fmtTime(r.time)}`} />
      ))}
    </Section>
  );
}
recordSections.register({ id: 'canyon', order: 0, has: hasRecords, View: CanyonRecords });
