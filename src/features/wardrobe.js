/**
 * Skins (wardrobe logic): paint schemes, headlight beam colours and propeller blades per submarine (cosmetic only, zero stat effect).
 * Some items unlock with the sub's logbook level; most are bought with pearls (wallet.spend). Persisted in localStorage 'drift-wardrobe'.
 * The UI is the Skins tab of the Submarine panel (features/submarine.js) via renderSkins(); choices for the active sub apply to the in-game
 * model at once, choices for any other owned sub are stored and applied when it becomes active. A live preview (sub-preview.js) shows the sub.
 */
import { t, locale } from '../i18n.js';
import { addStyle } from '../ui.js';
import { createSubPreview } from './sub-preview.js';
import { SUBS } from '../fleet.js';
import { levelOf } from './logbook.js';
import { SLOTS, SLOT_NAMES, itemsFor, isDefault, priceFor } from './cosmetics.js';

const KEY = 'drift-wardrobe';
const fmt = (n) => n.toLocaleString(locale());
const hex = (c) => '#' + (c ?? 0).toString(16).padStart(6, '0');

let owned = {}, sel = {};   // owned[sub] = ['paint:mint', ...]; sel[sub] = { paint, lamp, prop } (item ids)
try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j) { owned = j.owned || {}; sel = j.sel || {}; } } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ owned, sel })); } catch {} };

let game, wallet, preview = null;   // preview = { sub, api }
const find = (slot, sub, id) => itemsFor(slot, sub).find((i) => i.id === id);
const keyOf = (slot, it) => slot + ':' + it.id;

/** 'free' (default or level-unlocked), 'owned', 'buy' (can be bought now), 'locked' (needs a higher logbook level) */
function statusOf(slot, sub, it) {
  if (isDefault(it)) return 'free';
  const lv = levelOf(sub);
  if (!it.cost) return lv >= it.level ? 'free' : 'locked';
  if ((owned[sub] || []).includes(keyOf(slot, it))) return 'owned';
  return it.level && lv < it.level ? 'locked' : 'buy';
}
const usable = (slot, sub, it) => { const s = statusOf(slot, sub, it); return s === 'free' || s === 'owned'; };
function chosen(slot, sub) {
  const items = itemsFor(slot, sub), it = find(slot, sub, (sel[sub] || {})[slot]);
  return it && usable(slot, sub, it) ? it : items[0];
}

/** the model.setPaint() argument for a sub's chosen cosmetics (the default scheme keeps the model's built-in materials) */
function paintOf(sub) {
  const p = chosen('paint', sub), l = chosen('lamp', sub), pr = chosen('prop', sub), pc = isDefault(p) ? {} : p;
  return { base: pc.base, trim: pc.trim, accent: pc.accent, lamp: l.color, prop: pr.color };
}
/** push the active sub's chosen cosmetics into its 3D model */
function apply() {
  const m = game.subModel; if (!m || !m.setPaint) return;
  m.setPaint(paintOf(game.fleet.active));
}
function syncPreview() {
  if (!preview) return;
  preview.api.setPaint(paintOf(preview.sub)); preview.api.setLamps(game.fleet.has('lamp', preview.sub) ? 1 : 0);
}
/** free the preview's WebGL context (call when leaving the Skins tab or closing the panel) */
function disposePreview() { if (preview) { preview.api.dispose(); preview = null; } }

function equip(slot, sub, it) { (sel[sub] ||= {})[slot] = it.id; save(); if (sub === game.fleet.active) apply(); syncPreview(); }

function buy(slot, sub, it, rerender) {
  const price = priceFor(sub, it.cost);
  if (!wallet.spend(price)) { game.toast('not enough pearls'); return; }
  (owned[sub] ||= []).push(keyOf(slot, it)); equip(slot, sub, it);
  game.toast(sub === game.fleet.active ? t('{item} fitted · ◎ {price}', { item: t(it.name), price: fmt(price) }) : t('{item} fitted on {sub} · ◎ {price}', { item: t(it.name), sub: SUBS[sub].name, price: fmt(price) }));
  rerender();
}

