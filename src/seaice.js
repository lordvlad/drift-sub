/**
 * Sea ice floes: loose plates of ice at the surface of the polar sea, a pure function of (seed, cell, the polar weight at the cell centre): nothing is stored, nothing moves
 * (they only bob on the waves, in the vertex shader of features/seaice.js and with `floePlane` for the animals standing on them and for the collision).
 *   - small plates: the plane is cut into 12 m cells (WORLD_P / 12 = 6656 per lap, canonical indices, so a plate one lap away is the same plate); a cell holds one plate with the odds
 *     `0.65 x smoothstep(0.5, 0.9, w.polar) x pack(x, z)` (`pack` is a patchy density with a wavelength of a few hundred metres, so there are leads of open water and fields of close ice);
 *     the plate sits at 0.25-0.75 of the cell, radius 1.6-5.2 m (big ones are rarer), a yaw, a few cm of height offset (no z-fight between touching plates);
 *   - bigger ones (long tail): the plane is also cut into 96 m cells (WORLD_P / 96 = 832), each with four candidate slots: one PAN (radius 20-46 m, 28 % at full cover) and three MEDIUM
 *     floes (6-15 m, 80 % each), placed anywhere in the cell, gated like the small ones by the cover at their centre. Of two that overlap the bigger one stays (a pure function of the neighbouring
 *     cells, so the field is still a pure function of the canonical cell); a small plate whose disc touches a pan or medium floe is left out of the field (the big floe replaces the plates it
 *     swallowed: "several cells merged");
 *   - every plate has an irregular outline (`rimR`: three harmonics, two more on the big ones, phases per plate), a thickness `floeThick(r)` (0.55 + 0.25 sqrt(r) m, at most 2.2), 30 % of it
 *     above the waterline, and a heave that fades with its size (`floeDamp`: a pan is hardly moved by the swell);
 *   - plates keep out of the icebergs (their footprint) and off the shore (the terrain is higher than -1 m there): `FL.exclude`, set by features/seaice.js, one place for the drawing, the
 *     animals and the collision.
 * Free floes make nothing below `w.polar` 0.5, so a warm world never sees them and the zone border is a soft thinning.
 *
 * COLLISION (`floeCollide`, called by Sub.update with the hull centre and the ground velocity): every plate near the hull is a slab with the outline polygon (the drawn one at 96 %) between its
 * underside and its top, tilted and lifted by the wave at its centre exactly like the shader; each sphere of the hull (hull.js ns / sph / sr) is pushed out of it along the normal of the nearest
 * face (a side, the top or the underside), the velocity into the plate is cancelled (bounce 1.1) and the fastest impact comes back. Floes do not drift, so the impact speed is the sub's ground
 * speed against the plate. A touch under `ICE_MIN` m/s only pushes; from there on Sub.hit(speed, ICE_K) (about 0.55 of the rock's hardness) takes the hull damage and cuts the engine.
 */
import { hash2 } from './noise.js';
import { WORLD_P, wrapIdx, wrap } from './world-size.js';
import { climateAt, climateEpoch } from './climate.js';
import { vn3 } from './biomes-ice.js';
import { registerSetting } from './settings.js';
import { sea } from './sea.js';

export const FLOE_CELL = 12, FLOE_N = WORLD_P / FLOE_CELL, BIG_CELL = 96, BIG_N = WORLD_P / BIG_CELL;
/** numbers per plate in the lists of `floeCell` / `floesIn`: x, z, radius, yaw, height offset (m), outline phases a1, a2, a3 */
export const FLOE_STRIDE = 8;
/** share of the thickness above the waterline */
export const FLOE_UP = 0.3;
/** radius from which a plate is drawn with the fine outline and takes part as 'big' */
export const BIG_R = 12;
const TAU = Math.PI * 2;
/** thickness (m) of a plate of radius r */
export const floeThick = (r) => Math.min(2.2, 0.55 + 0.25 * Math.sqrt(r));
/** how much of the swell moves a plate of radius r (1 for the small ones, a pan of 40 m hardly moves) */
export const floeDamp = (r) => { const e = r > 6 ? r - 6 : 0; return 1 / (1 + e * e * 0.01); };
/** impact speed (m/s) from which a plate hurts the hull, and its hardness (rock = 1) */
export const ICE_MIN = 0.8, ICE_K = 0.55;

