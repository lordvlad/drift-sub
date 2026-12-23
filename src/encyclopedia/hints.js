/**
 * The hint shop of locked Encyclopedia pages (fauna, flora, terrain, wrecks): three tiers of plain-text hints a player can buy with pearls.
 *   tier 1  where it lives (depth range and habitat / biome; for species of the cold or the warm seas only, a climate phrase from their climate row: "Lives in cold polar seas, in the northern hemisphere.")
 *   tier 2  when and how (rarity, group size, time of day or behaviour; for plants, landforms and wrecks what to look for)
 *   tier 3  a nudge to the closest known place type, with a narrowed depth band
 * The texts come from the species / page data already in the game (depth, rare, habitat, cls, facts, the clade of src/data/clades.js);
 * nothing else is looked up. Prices scale with what the page is worth (pageValue) and rise per tier. What was bought is kept per page in
 * localStorage `drift-enc-hints` = { 'kind:id': tiers bought (1..3) }; the texts are built again from the data in the active language.
 * Pearls are paid from the wallet (enc.hooks.wallet, set by the Encyclopedia) and never go below zero; messages go through enc.hooks.toast.
 */
import { t } from '../i18n.js';
import { bus } from '../bus.js';
import { enc } from './api.js';
import { cladeOf } from '../data/clades.js';
import { climateRow } from '../climate.js';

const KEY = 'drift-enc-hints';
export const TIERS = 3;
/** share of the page's value each tier costs, and the cheapest price of it */
const SHARE = [0.03, 0.07, 0.14], FLOOR = [5, 12, 25];
export const TIER_TITLES = ['Where it lives', 'When and how', 'A nudge'];

let store = null;
const load = () => { if (!store) { try { store = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { store = {}; } } return store; };
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); return true; } catch { return false; } };

const keyOf = (kind, id) => kind + ':' + id;
/** how many tiers of this page's hints are bought (0..3) */
export const tiersBought = (kind, id) => Math.min(TIERS, Math.max(0, Math.floor(Number(load()[keyOf(kind, id)]) || 0)));

// ---------------- prices ----------------
const fact = (e, label) => { const f = (e.facts || []).find(([k]) => k === label); return f ? f[1] : ''; };
/** value of fact `label` of an entry in the active language: the localized page's fact when its list lines up with the English one, else the English value through t() */
function localFact(e, p, label) {
  const i = (e.facts || []).findIndex(([k]) => k === label);
  if (i < 0) return '';
  return p.facts.length === e.facts.length ? p.facts[i][1] : t(e.facts[i][1]);
}
const midBand = (a, b) => { const lo = Math.round(a + (b - a) * 0.25), hi = Math.round(a + (b - a) * 0.65); return [lo, Math.max(hi, Math.min(b, lo + 3))]; };

/**
 * What a page is worth in pearls, from the same numbers the research grants use. Animals: the three stars' grants (species value, at least 27)
 * and a rare bonus. Plants, landforms and wrecks have no sale value: base by kind, plus their depth; rare landforms cost more, a sunken city most.
 */
export function pageValue(kind, e) {
  if (kind === 'fauna') return Math.max(e.value || 0, 27) * 10.5 * (e.rare ? 1.3 : 1);
  const deep = Array.isArray(e.depth) ? e.depth[1] : 40;
  if (kind === 'flora') return 260 + 2 * deep;
  if (kind === 'wrecks') return 1200 + 6 * deep;
  const rarity = fact(e, 'Rarity');
  return (350 + 4 * deep) * (rarity === 'Super rare' ? 6 : rarity === 'Rare' ? 1.6 : 1);
}
const nice = (x) => (x < 20 ? Math.round(x) : x < 200 ? Math.round(x / 5) * 5 : Math.round(x / 10) * 10);
/** pearl price of hint `tier` (1..3) of a page */
export const priceOf = (kind, e, tier) => Math.max(FLOOR[tier - 1], nice(pageValue(kind, e) * SHARE[tier - 1]));

// ---------------- texts ----------------
/** the part of the day a species is clearly busiest in (its `act` table, activity by daylight phase), as a sentence; '' when it has none or no part stands out */
function activeTime(s) {
  const a = s.act; if (!a) return '';
  const at = (...ph) => ph.reduce((n, p) => n + (a[p] ?? 1), 0) / ph.length;
  const parts = [[at('morning', 'day'), 'Most active by day.'], [at('dawn', 'evening'), 'Most active at dusk and dawn.'], [at('night'), 'Most active at night.']].sort((x, y) => y[0] - x[0]);
  return parts[0][0] > parts[1][0] * 1.12 ? parts[0][1] : '';
}
const range = (v) => (Array.isArray(v) && v.length === 2 && v[0] > 0 && v[1] >= v[0] ? v : null);
const sentence = (...s) => s.filter(Boolean).join(' ');

