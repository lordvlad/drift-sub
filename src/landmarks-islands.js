/**
 * Chunk decor for the islands (places defined in biomes-islands.js): sea stacks and boulders on rocky islets, a smoking crater and lava boulders
 * on volcanic islands, palms on sand cays. Same contract as landmarks.js: pure functions of (feature, chunk), the chunk owns what falls inside its square.
 */
import { PLUME } from './plumes.js';
import { isletStack } from './landmarks-rock.js';
import { fitCollider } from './templates.js';
import { islandTemplates } from './models/landmarks-island.js';
import { mangroveTemplates } from './models/landmarks-mangrove.js';
import { variant, FK } from './templates.js';
import { hash2 } from './noise.js';

const R = (rng, a, b) => a + rng() * (b - a);
const pickFrom = (rng, a) => a[Math.floor(rng() * a.length)];
const inChunk = (c, x, z) => x >= c.x0 && x < c.x0 + c.CS && z >= c.z0 && z < c.z0 + c.CS;

let ITc = null;
const IT = () => ITc || (ITc = islandTemplates(1301));
let MTc = null;
const MT = () => MTc || (MTc = mangroveTemplates(2207));

/** loose rocks and pebbles on the ground of an island around the shore band: n tries inside the chunk */
function boulders(f, c, rng, n, maxD, lo, hi, tintHex, sMax) {
  const { out, colliders } = c;
  for (let i = 0; i < n; i++) {
    const x = c.x0 + rng() * c.CS, z = c.z0 + rng() * c.CS;
    if (Math.hypot(x - f.x, z - f.z) > maxD) continue;
    const y = c.ground(x, z), s = R(rng, 0.6, sMax);
    if (y < lo || y > hi) continue;
    const rt = c.tint(tintHex, (rng() - 0.5) * 0.3);
    const tp = pickFrom(rng, c.T.rocks), yaw = rng() * 6.283, sy = s * R(rng, 0.8, 1.2);   // (the random stream in its old order)
    out.place(tp, x, y - s * 0.22, z, yaw, s, sy, s, c.nrm, 0.3, rt);
    if (s >= 1.1) fitCollider(colliders, 1, tp, x, y - s * 0.22, z, y, s, sy, s);
    if (rng() < 0.5) { const a = rng() * 6.283, d = s * R(rng, 0.9, 1.8), ps = s * R(rng, 0.15, 0.35) + 0.15, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, py = c.ground(px, pz); if (py > lo - 1) out.place(pickFrom(rng, c.T.pebbles), px, py - ps * 0.2, pz, rng() * 6.283, ps, ps * 0.8, ps, c.nrm, 0.5, rt); }
  }
}

function islet(f, c, rng) {
  for (let i = 0; i < f.sp.length; i += 6) if (inChunk(c, f.sp[i], f.sp[i + 1])) isletStack(c, f.sp[i], f.sp[i + 1], f.sp[i + 2], f.sp[i + 3], f.sp[i + 4], f.sp[i + 5]);
  boulders(f, c, rng, Math.min(30, 6 + f.rho), f.rho * 1.6 + 6, -4, 30, 0x6f675d, 2.4);
}

