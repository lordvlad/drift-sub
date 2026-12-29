/**
 * Islands: the land of the world. Three rare kinds of place that break the surface (see docs/break-the-surface.md, section 4):
 *   islet      a rocky dome 5-40 m across, 3-25 m tall, with sea stacks around it (rises from seabed <= 25 m deep)
 *   volisland  a volcanic island 100-300 m across, summit 30-90 m above the water, crater, smoke, black sand (rises from any depth the profile reaches)
 *   cay        a low sand cay 1-3 m high on a reef flat with palms, or (a third of them) a ring of cays around a lagoon 4-8 m deep (an atoll)
 *   mangrove   a tropical mangrove coast: low mud banks and root thickets in a wide shallow flat (0.2-3 m deep) with creeks, only where the NATURAL tropical zone weight is high (climate.js tropicalNatural); never removes another island
 * They are NOT in RATES: every kind has its own rng stream per cell (the same pattern as the ruin trails), so a world without islands
 * (setting surface.islands = 0) is bit-identical to the world before they existed, and with islands only the places inside an island's
 * footprint (its influence disc R) are gone: an island removes ordinary places the way a run canyon does, and gives way to run canyons, wrecks and ruins.
 *
 * Shape: biomes.js calls islandH last (after the run canyons, after the global seabed cap of -6 m): the island's own height function g is blended into the
 * seabed with a smooth max (`smax`) and a weight that fades to 0 at R, so the 1.6 m terrain grid carries the shore and nothing changes beyond R.
 * Every function is a pure function of (seed, profile of the cell, x, z).
 */
import { mulberry32, hash2 } from './noise.js';
import { tropicalNatural } from './climate.js';
import { wrapCell } from './world-size.js';
import { registerSetting } from './settings.js';
import { BIG_K, BIG_ODDS, BIG_MAX_R, BIG_MAX_RAD } from './places-big.js';

/** roll odds per km2 for [lemon, manta, barracuda, squid], before the site (depth, reefs, clear of other places) filters them like the RATES of the other places
 *  (the lived-in densities come out at about 0.03-0.2 per km2) */
export const ISLAND_RATES = {
  islet:     [0.7, 0.4, 0.07, 0.06],     // manta: headlands (the roll is low where nearly every cell has a shallow enough spot)
  volisland: [0.18, 0.4, 0.12, 0.3],     // squid: volcanic country
  cay:       [1.6, 1.2, 1.6, 1.6],       // lemon: reefs (the deep worlds have fewer reefs and shallow banks: a higher roll evens the distances out)
  mangrove:  [3.0, 1.2, 0.12, 0.16],      // after the others: its own rng stream (k = 3), times the tropical weight of the cell (smoothstep 0.5 .. 0.9); lemon and manta have the shallow banks it needs
};
/** deepest base seabed an islet may rise from, per profile: 25 m for the shallow lemon and manta worlds (spec); the deep barracuda and squid worlds have almost no seabed that shallow, so their islets are pinnacles rising from up to 45 m */
const ISLET_DEPTH = [25, 25, 45, 45];
/** deepest base seabed a mangrove flat may sit on: the shallow worlds grow it on their banks, the deep ones on a pinnacle's shelf */
const MANGROVE_DEPTH = [24, 24, 40, 40];
const MG_K = 3;   // index of 'mangrove' in ISLAND_TYPES (the rng stream of the cell)
export const ISLAND_TYPES = Object.keys(ISLAND_RATES);
/** `o.isl` code of the terrain surface query (1 islet, 2 volcanic island, 3 cay): land shading in terrain.js */
export const ISL_CODE = { islet: 1, volisland: 2, cay: 3, mangrove: 4 };

let ISL_K = 1;
registerSetting({ id: 'surface.islands', group: 'Surface', label: 'Islands: rarity multiplier (x, 0 = none; the world is then identical to one without islands)', type: 'number', min: 0, max: 20, step: 0.1, value: 1, apply: (v) => { ISL_K = v; } });
let MG_RATE = 1;
registerSetting({ id: 'places.mangrove', group: 'Places', label: 'Mangrove coasts rarity (x, 0 = none; the world is then identical to one without mangroves)', type: 'number', min: 0, max: 20, step: 0.1, value: 1, apply: (v) => { MG_RATE = v; } });

const TWO_PI = 6.283185307179586;
/** the first draw of `mulberry32(a)` without making the closure */
const first01 = (a) => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** smooth maximum (quadratic, blend width k): never below max(a, b) */
const smax = (a, b, k) => { const d = a > b ? a - b : b - a; return (a > b ? a : b) + (d < k ? (k - d) * (k - d) / (4 * k) : 0); };

/**
 * @param H { CELL, seed, RG (regions), N (noise table), base ({ height, rock }), depthAt, site, rawFeatures, ruinCell, distToLine, ckey, makeLine, sstep, clamp, mixTint }
 */
