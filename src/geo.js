/**
 * Geographic coordinates of the round world (pure numbers, no browser dependencies: the climate field, the spawn plan and the tests use it; the navigation model of nav.js re-exports it).
 * 360 degrees of longitude = WORLD_P metres, so 1 degree = 221.9 m on both axes; from the equator to a pole it is a quarter lap (19,968 m). North is -z, east is +x. Longitude is a plain ramp
 * that wraps at +-180. Latitude is a TRIANGLE wave of z: going north past +90 the latitude falls again (the label shows the latitude of the mirrored point) and the longitude label jumps by
 * 180 degrees (you went over the pole); south of -90 likewise. The origin (z = 0, x = 0) has a latitude of -45..45 and a longitude of -180..180 (`setOrigin`, a hash of the seed made by `initNav`).
 */
import { WORLD_P, frameShift } from './world-size.js';

/** degrees per metre (both axes) */
export const DEG_PER_M = 360 / WORLD_P;
/** metres per degree: 221.87 */
export const M_PER_DEG = WORLD_P / 360;
let lat0 = 0, lon0 = 0;
const NEAR = { x: 0, z: 0 };

/** the geographic origin (z = 0, x = 0) of the world: degrees */
export function setOrigin(lat, lon) { lat0 = lat; lon0 = lon; }
export const navOrigin = (out = {}) => { out.lat = lat0; out.lon = lon0; return out; };

/** the frame position `fromGeo` / `parseCoords` answer near (set every frame by trackSample, or by hand in tests) */
export function setNear(x, z) { NEAR.x = x; NEAR.z = z; }
/** the unfolded latitude phi in degrees: lat0 - z * DEG_PER_M. It runs on without a bound; strip n = floor((phi + 90) / 180) is one hemisphere-wide band (even: the latitude is phi - 180 n, odd: 180 n - phi) */
const strip = (phi) => Math.floor((phi + 90) / 180);
/** metres -> { lat, lon } in decimal degrees (the latitude is a triangle wave of z, lon -180..180; past a pole lat folds back and lon jumps by 180) */
export function toGeo(x, z, out = {}) {
  const phi = lat0 - z * DEG_PER_M, n = strip(phi), odd = n & 1;
  out.lat = odd ? 180 * n - phi : phi - 180 * n;
  const l = lon0 + x * DEG_PER_M + (odd ? 180 : 0);
  out.lon = l - 360 * Math.floor((l + 180) / 360);
  return out;
}
/** decimal degrees -> { x, z } in metres: the position with that latitude and longitude nearest to (nx, nz) (default: setNear). Two places answer to every coordinate (the two sides of the pole fold), in every lap: the nearest one wins */
export function fromGeo(lat, lon, out = {}, nx = NEAR.x, nz = NEAR.z) {
  const zA = (lat0 - lat) / DEG_PER_M, xA = (lon - lon0) / DEG_PER_M;               // on the side with the same longitude ramp
  const zB = (lat0 - 180 + lat) / DEG_PER_M, xB = (lon - lon0 - 180) / DEG_PER_M;   // over the pole: latitude mirrored, longitude + 180
  const ax = xA + frameShift(xA, nx), az = zA + frameShift(zA, nz), bx = xB + frameShift(xB, nx), bz = zB + frameShift(zB, nz);
  const useA = lat <= -90 || (lat < 90 && Math.hypot(ax - nx, az - nz) <= Math.hypot(bx - nx, bz - nz));   // the poles themselves belong to one side only
  out.x = useA ? ax : bx; out.z = useA ? az : bz; return out;
}
/** the continuous pole coordinate of z: integer exactly on a pole line, so floor() of it changes when the sub goes over a pole (circ.js) */
export const poleQ = (z) => (lat0 - z * DEG_PER_M - 90) / 180;
