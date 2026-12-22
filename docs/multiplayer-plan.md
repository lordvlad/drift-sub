# Multiplayer: design context (not implemented)

Status: planning notes from the design discussion. Nothing here is built. Read together with `docs/sync-design.md` (device sync) and the seeded-fauna work (phase 0 below).

## Goal

Two things, both optional and friends only:

1. **Swimming in the same sea.** Several players see each other's subs in one world, and the same animals.
2. **Sending things around.** Photos (and places) go from one player to another.

Relaxing tone stays: no competition, no leaderboards, no chat beyond simple emotes, no pay-to-win, no ads. Pearls remain the only currency. Hidden mini games (barracuda pursuit, manta jelly dance, canyon run) are never mentioned in multiplayer UI or texts.

## Constraints and decisions

- **No backend of ours.** This keeps the privacy promise. Google's Play multiplayer APIs are deprecated and Play Games Services Saved Games is capped at ~3 MB, so Play services are not used at all.
- **Transport: WebRTC data channels.** Candidates for the handshake (signalling):
  - **Trystero** (serverless, uses public relays such as Nostr / BitTorrent trackers / MQTT brokers for the handshake): fits "no server of ours" best, no single third party to disappear. Preferred.
  - **PeerJS**: simple, but its default signalling is the community-run PeerJS cloud (a third-party dependency). Self-hosting its server would be our own backend again, so not that.
  - **Manual signalling** (QR / pasted offer and answer): truly serverless, clunky, good as a fallback for a two-player invite.
- **Opt-in with friend codes only.** No public lobby. A player starts or joins a session with a short invite code; the code derives the signalling room. Disclose plainly before the first connection: WebRTC reveals IP addresses to the peers and the handshake / STUN servers see them. A relay (TURN) would hide that but costs money, so none is used: connections can fail behind some mobile carrier NATs (estimate about one in five). Show a calm failure message with the reason.
- **Small groups:** 2 to 6 players as a mesh, one of them the **host** (the one whose sea is visited).
- **Same sea = same seed.** Terrain, places, regions and islands are pure functions of the seed (`src/world.js`, `src/biomes.js`, `src/regions.js`). A guest simply uses the host's seed while visiting. The guest's own kept world (`localStorage drift-seed`, `src/main.js`) is not touched; what the guest discovers while visiting is stored under the host's seed in `drift-seamap` (already keyed by seed), regions persist the same way (`drift-regions-<seed>`).
- **Shared clock and weather.** The host sends its world time offset (day / night comes from the real clock today, `src/daylight.js`) and its weather state (live weather differs per player today, `src/weather.js`). Guests follow the host while visiting. Sea state (`sea.js`) follows weather.
- **No shared economy.** Pearls earned in a visited world stay in the guest's own wallet and are never transferred. Nothing a peer sends can change a wallet, fleet or album except the explicit postcard flow below. This removes the need for anti-cheat.

## What is shared in a session

Phase 1 (ghost subs):
- Each player's active sub (type, paint / decals, lamp state, position, orientation, speed, thrust, depth). Position and orientation at 10 Hz, interpolated. Sub model + paint scheme are looked up locally from ids (no geometry sent).
- Ocean currents (`src/currents.js`) are a pure function of the seed and the position, so they need no replication: ghost subs see the same flow and drift the same way. A ghost's pose is sent as the ground position (`pos`), which already includes the carrying; its speed and thrust are the motion through the water (`sub.vel`), the ground velocity is `sub.gvel`. The discovered stretches (`drift-currents-<seed>`) are per player.
- Names (player chosen, short), simple emotes (lamp flashes, a horn-like ping sound).
- Shared buoys: buoys dropped while in a session are visible to everyone in it (nav.js beacons, name + lat / long); each player may keep a copy.
- The world is round (`src/world-size.js`, a torus of 79,872 m): peers exchange CANONICAL coordinates (`wrap`) and every player shows them shifted into their own unbounded frame (`frameShift(c, near)`), so two players on different laps still see each other at the short-way distance; ghost poses, shared buoys and targets therefore travel as canonical x, z. Spawn-plan sids, place ids and map tile keys are canonical too, so a site, a place and a tile are the same thing for every peer whatever lap each is on.
- Minimap / rail / map panel show other players as small markers with their name; the map panel's target list can target a player.

Phase 2 (animals, see below):
- Host-authoritative animal replication.

Phase 3 (postcards, see below).

## Animals: seeded spawns plus host-authoritative replication

Full determinism of fauna is expensive: animals react to the sub (shy, flee, curious pods, bow riding, haul-out seals), so their state depends on who is watching; true determinism would need fixed time steps, seeded RNG everywhere, analytic paths, and sine / exp results can differ between engines (Safari vs Chrome). Chosen route:

0. **Phase 0 (do first, also useful alone): seeded randomness in fauna.** Replace `Math.random` in `src/fauna.js` (about 28 uses), `src/groups/*.js` (about 90), `src/breach.js`, plankton etc. by per-entity seeded streams; make **spawn tables** a pure function of (seed, 256 m cell or 64 m chunk, time window) so the same species stand in the same places for everyone, and repeated visits to a spot show the same cast. Gains: reproducible bug reports and tests, a sea that feels the same on all devices, and a cheap base for replication. Behaviour after spawn stays reactive (not deterministic).
1. **Replication:** the host runs the simulation. Fauna treats every connected sub (local + ghosts) as a sub (nearest-sub logic, fear, curiosity). Every animal instance within ~250 m of any player is streamed to guests at 5 to 10 Hz: id, group, species, position, yaw, pitch, roll, a few shape params (bend, tail beat phase, flags such as `breaching`, `leaping`, `haul-out`), quantized to 16 bits. Rough budget: 50 animals x 20 bytes x 8 Hz = 8 KB/s per guest. Guests run no fauna simulation, only the existing instanced meshes fed from snapshots with interpolation. Each group (`src/groups/*`, `src/fauna.js`, `src/breach.js`) needs a `remote` mode: skip `update`, apply snapshot, keep animation shader time local.
2. **Photos of replicated animals:** scoring already reads the visible spots of the local fauna objects; with replicas it works unchanged. A replica needs the same fields the scorer uses (`breaching`, `leaping`, `info.plunge`, `air`, ...).
3. **Stable ids:** each spawned animal gets an id derived from (cell, slot, spawn window) so snapshots can reference it across despawn / respawn.

## Postcards (sending things)

- Works only when both players are online in the same session (data channel). No mailbox: that would be a server.
- A postcard = the album record (JPEG blob incl. the existing XMP metadata, species list, depth, date), a short note, the sender's name, optional place (lat / long, target for the nav kit).
- **Received copies are unsellable** (user decision). Flag the stored record `received: true, from: <name>`: no sell button (sell action refuses it, same pattern as pinned pictures, `album.saleLocked`), no commission credit, no gallery visitor payouts (it can be displayed in the gallery but earns nothing), no encyclopedia star / page credit (the animal was not photographed by this player), counts against the album slots like any picture, may be deleted. The album shows "from <name>" under the picture (metadata list below the image, not an overlay).
- Chunked transfer with progress and cancel; size limit per card; receiver must accept (calm prompt, never auto-stores).
- Place cards: coordinates (lat / long via `src/nav.js`) become a target or a buoy on accept.

## UI placement (open)

- Session setup lives with the sync setup in a **Settings panel** (see `docs/sync-design.md`): "Play together": start (shows the invite code and a QR), join (type / scan a code), leave. In session a small status line at the top of the minimap area shows names; no badges on icons. Messages through `notify()`.
- Players list and postcard sending: a panel opened from a top-bar round button that appears only while in a session (key to be assigned; Alt hint badge like other buttons).

## Protocol sketch

- Channels: `state` (unreliable, unordered: ghost sub poses, animal snapshots), `events` (reliable: join / leave, hello with version + sub + paint + name, buoys, emotes, weather / time sync every 10 s), `bulk` (reliable, chunked: postcards).
- Versioned hello `{ proto, build, seed, name, sub, paint, decals }`; mismatching `proto` refuses politely.
- Host migration: none in v1; if the host leaves the session ends with a calm message.
- Time: host sends `{ t: world clock, weather }`; guests offset their own clocks, snapshots carry host time for interpolation.

## Risks

- Connection failures on mobile networks without TURN (disclose, offer retry, offer manual QR signalling).
- Public signalling relays can be slow or down: try several (Trystero supports multiple strategies), time out calmly.
- Bandwidth / CPU on phones with 6 players plus replicated animals: cap players, cap replicated animals by distance, drop to 5 Hz under load.
- Version skew between players (different builds): proto check; replication needs matching species tables.
- IP exposure (inherent): opt-in, friends only, disclosed.
- Fauna refactor size (phase 0 and the `remote` mode): do it group by group behind the seeded RNG first.

## Phases

0. Seeded randomness and seeded spawn tables in fauna (started now).
1. Session layer: invite code, handshake (Trystero), hello, ghost subs, shared buoys, names, time and weather sync.
2. Animal replication (`remote` mode per group).
3. Postcards (received flag, album display, unsellable rules).
4. Polish: emotes, reconnect, QR signalling fallback, session settings.
