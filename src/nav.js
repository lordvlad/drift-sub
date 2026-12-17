/**
 * Navigation model shared by the nav HUD (features/nav-hud.js) and the map panel: geographic coordinates, bearings, distances, the target and the buoys.
 *
 * World <-> geographic: a plain equirectangular grid with a per-seed origin. North is -z, east is +x. 1' of latitude = 1852 m; longitude uses cos(lat0) of the origin,
 * a constant, so the mapping is linear and exactly invertible (a coordinate typed in lands on the same spot). The origin is a hash of the seed: the same seed always
 * gives the same coordinates. The map store keeps tiles in metres; only the display converts.
 * Beacons ('buoys') and the bearing rail switch persist: beacons per fixed seed in localStorage 'drift-beacons-<seed>' (a random seed is a new world on every load: kept in
 * memory only), the rail switch in 'drift-nav-rail'. Events on the bus: 'nav' { what: 'target' | 'beacons' | 'rail' }.
 */
import { lang, t } from './i18n.js';
import { bus } from './bus.js';

const M_PER_MIN = 1852, MAX_BEACONS = 12, BASE_BEACONS = 2;   // the Navigation kit includes BASE_BEACONS buoys; extension items raise the cap (setBeaconCap) up to MAX_BEACONS
let cap = BASE_BEACONS;
let seed = 0, fixed = false, lat0 = 0, lon0 = 0, kLon = 1;
let beacons = [], target = null, nextId = 1;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const emit = (what) => bus.emit('nav', { what });

/** call once with the field seed and whether it came from ?seed=N */
export function initNav(s, isFixed) {
  seed = s | 0; fixed = !!isFixed;
  // origin: latitude -40..40, longitude -180..180 (a mulberry-style hash of the seed, stable across runs)
  let a = (seed ^ 0x9e3779b9) >>> 0; const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  lat0 = (r() - 0.5) * 80; lon0 = (r() - 0.5) * 360; kLon = 1 / Math.cos(lat0 * Math.PI / 180);
  beacons = []; target = null; nextId = 1;
  if (fixed) try { const j = JSON.parse(localStorage.getItem('drift-beacons-' + seed) || 'null'); if (j) { beacons = (j.b || []).slice(0, MAX_BEACONS); nextId = j.n || beacons.length + 1; } } catch {}
}
const save = () => { if (fixed) try { localStorage.setItem('drift-beacons-' + seed, JSON.stringify({ b: beacons, n: nextId })); } catch {} };

// ---- geographic conversion ----
/** metres -> { lat, lon } in decimal degrees */
export function toGeo(x, z, out = {}) { out.lat = lat0 - z / M_PER_MIN / 60; out.lon = lon0 + x / M_PER_MIN / 60 * kLon; return out; }
/** decimal degrees -> { x, z } in metres */
export function fromGeo(lat, lon, out = {}) { out.z = (lat0 - lat) * 60 * M_PER_MIN; out.x = (lon - lon0) * 60 * M_PER_MIN / kLon; return out; }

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

// ---- bearing, distance ----
/** true bearing in degrees 0..359.99 (0 = north = -z, 90 = east = +x) from (fx, fz) to (tx, tz) */
export function bearing(fx, fz, tx, tz) { const b = Math.atan2(tx - fx, -(tz - fz)) * 180 / Math.PI; return (b + 360) % 360; }
/** heading of a forward vector (x, z) in degrees */
export const headingOf = (fx, fz) => bearing(0, 0, fx, fz);
/** signed smallest angle b - a in degrees, -180..180 */
export const angleDiff = (a, b) => ((b - a + 540) % 360) - 180;
export const dist = (ax, az, bx, bz) => Math.hypot(bx - ax, bz - az);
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
export function setTarget(t) { target = t ? { kind: t.kind || 'point', id: t.id, name: t.name || '', x: t.x, z: t.z, y: t.y } : null; emit('target'); }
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
  const b = { id: nextId++, name: name || '', x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, y: Math.round(y * 10) / 10, t: Date.now() };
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

// ---- track (where the sub has been this session; the minimap and the map panel draw it) ----
const TRACK_N = 600, TRACK_GAP = 10, TRACK_MS = 3000;   // 600 points: one per 10 m of travel or 3 s at most
const trk = new Float32Array(TRACK_N * 2), trkT = new Float64Array(TRACK_N);
let trkHead = 0, trkLen = 0, trkLast = 0;
/** record the sub's position (call every frame; points come at most every 3 s and at least 10 m apart) */
export function trackSample(x, z) {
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
