/**
 * Geometry of the island decor (see ../biomes-islands.js, ../landmarks-islands.js): small coconut palms for the cays, three variants as instanced templates.
 * Template format: see landmarks-kit.js (colours are real colours; place with tint = null; sway in the 5th attribute slot: the crown moves in the wind).
 */
import { mulberry32 } from '../noise.js';
import { Mesh, sweep, ellipsoid, noiseKit, TAU, smooth, mix, mul } from './landmarks-kit.js';

const BARK = [0.5, 0.42, 0.32], BARK_DARK = [0.34, 0.28, 0.22], FROND = [0.13, 0.36, 0.11], FROND_TIP = [0.34, 0.5, 0.16], FROND_OLD = [0.5, 0.5, 0.2], NUT = [0.36, 0.26, 0.14];

/** palm height at scale 1 (m): the decor scales a template by its own size factor */
export const PALM_H = [5.2, 6.4, 4.2];

function palm(seed, k) {
  const rng = mulberry32(seed), nz = noiseKit(seed ^ 0x2b), off = rng() * 40;
  const m = new Mesh(), H = PALM_H[k], lean = (rng() < 0.5 ? -1 : 1) * (0.5 + rng() * 1.3) * [1, 1.6, 0.6][k], lz = (rng() - 0.5) * 0.8;
  const topAt = (t) => [lean * t * t, t * H, lz * t * t];
  sweep(m, {
    path: topAt, rings: 9, sides: 6, capH: 0.1,
    radius: (t, a) => (0.2 * (1 - 0.5 * t) + 0.16 * Math.exp(-t * 9)) * (1 + 0.1 * Math.sin(t * 40 + a * 2)),   // flared foot, ringed trunk
    attr: (x, y, z, t) => {
      const ring = 0.5 + 0.5 * Math.sin(y * 7 + off);
      return [...mul(mix(BARK, BARK_DARK, ring * 0.6 + 0.2 * nz.n3(x * 2, y * 1.5, z * 2)), 0.9 + 0.2 * nz.n3(x * 4, y * 4, z * 4)), 0, 0.04 * t * t];
    },
  });
  const top = topAt(1), nF = 9 + (k === 1 ? 2 : 0);
  for (let i = 0; i < nF; i++) {
    const phi = (i / nF) * TAU + rng() * 0.4, L = (1.7 + rng() * 0.7) * [1, 1.15, 0.85][k], dx = Math.cos(phi), dz = Math.sin(phi), sx = -dz, sz = dx;
    const rise = 0.25 + rng() * 0.45 + (i % 2) * 0.35, droop = 0.8 + rng() * 0.5, W = 0.3 + rng() * 0.12, old = rng() < 0.2 ? 0.55 : 0;
    const NV = 7;
    m.surface(2, NV, (a, j) => {
      const t = j / NV, r = L * t, y = top[1] + L * (rise * t - droop * t * t) + 0.05;
      const w = W * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.04)), 0.7) * (a - 1) * (1 + 0.5 * t) * 0.5 * 2;   // a = 0, 1, 2 across the blade
      const fold = (a === 1 ? 0.07 * W : 0) * (1 - t * 0.5);
      return [top[0] + dx * r + sx * w, y + fold - Math.abs(a - 1) * 0.05 * t, top[2] + dz * r + sz * w];
    }, (x, y, z, a, j) => {
      const t = j / NV, c = mix(mix(FROND, FROND_TIP, smooth(0.2, 1, t)), FROND_OLD, old * smooth(0.3, 1, t));
      return [...mul(c, 0.88 + 0.24 * nz.n3(x * 3 + off, y * 2, z * 3)), 0, 0.08 + 0.3 * t];
    }, { mode: 0 });
  }
  for (let i = 0; i < 3; i++) {   // a few coconuts under the crown
    const a = (i / 3) * TAU + off;
    ellipsoid(m, [top[0] + Math.cos(a) * 0.22, top[1] - 0.18, top[2] + Math.sin(a) * 0.22], [0.14, 0.17, 0.14], 6, 4, { attr: () => [...NUT, 0, 0.1] });
  }
  return m.template({ facet: 0.55 });
}

export function islandTemplates(seed = 1301) {
  return { palms: [0, 1, 2].map((k) => palm(seed + 29 * k + 5, k)) };
}
