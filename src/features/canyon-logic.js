/**
 * Pure rules of the canyon run (features/canyon.js): the geometry of a run canyon's centre line, which end a run starts at, the progress along the line, when a run ends,
 * and the per-canyon records. No DOM, no three.js: the unit tests (tools/canyon) import this file.
 *
 * A canyon c (`makeCanyon`) has a centre line `pts` (x, z pairs), its length `total` and TWO ENDS. An end is a marker line: the plane perpendicular to the axis through the
 * smoker that stands there, with the unit vector (dx, dz) pointing into the canyon. The run can be flown either way: the end the sub crosses INTO the canyon is the
 * start (dir +1 from the line's first point, -1 from its last), the other end is the finish. Progress is the distance along the centre line from the start.
 */
import { edgeA, edgeB, CT_RAMP } from '../crevice.js';

export const RULES = {
  gate: 40,          // m: the start line is crossed from at most this far outside it (a bigger jump is a teleport, not a crossing)
  startAbove: 14,    // m: highest above the ground at the start line (the first metres are the open seabed, not a crevice)
  rimAbove: 4,       // m above the rim that still counts as inside the crevice
  side: 3,           // m beyond the rim half-width that still counts as inside
  outTime: 2,        // s outside before the run ends
  stallTime: 60,     // s without progress before the run ends
  progressStep: 2,   // m of new progress that count as moving on (resets the stall clock)
  backTrack: 70,     // m the sub may fall back behind its best progress before the run ends (it has turned around)
  minDist: 30,       // m: a shorter run is not recorded
};

/** derived data of a run canyon from its line ({ pts, len, total, dep }) and the half width at half depth `hwm` */
export function makeCanyon(line, hwm) {
  const { pts, len, total } = line, cum = [0];
  for (let i = 0; i < len.length; i++) cum.push(cum[i] + len[i]);
  const n = pts.length, k = len.length - 1;
  const ends = [
    { x: pts[0], z: pts[1], dx: (pts[2] - pts[0]) / len[0], dz: (pts[3] - pts[1]) / len[0] },
    { x: pts[n - 2], z: pts[n - 1], dx: (pts[n - 4] - pts[n - 2]) / len[k], dz: (pts[n - 3] - pts[n - 1]) / len[k] },
  ];
  let cx = 0, cz = 0;
  for (let i = 0; i < n; i += 2) { cx += pts[i]; cz += pts[i + 1]; }
  return { pts, len, cum, total, dep: line.dep || null, hwm, ends, cx: cx / (n / 2), cz: cz / (n / 2) };
}

/** the crevice depth (m) at distance s along the line of c: line.dep interpolated */
export function depthAt(c, s) {
  if (!c.dep) return 0;
  const i = segOf(c, s), l = c.len[i], t = l > 0 ? Math.min(1, Math.max(0, (s - c.cum[i]) / l)) : 0;
  return c.dep[i] + (c.dep[i + 1] - c.dep[i]) * t;
}
/** rim half-width (m) at distance s along the line */
export const rimAt = (c, s) => edgeB(depthAt(c, s), c.hwm);
/** floor half-width (m) at distance s along the line */
export const floorAt = (c, s) => edgeA(depthAt(c, s), c.hwm);
function segOf(c, s) { let i = 0; const n = c.len.length; while (i < n - 1 && c.cum[i + 1] <= s) i++; return i; }

/** result of project(): d = distance from the line (m; beyond an end it is the distance from the end's marker LINE extended), s = along the line (below 0 / above total beyond the ends), p = nearest point, n = left unit normal */
export const newProj = () => ({ d: 0, s: 0, px: 0, pz: 0, nx: 0, nz: 1 });
/**
 * nearest point of the centre line to (x, z), searching only the segments that overlap [lo, hi] m along it; the first and the last segment continue straight past their end
 * (so `s` is negative before the first point and above `total` after the last one and `d` is the sideways distance from the marker line's axis there). Writes and returns `out`.
 */
