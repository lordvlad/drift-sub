/**
 * The fleet: submarine types, the equipment catalogue, and what the player owns (persisted on this device).
 * Items are bought per submarine and never transfer; each sub also keeps its own hull damage.
 */
import { registerSetting } from './settings.js';
const KEY = 'drift-fleet';

/** debug settings (src/settings.js), applied in stats(): the Debug menu re-emits the fleet change when one changes (features/debug.js). top: full-power top speed in m/s, 0 = the sub's own */
const DBG = { thrust: 1, turn: 1, noise: 1, depth: 0, top: 0 };
const dbg = (id, label, o) => registerSetting({ id: 'sub.' + id, group: 'Sub', label, type: 'number', value: DBG[id], ...o, apply: (v) => { DBG[id] = v; } });
dbg('thrust', 'Thrust multiplier (x)', { min: 0.1, max: 10, step: 0.1 });
dbg('top', 'Top speed override (m/s at full power, 0 = the sub\'s own; logbook tweaks and the thrust multiplier apply on top)', { min: 0, max: 40, step: 0.5 });
dbg('turn', 'Turn rate multiplier (x)', { min: 0.1, max: 5, step: 0.1 });
dbg('noise', 'Noise / loudness multiplier (x, how far animals notice the sub)', { min: 0, max: 5, step: 0.1 });
dbg('depth', 'Max dive depth override (m, 0 = the sub\'s own)', { min: 0, max: 400, step: 5 });

export const SUBS = {
  lemon:     { id: 'lemon',     name: 'Lemon',     price: 0,     maxDepth: 60, fragility: 1,   thrust: 1,    turn: 1,   heat: 1,    desc: 'The little yellow all-rounder: sturdy, steady and easy to steer.' },
  manta:     { id: 'manta',     name: 'Manta',     price: 45000, maxDepth: 45, fragility: 1.5, thrust: 1.05, turn: 1.6, heat: 1.05, desc: 'Winged and flexible: it turns on a coin and glides like a ray, but its hull is thin.' },
  barracuda: { id: 'barracuda', name: 'Barracuda', price: 80000, maxDepth: 45, fragility: 1.7, thrust: 1.7,  turn: 1,   heat: 1.45, desc: 'A needle built for speed. Covers the sea fast, and dents easily.' },
  squid:     { id: 'squid',     name: 'Squid',     price: 150000, maxDepth: 95, fragility: 2.4, thrust: 0.9,  turn: 1,   heat: 0.7,  desc: 'A deep-sea explorer that reaches 95 m. Slow, and the most fragile of all.' },
};
export const SUB_IDS = Object.keys(SUBS);

/** Equipment on a sub is multiplied by that sub's factor; the repair kit (a consumable) always costs the same on every sub. */
export const PRICE_MULT = { lemon: 1, manta: 1.15, barracuda: 1.3, squid: 1.5 };
/** An item already fitted to another sub costs this much of the normal price on the next one (not for consumables, not for shared items). */
export const REBUY_FACTOR = 0.5;
export const BASE_ALBUM = 100;
export const BASE_GALLERY = 6;
export const BASE_BUOYS = 2;   // buoys included with Navigation; the buoy extensions add to it (12 in total)
/** total extra dive depth (m) of hull strengthener I / II; the deep-diving Squid gets more */
export const hullBonus = (id) => (id === 'squid' ? [25, 50] : [20, 40]);

/**
 * Equipment catalogue (base prices, Lemon). `group` only sorts the Equipment tab; `requires` is an earlier tier; `shared` items belong to the whole
 * profile (the album) instead of one sub. The repair kit is priced by damage: base * (0.3 + 1.7 * damage).
 */
