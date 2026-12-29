import { mulberry32, hash2 } from './noise.js';

/**
 * Land helpers shared by the animals on the shore (groups/pinnipeds.js haul-outs, groups/turtles.js nesting, groups/crabs.js shore patches).
 * Everything works on `field` (heightAt, places, featuresNear); nothing here is per frame.
 *   meshHeight(f, x, z, n)           height of the terrain MESH (the 1.6 m grid of field.heightAt, quads split along their b-c diagonal) at (x, z); n = [nx, ny, nz] receives the face normal
 *   islandsNear(f, x, z, r, types)   island records (`featuresNear(...).f`: x, z, rho, R, type, id, seed ...) within r of the point
 *   loaded(game, x, z, m)            the terrain chunks under (x, z) and m metres around it are built (an animal on unbuilt ground would float in the void once it is)
 *   blockedAt(game, x, z, r)         a rock collider of the built chunks reaches within r of (x, z)
 *   waterPath(f, x, z)               the way down to open water from a land point: [x0, z0, x1, z1 ...] every ~1.4 m (steepest descent, nudged away from the island), ends where the ground is 2 m under the water; null when it has none
 *   shoreSpots(f, isl, kind)         deterministic flat spots of an island: a pure function of (island seed, kind), cached. Each: { x, z, y, yaw (toward the water), nx, ny, nz, path, slope, h }. Worked out around the canonical island and shifted into the frame of the island copy (`isl.sx`, `isl.sz`), cached per copy
 */
export const STEP = 1.6;
const _g = [0, 1, 0];

export function meshHeight(f, x, z, n = _g) {
  const gx = x / STEP, gz = z / STEP, i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
  const a = f.heightAt(i * STEP, j * STEP), b = f.heightAt((i + 1) * STEP, j * STEP), c = f.heightAt(i * STEP, (j + 1) * STEP), d = f.heightAt((i + 1) * STEP, (j + 1) * STEP);
  let h, dx, dz;
  if (fx + fz <= 1) { dx = b - a; dz = c - a; h = a + dx * fx + dz * fz; } else { dx = d - c; dz = d - b; h = d + (c - d) * (1 - fx) + (b - d) * (1 - fz); }
  const l = Math.hypot(dx, STEP, dz); n[0] = -dx / l; n[1] = STEP / l; n[2] = -dz / l;
  return h;
}

const ISL = new Set(['islet', 'volisland', 'cay']);   // what islandsNear returns without a `types` list (haul-outs, penguins ...: unchanged by the mangrove coast)
export function islandsNear(f, x, z, r, types) {
  const out = [];
  if (!f.featuresNear) return out;
  const l = f.featuresNear(x, z, r);
  for (let i = 0; i < l.length; i++) if (types ? types.includes(l[i].type) && (ISL.has(l[i].type) || l[i].type === 'mangrove') : ISL.has(l[i].type)) out.push(l[i].f || l[i]);   // 'mangrove' only when asked for by name: the animals ashore of the other islands never use its mud
  return out;
}

export function loaded(game, x, z, m = 8) {
  const t = game.terrain;
  for (const [dx, dz] of [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]]) if (!t.chunks.has(t.key(Math.floor((x + dx) / 64), Math.floor((z + dz) / 64)))) return false;
  return true;
}

export function blockedAt(game, x, z, r) {
  const t = game.terrain;
  for (let cz = Math.floor((z - r - 4) / 64); cz <= Math.floor((z + r + 4) / 64); cz++) for (let cx = Math.floor((x - r - 4) / 64); cx <= Math.floor((x + r + 4) / 64); cx++) {
    const ch = t.chunks.get(t.key(cx, cz)); if (!ch) continue;
    const k = ch.colliders;
    for (let i = 0; i < k.length; i += 5) { const q = k[i + 3] + r; if ((k[i] - x) ** 2 + (k[i + 2] - z) ** 2 < q * q && k[i + 4] === 1) return true; }
  }
  return false;
}

const slopeAt = (f, x, z, e = 1.2) => Math.hypot(f.heightAt(x + e, z) - f.heightAt(x - e, z), f.heightAt(x, z + e) - f.heightAt(x, z - e)) / (2 * e);

/** the way down to the sea: steepest descent, with an outward nudge so that a flat ledge does not trap it */
export function waterPath(f, x, z, cx, cz, maxSteps = 48, endH = -2) {
  const pts = [x, z]; let ox = x - cx, oz = z - cz; const ol = Math.hypot(ox, oz) || 1; ox /= ol; oz /= ol;
  let px = x, pz = z, dx = ox, dz = oz;
  for (let s = 0; s < maxSteps; s++) {
    const gx = (f.heightAt(px + 0.8, pz) - f.heightAt(px - 0.8, pz)) / 1.6, gz = (f.heightAt(px, pz + 0.8) - f.heightAt(px, pz - 0.8)) / 1.6;
    let vx = -gx * 2 + ox * 0.5, vz = -gz * 2 + oz * 0.5; const vl = Math.hypot(vx, vz) || 1; vx /= vl; vz /= vl;
    dx += (vx - dx) * 0.6; dz += (vz - dz) * 0.6; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    px += dx * 1.4; pz += dz * 1.4; pts.push(px, pz);
    if (f.heightAt(px, pz) < endH) return Float32Array.from(pts);
  }
  return null;
}


