/**
 * Navigation model shared by the nav HUD (features/nav-hud.js) and the map panel: geographic coordinates, bearings, distances, the target and the buoys.
 *
 * World <-> geographic: the world is a small globe (world-size.js). 360 degrees of longitude = WORLD_P metres, so 1 degree = 221.9 m (about 222 m) on both axes; from the equator to a pole it is a
 * quarter lap (19,968 m). North is -z, east is +x. Longitude is a plain ramp that wraps at +-180. Latitude is a TRIANGLE wave of z: going north past +90 the latitude falls again (the
 * label shows the latitude of the mirrored point) and the longitude label jumps by 180 degrees (you went over the pole); south of -90 likewise. Both repeat every WORLD_P, exactly like
 * the terrain, so a label belongs to the canonical place and is the same in every lap. The origin (latitude -45..45, longitude -180..180) is a hash of the seed: the same seed always
 * gives the same coordinates. The map store keeps tiles in metres; only the display converts.
 * Frames: the sub moves in an unbounded frame (world-size.js). Targets and buoys are stored CANONICAL (`wrap`), shown at the copy nearest to the player (`frameShift`); bearings and
 * distances take the short way round (`delta`). `fromGeo` / `parseCoords` answer in the frame of the position last given to `setNear` (trackSample does it every frame): of the
 * places that carry a coordinate (every lap, and the two sides of a pole) the nearest one.
 * Beacons ('buoys') and the bearing rail switch persist: beacons per fixed seed in localStorage 'drift-beacons-<seed>' (a random seed is a new world on every load: kept in
 * memory only), the rail switch in 'drift-nav-rail'. Events on the bus: 'nav' { what: 'target' | 'beacons' | 'rail' }.
 */
import { lang, t } from './i18n.js';
import { bus } from './bus.js';
import { WORLD_P, wrap, frameShift, delta, dist as wsDist } from './world-size.js';

const MAX_BEACONS = 12, BASE_BEACONS = 2;   // the Navigation kit includes BASE_BEACONS buoys; extension items raise the cap (setBeaconCap) up to MAX_BEACONS
/** degrees per metre (both axes) */
export const DEG_PER_M = 360 / WORLD_P;
/** metres per degree: 221.87 */
export const M_PER_DEG = WORLD_P / 360;
let cap = BASE_BEACONS;
let seed = 0, fixed = false, lat0 = 0, lon0 = 0;
let beacons = [], target = null, nextId = 1;
const NEAR = { x: 0, z: 0 };

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const emit = (what) => bus.emit('nav', { what });

/** call once with the field seed and whether it came from ?seed=N */
export function initNav(s, isFixed) {
  seed = s | 0; fixed = !!isFixed;
  // origin: latitude -45..45, longitude -180..180 (a mulberry-style hash of the seed, stable across runs)
  let a = (seed ^ 0x9e3779b9) >>> 0; const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  lat0 = (r() - 0.5) * 90; lon0 = (r() - 0.5) * 360;
  beacons = []; target = null; nextId = 1;
  if (fixed) try { const j = JSON.parse(localStorage.getItem('drift-beacons-' + seed) || 'null'); if (j) { beacons = (j.b || []).slice(0, MAX_BEACONS).map((b) => { b.x = wrap(b.x); b.z = wrap(b.z); return b; }); nextId = j.n || beacons.length + 1; } } catch {}
}
const save = () => { if (fixed) try { localStorage.setItem('drift-beacons-' + seed, JSON.stringify({ b: beacons, n: nextId })); } catch {} };
export const navSeed = () => seed;
/** true when the seed came from ?seed=N: the world (and what is stored per seed) is kept between visits */
export const navFixed = () => fixed;
/** the geographic origin (z = 0, x = 0) of the seed: { lat, lon } in degrees */
export const navOrigin = (out = {}) => { out.lat = lat0; out.lon = lon0; return out; };

// ---- geographic conversion ----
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

