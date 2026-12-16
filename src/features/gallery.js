/**
 * Gallery: pin up to 6 snapshots from the album viewer. Pinned copies (thumbnail + full image) live in their own IndexedDB
 * store 'drift-gallery', so they survive selling or deleting the original. Visitors pay a small entry fee while you play:
 * every PAYOUT_EVERY seconds of play the gallery pays visitors × fee, both derived from a hidden per-shot quality. Per-shot
 * values are never shown. Pin metadata is kept in localStorage 'drift-gallery'.
 */
import { h } from 'preact';
import { t } from '../i18n.js';
import { bus } from '../bus.js';
import { addStyle, registerIcons } from '../ui.js';
import { Gallery, PinButton } from './gallery-view.jsx';

const KEY = 'drift-gallery', DB = 'drift-gallery', ST = 'frames';
const maxPins = () => (game && game.fleet ? game.fleet.galleryFrames() : 12);   // 6 frames plus the bought extensions
export const PAYOUT_EVERY = 300;   // seconds of play between visitor payouts
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

registerIcons({
  pin: 'M9 3h6l-1 6 3 3v2H7v-2l3-3z M12 14v7',
  pinOff: 'M9 3h6l-1 6 3 3v2H7v-2l3-3z M12 14v7 M3 3l18 18',
});

/** hidden quality (0.05..1) of a snapshot, from its photo-shot descriptor; falls back to the sale value */
export function shotQuality(r) {
  const s = r.shot, vq = clamp(Math.log(1 + Math.max(0, Number(r.value) || 0)) / Math.log(300), 0, 1);
  if (!s || !Array.isArray(s.spots)) return clamp(0.08 + vq * 0.6, 0.05, 0.7);
  let animal = 0; const ids = new Set();
  for (const p of s.spots) {
    ids.add(p.id);
    animal = Math.max(animal, clamp((p.frac || 0) / 0.3, 0, 1) * (0.65 + 0.35 * (p.cent ?? 0.5)) * (p.rare ? 1.25 : 1) * (p.school ? 1.05 : 1));
  }
  animal = Math.min(1, animal);
  const variety = clamp((ids.size - 1) / 3, 0, 1), sharp = 1 - clamp(s.blur || 0, 0, 1);
  const extra = Math.min(1, ((s.landmarks || []).length) / 2) * 0.05 + (s.calf ? 0.03 : 0) + clamp((s.rays || 0) / 4, 0, 1) * 0.03 + clamp((s.stars || 0) / 3, 0, 1) * 0.05;
  const q = (0.1 + 0.3 * animal + 0.1 * variety + 0.3 * vq + extra) * (0.5 + 0.5 * sharp) * (1 - 0.3 * clamp(s.damage || 0, 0, 1));
  return clamp(q, 0.05, 1);
}

// ---- storage: frames (blobs) in IndexedDB, pin metadata in localStorage ----
let db = null, mem = new Map(), nextPid = 1, dbReady;
function openDb() {
  return new Promise((res) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'pid' });
      r.onsuccess = () => { db = r.result; res(); };
      r.onerror = r.onblocked = () => res();
    } catch { res(); }
  });
}
const tx = (mode, fn) => new Promise((res, rej) => { const q = db.transaction(ST, mode), r = fn(q.objectStore(ST)); q.oncomplete = () => res(r && r.result); q.onerror = q.onabort = () => rej(q.error); });
const putFrame = async (f) => { await dbReady; db ? await tx('readwrite', (s) => s.put(f)) : mem.set(f.pid, f); };
const getFrame = async (pid) => { await dbReady; return db ? tx('readonly', (s) => s.get(pid)) : mem.get(pid); };
const delFrame = async (pid) => { await dbReady; db ? await tx('readwrite', (s) => s.delete(pid)) : mem.delete(pid); };

let pins = [], earned = 0;   // pins: [{ pid, src, t, meta, q, species, cond }]
try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j) { pins = (j.pins || []).slice(0, 12); earned = j.earned || 0; nextPid = Number(j.nextPid) || 1; } } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ pins, earned, nextPid })); } catch {} };
const srcKey = (r) => `${r.id}:${r.t}`;
const pinOf = (r) => pins.find((p) => p.src === srcKey(r));

// ---- visitors ----
let game, acc = 0, sessionVisitors = 0, viewing = null;   // viewing: the pin shown large in the album's Gallery tab
const changed = () => { bus.emit('gallery'); game.album.updateTabs(); };   // any change of pins / capacity: the Gallery tab, the viewer's pin button and the tab count re-render
const started = () => document.getElementById('intro')?.classList.contains('gone');

