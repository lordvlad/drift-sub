import * as THREE from 'three';
import { registerSetting } from './settings.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * Every species lives in a depth band [min, max] metres below the surface and has a base value (pearls) used when
 * a snapshot is sold. Rarer / bigger / deeper species are worth more.
 */
export const FISH = [
  // reef dwellers (follow the seabed)
  { id: 'anthias',  name: 'Lyretail anthias',   habitat: 'reef', min: 2,  max: 28, value: 4,  colors: ['#ff7a1a', '#ff4f8b'], size: [0.25, 0.55], weight: 3, shape: 'perch' },
  { id: 'tang',     name: 'Yellow tang',      habitat: 'reef', min: 2,  max: 30, value: 5,  colors: ['#ffd60a'],            size: [0.35, 0.7],  weight: 3, shape: 'disc' },
  { id: 'chromis',  name: 'Blue chromis',     habitat: 'reef', min: 3,  max: 40, value: 4,  colors: ['#1e6bff', '#0b2f9a'], size: [0.2, 0.5],   weight: 3, shape: 'chromis' },
  { id: 'damsel',   name: 'Blue-green chromis',  habitat: 'reef', min: 3,  max: 32, value: 6,  colors: ['#35e0ff', '#2a7bff'], size: [0.3, 0.6],   weight: 2, shape: 'chromis' },
  { id: 'wrasse',   name: 'Moon wrasse',     habitat: 'reef', min: 4,  max: 38, value: 5,  colors: ['#58e08a', '#2fb4a0'], size: [0.4, 0.8],   weight: 2, shape: 'wrasse' },
  { id: 'snapper',  name: 'Emperor red snapper',    habitat: 'reef', min: 15, max: 55, value: 8,  colors: ['#e8453c', '#ff8a5c'], size: [0.5, 0.9],   weight: 2, shape: 'snapper' },
  { id: 'basslet',  name: 'Royal gramma',   habitat: 'reef', min: 8,  max: 48, value: 14, colors: ['#a66bff', '#ff6bd5'], size: [0.3, 0.55],  weight: 1, rare: true, shape: 'basslet' },
  // open water schools
  { id: 'sardine',  name: 'Sardine',   habitat: 'open', min: 3,  max: 50, value: 3,  colors: ['#c9d6e2', '#9fb3c6'], size: [0.2, 0.4],   weight: 4, shape: 'sardine' },
  { id: 'trevally', name: 'Golden trevally',  habitat: 'open', min: 6,  max: 45, value: 7,  colors: ['#e9b54a', '#ffd98a'], size: [0.4, 0.8],   weight: 2, shape: 'jack' },
  { id: 'mackerel', name: 'Blue mackerel',    habitat: 'open', min: 8,  max: 60, value: 4,  colors: ['#9fb3c6', '#5d6f86'], size: [0.3, 0.6],   weight: 3, shape: 'torpedo' },
  { id: 'fusilier', name: 'Yellowtail fusilier',  habitat: 'open', min: 5,  max: 40, value: 6,  colors: ['#ff9f1c', '#ffe066'], size: [0.3, 0.6],   weight: 2, shape: 'fusilier' },
  { id: 'ghost',    name: 'Glassy sweeper',   habitat: 'open', min: 28, max: 60, value: 16, colors: ['#ffffff', '#ffd1a1'], size: [0.35, 0.7],  weight: 1, rare: true, shape: 'sweeper' },
  { id: 'prism',    name: 'Rainbow runner',     habitat: 'open', min: 5,  max: 55, value: 25, colors: null /* rainbow */,     size: [0.3, 0.6],   weight: 0.5, rare: true, shape: 'runner' },
];

export const SHARKS = [
  { id: 'blacktip', name: 'Blacktip reef shark', min: 3,  max: 35, value: 70,  len: [2.6, 3.6], hue: 0.09, hueJ: 0.05, sat: [0.2, 0.45],  val: [0.8, 1],    weight: 3 },
  { id: 'greyreef', name: 'Grey reef shark',     min: 5,  max: 45, value: 90,  len: [3.4, 4.6], hue: 0.58, hueJ: 0.06, sat: [0.2, 0.5],   val: [0.82, 1],   weight: 3 },
  { id: 'tiger',    name: 'Tiger shark',         min: 12, max: 60, value: 150, len: [4.6, 6.0], hue: 0.12, hueJ: 0.05, sat: [0.3, 0.55],  val: [0.7, 0.92], weight: 1, rare: true },
];

export const WHALES = [
  { id: 'humpback', name: 'Humpback whale', breach: 'full', min: 8,  max: 50, value: 400, len: [14, 19], hue: 0.62, hueJ: 0.1,  sat: [0.12, 0.4],  val: [0.85, 1],   weight: 3, rare: true },
  { id: 'blue',     name: 'Blue whale',     min: 15, max: 60, value: 800, len: [24, 30], hue: 0.6,  hueJ: 0.05, sat: [0.35, 0.6],  val: [0.8, 1],    weight: 1, rare: true },
];