function volisland(f, c, rng, L) {
  const { emitters, out, colliders } = c;
  if (inChunk(c, f.x, f.z)) {   // the crater: a column of smoke, ash and embers (GPU plumes, plumes.js)
    const y = f.H - f.crater + 0.6;
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4 + f.o, d = f.craterR * 0.4 * ((i % 3) / 2), x = f.x + Math.cos(a) * d, z = f.z + Math.sin(a) * d;
      if (i % 3 === 0) emitters.push(x, y, z, PLUME.BLACK, 2.6 + (i % 2) * 0.5, 1.0);
      else if (i % 3 === 1) emitters.push(x, y, z, PLUME.WHITE, 2.4, 0.9);
      else emitters.push(x, y, z, PLUME.ASH, 2.2, 0.8);
      if (i % 4 === 0) emitters.push(x, y, z, PLUME.SPARK, 1.1, 1.0);
    }
  }
  if (f.c2 && inChunk(c, f.c2[0], f.c2[1])) {   // a big volcano's second cone: a thin plume out of its small crater
    const y = c.ground(f.c2[0], f.c2[1]) + 0.4;
    emitters.push(f.c2[0], y, f.c2[1], PLUME.WHITE, 2.0, 0.8); emitters.push(f.c2[0], y, f.c2[1], PLUME.ASH, 1.8, 0.7);
  }
  // lava boulders, basalt columns and rocks over the cone
  for (let i = 0; i < (f.big ? 40 : 16); i++) {
    const x = c.x0 + rng() * c.CS, z = c.z0 + rng() * c.CS, d = Math.hypot(x - f.x, z - f.z);
    if (d > f.rho * 1.05 || d < f.rimR) continue;
    const y = c.ground(x, z), r = rng(), yaw = rng() * 6.283, sc = R(rng, 0.6, 1.5);
    if (y < -3) continue;
    if (r < 0.4) { out.place(pickFrom(rng, L.basalt), x, y - 0.25, z, yaw, sc, sc * R(rng, 0.8, 1.6), sc, c.nrm, 0.2, null); colliders.push(x, y + 0.9 * sc, z, 1.0 * sc, 1); }
    else if (r < 0.8) { const tp = pickFrom(rng, L.lavaRocks); out.place(tp, x, y - 0.1, z, yaw, sc, sc, sc, c.nrm, 0.3, null); if (sc > 1.1) fitCollider(colliders, 1, tp, x, y - 0.1, z, y, sc, sc, sc); }
    else { const s = R(rng, 0.5, 1.3), rt = c.tint(0x2e2c2a, (rng() - 0.5) * 0.25); const tp = pickFrom(rng, c.T.rocks), sy = s * R(rng, 0.8, 1.3); out.place(tp, x, y - s * 0.22, z, yaw, s, sy, s, c.nrm, 0.3, rt); fitCollider(colliders, 1, tp, x, y - s * 0.22, z, y, s, sy, s); }
  }
}

function cay(f, c, rng) {
  const { out, colliders } = c, P = IT().palms;
  for (let i = 0; i < f.pal.length; i += 5) {
    const x = f.pal[i], z = f.pal[i + 1];
    if (!inChunk(c, x, z)) continue;
    const y = c.ground(x, z);
    if (y < 0.5) continue;   // palms stand on dry sand only
    const s = f.pal[i + 2], k = f.pal[i + 4];
    out.place(P[k], x, y - 0.1, z, f.pal[i + 3], s, s, s, c.nrm, 0.1, null, 1);
    colliders.push(x, y + 1.0 * s, z, 0.45 * s, 1);
  }
  // driftwood and a few stones on the beach
  boulders(f, c, rng, f.ring ? 5 : 3, (f.ring ? f.Rr + f.wd : f.rho) * 1.05, 0.2, 2.5, 0xb8aa8c, 0.9);
}

// ------------------------------------------------------------------------------------------------------------ mangrove coast
const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };
/** lattice step (m) per site kind: 0 mangrove tree, 1 root thicket in the flat, 2 pneumatophore patch on the mud, 3 seagrass tuft */
const MG_G = [5.8, 5.6, 3.6, 4.4];
/**
 * The decor sites of a mangrove coast inside [x0, x1) x [z0, z1): a jittered lattice per kind in the canonical frame of the place (`f.sx`, `f.sz`), every cell draws from a hash of
 * (cell, island seed), so a chunk never depends on which chunk was built first and a lap away looks the same. A site is kept by the ground height and a patchy 'thicket' noise
 * (trees: on the banks and in the shallows down to 1.15 m of water, thinned by the tropical density of the island; thickets: 0.3-2 m under the water; pneumatophores: on the wet mud edge;
 * seagrass: 0.3-2.6 m under the water in beds). `cb(kind, x, y, z, a, b, yaw)` gets two draws 0..1 (variant, size) and a yaw. The chunk decor and the far view (features/island-lod.js) both call it.
 */
