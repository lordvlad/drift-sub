/**
 * Chunk decor for the islands (places defined in biomes-islands.js): sea stacks and boulders on rocky islets, a smoking crater and lava boulders
 * on volcanic islands, palms on sand cays. Same contract as landmarks.js: pure functions of (feature, chunk), the chunk owns what falls inside its square.
 */
import { PLUME } from './plumes.js';
import { isletStack } from './landmarks-rock.js';
import { islandTemplates } from './models/landmarks-island.js';

const R = (rng, a, b) => a + rng() * (b - a);
const pickFrom = (rng, a) => a[Math.floor(rng() * a.length)];
const inChunk = (c, x, z) => x >= c.x0 && x < c.x0 + c.CS && z >= c.z0 && z < c.z0 + c.CS;

let ITc = null;
const IT = () => ITc || (ITc = islandTemplates(1301));

/** loose rocks and pebbles on the ground of an island around the shore band: n tries inside the chunk */
function boulders(f, c, rng, n, maxD, lo, hi, tintHex, sMax) {
  const { out, colliders } = c;
  for (let i = 0; i < n; i++) {
    const x = c.x0 + rng() * c.CS, z = c.z0 + rng() * c.CS;
    if (Math.hypot(x - f.x, z - f.z) > maxD) continue;
    const y = c.ground(x, z), s = R(rng, 0.6, sMax);
    if (y < lo || y > hi) continue;
    const rt = c.tint(tintHex, (rng() - 0.5) * 0.3);
    out.place(pickFrom(rng, c.T.rocks), x, y - s * 0.22, z, rng() * 6.283, s, s * R(rng, 0.8, 1.2), s, c.nrm, 0.3, rt);
    if (s >= 1.1) colliders.push(x, y + s * 0.2, z, s * 0.85, 1);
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
  // lava boulders, basalt columns and rocks over the cone
  for (let i = 0; i < 16; i++) {
    const x = c.x0 + rng() * c.CS, z = c.z0 + rng() * c.CS, d = Math.hypot(x - f.x, z - f.z);
    if (d > f.rho * 1.05 || d < f.rimR) continue;
    const y = c.ground(x, z), r = rng(), yaw = rng() * 6.283, sc = R(rng, 0.6, 1.5);
    if (y < -3) continue;
    if (r < 0.4) { out.place(pickFrom(rng, L.basalt), x, y - 0.25, z, yaw, sc, sc * R(rng, 0.8, 1.6), sc, c.nrm, 0.2, null); colliders.push(x, y + 0.9 * sc, z, 1.0 * sc, 1); }
    else if (r < 0.8) { out.place(pickFrom(rng, L.lavaRocks), x, y - 0.1, z, yaw, sc, sc, sc, c.nrm, 0.3, null); if (sc > 1.1) colliders.push(x, y + 0.4 * sc, z, 0.8 * sc, 1); }
    else { const s = R(rng, 0.5, 1.3), rt = c.tint(0x2e2c2a, (rng() - 0.5) * 0.25); out.place(pickFrom(rng, c.T.rocks), x, y - s * 0.22, z, yaw, s, s * R(rng, 0.8, 1.3), s, c.nrm, 0.3, rt); colliders.push(x, y + s * 0.2, z, s * 0.85, 1); }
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

/** DECOR table entries for landmarks.js: (feature, chunk, rng) with the shared landmark templates passed in */
export function islandDecor(getLT) {
  return { islet, volisland: (f, c, rng) => volisland(f, c, rng, getLT()), cay };
}
/** warm the palm templates (start-up work slice) */
export function warmIslands() { IT(); }
