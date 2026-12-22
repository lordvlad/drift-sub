/**
 * Climate zones of the round world: a pure function of (world seed, x, z), never stored, identical on every device.
 *
 * The climate follows the NAVIGATION latitude (`toGeo(x, z).lat` of nav.js: a triangle wave of z, so a sub that sails over a pole comes down the far side into the climates of the other
 * hemisphere). The bands by |latitude| are tropical 0-23, subtropical 23-45, temperate 45-66 and polar 66-90 degrees; a lap of the world crosses all of them (a quarter lap = 90 degrees
 * = 19,968 m), the currents carry the player from one to the next. The borders are not straight: the effective latitude is |lat| + 5 degrees x a smooth, WORLD_P-periodic noise (octaves on
 * integer lattice maps, the same approach as the stream function of currents.js), so warm and cold stretches reach into the next zone like ocean currents and the borders wiggle by a kilometre
 * or so. Zone weights blend over about +-4 degrees (~900 m): w = differences of three smoothsteps, they are >= 0 and sum to 1.
 *
 *   initClimate(seed)                      once per world (main.js, next to initNav)
 *   climateAt(x, z, out?)                  frame coordinates (canonicalised inside); writes `out` (default: a shared object, copy what you keep) and returns it:
 *                                          { lat (signed nav latitude), eff (effective latitude |lat| + warp, degrees), warm 0 (polar) .. 1 (tropical),
 *                                            zone ('polar' | 'temperate' | 'subtropical' | 'tropical', the dominant one), zi (0..3 in that order), w { polar, temperate, subtropical, tropical },
 *                                            hemi (+1 north = lat >= 0 = the -z side, -1 south), temp (sea surface temperature, degrees C) }
 *   climateMul(sp | id, x, z)              blended affinity of a species at a place (data/climates.js): sum over the zones of w x affinity, hemisphere cut-off applied
 *   climateRow(sp | id)                    the affinity row of a species ({ a: [polar, temperate, subtropical, tropical], h: 0 | 1 | -1 }) or null
 *   zoneSpot(zone, hemi, nx, nz, out?)     the centre of the nearest zone stretch to (nx, nz) (frame): { x, z } (hemi: 1 north, -1 south, 0 either); for teleports and tests
 *
 * `warm` is the single number the look follows: each zone has a warmth (polar 0, temperate 0.4, subtropical 0.8, tropical 1) blended by the zone weights, so warm >= 0.75 is the subtropical
 * and tropical sea of the old game (nothing about its look changes), coral grows from warm 0.25 (a few hardy ones at 0.4) to full above 0.75. `temp` is -1.5 degrees C at a pole, 29 on the
 * equator (smooth in the effective latitude) with a gentle +-0.8 degree noise of its own.
 *
 * Debug setting `world.climate` (auto | tropical | subtropical | temperate | polar): forces the zone everywhere (weights, warm and temperature of the zone's core; the hemisphere stays the real one).
 * Nothing allocates per call: the last point is memoised and the results are written into the caller's object.
 */
import { hash2 } from './noise.js';
import { registerSetting } from './settings.js';
import { WORLD_P, wrap } from './world-size.js';
import { toGeo, fromGeo } from './geo.js';
import { ZONES, CLIMATE, CLADE_CLIMATE } from './data/climates.js';
import { cladeOf } from './data/clades.js';

/** upper edge (degrees of effective latitude) of the tropical, subtropical and temperate band, and the half-width of the ecotones */
export const BANDS = [23, 45, 66], ECO = 4;
/** the look of a zone core: warmth, sea surface temperature and the latitude of the core (zoneSpot) */
export const CORE = {
  polar: { warm: 0, temp: -0.5, lat: 78 }, temperate: { warm: 0.4, temp: 8.5, lat: 55.5 }, subtropical: { warm: 0.8, temp: 19, lat: 34 }, tropical: { warm: 1, temp: 27.6, lat: 11.5 },
};
const WARM = [CORE.polar.warm, CORE.temperate.warm, CORE.subtropical.warm, CORE.tropical.warm];
const TEMP = [CORE.polar.temp, CORE.temperate.temp, CORE.subtropical.temp, CORE.tropical.temp];
/** the largest shift of the isotherms (degrees of latitude) */
export const WARP_DEG = 5, TEMP_NOISE = 0.8;
/** noise octaves: integer lattice maps [a b c d] (u = (a x + b z) / P, v = (c x + d z) / P, the lattice has period gcd(a, b) in u and gcd(c, d) in v) and amplitude; wavelengths 8 to 16 km */
const WARP_OCT = [[5, 0, 0, 4, 1], [0, 6, 6, 0, 0.7], [10, 5, -5, 10, 0.45]];
const TEMP_OCT = [[0, 10, 10, 0, 1], [15, 5, -5, 15, 0.5]];