let K = 1, kEpoch = 0;
registerSetting({ id: 'surface.floes', group: 'Surface', label: 'Sea ice floes: cover multiplier (x, 0 = none)', type: 'number', min: 0, max: 3, step: 0.1, value: 1, apply: (v) => { K = v; kEpoch++; } });
const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };
const CL = { w: {} };

/** the state of the world for the plates: `on` (the feature is running), `seed`, `exclude(x, z, r)` true where a plate must not be (bergs, shore) */
export const FL = { on: false, seed: 0, exclude: null };

/** outline radius (units of the plate radius) at the model angle th for the phases a1..a3; `big`: two more harmonics. The vertex shader of features/seaice.js is the same expression. */
export function rimR(th, a1, a2, a3, big) {
  let r = 0.8 + 0.07 * Math.sin(2 * th + a1) + 0.06 * Math.sin(3 * th + a2) + 0.05 * Math.sin(5 * th + a3);
  if (big) r += 0.04 * Math.sin(7 * th + 2.3 * a1) + 0.03 * Math.sin(11 * th + 1.7 * a2);
  return r;
}
/** outline vertices of a plate: 16 for the small ones, 32 for the big ones (the geometry has the same numbers) */
export const floeN = (r) => (r > BIG_R ? 32 : 16);

/** the cover at a frame point: the odds multiplier of a plate there (0 in the warm sea) */
function cover(x, z) {
  climateAt(x, z, CL);
  const pol = CL.w.polar;
  if (!(pol > 0.5)) return 0;
  return K * sstep(0.5, 0.9, pol) * pack(wrap(x), wrap(z));
}
const pack = (kx, kz) => 0.3 + 0.7 * (0.5 + 0.5 * vn3(kx / 240, 0.5, kz / 240, PK)) * (0.6 + 0.4 * (0.5 + 0.5 * vn3(kx / 70, 2.5, kz / 70, PK + 4)));
let PK = 0;   // seed + 7 of the pack noise (set by the callers through `use`)

