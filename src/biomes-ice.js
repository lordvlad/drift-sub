/**
 * Icebergs: floating places of the polar seas (docs/climate-plan.md, step 2). NOT seabed: an iceberg has no `R` (the terrain never sees it), it is a body of ice
 * that floats with about 8/9 of its height under the waterline. The record is a pure function of (seed, cell, the polar weight at the cell centre):
 *   - its own rng stream per cell (`mulberry32(hash2(wx * 131 + 211, wz * 7 + 53, seed * 31 + 0x1ce1))`), outside RATES, so every other place stays bit-identical;
 *   - the roll is `ICE_RATE` (per km2) x `climateAt(centre).w.polar` x the cell area: 0 outside the polar sea and the polar ecotone;
 *   - sites need water deep enough for the draft (`minDepth - 12`), keep clear of islands (`islandsAround`) and give way to bigger-id icebergs that overlap.
 * Shape (`bergF`): a signed field in the BERG-LOCAL frame (x, z on the principal axes, y up from the resting waterline = 0, the mesh and the colliders share it):
 * a tabular body (superellipse outline `a` x `b`, flat top at `h`, a weathered one has peaks and hollows), a keel `D` deep (about 8 x `h`) with a wave-cut notch at the
 * waterline, a low wave-cut ledge (0.4-1.1 m, 3-9 m wide) on one or two bearings (the haul-out spots of seals, walrus, puffins and penguins: `bergSpots`), and
 * tunnels below the waterline (arches that run through, blind caves). The top height `bergTop` is analytic (no noise), so animals stand on the mesh.
 */
import { mulberry32, hash2 } from './noise.js';
import { wrapCell } from './world-size.js';
import { climateAt } from './climate.js';
import { registerSetting } from './settings.js';
import { BIG_K, BIG_ODDS } from './places-big.js';

/** roll odds per km2 at a polar weight of 1, before the depth and island filters (the lived-in density is about 1 per km2 in the polar sea) */
export const ICE_RATE = 1.2;
let ICE_K = 1;
registerSetting({ id: 'surface.icebergs', group: 'Surface', label: 'Icebergs: rarity multiplier (x, 0 = none; the world is then identical to one without icebergs)', type: 'number', min: 0, max: 20, step: 0.1, value: 1, apply: (v) => { ICE_K = v; } });

const TWO_PI = 6.283185307179586;
const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };
const smax = (a, b, k) => { const d = a > b ? a - b : b - a; return (a > b ? a : b) + (d < k ? (k - d) * (k - d) / (4 * k) : 0); };

// ---- 3D value noise on an integer lattice, -1..1 (seeded per berg) ----
const hh = (i, j, k, s) => { let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1440670441) + Math.imul(s, 1274126177)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1; };
export function vn3(x, y, z, s) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), fx = x - i, fy = y - j, fz = z - k;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const a = hh(i, j, k, s), b = hh(i + 1, j, k, s), c = hh(i, j + 1, k, s), d = hh(i + 1, j + 1, k, s);
  const e = hh(i, j, k + 1, s), f = hh(i + 1, j, k + 1, s), g = hh(i, j + 1, k + 1, s), q = hh(i + 1, j + 1, k + 1, s);
  const x1 = a + (b - a) * u, x2 = c + (d - c) * u, x3 = e + (f - e) * u, x4 = g + (q - g) * u;
  const y1 = x1 + (x2 - x1) * v, y2 = x3 + (x4 - x3) * v;
  return y1 + (y2 - y1) * w;
}

