/**
 * Commissions board: photo requests (aquarium / magazine / research station) that arrive while you dive.
 * You start with none; one new request arrives for every 5 minutes of real dive time (panels open do not count), up to SLOTS open at a time.
 * The accumulated time persists, so it continues across sessions. EVERY snapshot that satisfies a request is flagged `rec.commission = id` (a burst of matching shots all qualify);
 * the request's RELATIVE bonus (a fraction of the sale price, see commission-gen.js `pay`) is paid on top of the price by AlbumUI.sell() (`album.commissionBonus`) for the ONE of them that is
 * sold (never shown as a price before). A request never expires; "Not now" and finished ones free their slot, and the timer starts again.
 * State persists in localStorage 'drift-commissions' (older saves keep their open requests). See commission-gen.js for the generator and the matching rules.
 */
import { addPanel, addTool, registerIcons } from '../ui.js';
import { registerSetting } from '../settings.js';
import { mountPanel } from '../ui/index.js';
import { bus } from '../bus.js';
import { t } from '../i18n.js';
import { generate, matches, migrate, SLOTS, commissionTitle } from './commission-gen.js';
import { Commissions } from './commissions-view.jsx';

const KEY = 'drift-commissions';
/** seconds of dive time between two new requests (live binding, the debug setting econ.commissionEvery changes it) */
export let EVERY = 300;
registerSetting({ id: 'econ.commissionEvery', group: 'Economy', label: 'Commission interval (s of dive time)', type: 'number', min: 30, max: 3000, step: 30, value: 300, apply: (v) => { EVERY = v; } });

let st = { slots: [], recent: [], acc: 0 };
try {
  const j = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (j && Array.isArray(j.slots)) st = { slots: j.slots.filter(Boolean).slice(0, SLOTS).map(migrate), recent: Array.isArray(j.recent) ? j.recent.slice(-12) : [], acc: +j.acc || 0 };
} catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };

registerIcons({ clipboard: 'M9 4h6v3H9z M7 5.5H5.5a1 1 0 0 0-1 1V20a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V6.5a1 1 0 0 0-1-1H17 M8 12h8 M8 16h5' });

const started = () => document.getElementById('intro')?.classList.contains('gone');

export default {
  name: 'commissions',
  init(game) {
    const { store } = game;
    const panel = addPanel('commissionsPanel', 'Commissions');
    /** any change of the list; the open panel (commissions-view.jsx, useBus('commissions')) re-renders from it */
    const changed = () => bus.emit('commissions');
    /** a panel (album, encyclopedia, submarine, commissions ...) is open: that is not dive time */
    const busy = () => game.album.isOpen || game.encyclopedia.isOpen || !!document.querySelector('.fpanel:not([hidden]), #donate:not([hidden]), #submarinePanel:not([hidden])');
    /** one new request, announced; null when the generator found nothing that fits */
    const addOne = () => {
      const c = generate(game, st.slots, { recent: st.recent });
      if (!c) return null;
      st.slots.push(c); st.recent = [...st.recent, c.kind, c.var].filter(Boolean).slice(-12); save();
      game.toast(t("There's a new request: {title}", { title: commissionTitle(c) }));
      changed();
      return c;
    };
    let unsaved = 0;
    /** `seconds` of dive time pass (the game loop feeds it; also a debug hook): every EVERY seconds a new request while a slot is free */
    const tick = (seconds) => {
      if (st.slots.length >= SLOTS) { if (st.acc) { st.acc = 0; save(); } return; }   // the clock only runs while there is room
      st.acc += seconds; unsaved += seconds;
      for (let i = 0; i < SLOTS && st.acc >= EVERY && st.slots.length < SLOTS; i++) {
        st.acc -= EVERY;
        if (!addOne()) { st.acc = EVERY - 30; break; }   // nothing fits right now (e.g. no landmark in reach): look again in half a minute
      }
      if (st.slots.length >= SLOTS) st.acc = 0;
      if (unsaved >= 10) { unsaved = 0; save(); }
    };
    /** "Not now": the request goes away; the next one arrives with the clock */
    const decline = (i) => { st.slots.splice(i, 1); save(); changed(); };
    /** A fulfilled commission none of whose flagged snapshots is left (deleted instead of sold) is offered again. */
    const validate = async () => {
      const flagged = new Set((await store.list()).map((r) => r.commission).filter(Boolean)); let ch = false;
      for (const c of st.slots) if (c.status === 'done' && !flagged.has(c.id)) { c.status = 'open'; ch = true; }
      if (ch) save();
      return ch;
    };
    const onSnapshot = ({ rec, shot }) => {
      const sh = shot || rec.shot;
      if (!sh || rec.commission) return null;
      let best = null;
      for (const c of st.slots) if (matches(c.rule, sh) && (!best || c.bonus > best.bonus)) best = c;
      if (!best) return null;
      best.status = 'done'; rec.commission = best.id; save();
      store.update(rec).catch(() => {});
      bus.emit('commission', { commission: best, rec });
      changed();
      return best;
    };
    const onSold = ({ rec }) => {
      if (!rec || !rec.commission) return;
      const i = st.slots.findIndex((c) => c && c.id === rec.commission && c.status === 'done');
      if (i < 0) return;
      st.slots.splice(i, 1); save(); changed();
    };
    bus.on('snapshot', onSnapshot); bus.on('sold', onSold);
    panel.onOpen = () => { validate().then((ch) => { if (ch) changed(); }); };
    const api = { get state() { return st; }, tick, update(dt) { if (started() && !busy()) tick(Math.min(dt, 1)); }, render: changed, onSnapshot, onSold, validate, decline, panel };
    mountPanel(panel, Commissions, { api });
    addTool('commBtn', 'clipboard', 'Commissions', () => panel.open());
    store.ready.then(validate);
    addEventListener('pagehide', save); document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
    game.album.commissionTitle = (rec) => { const c = st.slots.find((x) => x && x.id === rec.commission); return c ? commissionTitle(c) : ''; };
    /** pearls the commission adds when `rec` is sold for `price` (0 when the request is gone, e.g. an earlier shot of the burst already collected it) */
    game.album.commissionBonus = (rec, price) => { const c = st.slots.find((x) => x && x.id === rec.commission && x.status === 'done'); return c ? Math.max(1, Math.round(price * c.bonus)) : 0; };
    game.commissions = api;
  },
  update(dt, game) { if (game.commissions) game.commissions.update(dt); },
};
