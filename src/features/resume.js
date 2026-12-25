/**
 * Resume where you left off, game side (the logic and the key scheme are src/resume.js; main.js creates `game.resume`, restores the sub before the first frame and registers the hide / pagehide flush):
 * the periodic write of the sub's position (about every 5 s while it moved) and the flush after a sub swap.
 */
export default {
  name: 'resume',
  init(game) {
    game.bus.on('swap', () => game.resumeFlush('swap'));
  },
  update(dt, game) {
    game.resume.tick(game.resumeState());
  },
};
