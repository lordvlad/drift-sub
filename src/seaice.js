/**
 * Sea ice floes: loose plates of ice at the surface of the polar sea, a pure function of (seed, cell, the polar weight at the cell centre): nothing is stored, nothing moves
 * (they only bob on the waves, in the vertex shader of features/seaice.js and with `sea.waterline` for the animals standing on them).
 *   - the plane is cut into 12 m cells (WORLD_P / 12 = 6656 per lap, canonical indices, so a plate one lap away is the same plate);
 *   - a cell holds one plate with the odds `0.65 x smoothstep(0.5, 0.9, w.polar) x pack(x, z)`: `pack` is a patchy density with a wavelength of a few hundred metres, so there are leads
 *     of open water and fields of close ice; the plate sits at 0.25-0.75 of the cell, radius 1.6-5.2 m (big ones are rarer), a yaw, a few cm of height offset (no z-fight between touching plates);
 *   - plates keep out of the icebergs (their footprint) and off the shore (the terrain is higher than -1 m there).
 * Free floes make nothing below `w.polar` 0.5, so a warm world never sees them and the zone border is a soft thinning.
 */
import { hash2 } from './noise.js';
import { WORLD_P, wrapIdx } from './world-size.js';
import { climateAt } from './climate.js';
import { vn3 } from './biomes-ice.js';
import { registerSetting } from './settings.js';

export const FLOE_CELL = 12, FLOE_N = WORLD_P / FLOE_CELL;
/** top of a plate over the waterline and its thickness under it (m): the geometry of models/iceberg.js floeGeometry */
export const FLOE_TOP = 0.14, FLOE_DEPTH = 0.4;
let K = 1;
registerSetting({ id: 'surface.floes', group: 'Surface', label: 'Sea ice floes: cover multiplier (x, 0 = none)', type: 'number', min: 0, max: 3, step: 0.1, value: 1, apply: (v) => { K = v; } });
const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };
const CL = { w: {} };

/**
 * The plate of cell (ix, iz) (frame indices) into `out` = [x, z, radius, yaw, offset (m)]; returns false when the cell holds none. No allocation.
 * `seed` = the world seed.
 */
export function floeCell(seed, ix, iz, out) {
  const wx = wrapIdx(ix, FLOE_N), wz = wrapIdx(iz, FLOE_N);
  const h = hash2(wx, wz, seed ^ 0x5ea1ce);
  const cx = (ix + 0.5) * FLOE_CELL, cz = (iz + 0.5) * FLOE_CELL;
  climateAt(cx, cz, CL);
  const pol = CL.w.polar;
  if (!(pol > 0.5)) return false;
  const kx = (wx + 0.5) * FLOE_CELL, kz = (wz + 0.5) * FLOE_CELL;   // canonical centre: the patches look the same one lap away
  const pack = 0.3 + 0.7 * (0.5 + 0.5 * vn3(kx / 240, 0.5, kz / 240, seed + 7)) * (0.6 + 0.4 * (0.5 + 0.5 * vn3(kx / 70, 2.5, kz / 70, seed + 11)));
  if ((h & 0xffff) / 65536 >= 0.65 * K * sstep(0.5, 0.9, pol) * pack) return false;
  const u1 = ((h >>> 16) & 0xff) / 255, u2 = ((hash2(wx, wz, seed ^ 0x2f7) >>> 0) & 0xffff) / 65536, u3 = ((hash2(wz, wx, seed ^ 0x3a1) >>> 0) & 0xffff) / 65536, u4 = ((hash2(wx + 3, wz, seed ^ 0x77b) >>> 0) & 0xffff) / 65536;
  out[0] = (ix + 0.25 + 0.5 * u1) * FLOE_CELL; out[1] = (iz + 0.25 + 0.5 * u2) * FLOE_CELL;
  out[2] = 1.6 + 3.6 * Math.pow(u3, 1.5); out[3] = u4 * 6.2832; out[4] = ((h >>> 24) & 0xff) / 255 * 0.04;
  return true;
}
