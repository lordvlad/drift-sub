/**
 * Ruins feature: the debug setting 'ruins.rarity' (a multiplier of the odds of a sunken-ruin trail, 1 = the default world; 0 removes them, more only ADDS trails) and
 * the sonar names. The places themselves are made in biomes.js (ruin trails and cities), drawn in landmarks-ruins.js, priced in photo.js.
 */
import { registerSetting } from '../settings.js';
import { bus } from '../bus.js';

let rarity = 1, places = null;
registerSetting({ id: 'ruins.rarity', group: 'Places', label: 'Sunken ruins rarity (x)', type: 'number', min: 0, max: 40, step: 0.5, value: 1, apply: (v) => { rarity = v; if (places) places.setRuinRarity(v); } });

export default {
  name: 'ruins',
  init(game) {
    places = game.field.places;
    if (rarity !== 1) places.setRuinRarity(rarity);   // a stored value from an earlier session (the registration ran before the game existed)
    bus.on('setting', (id) => { if (id === 'ruins.rarity') game.terrain.reset(); });   // the ground around the sub is made again
  },
};
