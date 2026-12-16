# Break the surface — design

Status: design, not implemented. Decisions from the interview are marked **(decided)**; defaults I chose are marked **(default)** and are open to change.

## Goal

The sea gets a top. Rise slowly and the sub floats at the waterline, rolling with the waves, with sky, horizon, sun or moon and stars above it. Come up fast and steep and it leaps clear of the water, flies a short arc and splashes back in. Rare islands (rocky islets, volcanic islands, coral cays) break the surface. Seabirds, flying fish, porpoising dolphins, breaching whales and seals resting on the rocks give new things to photograph, and pictures taken above water are priced like any other picture.

## Decisions

| Topic | Decision |
|---|---|
| Fantasy | Both floating and leaping **(decided)** |
| Above water | Sky, horizon, surface wildlife, and islands **(decided)** |
| Island kinds | Rocky islets & stacks, volcanic islands, coral cays / atolls **(decided)** |
| Island rarity | Rare landmarks, outside `RATES`, so every existing place stays bit-identical **(decided)** |
| Photos | Photos above water are priced fully. New species and pages **(decided)** |
| Unlock | Leaps work through plain physics for every sub. The *ballast blow* equipment adds a strong surge on a button **(decided)** |
| Sea state | Waves move the sub physically: heave, pitch, roll, and blur in photos **(decided)** |
| Landings | Landing in water never hurts. Hitting land or rock is a normal bump **(decided)** |
| Animals | Breaches and porpoising are in scope **(decided)** |
| Mini sub | Floats with its camera above water. It cannot leap **(decided)** |
| Control in the air | None. The motor and rudder do nothing out of the water. Gravity pulls the nose down into a clean dive **(default)** |

## Current constraints (from the code)

- `src/sub.js:156`: a hard ceiling at y = −1.6 (`ceil = -2.4` plus 0.8). The sub is neutrally buoyant and there is no gravity term. Vertical acceleration is `inRise * 2.4` (`sub.js:108`). Top speed with `thrust 1` is about 8.4 m/s (`vtop`, `sub.js:96`).
- `src/minisub.js:44`: the mini sub copies `main.ceil`.
- `src/world.js:55,66,85`: the seabed is capped at `min(h, -6)` everywhere.
- `src/effects.js` `Surface`: a 700 m double-sided plane at y = 0 that follows the camera. The waves come from a 6-octave `waves()` in the vertex shader. It is shaded only for viewing from below. `Shafts` hang from y = +3. `Snow` and the plankton assume water everywhere.
- `src/main.js:75,512–516`: one global `FogExp2`. The background colour is a lerp between the shallow and deep water colours. The camera far plane is 320 m (`main.js:76`, `capture-view.js:15`).
- `src/daylight.js`: keyframes for water colours, sun, hemisphere light, shafts and the surface tint. There is no sky, sun disc, moon or stars.
- `src/audio.js:12`: the ambience is only an underwater mix (lowpassed brown noise, pad, engine hum).
- Fauna clamps at about −1.5 m: `fauna.js:682`, `groups/*` (cephalopods, crabs, deep, cuttlefish, pelagic, whaleshark, pinnipeds). Dugongs and sunfish already surface (`groups/dugong.js`, `groups/sunfish.js`).
- `src/terrain.js:12–15`: chunks are 64 m with 40 cells (a 1.6 m step), in a 5×5 window (±160 m).
- `src/biomes.js`: places are a pure function of (seed, profile, cell) on a 256 m grid. New rare types use their own rng streams, as the ruins do (`trailAt`, `biomes.js:594`).

## 1. Water model shared by the CPU and the GPU

- New `src/sea.js` exports `waveHeight(x, z, t, W)` and `waveNormal(...)`. It is a JS port of the `waves()` shader function, with the octave constants in one table that the shader source is generated from, so the two can never drift apart. `W` is `weather.cur` (amp, freq, speed, gust).
- `sea.waterline(x, z)` is used by the sub, the mini sub, animals near the surface, the splash effects, the camera medium test and the photo scorer.
- Cost: 6 octaves × about 10 samples per frame. This is negligible.

## 2. Sub physics: buoyancy, gravity, waves

Replace the ceiling clamp at `sub.js:156` with a submersion model. The hull is the existing capsule (radius `R`, axis ±0.6 R).

