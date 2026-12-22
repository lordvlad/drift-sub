/**
 * Climate zones, the player side (the field is src/climate.js, the species affinities src/data/climates.js).
 *   - ONE source of the zone names: `zoneLabel(zone)` (translated 'tropical' / 'subtropical' / 'temperate' / 'polar'; German Tropen, Subtropen, gemäßigte Zone, Polarmeer). The minimap, the Map panel
 *     (cursor readout, Climate layer legend) and this feature all use it; `game.climateInfo = { zoneLabel, sample, fmtTemp }` is the same for the console.
 *   - The calm zone-change message: every 2 s the active sub's zone is sampled (`climateAt`, one reusable object). The zone only changes when the new one's weight exceeds 0.6 (hysteresis, so a
 *     sub that wiggles along an ecotone says nothing). A change to another zone says 'The water is getting cooler.' (the new zone is further from the tropics) or '... warmer.', once per
 *     transition and at most once per 5 minutes (a change inside the window is remembered silently). The first sample after the title screen, after a teleport (a jump of more than 600 m between
 *     two samples) or after the debug setting `world.climate` changed only stores the zone. Nothing is said, and nothing is sampled, while a panel is open or in the camera view.
 */
import { t } from '../i18n.js';
import { climateAt, climateEpoch } from '../climate.js';
import { ZONES } from '../data/climates.js';

const CFG = { every: 2, hold: 0.6, gapMs: 5 * 60 * 1000, jump: 600, showMs: 5200 };
const PANEL = '.fpanel:not([hidden]), #donate:not([hidden])';

/** the translated name of a zone id ('polar' | 'temperate' | 'subtropical' | 'tropical') */
export const zoneLabel = (zone) => (zone === 'polar' ? t('polar') : zone === 'temperate' ? t('temperate') : zone === 'subtropical' ? t('subtropical') : t('tropical'));

/** a sea temperature in degrees C as text, whole degrees: '27 °C', '\u22121 °C' (a real minus sign; German '27\u00a0°C') */
export const fmtTemp = (temp) => { const r = Math.round(temp); return t('{v} °C', { v: r < 0 ? '\u2212' + -r : String(r) }); };

const S = { w: {} }, Q = { w: {} };   // the zone sampler of this feature, and the one `sample` hands out
/** the climate at a frame position in a shared object (copy what you keep): { lat, eff, warm, zone, zi, w, hemi, temp } */
export const sample = (x, z) => climateAt(x, z, Q);

let acc = 0, last = -1, fresh = true, ep = -1, lx = 0, lz = 0, said = -Infinity;

const feature = {
  name: 'climate',
  init(game) {
    game.climateInfo = { zoneLabel, sample, fmtTemp };
  },
  update(dt, game) {
    acc += dt; if (acc < CFG.every) return;
    acc = 0;
    if (!document.getElementById('intro').classList.contains('gone')) { fresh = true; return; }   // the title screen: the next sample starts over
    if (game.viewfinder || (game.album && game.album.isOpen) || (game.encyclopedia && game.encyclopedia.isOpen) || document.querySelector(PANEL)) return;
    const a = game.active; if (!a) return;
    const x = a.pos.x, z = a.pos.z, e = climateEpoch();
    const c = climateAt(x, z, S);
    if (e !== ep || Math.hypot(x - lx, z - lz) > CFG.jump) fresh = true;   // the field changed or the sub was moved: store, never announce
    ep = e; lx = x; lz = z;
    if (fresh) { fresh = false; last = c.zi; return; }
    if (c.zi === last || c.w[ZONES[c.zi]] <= CFG.hold) return;
    const cooler = c.zi < last; last = c.zi;
    const now = performance.now();
    if (now - said < CFG.gapMs) return;
    said = now;
    game.say(cooler ? 'The water is getting cooler.' : 'The water is getting warmer.', CFG.showMs);
  },
};
export default feature;