/** hidden gallery quality: sum of per-shot quality, a little extra for variety of species */
function quality() {
  const species = new Set(); for (const p of pins) for (const s of p.species || []) species.add(s);
  return pins.reduce((a, p) => a + p.q, 0) * (1 + 0.04 * Math.max(0, Math.min(species.size, 6) - 1));
}
/** one visitor wave: visitors × fee (modest: theoretical max ≈ 160 pearls per wave, i.e. under ~2k per hour; a typical wall pays ~500/h) */
function payout() {
  if (!pins.length) return 0;
  const G = quality(), avgQ = pins.reduce((a, p) => a + p.q, 0) / pins.length;
  const visitors = Math.max(1, Math.round(G * 3.2 * (0.85 + 0.3 * Math.random()))), fee = Math.round(2 + 4 * avgQ), amount = visitors * fee;
  sessionVisitors += visitors; earned += amount; game.wallet.add(amount); save();
  game.toast(t('Gallery visitors left ◎{amount}', { amount }));
  bus.emit('gallery');
  return amount;
}
/** advance the visitor timer by `dt` seconds of play (the game loop calls this; exported for tests) */
function tick(dt) {
  if (!pins.length) { acc = 0; return; }
  acc += dt;
  for (let i = 0; i < 12 && acc >= PAYOUT_EVERY; i++) { acc -= PAYOUT_EVERY; payout(); }
}

// ---- pinning ----
async function pin(r) {
  if (pinOf(r) || pins.length >= maxPins()) return false;
  const pid = nextPid++, meta = { pid, src: srcKey(r), t: r.t, meta: r.meta || '', q: shotQuality(r), species: (r.species || []).slice(0, 4) };
  await putFrame({ pid, full: r.full, thumb: r.thumb });
  pins.push(meta); save(); changed(); return true;
}
async function unpin(p) {
  pins = pins.filter((x) => x !== p); save(); await delFrame(p.pid);
  if (viewing === p) viewing = null;
  changed();
}
/** a pin whose picture is missing from the frame store is dropped */
function prune(p) { if (!pins.includes(p)) return; pins = pins.filter((x) => x !== p); save(); changed(); }

// ---- Gallery tab (rendered into the album by gallery-view.jsx) ----
/** large view of one pinned frame, over the whole album (null closes it); `silent`: no redraw (the tab is being torn down) */
function setViewing(p, silent) { viewing = p; if (!silent) bus.emit('gallery'); }
/** Esc in the Gallery tab: closes the large view; true when it was open */
function back() { if (!viewing) return false; setViewing(null); return true; }

/** what the view components (gallery-view.jsx) work with */
const ui = {
  get pins() { return pins; }, get visitors() { return sessionVisitors; }, get viewing() { return viewing; }, get fleet() { return game.fleet; }, get wallet() { return game.wallet; },
  maxPins, pinOf, pin, unpin, prune, getFrame, setViewing, changed, toast: (m) => game.toast(m),
};

export const gallery = { pin, unpin, tick, payout, quality, shotQuality, get pins() { return pins; }, get acc() { return acc; }, get visitors() { return sessionVisitors; }, get earned() { return earned; } };

export default {
  name: 'gallery',
  init(g) {
    game = g; g.gallery = gallery; g.album.saleLocked = (r) => !!pinOf(r);   // pinned pictures are not for sale window.__gallery = gallery; dbReady = openDb();
    addStyle(`.gl-head{display:flex;justify-content:space-between;align-items:baseline;margin:6px 0 12px}.gl-head b{color:#ffd21f;font-weight:500}
.gl-wall{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:18px;padding:16px;border-radius:16px;background:radial-gradient(120% 100% at 50% 0,#12384e,#082234)}
.gl-frame{margin:0;position:relative;background:#e9e1cf;padding:9px 9px 6px;border-radius:3px;box-shadow:0 6px 18px #0009,inset 0 0 0 3px #7a5a34}
#album button.gl-img{display:block;width:100%;aspect-ratio:4/3;padding:0;border:0;border-radius:0;background-size:cover;background-position:center;cursor:zoom-in;box-shadow:inset 0 0 0 1px #0006}
.gl-frame figcaption{display:flex;flex-direction:column;color:#2a2418;font-size:11px;padding:6px 2px 0;line-height:1.35}.gl-frame figcaption b{font-weight:600}
#album button.gl-img.portrait{background-size:contain;background-repeat:no-repeat;background-color:#0a1b26}.gl-hint{display:inline-flex;align-items:center;gap:6px}.gl-pin{display:inline-flex;flex:none}.gl-empty{aspect-ratio:4/3;border:2px dashed #9fe3ff33;border-radius:3px;display:grid;place-items:center;text-align:center;font-size:12px;opacity:.55;padding:12px}
.gl-box{max-width:940px;margin:0 auto}
.gl-view{position:absolute;inset:0;background:#020d16;display:flex;flex-direction:column}
.gl-vimg{flex:1;min-width:0;min-height:0;object-fit:contain}.gl-vback{position:absolute;top:12px;right:16px;z-index:5}.gl-vbar{display:flex;align-items:center;gap:10px;padding:12px 16px;font-size:14px;flex-wrap:wrap}.gl-vcap{opacity:.7;font-size:12px}
@media (max-width:560px){.gl-wall{padding:12px;gap:14px}}
#viewPin.on{background:#ffd21f33!important}`);
    g.album.addTab({ id: 'gallery', title: 'Gallery', count: () => `${pins.length} / ${maxPins()}`, View: () => h(Gallery, { g: ui }), back });
    g.album.addViewAction({ id: 'pin', order: -1, View: ({ rec }) => h(PinButton, { g: ui, rec }) });   // before Sell
  },
  update(dt) { if (started()) tick(dt); },
};
