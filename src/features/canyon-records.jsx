/**
 * Records of the canyon run, one entry per canyon (a run canyon is a crevice with a start and a finish): its best result, its latest run and a picture of the best one.
 * The best result of a canyon is the fastest TIME if it was ever flown to the finish, else the greatest DISTANCE (a finished run always beats an unfinished one, see
 * canyon-logic.js `better`). The canyon id is the place id of the run canyon (the hash of its cell, canonical across the round-the-world seam), so the same crevice is the same record
 * whichever end the run started from.
 * Meta data lives in localStorage 'drift-canyon' as { v: 2, canyons: { id: { id, x, z, total, n, best, last } } } (a run is { done, time, dist, t, pic? }); the JPEG of a canyon's best run
 * lives in IndexedDB 'drift-canyon' / 'best' under the run's `pic` key (memory fallback). The old format (a list of the five best runs without a canyon) is dropped on first load,
 * pictures included. The value is a sync target (src/sync/allowlist.js) and merges per canyon (sync/merge.js).
 */
import { t, locale } from '../i18n.js';
import { bus } from '../bus.js';
import { Section } from '../ui/index.js';
import { fmtPos } from '../nav.js';
import { recordSections, PictureRow, fmtDate } from './records-ui.jsx';
import { parseStore, serializeStore, addRun, sortEntries, fmtClock } from './canyon-logic.js';

const KEY = 'drift-canyon', DB = 'drift-canyon', ST = 'best';

let raw = null;
try { raw = localStorage.getItem(KEY); } catch {}
let store = parseStore(raw);
const saveMeta = () => { try { localStorage.setItem(KEY, serializeStore(store)); } catch {} };

let db = null; const mem = new Map(), urls = new Map();
const req = (mode, fn) => new Promise((res, rej) => {
  const tx = db.transaction(ST, mode), r = fn(tx.objectStore(ST));
  tx.oncomplete = () => res(r && r.result); tx.onerror = tx.onabort = () => rej(tx.error);
});
const ready = new Promise((res) => {
  try {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'id' });
    r.onsuccess = () => { db = r.result; res(); };
    r.onerror = r.onblocked = () => res();
  } catch { res(); }
});
// the old format (a list of the five best runs): forget it and delete its pictures
try {
  const old = JSON.parse(raw || 'null');
  if (Array.isArray(old)) {
    saveMeta();
    ready.then(async () => { for (const r of old) if (r && r.id != null) try { if (db) await req('readwrite', (s) => s.delete(r.id)); } catch {} });
  }
} catch {}

export const records = (order = 'recent') => sortEntries([...store.values()], order);
export const entryOf = (id) => store.get(String(id)) || null;
export const hasRecords = () => store.size > 0;

/**
 * Store a run. canyon = { id, x, z, total }, run = { done, time, dist, t, blob }. Returns { isBest (this run is the canyon's new best), prev (the best before, or null), entry }.
 * The picture is kept only for a new best (the previous best's picture is deleted).
 */
export async function addRecord(canyon, run) {
  const id = String(canyon.id), prevEntry = store.get(id) || null, prev = prevEntry ? prevEntry.best : null;
  const pic = run.blob ? `${id}-${run.t}` : '';
  const { entry, isBest } = addRun(prevEntry, { ...run, pic: pic || undefined }, canyon);
  if (isBest && !pic) delete entry.best.pic;   // (no picture for this run: the best has none)
  if (!isBest) delete entry.last.pic;
  store.set(id, entry); saveMeta();
  await ready;
  if (isBest && pic) {
    try { if (db) await req('readwrite', (s) => s.put({ id: pic, blob: run.blob })); else mem.set(pic, run.blob); } catch { mem.set(pic, run.blob); }
  }
  if (isBest && prev && prev.pic && prev.pic !== pic) {
    const u = urls.get(prev.pic); if (u) { URL.revokeObjectURL(u); urls.delete(prev.pic); }
    mem.delete(prev.pic);
    try { if (db) await req('readwrite', (s) => s.delete(prev.pic)); } catch {}
  }
  bus.emit('records', { game: 'canyon' });
  return { isBest, prev, entry };
}

/** object URL of a picture ('' when there is none); cached for the page's lifetime */
export async function imageUrl(pic) {
  if (!pic) return '';
  if (urls.has(pic)) return urls.get(pic);
  await ready;
  let blob = mem.get(pic);
  if (!blob && db) { try { blob = (await req('readonly', (s) => s.get(pic)))?.blob; } catch {} }
  if (!blob) return '';
  const u = URL.createObjectURL(blob); urls.set(pic, u); return u;
}

const decimal = () => (1.1).toLocaleString(locale()).charAt(1) || '.';
/** 01:23,4 (the decimal separator of the language) */
export const fmtTime = (s) => fmtClock(s, decimal());
const metres = (m) => Math.round(m).toLocaleString(locale());
/** 'Done: 01:23,4' for a run that reached the finish, 'Got to 240 of 520 m' otherwise */
export const fmtResult = (r, total) => (r.done ? t('Done: {time}', { time: fmtTime(r.time) }) : t('Got to {dist} of {total} m', { dist: metres(r.dist), total: metres(total) }));
/** a canyon's name: where its centre is */
export const canyonName = (e) => { const p = fmtPos(e.x, e.z); return `${p.lat} · ${p.lon}`; };

/** Records-tab section: one row per canyon (latest run first) with the picture of its best run. Hidden while there are no records (the game stays secret until found). */
function CanyonRecords() {
  return (
    <Section title={t('Canyon run')} class="pr-box cn">
      {records().map((e, i) => (
        <PictureRow key={e.id} small={i > 0} image={() => imageUrl(e.best.pic)} title={canyonName(e)}
          meta={[fmtDate(e.last.t), fmtResult(e.best, e.total), t('{len} m long', { len: metres(e.total) }), e.last.t !== e.best.t ? t('Last: {result}', { result: fmtResult(e.last, e.total) }) : ''].filter(Boolean).join(' · ')} />
      ))}
    </Section>
  );
}
recordSections.register({ id: 'canyon', order: 0, has: hasRecords, View: CanyonRecords });