export function project(c, x, z, lo = -1e9, hi = 1e9, out = newProj()) {
  const p = c.pts, last = c.len.length - 1; let bd = 1e18;
  for (let i = 0, s = 0; i + 3 < p.length; i += 2, s++) {
    if (c.cum[s + 1] < lo) continue;
    if (c.cum[s] > hi) break;
    const ax = p[i], az = p[i + 1], ex = p[i + 2] - ax, ez = p[i + 3] - az, l = c.len[s];
    let u = l > 0 ? ((x - ax) * ex + (z - az) * ez) / (l * l) : 0;
    if (s !== 0 && u < 0) u = 0;
    if (s !== last && u > 1) u = 1;
    const qx = ax + ex * u, qz = az + ez * u, dx = x - qx, dz = z - qz, d2 = dx * dx + dz * dz;
    if (d2 < bd) { bd = d2; out.s = c.cum[s] + u * l; out.px = qx; out.pz = qz; out.nx = l > 0 ? -ez / l : 0; out.nz = l > 0 ? ex / l : 1; }
  }
  out.d = Math.sqrt(bd);
  return out;
}

/** how far (m) a point is inside the canyon beyond the marker line of end `e` (negative = outside): u; w = sideways offset from the centre line's axis there */
export const endU = (c, e, x, z) => { const E = c.ends[e]; return (x - E.x) * E.dx + (z - E.z) * E.dz; };
export const endW = (c, e, x, z) => { const E = c.ends[e]; return -(x - E.x) * E.dz + (z - E.z) * E.dx; };

/**
 * did the sub cross the marker line of end `e` INTO the canyon between (px, pz) and (x, z)? It must have been outside (u <= 0) within `gate` m of the line, be inside (u > 0) now
 * and cross within the corridor's width (the rim half-width at that end plus RULES.side).
 */
export function crossedIn(c, e, px, pz, x, z, rules = RULES) {
  const u0 = endU(c, e, px, pz), u1 = endU(c, e, x, z);
  if (!(u0 <= 0 && u1 > 0) || u0 < -rules.gate) return false;
  const t = u0 / (u0 - u1), cx = px + (x - px) * t, cz = pz + (z - pz) * t;   // where the path meets the line
  return Math.abs(endW(c, e, cx, cz)) <= rimAt(c, e === 0 ? 0 : c.total) + rules.side;
}

/** progress along the line (m) for a run that started at end `dir` (+1 = the first point, -1 = the last): the distance from that end */
export const progress = (dir, s, total) => (dir > 0 ? s : total - s);
/** the run's direction when it started by crossing end e: end 0 flies the line forwards, end 1 backwards */
export const dirOf = (e) => (e === 0 ? 1 : -1);

/** a fresh run state */
export const newRun = (dir, total, p0 = 0) => ({ dir, total, far: Math.max(0, p0), mark: Math.max(0, p0), out: 0, stall: 0, tau: 0 });
/**
 * one step of a run (dt seconds): p = the sub's progress now (may be below 0 or above the total beyond the lines), inside = it is in the corridor. Updates r (far = the best progress,
 * mark = the progress at the last reset of the stall clock, out = seconds outside, stall = seconds without progress, tau = the clock) and returns the end kind when the run is over:
 *   'done'    the far marker line has been crossed (inside the corridor)
 *   'left'    outside the corridor for RULES.outTime, or turned back more than RULES.backTrack m
 *   'stalled' no progress for RULES.stallTime
 * or null while it goes on.
 */
export function stepRun(r, dt, p, inside, rules = RULES) {
  r.tau += dt;
  if (inside) {
    r.out = 0;
    if (p > r.far) r.far = p;
    if (r.far > r.mark + rules.progressStep) { r.mark = r.far; r.stall = 0; }   // (slow steps add up: progress is counted from the last mark)
  } else r.out += dt;
  r.stall += dt;
  if (inside && r.far >= r.total) { r.far = r.total; return 'done'; }
  if (r.out > rules.outTime) return 'left';
  if (p < r.far - rules.backTrack) return 'left';
  if (r.stall > rules.stallTime) return 'stalled';
  return null;
}

/**
 * is the sub inside the corridor? d = distance from the centre line, s = along it (or progress: pass the line distance), y = sub height, rim = the higher bank, floor = the ground under the sub.
 * Inside: within the rim half-width plus RULES.side of the line, and not more than RULES.rimAbove above the rim; on the two ramps (CT_RAMP + 12 m at each end, where the crevice is still shallow
 * or already over) there is no height limit: a sub may fly out over the lip and still cross the finish line.
 */
export function insideCorridor(c, s, d, y, rim, floor, rules = RULES) {
  if (d > rimAt(c, Math.min(c.total, Math.max(0, s))) + rules.side) return false;
  const mouth = s < CT_RAMP + 12 || s > c.total - CT_RAMP - 12;
  return mouth || y <= Math.max(rim + rules.rimAbove, floor + 6);
}