// ---------------------------------------------------------------------------------------------- big floes
const BIG = new Map(), CAND = new Map();
let cSeed = NaN, cEpoch = -1, cK = -1;
const EMPTY = new Float64Array(0);
/** the candidates of the 96 m cell (sx, sz): [x, z, r, yaw, off, a1, a2, a3, priority] x n, gated by the cover at their centres */
function candidates(seed, sx, sz) {
  const key = sx * 2097152 + sz, hit = CAND.get(key); if (hit) return hit;
  const wx = wrapIdx(sx, BIG_N), wz = wrapIdx(sz, BIG_N), out = [];
  for (let s = 0; s < 4; s++) {
    const R = (k) => (hash2(wx * 13 + s, wz * 17 + k, seed ^ 0xb16f1) >>> 8) / 16777216, pan = s === 0, lo = pan ? 0.2 : 0.1, hi = pan ? 0.8 : 0.9;
    const x = (sx + lo + (hi - lo) * R(1)) * BIG_CELL, z = (sz + lo + (hi - lo) * R(2)) * BIG_CELL, g = cover(x, z);
    if (!(R(0) < (pan ? 0.28 : 0.8) * g)) continue;
    const r = pan ? 20 + 26 * Math.pow(R(3), 2.2) : 6 + 9 * Math.pow(R(3), 1.4);
    out.push(x, z, r, R(4) * TAU, R(5) * 0.04, R(6) * TAU, R(7) * TAU, R(8) * TAU, r + R(9) * 0.001);
  }
  const l = Float64Array.from(out); CAND.set(key, l); return l;
}
/** the big floes of the cell that survive the overlap test: [x, z, r, yaw, off, a1, a2, a3] x n */
function bigList(seed, sx, sz) {
  const key = sx * 2097152 + sz, hit = BIG.get(key); if (hit) return hit;
  const mine = candidates(seed, sx, sz), out = [];
  for (let i = 0; i < mine.length; i += 9) {
    let ok = true;
    for (let dz = -1; dz <= 1 && ok; dz++) for (let dx = -1; dx <= 1 && ok; dx++) {
      const o = candidates(seed, sx + dx, sz + dz);
      for (let j = 0; j < o.length; j += 9) {
        if (o === mine && j === i) continue;
        if (o[j + 8] > mine[i + 8] && Math.hypot(o[j] - mine[i], o[j + 1] - mine[i + 1]) < o[j + 2] + mine[i + 2] + 3) { ok = false; break; }
      }
    }
    if (ok) for (let k = 0; k < 8; k++) out.push(mine[i + k]);
  }
  const l = out.length ? Float64Array.from(out) : EMPTY; BIG.set(key, l); return l;
}
/** drops the caches when the world seed, the cover setting or the climate changed */
function sync(seed) {
  PK = seed + 7;
  const ep = climateEpoch();
  if (seed !== cSeed || ep !== cEpoch || kEpoch !== cK || BIG.size > 6000) { BIG.clear(); CAND.clear(); cSeed = seed; cEpoch = ep; cK = kEpoch; }
}
/** is the disc (x, z, r) swallowed by a big floe? */
function swallowed(seed, x, z, r) {
  const sx0 = Math.floor(x / BIG_CELL), sz0 = Math.floor(z / BIG_CELL);
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const l = bigList(seed, sx0 + dx, sz0 + dz);
    for (let j = 0; j < l.length; j += 8) if (Math.hypot(l[j] - x, l[j + 1] - z) < l[j + 2] + r + 0.8) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------- small floes, queries
/**
 * The small plate of cell (ix, iz) (frame indices) into `out` = [x, z, radius, yaw, offset (m), a1, a2, a3]; returns false when the cell holds none (or a big floe swallowed it).
 * No allocation. `seed` = the world seed. (Not filtered by `FL.exclude`: `floesIn` does that.)
 */
export function floeCell(seed, ix, iz, out) {
  sync(seed);
  return cell(seed, ix, iz, out);
}
function cell(seed, ix, iz, out) {
  const wx = wrapIdx(ix, FLOE_N), wz = wrapIdx(iz, FLOE_N);
  const h = hash2(wx, wz, seed ^ 0x5ea1ce);
  const cx = (ix + 0.5) * FLOE_CELL, cz = (iz + 0.5) * FLOE_CELL;
  climateAt(cx, cz, CL);
  const pol = CL.w.polar;
  if (!(pol > 0.5)) return false;
  const kx = (wx + 0.5) * FLOE_CELL, kz = (wz + 0.5) * FLOE_CELL;   // canonical centre: the patches look the same one lap away
  const pk = 0.3 + 0.7 * (0.5 + 0.5 * vn3(kx / 240, 0.5, kz / 240, seed + 7)) * (0.6 + 0.4 * (0.5 + 0.5 * vn3(kx / 70, 2.5, kz / 70, seed + 11)));
  if ((h & 0xffff) / 65536 >= 0.65 * K * sstep(0.5, 0.9, pol) * pk) return false;
  const u1 = ((h >>> 16) & 0xff) / 255, u2 = ((hash2(wx, wz, seed ^ 0x2f7) >>> 0) & 0xffff) / 65536, u3 = ((hash2(wz, wx, seed ^ 0x3a1) >>> 0) & 0xffff) / 65536, u4 = ((hash2(wx + 3, wz, seed ^ 0x77b) >>> 0) & 0xffff) / 65536;
  const x = (ix + 0.25 + 0.5 * u1) * FLOE_CELL, z = (iz + 0.25 + 0.5 * u2) * FLOE_CELL, r = 1.6 + 3.6 * Math.pow(u3, 1.5);
  if (swallowed(seed, x, z, r)) return false;
  out[0] = x; out[1] = z; out[2] = r; out[3] = u4 * TAU; out[4] = ((h >>> 24) & 0xff) / 255 * 0.04;
  out[5] = ((hash2(wx, wz, seed ^ 0x51) >>> 0) & 0xffff) / 65536 * TAU; out[6] = ((hash2(wz, wx, seed ^ 0x52) >>> 0) & 0xffff) / 65536 * TAU; out[7] = ((hash2(wx, wz + 9, seed ^ 0x53) >>> 0) & 0xffff) / 65536 * TAU;
  return true;
}
const T1 = [0, 0, 0, 0, 0, 0, 0, 0];

/**
 * Every plate whose disc reaches within r of (x, z) (small and big, minus what `FL.exclude` rules out) into `out` (Float64Array, FLOE_STRIDE numbers each, at most `out.length / FLOE_STRIDE`);
 * returns the count. The cost is the cells of the disc (about 5 us each), so not for every frame over a wide disc.
 */
export function floesIn(seed, x, z, r, out) {
  sync(seed);
  const cap = (out.length / FLOE_STRIDE) | 0, ex = FL.exclude; let n = 0;
  const bx0 = Math.floor((x - r - 50) / BIG_CELL), bx1 = Math.floor((x + r + 50) / BIG_CELL), bz0 = Math.floor((z - r - 50) / BIG_CELL), bz1 = Math.floor((z + r + 50) / BIG_CELL);
  for (let sz = bz0; sz <= bz1; sz++) for (let sx = bx0; sx <= bx1; sx++) {
    const l = bigList(seed, sx, sz);
    for (let j = 0; j < l.length && n < cap; j += 8) {
      if (Math.hypot(l[j] - x, l[j + 1] - z) >= r + l[j + 2]) continue;
      if (ex && ex(l[j], l[j + 1], l[j + 2])) continue;
      for (let k = 0; k < 8; k++) out[n * FLOE_STRIDE + k] = l[j + k];
      n++;
    }
  }
  const ix0 = Math.floor((x - r - 6) / FLOE_CELL), ix1 = Math.floor((x + r + 6) / FLOE_CELL), iz0 = Math.floor((z - r - 6) / FLOE_CELL), iz1 = Math.floor((z + r + 6) / FLOE_CELL);
  for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1 && n < cap; ix++) {
    if (!cell(seed, ix, iz, T1)) continue;
    if (Math.hypot(T1[0] - x, T1[1] - z) >= r + T1[2]) continue;
    if (ex && ex(T1[0], T1[1], T1[2])) continue;
    for (let k = 0; k < 8; k++) out[n * FLOE_STRIDE + k] = T1[k];
    n++;
  }
  return n;
}