let forced = -1;   // zone index forced by the debug setting, -1 = auto
let mx = NaN, mz = NaN;   // the memoised point
let epoch = 0;     // bumped when the field changes (seed, forced zone): spawn sites cache their multiplier per epoch
export const climateEpoch = () => epoch;
const NAMES = ['auto', 'tropical', 'subtropical', 'temperate', 'polar'];
registerSetting({ id: 'world.climate', group: 'World', label: 'Climate zone (auto = by latitude; forces the zone everywhere for testing, the hemisphere stays real)', type: 'select', options: NAMES, value: 'auto',
  apply: (v) => { const i = NAMES.indexOf(v); forced = i <= 0 ? -1 : ZONES.indexOf(v); epoch++; mx = NaN; } });
/** the zone forced by the debug setting ('polar' ...) or null */
export const climateForced = () => (forced < 0 ? null : ZONES[forced]);

const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) { [a, b] = [b, a % b]; } return a; };
const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };
let warpO = [], tempO = [];
const prep = (list, salt, S) => list.map(([a, b, c, d, amp], i) => ({ a: a / WORLD_P, b: b / WORLD_P, c: c / WORLD_P, d: d / WORLD_P, nu: gcd(a, b) || 1, nv: gcd(c, d) || 1, amp, s: (S * 7919 + salt + i * 104729) | 0 }));
const ampSum = (list) => list.reduce((s, o) => s + o[4], 0);
const WARP_N = 1 / ampSum(WARP_OCT), TEMP_N = 1 / ampSum(TEMP_OCT);
const lat = (o, iu, iv) => (hash2(((iu % o.nu) + o.nu) % o.nu, ((iv % o.nv) + o.nv) % o.nv, o.s) >>> 8) / 8388608 - 1;
/** WORLD_P-periodic value noise of the octave list at a canonical point, about -1..1 */
function noise(list, x, z) {
  let v = 0;
  for (let i = 0; i < list.length; i++) {
    const o = list[i], u = o.a * x + o.b * z, w = o.c * x + o.d * z, iu = Math.floor(u), iv = Math.floor(w), fu = u - iu, fv = w - iv;
    const su = fu * fu * fu * (fu * (fu * 6 - 15) + 10), sv = fv * fv * fv * (fv * (fv * 6 - 15) + 10);
    const n00 = lat(o, iu, iv), n10 = lat(o, iu + 1, iv), n01 = lat(o, iu, iv + 1), n11 = lat(o, iu + 1, iv + 1);
    v += o.amp * (n00 + (n10 - n00) * su + (n01 - n00) * sv + (n00 - n10 - n01 + n11) * su * sv);
  }
  return v;
}

/** the world seed: the isotherm noise is per seed (the latitude itself comes from nav.js, which has its own per-seed origin) */
export function initClimate(seed) {
  const S = seed | 0;
  warpO = prep(WARP_OCT, 31, S); tempO = prep(TEMP_OCT, 733, S);
  epoch++; mx = NaN;
}
initClimate(0);

const R = { lat: 0, eff: 0, warm: 1, zone: 'tropical', zi: 3, w: { polar: 0, temperate: 0, subtropical: 0, tropical: 1 }, hemi: 1, temp: 27.6 };
const W = [0, 0, 1, 0], OUT = { lat: 0, eff: 0, warm: 1, zone: 'tropical', zi: 3, w: { polar: 0, temperate: 0, subtropical: 0, tropical: 1 }, hemi: 1, temp: 27.6 }, G = { lat: 0, lon: 0 };

/** fills R for the frame point (x, z); `fz` = forced zone index or -1 */
function compute(x, z, fz) {
  toGeo(x, z, G);
  const cx = wrap(x), cz = wrap(z), la = G.lat;
  let k = noise(warpO, cx, cz) * WARP_N * 1.7; k /= Math.sqrt(1 + k * k);   // smooth bound: |k| < 1
  let a = (la < 0 ? -la : la) + WARP_DEG * k; if (a < 0) a = 0;
  let temp;
  if (fz >= 0) { W[0] = W[1] = W[2] = W[3] = 0; W[fz] = 1; temp = TEMP[fz]; }
  else {
    const s1 = sstep(BANDS[0] - ECO, BANDS[0] + ECO, a), s2 = sstep(BANDS[1] - ECO, BANDS[1] + ECO, a), s3 = sstep(BANDS[2] - ECO, BANDS[2] + ECO, a);
    W[3] = 1 - s1; W[2] = s1 - s2; W[1] = s2 - s3; W[0] = s3;
    const t = a >= 90 ? 1 : a / 90, ts = t * t * (3 - 2 * t);
    temp = -1.5 + 30.5 * (1 - ts) + TEMP_NOISE * noise(tempO, cx, cz) * TEMP_N;
  }
  let zi = 0, wm = W[0], warm = W[0] * WARM[0];
  for (let i = 1; i < 4; i++) { warm += W[i] * WARM[i]; if (W[i] > wm) { wm = W[i]; zi = i; } }
  R.lat = la; R.eff = a; R.warm = warm; R.zi = zi; R.zone = ZONES[zi]; R.hemi = la >= 0 ? 1 : -1; R.temp = temp;
  R.w.polar = W[0]; R.w.temperate = W[1]; R.w.subtropical = W[2]; R.w.tropical = W[3];
}

