/**
 * Skins (wardrobe logic): paint schemes, headlight beam colours and propeller blades per submarine (cosmetic only, zero stat effect).
 * Some items unlock with the sub's logbook level; most are bought with pearls (wallet.spend). Persisted in localStorage 'drift-wardrobe'.
 * The UI is the Skins tab of the Submarine panel (wardrobe-view.jsx: SkinsView); choices for the active sub apply to the in-game
 * model at once, choices for any other owned sub are stored and applied when it becomes active. Every change emits bus 'wardrobe'.
 */
import { t, locale, nameOf } from '../i18n.js';
import { bus } from '../bus.js';
import { SUBS } from '../fleet.js';
import { levelOf } from './logbook.js';
import { itemsFor, isDefault, priceFor, DECALS, DECAL_MOUNTS, PAINTS } from './cosmetics.js';
import { festiveSeason } from './season.js';
import { BESTIARY } from '../species.js';

const KEY = 'drift-wardrobe';
const fmt = (n) => n.toLocaleString(locale());
const hex = (c) => '#' + (c ?? 0).toString(16).padStart(6, '0');

let owned = {}, sel = {};   // owned[sub] = ['paint:mint', 'decal:star', ...]; sel[sub] = { paint, lamp, prop, decals: { mountId: decalId } } (item ids)
try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j) { owned = j.owned || {}; sel = j.sel || {}; } } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ owned, sel })); } catch {} };

let game, wallet;
const find = (slot, sub, id) => itemsFor(slot, sub).find((i) => i.id === id);
const keyOf = (slot, it) => slot + ':' + it.id;

// ---- decals: bought once per sub ('shape'), bought only in the festive season ('festive'; kept all year once bought), unlocked by logbook level ('rank') or by three stars on an animal's page ('trophy') ----
const dkey = (it) => 'decal:' + it.id;
const stars = (species) => (game && game.bestiary && game.bestiary.found && game.bestiary.found[species] && game.bestiary.found[species].stars) || 0;
const speciesName = (id) => nameOf('fauna', id, (BESTIARY.find((b) => b.id === id) || {}).name || id);
function decalStatus(sub, it) {
  if (it.group === 'none') return 'free';
  if (it.group === 'trophy') return stars(it.species) >= 3 ? 'free' : 'locked';
  if (it.group === 'rank') return levelOf(sub) >= it.level ? 'free' : 'locked';
  const has = (owned[sub] || []).includes(dkey(it));
  return has ? 'owned' : it.group === 'festive' && !festiveSeason().on ? 'off' : 'buy';
}
const decalUsable = (sub, it) => { const s = decalStatus(sub, it); return s === 'free' || s === 'owned'; };
const decalChosen = (sub, mount) => { const id = ((sel[sub] || {}).decals || {})[mount], it = DECALS.find((d) => d.id === id); return it && decalUsable(sub, it) ? it : DECALS[0]; };
/** the colours decals are inked with: the chosen paint scheme's accent (fg) and trim (bg); `base` is the hull colour (ballast-tank mounts ink with it) */
function decalColors(sub, paint) {
  const p = paint || chosen('paint', sub), def = (PAINTS[sub] || [])[0] || {}, c = isDefault(p) ? def : p, base = c.base ?? 0x888888;
  const shade = (h, k) => { const r = (h >> 16) & 255, g = (h >> 8) & 255, b = h & 255; return ((r * k) << 16 | (g * k) << 8 | (b * k)) & 0xffffff; };
  const lum = (h) => (0.2126 * ((h >> 16) & 255) + 0.7152 * ((h >> 8) & 255) + 0.0722 * (h & 255)) / 255;
  // ink must stand out from the hull: when the paint's accent / trim is too close to the hull colour, fall back to a dark or light ink
  const dark = lum(base) > 0.5, away = (h) => (Math.abs(lum(h) - lum(base)) >= 0.28 ? h : dark ? 0x10202c : 0xf4fbff);
  const fg = away(c.accent ?? 0xffffff), bg = c.trim != null && Math.abs(lum(c.trim) - lum(fg)) > 0.15 ? c.trim : dark ? 0x1a3346 : shade(base, 0.45);
  return { fg: hex(fg), bg: hex(bg), hi: '#f4fbff', base: hex(base) };
}
const decalColorsFor = (sub, paint) => decalColors(sub, paint);
function decalsOf(sub, ov = {}, ovMount = null, inks = null) {
  const out = {};
  for (const m of DECAL_MOUNTS[sub] || []) { const it = ovMount === m && ov.decal ? ov.decal : decalChosen(sub, m); if (it.group !== 'none') out[m] = { art: it, colors: inks || decalColors(sub) }; }
  return out;
}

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
function paintOf(sub, ov = {}) {
  const p = ov.paint || chosen('paint', sub), l = ov.lamp || chosen('lamp', sub), pr = ov.prop || chosen('prop', sub), pc = isDefault(p) ? {} : p;
  return { base: pc.base, trim: pc.trim, accent: pc.accent, lamp: l.color, prop: pr.color };
}
/** push the active sub's chosen cosmetics into its 3D model */
function apply() {
  const m = game.subModel; if (!m || !m.setPaint) return;
  m.setPaint(paintOf(game.fleet.active));
  if (m.setDecals) m.setDecals(decalsOf(game.fleet.active));
}
/** the live preview's view of a sub: model paint, decals and headlight lamps (SkinsView pushes this into its 3D preview) */
/** ov: an item being looked at before it is bought / applied ({ paint | lamp | prop | decal, mount }): shown on the model without changing the choice */
function previewOf(sub, ov = {}) {
  const paint = paintOf(sub, ov), lampOn = game.fleet.has('lamp', sub) || !!ov.lamp;
  return { paint, decals: decalsOf(sub, ov, ov.mount, ov.paint ? decalColorsFor(sub, ov.paint) : null), lamps: lampOn ? 1 : 0, wide: game.fleet.has('lamp2', sub) };   // wide: Headlight Mk II cones
}