const dec = (s) => (lang() === 'de' ? s.replace('.', ',') : s);
function dm(v, pad) {   // 12°34,52′ (degrees, decimal minutes, minutes rounded to 0.01)
  const a = Math.abs(v); let d = Math.floor(a), m = Math.round((a - d) * 60 * 100) / 100;
  if (m >= 60) { m = 0; d++; }
  return String(d).padStart(pad, '0') + '°' + dec(m.toFixed(2).padStart(5, '0')) + '′';
}
export const fmtLat = (lat) => dm(lat, 2) + ' ' + (lat >= 0 ? 'N' : 'S');
export const fmtLon = (lon) => { lon = ((lon + 540) % 360) - 180; return dm(lon, 3) + ' ' + (lon >= 0 ? 'E' : 'W'); };
/** "12°34,52′ N" and "045°12,31′ E" for a world position */
export function fmtPos(x, z) { const g = toGeo(x, z); return { lat: fmtLat(g.lat), lon: fmtLon(g.lon) }; }

/** parse "12 34.52 N 045 12.31 E", "12°34,52′N 45°12,31′E", "12.5754 N 45.2052 E" or signed decimals "-12.5 45.2" -> { x, z } or null */
export function parseCoords(str) {
  const s = String(str || '').toUpperCase().replace(/[°′'"]/g, ' ').replace(/,/g, '.').trim();
  const m = s.match(/^(-?\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?\s*([NS])?\s*[;\s]\s*(-?\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?\s*([EW])?$/);
  if (!m) return null;
  const val = (d, mn, h, neg) => { let v = Math.abs(parseFloat(d)) + (mn ? parseFloat(mn) / 60 : 0); if (parseFloat(d) < 0 || h === neg) v = -v; return v; };
  const lat = val(m[1], m[2], m[3], 'S'), lon = val(m[4], m[5], m[6], 'W');
  if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return fromGeo(lat, lon);
}

// ---- bearing, distance (the short way round the world: world-size.js delta) ----
/** true bearing in degrees 0..359.99 (0 = north = -z, 90 = east = +x) from (fx, fz) to (tx, tz), along the shortest way round the world */
export function bearing(fx, fz, tx, tz) { const b = Math.atan2(delta(fx, tx), -delta(fz, tz)) * 180 / Math.PI; return (b + 360) % 360; }
/** heading of a forward vector (x, z) in degrees (a direction, not a place: nothing wraps) */
export const headingOf = (fx, fz) => (Math.atan2(fx, -fz) * 180 / Math.PI + 360) % 360;
/** signed smallest angle b - a in degrees, -180..180 */
export const angleDiff = (a, b) => ((b - a + 540) % 360) - 180;
/** distance between two frame points the short way round */
export const dist = wsDist;
export const fmtBearing = (b) => String(Math.round(b) % 360).padStart(3, '0') + '°';
/** "340 m" below 1 km, then "1,2 km" (one decimal) */
export const fmtDist = (m) => (m < 1000 ? Math.round(m) + ' m' : dec((m / 1000).toFixed(m < 10000 ? 1 : 0)) + ' km');
/** "−34 m" signed vertical difference to a target depth (negative = deeper) */
export const fmtDepthDiff = (dy) => (dy < 0 ? '−' : '+') + Math.round(Math.abs(dy)) + ' m';

// ---- bearing rail (the arc across the top centre, drawn by features/equipment-hud.js; the minimap tap toggles it, persisted) ----
let rail = true;
try { rail = localStorage.getItem('drift-nav-rail') !== '0'; } catch {}
export const railOn = () => rail;
export function setRail(v) { rail = !!v; try { localStorage.setItem('drift-nav-rail', rail ? '1' : '0'); } catch {} emit('rail'); }

// ---- target ----
/** target: { kind: 'beacon' | 'landmark' | 'point', id, name, x, z, y? } or null */
export const getTarget = () => target;
export function setTarget(t) { target = t ? { kind: t.kind || 'point', id: t.id, name: t.name || '', x: wrap(t.x), z: wrap(t.z), y: t.y } : null; emit('target'); }   // stored canonical: the copy nearest to the player is the one shown (frameShift)
export const clearTarget = () => setTarget(null);

// ---- beacons ----
export const MAX = MAX_BEACONS, BASE = BASE_BEACONS;
/** how many buoys may exist at once (2 with the Navigation kit, up to 12 with the buoy extensions); set from fleet.stats().buoys */
export const beaconCap = () => cap;
export function setBeaconCap(n) { const c = clamp(Math.floor(n) || BASE_BEACONS, BASE_BEACONS, MAX_BEACONS); if (c !== cap) { cap = c; emit('beacons'); } }
export const getBeacons = () => beacons;
/** drop a beacon at (x, z, y); returns it, or null when `beaconCap()` buoys already exist (the UI then offers the shop extension or asks to remove one). The name defaults to 'Beacon N' (the UI translates the prefix) */
export function addBeacon(x, z, y = 0, name) {
  if (beacons.length >= cap) return null;
  const b = { id: nextId++, name: name || '', x: wrap(Math.round(x * 10) / 10), z: wrap(Math.round(z * 10) / 10), y: Math.round(y * 10) / 10, t: Date.now() };   // canonical: the same buoy in every lap
  beacons.push(b); save(); emit('beacons'); return b;
}
export function renameBeacon(id, name) { const b = beacons.find((q) => q.id === id); if (b) { b.name = String(name || '').slice(0, 24); save(); emit('beacons'); } }
export function removeBeacon(id) {
  const i = beacons.findIndex((q) => q.id === id); if (i < 0) return;
  beacons.splice(i, 1); save();
  if (target && target.kind === 'beacon' && target.id === id) clearTarget();
  emit('beacons');
}
/** display name of a beacon: its own name, else 'Buoy <id>' (translated; the id is stable, so a name never changes when another beacon is removed) */
export const beaconName = (b) => b.name || t('Buoy') + ' ' + b.id;
/** display name of a target: a beacon target follows the beacon's current name; others use their own name, else 'Position' */
export function targetName(tg) {
  if (tg.kind === 'beacon') { const b = beacons.find((q) => q.id === tg.id); if (b) return beaconName(b); }
  return tg.name || t('Position');
}

// ---- track (where the sub has been this session; the minimap and the map panel draw it). Points are in the sub's own unbounded frame, so the line never jumps at the seam; the map draws it at every visible copy of the world ----
const TRACK_N = 600, TRACK_GAP = 10, TRACK_MS = 3000;   // 600 points: one per 10 m of travel or 3 s at most
const trk = new Float32Array(TRACK_N * 2), trkT = new Float64Array(TRACK_N);
let trkHead = 0, trkLen = 0, trkLast = 0;
/** record the sub's position (call every frame; points come at most every 3 s and at least 10 m apart); also the position `fromGeo` / `parseCoords` answer near */
export function trackSample(x, z) {
  NEAR.x = x; NEAR.z = z;
  const now = Date.now();
  if (trkLen) { const i = ((trkHead - 1 + TRACK_N) % TRACK_N) * 2; if (now - trkLast < TRACK_MS || Math.hypot(x - trk[i], z - trk[i + 1]) < TRACK_GAP) return; }
  trk[trkHead * 2] = x; trk[trkHead * 2 + 1] = z; trkT[trkHead] = trkLast = now;
  trkHead = (trkHead + 1) % TRACK_N; if (trkLen < TRACK_N) trkLen++;
}
export const trackLen = () => trkLen;
/** point i of the track, 0 = oldest; fills and returns `out` ({ x, z, t } with t = Date.now() of the sample) */
export function trackAt(i, out = {}) {
  const k = (trkHead - trkLen + i + TRACK_N * 2) % TRACK_N;
  out.x = trk[k * 2]; out.z = trk[k * 2 + 1]; out.t = trkT[k]; return out;
}
export function trackClear() { trkHead = trkLen = 0; }