// ---------------------------------------------------------------- the shape (pure functions of the record `f`, berg-local coordinates)
/** the footprint metric: 1 on the outline of the superellipse, below 1 inside (no noise) */
function radial0(f, x, z) {
  const u = Math.abs(x) / f.a, v = Math.abs(z) / f.b;
  return f.p === 2 ? Math.sqrt(u * u + v * v) : Math.pow(Math.pow(u, f.p) + Math.pow(v, f.p), f.ip);
}
/** horizontal width factor of the body at height y (1 at the waterline): a slight taper above, a notch just under the waterline, a hull-like taper to the keel */
function widthAt(f, y) {
  if (y >= 0) return 1 - 0.05 * (y >= f.h ? 1 : y / f.h);
  const t = -y / f.D, q = (t - 0.05) * 20, tp = sstep(0.08, 1, t);
  return (1 + 0.09 * Math.exp(-q * q)) * (1 - 0.48 * Math.pow(tp, 1.15));
}
/** the top surface height above the waterline at (x, z) given the footprint metric s (analytic, no noise: animals stand on it) */
function topCore(f, x, z, s) {
  let H = f.h * (1 + 0.035 * vn3(x * 0.04 + f.o, 7.3, z * 0.04, f.s));
  if (f.weath > 0.05) H *= 1 + f.weath * (0.9 * (1 - Math.abs(vn3(x * 0.03 + f.o, 3.1, z * 0.03, f.s + 5))) - 0.5);
  const L = f.ledges;
  if (L.length) {
    const e = s < 1 ? (1 - s) * f.q : 0, th = Math.atan2(z, x);
    for (let i = 0; i < L.length; i += 5) {
      let d = th - L[i]; d -= TWO_PI * Math.round(d / TWO_PI);
      const m = 1 - sstep(L[i + 1] * 0.55, L[i + 1], d < 0 ? -d : d);
      if (m <= 0) continue;
      const ly = L[i + 2], low = ly + (H - ly) * sstep(L[i + 3], L[i + 3] + L[i + 4], e);
      if (low < H) H += (low - H) * m;
    }
  }
  return H;
}
/** outline noise in the units of the footprint metric (about +-0.1): 3D, so the walls are grooved and faceted */
function outlineNoise(f, x, y, z) { return 0.07 * vn3(x * 0.045 + f.o, y * 0.07, z * 0.045, f.s) + 0.03 * vn3(x * 0.13, y * 0.16 + f.o, z * 0.13, f.s + 3) + 0.012 * vn3(x * 0.37 - f.o, y * 0.4, z * 0.37, f.s + 9); }
/** the footprint metric with noise at height y: 1 on the wall (<1 inside), the thing `bergTop` tests against */
export function bergRadial(f, x, y, z) { return radial0(f, x, z) * (1 + outlineNoise(f, x, y, z)); }

/** distance of (x, y, z) to the tunnel capsule k of the carve list (minus its radius): negative inside the tunnel */
function carve(f, x, y, z, F) {
  const C = f.tun;
  for (let i = 0; i < C.length; i += 7) {
    const ax = C[i], ay = C[i + 1], az = C[i + 2], bx = C[i + 3] - ax, by = C[i + 4] - ay, bz = C[i + 5] - az;
    const px = x - ax, py = y - ay, pz = z - az;
    let t = (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz); t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = px - bx * t, dy = py - by * t, dz = pz - bz * t, c = C[i + 6] - Math.sqrt(dx * dx + dy * dy + dz * dz);   // > 0 inside the tunnel
    if (c > F) F = smax(F, c, 1.2);
  }
  return F;
}

/**
 * The signed field of the berg at a berg-local point: negative inside the ice, positive outside, about a distance in metres near the surface (it is exact only on
 * the axes of the footprint: the colliders divide by the gradient). The noise is only evaluated near the surface.
 */
export function bergF(f, x, y, z) {
  const s0 = radial0(f, x, z), w = widthAt(f, y);
  let top = topCore(f, x, z, s0), dr = (s0 / w - 1) * f.q;
  let F = smax(smax(dr, y - top, 1.0), -y - f.D, 2.5);
  const m = f.q * 0.2 + 2;
  if (F > m) return F;
  if (F < -m) return f.tun.length ? carve(f, x, y, z, F) : F;
  dr = (s0 * (1 + outlineNoise(f, x, y, z)) / w - 1) * f.q;
  F = smax(smax(dr, y - top, 1.0), -y - f.D + 1.2 * vn3(x * 0.1, f.o, z * 0.1, f.s + 17), 2.5);
  return f.tun.length ? carve(f, x, y, z, F) : F;
}
/** the top surface (m above the resting waterline) at a berg-local (x, z), -Infinity off the ice */
export function bergTop(f, x, z) {
  const s = bergRadial(f, x, 0.6, z);
  return s >= 1 ? -Infinity : topCore(f, x, z, radial0(f, x, z));
}
/** half extents of the box that holds the berg: [ex, ey0 (lowest), ey1 (highest), ez] */
export function bergBox(f, out = []) {
  out[0] = f.a * 1.2 + 3; out[1] = -f.D - 3; out[2] = f.h * (1.15 + 0.9 * f.weath) + 3; out[3] = f.b * 1.2 + 3;
  return out;
}