function equip(slot, sub, it) { (sel[sub] ||= {})[slot] = it.id; save(); if (sub === game.fleet.active) apply(); bus.emit('wardrobe'); }

function equipDecal(sub, mount, it) { const s = (sel[sub] ||= {}); (s.decals ||= {})[mount] = it.id; save(); if (sub === game.fleet.active) apply(); bus.emit('wardrobe'); }
function buyDecal(sub, mount, it) {
  if (decalStatus(sub, it) !== 'buy') return;   // festive decals are only on sale in season
  const price = priceFor(sub, it.cost);
  if (!wallet.spend(price)) { game.toast('not enough pearls'); return; }
  (owned[sub] ||= []).push(dkey(it)); save(); bus.emit('wardrobe');   // bought, not fitted: "Apply" is the next tap
  game.toast(t('{item} bought · ◎ {price}', { item: t(it.name), price: fmt(price) }));
}

function buy(slot, sub, it) {
  const price = priceFor(sub, it.cost);
  if (!wallet.spend(price)) { game.toast('not enough pearls'); return; }
  (owned[sub] ||= []).push(keyOf(slot, it)); save(); bus.emit('wardrobe');   // bought, not fitted: "Apply" is the next tap
  game.toast(t('{item} bought · ◎ {price}', { item: t(it.name), price: fmt(price) }));
}

export const wardrobe = {
  apply, previewOf, statusOf, chosen, buy, buyDecal, equip, equipDecal, decalsOf, decalStatus, decalChosen, decalColors, speciesName, paintOf,
  get owned() { return owned; }, get sel() { return sel; }, get wallet() { return wallet; }, get game() { return game; },
};

export default {
  name: 'wardrobe',
  init(g) {
    game = g; wallet = g.wallet; g.wardrobe = wardrobe; window.__wardrobe = wardrobe;
    // the Skins UI (styles and all) lives in wardrobe-view.jsx
    g.bus.on('swap', () => apply());
    apply();
  },
};
