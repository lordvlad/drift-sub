/**
 * Commissions board: three rotating photo requests (aquarium / magazine / research station).
 * A snapshot that satisfies one is flagged `rec.commission = id` and carries `rec.bonus` (pearls); the bonus is paid by
 * AlbumUI.sell() when THAT snapshot is sold (never shown as a price before). Done / expired commissions rotate out.
 * State persists in localStorage 'drift-commissions'. See commission-gen.js for the generator and the matching rules.
 */
import { addPanel, addTool, registerIcons } from '../ui.js';
import { mountPanel } from '../ui/index.js';
import { bus } from '../bus.js';
import { generate, matches, SLOTS, LIFETIME, commissionText } from './commission-gen.js';
import { Commissions } from './commissions-view.jsx';

const KEY = 'drift-commissions';

let st = { slots: [], once: [], recent: [] };
try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j && Array.isArray(j.slots)) st = { slots: j.slots.slice(0, SLOTS), once: j.once || [], recent: j.recent || [] }; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };

registerIcons({ clipboard: 'M9 4h6v3H9z M7 5.5H5.5a1 1 0 0 0-1 1V20a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V6.5a1 1 0 0 0-1-1H17 M8 12h8 M8 16h5' });

export default {
  name: 'commissions',
  init(game) {
    const { store } = game;
    const panel = addPanel('commissionsPanel', 'Commissions');
    /** any change of the list; the open panel (commissions-view.jsx, useBus('commissions')) re-renders from it */
    const changed = () => bus.emit('commissions');
    const refill = () => {
      const now = Date.now();
      st.slots = st.slots.map((c) => (c && c.status === 'open' && c.exp < now ? null : c));
      for (let i = 0; i < SLOTS; i++) if (!st.slots[i]) {
        const have = st.slots.filter(Boolean);
        st.slots[i] = generate(game, have, { once: st.once, recent: st.recent });
      }
      st.slots = st.slots.filter(Boolean); save();
    };
    /** "Not now": swap this request for a new one */
    const decline = (i) => {
      const others = st.slots.filter((c, k) => c && k !== i);
      st.slots[i] = generate(game, others, { once: st.once, recent: st.recent }) || null; refill(); changed();
    };
    /** A fulfilled commission whose snapshot is gone (deleted instead of sold) is offered again. */
    const validate = async () => {
      const ids = new Set((await store.list()).map((r) => r.id)); let ch = false;
      for (const c of st.slots) if (c.status === 'done' && !ids.has(c.rec)) { c.status = 'open'; delete c.rec; c.exp = Date.now() + LIFETIME / 3; ch = true; }
      if (ch) save();
      return ch;
    };
    const onSnapshot = ({ rec, shot }) => {
      const sh = shot || rec.shot, now = Date.now();
      if (!sh || rec.commission) return null;
      let best = null;
      for (const c of st.slots) if (c.status === 'open' && c.exp >= now && matches(c.rule, sh) && (!best || c.reward > best.reward)) best = c;
      if (!best) return null;
      best.status = 'done'; best.rec = rec.id; rec.commission = best.id; rec.bonus = best.reward; save();
      store.update(rec).catch(() => {});
      bus.emit('commission', { commission: best, rec });
      changed();
      return best;
    };
    const onSold = ({ rec }) => {
      if (!rec || !rec.commission) return;
      const i = st.slots.findIndex((c) => c && c.id === rec.commission && c.status === 'done');
      if (i < 0) return;
      const c = st.slots[i]; if (c.once && !st.once.includes(c.once)) st.once.push(c.once);
      st.recent = [...st.recent, c.kind].slice(-5); st.slots.splice(i, 1); refill(); changed();
    };
    bus.on('snapshot', onSnapshot); bus.on('sold', onSold);
    panel.onOpen = () => { refill(); validate().then((ch) => { if (ch) changed(); }); };
    const api = { get state() { return st; }, refill, render: changed, onSnapshot, onSold, validate, decline, panel };
    mountPanel(panel, Commissions, { api });
    addTool('commBtn', 'clipboard', 'Commissions', () => panel.open());
    refill(); store.ready.then(validate);
    game.album.commissionTitle = (rec) => { const c = st.slots.find((x) => x && x.id === rec.commission); return c ? commissionText(c) : ''; };
    game.commissions = api;
  },
};