export function createIslandPlaces(H) {
  const { CELL, seed, RG, N, N0, base, depthAt, site, rawFeatures, ruinCell, distToLine, ckey, sstep, clamp } = H;
  const INV = 1 / CELL, CELL_KM2 = (CELL * CELL) / 1e6, EMPTY = [];
  const rr = (rng, a, b) => a + rng() * (b - a);
  const types = new Set(ISLAND_TYPES);

  /** deepest base seabed in a disc of radius `rad` around (x, z) (centre plus two rings of 8) */
  function maxDepth(x, z, rad) {
    let m = depthAt(x, z);
    for (let k = 0; k < 8; k++) {
      const a = k * 0.7854, c = Math.cos(a), s = Math.sin(a);
      m = Math.max(m, depthAt(x + c * rad, z + s * rad), depthAt(x + c * rad * 0.55, z + s * rad * 0.55));
    }
    return m;
  }

  /** the shallowest spot of the cell's inner window (a 10 x 10 look-out, then a short climb toward shallower ground), or null when nothing there is <= maxD deep: shallow patches are small, random samples miss them */
  function shallowSite(rng, ix, iz, maxD) {
    let bx = 0, bz = 0, bd = 1e9;
    for (let j = 0; j < 10; j++) for (let i = 0; i < 10; i++) {
      const x = (ix + 0.12 + (i + rng()) * 0.076) * CELL, z = (iz + 0.12 + (j + rng()) * 0.076) * CELL, d = depthAt(x, z);
      if (d < bd) { bd = d; bx = x; bz = z; }
    }
    for (let st = 12; st >= 3; st *= 0.5) for (let k = 0; k < 8; k++) {
      const a = k * 0.7854, x = bx + Math.cos(a) * st, z = bz + Math.sin(a) * st, d = depthAt(x, z);
      if (d < bd) { bd = d; bx = x; bz = z; }
    }
    return bd <= maxD ? [bx, bz] : null;
  }

  // ---------------------------------------------------------------- makers (rng = the type's own stream of the cell, PR = profile of the cell)
  const MAKE = {
    islet(rng, ix, iz, PR) {
      const s = shallowSite(rng, ix, iz, ISLET_DEPTH[PR.id]);
      if (!s) return null;
      const rho = 2.5 + Math.pow(rng(), 1.5) * 17.5;                       // shore radius: 5-40 m across
      const hh = 3 + Math.min(1, (rho - 2.5) / 17.5 * 0.55 + rng() * 0.5) * 22;   // 3-25 m
      const slope = 1 + rng() * 0.4, d0 = maxDepth(s[0], s[1], rho * 1.4 + 20) + 4;
      const Rin = rho * 1.25 + d0 / slope + 4, o = rng() * 90;
      // sea stacks standing in the water around the dome: x, z, top above the waterline (m), radius (m), variant, yaw
      const sp = [], n = Math.floor(rng() * 5);
      for (let t = 0; t < n * 6 && sp.length < n * 6; t++) {
        const a = rng() * TWO_PI, d = rho * rr(rng, 0.9, 1.9) + 3, x = s[0] + Math.cos(a) * d, z = s[1] + Math.sin(a) * d, rad = rr(rng, 1.3, 2.6);
        let ok = depthAt(x, z) < 30;
        for (let i = 0; ok && i < sp.length; i += 6) if (Math.hypot(sp[i] - x, sp[i + 1] - z) < sp[i + 3] + rad + 3) ok = false;
        if (ok) sp.push(x, z, rr(rng, 2.5, Math.min(11, 3 + hh * 0.5)), rad, Math.floor(rng() * 3), rng() * TWO_PI);
      }
      let reach = rho; for (let i = 0; i < sp.length; i += 6) reach = Math.max(reach, Math.hypot(sp[i] - s[0], sp[i + 1] - s[1]) + sp[i + 3]);
      return { kind: 'islet', x: s[0], z: s[1], r: reach, rho, R: Math.max(Rin, reach + 6) + 18, Rin: Math.max(Rin, reach + 6), H: hh, slope, wob: rho * 0.18, wf: 1.2 / (rho + 4), o, sp, y0: -d0 };
    },
    volisland(rng, ix, iz, PR) {
      const s = site(rng, ix, iz, (x, z) => { const d = depthAt(x, z); return d < 14 || d > PR.reach ? -1 : 0.4 + base.rock(x, z) * 0.6 + (d > 30 ? 0.3 : 0); }, 24);
      if (!s) return null;
      const rho = 50 + rng() * 100, hh = 30 + rng() * 60, craterR = 9 + rng() * 8, rimR = craterR * 1.5;
      const dmax = maxDepth(s[0], s[1], rho + 60) + 8, slope = Math.max(0.42, dmax / 200);
      const Rin = rho + dmax / slope;
      const rivers = [], nr = 2 + Math.floor(rng() * 2);   // lava trickles down the flank: heading, wiggle phase, reach (fraction of the cone)
      for (let i = 0; i < nr; i++) rivers.push({ a: rng() * TWO_PI, ph: rng() * 6.283, r1: rho * rr(rng, 0.45, 0.75) });
      return { kind: 'volisland', x: s[0], z: s[1], r: rho, rho, R: Rin + 30, Rin, H: hh, craterR, rimR, crater: 9 + rng() * 6, slope, wob: rho * 0.1, wf: 0.8 / (rho + 10), o: rng() * 90, gk: 7 + Math.floor(rng() * 6), rivers, y0: -dmax };
    },
    cay(rng, ix, iz, PR) {
      const ring = rng() < 0.12;
      if (ring) {   // an atoll: a ring of cays (and awash reef) around a lagoon, on a shallow bank
        const s = shallowSite(rng, ix, iz, 30);
        if (!s) return null;
        const Rr = rr(rng, 55, 110), wd = rr(rng, 8, 15), Hc = rr(rng, 1.4, 3), lag = rr(rng, 4, 8), o = rng() * 90, bias = rng() * 0.3;
        const dmax = maxDepth(s[0], s[1], Rr + wd + 30) + 4, Rin = Rr + wd * 0.9 + (dmax - 1.5) / 0.6 + 6;
        const f = { kind: 'cay', ring: true, x: s[0], z: s[1], r: Rr + wd, Rr, wd, Hc, lag, bias, R: Rin + 24, Rin, wob: 0, wf: 0, o, y0: -dmax, pal: [] };
        const n = 3 + Math.floor(rng() * 10);
        for (let t = 0; t < n * 8 && f.pal.length < n * 5; t++) {
          const a = rng() * TWO_PI, d = Rr + (rng() - 0.5) * wd * 0.8, x = s[0] + Math.cos(a) * d, z = s[1] + Math.sin(a) * d;
          if (ringArc(f, Math.cos(a), Math.sin(a)) > 0.92) f.pal.push(x, z, rr(rng, 0.8, 1.25), rng() * TWO_PI, Math.floor(rng() * 3));
        }
        return f;
      }
      // a single cay on a big reef (or next to one): the reef flat is shallow enough to sit just below the hull
      const reefs = [];
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) for (const g of rawFeatures(ix + dx, iz + dz)) if (g.type === 'bigreef') reefs.push(g);
      if (!reefs.length) return null;
      const s = site(rng, ix, iz, (x, z) => {
        let best = -1;
        for (const g of reefs) { const u = Math.hypot(x - g.x, z - g.z) / g.r; if (u > 0.12 && u < 0.85 && !(g.lagoon && u < 0.5)) best = Math.max(best, 1.2 - u); }
        return best;
      }, 32);
      if (!s) return null;
      const rho = rr(rng, 12, 40), Hc = rr(rng, 1.2, 3), fd = rr(rng, 2.2, 3.4), o = rng() * 90;
      const rf = rho + fd / 0.11 + rr(rng, 10, 30), dmax = 28, Rin = rf + (dmax - fd) / 0.55 + 4;
      const f = { kind: 'cay', ring: false, x: s[0], z: s[1], r: rho, rho, rf, fd, Hc, R: Rin + 24, Rin, wob: rho * 0.2, wf: 1.1 / (rho + 4), o, y0: -dmax, pal: [] };
      const n = 3 + Math.floor(rng() * 10);
      for (let t = 0; t < n * 6 && f.pal.length < n * 5; t++) {
        const a = rng() * TWO_PI, d = rho * 0.72 * Math.sqrt(rng()), x = s[0] + Math.cos(a) * d, z = s[1] + Math.sin(a) * d;
        let ok = true;
        for (let i = 0; ok && i < f.pal.length; i += 5) if (Math.hypot(f.pal[i] - x, f.pal[i + 1] - z) < 2.2) ok = false;
        if (ok) f.pal.push(x, z, rr(rng, 0.8, 1.25), rng() * TWO_PI, Math.floor(rng() * 3));
      }
      return f;
    },
    mangrove(rng, ix, iz, PR) {
      const s = shallowSite(rng, ix, iz, MANGROVE_DEPTH[PR.id]);
      if (!s) return null;
      const tw = tropicalNatural(s[0], s[1]);   // the tropical core only: the roll of the cell already scaled the odds, the site must be tropical too
      if (tw < 0.6) return null;
      const rho = rr(rng, 28, 58), rf = rho + rr(rng, 26, 50), fd = rr(rng, 2, 3), Hm = rr(rng, 0.55, 1.05), o = rng() * 90;
      const dmax = maxDepth(s[0], s[1], rf + 40) + 4, Rin = rf + rho * 0.3 + (dmax - fd) / 0.55 + 4;
      // creeks (channels) from the sea into the thickets: heading, wiggle phase, width at mid length (m), depth (m); they stop short of the middle
      const cr = [], nc = 2 + Math.floor(rng() * 3), a0 = rng() * TWO_PI;
      for (let i = 0; i < nc; i++) cr.push(a0 + (i + (rng() - 0.5) * 0.5) * TWO_PI / nc, rng() * 6.283, rr(rng, 3.4, 5.6), rr(rng, 1.9, 2.8));
      return { kind: 'mangrove', x: s[0], z: s[1], r: rf, rho, rf, fd, Hm, tw, dens: sstep(0.6, 0.9, tw), cr, R: Rin + 24, Rin, wob: rho * 0.3, wf: 1.3 / (rho + 6), o, y0: -dmax };
    },
  };

  // ---------------------------------------------------------------- big places: the same site as the ordinary island, their own rng stream (the ordinary draws are never touched)
  /** deepest seabed around a big island's centre, capped: its skirt never reaches farther than R <= BIG_MAX_R */
  const bigDepth = (x, z, rad) => Math.min(120, maxDepth(x, z, rad));
  const BIGMAKE = {
    /** a rocky island 150-480 m across: sea cliffs 22-70 m high round a plateau of grass, coves with beaches on some bearings, a wave-cut ledge, a ring of stacks */
    islet(rng, s) {
      const rho = 75 + Math.pow(rng(), 1.4) * 165, hh = rr(rng, 22, 40) + (rho - 75) / 165 * rr(rng, 8, 30);
      const slope = 1.1 + rng() * 0.4, cl0 = rr(rng, 0.7, 0.82), o = rng() * 90, d0 = bigDepth(s[0], s[1], rho * 1.4 + 40) + 4;
      const Rin = rho * 1.25 + d0 / slope + 4;
      const sp = [], n = 5 + Math.floor(rng() * 8);
      for (let t = 0; t < n * 6 && sp.length < n * 6; t++) {
        const a = rng() * TWO_PI, d = rho * rr(rng, 1.03, 1.3) + 6, x = s[0] + Math.cos(a) * d, z = s[1] + Math.sin(a) * d, rad = rr(rng, 3, 7.5);
        let ok = depthAt(x, z) < 35;
        for (let i = 0; ok && i < sp.length; i += 6) if (Math.hypot(sp[i] - x, sp[i + 1] - z) < sp[i + 3] + rad + 4) ok = false;
        if (ok) sp.push(x, z, rr(rng, 5, Math.min(26, 6 + hh * 0.5)), rad, Math.floor(rng() * 3), rng() * TWO_PI);
      }
      let reach = rho; for (let i = 0; i < sp.length; i += 6) reach = Math.max(reach, Math.hypot(sp[i] - s[0], sp[i + 1] - s[1]) + sp[i + 3]);
      return { kind: 'islet', big: true, x: s[0], z: s[1], r: reach, rho, R: Math.max(Rin, reach + 6) + 18, Rin: Math.max(Rin, reach + 6), H: hh, slope, wob: rho * 0.14, wf: 1.2 / (rho + 4), tf: 3 / rho, cl0, o, sp, y0: -d0 };
    },
    /** a volcanic island 440-1,120 m across, summit 120-300 m over the water: a wide crater, 11-20 gullies, 3-5 lava rivers, a second smaller cone on the flank */
    volisland(rng, s) {
      const rho = 220 + Math.pow(rng(), 1.3) * 340, hh = Math.min(rr(rng, 120, 300), rho * 0.62);
      const craterR = rho * rr(rng, 0.1, 0.18), rimR = craterR * 1.5, crater = rr(rng, 30, 60);
      const dmax = bigDepth(s[0], s[1], rho + 60) + 8, slope = Math.max(0.42, dmax / 200);
      const Rin = Math.min(rho + dmax / slope, BIG_MAX_R - 34);
      const rivers = [], nr = 3 + Math.floor(rng() * 3);
      for (let i = 0; i < nr; i++) rivers.push({ a: rng() * TWO_PI, ph: rng() * 6.283, r1: rho * rr(rng, 0.45, 0.8) });
      const a2 = rng() * TWO_PI, d2 = rho * rr(rng, 0.5, 0.72), r2 = rho * rr(rng, 0.2, 0.32), H2 = Math.min(hh * rr(rng, 0.22, 0.4), 80);
      const c2 = [s[0] + Math.cos(a2) * d2, s[1] + Math.sin(a2) * d2, r2, H2, r2 * 0.2, rr(rng, 6, 14)];
      return { kind: 'volisland', big: true, x: s[0], z: s[1], r: rho, rho, R: Rin + 30, Rin, H: hh, craterR, rimR, crater, slope, wob: rho * 0.1, wf: 0.8 / (rho + 10), o: rng() * 90, gk: 11 + Math.floor(rng() * 10), rivers, c2, rw: 2.6 * Math.sqrt(rho / 100), gl: 3 * Math.sqrt(rho / 100), y0: -dmax };
    },
    /** a big cay: an atoll 300-840 m across (a ring of motus round a lagoon 6-12 m deep) or a sand island 140-340 m across on a reef flat */
    cay(rng, s) {
      const ring = rng() < 0.6;
      if (ring) {
        const Rr = rr(rng, 150, 420), wd = rr(rng, 20, 45), Hc = rr(rng, 2, 3.6), lag = rr(rng, 6, 12), o = rng() * 90, bias = rng() * 0.3, af = 2.6 + Rr / 160;
        const dmax = bigDepth(s[0], s[1], Rr + wd + 30) + 4, Rin = Math.min(Rr + wd * 0.9 + (dmax - 1.5) / 0.6 + 6, BIG_MAX_R - 24);
        const f = { kind: 'cay', big: true, ring: true, x: s[0], z: s[1], r: Rr + wd, Rr, wd, Hc, lag, bias, af, R: Rin + 24, Rin, wob: 0, wf: 0, o, y0: -dmax, pal: [] };
        const n = 40 + Math.floor(rng() * 50);
        for (let t = 0; t < n * 8 && f.pal.length < n * 5; t++) {
          const a = rng() * TWO_PI, d = Rr + (rng() - 0.5) * wd * 0.8, x = s[0] + Math.cos(a) * d, z = s[1] + Math.sin(a) * d;
          if (ringArc(f, Math.cos(a), Math.sin(a)) > 0.92) f.pal.push(x, z, rr(rng, 0.8, 1.25), rng() * TWO_PI, Math.floor(rng() * 3));
        }
        return f;
      }
      const rho = rr(rng, 70, 170), Hc = rr(rng, 2.5, 4.5), fd = rr(rng, 2.6, 3.6), o = rng() * 90;
      const rf = rho + fd / 0.11 + rr(rng, 40, 90), dmax = 28, Rin = rf + (dmax - fd) / 0.55 + 4;
      const f = { kind: 'cay', big: true, ring: false, x: s[0], z: s[1], r: rho, rho, rf, fd, Hc, dn: 0.5, R: Rin + 24, Rin, wob: rho * 0.2, wf: 1.1 / (rho + 4), o, y0: -dmax, pal: [] };
      const n = 25 + Math.floor(rng() * 40);
      for (let t = 0; t < n * 6 && f.pal.length < n * 5; t++) {
        const a = rng() * TWO_PI, d = rho * 0.72 * Math.sqrt(rng()), x = s[0] + Math.cos(a) * d, z = s[1] + Math.sin(a) * d;
        let ok = true;
        for (let i = 0; ok && i < f.pal.length; i += 5) if (Math.hypot(f.pal[i] - x, f.pal[i + 1] - z) < 2.2) ok = false;
        if (ok) f.pal.push(x, z, rr(rng, 0.8, 1.25), rng() * TWO_PI, Math.floor(rng() * 3));
      }
      return f;
    },
  };

  // ---------------------------------------------------------------- generation, per cell (own rng stream per type; k = 0 islet, 1 volisland, 2 cay)
  /** an island (r + 40 m of it) must keep clear of run canyons, wrecks and ruins: they are never dropped for an island */
  const blockMemo = new Map();   // big islands only: the scan of a big island's reach is up to 85 cells of raw places, and the island caches below are cleared often
  function blocked(f) {
    if (!f.big) return blockedScan(f);
    const key = f.id + ':' + f.sx + ':' + f.sz;
    let v = blockMemo.get(key);
    if (v === undefined) { v = blockedScan(f); if (blockMemo.size > 400) blockMemo.clear(); blockMemo.set(key, v); }
    return v;
  }
  function blockedScan(f) {
    // a big island: its footprint plus a 150 m skirt is what must stay clear (the rest of the influence disc lies deeper than any seabed place, the island is below it there); the cells scanned are the ones
    // whose nearest corner is within that plus 450 m (the reach of a run canyon, wreck or ruin)
    const FR = f.big ? f.r + 150 : f.R, ix = Math.floor(f.x * INV), iz = Math.floor(f.z * INV), W = f.big ? Math.ceil((FR + 450) / CELL) : 2;
    for (let dz = -W; dz <= W; dz++) for (let dx = -W; dx <= W; dx++) {
      if (f.big) {
        const nx = Math.max((ix + dx) * CELL - f.x, 0, f.x - (ix + dx + 1) * CELL), nz = Math.max((iz + dz) * CELL - f.z, 0, f.z - (iz + dz + 1) * CELL);
        if (nx * nx + nz * nz > (FR + 450) * (FR + 450)) continue;
      }
      for (const g of rawFeatures(ix + dx, iz + dz)) {
        if (g.run) { if (Math.hypot(f.x - g.x, f.z - g.z) < g.R + FR && distToLine(g.line.pts, f.x, f.z) < g.hw * 3 + 12 + FR) return true; }
        else if (g.type === 'wreck' && Math.hypot(f.x - g.x, f.z - g.z) < g.R + FR) return true;
      }
      for (const p of ruinCell(ix + dx, iz + dz)) if (Math.hypot(f.x - p.x, f.z - p.z) < p.R + FR) return true;
    }
    return false;
  }
  const BS = Math.floor((BIG_MAX_R + 400) / CELL) + 1;   // cells: how far from a cell a big island's centre can be and still touch it: its influence radius (<= BIG_MAX_R) plus the reach of an ordinary place (<= 400 m, line places included) is BS - 1 cells (6)
  const raws = new Map(), cells = new Map(), near3 = new Map(), bigRaw = new Map(), bigSurv = new Map();
  /** the islands whose centre falls in cell (ix, iz), before the island-island clash filter. `list.big` = the big ones among them (undefined: none) */
  function rawIslands(ix, iz) {
    const key = ckey(ix, iz);
    let list = raws.get(key);
    if (list) return list;
    list = EMPTY;
    if (ISL_K > 0) {
      const PR = RG.cell(ix, iz);
      for (let k = 0; k < ISLAND_TYPES.length; k++) {
        const wx = wrapCell(ix), wz = wrapCell(iz), type = ISLAND_TYPES[k];
        let mul = 1;
        if (k === MG_K) { if (MG_RATE <= 0) continue; mul = MG_RATE * sstep(0.5, 0.9, tropicalNatural((ix + 0.5) * CELL, (iz + 0.5) * CELL)); if (mul <= 0) continue; }   // the mangrove coast: tropical cells only (no rng drawn elsewhere)
        const rng = mulberry32(hash2(wx * 131 + 83 + k, wz * 7 + 23, seed * 31 + 0x1517));
        if (rng() >= Math.min(0.9, ISLAND_RATES[type][PR.id] * CELL_KM2 * ISL_K * mul)) continue;
        let f = MAKE[type](rng, ix, iz, PR);
        if (!f) continue;
        const id = hash2(wx + (k + 7) * 1000, wz, seed ^ 0x1517 ^ (PR.id * 7919)), sd = hash2(wx, wz + (k + 7) * 77, seed + PR.id + 0x1517);
        const stamp = (g) => { g.type = type; g.id = id; g.seed = sd; g.isl = ISL_CODE[type]; g.sx = (ix - wx) * CELL; g.sz = (iz - wz) * CELL; g.pr = PR.id; };   // sx, sz: frame offset of this copy of the island (0 inside the old world)
        stamp(f);
        if (BIG_K > 0 && k !== MG_K) {   // the promotion: its own stream, after the ordinary draws; a big island that is blocked falls back to the ordinary one
          const br = mulberry32(hash2(wx * 131 + 89 + k, wz * 7 + 29, seed * 31 + 0x1b16));
          if (br() < Math.min(0.9, BIG_ODDS[type] * BIG_K)) {
            const fb = BIGMAKE[type](br, [f.x, f.z]);
            stamp(fb);
            if (!blocked(fb)) { fb.ord = blocked(f) ? null : f; f = fb; }   // (`ord`: the ordinary island it replaces, which stays if the big one has no room, see cellIslands)
          }
        }
        if (!f.big && blocked(f)) continue;
        if (list === EMPTY) list = [];
        list.push(f);
        if (f.big) (list.big || (list.big = [])).push(f);
      }
    }
    if (raws.size > 2000) raws.clear();
    raws.set(key, list);
    return list;
  }
  /** cheap test (the two rolls only, no site search, no record): can cell (ix, iz) hold a big island? Cached for a long time: the scans below walk 15 x 15 cells per cell and must not regenerate islands for it */
  const bigCand = new Map();
  function bigCandidate(ix, iz) {
    const key = ckey(ix, iz);
    let v = bigCand.get(key);
    if (v !== undefined) return v;
    v = false;
    if (BIG_K > 0 && ISL_K > 0) {
      const PR = RG.cell(ix, iz), wx = wrapCell(ix), wz = wrapCell(iz);
      for (let k = 0; k < ISLAND_TYPES.length && !v; k++) {
        if (k === MG_K) continue;
        const type = ISLAND_TYPES[k];
        if (first01(hash2(wx * 131 + 83 + k, wz * 7 + 23, seed * 31 + 0x1517)) >= Math.min(0.9, ISLAND_RATES[type][PR.id] * CELL_KM2 * ISL_K)) continue;
        if (first01(hash2(wx * 131 + 89 + k, wz * 7 + 29, seed * 31 + 0x1b16)) < Math.min(0.9, BIG_ODDS[type] * BIG_K)) v = true;
      }
    }
    if (bigCand.size > 60000) bigCand.clear();
    bigCand.set(key, v);
    return v;
  }
  /** the big raw islands whose centre is within BS cells of (ix, iz) (shared EMPTY when there is none: almost always) */
  function bigRawAround(ix, iz) {
    const key = ckey(ix, iz);
    let l = bigRaw.get(key);
    if (l) return l;
    l = EMPTY;
    if (BIG_K > 0) for (let dz = -BS; dz <= BS; dz++) for (let dx = -BS; dx <= BS; dx++) { if (!bigCandidate(ix + dx, iz + dz)) continue; const b = rawIslands(ix + dx, iz + dz).big; if (b) { if (l === EMPTY) l = []; for (const f of b) l.push(f); } }
    if (bigRaw.size > 2000) bigRaw.clear();
    bigRaw.set(key, l);
    return l;
  }
  /** does island f (of cell ix, iz) give way: to an overlapping island with the smaller id, to a big island (an ordinary one), a mangrove coast to every other kind */
  function islandLoses(f, ix, iz, bigs) {
    if (f.big) {   // of two big islands the smaller id stays (the other one is the ordinary island of its cell again, see cellIslands)
      for (let i = 0; i < bigs.length; i++) { const g = bigs[i]; if (g.id !== f.id && g.id < f.id && Math.hypot(f.x - g.x, f.z - g.z) < f.r + g.r + 60) return true; }
      return false;
    }
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) for (const g of rawIslands(ix + dx, iz + dz)) if (g.id !== f.id && clashes(f, g)) return true;
    for (let i = 0; i < bigs.length; i++) { const g = bigs[i]; if (g.id !== f.id && clashes(f, g)) return true; }
    return false;
  }
  /** does the ordinary island f give way to the raw island g? A big g counts only where it stands (it may have given way to another big one and be the ordinary island of its cell again: that one counts then) */
  function clashes(f, g) {
    if (g.big) { g = islandLoses(g, Math.floor(g.x * INV), Math.floor(g.z * INV), bigRawAround(Math.floor(g.x * INV), Math.floor(g.z * INV))) ? g.ord : g; if (!g) return false; }
    if (Math.hypot(f.x - g.x, f.z - g.z) >= f.r + g.r + 60) return false;
    if (g.big) return true;
    return f.type === 'mangrove' ? g.type !== 'mangrove' || g.id < f.id : g.type !== 'mangrove' && g.id < f.id;   // a mangrove coast gives way to every older island kind and never takes another one's place
  }
  /** the islands of cell (ix, iz): of two overlapping islands the one with the smaller id stays; a big island wins over every ordinary one, of two big ones the smaller id stays */
  function cellIslands(ix, iz) {
    const key = ckey(ix, iz);
    let list = cells.get(key);
    if (list) return list;
    list = EMPTY;
    const bigs = bigRawAround(ix, iz);
    for (let f of rawIslands(ix, iz)) {
      let lose = islandLoses(f, ix, iz, bigs);
      if (lose && f.big && f.ord) { f = f.ord; lose = islandLoses(f, ix, iz, bigs); }   // a big island that has no room leaves the ordinary island of its cell
      if (lose) continue;
      if (list === EMPTY) list = [];
      list.push(f);
      if (f.big) (list.big || (list.big = [])).push(f);
    }
    if (cells.size > 2000) cells.clear();
    cells.set(key, list);
    return list;
  }
  /** the big islands (survivors) whose centre lies within BS cells of (ix, iz): the ones whose terrain, footprint or clash reach can touch that cell (shared EMPTY when there is none) */
  function bigAround(ix, iz) {
    const key = ckey(ix, iz);
    let l = bigSurv.get(key);
    if (l) return l;
    l = EMPTY;
    if (BIG_K > 0 && bigRawAround(ix, iz) !== EMPTY) for (let dz = -BS; dz <= BS; dz++) for (let dx = -BS; dx <= BS; dx++) { if (!bigCandidate(ix + dx, iz + dz)) continue; const b = cellIslands(ix + dx, iz + dz).big; if (b) { if (l === EMPTY) l = []; for (const f of b) l.push(f); } }
    if (bigSurv.size > 2000) bigSurv.clear();
    bigSurv.set(key, l);
    return l;
  }
  /** every island whose centre lies within three cells of (ix, iz) (the ones that can take places away from that cell), and the big ones farther out that reach it */
  function islandsAround(ix, iz) {
    const key = ckey(ix, iz);
    let l = near3.get(key);
    if (l) return l;
    l = EMPTY;
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) { const c = cellIslands(ix + dx, iz + dz); if (c !== EMPTY) { if (l === EMPTY) l = []; for (const f of c) l.push(f); } }
    const bg = bigAround(ix, iz);
    for (let i = 0; i < bg.length; i++) {
      const g = bg[i], gx = Math.floor(g.x * INV) - ix, gz = Math.floor(g.z * INV) - iz;
      if (gx >= -3 && gx <= 3 && gz >= -3 && gz <= 3) continue;   // (already in the list)
      if (l === EMPTY) l = [];
      l.push(g);
    }
    if (near3.size > 2000) near3.clear();
    near3.set(key, l);
    return l;
  }
  /** true when an ordinary place (any non-island feature `f`, `lineReach` for line places) is inside the footprint of one of the islands `isl` */
  function swallows(f, isl, isLine) {
    for (let i = 0; i < isl.length; i++) {
      const g = isl[i], GR = g.big && (f.run || f.type === 'wreck') ? g.r + 150 : g.R;   // (a big island keeps only its footprint and a 150 m skirt clear of run canyons and wrecks, as `blocked` does: the rest of its disc is deep water the island does not reach)
      if (isLine[f.type]) {
        const reach = (f.hw ? f.hw * 3 + 12 : f.lat || 24);
        if (Math.hypot(f.x - g.x, f.z - g.z) < f.R + GR && distToLine(f.line.pts, g.x, g.z) < GR + reach) return true;
      } else if (Math.hypot(f.x - g.x, f.z - g.z) < GR + f.r) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- shape
  /** angular mask 0..1 of the cays on an atoll ring (c, s = cos / sin of the bearing) */
  function ringArc(f, c, s) { const A = f.af || 2.2; return sstep(-0.1, 0.2, N0.n2(c * A + f.o, s * A - f.o) + f.bias - 0.1); }
  /** the island's own surface height g (absolute y, m) at distance d from its centre; the terrain is smax(seabed, g) inside R */
  function surfaceY(f, x, z, d) {
    switch (f.type) {
      case 'islet': {
        const dd = d + f.wob * N.n2((x - f.sx) * f.wf + f.o, (z - f.sz) * f.wf - f.o);
        let g;
        if (dd >= f.rho) g = -(dd - f.rho) * f.slope;
        else if (f.big) {   // a big rocky island: sea cliffs round a plateau with hills; on some bearings the cliff is replaced by a wide gentle ramp (a cove with a beach)
          const u = dd / f.rho, sx = x - f.sx, sz = z - f.sz, top = 1 + 0.14 * N.n2(sx * f.tf + f.o, sz * f.tf) + 0.05 * N.n1(sx * 0.05, sz * 0.05 + f.o);
          const cliff = f.H * top * (1 - sstep(f.cl0, 1, u)), ia0 = d > 1e-6 ? 1 / d : 0;
          const bm = sstep(-0.05, 0.4, N0.n2((x - f.x) * ia0 * 1.5 + f.o * 0.37, (z - f.z) * ia0 * 1.5 - f.o * 0.21)), ramp = f.H * 0.85 * Math.pow(1 - u, 1.7) * (0.9 + 0.1 * top);
          g = cliff + (ramp - cliff) * bm;
        } else { const u = dd / f.rho, q = 1 - u * u; g = f.H * Math.pow(q, 0.8) + f.H * 0.14 * N.n1((x - f.sx) * 0.3 + f.o, (z - f.sz) * 0.3) * q; }
        // a wave-cut platform: on some bearings a flat rock ledge ~0.8 m above the waterline, 3-8 m wide, at the foot of the dome (the haul-out spots of seals, groups/pinnipeds.js; pure function of the island, no rng).
        // It is a LOCAL shelf: it eases back into the dome's own flank over the first 2-8 m beyond the ledge, and where `arc` is partial it only lifts the flank by that share. (It used to be
        // `max(g, sh * arc - 4 * (1 - arc))`, a -4 m shelf that outlived the ledge on every bearing with arc > 0 and, once the flank fell below -4 m, ended in a radial cliff of up to 30 m at each
        // edge of the arc, which the 1.6 m seabed grid turned into rows of knife-like teeth; tools/world/saw.test.mjs guards the rule.)
        const ia = d > 1e-6 ? 1 / d : 0, arc = sstep(-0.3, 0.05, N0.n2((x - f.x) * ia * 1.8 + f.o * 0.7, (z - f.z) * ia * 1.8 - f.o * 0.4));
        if (arc > 0) {
          const e = Math.max(0, dd - f.rho - (3 + 0.12 * Math.min(f.rho, 40))), sh = 0.8 + 0.12 * N.n1((x - f.sx) * 0.25 + f.o, (z - f.sz) * 0.25) - e * 1.1;
          if (sh > g) g += (sh - g) * arc * (1 - sstep(2, 8, e));
        }
        return g;
      }
      case 'volisland': {
        const dd = d + f.wob * N.n2((x - f.sx) * f.wf + f.o, (z - f.sz) * f.wf - f.o);
        let g;
        if (dd < f.rimR) {
          const yF = f.H - f.crater, k = sstep(f.craterR * 0.55, f.rimR, dd);
          g = yF + (f.H + 0.8 - yF) * k * k + 0.25 * N.n1((x - f.sx) * 0.3, (z - f.sz) * 0.3);
        } else if (dd < f.rho) {
          const t = (dd - f.rimR) / (f.rho - f.rimR), th = Math.atan2(z - f.z, x - f.x), fq = f.big ? sstep(0, 0.1, t) : 1;   // (a big cone: the relief eases in from the rim, so its 20 % of 200 m does not make a wall there)
          const gul = 1 + fq * 0.06 * N.n3((x - f.sx) * 0.04 + f.o, (z - f.sz) * 0.04) + fq * 0.03 * N.n2((x - f.sx) * 0.11, (z - f.sz) * 0.11)
            + fq * 0.09 * (1 - t) * Math.sin(th * f.gk + 2.2 * N.n2((x - f.sx) * 0.02 + f.o, (z - f.sz) * 0.02));   // radial gullies, fading toward the shore
          g = f.H * Math.pow(1 - t, 1.5) * gul + 0.8 * Math.exp(-(((dd - f.rimR) / 3) ** 2)) * (1 - t);
        } else { const e = dd - f.rho; g = -f.slope * e * (0.25 + 0.75 * sstep(0, 25, e)); }
        const c2 = f.c2;
        if (c2) {   // a big volcano carries a second, smaller cone on its flank (a parasitic vent with its own small crater)
          const q = Math.hypot(x - c2[0], z - c2[1]);
          if (q < c2[2]) { const u = q / c2[2]; g += c2[3] * Math.pow(1 - u, 1.7) - c2[5] * Math.exp(-(q / c2[4]) * (q / c2[4])) * (1 - u); }
        }
        return g;
      }
      case 'mangrove': {
        const sx = x - f.sx, sz = z - f.sz, dd = d + f.wob * N.n2(sx * f.wf + f.o, sz * f.wf - f.o);
        if (dd >= f.rf) return -f.fd - (dd - f.rf) * 0.55;
        const e = dd / f.rf;
        // the flat: a few decimetres of water at the land, deepening toward the rim, with low sand bars and pools
        let g = -(0.28 + (f.fd - 0.28) * sstep(0.2, 0.98, e) + 0.35 * (1 - sstep(0.78, 1, e)) * N.n1(sx * 0.07 + f.o, sz * 0.07 - f.o));
        if (dd < f.rho * 1.1) {   // mud banks: lumps of a noise mask, more of them toward the middle
          const m = 0.62 * N.n2(sx * 0.05 + f.o * 1.7, sz * 0.05 + 11) + 0.38 * N.n1(sx * 0.13 + f.o, sz * 0.13 + 5), u = dd / f.rho, t = m + 0.62 * (1 - u * u) - 0.22 - 2.5 * sstep(0.8, 1.1, u);
          const L = t < -0.05 ? -0.45 + 6 * (t + 0.05) : -0.45 + (f.Hm + 0.45) * sstep(-0.05, 0.55, t);
          g = smax(g, L, 0.5);
        }
        // creeks: a wiggling lane from the rim toward the middle, wider and deeper toward the sea (floor 1.9-2.8 m under the water at the rim)
        const cr = f.cr;
        for (let i = 0; i < cr.length; i += 4) {
          const inner = sstep(f.rho * 0.16, f.rho * 0.34, d); if (inner <= 0) continue;
          let dt = Math.atan2(z - f.z, x - f.x) - cr[i] - 0.28 * Math.sin(d * 0.05 + cr[i + 1]); dt -= TWO_PI * Math.round(dt / TWO_PI);
          const half = cr[i + 2] * (0.45 + 0.9 * sstep(f.rho * 0.3, f.rf, d)) * 0.5, q = (1 - sstep(half, half + 3.5, Math.abs(dt) * d)) * inner;
          const fl = cr[i + 3] * (0.62 + 0.38 * sstep(f.rho * 0.3, f.rf, d));   // shallower toward the middle: the inner creeks are too shallow for a full-size sub (1.2-1.7 m), the mini sub passes
          if (q > 0 && g > -fl) g += (-fl - g) * q;
        }
        return g;
      }
      default: {   // cay
        if (!f.ring) {
          const dd = d + f.wob * N.n2((x - f.sx) * f.wf + f.o, (z - f.sz) * f.wf - f.o);
          if (dd < f.rho) { const u = dd / f.rho; return f.Hc * Math.pow(1 - u * u, 0.7) + (f.dn || 0.22) * N.n1((x - f.sx) * 0.2 + f.o, (z - f.sz) * 0.2) * (1 - u); }
          const e = dd - f.rho, flat = -Math.min(e * 0.11, f.fd) + 0.3 * N.n2((x - f.sx) * 0.08 + f.o, (z - f.sz) * 0.08) * Math.min(1, e / 6) * sstep(f.fd * 0.5, f.fd, e * 0.11);
          return dd > f.rf ? -f.fd - (dd - f.rf) * 0.55 : flat;
        }
        const s = d - f.Rr, ia = d > 1e-6 ? 1 / d : 0, arc = ringArc(f, (x - f.x) * ia, (z - f.z) * ia);
        const F = -3.4 + 2.8 * arc;                                  // crest of the bank: awash reef on a cay arc, a boat-wide channel in a gap
        let b;
        if (s <= 0) b = -f.lag + (F + f.lag) * sstep(-f.wd * 1.4, -f.wd * 0.7, s);
        else b = F - 0.6 * Math.max(0, s - f.wd * 0.9);
        const q = 1 - (s / f.wd) * (s / f.wd);
        return q > 0 ? b + arc * (f.Hc * Math.pow(q, 0.9) + 0.2 * N.n1((x - f.sx) * 0.2 + f.o, (z - f.sz) * 0.2)) : b;
      }
    }
  }
  /** blend the island into the seabed height h at (x, z); only called for islands whose R disc contains the point */
  function islandH(f, x, z, h) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (d >= f.R) return h;
    const w = 1 - sstep(f.Rin, f.R, d), g = surfaceY(f, x, z, d);
    if (w <= 0) return h;
    return h + (smax(h, g, f.type === 'volisland' ? 3 : 1.5) - h) * w;
  }

  // ---------------------------------------------------------------- colour, rock and glow of the ground
  function rockK(f, x, z) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (f.type === 'islet') return d >= f.R ? 0 : 0.6 * (1 - sstep(f.rho * 1.3, f.rho * 1.3 + 14, d));
    if (f.type === 'volisland') return 0.3 * (1 - sstep(f.rho, f.rho + 40, d));
    return 0;
  }
  function shapeSurface(f, x, z, o) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (d >= f.R) return;
    o.isl = f.isl;
    const mix = H.mixTint;
    if (f.type === 'islet') { mix(o, 0.8 * (1 - sstep(f.rho * 1.2, f.rho * 1.2 + 24, d)), 0.5, 0.46, 0.4); return; }
    if (f.type === 'volisland') {
      const ash = 0.5 + 0.5 * N.n2((x - f.sx) * 0.05 + f.o, (z - f.sz) * 0.05), v = 0.12 + ash * 0.1;
      mix(o, 0.93 * (1 - sstep(f.rho * 1.1, f.rho * 1.1 + 60, d)), v, v * 0.97, v * 1.03);
      o.glow = Math.max(o.glow, 0.8 * Math.exp(-Math.max(0, d - f.craterR * 0.45) / (f.gl || 3)) * (d < f.rimR ? 1 : 0));
      if (d < f.rho) {   // the lava trickles: a narrow glowing line along a heading, wandering a little
        const th = Math.atan2(z - f.z, x - f.x);
        for (const rv of f.rivers) {
          if (d < f.rimR * 1.1 || d > rv.r1) continue;
          let dt = th - rv.a - 0.18 * Math.sin(rv.ph + d * 0.045); dt -= TWO_PI * Math.round(dt / TWO_PI);
          o.glow = Math.max(o.glow, 0.42 * Math.pow(Math.max(0, 1 - Math.abs(dt) * d / (f.rw || 2.6)), 2.6) * (1 - sstep(rv.r1 * 0.6, rv.r1, d)));
        }
      }
      return;
    }
    if (f.type === 'mangrove') {   // brown-green sediment over the whole flat and the banks (the land colours are in terrain.js landShade)
      const m2 = 0.9 + 0.2 * N.n2((x - f.sx) * 0.09 + f.o, (z - f.sz) * 0.09 - f.o), gr = 0.5 + 0.5 * N.n1((x - f.sx) * 0.03 + f.o, (z - f.sz) * 0.03);
      mix(o, 0.92 * (1 - sstep(f.rf * 0.96, f.rf + 12, d)), (0.27 + 0.05 * gr) * m2, (0.25 + 0.05 * gr) * m2, (0.14 + 0.02 * gr) * m2);
      return;
    }
    // cay: bright sand over the dome, the beach ramp and the reef flat
    const reach = f.ring ? f.Rr + f.wd * 1.6 : f.rf;
    mix(o, 0.92 * (1 - sstep(reach, reach + 14, d)), 0.93, 0.87, 0.7);
  }

  return {
    types, MAKE, BIGMAKE, cellIslands, islandsAround, bigAround, bigCandidate, BS, swallows, islandH, surfaceY, rockK, shapeSurface,
    reset() { raws.clear(); cells.clear(); near3.clear(); bigRaw.clear(); bigSurv.clear(); bigCand.clear(); blockMemo.clear(); },
    ringArc,
  };
}