/** the climate at a frame position; writes `out` (a shared object when omitted: copy what you keep) and returns it */
export function climateAt(x, z, out = OUT) {
  if (x !== mx || z !== mz) { compute(x, z, forced); mx = x; mz = z; }
  out.lat = R.lat; out.eff = R.eff; out.warm = R.warm; out.zone = R.zone; out.zi = R.zi; out.hemi = R.hemi; out.temp = R.temp;
  out.w.polar = R.w.polar; out.w.temperate = R.w.temperate; out.w.subtropical = R.w.subtropical; out.w.tropical = R.w.tropical;
  return out;
}

/** the tropical zone weight 0..1 at a frame position by LATITUDE ONLY: it ignores the debug-forced zone and leaves the memoised point alone (a place that depends on it, the mangrove coast of biomes-islands.js, must not move with a debug setting) */
export function tropicalNatural(x, z) { compute(x, z, -1); mx = NaN; return R.w.tropical; }

// ---- species affinity ----
const rows = new Map();
/** affinity row of a species or species id: { a: [polar, temperate, subtropical, tropical], h (hemisphere 1 / -1 / 0), flat (1 everywhere) } or null (no entry anywhere: climate neutral) */
export function climateRow(sp) {
  const id = typeof sp === 'string' ? sp : sp.id;
  let r = rows.get(id);
  if (r === undefined) {
    let e = CLIMATE[id];
    if (!e) { const c = CLADE_CLIMATE[cladeOf(typeof sp === 'string' ? { id } : sp).id]; e = c || null; }
    r = e ? { a: [e[0], e[1], e[2], e[3]], h: e[4] === 'n' ? 1 : e[4] === 's' ? -1 : 0, flat: false } : null;
    if (r) r.flat = r.h === 0 && r.a[0] === 1 && r.a[1] === 1 && r.a[2] === 1 && r.a[3] === 1;
    rows.set(id, r);
  }
  return r;
}
/** the multiplier (0..1.5) a species gets at the frame position (x, z): the zone weights x its affinities, times the hemisphere cut-off (smooth over +-5 degrees of latitude) */
export function climateMul(sp, x, z) {
  const r = climateRow(sp); if (!r || r.flat) return 1;
  if (x !== mx || z !== mz) { compute(x, z, forced); mx = x; mz = z; }
  const a = r.a; let m = W[0] * a[0] + W[1] * a[1] + W[2] * a[2] + W[3] * a[3];
  if (r.h !== 0) { const f = sstep(-5, 5, R.lat); m *= r.h > 0 ? f : 1 - f; }
  return m;
}

// ---- teleports (debug, tests) ----
const CS = { x: 0, z: 0 }, SS = { lat: 0, lon: 0 };
/**
 * The centre of the zone stretch nearest to the frame position (nx, nz): the core latitude of the zone (either hemisphere, or `hemi` 1 north / -1 south), the nearest copy over the pole fold and
 * round the world, then moved along z (within 1.5 km) to where the NATURAL zone weight is highest, so the wiggling borders do not matter. Ignores the debug-forced zone.
 */
export function zoneSpot(zone, hemi = 0, nx = 0, nz = 0, out = {}) {
  const zi = ZONES.indexOf(zone); if (zi < 0) return null;
  toGeo(nx, nz, SS);
  let best = null, bd = Infinity;
  for (const sgn of [1, -1]) {
    if (hemi && sgn !== hemi) continue;
    fromGeo(sgn * CORE[zone].lat, SS.lon, CS, nx, nz);
    const d = Math.hypot(CS.x - nx, CS.z - nz);
    if (d < bd) { bd = d; best = { x: CS.x, z: CS.z }; }
  }
  let bz = best.z, bw = -1, bdz = 0;
  for (let dz = -1500; dz <= 1500; dz += 50) {
    compute(best.x, best.z + dz, -1); const w = W[zi];
    if (w > bw + 1e-9 || (Math.abs(w - bw) <= 1e-9 && Math.abs(dz) < Math.abs(bdz))) { bw = w; bz = best.z + dz; bdz = dz; }
  }
  mx = NaN;   // the memo holds a scan point
  out.x = best.x; out.z = bz; return out;
}
