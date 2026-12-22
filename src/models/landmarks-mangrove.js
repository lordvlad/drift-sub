/**
 * Geometry of the mangrove coast decor (see ../biomes-islands.js `mangrove`, ../landmarks-islands.js): red mangrove trees on stilted prop roots (three variants), root thickets for the
 * flat, and clusters of pneumatophores (the breathing spikes). Instanced templates in the format of landmarks-kit.js (colours are real colours; place with tint = null; the 5th
 * attribute slot is the wind sway: the leaves move, the wood does not). y = 0 is the ground the roots stand on; a tree at scale 1 is 4-6.5 m high and spreads 2-2.6 m of roots.
 * Budget (triangles): tree ~280, thicket ~80, pneumatophore cluster 45-63 (`small`: far chunks leave it out, as they do the thickets).
 */
import { mulberry32 } from '../noise.js';
import { Mesh, sweep, ellipsoid, noiseKit, TAU, smooth, mix, mul, lerp } from './landmarks-kit.js';

const BARK = [0.34, 0.25, 0.2], ROOT = [0.4, 0.27, 0.19], ROOT_WET = [0.27, 0.2, 0.15], ROOT_TIP = [0.22, 0.17, 0.12];
const LEAF = [0.09, 0.27, 0.07], LEAF_LIGHT = [0.2, 0.42, 0.1], LEAF_OLD = [0.36, 0.4, 0.1];
const SPIKE = [0.3, 0.24, 0.17], SPIKE_TIP = [0.42, 0.36, 0.22];

/** per variant: roots, height of the trunk's first fork above the ground, root reach (m), tree height (m), canopy lumps */
const TREE = [
  { roots: 7, y0: 1.3, reach: 2.3, H: 3.8, lumps: 3 },
  { roots: 6, y0: 1.1, reach: 1.9, H: 3.2, lumps: 3 },
  { roots: 8, y0: 1.5, reach: 2.7, H: 4.6, lumps: 4 },
];
/** tree height at scale 1 (m) per variant: the decor and the far view scale by the same factor */
export const TREE_H = TREE.map((t) => t.H);

/** one prop root: leaves the trunk at height y1 and arches out to touch the ground at distance R, tube of 3 sides (a flat triangle section is enough at this size) */
function propRoot(m, phi, y1, R, th, nz, off) {
  const c = Math.cos(phi), s = Math.sin(phi);
  const P0 = [0.07 * c, y1, 0.07 * s], C = [R * 0.78 * c, y1 * 1.05 + 0.1, R * 0.78 * s], P1 = [R * c, -0.18, R * s];
  const at = (t) => { const a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, d = t * t; return [a * P0[0] + b * C[0] + d * P1[0], a * P0[1] + b * C[1] + d * P1[1], a * P0[2] + b * C[2] + d * P1[2]]; };
  sweep(m, {
    path: at, rings: 3, sides: 3, capH: 0.1,
    radius: (t) => th * (1 - 0.45 * t) + 0.012,
    attr: (x, y, z, t) => [...mul(mix(mix(ROOT, ROOT_WET, smooth(0.35, 0.9, 1 - y / (y1 + 0.2))), ROOT_TIP, smooth(0.85, 1, t)), 0.88 + 0.24 * nz.n3(x * 3 + off, y * 3, z * 3)), 0, 0],
  });
}