/**
 * The climate phrase of a species whose climate row (src/climate.js, data/climates.js: affinities [polar, temperate, subtropical, tropical] and hemisphere) is restricted to the cold or the warm
 * seas: 'Lives in cold polar seas.', 'Lives in cool seas, in the northern hemisphere.', 'Lives in warm tropical seas.'. A wide row (anything else) gets none. Built from translated parts so each
 * language orders the words its own way.
 */
function climateText(s) {
  const r = climateRow(s); if (!r) return '';
  const [po, te, su, tr] = r.a;
  let sea = '';
  if (Math.max(po, te) >= 0.5 && su + tr <= 0.3) sea = po >= 0.5 && te < 0.5 ? t('cold polar seas') : t('cool seas');
  else if (Math.max(su, tr) >= 0.5 && po + te <= 0.3) sea = tr >= 0.5 ? t('warm tropical seas') : t('warm seas');
  if (!sea) return '';
  return r.h ? t('Lives in {sea}, {hemi}.', { sea, hemi: t(r.h > 0 ? 'in the northern hemisphere' : 'in the southern hemisphere') }) : t('Lives in {sea}.', { sea });
}

function faunaTexts(s) {
  const c = cladeOf(s), deep = s.max >= 100;
  const where = deep ? t('in the dark, deep water') : s.habitat === 'reef' ? t('around coral reefs') : s.habitat === 'open' ? t('in open water') : t(s.where || c.where);
  const [lo, hi] = midBand(s.min, s.max);
  const size = range(s.pod) || range(s.party) || range(s.count);
  const rarity = s.rare ? t('Rare, so be patient: most dives pass without one.') : (s.weight || 0) >= 2.5 ? t('Quite common.') : t('Not rare, but not everywhere either.');
  const group = size ? t('Seen in groups of {a} to {b}.', { a: size[0], b: size[1] }) : s.cls === 'school' ? t('Often seen in schools.') : '';
  const time = activeTime(s) ? t(activeTime(s))
    : s.glow ? t('It glows, so it is easiest to see after dusk.') : s.min >= 30 ? t('It is dark where it lives: switch your lamps on.') : t('Daylight helps you see it.');
  const near = s.habitat === 'reef' ? t('near big reefs') : s.habitat === 'open' ? t('in open water over the shelf') : t(s.look || c.near);
  if (s.zone) {   // surface species (birds, flying fish): no depth band, a zone instead
    return [
      sentence(t('Found {where}.', { where: t(s.where || c.where) }), climateText(s)),
      sentence(rarity, group, time, (s.how || c.how) ? t(s.how || c.how) : ''),
      t('Look {near}.', { near: t(s.look || c.near) }),
    ];
  }
  return [
    sentence(t('Lives between {a} and {b} m, {where}.', { a: s.min, b: s.max, where }), climateText(s)),
    sentence(rarity, group, time, (s.how || c.how) ? t(s.how || c.how) : ''),
    t('Look {near}, between {a} and {b} m.', { near, a: lo, b: hi }),
  ];
}

const FLORA_PLACE = [
  [/grass|meadow/, 'on sandy seabed, in meadows', 'over sandy seagrass meadows'],
  [/kelp|algae|sargassum|weed/, 'on rocks and in weedy water', 'on rocky, weedy seabed'],
  [/tube-worm|microbial|vent/, 'around hot vents', 'near hot vents'],
];
function floraTexts(e, p) {
  const [a, b] = e.depth, [lo, hi] = midBand(a, b), hit = FLORA_PLACE.find(([re]) => re.test(e.id));
  const find = (label) => localFact(e, p, label);
  const shape = find('Shape'), group = find('Group');
  return [
    t('Grows between {a} and {b} m, {where}.', { a, b, where: t(hit ? hit[1] : 'on reefs') }),
    sentence(shape || group ? t('Look for: {shape}.', { shape: shape ? shape + (group ? ' (' + group + ')' : '') : group }) : '', b > 40 ? t('It can grow deep, where it is dark: switch your lamps on.') : t('Daylight helps you see it.')),
    t('Look {near}, between {a} and {b} m.', { near: t(hit ? hit[2] : 'near big reefs'), a: lo, b: hi }),
  ];
}