export const ITEMS = [
  { id: 'repair', group: 'Hull & drive',  name: 'Hull repair kit',      price: 150,  consumable: true, effect: 'Fully repairs this sub’s hull at once. Cheap scratches, dear wrecks: the price follows the damage.' },
  { id: 'prop2',  group: 'Hull & drive',  name: 'Propeller Mk II',      price: 2000, effect: '+20% thrust.' },
  { id: 'prop3',  group: 'Hull & drive',  name: 'Propeller Mk III',     price: 6000, requires: 'prop2', effect: '+40% thrust (total).' },
  { id: 'quiet1', group: 'Hull & drive',  name: 'Quiet propeller Mk I', price: 5000, effect: 'Animals notice you from 20% less far away, and the propeller hums softer.' },
  { id: 'quiet2', group: 'Hull & drive',  name: 'Quiet propeller Mk II', price: 14000, requires: 'quiet1', effect: 'Animals notice you from 40% less far away (total), and the propeller is nearly silent.' },
  { id: 'hull1',  group: 'Hull & drive',  name: 'Hull strengthener I',  price: 1500, effect: '+{n} m maximum dive depth.' },
  { id: 'hull2',  group: 'Hull & drive',  name: 'Hull strengthener II', price: 5000, requires: 'hull1', effect: '+{n} m maximum dive depth (total).' },
  { id: 'heat',   group: 'Hull & drive',  name: 'Heat-resistant hull',  price: 6500, effect: 'Ceramic-coated plating: hot water near lava rifts and volcanoes hurts the hull about 85% less. (Vents are always safe to approach.)' },
  { id: 'sink1',  group: 'Hull & drive',  name: 'Heat sinks Mk I',      price: 3000, effect: 'The motor heats up 25% more slowly when run hard.' },
  { id: 'sink2',  group: 'Hull & drive',  name: 'Heat sinks Mk II',     price: 9000, requires: 'sink1', effect: 'The motor heats up 45% more slowly (total).' },
  { id: 'pump1',  group: 'Hull & drive',  name: 'Coolant pump Mk I',    price: 4000, effect: 'The motor cools down 40% faster once you ease off.' },
  { id: 'pump2',  group: 'Hull & drive',  name: 'Coolant pump Mk II',   price: 12000, requires: 'pump1', effect: 'The motor cools down 80% faster (total).' },
  { id: 'strafe', group: 'Hull & drive',  name: 'Manoeuvring kit',      price: 3500, effect: 'Sideways thrusters: strafe left / right (Q / E, or the touch joystick).' },
  { id: 'lamp',   group: 'Lights & lenses', name: 'Headlights',           price: 400,  effect: 'Twin headlights for the dark and the deep (L).' },
  { id: 'redlight', group: 'Lights & lenses', name: 'Red-light filter', price: 3000, requires: 'lamp', effect: 'A fourth lamp mode: red light. Animals are not startled by it (white lamps mildly alarm shy animals at night within 15 m).' },
  { id: 'lamp2',  group: 'Lights & lenses', name: 'Headlight Mk II',   price: 8000, requires: 'lamp', effect: 'Wider light cones: the lamps light up a much broader area ahead, at the cost of a slightly shorter reach.' },
  { id: 'zoom2',  group: 'Lights & lenses', name: 'Zoom objective 2×',  price: 1200, effect: 'Viewfinder zoom: step to 2× (zoom button, mouse wheel, + / −).' },
  { id: 'zoom4',  group: 'Lights & lenses', name: 'Zoom objective 4×',  price: 4000, requires: 'zoom2', effect: 'Viewfinder zoom up to 4× for distant animals.' },
  { id: 'wide',   group: 'Lights & lenses', name: 'Wide-angle lens',    price: 6500, effect: 'Adds a 0.6× viewfinder step (about 86° field of view) for reefs and big animals up close.' },
  { id: 'stab',   group: 'Lights & lenses', name: 'Optical image stabilizer', price: 7000, effect: 'A gyro-stabilised lens: shake and motion blur in snapshots are reduced by more than half, and the crosshair trembles less.' },
  { id: 'stab2',  group: 'Lights & lenses', name: 'Gyro stabilizer Mk II', price: 16000, requires: 'stab', effect: 'A second gyro stage: shake and blur die away almost the moment you ease off the thrust, and the crosshair stays calm.' },
  { id: 'strobe', group: 'Lights & lenses', name: 'Strobe light',       price: 9000, effect: 'A toggle in the viewfinder: the shutter fires a bright flash that lights a dark shot (2 s to recharge).' },
  { id: 'periscope', group: 'Lights & lenses', name: 'Periscope', price: 5500, effect: 'A telescoping mast with a camera head: raises the viewfinder 1.5 m above the hull, so a sub just under the surface can take pictures above the waves, and half over, half under water.' },
  { id: 'hydro',  group: 'Instruments', name: 'Hydrophone',             price: 8000, effect: 'Listen mode: a compass arc at the top shows bearing and distance of whales, orcas, dolphins and giant squid within 250 m, with soft pings.' },
  { id: 'sonar',  group: 'Instruments', name: 'Sonar ping',             price: 12000, effect: 'Pings by itself every 12 s: a small round radar at the top left shows animals and places within 120 m for a while.' },
  { id: 'minisub', group: 'Instruments', name: 'Mini sub',              price: 12000, effect: 'A small camera drone you can detach from the camera view (G): fly it up to 40 m from your sub, take pictures from its point of view, and call it back with one tap.' },
  { id: 'nav',    group: 'Instruments', shared: true, name: 'Navigation',  price: 9000,  effect: 'A round minimap at the top left with your position as latitude and longitude, and a bearing rail along the top (tap the minimap to show or hide it). Includes 2 buoys to drop (B) and steer back to. Applies to all submarines.' },
  { id: 'map',    group: 'Instruments', shared: true, name: 'Full map',    price: 14000, requires: 'nav', effect: 'A chart of everything you have seen so far: terrain, depth, places and climate (8, or double tap the minimap). Pick a place or a buoy on it to set your course. Applies to all submarines.' },
  { id: 'autopilot', group: 'Instruments', shared: true, name: 'Autopilot', price: 20000, requires: 'map', effect: 'Flies your sub to the target you set on the map, as fast as the motor allows, and keeps going while you are away (N). Steer yourself and it hands the helm back. Applies to all submarines.' },
  { id: 'buoy1',  group: 'Instruments', shared: true, buoys: 2, name: 'Buoy extension I',   price: 2000, requires: 'nav',   effect: '+2 buoys (4 in total). Applies to all submarines.' },
  { id: 'buoy2',  group: 'Instruments', shared: true, buoys: 3, name: 'Buoy extension II',  price: 4500, requires: 'buoy1', effect: '+3 buoys (7 in total). Applies to all submarines.' },
  { id: 'buoy3',  group: 'Instruments', shared: true, buoys: 5, name: 'Buoy extension III', price: 9000, requires: 'buoy2', effect: '+5 buoys (12 in total). Applies to all submarines.' },
  { id: 'album1', group: 'Album', shared: true, slots: 50,  name: 'Album expansion I',   price: 3500,  effect: '+50 album slots (150 total). Applies to all submarines.' },
  { id: 'album2', group: 'Album', shared: true, slots: 100, name: 'Album expansion II',  price: 9000,  requires: 'album1', effect: '+100 album slots (250 total). Applies to all submarines.' },
  { id: 'album3', group: 'Album', shared: true, slots: 200, name: 'Album expansion III', price: 22000, requires: 'album2', effect: '+200 album slots (450 total). Applies to all submarines.' },
  { id: 'gallery1', group: 'Album', shared: true, frames: 3, name: 'Gallery extension I',  price: 4000,  effect: '+3 gallery frames (9 total). Applies to all submarines.' },
  { id: 'gallery2', group: 'Album', shared: true, frames: 3, name: 'Gallery extension II', price: 10000, requires: 'gallery1', effect: '+3 more gallery frames (12 total). Applies to all submarines.' },
];
export const ITEM = Object.fromEntries(ITEMS.map((i) => [i.id, i]));
export const GROUPS = [...new Set(ITEMS.map((i) => i.group))];

