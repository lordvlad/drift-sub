# Plan: persistent discovered map (heights + terrain type + landmarks)

Status: storage layer implemented (steps 1-6, 8-10: `src/features/seamap.js`, `src/seamap-store.js`). Map UI (step 7) not built. Measured: about 43 B per 64 m tile (about 10 KB per explored km², deflate helps little at tile size); first scan on new ground up to about 125 ms (cold generator), then under 2 ms.

## Goal
Remember what the player has discovered, as a map that **survives later changes to the world generator** (so heights and landmarks are stored, not recomputed from the seed).

## Background (from the code)
- World is infinite, a pure function of `?seed=N` plus the per-cell region profile table. Only a 5x5 window of 64 m chunks is in memory (`src/terrain.js`: `CS = 64`, `RADIUS = 2`; mesh grid is 40x40 = 1.6 m, too fine to store).
- Landmarks: `src/biomes.js` on a 256 m cell grid, queried with `field.featuresNear(x, z, r)`. Terrain/biome: `field.heightAt`, `field.biomeAt` (`src/world.js`).
- Region profiles already persist in localStorage (`src/regions-store.js`, key `drift-regions-<seed>`, capped at 40,000 cells of 256 m). Keep as is.
- IndexedDB pattern to copy: `src/features/gallery.js` (`indexedDB.open(DB, 1)`, store `frames`); also `src/album.js`, `pursuit-records.jsx`, `canyon-records.jsx`.

## Storage budget
Per explored km², 16 m cells (about 3,900/km²), int16 height + 1 B terrain id = 3 B/cell:

| | per km² |
|---|---|
| raw | about 12 KB |
| deflate (smooth heights, est. 3-5x) | about 3 KB |
| landmarks (about 10/km² x about 20 B) | about 0.2 KB |

| Explored | Raw | Compressed |
|---|---|---|
| 10 km² (few hours) | about 120 KB | about 30 KB |
| 100 km² | about 1.2 MB | about 0.3 MB |
| 1,000 km² (extreme) | about 12 MB | about 3 MB |

Cruise about 4 m/s, about 160 m revealed width gives up to about 2 km²/h of new ground. Earth's oceans (361M km²) would be about 1.1 TB compressed at this resolution; irrelevant for play. localStorage (about 5 MB, sync, UTF-16/base64) is not suitable: use IndexedDB.

## Design
1. **New module `src/features/seamap.js`** (registered in `src/features.js` like other features) + `src/seamap-store.js` for persistence.
2. **Tile = one 64 m chunk**, 4x4 cells of 16 m:
   - `h`: Int16Array(16), height in decimetres (clamp, range covers trench depth).
   - `k`: Uint8Array(16), terrain/biome id (enum from the dominant `biomeAt` weight + ground kind: sand/rock/reef/weed/meadow/vent/magma/cave/trench/wreck; define the enum once and version it).
   - `lm`: landmark list for the tile (type id, x, z, optional id/kind such as the rare wreck id), deduped by type + rounded position.
   - Mask: which of the 16 cells were actually seen (partial tiles at the edge of vision).
   Record: `{ key: seed + ':' + cx + ':' + cz, v: FORMAT, t: <packed bytes, deflated> }`.
3. **IndexedDB** `drift-seamap`, store `tiles`, keyPath `key`, index on seed. Versioned format field `v` per record, so resolution or enum can change later with a migration instead of a wipe.
4. **Discovery rule** (decide and keep cheap): each frame throttled (about 1 Hz) mark cells within the sub's reveal radius (start at about 80 m, tune against fog/lamp/sonar; a sonar ping can reveal a larger radius). Sample `heightAt`/`biomeAt` once at reveal time and freeze the values. Never resample a tile that already has the cell (stable under generator refinement).
5. **Write path**: dirty-tile set in memory, flush to IndexedDB every few seconds and on `pagehide` / `visibilitychange` (same pattern as `regions-store.js`). Compress with `CompressionStream('deflate')` when available, raw otherwise (flag in the record). Batch puts in one transaction.
6. **Landmarks**: take from `field.featuresNear` when a landmark enters the reveal radius, store the generator's result at that moment (frozen).
7. **Map UI** (second step, separate from storage): panel or Encyclopedia-style tab drawing tiles to a canvas (hillshade from `h`, colour from `k`, landmark icons). Read only the tiles in view from IndexedDB, LRU cache in memory.
8. **Quota / safety**: call `navigator.storage.persist()` once (best effort; Safari evicts after about 7 days idle otherwise). Handle `QuotaExceededError` by stopping writes and showing nothing intrusive. Per-seed "Forget map" action.
9. **Seed handling**: key everything by seed; changing seed in debug keeps old maps.
10. **Debug settings** (`places.*`, terrain depth bias): maps record whatever world was live at discovery time; no special handling beyond a note in the debug menu text.

## Open decisions
- Resolution: 16 m is the default budget above; 8 m is 4x the size (about 12 KB/km² compressed).
- Reveal radius and whether lamp/sonar/time of day change it.
- Whether the mini sub also reveals terrain (probably yes, via `game.active`).
- Cross-device sync: out of scope.

## Verification
- Unit-ish script: pack/unpack tile round-trip, deflate on/off, format version migration stub.
- Smoke in a browser: dive 5 min, reload, confirm tiles persist and the map matches; measure real bytes per km² and compression ratio from IndexedDB (replace the estimates above).
- Change a generator constant in dev, reload: stored tiles unchanged, new ground uses the new generator.
- Check `performance`: reveal sampling must not exceed the existing `terrain.worstMs` budget; sample off the chunk-build path.

## Docs
Update `CONTRIBUTING.md` feature list (new `seamap` entry: storage key, tile format, budget) and `README.md` if the feature is player-visible.
