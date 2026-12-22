/**
 * The mangrove coast, the player side (the place is biomes-islands.js `mangrove`, its decor landmarks-islands.js, the helpers src/mangrove.js).
 *   - Murk: four times a second the camera is tested against the flats of mangrove coasts (`fogAt`); `mgFog.k` eases toward it (about 0.7 s) and main.js `updateWater` makes the water inside the flat greener,
 *     browner and 240% denser (a bump of the one fog density, nothing per object). Nothing is sampled while no island is near (`near(x, z).isles` is a cached list).
 *   - The shallow-water hint: the first time the sub (not the mini sub) sits on the bottom of a mangrove flat for 0.6 s it says, once per device (`localStorage['drift-hint-mangrove']`), that the flat is too shallow
 *     for the sub, and that the mini sub fits through when the active sub owns one. Grounding there is soft (sub.js: no damage below 0.8 m/s of impact, the beached hull slides back down the flat's gentle slope),
 *     reversing out works as on any shoal.
 */
import { mgFog, fogAt, mangroveAt, flatDepth } from '../mangrove.js';

const CFG = { every: 0.25, ease: 1.4, hold: 0.6, shallow: 2.4, showMs: 6200 };
const KEY = 'drift-hint-mangrove';
let acc = 0, target = 0, held = 0, said = false;
try { said = localStorage.getItem(KEY) === '1'; } catch {}

const feature = {
  name: 'mangrove',
  init(game) { game.mangrove = { fog: mgFog, said: () => said, forget() { said = false; try { localStorage.removeItem(KEY); } catch {} } }; },
  update(dt, game) {
    acc += dt;
    if (acc >= CFG.every) { acc = 0; const p = game.camera.position; target = fogAt(game.field, p.x, p.z); }
    if (mgFog.k !== target) { mgFog.k += (target - mgFog.k) * (1 - Math.exp(-dt * CFG.ease)); if (Math.abs(mgFog.k - target) < 0.002) mgFog.k = target; }
    if (said) return;
    const a = game.active;
    if (!a || game.detached || !a.grounded) { held = 0; return; }
    held += dt; if (held < CFG.hold) return;
    held = 0;
    if (!mangroveAt(game.field, a.pos.x, a.pos.z) || flatDepth(game.field, a.pos.x, a.pos.z) > CFG.shallow) return;
    said = true; try { localStorage.setItem(KEY, '1'); } catch {}
    let mini = false; try { mini = !!game.fleet.stats().mini; } catch {}
    game.say(mini ? 'It is too shallow for the sub here. The mini sub fits through.' : 'It is too shallow for the sub here.', CFG.showMs);
  },
};
export default feature;
