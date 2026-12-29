/**
 * Places: deterministic landmark features (big reefs, hydrothermal vents, magma rifts, volcanoes, caves, arches,
 * canyons, wrecks, rock gardens, trenches, drop-offs, seamount ridges, and the super rare sunken ruins: trails of ruin pieces leading to a city) on a 256 m cell grid.
 * Everything is a pure function of (seed, region profiles, x, z); only a small bounded cache of cells is kept.
 *
 * A profile is a submarine kind ('lemon' | 'manta' | 'barracuda' | 'squid'). It tilts the odds of every kind of place and the base
 * terrain character, but never zeroes anything: all places can occur for every sub. Each 256 m cell is made with the profile recorded for
 * it in regions.js (the sub that was active when the ground was first generated), so a swap never changes ground that already exists;
 * features that span cells (canyons, trenches, run canyons) belong to their origin cell's profile.
 */
import { mulberry32, hash2 } from './noise.js';
import { wrapCell } from './world-size.js';
import { CT_WALL, CT_RAMP, edgeA } from './crevice.js';
import { ROCK_RATES, createRockPlaces } from './biomes-rock.js';
import { pickRare, applyRare } from './wrecks/place.js';
import { bus } from './bus.js';
import { createIslandPlaces } from './biomes-islands.js';
import { createIcePlaces } from './biomes-ice.js';
import { registerSetting } from './settings.js';
import { coralK } from './climate-decor.js';
import { BIG_K, BIG_MAX_RAD } from './places-big.js';

export const CELL = 256;
const INV = 1 / CELL, CELL_KM2 = (CELL * CELL) / 1e6;
const EMPTY = [];

const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Terrain character per submarine kind. bias: mean depth shift (m, negative = deeper). reach: deepest seabed worth placing sub-oriented places on.
 *  runExtra: extra per-cell chance (on top of the canyon rate) of a run-canyon-only site (the crevices of the canyon run mini game, features/canyon.js). About 1 canyon in 4 is a run canyon anyway, but
 *  a crevice needs 400-700 m of seabed inside its profile's diveable window (base depth <= reach - the least crevice depth, see ctMinDepth), which is rare for the shallow-reach profiles (manta, barracuda), so
 *  every cell tries; lemon and squid have plenty of such ground and try in half / a third of the cells (the search is the expensive part of making a cell). See CONTRIBUTING.md for the measured distances. */
export const PROFILES = {
  lemon:     { id: 0, name: 'lemon',     bias: 0,   amp: 1,    detail: 1,    shelf: 0, rock: 0,     reef: 0.02,  reach: 58, runExtra: 1.0 },
  manta:     { id: 1, name: 'manta',     bias: 3,   amp: 1.1,  detail: 1.25, shelf: 0, rock: 0.08,  reef: 0.0,   reach: 44, runExtra: 1.0 },
  barracuda: { id: 2, name: 'barracuda', bias: -6,  amp: 0.8,  detail: 0.3,  shelf: 1, rock: -0.12, reef: -0.05, reach: 44, runExtra: 1.0 },
  squid:     { id: 3, name: 'squid',     bias: -20, amp: 1.1,  detail: 1,    shelf: 0, rock: 0.1,   reef: -0.03, reach: 92, runExtra: 1.0 },
};
export const PROFILE_IDS = Object.keys(PROFILES);

// Odds per km² for [lemon, manta, barracuda, squid]. Every entry stays > 0 so every kind of place can appear for every sub.
const RATES = {
  bigreef: [1.0, 1.0, 0.5, 0.45],
  vent:    [0.8, 0.7, 0.4, 2.4],
  magma:   [0.9, 0.9, 0.45, 2.4],
  volcano: [0.5, 0.5, 0.3, 1.8],
  cave:    [3.0, 7.0, 1.4, 2.4],
  arch:    [0.6, 2.2, 0.3, 0.5],
  canyon:  [0.5, 2.0, 0.25, 0.6],
  garden:  [0.55, 2.0, 0.3, 0.5],
  wreck:   [0.55, 1.6, 0.4, 0.5],
  trench:  [0.2, 0.2, 0.5, 1.7],
  dropoff: [0.4, 0.35, 1.9, 0.7],
  seamount:[0.3, 0.25, 1.7, 0.7],
};
Object.assign(RATES, ROCK_RATES);   // rare rock formations (stacks, blue holes, bridges, basalt, mushroom rocks, terraces)
// Seagrass meadows: appended after every other type so each older type keeps its own per-type rng stream (see rawFeatures) and every other place stays bit-identical.
// Sites need shallow, gentle, sandy seabed (about 4 % of the world is shallower than 22 m), so the roll is high; the shallow-site search filters it down.
RATES.meadow = [2.2, 3.0, 5.5, 7.0];

/** every place type with a rate (menu order: the RATES order) */
export const PLACE_TYPES = Object.keys(RATES);
// Debug settings (src/settings.js): per-type rarity multiplier applied to the per-cell roll threshold (x1 = the default world, bit-identical: p * 1). A larger
// value only ADDS places (the rng streams are untouched), 0 removes the type. 'run' scales the share of canyons that are run canyons (and the run-only band).
const PLACE_LABEL = { bigreef: 'Big reefs', vent: 'Hydrothermal vents', magma: 'Magma rifts', volcano: 'Volcanoes', cave: 'Caves', arch: 'Arches', canyon: 'Canyons', garden: 'Rock gardens', wreck: 'Wrecks',
  trench: 'Trenches', dropoff: 'Drop-offs', seamount: 'Seamount ridges', stacks: 'Sea-stack forests', bluehole: 'Blue holes', bridge: 'Natural bridges', basalt: 'Basalt fields', mushroom: 'Mushroom rocks', terrace: 'Terraces', meadow: 'Seagrass meadows' };
const RARITY = {};   // type -> multiplier (read by rawFeatures / wreckCands)
let RUN_K = 1;
for (const type of PLACE_TYPES) { RARITY[type] = 1; registerSetting({ id: 'places.' + type, group: 'Places', label: (PLACE_LABEL[type] || type) + ' rarity (x)', type: 'number', min: 0, max: 20, step: 0.1, value: 1, apply: (v) => { RARITY[type] = v; } }); }
registerSetting({ id: 'places.runcanyon', group: 'Places', label: 'Run canyons: share of canyons (x of 25 %)', type: 'number', min: 0, max: 4, step: 0.1, value: 1, apply: (v) => { RUN_K = v; } });

// ---- polylines --------------------------------------------------------------------------------------------------
function makeLine(pts) {
  const len = []; let total = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) { const l = Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]); len.push(l); total += l; }
  return { pts, len, total: total || 1 };
}
function walk(rng, x, z, ang, n, step, turn, jitter = 0) {
  const pts = [x, z];
  for (let i = 0; i < n; i++) {
    ang += (rng() - 0.5) * 2 * turn;
    const s = step * (0.7 + rng() * 0.6);
    x += Math.cos(ang) * s + (jitter ? (rng() - 0.5) * jitter : 0); z += Math.sin(ang) * s + (jitter ? (rng() - 0.5) * jitter : 0);
    pts.push(x, z);
  }
  return makeLine(pts);
}
/** a line centred on (cx, cz): walks half forward and half backward */
function centredWalk(rng, cx, cz, ang, n, step, turn, jitter) {
  const a = walk(rng, cx, cz, ang, n >> 1, step, turn, jitter), b = walk(rng, cx, cz, ang + Math.PI, n >> 1, step, turn, jitter);
  const pts = [];
  for (let i = b.pts.length - 2; i >= 2; i -= 2) pts.push(b.pts[i], b.pts[i + 1]);
  for (let i = 0; i < a.pts.length; i += 2) pts.push(a.pts[i], a.pts[i + 1]);
  return makeLine(pts);
}
let LD = 0, LT = 0, LS = 0; // nearest distance, position along line 0..1, side (+1 / -1)
function lineDist(L, x, z) {
  const p = L.pts; let best = 1e18, bt = 0, bs = 1, acc = 0;
  for (let i = 0, s = 0; i + 3 < p.length; i += 2, s++) {
    const ax = p[i], az = p[i + 1], ex = p[i + 2] - ax, ez = p[i + 3] - az, l = L.len[s];
    let t = l > 0 ? ((x - ax) * ex + (z - az) * ez) / (l * l) : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - (ax + ex * t), dz = z - (az + ez * t), d2 = dx * dx + dz * dz;
    if (d2 < best) { best = d2; bt = acc + t * l; bs = ex * dz - ez * dx >= 0 ? 1 : -1; }
    acc += l;
  }
  LD = Math.sqrt(best); LT = bt / L.total; LS = bs;
}

/**
 * @param seed world seed
 * @param base { height(x,z) (no features), rock(x,z), reef(x,z), n: {n1..n5} }
 */
