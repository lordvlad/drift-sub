# Climate zones: what is there and what comes next

Step 1 (done): the climate field, species that follow it, decor, water light, weather and the readouts. Details and numbers: CONTRIBUTING.md, "Climate zones". The later steps below are plans, nothing of them is built yet.

## Hooks that exist

- `climateAt(x, z, out)` in `src/climate.js`: `lat`, `warm` (0 polar .. 1 tropical), `zone` / `zi`, zone weights `w.polar|temperate|subtropical|tropical` (smooth, sum 1), `hemi` (+1 north, -1 south) and `temp` (sea surface temperature, C). Pure function of (seed, x, z), no allocation, memoised last point. `__game.climate(x, z)` in the console.
- `climateMul(speciesOrId, x, z)` and the table `src/data/climates.js` (one row per species id: affinity for polar, temperate, subtropical, tropical and an optional `'n'` / `'s'` hemisphere). A new species gets a row there (a test fails when a bestiary species has none; a missing row falls back to its clade).
- The spawn plan: `plan.define(key, { clim })` (a species, an id or `(site, a, b) => multiplier`) thins every cell site by the climate; `plan.admit(site, rate, mul)` does it for entity sites (islands, wrecks, colonies, nests).
- Decor and ground: `src/climate-decor.js` (`coralOf`, `coldOf`, `coralKeep`, `coldTint`) and `groundShade(..., warm)` in `src/terrain.js`. The terrain shape never depends on the climate: stored map tiles and `heightAt` stay frozen.
- Light and weather: `daylight.cold = { c, p }` (cold share, polar share, 0 in the subtropical and tropical sea) and `weather.setCold(c, p)`.
- Debug: setting `world.climate`, `__sim.goto('zone:polar:south')`, `zoneSpot(zone, hemi, x, z)`.

## Step 2: polar surface (icebergs, sea ice, aurora)

- Icebergs as new places: add a place type for `polar` zones only. The place roll must stay a function of (seed, cell) only and use `climateAt` at the cell centre (`w.polar`), so every other place stays bit-identical (like the islands, outside `RATES`). The map and the stored seamap kinds are frozen, so add the type to the list of landmark types, not to the terrain kinds.
- Sea ice and floes at the surface where `w.polar` is high (a surface decal / mesh next to `src/shore.js` and the island far view `features/island-lod.js`); the weather bias (`weather.setCold`) already makes the polar sea rougher and cloudier.
- Aurora in the night sky of the polar zones: `src/sky.js` + `stars.js`, strength by `w.polar` and `daylight.darkness`; the camera's `warm` is already sampled once per frame in `updateWater` (`src/main.js`).
- Temperature below zero could freeze the surface layer: `temp` is available per position.

## Step 3: polar fauna per hemisphere

- Penguins (south) and more walrus-like animals (north): new groups with rows in `data/climates.js` (`[1, 0.2, 0, 0, 's']` for a penguin; the hemisphere cut-off is smooth over +-5 degrees of latitude). Entity spawns on ice and icebergs use `plan.admit(site, rate, climateMul(sp, x, z))`.
- Narwhal, beluga, walrus and puffin are already north only; the south has no polar whales except orca, humpback and blue, so the polar south is the poorest zone today.
- Seals and sea lions: the haul-outs already weigh the species by the climate at the island (`haulSpecies` in `src/groups/pinnipeds.js`); new haul-out species join that weighting.
- Bestiary: a new species needs its clade (`data/clades.js`), a hint-shop phrase comes for free from its row (`src/encyclopedia/hints.js`).

## Step 4: mangroves and the tropical coast

- Mangroves and other coast decor in `warm >= 0.9` (the tropical core: `w.tropical`), shallow water next to islands (`src/biomes-islands.js`, `src/landmarks-islands.js`). Decor built per chunk is the place to read `climateAt`; keep the rng draws identical whether or not an item is dropped (see `coralKeep`), so neighbours do not shift.
- Seagrass meadows stay as they are today; a warm-only meadow species can use `coralOf` / `warm` the same way.
- Mangrove animals (archerfish, mudskippers, mangrove crabs) get rows with `[0, 0, 0.3, 1]`.

## Things to remember

- Every new spawn source must pass `clim` (or `admit(..., mul)`) or it ignores the climate; the grep for it is `plan.define(` and `plan.admit(`.
- Raising a multiplier above 1 only helps up to the `cap` of the definition (`u * cap < rate * clim`).
- Existing explored coral areas outside the warm zones lost their decor in step 1 (accepted); the seamap and the stored places did not change.
