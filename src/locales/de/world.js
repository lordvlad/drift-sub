import { registerContent, registerStrings } from '../../i18n.js';
import { FLORA_DE } from './world-flora.js';
import { TERRAIN_DE, TERRAIN_GROUPS_DE } from './world-terrain.js';
import { WRECKS_DE } from './world-wrecks.js';

// German encyclopedia pages for the flora, terrain and rare-wreck tabs (ids = the English data sets).
registerContent('de', 'flora', FLORA_DE);
registerContent('de', 'terrain', TERRAIN_DE);
registerContent('de', 'wrecks', WRECKS_DE);
// Terrain group headings (the English `group` strings).
registerStrings('de', TERRAIN_GROUPS_DE);