export function mangroveSites(f, field, x0, z0, x1, z1, cb, only = -1) {
  const sx = f.sx, sz = f.sz, seed = f.seed | 0, reachT = f.rho * 1.3 + f.wob, reachF = f.rf + f.wob;
  for (let kind = only < 0 ? 0 : only, ke = only < 0 ? 4 : only + 1; kind < ke; kind++) {
    const G = MG_G[kind], reach = kind === 3 ? reachF : kind === 1 ? Math.min(reachF, reachT + 14) : reachT, r2 = reach * reach;
    const i0 = Math.floor((x0 - sx) / G), i1 = Math.floor((x1 - sx) / G), j0 = Math.floor((z0 - sz) / G), j1 = Math.floor((z1 - sz) / G);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const h = hash2(i, j, seed + kind * 7919), h2 = hash2(j + 977, i - 311, seed ^ (0x5a17 + kind));
      const x = sx + (i + 0.12 + 0.76 * ((h & 1023) / 1024)) * G, z = sz + (j + 0.12 + 0.76 * (((h >>> 10) & 1023) / 1024)) * G;
      if (x < x0 || x >= x1 || z < z0 || z >= z1 || (x - f.x) * (x - f.x) + (z - f.z) * (z - f.z) > r2) continue;
      const u = ((h >>> 20) & 1023) / 1024, a = (h2 & 1023) / 1024, b = ((h2 >>> 10) & 1023) / 1024, yaw = ((h2 >>> 20) & 1023) / 1024 * 6.2832;
      if (u > (kind === 0 ? 0.95 * f.dens : kind === 1 ? 0.45 * f.dens : kind === 2 ? 0.55 : 0.5)) continue;   // the largest chance of the kind: most cells end here before the ground is sampled
      const th = field.noise((x - sx) * 0.05 + f.o * 0.7, (z - sz) * 0.05 - 3), y = field.heightAt(x, z);
      const m = sstep(-0.45, 0.35, th);   // 0..1: where the thickets are
      if (kind === 0) { if (y < -1.4 || y > 1.5 || u > f.dens * (0.15 + 0.85 * m) * (y > -0.25 ? 0.95 : 0.95 * (1 - sstep(-0.25, -1.4, y)))) continue; }
      else if (kind === 1) { if (y < -2.3 || y > -0.3 || u > 0.45 * f.dens * (0.25 + 0.75 * m)) continue; }
      else if (kind === 2) { if (y < -0.45 || y > 0.55 || u > 0.55 * (0.2 + 0.8 * m)) continue; }
      else if (y < -2.6 || y > -0.3 || u > 0.5 || field.noise((x - sx) * 0.07 + f.o, (z - sz) * 0.07 + 9) < -0.1) continue;
      cb(kind, x, y, z, a, b, yaw);
    }
  }
}

const UPN = [0, 1, 0], GRASS = [0x5f9a3e, 0x4a8f45, 0x6c9a35];
/** mangrove trees on stilted roots (blocking the sub with soft colliders), root thickets under the water, pneumatophores on the mud, a lawn of seagrass in the shallows */
function mangrove(f, c, rng) {
  const { out, colliders, weeds } = c, M = MT(), T = M.trees, TH = M.thickets, SP = M.spikes, REACH = [2.2, 1.8, 2.6];
  mangroveSites(f, c.field, c.x0, c.z0, c.x0 + c.CS, c.z0 + c.CS, (kind, x, y, z, a, b, yaw) => {
    if (kind === 0) {
      const k = Math.min(2, Math.floor(a * 3)), s = 0.85 + 0.65 * b;
      out.place(T[k], x, y, z, yaw, s, s, s, c.nrm, 0, null, 1);
      colliders.push(x, y + 0.8 * s, z, 0.5 * REACH[k] * s + 0.35, 0.12);
    } else if (kind === 1) {
      const k = a < 0.5 ? 0 : 1, s = 0.8 + 0.5 * b;
      out.place(TH[k], x, y, z, yaw, s, s, s, c.nrm, 0, null, 1);
      colliders.push(x, y + 0.5 * s, z, 0.75 * s, 0.12);
    } else if (kind === 2) {
      out.place(SP[a < 0.5 ? 0 : 1], x, y, z, yaw, 0.8 + 0.6 * b, 0.8 + 0.6 * b, 0.8 + 0.6 * b, c.nrm, 0.1, null, 0);
    } else {
      const s = 1.1 + 0.4 * b, sy = 0.9 + 0.3 * a;
      out.place(variant(c.T.meadow, a), x, y - 0.03, z, yaw, s, sy, s, UPN, 0.05, c.tint(GRASS[Math.floor(b * 2.99)], (a - 0.5) * 0.3));
      if (b < 0.1) { weeds.push(x, y, z, 0.5 * sy); c.addFlora(FK.seagrass, x, y, z, 0.4 * sy); }
    }
  });
}

/** DECOR table entries for landmarks.js: (feature, chunk, rng) with the shared landmark templates passed in */
export function islandDecor(getLT) {
  return { islet, volisland: (f, c, rng) => volisland(f, c, rng, getLT()), cay, mangrove };
}
/** warm the palm templates (start-up work slice) */
export function warmIslands() { IT(); MT(); }