// ---- spots on the ledges: flat dry ice 0.4-1.3 m over the waterline, a pure function of the berg (like shoreSpots of an island), in berg-local metres ----
const SPOTS = new Map();
/**
 * Flat ledge spots: { x, z, y, yaw (the way down to the water, atan2(dx, dz)), nx, ny, nz, path (Float32Array x, z pairs 1.4 m apart to the edge and 2 m into the water), pathY, slope }.
 * `gap` = the least distance between two spots (2 m for penguins and puffins, 4 for seals and walrus); at most `max` spots, shuffled by the berg's seed.
 */
export function bergSpots(f, gap = 2, max = 60) {
  if (f.big) max *= 3;   // a big berg has far more ledge to stand on
  const key = f.id + ':' + gap + ':' + max, hit = SPOTS.get(key); if (hit) return hit;
  const out = [];
  if (f.ledges.length) {
    const rng = mulberry32(hash2(f.id | 0, 41, (f.seed | 0) + 0x1ce3)), box = bergBox(f), cand = [], G = 1.2;
    let reach = 0;   // a big berg: only the rim band the ledges can lie in is scanned (a cheap footprint test first)
    if (f.big) { for (let i = 0; i < f.ledges.length; i += 5) reach = Math.max(reach, f.ledges[i + 3] + f.ledges[i + 4]); reach += 6; }
    for (let z = -box[3]; z <= box[3]; z += G) for (let x = -box[0]; x <= box[0]; x += G) {
      if (f.big) { const s0 = radial0(f, x, z); if (s0 > 1.06 || (1 - s0) * f.q > reach) continue; }
      const jx = x + (rng() - 0.5) * G * 0.8, jz = z + (rng() - 0.5) * G * 0.8, y = bergTop(f, jx, jz);
      if (!(y >= 0.35 && y <= 1.35)) continue;
      const s = bergRadial(f, jx, 0.6, jz);
      if ((1 - s) * f.q < 1.7) continue;   // keep off the very edge
      const e = 0.9, gx = (bergTop(f, jx + e, jz) - bergTop(f, jx - e, jz)) / (2 * e), gz = (bergTop(f, jx, jz + e) - bergTop(f, jx, jz - e)) / (2 * e), sl = Math.hypot(gx, gz);
      if (!(sl < 0.12)) continue;   // (also false for NaN: -Infinity neighbours at the rim)
      cand.push({ x: jx, z: jz, y, sl, gx, gz });
    }
    for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = cand[i]; cand[i] = cand[j]; cand[j] = t; }
    for (const q of cand) {
      if (out.length >= max) break;
      let near = false; for (const o of out) if ((o.x - q.x) ** 2 + (o.z - q.z) ** 2 < gap * gap) { near = true; break; }
      if (near) continue;
      // the way down: along the outward gradient of the footprint metric
      const e = 0.8, rx = bergRadial(f, q.x + e, 0.6, q.z) - bergRadial(f, q.x - e, 0.6, q.z), rz = bergRadial(f, q.x, 0.6, q.z + e) - bergRadial(f, q.x, 0.6, q.z - e), rl = Math.hypot(rx, rz) || 1;
      const dx = rx / rl, dz = rz / rl, pts = [q.x, q.z], ys = [q.y];
      let px = q.x, pz = q.z, ok = false;
      for (let k = 0; k < 40; k++) {
        px += dx * 1.4; pz += dz * 1.4;
        const t = bergTop(f, px, pz);
        if (t === -Infinity) { pts.push(px, pz); ys.push(-0.15); px += dx * 1.4; pz += dz * 1.4; pts.push(px, pz); ys.push(-0.4); ok = !f.big || bergTop(f, px, pz) === -Infinity; break; }   // (a big berg's outline can curve back: the way down must end in open water)
        pts.push(px, pz); ys.push(t);
      }
      if (!ok) continue;
      const ny = 1 / Math.hypot(q.gx, 1, q.gz);
      out.push({ x: q.x, z: q.z, y: q.y, yaw: Math.atan2(dx, dz), nx: -q.gx * ny, ny, nz: -q.gz * ny, path: Float32Array.from(pts), pathY: Float32Array.from(ys), slope: q.sl });
    }
  }
  if (SPOTS.size > 120) SPOTS.clear();
  SPOTS.set(key, out);
  return out;
}
// ---------------------------------------------------------------- places
/**
 * @param H { CELL, seed, depthAt, ckey, islandsAround (ix, iz) -> island records }
 */