- **Submerged fraction `φ`** (0–1): sampled at bow, stern, port and starboard against `sea.waterline`. Gives heave (mean), pitch torque (bow minus stern) and roll torque (port minus starboard).
- **Forces:** gravity `−g` always, buoyancy `+g · φ · B`.
  - Below the surface band, `B = 1` (neutral, today's behaviour, unchanged).
  - **Surface trim:** when the sub sits within 1.5 m of the waterline with the rise lever up for 0.6 s or more, `B` eases to 1.35. The sub then floats with about a quarter of its hull above the water. Diving (rise below 0) eases `B` back to 1 with a short gurgle and bubbles.
- **Medium-dependent terms:** linear and quadratic drag, lateral damping (`latK`) and the propeller thrust are scaled by `φ`. Thrust uses the propeller's own submersion, from `propPos` against the waterline. In air there is only a small quadratic air drag and no thrust or steering.
- **Pitch in the air:** a gravity torque turns the nose along the velocity vector, the way a thrown dart does, so the sub comes down nose-first.
- **Natural leaps:** with no extra code, a steep climb at full speed leaves the water. For example, 8 m/s at 60° gives `v_y` of about 6.9 m/s and an apex about 2.4 m above the waterline, enough to clear the hull. Climbing a wave face adds that wave's vertical velocity, so a storm launches the sub higher. Slow climbs just float.
- **Water entry:** splash particles and sound, a burst of bubbles, a short camera shake, and a drag spike while `φ` ramps up. Never damage **(decided)**.
- **Wave coupling while floating:** heave, pitch and roll follow the waves through the buoyancy torques above. Stormy weather (amp 2.2) tosses the sub hard. The camera moves with the hull, so the existing motion smear and stabilizer (`main.js:376–412`) already turn rough water into blurrier pictures. No separate blur rule.
- **Beaching:** on an island, the sub can drive onto sand with its propeller out of the water and get stuck. If the sub is grounded with `φ < 0.3` for 2 s, it slides slowly back down the slope's gradient (`field.normalAt`) into the water. Grounding on rock above water uses the existing `hit()` path.
- **Pinned subs and the depth wall** (`sub.js:112,150–155`): unchanged.
- The bow-ride exit rule (`fauna.js:614`, `sub.pos.y > -3.5`) stays as it is. Dolphins leave a sub that surfaces.

### Ballast blow (equipment)

- A shop item per sub in `fleet` / `equipment.js`, with tiers I and II. It adds a HUD button, a key (default **G**, if free), and a ring on the button that shows the charge.
- Effect: `B` goes to 2.2 (tier I) or 2.8 (tier II) for 0.9 s, with a big plume of bubbles and a hiss. At depth this is a fast emergency ascent. Near the surface it adds 3–5 m/s of `v_y`, so leaps go much higher (tier II with full speed: about 5–6 m).
- Recharge 20 s (tier I) or 14 s (tier II). It does nothing while airborne.
- Prices: a new tier in the equipment price table **(default: next to the sonar)**. The usual half price for gear you already own on another sub applies.

### Mini sub

`minisub.js` uses the same buoyancy model with `B` capped at 1.1 and `v_y` capped near the surface at 1 m/s, so it floats with its camera nose just above the waves and can never get airborne. Its 40 m tether is unchanged.

## 3. Rendering

### Medium-aware fog (one shader patch)

- Replace the global `FogExp2` with a patched `fog_fragment` chunk installed once on `THREE.ShaderChunk`. All materials that use fog then pick it up.
- The ray from the camera to the fragment is split at y = 0. The water part gets the water fog (today's colours and densities from `daylight`, darker with depth as now). The air part gets a thin air haze (sky-horizon colour, density about 0.0006 scaled by weather `dim`).
- One rule covers all three views:
  - **Underwater:** the whole ray is in water, so the result equals today's.
  - **Above water:** distant water and islands fade into haze, and shallow lagoons turn turquoise through the transparent surface, because the ray's path in the water is short.
  - **Over-under split:** the camera sits at the waterline.
- `scene.background` becomes the sky dome when the camera is above water, and the existing water colour below.
- Regression check: with the camera below y = −1, renders must match before and after (a pixel diff of a few fixed seeds and poses).

### Surface shading

- The `Surface` fragment shader branches on `gl_FrontFacing`.
- **From above:** Fresnel reflection of the sky dome colour (analytic: zenith and horizon from daylight), sun or moon specular, foam on crests by gust and amp, and transmission so the seabed shows in the shallows.
- **From below:** unchanged (Snell window, glint).
- **Horizon ring:** a low-poly annulus from 350 m out to the far plane. The waves fade to flat beyond 500 m, the colour matches the far water, and the air haze hides the seam.

### Sky

- New `src/sky.js`: one inverted sphere that follows the camera, `depthWrite` off.
- An analytic gradient (zenith, horizon, sun halo), a sun disc, a moon disc with phase from the real date, stars at night, and cloud bands as a cheap 2D noise in the shader. Cloud cover and sky darkness come from weather.
- `daylight.js` keyframes gain columns for sky zenith, sky horizon and the sun disc colour (all four times of day).

### Above-water lighting and effects

- Camera above water: the hemisphere light and the sun use the plain daylight values (no `k` depth darkening, `main.js:517–518`).
- Shafts: their top moves from +3 to the surface, and they are hidden while the camera is above water.
- Marine snow and glowing plankton are discarded above y = 0.
- Bubbles burst at the waterline.

### Camera near the surface

- When the lens is within ±0.25 m of the local waterline, a meniscus line is drawn across the image.
- After the camera leaves the water, an overlay of water droplets on the lens fades out over about 1.5 s.
- The overlay is baked into snapshots, like the lens cracks are.

### Far plane

- When the camera is above water, the far plane grows from 320 m to 2,500 m and the near plane goes from 0.1 to 0.2 for depth precision.
- `capture-view.js` follows the same rule.

## 4. Islands

### Placement

- Three new place types: `islet`, `volisland`, `cay`.
- They are not in `RATES`. Each type has its own rng stream (`mulberry32(hash2(ix * 131 + 83 + k, iz * 7 + 23, seed * 31 + 0x1517))`, k = 0/1/2 per type), the same pattern as `trailAt` (`biomes.js:598`).
- Rate: roughly 0.05–0.3 per km² by type. Sub profiles tilt them:
  - The Manta finds more islets.
  - The Squid finds more volcanic islands.
  - The Lemon finds more cays.
- A site must have a seabed shallow enough for its kind:
  - islet: base depth ≤ 25 m
  - cay: on or next to a `bigreef`, or ringing a lagoon
  - volcanic island: from any depth up to the profile's reach, rising from a cone
- An island removes any ordinary place inside its footprint, as run canyons do. Everything else stays bit-identical. Verify by hashing `featuresNear` and `heightAt` outside the footprints for seeds 1–13 and 77 on all four profiles before and after.
- No change to saves: islands are a pure function of (seed, profile, cell), and the game stores no map state.

### Shape

- `heightL` keeps `min(h, -6)` except inside an island footprint. There the island's own height function is blended in with a smooth min/max over a skirt, so the 1.6 m heightfield carries the shore.
  - **Islet:** a rocky dome 5–40 m across and 3–25 m tall, plus sea-stack decor (reusing `landmarks-rock.js` stacks) that rises above the water. Grassy caps.
  - **Volcanic island:** a cone 100–300 m across, its summit 30–90 m above the water, with a crater and a smoke plume (reuse the GPU smoke from `canyon.js` / vents). Black sand beach, ash slopes, a lava trickle on the steepest flank at night.
  - **Cay or atoll:** a low sand cay 1–3 m high on a reef flat, with 3–12 palms. Variant: a ring of cays around a lagoon 4–8 m deep.
- Terrain shading gains a land branch for y > 0: dry sand, grass, ash, rock, with a dark wet band 0.6 m above the waterline. There are no caustics above the water.

### Far view

- Island LOD: islands beyond the 5×5 chunk window but within 2.5 km are drawn as one low-poly mesh per island, generated from its parameters.
- `featuresNear` with a type filter scans the needed cells. The island rng is cheap: about 400 cells, and the results are cached per cell.
- These meshes are visible only when the camera is above water, since the water fog hides them below.

### Encyclopedia

New Terrain group **Islands**, with pages for Rocky islet, Volcanic island and Coral cay / atoll. Each unlocks from a `shot.landmarks` entry of that type, photographed from above or below water.

## 5. Animals

| Animal | Behaviour | Where |
|---|---|---|
| Dolphins | Porpoising: at cruise speed, a pod member leaves the water in a 0.6–1.2 m arc every few seconds. The `fauna.js:682` clamp becomes per-species | `fauna.js` cluster, per-species `breach` flag |
| Humpback, orca | Rare full breach: rise from 15–20 m, leave the water up to two-thirds of the body, crash down on the side (big splash, a sound audible underwater). Also spouts (a blow cone) when breathing at the surface | whale group files |
| Flying fish (new) | Schools of 4–20. Near a moving sub they burst out, glide 20–50 m just above the waves and drop back in | `groups/pelagic.js`, new sheet |
| Seabirds (new group `groups/birds.js`) | Brown gull and laughing gull (resting on the water, circling cays), brown booby (plunge-dives: the bird hits the water and a bubble trail shows underwater), frigatebird (soaring over islands), wandering albatross (open sea, far from islands, gliding along wave crests), Atlantic puffin (cold profile, near islets), brown pelican (near cays) | instanced, flap shader like the other fauna |
| Seals, sea lions, walruses | New haul-out state on islet rocks: lying, lifting the head, sliding in when the sub comes fast. Haul-out spots come from the islet's flat patches | `groups/pinnipeds.js` |
| Green turtle | Nests on cay beaches at night and dawn, crawls back to the sea | turtle group |
| Sally Lightfoot crab | Spawns on islet rocks up to 1.5 m above the waterline (true to its lore sheet) | `groups/crabs.js` |
| Sunfish, dugong | Already reach the surface. No change except the waterline from `sea.js` | |

Every animal at the surface uses `sea.waterline` instead of a fixed −1.5 m. All new fish and birds get encyclopedia sheets in EN and DE.

New ★★★ moments:
- a humpback in mid-breach
- a booby at the moment it enters the water
- dolphins in mid-air
- a flying fish gliding
- a seal hauled out on an islet at dusk
- an over-under shot of an island with reef below

## 6. Photography and economy

- `scorePhoto`: `depth` becomes `max(0, -eyeY)`, so nothing breaks for an eye above water. The photo meta text reads "at the surface" or "N m above the waves" (in a leap).
- New pricing factors, registered with `registerSetting` (multiplier 1 by default):
  - **over-under:** about 1.3×, when the frame holds both media with the waterline between 30% and 70% of its height
  - **airborne:** about 1.25×, for a shot taken while the sub or the subject is out of the water
- Commissions (`commission-gen.js`): new rules for a seabird, a breaching whale, an island at dusk, and dolphins porpoising. They are only offered once the player has surfaced at least once.
- Logbook: number of leaps, highest leap, islands seen. The level-ups are unchanged.

## 7. Audio

- `audio.js` gets an air bus: a wind noise band (by weather), waves lapping (by amp), gull and tern calls near islands, and a splash on every crossing.
- Medium crossfade over 0.15 s when the camera crosses the waterline. Above water the underwater wash and pad are cut. The engine hum switches to an airier, less lowpassed sound.
- Whale song is heard muffled, about −18 dB, while the camera is above water (`whalesong.js`).

## 8. HUD and input

- The depth gauge shows "0 m · surfaced" when floating, and "+N.N m" while airborne.
- Ballast blow button and key (see §2).
- With the rise lever held at the surface, the sub floats. To dive again, lower the lever. No new control is needed.

## 9. Settings and debug (`registerSetting`)

The defaults reproduce the current behaviour where it applies: the world hash is unchanged when the island multiplier is 0.

- surface trim `B`, air drag, gravity scale, ballast impulse and recharge
- island rate multiplier (0 = none), with teleport to the nearest islet, volcanic island or cay
- breach rate multiplier, and spawn helpers: `__game.birds.spawnNear(...)`, `__game.whales.breachNow()`
- far plane above water, air haze density

## 10. Performance (mobile WebView)

- New draw calls: sky (1), horizon ring (1), island LODs (usually 0–3), bird instances (1 per species in view).
- Waves on the CPU: about 10 samples per frame.
- The fog patch adds a few ALU operations per fragment. Only one branch: no extra work when the whole ray is in one medium.
- The far plane grows only above water, where the water fog no longer hides the 5×5 chunk window. The air haze and island LODs fill the distance. The chunk window is unchanged.

## 11. Phases (each one shippable)

1. **Surface core:**
   - `sea.js`
   - buoyancy and gravity model
   - floating and natural leaps
   - splashes and droplets
   - medium fog patch
   - sky and surface shading from above
   - horizon ring
   - shafts, snow and plankton gated by medium
   - HUD gauge
   - audio crossfade
   - the mini sub floating
2. **Ballast blow** equipment, tiers I and II.
3. **Islands:**
   - generator and hashing check
   - heightfield lift and land shading
   - beaching
   - LODs
   - encyclopedia pages
4. **Animals:**
   - porpoising and whale breaches and spouts
   - flying fish
   - seabirds
   - haul-outs, nesting turtles, shore crabs
   - sheets and stars
5. **Photography and economy:** pricing factors, commissions, logbook.

## Risks

- **Fog patch regressions:** every material goes through it. Mitigation: a pixel diff of fixed underwater poses before and after phase 1.
- **Island footprints vs bit-identical places:** use their own rng and only remove places inside footprints, as for run canyons and ruins, with the hashing check before merging.
- **Wave sync drift:** if the CPU and shader waves differ, the sub floats visibly above or below the water. Mitigation: one generated constant table, and a throwaway check that compares `waveHeight` with a GPU readback at a few points.
- **Stuck on land:** the beaching slide back (§2) must also work on volcanic black-sand slopes and on cay rims inside lagoons.
