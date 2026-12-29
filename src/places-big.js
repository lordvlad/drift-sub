/**
 * Big places: the tail of the size distribution of islands and icebergs (docs: CONTRIBUTING.md, "Big places").
 * A place that exists in the ordinary world can be PROMOTED to a big one by its own rng stream (the ordinary draws are made first and stay exactly as they were), so with
 * `places.big` = 0 the world is bit-identical to the one before big places, and with the default only the footprint of a promoted place (and the places it displaces) changes.
 */
import { registerSetting } from './settings.js';

/** the largest influence radius `R` (m) of a big island: the terrain scan of a cell reaches this far (biomes.js `buildNear`, `bigAround`) */
export const BIG_MAX_R = 1000;
/** the largest footprint radius `r` (m) of a big place (what `featuresNear` tests against) */
export const BIG_MAX_RAD = 700;
/** share of the places of each kind that are big (before the `places.big` multiplier) */
export const BIG_ODDS = { islet: 0.04, volisland: 0.06, cay: 0.04, iceberg: 0.12 };
/** the island kinds a big place can be (mangrove coasts stay as they are) */
export let BIG_K = 1;
registerSetting({ id: 'places.big', group: 'Places', label: 'Big islands and icebergs: share multiplier (x, 0 = none; the world is then identical to one without big places)', type: 'number', min: 0, max: 8, step: 0.1, value: 1, apply: (v) => { BIG_K = v; } });
