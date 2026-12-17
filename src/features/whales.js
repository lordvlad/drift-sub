/**
 * Surface whales: exposes `game.whales` (breachNow / blowNow test helpers, see Fauna in src/fauna.js) and animates the blow puffs (src/spout.js).
 * Breaches and porpoising live in fauna.js, the arc in src/breach.js; both emit bus 'splash'.
 */
export default {
  name: 'whales',
  init(game) { game.whales = game.fauna.whales; },
  update(dt, game) { game.fauna.spouts.update(Math.min(dt, 0.1), 1 - game.daylight.darkness); },
};
