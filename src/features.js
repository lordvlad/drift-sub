/**
 * Feature plug-ins. A feature is a module exporting { name, init(game), update?(dt, game) }.
 * Add yours by importing it here and listing it in FEATURES. `game` is built in main.js (see `game` there).
 */
import donate from './features/donate.js';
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
import cuttlefish from './groups/cuttlefish.js';
import whaleshark from './groups/whaleshark.js';
import sunfish from './groups/sunfish.js';
import shellfish from './groups/shellfish.js';
import crabs from './groups/crabs.js';
import cephalopods from './groups/cephalopods.js';
import jellies from './groups/jellies.js';
import pursuit from './features/pursuit.js';
import dance from './features/dance.js';
import canyon from './features/canyon.js';
import plankton from './features/plankton.js';
import flora from './encyclopedia/flora.js';   // registers the Encyclopedia Flora tab at import time
import terrain from './encyclopedia/terrain-pages.js';   // registers the Encyclopedia Terrain tab at import time
import wrecks from './encyclopedia/wrecks.js';   // registers the Encyclopedia Wrecks tab at import time (rare wrecks, src/wrecks)
import ruins from './features/ruins.js';   // ruins.rarity debug setting (sunken ruins: biomes.js, landmarks-ruins.js)
import seamap from './features/seamap.js';   // discovered-map storage (IndexedDB), see features/seamap.js
import debug from './features/debug.js';   // hidden developer menu (ten quick lamp taps), see features/debug.js
export const FEATURES = [donate, logbook, wardrobe, submarine, gallery, commissions, equipment, deep, jellies, places, pelagic, pinnipeds, dugong, cuttlefish, whaleshark, sunfish, shellfish, crabs, cephalopods, pursuit, dance, canyon, plankton, flora, terrain, wrecks, ruins, seamap, debug];