export class Fleet {
  constructor() {
    this.active = 'lemon'; this.owned = ['lemon']; this.items = {}; this.damage = {};
    this.shared = [];   // items that belong to the whole profile (album expansions), not to one sub
    this.sub = null; this.listeners = [];
    this._repairLock = false;
    try {
      const j = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (j) {
        this.owned = ['lemon', ...SUB_IDS.filter((s) => s !== 'lemon' && (j.owned || []).includes(s))];
        this.active = this.owned.includes(j.active) ? j.active : 'lemon';
        for (const s of this.owned) {
          this.items[s] = (j.items?.[s] || []).filter((i) => ITEM[i] && !ITEM[i].consumable && !ITEM[i].shared);
          this.damage[s] = Math.min(1, Math.max(0, Number(j.damage?.[s]) || 0));
        }
        this.shared = (j.shared || []).filter((i) => ITEM[i]?.shared);
      }
    } catch {}
    for (const s of this.owned) { this.items[s] ||= []; this.damage[s] ||= 0; }
    addEventListener('pagehide', () => this.save());
    addEventListener('visibilitychange', () => { if (document.hidden) this.save(); });
    setInterval(() => this.save(), 5000);
  }
  /** The live Sub instance whose hull damage belongs to the active sub. */
  bind(sub) { this.sub = sub; sub.damage = this.damage[this.active] || 0; sub.repairLock = this._repairLock; }
  /** true while a mini game (the canyon run) forbids repairs: the repair kit cannot be bought and the sub's slow self-repair pauses */
  get repairLock() { return this._repairLock; }
  set repairLock(v) { this._repairLock = !!v; if (this.sub) this.sub.repairLock = this._repairLock; this._emit('repairLock'); }
  save() {
    if (this.sub) this.damage[this.active] = this.sub.damage;
    try { localStorage.setItem(KEY, JSON.stringify({ active: this.active, owned: this.owned, items: this.items, damage: this.damage, shared: this.shared })); } catch {}
  }
  onChange(fn) { this.listeners.push(fn); }
  _emit(kind) { this.save(); for (const fn of this.listeners) fn(kind); }