export function createIcePlaces(H) {
  const { CELL, seed, depthAt, ckey, islandsAround } = H;
  const CELL_KM2 = (CELL * CELL) / 1e6, INV = 1 / CELL, EMPTY = [], CL = { w: {} };
  const rr = (rng, a, b) => a + rng() * (b - a);

  /** the iceberg that would stand in cell (ix, iz), or null (before the island and neighbour filters) */
  function make(ix, iz) {
    const wx = wrapCell(ix), wz = wrapCell(iz), rng = mulberry32(hash2(wx * 131 + 211, wz * 7 + 53, seed * 31 + 0x1ce1));
    climateAt((ix + 0.5) * CELL, (iz + 0.5) * CELL, CL);
    const pol = CL.w.polar, roll = rng();
    if (!(pol > 0) || roll >= Math.min(0.9, ICE_RATE * CELL_KM2 * ICE_K * pol)) return null;
    const x = (ix + 0.08 + rng() * 0.84) * CELL, z = (iz + 0.08 + rng() * 0.84) * CELL;
    const L = 15 + 105 * Math.pow(rng(), 2.1), asp = rr(rng, 0.45, 0.95), yaw = rng() * Math.PI, p = rr(rng, 2.2, 3.8);
    let a = L / 2, b = a * asp, h = Math.min(21, Math.max(2.2, L * rr(rng, 0.1, 0.17))), D = h * rr(rng, 7.2, 8.8);
    const weath = rng() < 0.4 ? rr(rng, 0.4, 1) : 0.12 * rng(), o = rng() * 90;
    const ext = Math.max(a, b);
    let minD = depthAt(x, z);
    for (let k = 0; k < 8; k++) { const t = k * 0.7854; minD = Math.min(minD, depthAt(x + Math.cos(t) * ext * 0.85, z + Math.sin(t) * ext * 0.85)); }
    const lim = minD - 12;
    // the rest of the draws are made whether or not the berg is kept (the stream never depends on the depth)
    const ledges = [], nl = rng() < 0.5 ? 1 : 2, tun = [], nt = L > 32 ? 1 + Math.floor(rng() * 3) : rng() < 0.5 ? 1 : 0, bits = [];
    for (let i = 0; i < nl; i++) ledges.push(rng() * TWO_PI, rr(rng, 0.5, 0.9), rr(rng, 0.45, 1.05), rr(rng, 3, 8), rr(rng, 5, 12));
    const caveRad = Math.max(1.8, Math.min(6.5, L * 0.06)), tunR = [];
    const bigBerg = BIG_K > 0 ? makeBig(ix, iz, wx, wz, pol) : null;   // after the ordinary draws: the ordinary stream is never touched
    for (let i = 0; i < nt; i++) tunR.push(rng() * TWO_PI, rr(rng, -0.4, 0.4), rr(rng, 0.14, 0.42), rr(rng, 0.7, 1.15), rng() < 0.55 ? 1 : 0, rng());
    const nb = 3 + Math.floor(rng() * 5 + L / 18);
    for (let i = 0; i < nb; i++) bits.push(rng() * TWO_PI, (1.12 + rng() * 1.1) * ext, rr(rng, 0.7, 2.2 + L * 0.03), Math.floor(rng() * 3), rng() * TWO_PI);
    if (lim < 9) return bigBerg ? Object.assign(bigBerg, { ord: null }) : null;   // (the big berg keeps the ordinary one of its cell as its fallback, `ord`)
    if (D > lim) { const k = lim / D; D = lim; h = Math.max(1.6, h * Math.max(k, 0.55)); }
    // ledges stay low and short on a small berg
    for (let i = 0; i < ledges.length; i += 5) { ledges[i + 2] = Math.min(ledges[i + 2], h * 0.7); ledges[i + 3] = Math.min(ledges[i + 3], 0.4 * b + 1); ledges[i + 4] = Math.min(ledges[i + 4], 0.5 * b + 2); }
    const f = { type: 'iceberg', x, z, r: ext * 1.15, R: 0, a, b, p, ip: 1 / p, q: Math.sqrt(a * b), yaw, h, D, weath, o, ledges, tun, bits, L: 2 * ext };
    addTunnels(f, tunR, caveRad, ext);
    f.pol = pol; f.pr = 0;
    return bigBerg ? Object.assign(bigBerg, { ord: f }) : f;
  }
  /** tunnels: an arch (both ends outside the wall) or a blind cave (one end inside) at 12-42 % of the keel depth, in berg-local coordinates */
  function addTunnels(f, tunR, caveRad, ext) {
    const D = f.D;
    for (let i = 0; i < tunR.length; i += 6) {
      const rad = Math.min(caveRad * (0.8 + 0.4 * tunR[i + 5]), 0.2 * D), ylo = 1.5 + rad, yhi = D * 0.85 - rad;
      if (yhi < ylo) continue;   // too shallow a keel for a tunnel
      const ang = tunR[i], off = tunR[i + 1] * f.b, yc = -(ylo + (tunR[i + 2] - 0.14) / 0.28 * (yhi - ylo)), len = (1.35 + 0.1) * ext * tunR[i + 3];
      const ca = Math.cos(ang), sa = Math.sin(ang), px = -sa * off, pz = ca * off;
      const blind = tunR[i + 4] === 1;
      const x0 = px - ca * len, z0 = pz - sa * len, x1 = blind ? px + ca * f.q * 0.15 : px + ca * len, z1 = blind ? pz + sa * f.q * 0.15 : pz + sa * len;
      const dip = tunR[i + 5] * 2.5 - 1;   // the middle of an arch sags or lifts a little: two capsules meeting at a bent middle
      if (blind) f.tun.push(x0, yc + dip, z0, x1, yc, z1, rad);
      else { const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2; f.tun.push(x0, yc, z0, mx, yc + dip * rad * 0.4, mz, rad, mx, yc + dip * rad * 0.4, mz, x1, yc, z1, rad); }
    }
  }
  /**
   * A big tabular berg (200-620 m long, up to 50 m of freeboard, the keel as deep as the water allows with 12 m to spare), made in the cell of an ordinary berg from its own stream: it takes the cell's berg
   * and may stand anywhere in the cell (up to eight sites are tried for water deep enough: it needs 30 m of keel), with a flat top, two to four wide ledges and three to five wide arches and caves.
   * Null (the ordinary berg stays) when the stream says no or no site is deep enough.
   */
  function makeBig(ix, iz, wx, wz, pol) {
    const br = mulberry32(hash2(wx * 131 + 223, wz * 7 + 59, seed * 31 + 0x1ce7));
    if (br() >= Math.min(0.9, BIG_ODDS.iceberg * BIG_K)) return null;
    const L0 = 200 + 420 * Math.pow(br(), 1.6), asp = rr(br, 0.45, 0.95), yaw = br() * Math.PI, p = rr(br, 2.6, 4.2);
    let x = 0, z = 0, lim = -1, k = 1;
    for (let t = 0; t < 8 && lim < 30; t++) {   // the first four sites at full size, then at 0.75 (the water is not deep enough for the big ones everywhere)
      k = t < 4 ? 1 : 0.75;
      const a0 = L0 * k / 2;
      x = (ix + 0.08 + br() * 0.84) * CELL; z = (iz + 0.08 + br() * 0.84) * CELL;
      let minD = depthAt(x, z);
      for (let q = 0; q < 8; q++) { const th = q * 0.7854, c = Math.cos(th), s = Math.sin(th); minD = Math.min(minD, depthAt(x + c * a0 * 0.5, z + s * a0 * 0.5), depthAt(x + c * a0 * 0.25, z + s * a0 * 0.25)); }   // (the keel is the narrow part: the seabed under its footprint is what counts)
      lim = minD - 12;
    }
    const L = L0 * k, a = L / 2, b = a * asp, sz = Math.max(0, (L - 200) / 420);
    const hWant = rr(br, 16, 34) + sz * rr(br, 0, 16), weath = br() < 0.25 ? rr(br, 0.3, 0.7) : 0.08 * br(), o = br() * 90, ratio = rr(br, 6.5, 8.2);
    const nl = 2 + Math.floor(br() * 3), ledges = [], nt = 3 + Math.floor(br() * 3), tun = [], tunR = [], bits = [];
    for (let i = 0; i < nl; i++) ledges.push(br() * TWO_PI, rr(br, 0.4, 0.9), rr(br, 0.45, 1.05), rr(br, 6, 16), rr(br, 8, 20));
    for (let i = 0; i < nt; i++) tunR.push(br() * TWO_PI, rr(br, -0.4, 0.4), rr(br, 0.14, 0.42), rr(br, 0.7, 1.15), br() < 0.4 ? 1 : 0, br());
    const nb = 6 + Math.floor(br() * 6 + L / 40);
    for (let i = 0; i < nb; i++) bits.push(br() * TWO_PI, (1.12 + br() * 1.1) * a, rr(br, 0.7, 5), Math.floor(br() * 3), br() * TWO_PI);
    if (lim < 30) return null;
    const D = Math.min(lim, hWant * ratio), h = Math.min(hWant, D / 3.4);
    for (let i = 0; i < ledges.length; i += 5) { ledges[i + 2] = Math.min(ledges[i + 2], h * 0.7); ledges[i + 3] = Math.min(ledges[i + 3], 0.4 * b + 1); ledges[i + 4] = Math.min(ledges[i + 4], 0.5 * b + 2); }
    const f = { type: 'iceberg', big: true, x, z, r: a * 1.15, R: 0, a, b, p, ip: 1 / p, q: Math.sqrt(a * b), yaw, h, D, weath, o, ledges, tun, bits, L: 2 * a };
    addTunnels(f, tunR, Math.max(3, Math.min(14, L * 0.035)), a);
    f.pol = pol; f.pr = 0;
    return f;
  }

  const raws = new Map(), cells = new Map();
  function rawBergs(ix, iz) {
    const key = ckey(ix, iz);
    let list = raws.get(key);
    if (list) return list;
    list = EMPTY;
    if (ICE_K > 0) {
      const f = make(ix, iz);
      if (f) {
        const wx = wrapCell(ix), wz = wrapCell(iz);
        for (const g of f.ord ? [f, f.ord] : [f]) {
          g.id = hash2(wx + 5000, wz, seed ^ 0x1ce5); g.seed = hash2(wx, wz + 9100, seed + 0x1ce5); g.s = g.seed | 0;
          g.sx = (ix - wx) * CELL; g.sz = (iz - wz) * CELL;   // frame offset of this copy of the berg (0 inside the old world)
        }
        list = [f];
      }
    }
    if (raws.size > 2000) raws.clear();
    raws.set(key, list);
    return list;
  }
  /** does berg f (of cell ix, iz) give way: to an island on it, to a big berg, or (of two alike) to the one with the smaller id */
  function loses(f, ix, iz) {
    const isl = islandsAround(ix, iz);
    for (let i = 0; i < isl.length; i++) if (Math.hypot(f.x - isl[i].x, f.z - isl[i].z) < isl[i].R + f.r) return true;
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) for (let g of rawBergs(ix + dx, iz + dz)) {
      if (g.id === f.id) continue;
      if (g.big && bigLoses(g, Math.floor(g.x * INV), Math.floor(g.z * INV))) g = g.ord;   // a big berg that has no room is the ordinary berg of its cell again
      if (g && Math.hypot(f.x - g.x, f.z - g.z) < f.r + g.r + 6 && (g.big ? !f.big || g.id < f.id : !f.big && g.id < f.id)) return true;   // a big berg wins over an ordinary one, of two alike the smaller id
    }
    return false;
  }
  /** a big berg gives way to an island on it and to a big berg with the smaller id */
  function bigLoses(f, ix, iz) {
    const isl = islandsAround(ix, iz);
    for (let i = 0; i < isl.length; i++) if (Math.hypot(f.x - isl[i].x, f.z - isl[i].z) < isl[i].R + f.r) return true;
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) for (const g of rawBergs(ix + dx, iz + dz)) if (g.big && g.id < f.id && Math.hypot(f.x - g.x, f.z - g.z) < f.r + g.r + 6) return true;
    return false;
  }
  /** the icebergs of cell (ix, iz): none on an island, of two that overlap the one with the smaller id stays */
  function cellBergs(ix, iz) {
    const key = ckey(ix, iz);
    let list = cells.get(key);
    if (list) return list;
    list = EMPTY;
    for (let f of rawBergs(ix, iz)) {
      let lose = f.big ? bigLoses(f, ix, iz) : loses(f, ix, iz);
      if (lose && f.big && f.ord) { f = f.ord; lose = loses(f, ix, iz); }   // a big berg that has no room leaves the ordinary berg of its cell
      if (lose) continue;
      if (list === EMPTY) list = [];
      list.push(f);
    }
    if (cells.size > 2000) cells.clear();
    cells.set(key, list);
    return list;
  }
  return { cellBergs, reset() { raws.clear(); cells.clear(); }, INV };
}