// ---- spawn controls (debug menu): cached numbers, refreshed from the apply callbacks; all 1 / false by default (exactly neutral) ----
let densityK = 1, forceRare = false, offN = 0;
const groupK = Object.create(null), speciesK = Object.create(null);
const SPAWN_GROUPS = [
  ['pods', 'Pods (dolphins, orcas, narwhals, belugas)'], ['big', 'Big animals (sharks, whales, mantas, giant squid)'], ['schools', 'Fish schools and squid (share of the pool that is out)'],
  ['pelagic', 'Pelagic animals'], ['deep', 'Deep sea animals'], ['jellies', 'Jellyfish blooms'], ['pinnipeds', 'Pinnipeds (seals, sea lions, walrus)'], ['shellfish', 'Oysters and clams'], ['crabs', 'Crabs (rock, spider, hermit)'],
  ['cuttlefish', 'Cuttlefish'], ['cephalopods', 'Nautilus and blue-ringed octopus'], ['dugong', 'Dugongs'], ['manatee', 'Manatees'], ['whaleshark', 'Whale sharks'], ['sunfish', 'Sunfish'], ['birds', 'Seabirds'], ['turtles', 'Green turtles'], ['echinoderms', 'Sea stars, urchins and sea cucumbers'], ['gastropods', 'Sea slugs and snails'], ['crustaceans', 'Lobsters, mantis shrimp, barnacles and krill'], ['penguins', 'Penguins'],
  ['mangroveShore', 'Mangrove shore (mudskippers, fiddler crabs, upside-down jellyfish)'],
  ['mangrovefish', 'Mangrove fish (archerfish, fry, tarpon, lemon shark pups)'],
];
for (const [g] of SPAWN_GROUPS) groupK[g] = 1;
registerSetting({ id: 'spawn.density', group: 'Spawning', label: 'Animal density, global spawn rate (x)', type: 'number', min: 0, max: 4, step: 0.05, value: 1, apply: (v) => { densityK = v; } });
registerSetting({ id: 'spawn.forceRare', group: 'Spawning', label: 'Force rare species: spawn at normal weight', type: 'bool', value: false, apply: (v) => { forceRare = v; } });
for (const [g, name] of SPAWN_GROUPS) registerSetting({ id: 'spawn.group.' + g, group: 'Spawning', label: name + (g === 'schools' ? ' (x)' : ' spawn rate (x)'), type: 'number', min: 0, max: 5, step: 0.1, value: 1, apply: (v) => { groupK[g] = v; } });

/** per-species spawn weight multiplier (setting species.<id>, 0 = off) times the force-rare factor; exactly 1 by default */
export function speciesMul(sp) { const m = speciesK[sp.id]; return (m === undefined ? 1 : m) * (forceRare && sp.rare ? Math.max(1, 2.5 / (sp.weight || 1)) : 1); }
/** global density times the group rate times the species multiplier (a spawn timer counts down by dt * spawnMul) */
export const groupMul = (group) => densityK * groupK[group];
export const spawnMul = (sp, group) => densityK * groupK[group] * speciesMul(sp);
/** share (0..1) of the fish-school / squid pool that is out */
export const schoolsShare = () => Math.min(1, densityK * groupK.schools);
/** true when every species of a pool is switched off */
export function allOff(list) { for (let i = 0; i < list.length; i++) if (speciesMul(list[i]) !== 0) return false; return true; }

// ---- size controls (debug menu): global size x per-species size, exactly 1 by default (x * 1 is bit-identical) ----
let sizeK = 1;
const sizeSK = Object.create(null);
/** body size multiplier of a species (setting size.global times size.<id>); apply it where an individual's length / scale is rolled, so hit radii, shy distances and photo lengths follow */
export function sizeMul(sp) { const m = sizeSK[sp.id]; return sizeK * (m === undefined ? 1 : m); }
registerSetting({ id: 'size.global', group: 'Species', label: 'Animal size, global multiplier (x, new animals)', type: 'number', min: 0.25, max: 4, step: 0.05, value: 1, apply: (v) => { sizeK = v; } });

/** one 'species.<id>' spawn weight setting per bestiary entry; call once after every group has registered its species */
export function registerSpeciesSettings() {
  for (const sp of BESTIARY) {
    const id = sp.id;
    registerSetting({ id: 'species.' + id, group: 'Species', label: sp.name + ' spawn weight (x, 0 = off)', type: 'number', min: 0, max: 10, step: 0.1, value: 1, toggle: true,
      apply: (v) => { speciesK[id] = v; offN = 0; for (const k in speciesK) if (speciesK[k] === 0) offN++; } });
    registerSetting({ id: 'size.' + id, group: 'Species', label: sp.name + ' size (x, new animals)', type: 'number', min: 0.25, max: 4, step: 0.05, value: 1,
      apply: (v) => { sizeSK[id] = v; } });
  }
}