  owns(sub) { return this.owned.includes(sub); }
  has(item, sub = this.active) { return ITEM[item]?.shared ? this.shared.includes(item) : (this.items[sub] || []).includes(item); }
  /** Album capacity: 100 plus the expansions bought (applies to every submarine). */
  albumSlots() { return BASE_ALBUM + ITEMS.reduce((n, i) => n + (i.shared && i.slots && this.shared.includes(i.id) ? i.slots : 0), 0); }
  /** the next extension of `kind` ('album' | 'gallery') still to buy, or undefined */
  nextExtension(kind) { return ITEMS.find((i) => i.shared && i.id.startsWith(kind) && !this.shared.includes(i.id)); }
  /** Gallery wall: 6 frames plus the extensions bought (applies to every submarine). */
  galleryFrames() { return BASE_GALLERY + ITEMS.reduce((n, i) => n + (i.shared && i.frames && this.shared.includes(i.id) ? i.frames : 0), 0); }
  /** Buoys that may be out at once: the 2 of the Navigation kit plus the extensions bought (applies to every submarine). */
  buoyCount() { return BASE_BUOYS + ITEMS.reduce((n, i) => n + (i.shared && i.buoys && this.shared.includes(i.id) ? i.buoys : 0), 0); }
  /** The other sub an item is already fitted to (first in fleet order), or '' when none; consumables and shared items never count. */
  fittedElsewhere(id, sub = this.active) {
    const it = ITEM[id]; if (!it || it.consumable || it.shared) return '';
    return SUB_IDS.find((s) => s !== sub && this.has(id, s)) || '';
  }
  /** Effective pearl price of an item on a sub: base x the sub's factor (x0.5 when already fitted to another sub); the repair kit scales with its hull damage (0.3 .. 2.0 x base) and has no sub factor. */
  priceOf(id, sub = this.active) {
    const it = ITEM[id]; if (!it) return 0;
    const base = id === 'repair' ? it.price * (0.3 + 1.7 * this.damageOf(sub)) : it.price;
    const mult = it.shared || it.consumable ? 1 : (PRICE_MULT[sub] || 1) * (this.fittedElsewhere(id, sub) ? REBUY_FACTOR : 1);   // album / gallery extensions are common to all subs: one price
    return Math.max(1, Math.round(base * mult));
  }
  damageOf(sub = this.active) { return sub === this.active && this.sub ? this.sub.damage : this.damage[sub] || 0; }