export function createBiomes(seed, base) {
  // Noise inside a place is sampled in the canonical frame of the cell that made it: `(x - f.sx)`, `(z - f.sz)` where f.sx, f.sz = how far that cell's frame copy is from its canonical position (a multiple
  // of the world size, 0 inside the old world), so a place looks the same one lap later and is smooth across the seam. Arguments already local to a place (angles, offsets from its centre) use N as is.
  const N = base.n, N0 = N;
  const RG = base.regions;   // which profile made each cell (regions.js)
  let P = PROFILES.lemon;    // the profile of the cell whose places are being made right now (set by rawFeatures / wreckCands, restored after)
  const cells = new Map();
  // near() lists: two generations of NEAR_GEN cells (the current one, the previous one), so up to 2 * NEAR_GEN cells stay cached and a spread-out
  // set of callers (animals all over the map) does not thrash a single small cache
  const NEAR_GEN = 512;
  let nearA = new Map(), nearB = new Map();
  let mKey = NaN, mList = EMPTY;
  const ckey = (ix, iz) => (ix + 32768) * 65536 + (iz + 32768);

  // ---------------------------------------------------------------- site selection helpers
  const depthAt = (x, z) => -base.height(x, z);
  function site(rng, ix, iz, score, tries = 8) {
    let best = null, bs = -1;
    for (let k = 0; k < tries; k++) {
      const x = (ix + 0.12 + rng() * 0.76) * CELL, z = (iz + 0.12 + rng() * 0.76) * CELL;
      const s = score(x, z);
      if (s > bs) { bs = s; best = [x, z]; }
    }
    return best;
  }
  const avgDepth = (x, z, r) => (depthAt(x, z) * 2 + depthAt(x + r, z) + depthAt(x - r, z) + depthAt(x, z + r) + depthAt(x, z - r)) / 6;

  /**
   * Run canyon centre line (a CREVICE: canyon run mini game, features/canyon.js), grown from (cx, cz) in both directions: each 20 m step tries a handful of gentle
   * headings and takes the one whose BASE depth (no places, so no recursion) stays closest to the start depth and whose heading changes least. A side stops when
   * nothing stays within 10 m of the start depth, inside the depth window or clear of the walk so far (or when every candidate would put the line on a ridge or a steep
   * slope, see ridgeExcess); it also stops at the length it was given. The walked polyline is smoothed (a flyable line has only gentle bends) and must come out between CT_LEN[0]
   * and CT_LEN[1] m long, nearly straight (chord >= 0.75 of its length), inside the depth window everywhere and clear of every wreck candidate. line.ref holds the base seabed
   * height at every vertex (what runCarve measures the floor from), line.dep the crevice depth below it, line.cum the distance along the line.
   * A run canyon steers around wrecks (they are never dropped for it): steps whose segment comes within (wreck R + 3 hw) of a wreck candidate are rejected (wreckCands).
   */
  const CT_OFFS = [-0.5, -0.32, -0.15, 0, 0.15, 0.32, 0.5];
  // A run canyon floor (base depth + crevice depth) may reach P.reach + CT_FLOOR metres, so the base seabed along the line is at most reach - ctMinDepth() deep; sites tried per cell.
  // The shallow profiles (manta, barracuda: reach < 50) have a thinner diveable band, so their crevices are a little shallower and their walk may use shallower ground.
  const CT_FLOOR = 0, CT_TRIES = 6;
  const CT_RUN_SITES = 24, CT_RUN_TRIES = 8;   // run-only rolls (PROFILES.runExtra) search harder: a thin diveable band hides most sites from the default 8 samples
  const CH_DEV = 20, CH_MIN = 320;   // run site chord: depth deviation (m) and the least stretch (m) inside the window
  const CT_LEN = [400, 700], CT_SMOOTH = 8, CT_SLOPE = 14;   // length range (m), smoothing passes, flank slope limit (m); the ramp at each end and the wall slope (about 66 degrees) are in crevice.js
  const ctMinDepth = () => P.reach < 50 ? 4 : P.reach > 80 ? 24 : 18;     // the crevice is never shallower than this (m below its rim) ...
  const ctMaxDepth = () => P.reach < 50 ? 34 : 44;     // ... nor deeper than this
  const ctSiteMin = () => P.reach < 50 ? 10 : 18;      // base depth of a run canyon site
  const ctWalkMin = () => P.reach < 50 ? 8 : 14;      // surface clearance along the walk
  // A run canyon must never ride a ridge or a steep slope: its banks are measured at 1.5 hw and 3 hw (hw taken at its largest) to either side, so a step is rejected when the base
  // seabed on BOTH sides is more than CT_RIDGE m deeper than the line itself (a ridge: no wall on either side), or on EITHER side more than CT_SLOPE m deeper (a low wall on one side);
  // smaller excess is only penalised.
  const ctRidge = () => P.reach < 50 ? 2 : 3;
  let CT_DEEP = 0;   // ridgeExcess' second result: how much deeper than `d` the deeper flank is (worst over the two offsets)
  /** how much deeper than `d` (m) the shallower flank of a line passing (x, z) with heading `a` is, worst over the 1.5 hw and 3 hw offsets (sets CT_DEEP) */
  function ridgeExcess(x, z, a, d) {
    const hw = CT_HW(), px = -Math.sin(a), pz = Math.cos(a);
    let worst = -1e9, deep = -1e9;
    for (let k = 1; k <= 2; k++) {
      const o = hw * 1.5 * k, d1 = depthAt(x + px * o, z + pz * o), d2 = depthAt(x - px * o, z - pz * o), e = Math.min(d1, d2) - d, e2 = Math.max(d1, d2) - d;
      if (e > worst) worst = e;
      if (e2 > deep) deep = e2;
    }
    CT_DEEP = deep;
    return worst;
  }
  const CT_HW = () => P.reach < 50 ? 10 : 11;          // the carve half-width (hw = rim half-width / 2) is below this for every crevice of this profile
  let RC_A = 0, RC_B = 0;
  /** floor half-width RC_A and rim half-width RC_B (m) of a crevice `dep` m deep that is 2 hwm wide at half its depth: the walls take CT_WALL m of depth per metre across */
  function crevEdges(dep, hwm) { RC_A = edgeA(dep, hwm); RC_B = RC_A + dep / CT_WALL; }
  // Wreck candidates of a cell, reproduced independently of rawFeatures (same per-type rng and oriented() call) so the walk, which runs while a
  // cell's raw features are built, never needs another cell's raw list. Conservative: a candidate that the clash filter later drops still counts.
  const wreckCache = new Map();
  const runMemo = new Map();   // run canyon search results by cell and profile (see MAKE.canyon)
  function wreckCands(ix, iz) {
    const key = ckey(ix, iz);
    let l = wreckCache.get(key);
    if (l) return l;
    l = [];
    const saved = P; P = RG.cell(ix, iz);
    try {
      const ti = TYPE_IDS.indexOf('wreck'), p = Math.min(0.9, RATES.wreck[P.id] * CELL_KM2 * RARITY.wreck);
      const rng = mulberry32(hash2(wrapCell(ix) * 131 + ti, wrapCell(iz) * 7 + ti * 3, seed * 31 + P.id * 977 + 5));
      if (rng() < p) { const f = oriented(rng, ix, iz, 'wreck'); if (f) l.push(f.x, f.z, f.R); }
    } finally { P = saved; }
    if (wreckCache.size > 2000) wreckCache.clear();
    wreckCache.set(key, l);
    return l;
  }
  /** wreck candidates (x, z, R triples) that can matter to a run canyon grown from (cx, cz) */
  function wrecksAround(cx, cz) {
    const ix = Math.floor(cx * INV), iz = Math.floor(cz * INV), out = [];
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) for (const v of wreckCands(ix + dx, iz + dz)) out.push(v);
    return out;
  }
  /** true when the segment (ax, az)-(bx, bz) comes within (R + 3 hw) of any wreck in the flat list w */
  function segNearWreck(w, ax, az, bx, bz) {
    const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez, hw3 = CT_HW() * 3;
    for (let i = 0; i < w.length; i += 3) {
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((w[i] - ax) * ex + (w[i + 1] - az) * ez) / l2)) : 0, reach = w[i + 2] + hw3;
      if (Math.hypot(w[i] - ax - ex * t, w[i + 1] - az - ez * t) < reach) return true;
    }
    return false;
  }
  function contourSide(rng, x0, z0, ang0, d0, half, wr) {
    const out = []; let x = x0, z = z0, ang = ang0, len = 0;
    const dHi = P.reach + CT_FLOOR - ctMinDepth();
    while (len < half) {
      let bx = 0, bz = 0, ba = 0, bs = 1e18;
      const dc = depthAt(x, z);
      for (let k = 0; k < CT_OFFS.length; k++) {
        const o = CT_OFFS[k], a = ang + o, nx = x + Math.cos(a) * 20, nz = z + Math.sin(a) * 20, r = rng();
        const d = depthAt(nx, nz), dd = Math.abs(d - d0);
        if (out.length === 0 && Math.abs(o) > 0.16) continue;   // the two sides meet at the start: a sharp kink there would put one bank inside the other
        if (dd > 10 || d < ctWalkMin() || d > dHi) continue;
        if (wr.length && segNearWreck(wr, x, z, nx, nz)) continue;
        let rg = ridgeExcess(nx, nz, a, d), dp = CT_DEEP;   // both ends and three points between, along the segment's own heading
        let v = ridgeExcess(x, z, a, dc); if (v > rg) rg = v; if (CT_DEEP > dp) dp = CT_DEEP;
        for (let q = 1; q < 4; q++) { const mx = x + (nx - x) * q / 4, mz = z + (nz - z) * q / 4; v = ridgeExcess(mx, mz, a, depthAt(mx, mz)); if (v > rg) rg = v; if (CT_DEEP > dp) dp = CT_DEEP; }
        if (rg > ctRidge() || dp > CT_SLOPE) continue;
        // a look 30 and 60 m ahead along the heading steers away from a cliff before the walk is on it
        const l1 = Math.abs(depthAt(nx + Math.cos(a) * 30, nz + Math.sin(a) * 30) - d0), l2 = Math.abs(depthAt(nx + Math.cos(a) * 60, nz + Math.sin(a) * 60) - d0);
        const sc = (l1 + l2) * 0.25 + dd * 0.6 + Math.max(0, d - Math.max(ctWalkMin() + 8, P.reach - 32)) * 1.2 + Math.abs(o) * 3 + r * 1.2 + Math.max(0, rg) * 0.8 + Math.max(0, dp - 4) * 0.5;   // along the contour, away from the window's deep edge, straight unless the ground says otherwise
        if (sc < bs && !contourHits(out, nx, nz, x0, z0)) { bs = sc; bx = nx; bz = nz; ba = a; }
      }
      if (bs === 1e18) break;
      out.push(bx, bz); x = bx; z = bz; ang = ba; len += 20;
    }
    return out;
  }
  /** true when (x, z) lies within 36 m of an earlier point of this side (skipping the last few) or of the start */
  function contourHits(pts, x, z, x0, z0) {
    if ((x - x0) * (x - x0) + (z - z0) * (z - z0) < 1296 && pts.length > 8) return true;
    for (let i = 0; i + 8 < pts.length; i += 2) { const dx = pts[i] - x, dz = pts[i + 1] - z; if (dx * dx + dz * dz < 1296) return true; }
    return false;
  }
  /** the walked line of a run canyon of (up to) `L` m: see the comment above; null when no acceptable line comes out */
  function contourLine(rng, cx, cz, ang, L) {
    const wr = wrecksAround(cx, cz);
    if (wr.length && segNearWreck(wr, cx, cz, cx, cz)) return null;   // the start itself is inside a wreck's band
    const d0 = depthAt(cx, cz), dMax = P.reach + CT_FLOOR - ctMinDepth();
    if (d0 > dMax) return null;
    // start along the contour: perpendicular to the base slope, sign from the random heading
    const gx = depthAt(cx + 12, cz) - depthAt(cx - 12, cz), gz = depthAt(cx, cz + 12) - depthAt(cx, cz - 12);
    let a0 = Math.abs(gx) + Math.abs(gz) > 1 ? Math.atan2(gx, -gz) : ang;
    if (Math.cos(a0 - ang) < 0) a0 += Math.PI;
    let best = null;
    for (let t = 0; t < 2; t++) {
      const a = t === 0 ? ang : a0;
      if (ridgeExcess(cx, cz, a, d0) > ctRidge() || CT_DEEP > CT_SLOPE) continue;   // the start vertex must not sit on a ridge or a steep slope either
      const fwd = contourSide(rng, cx, cz, a, d0, L * 0.5, wr), bwd = contourSide(rng, cx, cz, a + Math.PI, d0, Math.min(L - fwd.length * 10, L * 0.5 + 20), wr);   // (no side runs further than L / 2 + 40 m from the start: featuresNear's block pad)
      const n = (fwd.length + bwd.length) * 10;
      if (!best || n > best.n) best = { fwd, bwd, n };
      if (n >= L * 0.9) break;
    }
    if (!best || best.n < CT_LEN[0] + 20) return null;   // (smoothing shortens the line a little)
    const pts = [];
    for (let i = best.bwd.length - 2; i >= 0; i -= 2) pts.push(best.bwd[i], best.bwd[i + 1]);
    pts.push(cx, cz);
    for (let i = 0; i < best.fwd.length; i += 2) pts.push(best.fwd[i], best.fwd[i + 1]);
    for (let pass = 0; pass < CT_SMOOTH; pass++) {   // gentle bends only: a moving average of the vertices, the two ends stay where they are
      let px = pts[0], pz = pts[1];
      for (let i = 2; i + 3 < pts.length; i += 2) { const qx = pts[i], qz = pts[i + 1]; pts[i] = 0.25 * px + 0.5 * qx + 0.25 * pts[i + 2]; pts[i + 1] = 0.25 * pz + 0.5 * qz + 0.25 * pts[i + 3]; px = qx; pz = qz; }
    }
    const line = makeLine(pts), ref = [], cum = [0];
    if (line.total < CT_LEN[0] || line.total > CT_LEN[1] + 25 || Math.hypot(pts[pts.length - 2] - pts[0], pts[pts.length - 1] - pts[1]) < 0.75 * line.total) return null;
    for (let i = 2; i + 3 < pts.length; i += 2) {   // gentle bends only: no vertex turns the line by more than 0.38 rad (radius >= 52 m)
      let da = Math.abs(Math.atan2(pts[i + 3] - pts[i + 1], pts[i + 2] - pts[i]) - Math.atan2(pts[i + 1] - pts[i - 1], pts[i] - pts[i - 2]));
      if (da > Math.PI) da = 2 * Math.PI - da;
      if (da > 0.38) return null;
    }
    for (let i = 0; i < pts.length; i += 2) {
      const d = depthAt(pts[i], pts[i + 1]);
      if (d < ctWalkMin() || d > dMax) return null;
      ref.push(-d);
      if (i + 3 < pts.length && wr.length && segNearWreck(wr, pts[i], pts[i + 1], pts[i + 2], pts[i + 3])) return null;
    }
    for (let i = 0; i < line.len.length; i++) cum.push(cum[i] + line.len[i]);
    line.ref = ref; line.cum = cum;
    return line;
  }

  const RK = createRockPlaces({ site, depthAt, avgDepth, P: () => P, base, N, N0, sstep, clamp, mixTint: (...a) => mixTint(...a) });

  // ---------------------------------------------------------------- feature makers
  const MAKE = {
    ...RK.make,
    bigreef(rng, ix, iz) {
      const maze = rng() < (P.id === 1 ? 0.4 : 0.14);
      const s = site(rng, ix, iz, (x, z) => { const d = depthAt(x, z); return d > 64 || d < 8 ? -1 : 0.5 + (1 - base.rock(x, z)) * 0.8 + base.reef(x, z) * 0.7 + (d < 56 ? 0.5 : 0); });
      if (!s) return null;
      const r = maze ? 62 + rng() * 48 : 72 + Math.pow(rng(), 1.25) * 112;
      return { x: s[0], z: s[1], r, R: r * 1.2 + 8, maze, lagoon: !maze && r > 95 && rng() < 0.75, o: rng() * 90, amp: 8 + rng() * 3.5, plat: -22 - rng() * 4,
        k: Math.max(8, Math.round(r / 7)) };
    },
    vent(rng, ix, iz) {
      const s = site(rng, ix, iz, (x, z) => { const d = depthAt(x, z); return d < 30 ? -1 : 0.3 + base.rock(x, z) + (d < 58 ? (P.id === 3 ? 0.1 : 0.9) : P.id === 3 ? 0.7 : 0.1); });
      if (!s) return null;
      const d = avgDepth(s[0], s[1], 20), deep = d > 60;
      const r = deep ? 30 + rng() * 40 : 20 + rng() * 22;
      const nCh = deep ? 8 + Math.floor(rng() * 9) : 5 + Math.floor(rng() * 6);
      const ch = []; // x, z, scale, variant, tint
      for (let i = 0; i < nCh; i++) {
        const a = rng() * 6.283, rr = r * 0.8 * Math.sqrt(rng()) * (i === 0 ? 0.15 : 1);
        ch.push(s[0] + Math.cos(a) * rr, s[1] + Math.sin(a) * rr, deep ? 1.0 + rng() * 0.9 : 0.8 + rng() * 0.7, Math.floor(rng() * 4), rng());
      }
      return { x: s[0], z: s[1], r, R: r * 1.35 + 6, deep, ch, mound: 1.2 + rng() * 1.6, o: rng() * 90 };
    },
    magma(rng, ix, iz) {
      const s = site(rng, ix, iz, (x, z) => { const d = depthAt(x, z), rk = base.rock(x, z); return rk < 0.5 || d < 22 ? -1 : rk + (d < 62 ? 0.6 : 0.1); });
      if (!s) return null;
      const L = 80 + rng() * 130, ang = rng() * 6.283, n = 6;
      const main = centredWalk(rng, s[0], s[1], ang, n, L / n, 0.5, 5);
      const lines = [main];
      const nb = 2 + Math.floor(rng() * 3);
      for (let i = 0; i < nb; i++) {
        const k = 2 + Math.floor(rng() * (main.pts.length / 2 - 3)), bx = main.pts[k * 2], bz = main.pts[k * 2 + 1];
        lines.push(walk(rng, bx, bz, ang + (rng() < 0.5 ? 1 : -1) * (0.5 + rng() * 0.8), 3, 11 + rng() * 14, 0.7, 3));
      }
      return { x: s[0], z: s[1], r: L * 0.5, R: L * 0.5 + 44, lines, w: 0.9 + rng() * 1.1 };
    },
    volcano(rng, ix, iz) {
      const s = site(rng, ix, iz, (x, z) => { const d = depthAt(x, z), rk = base.rock(x, z); return rk < 0.4 || d < 38 ? -1 : rk + (d > 54 ? 0.4 : 0); });
      if (!s) return null;
      const d = avgDepth(s[0], s[1], 40), deepSub = P.id === 3 && rng() < 0.6;
      const summit = deepSub ? 34 + rng() * 22 : 17 + rng() * 22;      // rim depth in metres
      if (d < summit + 14) return null;
      const r = 42 + rng() * 48, craterR = 7 + rng() * 7;
      const rivers = [], nr = 3 + Math.floor(rng() * 4);
      for (let i = 0; i < nr; i++) {
        const a = rng() * 6.283, c = Math.cos(a), sn = Math.sin(a), r0 = craterR * 1.1, r1 = r * (0.45 + rng() * 0.3);
        const p = [s[0] + c * r0, s[1] + sn * r0]; let aa = a;
        for (let k = 1; k <= 5; k++) { aa += (rng() - 0.5) * 0.5; const rr = r0 + (r1 - r0) * k / 5; p.push(s[0] + Math.cos(aa) * rr, s[1] + Math.sin(aa) * rr); }
        rivers.push(makeLine(p));
      }
      return { x: s[0], z: s[1], r, R: r * 1.15 + 4, summit, craterR, rimR: craterR * 1.45, lake: rng() < 0.85, rivers, o: rng() * 90, ell: 0.85 + rng() * 0.3, ea: rng() * 6.283 };
    },
    cave(rng, ix, iz) { return oriented(rng, ix, iz, 'cave'); },
    arch(rng, ix, iz) { return oriented(rng, ix, iz, 'arch'); },
    wreck(rng, ix, iz) { return oriented(rng, ix, iz, 'wreck'); },
    canyon(rng, ix, iz, runOnly) {
      const s = runOnly ? null : site(rng, ix, iz, (x, z) => { const d = depthAt(x, z); return d < 24 || d > P.reach + 22 ? -1 : 0.3 + base.rock(x, z) + (d < P.reach ? 0.3 : 0); });
      // about one canyon in four is a "run" canyon (canyon run mini game, features/canyon.js): a CREVICE, 400-700 m long (seeded), 20-44 m below its rim with steep walls and a clear
      // start and finish at its two ends, its own roll so ordinary canyons keep their shapes. It stays near one depth (the walk window, see contourLine), so its floor
      // stays inside what the submarine can dive, and its carve wins over every other place (see runCarve). Run canyons reach two cells from their own; near() searches far enough for them.
      // A run canyon is laid out on its own sites (own rng, shallow enough for the whole canyon to stay diveable): up to CT_TRIES are tried; when
      // none works out the cell keeps the ordinary canyon it would have had, drawn from the shared rng exactly as before run canyons existed
      // (the run attempts only ever use their own rng, so ordinary canyons stay bit-identical).
      const run = runOnly || mulberry32(hash2(wrapCell(ix) * 13 + 3, wrapCell(iz) * 29 + 11, seed ^ 0xca17)) () < 0.25 * RUN_K;
      const runRng = run ? mulberry32(hash2(wrapCell(ix) * 13 + 5, wrapCell(iz) * 29 + 7, seed ^ 0xca18)) : null;
      const cs = { ang: 0 };   // the heading of the chosen site's longest straight stretch inside the depth window
      const hiD = P.reach + CT_FLOOR - ctMinDepth();   // deepest base seabed the crevice may be laid on
      const cheap = (x, z) => {   // inside the depth window, shallow rather than deep, on quiet ground (little relief within 70 m): 5 height samples
        const d = depthAt(x, z);
        if (d < ctSiteMin() || d > hiD) return -1;
        let relief = 0;
        for (let k = 0; k < 8; k += 2) relief = Math.max(relief, Math.abs(depthAt(x + Math.cos(k * 0.7854) * 70, z + Math.sin(k * 0.7854) * 70) - d));
        return Math.max(0.01, 1.5 - relief * 0.1 + (hiD - d) * 0.06);
      };
      const chord = (x, z) => {   // the longest stretch through (x, z) that stays inside the window and within 14 m of its depth, sampled every 40 m over 8 headings (sets cs.ang)
        const d = depthAt(x, z), chDev = P.reach < 50 ? 28 : CH_DEV; let bl = 0;
        for (let k = 0; k < 8; k++) {
          const a = k * 0.3927, c = Math.cos(a) * 40, sn = Math.sin(a) * 40; let len = 40;
          for (let m = 1; m <= 9; m++) { const q = depthAt(x + c * m, z + sn * m); if (q < ctWalkMin() || q > hiD || Math.abs(q - d) > chDev) break; len += 40; }
          for (let m = 1; m <= 9; m++) { const q = depthAt(x - c * m, z - sn * m); if (q < ctWalkMin() || q > hiD || Math.abs(q - d) > CH_DEV) break; len += 40; }
          if (len > bl) { bl = len; cs.ang = a; }
        }
        return bl;
      };
      const sites = runOnly ? (P.reach < 50 ? 40 : CT_RUN_SITES) : 8, tries = runOnly ? (P.reach < 50 ? 12 : CT_RUN_TRIES) : CT_TRIES;
      /** a site for the next attempt: the best of `sites` random points by the cheap score, then the three best of those are scanned for a 400 m straight stretch (the expensive part) */
      const nextSite = () => {
        const cand = [];
        for (let k = 0; k < sites; k++) { const x = (ix + 0.12 + runRng() * 0.76) * CELL, z = (iz + 0.12 + runRng() * 0.76) * CELL, sc = cheap(x, z); if (sc > 0) cand.push([sc, x, z]); }
        cand.sort((a, b) => b[0] - a[0]);
        let best = null, bs = -1, ba = 0;
        for (let k = 0; k < cand.length && k < 5; k++) {
          const bl = chord(cand[k][1], cand[k][2]);
          if (bl < (P.reach < 50 ? 220 : CH_MIN)) continue;
          const sc = cand[k][0] + bl * 0.002;
          if (sc > bs) { bs = sc; best = [cand[k][1], cand[k][2]]; ba = cs.ang; }
        }
        cs.ang = ba;
        return best;
      };
      const makeRun = () => {
        let rs = nextSite();
        const L = CT_LEN[0] + runRng() * (CT_LEN[1] - CT_LEN[0]);
        for (let att = 0; rs && att < tries; att++, rs = nextSite()) {
          const line = contourLine(runRng, rs[0], rs[1], cs.ang + (runRng() - 0.5) * 0.2, L);
          if (line) {
            const hwm = 7.5 + runRng() * 4.5, dw = ctMinDepth() + 6 + Math.sqrt(runRng()) * (ctMaxDepth() - ctMinDepth() - 6), ph = runRng() * 6.283, dep = [];
            let rr = 0, cbMax = 0, dmin = 1e9, x0 = 1e18, z0 = 1e18, x1 = -1e18, z1 = -1e18;
            for (let i = 0, v = 0; i < line.pts.length; i += 2, v++) {
              const px = line.pts[i], pz = line.pts[i + 1];
              rr = Math.max(rr, Math.hypot(px - rs[0], pz - rs[1])); x0 = Math.min(x0, px); z0 = Math.min(z0, pz); x1 = Math.max(x1, px); z1 = Math.max(z1, pz);
              // the floor (base depth + crevice depth) must stay inside what the submarine can dive: where the seabed is deep the crevice is as deep as the room allows
              const dv = Math.min(dw + 2 * Math.sin(v * 0.45 + ph) + 1.2 * Math.sin(v * 1.1 + ph * 2), P.reach + CT_FLOOR + line.ref[v]);
              dep.push(dv); dmin = Math.min(dmin, dv); crevEdges(dv, hwm); cbMax = Math.max(cbMax, RC_B);
            }
            if (dmin < ctMinDepth() - 1.5) continue;
            const m = cbMax + 6;
            line.dep = dep; line.bb = [x0 - m, z0 - m, x1 + m, z1 + m];
            return { x: rs[0], z: rs[1], r: rr, R: rr + cbMax + 26, line, hw: cbMax * 0.5, hwm, depth: dw, o: runRng() * 90, run: true };
          }
        }
        return null;
      };
      // the search is the expensive part of making a cell and a pure function of (cell, profile): kept when the cell caches are cleared (resetCells drops it)
      const mk = ckey(ix, iz) * 8 + P.id * 2 + (runOnly ? 1 : 0);
      let runF = null;
      if (run) { runF = runMemo.get(mk); if (runF === undefined) { runF = makeRun(); if (runMemo.size > 6000) runMemo.clear(); runMemo.set(mk, runF); } }
      if (runF) return runF;
      if (!s) return null;
      const L = 170 + rng() * 90, line = centredWalk(rng, s[0], s[1], rng() * 6.283, 8, L / 8, 0.55, 4);
      const hw = P.id === 1 ? 5 + rng() * 3.5 : 6.5 + rng() * 4.5;
      return { x: s[0], z: s[1], r: L * 0.5, R: L * 0.5 + hw * 2.2 + 20, line, hw, depth: 13 + rng() * 14, o: rng() * 90, run: false };
    },
    trench(rng, ix, iz) {
      const s = site(rng, ix, iz, (x, z) => 3 - depthAt(x, z) / 30);
      if (!s) return null;
      const L = 220 + rng() * 80, hw = 36 + rng() * 40, line = centredWalk(rng, s[0], s[1], rng() * 6.283, 6, L / 6, 0.4, 6);
      const depth = P.id === 3 ? 48 + rng() * 40 : 28 + rng() * 26;
      return { x: s[0], z: s[1], r: L * 0.5, R: L * 0.5 + hw * 1.1 + 10, line, hw, depth };
    },
    dropoff(rng, ix, iz) {
      const s = site(rng, ix, iz, (x, z) => { const d = depthAt(x, z); return d > P.reach + 28 || d < 20 ? -1 : 1; });
      if (!s) return null;
      const L = 190 + rng() * 80, line = centredWalk(rng, s[0], s[1], rng() * 6.283, 6, L / 6, 0.3, 4);
      return { x: s[0], z: s[1], r: L * 0.5, R: L * 0.5 + 120, line, wd: 16 + rng() * 12, depth: 30 + rng() * 22, lat: 110 };
    },
    seamount(rng, ix, iz) {
      const s = site(rng, ix, iz, (x, z) => { const d = depthAt(x, z); return d < 38 ? -1 : 1 + (d > 56 ? 0.5 : 0); });
      if (!s) return null;
      const L = 180 + rng() * 80, line = centredWalk(rng, s[0], s[1], rng() * 6.283, 6, L / 6, 0.35, 4), hw = 38 + rng() * 30;
      const d = avgDepth(s[0], s[1], 40), crest = 16 + rng() * 14;
      return { x: s[0], z: s[1], r: L * 0.5, R: L * 0.5 + hw + 6, line, hw, rise: Math.max(14, d - crest), o: rng() * 90 };
    },
    garden(rng, ix, iz) {
      const s = site(rng, ix, iz, (x, z) => { const d = depthAt(x, z); return d < 18 || d > P.reach + 14 ? -1 : 0.3 + base.rock(x, z) * 1.2; });
      if (!s) return null;
      const r = 28 + rng() * 40, n = Math.round(r * 0.55), sp = []; // x, z, scale, variant, kind (0 spire, 1 slab), yaw
      for (let i = 0; i < n; i++) {
        const a = rng() * 6.283, rr = r * Math.sqrt(rng());
        sp.push(s[0] + Math.cos(a) * rr, s[1] + Math.sin(a) * rr, 0.6 + rng() * 0.9, Math.floor(rng() * 4), rng() < 0.28 ? 1 : 0, rng() * 6.283);
      }
      return { x: s[0], z: s[1], r, R: r * 1.25 + 8, sp };
    },
    // seagrass meadow: a ragged lawn on a shallow sandy shoal (shape / density: meadowShape, decor: landmarks.js). The ordinary seabed is almost never shallower than 23 m, so the
    // meadow raises its own gently undulating shoal to dm (9-19 m deep) from the shallowest, gentlest, sandiest ground around, over a skirt S metres wide (slopes stay near 1:4).
    meadow(rng, ix, iz) {
      const r = 25 + rng() * 35, o = rng() * 90;
      const s = site(rng, ix, iz, (x, z) => {
        const c = depthAt(x, z), rk = base.rock(x, z);
        if (c < 11 || c > 46 || rk > 0.45) return -1;
        let lo = c, hi = c;
        for (let k = 0; k < 8; k++) { const d = depthAt(x + Math.cos(k * 0.7854) * r * 0.9, z + Math.sin(k * 0.7854) * r * 0.9); if (d < lo) lo = d; if (d > hi) hi = d; }
        return lo < 8 || hi - lo > 14 ? -1 : 4 - c / 15 - (hi - lo) * 0.1 - rk;
      }, 24);
      if (!s) return null;
      const c0 = avgDepth(s[0], s[1], r * 0.6), dm = Math.max(9 + rng() * 10, c0 - 28), S = Math.max(20, (c0 - dm) * 4.5);
      return { x: s[0], z: s[1], r, R: r * 1.25 + S + 4, o, dm, S };
    },
  };

  /** cave / arch / wreck: structures with a local frame (assembly), standing on a flat pad */
  function oriented(rng, ix, iz, kind) {
    const s = site(rng, ix, iz, (x, z) => {
      const d = depthAt(x, z), rk = base.rock(x, z);
      if (kind === 'wreck') return d < 16 || d > P.reach + 6 ? -1 : 0.4 + (1 - rk) * 0.5 + (d < P.reach ? 0.4 : 0);
      return d < 16 || d > P.reach + 14 ? -1 : 0.3 + rk * 1.0 + (d < P.reach ? 0.4 : 0);
    });
    if (!s) return null;
    const yaw = rng() * 6.283, c = Math.cos(yaw), sn = Math.sin(yaw);
    const surf = avgDepth(s[0], s[1], 14), lim = P.reach + 4, y0 = -Math.min(surf, lim), lift = Math.max(0, surf - lim);
    const f = { x: s[0], z: s[1], yaw, c, s: sn, y0, fall: 12 + lift * 1.1, lift };
    if (kind === 'cave') {
      const length = 28 + rng() * 14, radius = 3.8 + rng() * 1.0;
      Object.assign(f, { length, radius, odd: Math.floor(rng() * 1000), hx: 16, z0: -7, z1: length + 8, r: length * 0.5 + 8 });
      f.ox = f.x - sn * length * 0.5; f.oz = f.z - c * length * 0.5;   // entrance; local +z = (sin yaw, cos yaw)
      f.R = Math.hypot(f.hx + f.fall, length * 0.5 + 8 + f.fall);
    } else if (kind === 'arch') {
      const span = 15 + rng() * 10, height = 9 + rng() * 5, thick = 3.6 + rng() * 1.6;
      Object.assign(f, { span, height, thick, odd: Math.floor(rng() * 1000), hx: span / 2 + thick + 3, z0: -(thick + 6), z1: thick + 6, r: span / 2 + thick });
      f.ox = f.x; f.oz = f.z; f.R = Math.hypot(f.hx + f.fall, f.z1 + f.fall);
    } else {
      const length = 30 + rng() * 14, beam = 8 + rng() * 3;
      Object.assign(f, { length, beam, odd: Math.floor(rng() * 1000), heel: (rng() < 0.5 ? -1 : 1) * (0.12 + rng() * 0.3), pitch: (rng() - 0.5) * 0.25, r: length * 0.5 });
      f.ox = f.x; f.oz = f.z; f.R = length * 0.5 + 10 + f.fall;
      f.y0 -= 0.2;
      const rr = mulberry32(hash2(wrapCell(ix) * 17 + 5, wrapCell(iz) * 31 + 9, seed ^ 0x5eed77)), roll = [rr(), rr()], rare = pickRare(roll, Math.min(surf, lim), P.reach, P.id);
      if (rare) applyRare(f, rare, rr);   // one of the 20 real-wreck-inspired rare wrecks (src/wrecks)
    }
    return f;
  }

  // ---------------------------------------------------------------- cells
  const TYPE_IDS = Object.keys(RATES);
  const isLine = { canyon: 1, trench: 1, dropoff: 1, seamount: 1 };
  // Run canyons win over everything that would flatten or lower the ground along their banks: oriented pads (cave / arch / wreck), the
  // rock formations that level or dig the ground (blue hole, natural bridge, basalt field, terrace), trenches and ordinary canyons. Such a place
  // is simply not generated when its footprint comes within (r + 3 hw) of a run canyon's polyline (a trench / ordinary canyon: when its line
  // comes within its own carve width + 3 hw of it). The raw per-cell lists are built without any dropping (and cached separately), so deciding
  // it never needs cellFeatures / near of a cell that is still being built.
  const FLATTENS = { cave: 1, arch: 1, bluehole: 1, bridge: 1, basalt: 1, terrace: 1, trench: 1, canyon: 1 };   // wrecks are never dropped: the run canyon steers around them
  const rawCells = new Map();
  function rawFeatures(ix, iz) {
    const key = ckey(ix, iz);
    let list = rawCells.get(key);
    if (list) return list;
    list = [];
    const saved = P; P = RG.cell(ix, iz);   // everything a cell makes (and every contour walk it starts) follows the cell's own profile
    try {
      for (let ti = 0; ti < TYPE_IDS.length; ti++) {
        const type = TYPE_IDS[ti], p = Math.min(0.9, RATES[type][P.id] * CELL_KM2 * RARITY[type]), pe = type === 'canyon' ? (P.runExtra || 0) * RUN_K : 0;
        const rng = mulberry32(hash2(wrapCell(ix) * 131 + ti, wrapCell(iz) * 7 + ti * 3, seed * 31 + P.id * 977 + 5));
        const v = rng();
        if (v >= p + pe) continue;
        const f = MAKE[type](rng, ix, iz, v >= p);   // v in [p, p + pe): a run-only candidate (no ordinary canyon is made there)
        if (!f) continue;
        const wx = wrapCell(ix), wz = wrapCell(iz);
        f.type = type; f.id = hash2(wx + ti * 1000, wz, seed ^ (P.id * 7919 + ti)); f.seed = hash2(wx, wz + ti * 77, seed + P.id);
        f.sx = (ix - wx) * CELL; f.sz = (iz - wz) * CELL;   // frame offset of this copy of the place (0 inside the old world)
        if (!isLine[type]) { let clash = false; for (const g of list) if (!isLine[g.type] && Math.hypot(g.x - f.x, g.z - f.z) < (g.r + f.r) * 0.9 + 8) { clash = true; break; } if (clash) continue; }
        list.push(f);
      }
    } finally { P = saved; }
    if (rawCells.size > 2000) rawCells.clear();
    rawCells.set(key, list);
    return list;
  }
  function distToLine(pts, x, z) {
    let best = Infinity;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const ax = pts[i], az = pts[i + 1], bx = pts[i + 2] - ax, bz = pts[i + 3] - az, l2 = bx * bx + bz * bz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * bx + (z - az) * bz) / l2)) : 0;
      const d = Math.hypot(x - ax - bx * t, z - az - bz * t);
      if (d < best) best = d;
    }
    return best;
  }
  /** smallest distance between two polylines (b is sampled every ~8 m) */
  function lineLineDist(a, b) {
    let best = Infinity;
    for (let i = 0; i + 3 < b.length; i += 2) {
      const ax = b[i], az = b[i + 1], dx = b[i + 2] - ax, dz = b[i + 3] - az, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 8));
      for (let k = 0; k <= n; k++) { const d = distToLine(a, ax + dx * k / n, az + dz * k / n); if (d < best) best = d; }
    }
    return best;
  }
  // ---------------------------------------------------------------- sunken ruins
  // A TRAIL: a winding chain of scattered ruin pieces ('ruin' places: columns, toppled columns, statues, arches, steps, mosaic slabs, 30-120 m apart, 600-1500 m long) that leads
  // to a sunken CITY ('ruincity', r 80-140 m); about one trail in four is "dead" and ends in a lone altar instead of a city. Super rare: about one trail per 60 km2 for the Lemon (fewer for the subs whose diveable band is thin), scaled by the
  // ruins.rarity setting (setRuinRarity). A trail belongs to its terminus cell (the city / altar): that cell rolls (own rng stream, so every other place stays bit-identical) and
  // grows the trail outward over soft, flat ground the sub can reach. The pieces are ordinary features of whichever cell they fall in (ruinCell scans the origins that can reach it),
  // and every point of a trail keeps clear of every other place (ruinClash, same reach rules as the meadow): ruins give way to canyons, trenches, pads, reefs ..., never the reverse.
  // Raw lists only (rawFeatures), so nothing here ever needs cellFeatures of a cell that is being built.
  const RUIN_RATE = 0.1;                  // origin rolls per km2, before the siting (depth, flatness, clashes) and the walk (600 m of suitable ground) filter them
  const RUIN_SCAN = 7;                    // a trail is at most ~1700 m from its terminus: 7 cells
  let ruinK = 1;
  const trails = new Map();               // terminus cell key -> trail | null (null: the roll passed, the site or the walk failed)
  /** true when a ruin footprint of radius `rad` at (x, z) comes within reach of any other place (disc R, or the carve / shelf of a line place) */
  function ruinClash(x, z, rad) {
    const ix = Math.floor(x * INV), iz = Math.floor(z * INV);
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) for (const g of rawFeatures(ix + dx, iz + dz)) {
      if (isLine[g.type]) {
        const reach = (g.hw ? g.hw * 3 + 12 : g.lat || 24) + rad;
        if (Math.hypot(x - g.x, z - g.z) < g.R + reach && distToLine(g.line.pts, x, z) < reach) return true;   // R, not r: a walked line can run past its nominal half length
      } else if (Math.hypot(x - g.x, z - g.z) < g.R + rad) return true;
    }
    return false;
  }
  /** soft, gentle seabed a sub can reach: depth, rock, 8 m slope (and, with `clash`, clear of every other place) */
  function ruinGround(x, z, rad, clash) {
    const d = depthAt(x, z);
    if (d < 10 || d > P.reach || base.rock(x, z) > 0.6) return false;
    if (Math.max(Math.abs(depthAt(x + 4, z) - depthAt(x - 4, z)), Math.abs(depthAt(x, z + 4) - depthAt(x, z - 4))) > 3) return false;
    return !clash || !ruinClash(x, z, rad);
  }
  /** the winding line away from the terminus (sx, sz): vertices 30-120 m apart that steer toward a slowly swinging target heading over suitable ground; null when it is under 600 m */
  function trailWalk(rng, sx, sz, r0, L) {
    const dmid = (10 + P.reach) / 2, A = 0.55 + rng() * 0.6, ph = rng() * 6.283, wl = 260 + rng() * 260;
    for (let att = 0; att < 6; att++) {
      // the first piece sits just outside the terminus: the first rim spot (scanned from a random bearing) that is suitable ground
      let x = 0, z = 0, a0 = 0, found = false;
      const b0 = rng() * 6.283;
      for (let k = 0; k < 36 && !found; k++) { a0 = b0 + k * 0.1745; x = sx + Math.cos(a0) * r0; z = sz + Math.sin(a0) * r0; found = ruinGround(x, z, 12, true); }
      if (!found) return null;
      const pts = [x, z];
      let ang = a0, len = 0;
      while (len < L) {
        const tgt = a0 + A * Math.sin(ph + len / wl * 6.283);
        let bx = 0, bz = 0, ba = 0, bs = 1e18;
        for (let k = 0; k < 40; k++) {   // random heading / step candidates around the current heading; the best-scored one that is suitable ground wins
          const o = (rng() - 0.5) * 2.4, a = ang + o, step = 40 + rng() * 70, nx = x + Math.cos(a) * step, nz = z + Math.sin(a) * step;
          let dm = a - tgt; dm -= 6.283 * Math.round(dm / 6.283);
          const sc = Math.abs(dm) * 0.9 + Math.abs(o) * 0.5 + rng() * 0.3 + Math.abs(depthAt(nx, nz) - dmid) * 0.05;
          if (sc >= bs || Math.hypot(nx - sx, nz - sz) < r0 + 30) continue;
          let near = false;
          for (let i = 0; i + 4 < pts.length; i += 2) if (Math.hypot(pts[i] - nx, pts[i + 1] - nz) < 45) { near = true; break; }
          if (near || !ruinGround(nx, nz, 12, true)) continue;
          bs = sc; bx = nx; bz = nz; ba = a;
        }
        if (bs === 1e18) break;
        len += Math.hypot(bx - x, bz - z);
        pts.push(bx, bz); x = bx; z = bz; ang = ba;
      }
      if (len >= 600) return pts;
    }
    return null;
  }
  const RUIN_W = [['column', 0.3], ['toppled', 0.24], ['statue', 0.1], ['arch', 0.08], ['steps', 0.14], ['mosaic', 0.14]];
  /** least-squares plane through the base seabed height around (x, z) (centre + two rings of 8 at 0.45 r and 0.85 r): [mean height, slope x, slope z, residual range] */
  function fitPlane(x, z, r) {
    const px = [0], pz = [0];
    for (let k = 0; k < 8; k++) { const a = k * 0.7854; px.push(Math.cos(a) * 0.45 * r, Math.cos(a + 0.39) * 0.85 * r); pz.push(Math.sin(a) * 0.45 * r, Math.sin(a + 0.39) * 0.85 * r); }
    const h = px.map((dx, i) => base.height(x + dx, z + pz[i])), n = h.length, mh = h.reduce((a, b) => a + b, 0) / n;
    let sxx = 0, szz = 0, sxh = 0, szh = 0;
    for (let i = 0; i < n; i++) { sxx += px[i] * px[i]; szz += pz[i] * pz[i]; sxh += px[i] * (h[i] - mh); szh += pz[i] * (h[i] - mh); }
    const gx = sxh / sxx, gz = szh / szz; let lo = 1e9, hi = -1e9;
    for (let i = 0; i < n; i++) { const e = h[i] - mh - gx * px[i] - gz * pz[i]; if (e < lo) lo = e; if (e > hi) hi = e; }
    return [mh, gx, gz, hi - lo];
  }
  function makeTrail(rng, ix, iz) {
    const L = 600 + rng() * 790, cityR = 80 + rng() * 60, r = cityR;
    // every trail starts from a spot that could hold the city: a city terrace follows a gently tilted plane (see cityGround), so what matters is depth and tilt, not bumps
    let s = null, bs = -1, found = 0;
    for (let k = 0; k < 400 && found < 3; k++) {   // cheap tests first (one height each), the plane fit and the clash scan last
      const x = (ix + 0.12 + rng() * 0.76) * CELL, z = (iz + 0.12 + rng() * 0.76) * CELL, c = depthAt(x, z);
      if (c < 13 || c > P.reach + 12 || base.rock(x, z) > 0.5) continue;
      let ring = true;
      for (let q = 0; q < 4 && ring; q++) { const d = depthAt(x + Math.cos(q * 1.5708 + 0.5) * r * 0.9, z + Math.sin(q * 1.5708 + 0.5) * r * 0.9); ring = d >= 8 && d <= P.reach + 24; }
      if (!ring) continue;
      const [mh, gx, gz, res] = fitPlane(x, z, r), sl = Math.hypot(gx, gz), dev = sl * r, d0 = -mh, lift = Math.max(0, d0 + dev - (P.reach - 3));
      if (sl > 0.2 || d0 - dev < 12 || lift > 12 || ruinClash(x, z, r * 0.8 + Math.max(0.45 * r, lift * 3.5) + 14)) continue;
      found++;
      const sc = 3 - res * 0.03 - sl * 4 - lift * 0.1;
      if (sc > bs) { bs = sc; s = [x, z, lift, mh, gx, gz]; }
    }
    if (!s) return null;
    const [, , lift, mh, gx, gz] = s, S = Math.max(0.45 * cityR, lift * 3.5), rim = cityR * 0.8 + S + 14;
    const dead = lift === 0 && rng() < 0.25;   // a dead trail: the same spot, but only a lone altar at its end
    const pts = trailWalk(rng, s[0], s[1], dead ? 22 : rim, L);
    if (!pts) return null;
    const wx = wrapCell(ix), wz = wrapCell(iz), tid = hash2(wx + 5000, wz, seed ^ 0x7a11), feats = [];
    // the terminus; a city deeper than the sub reaches stands on a terrace raised to just within reach (lift)
    const ea = Math.atan2(pts[1] - s[1], pts[0] - s[0]), y0 = mh + lift;
    if (dead) feats.push({ type: 'ruin', kind: 'altar', x: s[0], z: s[1], r: 7, R: 22, yaw: rng() * 6.283, v: Math.floor(rng() * 3), s: 1, y0, end: true });
    else {
      const B = 26 + rng() * 6;
      feats.push({ type: 'ruincity', x: s[0], z: s[1], r: cityR, R: cityR * 0.8 + S + 8, yaw: ea + (rng() - 0.5) * 0.5, y0, gx, gz, lift, S, ea, B, fu: B * 1.3, fv: B * 0.8, gw: 5 + rng() * 1.5, lay: Math.floor(rng() * 1e6) });
    }
    const n = pts.length / 2;
    const statueAt = Math.max(1, Math.round(n * (0.45 + rng() * 0.3)));
    // pieces from the far end (the first to find) toward the terminus; i counts along the walk of the player
    for (let k = 0; k < n; k++) {
      const v = n - 1 - k, u = v / Math.max(1, n - 1);   // u 0 at the terminus, 1 at the far end
      let kind = 'column', t = rng();
      for (const [name, w] of RUIN_W) { if (t < w) { kind = name; break; } t -= w; }
      if (v === statueAt) kind = 'statue';
      if (u > 0.85 && (kind === 'arch' || kind === 'statue') && v !== statueAt) kind = 'toppled';   // the far end is sparse
      let x = pts[v * 2], z = pts[v * 2 + 1];
      const jx = x + (rng() - 0.5) * 6, jz = z + (rng() - 0.5) * 6;   // a few metres off the vertex: consecutive pieces stay 30-120 m apart
      if (ruinGround(jx, jz, 12, true)) { x = jx; z = jz; }
      const rad = { column: 4, toppled: 5, statue: 4.5, arch: 7, steps: 5, mosaic: 3.5 }[kind];
      feats.push({ type: 'ruin', kind, x, z, r: rad, R: rad + 10, yaw: rng() * 6.283, v: Math.floor(rng() * 3), s: 0.9 + rng() * 0.25, pair: rng() < 0.3, i: k, n, y0: 0 });
    }
    for (let i = 0; i < feats.length; i++) { const f = feats[i]; f.id = hash2(wx + i * 1000 + 77, wz, seed ^ 0x7a12); f.seed = hash2(wx, wz + i * 77, seed + 91); f.trail = tid; f.dead = dead; f.sx = (ix - wx) * CELL; f.sz = (iz - wz) * CELL; }
    return { id: tid, ix, iz, dead, feats };
  }
  function trailAt(ix, iz) {
    const key = ckey(ix, iz);
    let t = trails.get(key);
    if (t !== undefined) return t;
    const rng = mulberry32(hash2(wrapCell(ix) * 131 + 71, wrapCell(iz) * 7 + 19, seed * 31 + 0x7a11));
    if (rng() >= Math.min(0.9, RUIN_RATE * CELL_KM2 * ruinK)) return null;
    const saved = P; P = RG.cell(ix, iz);
    try { t = makeTrail(rng, ix, iz); } finally { P = saved; }
    if (trails.size > 400) trails.clear();
    trails.set(key, t);
    return t;
  }
  /** the ruin pieces (and the city) whose centre falls in cell (ix, iz) */
  function ruinCell(ix, iz) {
    let out = EMPTY;
    for (let dz = -RUIN_SCAN; dz <= RUIN_SCAN; dz++) for (let dx = -RUIN_SCAN; dx <= RUIN_SCAN; dx++) {
      const t = trailAt(ix + dx, iz + dz);
      if (!t) continue;
      for (const f of t.feats) if (Math.floor(f.x * INV) === ix && Math.floor(f.z * INV) === iz) { if (out === EMPTY) out = []; out.push(f); }
    }
    return out;
  }

  /**
   * A meadow never overlaps another place: it gives way to any non-line place whose disc comes within 0.9 * (r + r) + 8 (the same test rawFeatures applies inside one cell, here
   * across cell borders), to a line place (canyon, trench, drop-off, seamount) whose carve / shelf comes within its rim (so the ground it eases is never a canyon bank), and to an
   * overlapping meadow with a smaller id. Built from raw lists only, like the run canyon test below.
   */
  function meadowGivesWay(f, ix, iz) {
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) for (const g of rawFeatures(ix + dx, iz + dz)) {
      if (g === f || (g.id === f.id && g.type === f.type)) continue;   // (by id as well: rawCells can be cleared while the lists are being compared, and the same place is then a new object)
      if (g.type === 'meadow') { if (g.id < f.id && Math.hypot(f.x - g.x, f.z - g.z) < (f.r + g.r) + 16) return true; continue; }
      if (isLine[g.type]) {
        const reach = (g.hw ? g.hw * 3 + 12 : g.lat || 24) + f.R;
        if (Math.hypot(f.x - g.x, f.z - g.z) < g.r + reach && distToLine(g.line.pts, f.x, f.z) < reach) return true;
      } else if (Math.hypot(f.x - g.x, f.z - g.z) < (g.r + f.r) * 0.9 + 8 + f.S * 0.5) return true;   // half the skirt counts: the shoal rises under it
    }
    return false;
  }
  // Islands (biomes-islands.js): own rng streams per cell, outside RATES. They remove the ordinary places inside their footprint and are appended to the cell's list after everything else.
  const IS = createIslandPlaces({ CELL, seed, RG, N, N0, base, depthAt, site, rawFeatures, ruinCell, distToLine, ckey, sstep, clamp, mixTint: (...a) => mixTint(...a) });
  // Icebergs (biomes-ice.js): floating, no R (the terrain never sees them), own rng stream per cell, rolled by the polar weight; they are appended after everything else
  const ICE = createIcePlaces({ CELL, seed, depthAt, ckey, islandsAround: IS.islandsAround });
  function cellFeatures(ix, iz) {
    const key = ckey(ix, iz);
    let list = cells.get(key);
    if (list) return list;
    const raw = rawFeatures(ix, iz), isl = IS.islandsAround(ix, iz);
    list = [];
    let runs = null;
    for (const f of raw) {
      if (isl.length && IS.swallows(f, isl, isLine)) continue;   // an island stands where this place would be
      if (FLATTENS[f.type]) {
        if (!runs) {
          runs = [];
          for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) for (const g of rawFeatures(ix + dx, iz + dz)) if (g.run) runs.push(g);
        }
        let drop = false;
        for (const g of runs) {
          if (f.run) {   // two run canyons never overlap: the one with the larger id gives way
            if (g.id >= f.id) continue;   // (by id, not identity: the raw lists are rebuilt when the cache is cleared mid-way, so the same canyon would otherwise conflict with itself and vanish)
            const reach = (f.hw + g.hw) * 3;
            if (Math.hypot(f.x - g.x, f.z - g.z) < g.r + f.r + reach && lineLineDist(g.line.pts, f.line.pts) < reach) { drop = true; break; }
            continue;
          }
          if (f.type === 'trench' || f.type === 'canyon') {
            const reach = (f.type === 'trench' ? f.hw + 6 : f.hw * 2 + 4) + g.hw * 3;   // the edge noise of the line carve included
            if (Math.hypot(f.x - g.x, f.z - g.z) < g.r + f.r + reach && lineLineDist(g.line.pts, f.line.pts) < reach) { drop = true; break; }
            continue;
          }
          const reach = f.R + g.hw * 3;   // R: the pad / formation fall-off reaches the banks too
          if (Math.hypot(f.x - g.x, f.z - g.z) < g.r + reach && distToLine(g.line.pts, f.x, f.z) < reach) { drop = true; break; }
        }
        if (drop) continue;
      }
      if (f.type === 'meadow' && meadowGivesWay(f, ix, iz)) continue;
      list.push(f);
    }
    for (const f of IS.cellIslands(ix, iz)) list.push(f);   // islands: they give way to ruin pieces, wrecks and run canyons (biomes-islands.js blocked), never the reverse
    for (const f of ruinCell(ix, iz)) list.push(f);   // ruins: after every other place (ruinClash keeps them off the places above)
    for (const f of ICE.cellBergs(ix, iz)) list.push(f);   // icebergs: they float over the seabed places, nothing gives way to them
    if (cells.size > 1500) cells.clear();
    cells.set(key, list);
    return list;
  }
  /** the features of the 5x5 cells around (ix, iz) that can reach that cell; `list.shape` is the order height() applies them in, `list.runs` the run canyons */
  function buildNear(ix, iz) {
    const list = [];
    const x0 = ix * CELL, z0 = iz * CELL;
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) for (const f of cellFeatures(ix + dx, iz + dz)) {
      if ((dx === -2 || dx === 2 || dz === -2 || dz === 2) && f.R <= CELL) continue;   // the outer ring only matters for very long features (run canyons)
      const ox = Math.max(x0 - f.x, 0, f.x - (x0 + CELL)), oz = Math.max(z0 - f.z, 0, f.z - (z0 + CELL));
      if (ox * ox + oz * oz < f.R * f.R) list.push(f);
    }
    const bg = IS.bigAround(ix, iz);   // big islands reach farther than the 5x5 window: the ones whose centre is outside it (and whose skirt reaches this cell) join
    for (let i = 0; i < bg.length; i++) {
      const f = bg[i], dx = Math.floor(f.x * INV) - ix, dz = Math.floor(f.z * INV) - iz;
      if (dx >= -2 && dx <= 2 && dz >= -2 && dz <= 2) continue;
      const ox = Math.max(x0 - f.x, 0, f.x - (x0 + CELL)), oz = Math.max(z0 - f.z, 0, f.z - (z0 + CELL));
      if (ox * ox + oz * oz < f.R * f.R) list.push(f);
    }
    // wreck pads are applied last so a neighbouring trench / drop-off cannot carve the seabed out from under the hull; the shoal is laid first: every
    // other place shapes the ground on top of it
    const shape = [], runs = [], isles = [];
    for (let i = 0; i < list.length; i++) if (list[i].type === 'meadow') shape.push(list[i]);
    for (let i = 0; i < list.length; i++) if (list[i].isl) isles.push(list[i]); else if (list[i].type !== 'wreck' && list[i].type !== 'meadow') shape.push(list[i]);
    for (let i = 0; i < list.length; i++) if (list[i].type === 'wreck') shape.push(list[i]);
    for (let i = 0; i < list.length; i++) if (list[i].run) runs.push(list[i]);
    list.shape = shape; list.runs = runs; list.isles = isles;
    return list;
  }
  function near(x, z) {
    const ix = Math.floor(x * INV), iz = Math.floor(z * INV), key = ckey(ix, iz);
    if (key === mKey) return mList;
    let list = nearA.get(key);
    if (list === undefined) {
      list = nearB.get(key);
      if (list === undefined) list = buildNear(ix, iz);
      if (nearA.size >= NEAR_GEN) { nearB = nearA; nearA = new Map(); }
      nearA.set(key, list);
    }
    mKey = key; mList = list;
    return list;
  }

  // ---------------------------------------------------------------- shapes
  /** world -> local frame of an oriented feature: sets LX, LZ */
  let LX = 0, LZ = 0;
  const toLocal = (f, x, z) => { const dx = x - f.ox, dz = z - f.oz; LX = dx * f.c - dz * f.s; LZ = dx * f.s + dz * f.c; };
  const padW = (f, x, z) => {
    toLocal(f, x, z);
    const fall = f.fall;
    const px = 1 - sstep(f.hx, f.hx + fall, Math.abs(LX));
    const pz = sstep(f.z0 - fall, f.z0, LZ) * (1 - sstep(f.z1, f.z1 + fall, LZ));
    return px * pz;
  };
  const wreckW = (f, x, z) => {
    toLocal(f, x, z);
    const q = Math.hypot(LX / (f.beam * 0.5 + 8), LZ / (f.length * 0.5 + 8));
    return 1 - sstep(0.7, 1.3, q);
  };
  const orientedW = (f, x, z) => (f.type === 'wreck' ? wreckW(f, x, z) : padW(f, x, z));

  let RU = 0, RW = 0, RLAG = 0;  // bigreef scratch: u, weight, lagoon
  function reefW(f, x, z) {
    const dx = x - f.x, dz = z - f.z, d = Math.sqrt(dx * dx + dz * dz);
    if (d >= f.R) { RW = 0; return 0; }
    const th = Math.atan2(dz, dx), rho = f.r * (1 + 0.24 * N0.n2(Math.cos(th) * 1.3 + f.o, Math.sin(th) * 1.3 - f.o));
    RU = d / rho; RW = 1 - sstep(0.8, 1.16, RU);
    RLAG = f.lagoon ? 1 - sstep(0.22, 0.42, RU) : 0;
    return RW;
  }
  let MR = 0;  // meadow scratch: radius of the ragged rim in the direction of the last query
  /** metres from the meadow's ragged rim at (x, z): negative inside, positive outside. Writes MR. */
  function meadowEdge(f, x, z) {
    const dx = x - f.x, dz = z - f.z, th = Math.atan2(dz, dx);
    MR = f.r * (1 + 0.22 * N0.n2(Math.cos(th) * 1.3 + f.o, Math.sin(th) * 1.3 - f.o));
    return Math.sqrt(dx * dx + dz * dz) - MR;
  }
  /** soft outline of a meadow's lawn: 1 inside, falling to 0 across the rim */
  function meadowShape(f, x, z) {
    if (Math.hypot(x - f.x, z - f.z) >= f.R) return 0;
    const e = meadowEdge(f, x, z);
    return 1 - sstep(-0.25 * MR, 0.1 * MR, e);
  }
  /** blade density 0..1 of one meadow: the outline times sand clearings (never fully bare: 0.4 at the thinnest) */
  function meadowDensity(f, x, z) {
    const w = meadowShape(f, x, z);
    return w <= 0 ? 0 : w * (0.4 + 0.6 * sstep(-0.6, 0.05, N.n3((x - f.sx) * 0.07 + f.o, (z - f.sz) * 0.07 - f.o)));
  }
  function volcanoD(f, x, z) { // elliptical radial distance
    const dx = x - f.x, dz = z - f.z, c = Math.cos(f.ea), s = Math.sin(f.ea), a = dx * c + dz * s, b = -dx * s + dz * c;
    return Math.hypot(a * f.ell, b / f.ell);
  }
  function minLines(lines, x, z) { let best = 1e9; for (let i = 0; i < lines.length; i++) { lineDist(lines[i], x, z); if (LD < best) best = LD; } return best; }
  const taper = (t, e) => sstep(0, e, t) * sstep(1, 1 - e, t);
  // ---- sunken city terrace: inside the city the seabed follows `target`, a gently tilted plane (f.y0, f.gx, f.gz; lifted by f.lift when the site is deeper than the sub reaches) keeping 30 % of the
  // blurred seabed relief, eased into the ordinary seabed over the skirt f.S beyond 0.8 r (the rim is wobbled by noise). The lattice of target heights is built once per city (CG metres apart).
  const CG = 10;
  function cityGrid(f) {
    if (f.grid) return f.grid;
    const half = Math.ceil(f.R / CG) + 1, n = 2 * half + 1;
    let a = new Float32Array(n * n), b = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) a[j * n + i] = base.height(f.x + (i - half) * CG, f.z + (j - half) * CG);
    const pass = (src, dst, horiz) => {   // box blur, radius 3 lattice steps (clamped at the edges)
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        let s = 0;
        for (let k = -3; k <= 3; k++) { const ii = horiz ? Math.min(n - 1, Math.max(0, i + k)) : i, jj = horiz ? j : Math.min(n - 1, Math.max(0, j + k)); s += src[jj * n + ii]; }
        dst[j * n + i] = s / 7;
      }
    };
    pass(a, b, true); pass(b, a, false); pass(a, b, true); pass(b, a, false);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const dx = (i - half) * CG, dz = (j - half) * CG, bp = f.y0 - f.lift + f.gx * dx + f.gz * dz;
      a[j * n + i] = bp + f.lift + 0.3 * (a[j * n + i] - bp);
    }
    return (f.grid = { n, half, t: a });
  }
  function cityTarget(f, x, z) {
    const g = cityGrid(f), n = g.n, u = Math.min(n - 1.001, Math.max(0, (x - f.x) / CG + g.half)), v = Math.min(n - 1.001, Math.max(0, (z - f.z) / CG + g.half));
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, t = g.t, k = j * n + i;
    return (t[k] * (1 - fu) + t[k + 1] * fu) * (1 - fv) + (t[k + n] * (1 - fu) + t[k + n + 1] * fu) * fv;
  }
  /** 0..1 how much the terrace holds the ground at (x, z) (d = distance from the centre) */
  function cityW(f, d, x, z) {
    const rim = f.r * 0.8 + N.n2((x - f.sx) * 0.02 + (f.lay % 90), (z - f.sz) * 0.02) * 0.1 * f.r;
    return 1 - sstep(rim, rim + f.S, d);
  }
  const cityK = (f, x, z) => { const d = Math.hypot(x - f.x, z - f.z); return d >= f.R ? 0 : cityW(f, d, x, z); };

  function shapeH(f, x, z, h) {
    switch (f.type) {
      case 'bigreef': {
        if (reefW(f, x, z) <= 0) return h;
        const w = RW, u = RU;
        let rel;
        if (f.maze) {
          const m = 1 - Math.abs(N.n3((x - f.sx) * 0.035 + f.o, (z - f.sz) * 0.035 - f.o));
          rel = f.amp * (0.1 + 0.9 * sstep(0.6, 0.8, m)) + 2.2 * N.n1((x - f.sx) * 0.12, (z - f.sz) * 0.12) * sstep(0.6, 0.8, m);
        } else {
          const th = Math.atan2(z - f.z, x - f.x), rg = 1 - Math.abs(N.n3((x - f.sx) * 0.05 + f.o, (z - f.sz) * 0.05));
          const sg = 0.5 + 0.5 * Math.cos(th * f.k + 2.5 * N.n2((x - f.sx) * 0.02, (z - f.sz) * 0.02)), edge = sstep(0.45, 0.9, u);
          rel = f.amp * (0.3 + 0.7 * sstep(0.25, 0.9, rg)) * (1 - edge * (0.8 - 0.8 * sg));
          rel += 5 * sstep(0.72, 0.95, N.n4((x - f.sx) * 0.017 + f.o, (z - f.sz) * 0.017)) * (1 - sstep(0.6, 0.9, u));
        }
        let ht = f.plat + rel + N.n1((x - f.sx) * 0.3, (z - f.sz) * 0.3) * 0.45 * (1 - RLAG);
        if (RLAG > 0) ht += (-18.5 + N.n2((x - f.sx) * 0.1, (z - f.sz) * 0.1) * 0.3 - ht) * RLAG;
        return h + (ht - h) * w;
      }
      case 'vent': {
        const d = Math.hypot(x - f.x, z - f.z);
        if (d >= f.R) return h;
        return h + f.mound * (1 - sstep(0, f.r * 1.15, d)) + N.n1((x - f.sx) * 0.15 + f.o, (z - f.sz) * 0.15) * 0.5 * (1 - sstep(0, f.r, d));
      }
      case 'magma': {
        if (Math.hypot(x - f.x, z - f.z) >= f.R) return h;
        const d = minLines(f.lines, x, z);
        const w = f.w;
        return h + 2.4 * (1 - sstep(3, 24, d)) - 1.9 * (1 - sstep(0.3, 3.6 + w, d)) + 0.75 * Math.exp(-(((d - 4.4 - w) / 1.7) ** 2));
      }
      case 'volcano': {
        const d = volcanoD(f, x, z);
        if (d >= f.r) return h;
        const yR = -f.summit;
        if (d < f.rimR) {
          const yF = yR - 4.8, k = sstep(f.craterR * 0.55, f.rimR, d);
          return yF + (yR + 0.6 - yF) * k * k;
        }
        const t = clamp((d - f.rimR) / (f.r - f.rimR), 0, 1);
        const th = Math.atan2(z - f.z, x - f.x), gul = 1 + 0.1 * N0.n3(th * 3.1 + f.o, d * 0.04) + 0.06 * N.n2((x - f.sx) * 0.09, (z - f.sz) * 0.09);
        const g = 1 - Math.pow(1 - t, 2.1 * gul);
        return yR + (h - yR) * g + 0.7 * Math.exp(-(((d - f.rimR) / 2.4) ** 2));
      }
      case 'cave': case 'arch': case 'wreck': {
        const w = orientedW(f, x, z);
        return w > 0 ? h + (f.y0 - h) * w : h;
      }
      case 'canyon': {
        if (f.run || Math.hypot(x - f.x, z - f.z) >= f.R) return h;   // run canyons are carved last (runCarve)
        lineDist(f.line, x, z);
        const d = LD + N.n2((x - f.sx) * 0.09 + f.o, (z - f.sz) * 0.09) * 2.2, tp = taper(LT, 0.1);
        return h - f.depth * tp * (1 - sstep(f.hw * 0.5, f.hw * 2.0, d));
      }
      case 'trench': {
        if (Math.hypot(x - f.x, z - f.z) >= f.R) return h;
        lineDist(f.line, x, z);
        return h - f.depth * taper(LT, 0.16) * (1 - sstep(f.hw * 0.35, f.hw, LD + N.n2((x - f.sx) * 0.02, (z - f.sz) * 0.02) * 6));
      }
      case 'dropoff': {
        if (Math.hypot(x - f.x, z - f.z) >= f.R) return h;
        lineDist(f.line, x, z);
        const side = LS * LD, lat = 1 - sstep(f.lat * 0.6, f.lat, Math.abs(side));
        // raised shelf on the +side, a sheer wall of 2*wd across the line
        return h + f.depth * taper(LT, 0.14) * lat * sstep(-f.wd, f.wd, side + N.n2((x - f.sx) * 0.03, (z - f.sz) * 0.03) * 6);
      }
      case 'seamount': {
        if (Math.hypot(x - f.x, z - f.z) >= f.R) return h;
        lineDist(f.line, x, z);
        const k = 1 - sstep(f.hw * 0.12, f.hw, LD + N.n2((x - f.sx) * 0.03 + f.o, (z - f.sz) * 0.03) * 5);
        return h + f.rise * taper(LT, 0.22) * k * (0.85 + 0.15 * N.n1((x - f.sx) * 0.05, (z - f.sz) * 0.05));
      }
      case 'garden': {
        const d = Math.hypot(x - f.x, z - f.z);
        return d >= f.R ? h : h + 1.2 * (1 - sstep(0, f.r * 1.1, d)) * (0.5 + N.n1((x - f.sx) * 0.05, (z - f.sz) * 0.05));
      }
      case 'meadow': {   // the shoal: sand at depth dm with a few metres of gentle undulation, eased into the ordinary seabed over the skirt S beyond the ragged rim
        if (Math.hypot(x - f.x, z - f.z) >= f.R) return h;
        const w = 1 - sstep(0, f.S, meadowEdge(f, x, z));
        if (w <= 0) return h;
        const ht = -f.dm + 1.3 * N.n2((x - f.sx) * 0.03 + f.o, (z - f.sz) * 0.03 - f.o) + 0.45 * N.n1((x - f.sx) * 0.09 + f.o, (z - f.sz) * 0.09) + 0.12 * N.n3((x - f.sx) * 0.25 + f.o, (z - f.sz) * 0.25 - f.o);   // swell, dune and ripple
        return h + (ht - h) * w;
      }
      case 'ruincity': {
        const d = Math.hypot(x - f.x, z - f.z);
        if (d >= f.R) return h;
        const w = cityW(f, d, x, z);
        return w > 0 ? h + (cityTarget(f, x, z) + 0.12 * N.n1((x - f.sx) * 0.09, (z - f.sz) * 0.09) - h) * w : h;
      }
    }
    return RK.types.has(f.type) ? RK.shapeH(f, x, z, h) : h;
  }

  /**
   * Run canyon shape at (x, z): sets RS_K (0..1, how much of the crevice depth is cut here: the ramp at each end times the wall profile across the line), RS_DEP (the crevice depth
   * there, line.dep interpolated along the line) and RS_REF (the base seabed the floor is measured from, line.ref interpolated). The walls are CT_WALL m of depth per metre across
   * (about 66 degrees on average, a smoothstep so the floor and the rim are rounded), the floor half-width and the rim half-width come from crevEdges.
   */
  let RS_K = 0, RS_DEP = 0, RS_REF = 0;
  function runShape(f, x, z) {
    RS_K = 0;
    if (Math.hypot(x - f.x, z - f.z) >= f.R) return;
    const L = f.line, bb = L.bb;
    if (x < bb[0] || x > bb[2] || z < bb[1] || z > bb[3]) return;
    lineDist(L, x, z);
    const s = LT * L.total, cum = L.cum, n = L.len.length;
    let i = 0;
    while (i < n - 1 && cum[i + 1] <= s) i++;
    const t = L.len[i] > 0 ? clamp((s - cum[i]) / L.len[i], 0, 1) : 0, dep = L.dep[i] + (L.dep[i + 1] - L.dep[i]) * t;
    crevEdges(dep, f.hwm);
    const d = LD + N.n2((x - f.sx) * 0.09 + f.o, (z - f.sz) * 0.09) * 1.8;
    if (d >= RC_B) return;
    const k = sstep(0, CT_RAMP, s) * sstep(L.total, L.total - CT_RAMP, s) * (1 - sstep(RC_A, RC_B, d));
    if (k <= 0) return;
    RS_K = k; RS_DEP = dep; RS_REF = L.ref[i] + (L.ref[i + 1] - L.ref[i]) * t;
  }
  /** true within the flyable corridor of run canyon f: closer to the centre line than the widest rim half-width plus 4 m (the line's ends included: the ramps and the open ground in front of the marker lines) */
  function runClear(f, x, z) {
    if (Math.hypot(x - f.x, z - f.z) >= f.R) return false;
    const bb = f.line.bb;
    if (x < bb[0] || x > bb[2] || z < bb[1] || z > bb[3]) return false;
    lineDist(f.line, x, z);
    return LD < f.hw * 2 + 4;
  }
  /**
   * Run canyon carve, applied after every other place: the floor is always `dep` below the base seabed the line was laid out on (line.ref,
   * interpolated along the line), even where a pad / seamount / garden raised the ground, and the raised ground is blended down to that
   * reference only inside the carve so the banks stay untouched. The floor is never deeper than ref - dep (which the walk and the depth clamp keep
   * inside the diveable range): ground another place dug below that (an ordinary canyon crossing, a drop-off wall) is brought back up to it near the
   * line centre; the allowance grows steeply away from the centre so the banks are not filled.
   */
  function runCarve(f, x, z, h) {
    runShape(f, x, z);
    const k = RS_K;
    if (k <= 0) return h;
    const ref = RS_REF, dep = RS_DEP;
    return Math.max(h - (h > ref ? (h - ref) * k : 0) - dep * k, ref - dep * k - 60 * (1 - k));
  }

  /** 0..1 how much this place makes the ground "rock" (colour, hardness, rock decor) */
  function rockK(f, x, z) {
    switch (f.type) {
      case 'vent': return (1 - sstep(f.r * 0.3, f.r * 1.2, Math.hypot(x - f.x, z - f.z))) * 0.85;
      case 'magma': return 1 - sstep(10, 32, minLines(f.lines, x, z));
      case 'volcano': return 1 - sstep(f.r * 0.85, f.r * 1.1, volcanoD(f, x, z));
      case 'cave': case 'arch': return padW(f, x, z) > 0.2 ? 1 : 0.7 * padW(f, x, z) / 0.2;
      case 'canyon': { if (Math.hypot(x - f.x, z - f.z) >= f.R) return 0; lineDist(f.line, x, z); return (1 - sstep(f.hw * 1.2, f.hw * 2.5, LD)) * taper(LT, 0.1); }
      case 'garden': return 1 - sstep(f.r * 0.7, f.r * 1.2, Math.hypot(x - f.x, z - f.z));
      case 'trench': { if (Math.hypot(x - f.x, z - f.z) >= f.R) return 0; lineDist(f.line, x, z); return 0.7 * taper(LT, 0.2) * (1 - sstep(f.hw * 0.6, f.hw * 1.15, LD)); }
    }
    return RK.types.has(f.type) ? RK.rockK(f, x, z) : f.isl ? IS.rockK(f, x, z) : 0;
  }

  /** the dominant biome weights contributed by a feature at (x,z): writes into w */
  function biomeK(f, x, z, w) {
    switch (f.type) {
      case 'bigreef': { const k = reefW(f, x, z); if (k > w.bigreef) w.bigreef = k; break; }
      case 'vent': { const k = 1 - sstep(f.r * 0.5, f.r * 1.3, Math.hypot(x - f.x, z - f.z)); if (k > w.vent) w.vent = k; break; }
      case 'magma': { const k = 1 - sstep(4, 34, minLines(f.lines, x, z)); if (k > w.magma) w.magma = k; break; }
      case 'volcano': { const k = 1 - sstep(f.r * 0.5, f.r * 1.15, volcanoD(f, x, z)); if (k > w.magma) w.magma = k; break; }
      case 'cave': case 'arch': { const k = padW(f, x, z); if (k > w.cave) w.cave = k; break; }
      case 'garden': { const k = 1 - sstep(f.r * 0.6, f.r * 1.25, Math.hypot(x - f.x, z - f.z)); if (k > w.cave) w.cave = k; break; }
      case 'canyon': { if (Math.hypot(x - f.x, z - f.z) >= f.R) break; lineDist(f.line, x, z); const k = (1 - sstep(f.hw * 1.0, f.hw * 3, LD)) * taper(LT, 0.1); if (k > w.cave) w.cave = k; break; }
      case 'wreck': { const k = 1 - sstep(8, 30, Math.hypot(x - f.x, z - f.z)); if (k > w.wreck) w.wreck = k; break; }
      case 'trench': { if (Math.hypot(x - f.x, z - f.z) >= f.R) break; lineDist(f.line, x, z); const k = (1 - sstep(f.hw * 0.7, f.hw * 1.4, LD)) * taper(LT, 0.2); if (k > w.trench) w.trench = k; break; }
      case 'dropoff': { if (Math.hypot(x - f.x, z - f.z) >= f.R) break; lineDist(f.line, x, z); const k = (1 - sstep(f.wd * 0.8, f.wd * 3, LD)) * taper(LT, 0.14); if (k > w.trench) w.trench = k; break; }
      case 'meadow': { const k = meadowDensity(f, x, z); if (k > w.meadow) w.meadow = k; break; }
      case 'mangrove': { const k = 1 - sstep(f.rf * 0.85, f.rf * 1.05, Math.hypot(x - f.x, z - f.z)); if (k > w.mangrove) w.mangrove = k; break; }   // the shallow flat of a mangrove coast (the map kind, seamap-store.js KIND)
    }
    if (RK.types.has(f.type)) RK.biomeK(f, x, z, w);
  }

  // surface tint: composes onto out = { k, r, g, b, glow }
  const mixTint = (o, k, r, g, b) => { if (k <= 0) return; const t = k / (o.k + k); o.r += (r - o.r) * t; o.g += (g - o.g) * t; o.b += (b - o.b) * t; o.k = Math.max(o.k, k); };
  function shapeSurface(f, x, z, o) {
    switch (f.type) {
      case 'bigreef': {
        if (reefW(f, x, z) <= 0) return;
        const lag = RLAG; mixTint(o, lag * 0.75, 0.9, 0.86, 0.68);
        const m = N.n1((x - f.sx) * 0.09 + f.o, (z - f.sz) * 0.09) + 0.5 * N.n2((x - f.sx) * 0.42 + f.o, (z - f.sz) * 0.42), m2 = 0.8 + 0.4 * N.n3((x - f.sx) * 0.8, (z - f.sz) * 0.8), k = RW * 0.6 * (1 - lag * 0.9) * coralK(x, z);   // coral-covered rock: saturated blotches of pink, orange, olive and teal; bare rock where the sea is too cold for corals (climate-decor.js)
        if (m > 0.55) mixTint(o, k, 0.8 * m2, 0.26 * m2, 0.4 * m2); else if (m > 0.15) mixTint(o, k, 0.85 * m2, 0.5 * m2, 0.12 * m2); else if (m > -0.3) mixTint(o, k, 0.5 * m2, 0.5 * m2, 0.16 * m2); else mixTint(o, k, 0.14 * m2, 0.5 * m2, 0.42 * m2);
        break;
      }
      case 'vent': {
        const d = Math.hypot(x - f.x, z - f.z); if (d >= f.R) return;
        const k = Math.min(1, 1.35 * (1 - sstep(f.r * 0.3, f.r * 1.25, d))), n = N.n1((x - f.sx) * 0.11 + f.o, (z - f.sz) * 0.11) + 0.4 * N.n2((x - f.sx) * 0.4, (z - f.sz) * 0.4), m = 0.85 + 0.3 * N.n3((x - f.sx) * 0.9, (z - f.sz) * 0.9);
        if (n > 0.45) mixTint(o, k * 0.95, 0.85 * m, 0.82 * m, 0.7 * m); else if (n > 0.05) mixTint(o, k * 0.9, 0.62 * m, 0.27 * m, 0.08 * m); else if (n > -0.35) mixTint(o, k * 0.9, 0.55 * m, 0.45 * m, 0.1 * m); else mixTint(o, k * 0.9, 0.12 * m, 0.1 * m, 0.09 * m);
        break;
      }
      case 'magma': {
        if (Math.hypot(x - f.x, z - f.z) >= f.R) return;
        const d = minLines(f.lines, x, z);
        mixTint(o, (1 - sstep(3, 26, d)) * 0.9, 0.12, 0.11, 0.12);
        o.glow = Math.max(o.glow, 0.75 * Math.pow(Math.max(0, 1 - d / 9), 2.2));
        break;
      }
      case 'volcano': {
        const d = volcanoD(f, x, z); if (d >= f.r) return;
        const ash = 0.5 + 0.5 * N.n2((x - f.sx) * 0.05 + f.o, (z - f.sz) * 0.05), v = 0.14 + ash * 0.12;
        mixTint(o, (1 - sstep(f.r * 0.8, f.r, d)) * 0.93, v, v * 0.96, v * 1.02);
        o.glow = Math.max(o.glow, 0.85 * Math.exp(-Math.max(0, d - f.craterR * 0.7) / 4) * (1 - 0.6 * sstep(0, 10, d - f.rimR)));
        let rd = 1e9; for (const L of f.rivers) { lineDist(L, x, z); if (LD < rd) rd = LD; }
        o.glow = Math.max(o.glow, 0.55 * Math.pow(Math.max(0, 1 - rd / 6.5), 2.2));
        break;
      }
      case 'wreck': {
        const k = wreckW(f, x, z); mixTint(o, k * 0.5, 0.78, 0.7, 0.5); break;
      }
      case 'canyon': {   // a run canyon's walls and floor are dark rock: the crevice reads as a crevice from above and from inside (ordinary canyons keep their colours)
        if (!f.run) return;
        runShape(f, x, z);
        if (RS_K <= 0) return;
        const m = 0.85 + 0.3 * N.n3((x - f.sx) * 0.6, (z - f.sz) * 0.6);
        mixTint(o, Math.min(1, RS_K * 1.8) * 0.93, 0.19 * m, 0.2 * m, 0.24 * m);
        break;
      }
      case 'trench': {
        if (Math.hypot(x - f.x, z - f.z) >= f.R) return;
        lineDist(f.line, x, z); mixTint(o, 0.45 * taper(LT, 0.2) * (1 - sstep(f.hw * 0.7, f.hw * 1.1, LD)), 0.3, 0.32, 0.36); break;
      }
      case 'meadow': mixTint(o, 0.55 * meadowDensity(f, x, z), 0.46, 0.5, 0.3); break;   // sand darkened and greened under the blades
      case 'ruincity': {   // paving along the streets of the grid and over the forum, sand and silt between the buildings (the layout: src/ruins-city.js)
        const d = Math.hypot(x - f.x, z - f.z);
        if (d >= f.R) return;
        const w = cityW(f, d, x, z); if (w <= 0) return;
        const c = Math.cos(f.yaw), s = Math.sin(f.yaw), dx = x - f.x, dz = z - f.z, u = dx * c + dz * s, v = -dx * s + dz * c, B = f.B, hw = f.gw * 0.5;
        const fu = u / B - Math.floor(u / B), fv = v / B - Math.floor(v / B), su = Math.abs(fu - 0.5) * B, sv = Math.abs(fv - 0.5) * B;
        const street = (Math.abs(u) < f.fu && Math.abs(v) < f.fv) ? 1 : 1 - sstep(hw - 0.4, hw + 0.4, Math.min(su, sv));
        const n = N.n1((x - f.sx) * 0.17 + f.lay, (z - f.sz) * 0.17), cover = 0.5 + 0.5 * sstep(-0.35, 0.35, n);   // sand drifts over the paving
        const m = 0.9 + 0.2 * N.n3((x - f.sx) * 0.7, (z - f.sz) * 0.7);
        if (street > 0.05) mixTint(o, w * 0.62 * street * cover, 0.6 * m, 0.62 * m, 0.57 * m);
        mixTint(o, w * 0.32 * (1 - street), 0.62 * m, 0.6 * m, 0.46 * m);
        break;
      }
    }
    if (RK.types.has(f.type)) RK.shapeSurface(f, x, z, o); else if (f.isl) IS.shapeSurface(f, x, z, o);
  }

  // ---------------------------------------------------------------- public pieces
  const pubs = new WeakMap();
  const pubOf = (f, field) => {
    let p = pubs.get(f);
    if (!p) {
      p = { type: f.type, id: f.rare ? f.rare.id : f.id, x: f.x, z: f.z, r: f.r, f };   // id: the rare wreck's name for named rare wrecks (photo.js forwards it)
      if (f.type === 'iceberg') p.y = 0;   // a floating place: the waterline, not the seabed under it
      else Object.defineProperty(p, 'y', { get: () => field.heightAt(f.x, f.z), enumerable: true });
      pubs.set(f, p);
    }
    return p;
  };
  /** featuresNear for the big islands outside the cell block: the query disc against the place's own footprint disc */
  const wideHit = (out, g, x, z, radius, field) => { const dx = g.x - x, dz = g.z - z, R = radius + g.r; if (dx * dx + dz * dz < R * R) out.push(pubOf(g, field)); };
  /** largest query radius `IS.bigAround` (the cached list of the big islands within IS.BS cells) covers for footprints up to BIG_MAX_RAD */
  const BIG_FAST = (IS.BS - 1) * CELL - BIG_MAX_RAD;
  let bgX = NaN, bgZ = NaN, bgL = EMPTY;

  // The *L variants take a near() list so a composite query (biomeAt, terrain vertices, ...) looks it up once for all of its parts.
  function heightL(L, x, z, h) {
    const S = L.shape;
    for (let i = 0; i < S.length; i++) h = shapeH(S[i], x, z, h);
    const R = L.runs;
    for (let i = 0; i < R.length; i++) h = runCarve(R[i], x, z, h);   // run canyons win over pads, seamounts, ... that would fill them
    if (h > -6) h = -6;   // the seabed never comes closer than 6 m to the waterline ...
    const I = L.isles;
    for (let i = 0; i < I.length; i++) h = IS.islandH(I[i], x, z, h);   // ... except inside an island (biomes-islands.js)
    return h;
  }
  function rockL(L, x, z, r) {
    for (let i = 0; i < L.length; i++) {
      const f = L[i];
      if (f.type === 'bigreef') { r *= 1 - reefW(f, x, z) * 0.9; } else if (f.type === 'meadow') { r *= 1 - meadowShape(f, x, z) * 0.95; } else if (f.type === 'ruincity') { r *= 1 - cityK(f, x, z) * 0.95; } else { const k = rockK(f, x, z); if (k > r) r = k; }
    }
    return r;
  }
  function reefL(L, x, z, r) { for (let i = 0; i < L.length; i++) { const f = L[i]; if (f.type === 'bigreef') { const k = reefW(f, x, z); if (k > r) r = k; } } return r; }
  function weightsL(L, x, z, w) { for (let i = 0; i < L.length; i++) biomeK(L[i], x, z, w); return w; }
  function surfaceL(L, x, z, o) { o.k = 0; o.glow = 0; o.isl = 0; for (let i = 0; i < L.length; i++) shapeSurface(L[i], x, z, o); return o; }

  // featuresNear scans a (2 span + 1)^2 block of cells: the concatenated feature lists of that block are kept per block
  const blocks = new Map();
  function blockFeatures(cx, cz, span) {
    const key = ckey(cx, cz) * 64 + span;
    let fl = blocks.get(key);
    if (fl === undefined) {
      fl = [];
      for (let dz = -span; dz <= span; dz++) for (let dx = -span; dx <= span; dx++) for (const f of cellFeatures(cx + dx, cz + dz)) fl.push(f);
      if (blocks.size >= 64) blocks.clear();
      blocks.set(key, fl);
    }
    return fl;
  }

  const resetCells = () => { cells.clear(); rawCells.clear(); wreckCache.clear(); runMemo.clear(); trails.clear(); nearA.clear(); nearB.clear(); blocks.clear(); mKey = NaN; mList = EMPTY; bgX = NaN; bgZ = NaN; bgL = EMPTY; IS.reset(); ICE.reset(); };
  bus.on('setting', (id) => { if (id.startsWith('places.') || id === 'wrecks.rare' || id === 'surface.islands' || id === 'surface.icebergs' || id === 'world.climate' || id === 'world.wrap') resetCells(); });   // debug rarity settings: places are made again (features/debug.js rebuilds the terrain)
  return {
    /** test hook (wrecks/place.js forceRare): drop every cached cell so features are made again */
    resetCells,
    /** ruins.rarity (features/ruins.js): multiplier of the per-cell odds of a ruin trail; the places are made again */
    setRuinRarity(k) { ruinK = k; resetCells(); },
    near, cellFeatures,
    heightL, rockL, reefL, weightsL, surfaceL,
    height(x, z, h) { return heightL(near(x, z), x, z, h); },
    rock(x, z, r) { return rockL(near(x, z), x, z, r); },
    reef(x, z, r) { return reefL(near(x, z), x, z, r); },
    weights(x, z, w) { return weightsL(near(x, z), x, z, w); },
    surface(x, z, o) { return surfaceL(near(x, z), x, z, o); },
    pubOf, toLocal, orientedW, volcanoD, rocks: RK, meadowDensity, islands: IS, ice: ICE,
    /** the island (feature record) whose influence disc contains (x, z), or null: land and shore ground (fauna spawns keep out of it) */
    islandAt(x, z) { const I = near(x, z).isles; for (let i = 0; i < I.length; i++) if (Math.hypot(x - I[i].x, z - I[i].z) < I[i].R) return I[i]; return null; },
    /** seagrass density 0..1 at (x, z): the ragged meadow outline times its sand clearings; 0 outside every meadow */
    meadowAt(x, z) { const L = near(x, z); let d = 0; for (let i = 0; i < L.length; i++) if (L[i].type === 'meadow') { const k = meadowDensity(L[i], x, z); if (k > d) d = k; } return d; },
    /** big reef footprint at (x,z): o = { w (0..1 inside the reef), u (distance / local radius), lag (lagoon 0..1) } */
    /** true inside the pad of a cave / arch / wreck: generic rocks, coral and weed keep out */
    clear(x, z) { const L = near(x, z); for (let i = 0; i < L.length; i++) { const t = L[i].type; if ((t === 'cave' || t === 'arch' || t === 'wreck') && orientedW(L[i], x, z) > 0.12) return true; if (t === 'ruincity' ? cityK(L[i], x, z) > 0.25 : t === 'ruin' && Math.hypot(x - L[i].x, z - L[i].z) < L[i].r + 1.5) return true; if (RK.types.has(t) && RK.clear(L[i], x, z)) return true; if (t === 'canyon' && L[i].run && runClear(L[i], x, z)) return true; } return false; },
    /** how much of a run canyon's depth is cut at (x, z), 0..1 (0 outside the crevice): its floor and walls are kept clear of decor */
    runK(f, x, z) { runShape(f, x, z); return RS_K; },
    /** true inside a run canyon's flyable corridor (its rim half-width + 4 m either side of the line, also the last metres past each end): no generic rocks, coral, weed or wall decor stands there */
    runClear(f, x, z) { return runClear(f, x, z); },
    reefInfo(f, x, z, o) { reefW(f, x, z); o.w = RW; o.u = RU; o.lag = RLAG; return o; },
    /** features whose disc intersects the query disc */
    featuresNear(x, z, radius, field) {
      const cx = Math.floor(x * INV), cz = Math.floor(z * INV), span = Math.ceil((radius + 400) * INV), out = [], fl = blockFeatures(cx, cz, span);
      for (let i = 0; i < fl.length; i++) {
        const f = fl[i], dx = f.x - x, dz = f.z - z, R = radius + f.r;
        if (!(R > 0)) continue;
        // squared distances; within a hair of the rim the exact Math.hypot test decides so the result set is unchanged
        const d2 = dx * dx + dz * dz, R2 = R * R;
        if (d2 < R2 * (1 - 1e-9) || (d2 <= R2 * (1 + 1e-9) && Math.hypot(dx, dz) < R)) out.push(pubOf(f, field));
      }
      if (BIG_K > 0) {   // a big island's footprint (r up to BIG_MAX_RAD) reaches past the block's +400 m: the ones whose centre cell lies outside the block are tested here (the cached list of the cell up to BIG_FAST, else a walk over the cells that can hold one)
        // (no closure: this runs every frame for several callers)
        if (radius <= BIG_FAST) {
          if (cx !== bgX || cz !== bgZ) { bgX = cx; bgZ = cz; bgL = IS.bigAround(cx, cz); }   // (the last cell's list: the callers stay in one cell for many calls)
          const bg = bgL;
          for (let i = 0; i < bg.length; i++) {
            const g = bg[i], dx = g.x - x, dz = g.z - z, R = radius + g.r;
            if (dx * dx + dz * dz >= R * R) continue;   // (out of reach: the common case)
            const gx = Math.floor(g.x * INV) - cx, gz = Math.floor(g.z * INV) - cz;
            if (gx < -span || gx > span || gz < -span || gz > span) out.push(pubOf(g, field));   // (the ones inside the block were found above)
          }
        } else {
          const n = Math.ceil((radius + BIG_MAX_RAD) * INV) + 1;   // (a centre d away can lie in a cell up to d / CELL + 1 cells off)
          for (let dz = -n; dz <= n; dz++) for (let dx = -n; dx <= n; dx++) {
            if (dx >= -span && dx <= span && dz >= -span && dz <= span) continue;
            if (!IS.bigCandidate(cx + dx, cz + dz)) continue;
            const b = IS.cellIslands(cx + dx, cz + dz).big;
            if (b) for (let i = 0; i < b.length; i++) wideHit(out, b[i], x, z, radius, field);
          }
        }
      }
      return out;
    },
    findFeature(type, x, z, maxR, field) {
      let best = null, bd = 1e18;
      const span = Math.ceil(maxR * INV), cx = Math.floor(x * INV), cz = Math.floor(z * INV);
      const want = Array.isArray(type) ? type : [type];
      for (let ring = 0; ring <= span + 1; ring++) {
        for (let dz = -ring; dz <= ring; dz++) for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          for (const f of cellFeatures(cx + dx, cz + dz)) {
            if (!want.includes(f.type)) continue;
            const d = Math.hypot(f.x - x, f.z - z);
            if (d < bd && d <= maxR) { bd = d; best = f; }
          }
        }
        if (best && bd < (ring) * CELL) break;
      }
      return best ? pubOf(best, field) : null;
    },
  };
}