/** Weighted pick among species whose shallowest depth is reachable (seabed deep enough). Switched-off species are dropped while another candidate is left. `rng`: a seeded stream (src/rng.js). */
export function pick(list, maxAvail, filter, wmul, rng) {
  let c = list.filter((s) => (!filter || filter(s)) && s.min <= maxAvail);
  if (!c.length) c = list.filter((s) => !filter || filter(s)).sort((a, b) => a.min - b.min).slice(0, 1);
  else if (offN && c.length > 1) { const d = c.filter((s) => speciesMul(s) > 0); if (d.length) c = d; }
  const w = (s) => s.weight * (wmul ? wmul(s) : 1) * speciesMul(s);
  let t = c.reduce((a, s) => a + w(s), 0), r = rng() * t;
  for (const s of c) { r -= w(s); if (r <= 0) return s; }
  return c[c.length - 1];
}

/** y (world) kept inside the species' depth band, but never below the seabed + margin, never above -2. */
export function bandY(sp, y, ground, margin = 1.5) {
  return Math.min(-2, Math.max(clamp(y, -sp.max, -sp.min), ground + margin));
}

const _w = new THREE.Color(1, 1, 1);
/** Random body tint for sharks / whales: a hue near the species' own, occasionally an off-palette individual. `rng`: the animal's stream. */
export function bodyTint(sp, out, exoticChance, rng) {
  const R = rng.R, exotic = rng() < exoticChance;
  const h = exotic ? rng() : (sp.hue + R(-sp.hueJ, sp.hueJ) + 1) % 1;
  const s = exotic ? R(0.35, 0.6) : R(sp.sat[0], sp.sat[1]);
  out.setHSL(h, 1, 0.5).lerp(_w, 1 - s).multiplyScalar(R(sp.val[0], sp.val[1]));
  return out;
}

// small squid swim in loose schools (instanced like fish); firefly squid glow faintly
export const SQUID = [
  { id: 'reefsquid', name: 'Bigfin reef squid', habitat: 'open', min: 2,  max: 30, value: 9,  colors: ['#f0b49c', '#d9907a'], size: [0.5, 0.9],  count: [5, 18],  weight: 3 },
  { id: 'firefly',   name: 'Firefly squid',     habitat: 'open', min: 25, max: 60, value: 18, colors: ['#8fd8ff', '#b59cff'], size: [0.25, 0.45], count: [30, 90], weight: 1.2, rare: true, glow: true },
];
export const GIANT_SQUID = [
  { id: 'giantsquid', name: 'Giant squid', min: 40, max: 60, value: 900, len: [9, 13], hue: 0.02, hueJ: 0.04, sat: [0.45, 0.7], val: [0.7, 0.95], weight: 1, rare: true },
];
export const MANTAS = [
  { id: 'manta', name: 'Manta ray', min: 3, max: 40, value: 220, len: [4, 6.5], hue: 0.6, hueJ: 0.06, sat: [0.05, 0.25], val: [0.8, 1], weight: 1, rare: true },
];
export const ORCAS = [
  { id: 'orca', name: 'Orca', breach: 'full', min: 2, max: 40, value: 300, len: [6, 8], pod: [2, 6], weight: 1, rare: true },
];
export const NARWHALS = [
  { id: 'narwhal', name: 'Narwhal', min: 5, max: 60, value: 320, len: [4, 5.5], pod: [2, 5], weight: 1, rare: true },
];
export const BELUGAS = [
  { id: 'beluga', name: 'Beluga', min: 2, max: 40, value: 300, len: [3.5, 5], pod: [3, 8], weight: 1, rare: true },
];
export const DOLPHINS = [
  { id: 'dolphin', name: 'Bottlenose dolphin', breach: 'porpoise', min: 1, max: 25, value: 120, len: [2.2, 3], pod: [3, 9], weight: 1 },
];

/** Bestiary page order (page number = index + 1). */
export const BESTIARY = [...FISH, ...SQUID, ...SHARKS, ...MANTAS, ...DOLPHINS, ...ORCAS, ...NARWHALS, ...BELUGAS, ...GIANT_SQUID, ...WHALES];

/** Plug-in species (places, deep sea, ...): appended to the bestiary at import time, so import the registering module before the Bestiary is constructed. */
export function registerSpecies(list) { for (const sp of list) if (!BESTIARY.some((b) => b.id === sp.id)) BESTIARY.push(sp); }