  /** Effective stats of a sub including its purchased upgrades. */
  stats(sub = this.active) {
    const b = SUBS[sub], h = (i) => this.has(i, sub);
    return {
      id: sub, name: b.name,
      maxDepth: DBG.depth > 0 ? DBG.depth : b.maxDepth + (h('hull2') ? hullBonus(sub)[1] : h('hull1') ? hullBonus(sub)[0] : 0),
      fragility: b.fragility,
      thrust: (DBG.top > 0 ? (0.32 * DBG.top + 0.035 * DBG.top * DBG.top) / 5.2 : b.thrust * (h('prop3') ? 1.4 : h('prop2') ? 1.2 : 1)) * DBG.thrust,
      turn: b.turn * DBG.turn,
      hasLamp: h('lamp'), lamp2: h('lamp2'),   // lamp2: Headlight Mk II, wider cones (lamps.js)
      zoomLevels: [...(h('wide') ? [0.6] : []), 1, ...(h('zoom2') ? [2] : []), ...(h('zoom4') ? [4] : [])],   // ascending; zoom4 without zoom2 is not buyable
      lateral: h('strafe'),
      noise: (h('quiet2') ? 0.6 : h('quiet1') ? 0.8 : 1) * DBG.noise,   // multiplies how far animals notice the sub
      heatGain: b.heat * (h('sink2') ? 0.55 : h('sink1') ? 0.75 : 1),   // motor heat-up rate: the sub's own character x heat sinks (see sub.js, motor)
      coolRate: h('pump2') ? 1.8 : h('pump1') ? 1.4 : 1,                // motor cool-down speed multiplier (coolant pump)
      stabilizer: h('stab2') ? 2 : h('stab') ? 1 : 0, heatProof: h('heat'),
      redLight: h('redlight'), wide: h('wide'), strobe: h('strobe'), periscope: h('periscope'), hydro: h('hydro'), sonar: h('sonar'), mini: h('minisub'), nav: h('nav'), map: h('map'), autopilot: h('autopilot'), buoys: this.buoyCount(),
    };
  }

  /** '' when the item can be bought for `sub` (any owned sub, default the active one), otherwise the reason. */
  itemBlock(id, wallet, sub = this.active) {
    const it = ITEM[id]; if (!it) return 'unknown item';
    if (!this.owns(sub)) return 'not owned';
    if (!it.consumable && this.has(id, sub)) return 'owned';
    if (it.requires && !this.has(it.requires, sub)) return 'needs ' + ITEM[it.requires].name;
    if (id === 'repair' && this._repairLock) return 'locked';
    if (id === 'repair' && this.damageOf(sub) < 0.005) return 'undamaged';
    if (wallet.n < this.priceOf(id, sub)) return 'pearls';
    return '';
  }
  /** Buy an item for an owned sub (default the active one); its effects show when that sub is (or becomes) active. */
  buyItem(id, wallet, sub = this.active) {
    const why = this.itemBlock(id, wallet, sub); if (why) return { ok: false, reason: why };
    const it = ITEM[id], price = this.priceOf(id, sub); wallet.spend(price);
    if (it.consumable) { if (id === 'repair') { if (sub === this.active && this.sub) this.sub.damage = 0; this.damage[sub] = 0; } }
    else if (it.shared) this.shared.push(id);
    else this.items[sub].push(id);
    this._emit('items');
    return { ok: true, item: it, price };
  }
  subBlock(id, wallet) {
    if (!SUBS[id]) return 'unknown sub';
    if (this.owns(id)) return 'owned';
    if (wallet.n < SUBS[id].price) return 'pearls';
    return '';
  }
  buySub(id, wallet) {
    const why = this.subBlock(id, wallet); if (why) return { ok: false, reason: why };
    wallet.spend(SUBS[id].price); this.owned.push(id); this.items[id] = []; this.damage[id] = 0;
    this._emit('subs');
    return { ok: true, sub: SUBS[id] };
  }
  /** Make another owned sub active (hull damage moves with the sub it belongs to). */
  switchTo(id) {
    if (!this.owns(id) || id === this.active) return false;
    if (this.sub) this.damage[this.active] = this.sub.damage;
    this.active = id;
    if (this.sub) this.sub.damage = this.damage[id] || 0;
    this._emit('switch');
    return true;
  }
}