// ───────────────────────────── records, one entry per canyon ─────────────────────────────
/** a run as stored: { done, time (s), dist (m along the canyon), t (Date.now()) } */
/** is run a better result than run b? A finished run beats an unfinished one; finished runs: the lower time; unfinished: the greater distance, then the lower time */
export function better(a, b) {
  if (!b) return true;
  if (!a) return false;
  if (a.done !== b.done) return a.done;
  if (a.done) return a.time < b.time;
  return a.dist > b.dist || (a.dist === b.dist && a.time < b.time);
}

/**
 * add a run to a canyon's entry (null = the first run there): `best` is the best result, `last` the most recent one. Returns { entry, isBest }; the entry is a new object.
 * meta: { id, x, z, total } of the canyon (kept from the first run).
 */
export function addRun(entry, run, meta) {
  const r = { done: !!run.done, time: run.time, dist: run.dist, t: run.t };
  if (run.pic) r.pic = run.pic;
  const isBest = better(r, entry && entry.best);
  const e = entry ? { ...entry } : { id: String(meta.id), x: meta.x, z: meta.z, total: meta.total, n: 0 };
  e.best = isBest ? r : entry.best; e.last = r; e.n = (entry ? entry.n || 0 : 0) + 1;
  return { entry: e, isBest };
}

/** the canyons of a record set, most recent run first (`order: 'best'`: finished canyons first, fastest first, then by distance) */
export function sortEntries(list, order = 'recent') {
  const a = list.slice();
  if (order === 'best') a.sort((p, q) => (better(p.best, q.best) ? -1 : better(q.best, p.best) ? 1 : 0) || q.last.t - p.last.t);
  else a.sort((p, q) => q.last.t - p.last.t);
  return a;
}

const num = (v) => Number.isFinite(v);
const okRun = (r) => r && num(r.time) && num(r.dist) && num(r.t);
/** a stored entry, or null when it is not one */
export function cleanEntry(e) {
  if (!e || e.id == null || !okRun(e.best) || !okRun(e.last) || !num(e.total) || !num(e.x) || !num(e.z)) return null;
  const run = (r) => ({ done: !!r.done, time: r.time, dist: r.dist, t: r.t, ...(r.pic ? { pic: String(r.pic) } : {}) });
  return { id: String(e.id), x: e.x, z: e.z, total: e.total, n: num(e.n) ? e.n : 1, best: run(e.best), last: run(e.last) };
}

/** parse the localStorage value of 'drift-canyon': { v: 2, canyons: { id: entry } } -> a Map. The old format (an array of runs without a canyon) and anything unreadable give an empty Map. */
export function parseStore(raw) {
  const m = new Map();
  try {
    const j = JSON.parse(raw || 'null');
    if (!j || Array.isArray(j) || j.v !== 2 || !j.canyons || typeof j.canyons !== 'object') return m;
    for (const k of Object.keys(j.canyons)) { const e = cleanEntry(j.canyons[k]); if (e) m.set(e.id, e); }
  } catch { /* unreadable: no records */ }
  return m;
}
export const serializeStore = (m) => JSON.stringify({ v: 2, canyons: Object.fromEntries([...m].map(([k, e]) => [k, e])) });

/** merge two stored values (sync pull): every canyon of either side stays; of two entries the better best wins, the later last run wins, counts take the larger */
export function mergeStores(local, remote) {
  const a = parseStore(local), b = parseStore(remote);
  if (!b.size) return a.size ? serializeStore(a) : remote;
  for (const [id, e] of b) {
    const o = a.get(id);
    if (!o) { a.set(id, e); continue; }
    a.set(id, { ...o, best: better(e.best, o.best) ? e.best : o.best, last: e.last.t > o.last.t ? e.last : o.last, n: Math.max(o.n || 0, e.n || 0) });
  }
  return serializeStore(a);
}

/** m:ss.s: 83.4 -> '1:23.4' (`dec` = the decimal separator) */
export function fmtClock(s, dec = '.') {
  s = Math.max(0, s); const t = Math.floor(s * 10 + 1e-6), m = Math.floor(t / 600), r = t - m * 600;
  return `${String(m).padStart(2, '0')}:${String(Math.floor(r / 10)).padStart(2, '0')}${dec}${r % 10}`;
}
