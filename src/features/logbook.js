/**
 * Submarine logbook: per-sub distance, dives, time submerged and snapshots; slow levels 1..10 that unlock tiny handling
 * tweaks (never more than +15% per stat) and cosmetics (see cosmetics.js). Persisted in localStorage 'drift-logbook'.
 * The UI is the Logbook tab of the Submarine panel (logbook-view.jsx: LogbookView).
 */
import { t } from '../i18n.js';
import { SUBS } from '../fleet.js';
import { atLevel } from './cosmetics.js';
import { wrap } from '../world-size.js';

const KEY = 'drift-logbook';
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const MAX_LEVEL = 10;

/** cumulative points needed for level 2..10 (a few hundred points per hour of play: level 10 takes many hours) */
const LEVEL_AT = [0, 0, 30, 80, 160, 280, 440, 650, 920, 1250, 1650];
/** handling tweaks gained at a level, in percent per stat. Sum per stat stays under +15%. */
export const TWEAKS = {
  2: { turn: 3 }, 3: { repair: 4 }, 4: { bump: 4 }, 5: { thrust: 3 }, 6: { turn: 4 }, 7: { bump: 4, repair: 4 },
  8: { thrust: 4 }, 9: { turn: 5, repair: 5 }, 10: { bump: 4, thrust: 4 },
};
const TWEAK_TEXT = { turn: (p) => t('Tighter turning +{p}%', { p }), thrust: (p) => t('Thrust efficiency +{p}%', { p }), bump: (p) => t('Softer hull bumps −{p}% damage', { p }), repair: (p) => t('Self-repair +{p}% faster', { p }) };
/** [buyable text, unlocked text] per cosmetic slot (English templates are the translation keys) */
const SLOT_TEXT = {
  paint: ['{item} paint scheme can be bought in the Skins tab', '{item} paint scheme unlocked'],
  lamp: ['{item} headlight beam can be bought in the Skins tab', '{item} headlight beam unlocked'],
  prop: ['{item} propeller blades can be bought in the Skins tab', '{item} propeller blades unlocked'],
};

const blank = () => ({ dist: 0, time: 0, dives: 0, d30: 0, d60: 0, d90: 0, maxDepth: 0, shots: 0, lvl: 1, leaps: 0, maxLeap: 0, isl: [], around: 0 });   // leaps: water exits that ended in a splash, maxLeap: highest apex over the waves (m), isl: islands seen, around: Date.now() of the sub's trip round the world (circ.js), 0 = not yet
let data = {};
try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j && typeof j === 'object') for (const s of Object.keys(SUBS)) if (j[s]) { data[s] = { ...blank(), ...j[s] }; if (!Array.isArray(data[s].isl)) data[s].isl = []; } } catch {}
/** island place types (field.featuresNear) that count as "islands seen": one entry per island in a sub's `isl` list (feature id, else type:x:z) once the sub has been within ISLAND_SEEN m of it */
const ISLAND_TYPES = new Set(['islet', 'volisland', 'cay', 'mangrove']), ISLAND_SEEN = 150, ISLAND_MAX = 500;
const rec = (sub) => data[sub] ||= blank();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {} };

/** weighted combination of everything the log tracks */
export function points(sub) {
  const s = rec(sub);
  return s.dist / 1000 * 6 + s.time / 60 + s.shots * 0.8 + Math.min(s.maxDepth, 100) * 0.5 + s.dives * 0.5 + s.d30 * 4 + s.d60 * 8 + s.d90 * 12;
}
export function levelOf(sub) {
  const p = points(sub); let l = 1;
  while (l < MAX_LEVEL && p >= LEVEL_AT[l + 1]) l++;
  return l;
}
/** { level, points, frac (0..1 progress towards the next level), next (points needed, null at max) } */
export function info(sub) {
  const p = points(sub), l = levelOf(sub);
  return { level: l, points: p, next: l >= MAX_LEVEL ? null : LEVEL_AT[l + 1], frac: l >= MAX_LEVEL ? 1 : clamp((p - LEVEL_AT[l]) / (LEVEL_AT[l + 1] - LEVEL_AT[l]), 0, 1) };
}
export const stats = (sub) => ({ ...rec(sub) });
/** multipliers for Sub.tweaks at the given level */
export function tweaksFor(level) {
  const sum = { turn: 0, thrust: 0, bump: 0, repair: 0 };
  for (let l = 2; l <= level; l++) for (const [k, p] of Object.entries(TWEAKS[l] || {})) sum[k] += p;
  return { turn: 1 + sum.turn / 100, thrust: 1 + sum.thrust / 100, bump: 1 - sum.bump / 100, repair: 1 + sum.repair / 100 };
}
/** human-readable list of what a level gives for a sub: [text] */
export function unlocksAt(sub, level) {
  const out = [];
  for (const [k, p] of Object.entries(TWEAKS[level] || {})) out.push(TWEAK_TEXT[k](p));
  for (const { slot, item } of atLevel(sub, level)) out.push(t(SLOT_TEXT[slot][item.cost ? 0 : 1], { item: t(item.name) }));
  return out;
}