function tree(seed, k) {
  const rng = mulberry32(seed), nz = noiseKit(seed ^ 0x3b), off = rng() * 40, T = TREE[k];
  const m = new Mesh(), lean = (rng() - 0.5) * 0.7, lz = (rng() - 0.5) * 0.7;
  const topAt = (t) => [lean * t * t, T.y0 - 0.25 + t * (T.H - T.y0 + 0.25), lz * t * t];
  sweep(m, {
    path: topAt, rings: 3, sides: 5, capH: 0.12,
    radius: (t) => 0.21 * (1 - 0.5 * t) + 0.08 * Math.exp(-t * 8),
    attr: (x, y, z, t) => [...mul(mix(BARK, ROOT, 0.3 * (1 - t)), 0.9 + 0.2 * nz.n3(x * 4, y * 3, z * 4)), 0, 0.02 * t],
  });
  for (let i = 0; i < T.roots; i++) {
    const phi = (i / T.roots) * TAU + (rng() - 0.5) * 0.7, R = T.reach * (0.6 + 0.55 * rng()), y1 = T.y0 * (0.78 + 0.3 * rng());
    propRoot(m, phi, y1, R, 0.085 + 0.03 * rng(), nz, off);
  }
  // the crown: lumpy dark leaf masses on short limbs, lighter on top, a little old yellow
  const top = topAt(1);
  for (let j = 0; j < T.lumps; j++) {
    const a = (j / T.lumps) * TAU + rng() * 1.2, d = j === 0 ? 0 : 1 + rng() * 0.8, c = [top[0] + Math.cos(a) * d, top[1] - 0.1 + (j === 0 ? 0.35 : rng() * 0.3), top[2] + Math.sin(a) * d];
    const rx = 1.9 + rng() * 0.8, ry = 1.1 + rng() * 0.4;
    if (j > 0) sweep(m, { path: (t) => [lerp(top[0], c[0], t), lerp(top[1] - 0.6, c[1], t), lerp(top[2], c[2], t)], rings: 1, sides: 3, radius: (t) => 0.07 * (1 - 0.4 * t), attr: () => [...BARK, 0, 0.02] });
    ellipsoid(m, c, [rx, ry, rx * (0.9 + rng() * 0.2)], 6, 3, {
      disp: (dx, dy, dz) => 1 + 0.16 * nz.n3(dx * 2.2 + a * 3, dy * 2.2, dz * 2.2 + off),
      attr: (x, y, z, dx, dy) => {
        const lit = smooth(-0.3, 0.9, dy), old = 0.12 * smooth(0.2, 0.9, nz.n3(x * 1.6 + off, y, z * 1.6));
        return [...mul(mix(mix(LEAF, LEAF_LIGHT, lit), LEAF_OLD, old), 0.86 + 0.28 * nz.n3(x * 3, y * 3, z * 3)), 0, 0.14 + 0.2 * lit];
      },
    });
  }
  return m.template({ facet: 0.6 });
}

/** a thicket of arching roots that stands in the water without a tree (what is left under the canopy edge): 5 roots from a point 0.9 m up, 1.3-1.9 m reach */
function thicket(seed, k) {
  const rng = mulberry32(seed), nz = noiseKit(seed ^ 0x51), off = rng() * 40, m = new Mesh(), n = 3 + k;
  for (let i = 0; i < n; i++) propRoot(m, (i / n) * TAU + (rng() - 0.5) * 0.8, 0.8 + rng() * 0.45, 1.1 + rng() * 0.8, 0.055 + 0.02 * rng(), nz, off);
  return m.template({ facet: 0.6 });
}

/** pneumatophores: 8 thin spikes 12-30 cm standing in a patch on the mud */
function spikes(seed, k) {
  const rng = mulberry32(seed), m = new Mesh(), n = 5 + k * 2;
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, d = Math.sqrt(rng()) * (0.55 + 0.2 * k), x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.12 + rng() * 0.2, lean = (rng() - 0.5) * 0.08;
    sweep(m, { path: (t) => [x + lean * t, -0.04 + t * h, z - lean * t], rings: 1, sides: 3, capH: 0.3, radius: (t) => 0.016 * (1 - 0.65 * t), attr: (px, py, pz, t) => [...mix(SPIKE, SPIKE_TIP, t), 0, 0] });
  }
  return m.template({ facet: 0.5 });
}

export function mangroveTemplates(seed = 2207) {
  const small = (tpl) => { tpl.small = true; return tpl; };
  return {
    trees: [0, 1, 2].map((k) => tree(seed + 41 * k + 3, k)),
    thickets: [0, 1].map((k) => small(thicket(seed + 17 * k + 91, k))),
    spikes: [0, 1].map((k) => small(spikes(seed + 29 * k + 7, k))),
  };
}