const TERRAIN_PLACE = { Landforms: 'amid the landforms of the seabed', Volcanic: 'near volcanic features', 'Caves & arches': 'in caves and arches', Reefs: 'on and around reefs', Areas: 'in open areas of the sea', Ruins: 'on the seabed, among ruins' };
function terrainTexts(e, p) {
  const [a, b] = e.depth, [lo, hi] = midBand(a, b);
  const find = (label) => localFact(e, p, label);
  const rarity = fact(e, 'Rarity'), hazard = fact(e, 'Hazard'), who = find('Found by');
  if (e.group === 'Islands') {   // islands have no depth band to speak of: they stand out of the water
    return [
      t('The seabed rises here and breaks the surface of the sea.'),
      sentence(rarity === 'Super rare' ? t('Super rare.') : rarity === 'Rare' ? t('Rare.') : t('Not rare.'), hazard && hazard !== 'none' ? t('Watch out for: {hazard}.', { hazard: find('Hazard') }) : ''),
      who ? t('Come up to the waterline and look around. Found by: {who}.', { who }) : t('Come up to the waterline and look around.'),
    ];
  }
  if (e.group === 'Polar') {   // ice floats: no seabed, no depth band to look in
    return [
      t('Floats at the surface of the polar sea, where the water is freezing cold.'),
      sentence(rarity === 'Super rare' ? t('Super rare.') : rarity === 'Rare' ? t('Rare.') : t('Not rare.'), hazard && hazard !== 'none' ? t('Watch out for: {hazard}.', { hazard: find('Hazard') }) : ''),
      who ? t('Look at the surface and just below it. Found by: {who}.', { who }) : t('Look at the surface and just below it.'),
    ];
  }
  return [
    t('Lies between {a} and {b} m, {where}.', { a, b, where: t(TERRAIN_PLACE[e.group] || 'on the seabed') }),
    sentence(rarity === 'Super rare' ? t('Super rare.') : rarity === 'Rare' ? t('Rare.') : t('Not rare.'), hazard && hazard !== 'none' ? t('Watch out for: {hazard}.', { hazard: find('Hazard') }) : ''),
    e.group === 'Ruins' ? t('Look between {a} and {b} m. Follow a trail of scattered ruin pieces.', { a: lo, b: hi })
      : who ? t('Look between {a} and {b} m. Found by: {who}.', { a: lo, b: hi, who }) : t('Look between {a} and {b} m.', { a: lo, b: hi }),
  ];
}

function wreckTexts(e, p) {
  const [a, b] = e.depth, [lo, hi] = midBand(a, b);
  return [
    t('Lies between {a} and {b} m, on the seabed.', { a, b }),
    sentence(p.sci ? t('Look for: {what}.', { what: p.sci }) : '', t('A faint brass bell marks a wreck like this one.')),
    t('Cruise the seabed between {a} and {b} m and listen for the bell.', { a: lo, b: hi }),
  ];
}

/** the three hint texts of a page in the active language (null when the page has nothing to hint at). kind: 'fauna' | section id; e = species (fauna) or section entry; p = pageOf() result (localized facts, sci) */
export function hintTexts(kind, e, p) {
  if (kind === 'fauna') return faunaTexts(e);
  if (!Array.isArray(e.depth)) return null;   // a section without depth data (registered by a plug-in) has no hints
  if (kind === 'flora') return floraTexts(e, p);
  if (kind === 'wrecks') return wreckTexts(e, p);
  return terrainTexts(e, p);
}

// ---------------- buying ----------------
/** buy the next tier of a page's hints: { ok, price } (nothing is taken when the wallet is missing, short of pearls, or all tiers are owned) */
export function buyHint(kind, e) {
  const have = tiersBought(kind, e.id), wallet = enc.hooks.wallet;
  if (have >= TIERS || !wallet) return { ok: false, price: 0 };
  const price = priceOf(kind, e, have + 1);
  if (!(wallet.n >= price) || !wallet.spend(price)) return { ok: false, price };
  load()[keyOf(kind, e.id)] = have + 1;
  save();
  if (enc.hooks.toast) enc.hooks.toast(t('Hint bought \u00b7 \u25CE{n}', { n: price }));
  bus.emit('encyclopedia');
  return { ok: true, price };
}