const CACHE = new Map();
/**
 * Flat spots above the waterline. kind 'rock' (seals, shelf and rock: slope < 0.3, 0.3-1.8 m above the mean sea level), 'beach' (turtles, sand: slope < 0.4, 0.4-2.2 m) or 'mud' (the banks of a mangrove coast: slope < 0.35, 0.05-0.9 m, up to 40 spots 2.8 m apart, the way into the water ends at 0.6 m of water). Found by marching rays inward from outside the island
 * and taking the flattest cell inside the height window within a few metres of the first land; spots keep 4 m apart; the order is shuffled by the island's seed.
 */
export function shoreSpots(f, isl, kind = 'rock') {
  const fx = isl.sx || 0, fz = isl.sz || 0, key = fx || fz ? isl.id + kind + '@' + fx + ',' + fz : isl.id + kind, hit = CACHE.get(key); if (hit) return hit;
  const ix = isl.x - fx, iz = isl.z - fz;   // worked out around the canonical island (the same numbers in every lap), shifted into the frame of the copy (isl.sx, isl.sz) at the end
  const mud = kind === 'mud', lim = kind === 'beach' ? { lo: 0.4, hi: 2.2, slope: 0.4, gap: 5 } : mud ? { lo: 0.05, hi: 0.9, slope: 0.35, gap: 2.8 } : { lo: 0.3, hi: 1.8, slope: 0.3, gap: 4 };   // 'mud': the dry banks of a mangrove coast (mudskippers, fiddler crabs)
  const rng = mulberry32(hash2(isl.id | 0, kind === 'beach' ? 11 : mud ? 13 : 7, (isl.seed | 0) + 0x5107));
  const ext = (isl.type === 'mangrove' ? isl.rho * 1.45 + 6 : (isl.ring ? isl.Rr + isl.wd : isl.rho) * 1.3 + 8), big = !!isl.big, bk = big ? Math.min(4, Math.max(1.5, ext / 200)) : 1;   // a big island has a long shore: more rays and spots, a coarser first march
  const rays = Math.round((mud ? 160 : isl.type === 'volisland' || isl.ring ? 120 : 96) * bk), coarse = big ? 5 : 2.4, maxSpots = Math.round((mud ? 40 : 14) * bk);
  const cand = [];
  for (let a = 0; a < rays; a++) {
    const th = (a + rng()) / rays * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
    let hit0 = -1;
    for (let d = ext; d > 0; d -= coarse) { if (f.heightAt(ix + c * d, iz + s * d) >= lim.lo) { hit0 = d + coarse; break; } }   // coarse march in, then fine steps over the shore band
    if (hit0 < 0) continue;
    let best = null;
    for (let d = hit0; d > Math.max(1, hit0 - 11); d -= 0.8) {
      const x = ix + c * d, z = iz + s * d, h = f.heightAt(x, z);
      if (h < lim.lo || h > lim.hi) { if (h > lim.hi) break; continue; }
      const sl = slopeAt(f, x, z, 1.4);
      if (sl < lim.slope && (!best || sl < best.sl)) best = { x, z, h, sl };
    }
    if (best) cand.push(best);
  }
  // shuffle (seeded), keep spots apart, verify a 3 m patch is flat and a way into the water exists
  for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = cand[i]; cand[i] = cand[j]; cand[j] = t; }
  const out = [];
  for (const q of cand) {
    if (out.length >= maxSpots) break;
    let near = false; for (const o of out) if ((o.x - q.x) ** 2 + (o.z - q.z) ** 2 < lim.gap * lim.gap) { near = true; break; }
    if (near) continue;
    let lo = 1e9, hi = -1e9;
    for (const [ox, oz] of [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) { const h = f.heightAt(q.x + ox, q.z + oz); if (h < lo) lo = h; if (h > hi) hi = h; }
    if (hi - lo > lim.slope * 1.6 || lo < 0.05) continue;
    const path = waterPath(f, q.x, q.z, ix, iz, mud ? 40 : 48, mud ? -0.6 : -2); if (!path) continue;
    const n = [0, 1, 0], y = meshHeight(f, q.x, q.z, n), yaw = Math.atan2(path[2] - path[0], path[3] - path[1]);
    out.push({ x: q.x, z: q.z, y, yaw, nx: n[0], ny: n[1], nz: n[2], path, slope: q.sl, h: q.h });
  }
  if (fx || fz) for (const o of out) {   // the copy of the island in another lap: float64 paths (a float32 loses a centimetre at 80 km)
    o.x += fx; o.z += fz;
    const p = o.path, w = new Float64Array(p.length); for (let i = 0; i < p.length; i += 2) { w[i] = p[i] + fx; w[i + 1] = p[i + 1] + fz; }
    o.path = w;
  }
  if (CACHE.size > 80) CACHE.clear();
  CACHE.set(key, out);
  return out;
}