// ---------------------------------------------------------------------------------------------- the plate in the water
const _g = { x: 0, z: 0 };
/** the tilt of the plane of the last `floePlane` call (m of height per m of offset from the plate centre) */
export const PLANE = { gx: 0, gz: 0 };
/**
 * Height of the reference plane of a plate (the model's y = 0: its top is FLOE_UP x floeThick above it) at (x, z): the wave at the centre (4 octaves, like the shader) times the damping of
 * the size, the height offset, and 0.2 x the slope over the distance from the centre (the plate tilts with the swell). The tilt goes to PLANE.
 */
export function floePlane(cx, cz, r, off, x, z) {
  const d = floeDamp(r), wh = sea.waveSlope(cx, cz, _g, 4);
  PLANE.gx = 0.2 * d * _g.x; PLANE.gz = 0.2 * d * _g.z;
  return wh * d + off + PLANE.gx * (x - cx) + PLANE.gz * (z - cz);
}
/** the outward normal (world x, z) of the edge found by the last `floeEdge` call */
export const EDGE = { nx: 0, nz: 0 };
/**
 * Signed distance (m) of the world offset (dx, dz) from the centre of a plate to the edge of its outline scaled by `scale` (0.94 = the top face, 0.96 = the collision slab): negative inside. The
 * outline is the polygon through the vertices the geometry has (`rimR` at the vertex angles), so this is exactly what is drawn. The normal of the nearest edge goes to EDGE.
 */
export function floeEdge(r, yaw, a1, a2, a3, dx, dz, scale) {
  const N = floeN(r), big = r > BIG_R, D = TAU / N, cy = Math.cos(yaw), sy = Math.sin(yaw);
  const mx = dx * cy - dz * sy, mz = dx * sy + dz * cy;   // the offset in the model's plane (the shader turns the model by -yaw)
  let th = Math.atan2(mz, mx); if (th < 0) th += TAU;
  const i = Math.min(N - 1, Math.floor(th / D)), ai = i * D, aj = ai + D, k = r * scale;
  const ri = k * rimR(ai, a1, a2, a3, big), rj = k * rimR(aj, a1, a2, a3, big);
  const px = ri * Math.cos(ai), pz = ri * Math.sin(ai), qx = rj * Math.cos(aj), qz = rj * Math.sin(aj);
  const ex = qx - px, ez = qz - pz, l = Math.hypot(ex, ez) || 1, nx = ez / l, nz = -ex / l;
  EDGE.nx = nx * cy + nz * sy; EDGE.nz = -nx * sy + nz * cy;
  return (mx - px) * nx + (mz - pz) * nz;
}