let game, lastPos = null, lastSub = null, ex = null, saveT = 0, checkT = 0;
const started = () => document.getElementById('intro')?.classList.contains('gone');
const newExcursion = () => ({ max: 0, d30: false, d60: false, d90: false, counted: false });

function applyTweaks() {
  if (!game) return;
  const t = tweaksFor(levelOf(game.fleet.active));
  Object.assign(game.sub.tweaks, t);
}

/** announce level changes of the active sub (also called after loading to sync the stored level silently) */
function checkLevel(announce = true) {
  const id = game.fleet.active, s = rec(id), l = levelOf(id);
  if (l === s.lvl) return;
  const up = l > s.lvl, from = s.lvl; s.lvl = l; applyTweaks(); save();
  if (up && announce) {
    const extra = []; for (let k = from + 1; k <= l; k++) for (const u of atLevel(id, k)) if (!u.item.cost) extra.push(t(u.slot === 'paint' ? '{item} paint' : u.slot === 'lamp' ? '{item} beam' : '{item} blades', { item: t(u.item.name) }));
    game.say(extra.length ? t('logbook: {sub} level {level} · {items} unlocked', { sub: SUBS[id].name, level: l, items: extra.join(', ') }) : t('logbook: {sub} level {level}', { sub: SUBS[id].name, level: l }), 4200);
  }
}

/** islands within ISLAND_SEEN m of the sub join the sub's `isl` list (field.featuresNear is cached per block: one call a second is cheap; builds without islands return none) */
function seeIslands(s, p, g) {
  if (!g.field || !g.field.featuresNear || s.isl.length >= ISLAND_MAX) return;
  let added = false;
  for (const f of g.field.featuresNear(p.x, p.z, ISLAND_SEEN) || []) {
    if (!ISLAND_TYPES.has(f.type)) continue;
    const k = f.id ?? `${f.type}:${Math.round(wrap(f.x))}:${Math.round(wrap(f.z))}`;   // canonical place: the same island in every lap
    if (!s.isl.includes(k)) { s.isl.push(k); added = true; }
  }
  if (added) save();
}

/** advance the logbook (called every frame by the game loop; exported for tests) */
function track(dt, g = game) {
  const sub = g.sub, id = g.fleet.active;
  if (id !== lastSub) { lastSub = id; lastPos = null; ex = newExcursion(); applyTweaks(); }
  if (!started()) { lastPos = null; return; }
  const s = rec(id), p = sub.pos;
  if (lastPos) { const d = Math.hypot(p.x - lastPos.x, p.y - lastPos.y, p.z - lastPos.z); if (d < 30) s.dist += d; lastPos.set(p.x, p.y, p.z); }
  else lastPos = p.clone();
  const depth = -p.y;
  if (depth > 3) s.time += dt;
  s.maxDepth = Math.max(s.maxDepth, depth);
  // a dive is one excursion below 10 m; each of 30 / 60 / 90 m is counted once per excursion; surfacing (< 8 m) ends it
  if (depth > ex.max) ex.max = depth;
  if (depth > 10 && !ex.counted) { ex.counted = true; s.dives++; }
  for (const m of [30, 60, 90]) if (depth >= m && !ex['d' + m]) { ex['d' + m] = true; s['d' + m]++; }
  if (depth < 8 && ex.counted) ex = newExcursion();
  checkT += dt; saveT += dt;
  if (checkT > 1) { checkT = 0; checkLevel(); seeIslands(s, p, g); }
  if (saveT > 5) { saveT = 0; save(); }
}

/** the active sub sailed once round the world (src/circ.js): one entry, the first time only */
function around(sub) { const s = rec(sub); if (!s.around) { s.around = Date.now(); save(); } }

export const logbook = { stats, info, levelOf, points, tweaksFor, unlocksAt, track, around, get data() { return data; }, save };

export default {
  name: 'logbook',
  init(g) {
    game = g; g.logbook = logbook; window.__logbook = logbook;
    lastSub = g.fleet.active; ex = newExcursion();
    g.bus.on('snapshot', () => { rec(g.fleet.active).shots++; });
    g.bus.on('leap', (e) => { const s = rec(g.fleet.active); s.leaps++; s.maxLeap = Math.max(s.maxLeap, +(e && e.height) || 0); save(); });   // an airborne arc ended (sub.js): height = apex above the waterline
    g.bus.on('swap', () => { applyTweaks(); });
    checkLevel(false); applyTweaks();
    addEventListener('pagehide', save); addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  },
  update(dt, g) { track(dt, g); },
};