/** Skins tab: render the live preview and the choices for owned sub `sub` into `body`; `rerender()` rebuilds the tab after a change. */
function renderSkins(body, sub, rerender) {
  const lv = levelOf(sub);
  if (preview && preview.sub !== sub) disposePreview();
  if (!preview) preview = { sub, api: createSubPreview(sub) };
  const pv = document.createElement('div'); pv.className = 'wd-prev'; pv.appendChild(preview.api.el); body.appendChild(pv);
  syncPreview();
  const note = document.createElement('p'); note.className = 'muted'; note.textContent = t('logbook level {n} · looks only, no effect on performance', { n: lv }); body.appendChild(note);
  for (const slot of SLOTS) {
    const h = document.createElement('h3'); h.textContent = t(SLOT_NAMES[slot]); body.appendChild(h);
    if (slot === 'lamp' && !game.fleet.has('lamp', sub)) { const n = document.createElement('div'); n.className = 'muted'; n.textContent = t('Headlights are not fitted yet (Equipment tab). Colours show once they are.'); body.appendChild(n); }
    const grid = document.createElement('div'); grid.className = 'wd-grid';
    const cur = chosen(slot, sub);
    for (const it of itemsFor(slot, sub)) {
      const st = statusOf(slot, sub, it), card = document.createElement('div'); card.className = 'wd-card' + (it === cur ? ' on' : '') + (st === 'locked' ? ' lock' : '');
      const sw = document.createElement('div'); sw.className = 'wd-sw';
      if (slot === 'paint') sw.innerHTML = [it.base, it.trim ?? it.base, it.accent].map((c) => `<i style="background:${hex(c)}"></i>`).join('');
      else sw.innerHTML = it.color == null ? `<i class="def"></i>` : `<i style="background:${hex(it.color)}"></i>`;
      const nm = document.createElement('div'); nm.className = 'wd-name'; nm.textContent = t(it.name);
      const act = document.createElement('button');
      if (it === cur) { act.textContent = t('Fitted'); act.disabled = true; }
      else if (st === 'free' || st === 'owned') { act.textContent = t('Fit'); act.addEventListener('click', () => { equip(slot, sub, it); rerender(); }); }
      else if (st === 'buy') { const p = priceFor(sub, it.cost); act.textContent = `◎ ${fmt(p)}`; act.classList.add('primary'); act.disabled = wallet.n < p; act.addEventListener('click', () => buy(slot, sub, it, rerender)); }
      else { act.textContent = t('Level {n}', { n: it.level }); act.disabled = true; }
      card.append(sw, nm, act); grid.appendChild(card);
    }
    body.appendChild(grid);
  }
}

export const wardrobe = { apply, renderSkins, disposePreview, statusOf, chosen, buy, equip, get owned() { return owned; }, get sel() { return sel; } };

export default {
  name: 'wardrobe',
  init(g) {
    game = g; wallet = g.wallet; g.wardrobe = wardrobe; window.__wardrobe = wardrobe;
    addStyle(`.wd-prev{position:sticky;top:var(--sp-tabs-h,0px);z-index:2;padding:6px 0;background:#031420}
.wd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}.wd-card{background:#ffffff0d;border:1px solid transparent;border-radius:14px;padding:10px;display:flex;flex-direction:column;gap:6px}
.wd-card.on{border-color:#ffd21f88;background:#ffd21f12}.wd-card.lock{opacity:.55}.wd-name{font-size:13px}.wd-card button{padding:8px 10px;font-size:13px;min-height:38px}
.wd-sw{display:flex;gap:4px}.wd-sw i{width:22px;height:22px;border-radius:50%;border:1px solid #ffffff55;display:block}.wd-sw i.def{background:conic-gradient(#c9d2da,#8a95a0,#dfe6ec,#8a95a0,#c9d2da)}`);
    g.bus.on('swap', () => apply());
    apply();
  },
};