// ---------------------------------------------------------------------------------------------- collision
/** the point of the last impact (for the spray) and its speed */
export const HIT = { x: 0, y: 0, z: 0, speed: 0 };
const Q = new Float64Array(FLOE_STRIDE * 160);
let qx = 1e9, qz = 1e9, qn = 0, qSeed = NaN, qEp = -1, qK = -1, qOn = false;
/**
 * Pushes the hull (`pos` = its centre, `vel` = the GROUND velocity) out of the plates and cancels the speed into them; returns the strongest impact speed (0 = none), the contact goes to HIT.
 * Cheap when the hull is far from the surface (an early out on its height) and otherwise works on the plates within 12 m, looked up again when the hull moved 4 m.
 */
export function floeCollide(pos, vel, hull) {
  if (!FL.on) return 0;
  const hm = hull.max;
  if (pos.y + hm < -3.4 || pos.y - hm > 3) return 0;   // the thickest plate reaches 1.54 m down, a swell lifts them by about a metre
  const seed = FL.seed, ep = climateEpoch();
  if (!qOn || seed !== qSeed || ep !== qEp || kEpoch !== qK || Math.abs(pos.x - qx) > 4 || Math.abs(pos.z - qz) > 4) {
    qx = pos.x; qz = pos.z; qSeed = seed; qEp = ep; qK = kEpoch; qOn = true;
    climateAt(pos.x, pos.z, CL);
    qn = CL.w.polar < 0.4 ? 0 : floesIn(seed, pos.x, pos.z, 12 + hm, Q);   // (the plates only exist in the polar sea: one climate lookup per 4 m elsewhere)
  }
  if (qn === 0) return 0;
  let best = 0;
  for (let it = 0; it < 2; it++) {
    let touched = false;
    for (let f = 0; f < qn; f++) {
      const o = f * FLOE_STRIDE, cx = Q[o], cz = Q[o + 1], r = Q[o + 2];
      if (Math.abs(pos.x - cx) > r * 1.1 + hm || Math.abs(pos.z - cz) > r * 1.1 + hm) continue;
      const T = floeThick(r), yaw = Q[o + 3], a1 = Q[o + 5], a2 = Q[o + 6], a3 = Q[o + 7];
      const base = floePlane(cx, cz, r, Q[o + 4], cx, cz), gx = PLANE.gx, gz = PLANE.gz;
      for (let k = 0; k < hull.ns; k++) {
        const rs = hull.sr[k], sx = pos.x + hull.sph[k * 3], sy = pos.y + hull.sph[k * 3 + 1], sz = pos.z + hull.sph[k * 3 + 2], dx = sx - cx, dz = sz - cz;
        if (dx * dx + dz * dz > (r * 1.1 + rs) * (r * 1.1 + rs)) continue;
        const plane = base + gx * dx + gz * dz, yT = plane + FLOE_UP * T, yB = plane - (1 - FLOE_UP) * T;
        if (sy > yT + rs || sy < yB - rs) continue;
        const dh = floeEdge(r, yaw, a1, a2, a3, dx, dz, 0.96), enx = EDGE.nx, enz = EDGE.nz;
        if (dh > rs) continue;
        const up = sy - yT, dn = yB - sy, dv = up > dn ? up : dn;   // > 0 outside the slab, < 0 inside
        let nx, ny, nz, dist;
        if (dh > 0 && dv > 0) { dist = Math.hypot(dh, dv); nx = enx * dh / dist; nz = enz * dh / dist; ny = (up > dn ? dv : -dv) / dist; }
        else if (dh > dv) { dist = dh; nx = enx; ny = 0; nz = enz; }
        else { dist = dv; nx = 0; ny = up > dn ? 1 : -1; nz = 0; }
        if (!(dist < rs)) continue;
        const pen = rs - dist + 0.01;
        pos.x += nx * pen; pos.y += ny * pen; pos.z += nz * pen; touched = true;
        const vn = vel.x * nx + vel.y * ny + vel.z * nz;
        if (vn < 0) {
          vel.x -= nx * vn * 1.1; vel.y -= ny * vn * 1.1; vel.z -= nz * vn * 1.1;
          if (-vn > best) { best = -vn; HIT.x = sx - nx * dist; HIT.y = sy - ny * dist; HIT.z = sz - nz * dist; HIT.speed = -vn; }
        }
      }
    }
    if (!touched) break;
  }
  return best;
}
