/**
 * Feature plug-ins. A feature is a module exporting { name, init(game), update?(dt, game) }.
 * Add yours by importing it here and listing it in FEATURES. `game` is built in main.js (see `game` there).
 */
import donate from './features/donate.js';
import sync from './features/sync.js';   // optional device sync: the title screen entry and its dialog (src/sync/, docs/sync-design.md)
import logbook from './features/logbook.js';
import wardrobe from './features/wardrobe.js';
import submarine from './features/submarine.js';
import gallery from './features/gallery.js';
import { equipment } from './features/equipment.js';
import commissions from './features/commissions.js';
import deep from './groups/deep.js';
import places from './features/places.js';
import pelagic from './groups/pelagic.js';
import pinnipeds from './groups/pinnipeds.js';
import dugong from './groups/dugong.js';
import manatee from './groups/manatee.js';
import cuttlefish from './groups/cuttlefish.js';
import whaleshark from './groups/whaleshark.js';
import sunfish from './groups/sunfish.js';
import shellfish from './groups/shellfish.js';
import crabs from './groups/crabs.js';
import cephalopods from './groups/cephalopods.js';
import jellies from './groups/jellies.js';
import birds from './groups/birds.js';   // seabirds above the waves, and the flying fish page (late species of pelagic.js): their pages come after every other group's
import turtles from './groups/turtles.js';   // green turtles: swimmers, and nesting turtles on the beaches of cays at night (page after the seabirds')
import echinoderms from './groups/echinoderms.js';   // sea stars, sea urchins and sea cucumbers (their pages come after the turtle's)
import gastropods from './groups/gastropods.js';   // sea slugs and snails, and the blue dragon at the surface (their pages come after the echinoderms')
import crustaceans from './groups/crustaceans.js';   // lobsters, a mantis shrimp, barnacles and krill swarms (their pages come after the gastropods')
import mangroveShore from './groups/mangrove-shore.js';   // mudskippers, fiddler crabs and upside-down jellyfish of the mangrove coast (their pages come after the crustaceans')
import mangroveFish from './groups/mangrove-fish.js';   // archerfish, mangrove fry, tarpon and juvenile lemon sharks of the mangrove coast (their pages come after the mangrove shore animals')
import penguins from './groups/penguins.js';   // emperor, Adelie and gentoo penguins: rafts at sea, colonies on islands, icebergs and floes (their pages come after the mangrove coast's)
import miniHud from './features/mini-hud.js';   // mini-game HUD mode: hides the HUD except what a game keeps, see features/mini-hud.js
import pursuit from './features/pursuit.js';
import dance from './features/dance.js';
import canyon from './features/canyon.js';
import plankton from './features/plankton.js';
import splash from './features/splash.js';   // splash particles, foam rings, camera shake; gates marine snow and shafts by the camera medium
import wake from './features/wake.js';   // ripples, bow wave and wake ribbons, hull spray, wet hull (needs the splash feature's `game.splash.hull`)
import lens from './features/lens.js';   // lens droplets after surfacing and the meniscus at the waterline (also baked into snapshots)
import whales from './features/whales.js';   // game.whales (breachNow / blowNow) and the whale blow puffs, see fauna.js, breach.js, spout.js
import flora from './encyclopedia/flora.js';   // registers the Encyclopedia Flora tab at import time
import terrain from './encyclopedia/terrain-pages.js';   // registers the Encyclopedia Terrain tab at import time
import wrecks from './encyclopedia/wrecks.js';   // registers the Encyclopedia Wrecks tab at import time (rare wrecks, src/wrecks)
import ruins from './features/ruins.js';   // ruins.rarity debug setting (sunken ruins: biomes.js, landmarks-ruins.js)
import seamap from './features/seamap.js';   // discovered-map storage (IndexedDB), see features/seamap.js
import currents from './features/currents.js';   // ocean currents: discovery, HUD arrow, debug API (field: src/currents.js, physics: sub.js), see features/currents.js
import currentFx from './features/current-fx.js';   // currents you can see: drifting snow and bubbles, flow streaks inside a current
import climate from './features/climate.js';   // zone names, the zone-change message (game.climateInfo), see features/climate.js
import mangrove from './features/mangrove.js';   // the mangrove coast: murky water over the flat, the shallow-water hint, see features/mangrove.js
import navHud from './features/nav-hud.js';   // navigation overlays (compass ribbon, minimap, target chip, waypoint marker, beacon button), see features/nav-hud.js
import map from './features/map.js';   // the Map panel (key 8, Full map item), see features/map.js
import autopilot from './features/autopilot.js';   // the autopilot: flies to the map target, offline catch-up, see features/autopilot.js and src/autopilot/
import resume from './features/resume.js';   // resume where you left off: the periodic position write and the sub swap flush, see src/resume.js
import debug from './features/debug.js';   // hidden developer menu (ten quick lamp taps), see features/debug.js
import surface from './features/surface.js';   // surface physics, game side: trim gurgle, launch / placeBelowSurface debug hooks
import islandLod from './features/island-lod.js';   // far view of islands beyond the chunk window (above water only)
import icebergs from './features/icebergs.js';   // icebergs: floating places of the polar seas (meshes, sway, colliders, bergy bits), game.ice for the animals on the ice
import seaice from './features/seaice.js';   // sea ice floes at the polar surface (needs game.ice)
export const FEATURES = [donate, sync, logbook, wardrobe, submarine, gallery, commissions, equipment, surface, icebergs, seaice, deep, jellies, places, pelagic, pinnipeds, dugong, manatee, cuttlefish, whaleshark, sunfish, shellfish, crabs, cephalopods, birds, turtles, echinoderms, gastropods, crustaceans, mangroveShore, mangroveFish, penguins, miniHud, pursuit, dance, canyon, plankton, splash, wake, lens, whales, islandLod, flora, terrain, wrecks, ruins, seamap, currents, currentFx, climate, mangrove, navHud, map, autopilot, resume, debug];
