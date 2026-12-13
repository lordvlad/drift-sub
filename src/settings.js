/**
 * Debug settings registry (the hidden debug menu, features/debug-menu.jsx). Developer feature: nothing here is player-facing.
 *
 * A module that has a hard-coded number worth tuning registers it at import time and reads the value from its own cached copy:
 *
 *   import { registerSetting } from './settings.js';
 *   let thrustK = 1;
 *   registerSetting({ id: 'sub.thrust', group: 'Sub', label: 'Thrust multiplier (x)', type: 'number', min: 0.1, max: 10, step: 0.1, value: 1,
 *     apply: (v) => { thrustK = v; } });
 *
 * `value` is the DEFAULT, which must equal the behaviour the game had before the setting existed (multiplier 1, 0 = "off" ...), so a game
 * that never opened the menu is bit-identical. `apply(v, id)` runs when the value changes and once at registration when a stored value
 * differs from the default; it must only write to module-level caches (no lookups in hot loops). Every change also emits
 * bus.emit('setting', id) for listeners that need more than a cached number (rebuild terrain, refresh the HUD ...).
 *
 * Types: 'number' (min / max / step, optional `unit` text, `toggle: true` adds an on/off box: off = 0, on = the default),
 * 'bool', 'select' (`options`: ['a', 'b'] or [{ value, label }]) and 'action' (a button, `run()`; never stored).
 * `sync: () => value` (optional) reads the live value from the game for things that can also be changed elsewhere (the time and wave buttons); the menu calls
 * syncSettings() when it opens. `transient: true` keeps a value out of storage, the changed-note and the JSON export (a select that only triggers something: teleport).
 * Values persist in localStorage 'drift-debug' as { id: value } for the ones that differ from the default; values of ids that are not
 * registered (yet) are kept untouched.
 */
import { bus } from './bus.js';

const KEY = 'drift-debug';
/** menu order of the groups; unknown groups follow in registration order */
export const GROUP_ORDER = ['Spawning', 'Species', 'Places', 'Sub', 'World', 'Economy', 'Audio', 'Misc'];

let stored = {};
try { const j = JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(KEY)) || 'null'); if (j && typeof j === 'object' && !Array.isArray(j)) stored = j; } catch {}
const save = () => { try { if (typeof localStorage === 'undefined') return; if (Object.keys(stored).length) localStorage.setItem(KEY, JSON.stringify(stored)); else localStorage.removeItem(KEY); } catch {} };

/** { [group]: { [id]: def } }: the live definitions (def.value is the current value, def.default the default) */
export const settings = {};
const byId = new Map();

const optValue = (o) => (o !== null && typeof o === 'object' ? o.value : o);
/** coerce a raw value to the setting's type; undefined when it does not fit */
function coerce(def, v) {
  if (def.type === 'number') { v = +v; if (!Number.isFinite(v)) return undefined; return Math.min(def.max ?? Infinity, Math.max(def.min ?? -Infinity, v)); }
  if (def.type === 'bool') return typeof v === 'boolean' ? v : undefined;
  if (def.type === 'select') return (def.options || []).some((o) => optValue(o) === v) ? v : undefined;
  return undefined;
}

/** register (or replace, same id) a setting; returns its definition */
export function registerSetting(def) {
  const d = { type: 'number', step: 1, ...def };
  if (!d.id || !d.group) throw new Error('registerSetting: id and group are required');
  d.default = d.value;
  const old = byId.get(d.id); if (old) delete settings[old.group][old.id];
  d.value = d.default;
  if (d.type !== 'action' && !d.transient && Object.prototype.hasOwnProperty.call(stored, d.id)) {
    const v = coerce(d, stored[d.id]);
    if (v !== undefined && v !== d.default) d.value = v; else { delete stored[d.id]; save(); }
  }
  byId.set(d.id, d); (settings[d.group] ||= {})[d.id] = d;
  if (d.value !== d.default && d.apply) d.apply(d.value, d.id);
  return d;
}

export const getSetting = (id) => { const d = byId.get(id); return d ? d.value : undefined; };
export const getDef = (id) => byId.get(id);

/** set a value (clamped / validated); persists, applies, emits 'setting'. Returns the stored value, or undefined when the id is unknown or the value does not fit. */
export function setSetting(id, v) {
  const d = byId.get(id); if (!d || d.type === 'action') return undefined;
  v = coerce(d, v); if (v === undefined) return undefined;
  if (v === d.value) return v;
  d.value = v;
  if (!d.transient) { if (v === d.default) delete stored[id]; else stored[id] = v; save(); }
  if (d.apply) d.apply(v, id);
  bus.emit('setting', id);
  return v;
}
/** show the live game value of every setting that has a `sync` reader (called when the menu opens). Nothing is stored or applied: only the menu's own changes persist. */
export function syncSettings() { for (const d of byId.values()) if (d.sync) { const v = coerce(d, d.sync()); if (v !== undefined && v !== d.value) { d.value = v; bus.emit('setting', d.id); } } }
export const resetSetting = (id) => { const d = byId.get(id); return d && d.type !== 'action' ? setSetting(id, d.default) : undefined; };
/** every setting back to its default (one 'setting' event each) */
export function resetAll() { for (const d of byId.values()) if (d.type !== 'action') setSetting(d.id, d.default); for (const k of Object.keys(stored)) if (!byId.has(k)) delete stored[k]; save(); }

/** the settings whose value differs from the default (transient ones are never counted) */
export const changedSettings = () => [...byId.values()].filter((d) => d.type !== 'action' && !d.transient && d.value !== d.default);
/** { id: value } of the changed settings, for pasting into a bug report or a test */
export const settingsJSON = () => Object.fromEntries(changedSettings().map((d) => [d.id, d.value]));
/** [[group, [def, ...]], ...] in menu order */
export function listGroups() {
  const names = Object.keys(settings).filter((g) => Object.keys(settings[g]).length);
  const rank = (g) => { const i = GROUP_ORDER.indexOf(g); return i < 0 ? GROUP_ORDER.length : i; };
  return names.map((g, i) => [g, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([g]) => [g, Object.values(settings[g])]);
}
