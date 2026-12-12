import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { blob, tube, hash, smooth } from './kit.js';

/**
 * Bivalves (see src/groups/shellfish.js): Pacific oyster, giant clam, hard clam, black-lip pearl oyster.
 * Shared construction: two valves, each a pair of thin surfaces (outer shell, inner face) parametrised by t (0 hinge .. 1 free margin along +z) and u (-1..1 across x):
 * a dome with growth lamellae (concentric about the hinge), radial folds, a rippled margin (identical on both valves so the lips mate) and, inside, a nacre / mantle colour pattern.
 * The model is the CLOSED shell at its nominal size: hinge at the origin on the commissure plane (y = 0), gape toward +z, upper valve bulging +y, lower valve -y.
 * Extra vertex attribute `aK` (vec3): x = part (0 lower valve, 1 upper valve, 2 siphon, 3 pearl), y = mantle / nacre shimmer weight, z = 1 on the outer shell (growth rings in the fragment shader).
 * The game opens a shell in the vertex shader by turning the valves about the x axis through the origin (the instance attribute `aI`); the Encyclopedia gets the same shape baked open (staticGeometry).
 * Tris: oyster ~880, giant clam ~1570, hard clam ~1050, pearl oyster ~1400.
 */

const TAU = Math.PI * 2;
const vn = (x, y) => {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const S = (c, r, g, b) => c.setRGB(r, g, b, THREE.SRGBColorSpace);   // colours below are authored in sRGB
const K = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const mixTo = (c, k, a) => c.lerp(k, clamp(a, 0, 1));
/** height profile along the valve: 0 at both ends, peak at t0 */
const bump = (t, t0) => (t <= 0 || t >= 1 ? 0 : Math.pow(Math.sin(Math.PI * Math.pow(t, Math.log(0.5) / Math.log(t0))), 0.8));

// ───────────────────────────── per species shape ─────────────────────────────
// L hinge-to-margin length, W max half width, w(t) outline width profile (0..1), round: how much the free margin curves back at its corners, Hl / Hu: dome height of the lower / upper valve,
// t0 where the dome peaks, du dome exponent across the width, mu / mt: how fast the "margin closeness" m rises toward the side / free edges, asp: aspect of the growth rings, bend: curvature of the long axis,
// ridge: concentric lamellae { n, a }, fold: radial folds { n, a }, rough: surface noise, wave: rippled margin { a, k, irr, from }, Tf: wall thickness fraction, Mb: mantle swelling inside,
// split: share of the opening angle the lower valve takes (0: only the upper valve turns), open: resting gape (rad), grid: [outer, inner] vertex grids [nt, nu], ring: [frequency, strength, aspect] of the shader growth rings.
const NEG = (x) => Math.max(0, x);
export const SPECS = {
  oyster: {
    L: 0.16, W: 0.052, w: (t) => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.7)), 0.7) + 0.14 * Math.pow(NEG(1 - t), 6), round: 0, Hl: 0.036, Hu: 0.014, t0: 0.34, du: 0.8, mu: 3, mt: 4, asp: 1.5, bend: 0.12,
    ridge: { n: 4, a: 0.0042 }, fold: { n: 0, a: 0 }, rough: 0.007, rf: 70, wave: { a: 0.0055, k: 9, irr: 1, from: 0.7 }, Tf: 0.25, Mb: 0, split: 0, open: 0.12,
    grid: [[13, 10], [10, 8]], ring: [38, 0.38, 1.5], shim: 0,
  },
  giantclam: {
    L: 1, W: 0.58, w: (t) => (t < 0.6 ? 0.3 + 0.7 * Math.sin((Math.PI / 2) * (t / 0.6)) : 1 - 0.1 * Math.pow((t - 0.6) / 0.4, 2)), round: 0.36, Hl: 0.26, Hu: 0.26, t0: 0.48, du: 0.75, mu: 3.5, mt: 5, asp: 1, bend: 0,
    ridge: { n: 3, a: 0.012 }, fold: { n: 10, a: 0.03 }, rough: 0.012, rf: 9, wave: { a: 0.05, k: 10, irr: 0.25, from: 0.55 }, Tf: 0.28, Mb: 0.05, split: 0.5, open: 1.0,
    grid: [[12, 22], [12, 12]], ring: [18, 0.18, 1], shim: 0.3,
  },
  hardclam: {
    L: 0.095, W: 0.052, w: (t) => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.6)), 0.55) + 0.1 * Math.pow(NEG(1 - t), 5), round: 0, Hl: 0.034, Hu: 0.034, t0: 0.42, du: 0.7, mu: 2.8, mt: 3.5, asp: 1, bend: 0,
    ridge: { n: 7, a: 0.0009 }, fold: { n: 0, a: 0 }, rough: 0.0008, rf: 90, wave: { a: 0.0012, k: 14, irr: 0.3, from: 0.8 }, Tf: 0.25, Mb: 0, split: 0.5, open: 0.12,
    grid: [[12, 10], [8, 8]], ring: [52, 0.5, 1], shim: 0,
  },
  pearloyster: {
    L: 0.25, W: 0.118, w: (t) => (t < 0.42 ? 0.78 + 0.22 * Math.sin((Math.PI / 2) * (t / 0.42)) : Math.sqrt(NEG(1 - Math.pow((t - 0.42) / 0.58, 2)))), round: 0, Hl: 0.034, Hu: 0.02, t0: 0.4, du: 0.6, mu: 4.5, mt: 6, asp: 1, bend: 0,
    ridge: { n: 5, a: 0.003 }, fold: { n: 0, a: 0 }, rough: 0.0015, rf: 50, wave: { a: 0.004, k: 16, irr: 0.6, from: 0.8 }, Tf: 0.35, Mb: 0, split: 0, open: 0.6,
    grid: [[14, 12], [12, 10]], ring: [36, 0.45, 1], shim: 0.35,
  },
};
export const SHELL_IDS = Object.keys(SPECS);

// ───────────────────────────── valve surfaces ─────────────────────────────
function shape(P, side, t, u, inner, seed) {
  const w = P.W * P.w(t), cap = 1 - P.round * u * u, x = u * w + P.bend * P.L * t * t, z = t * P.L * cap;
  const rho = Math.hypot(u * w * P.asp, z) / P.L, phi = Math.atan2(u * w, z + 0.04 * P.L);
  const m = Math.max(Math.pow(Math.abs(u), P.mu), Math.pow(t, P.mt));   // 0 in the middle .. 1 at the margin
  const dome = Math.pow(Math.max(0, 1 - u * u), P.du), b = bump(t, P.t0), H = side > 0 ? P.Hu : P.Hl, h0 = H * dome * b, env = Math.sqrt(dome * b);
  const ed = smooth(P.wave.from, 1, m) * smooth(0.03, 0.22, t);
  // the margin ripple is the same on both valves, so the lips interlock when the shell shuts
  const wv = P.wave.a * ed * ed * Math.cos(P.wave.k * phi + P.wave.irr * (vn(phi * 3 + seed, rho * 2 + seed) - 0.5) * 6);
  let h;
  if (!inner) {
    h = h0 + env * (P.fold.a * Math.cos(P.fold.n * phi) * smooth(0.1, 0.5, rho) + P.ridge.a * (0.4 + rho) * Math.sin(P.ridge.n * rho * TAU + 1.7 * vn(rho * 5 + seed, phi * 2))
      + P.rough * 2 * (vn(x * P.rf + seed, z * P.rf) - 0.5));
    h = Math.max(0, h);
  } else {
    h = h0 * (1 - P.Tf) - P.Mb * Math.pow(Math.sin(Math.PI * clamp((m - 0.35) / 0.65, 0, 1)), 1.2);
  }
  return { x, y: side * h + wv, z, m, rho, phi, t, u, inner, side, env };
}

function surface(P, side, [nt, nu], inner, seed, colorFn, shimFn) {
  const pos = [], col = [], idx = [], shim = [], c = new THREE.Color(), outer = side > 0 !== inner;
  for (let i = 0; i <= nt; i++) for (let j = 0; j <= nu; j++) {
    const q = shape(P, side, i / nt, (j / nu) * 2 - 1, inner, seed);
    pos.push(q.x, q.y, q.z); colorFn(c, q); col.push(c.r, c.g, c.b); shim.push(shimFn(q));
  }
  const s = nu + 1;
  for (let i = 0; i < nt; i++) for (let j = 0; j < nu; j++) {
    const a = i * s + j, b = a + s, cc = a + 1, d = b + 1;
    if (outer) idx.push(a, b, cc, b, d, cc); else idx.push(a, cc, b, b, cc, d);   // normal +y for the outer face of the upper valve / the inner face of the lower valve
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  g.userData.shim = shim;
  return g;
}

/** tag a part: aK = (part, shimmer weight, outer-shell flag) per vertex; wf(vertex index) -> shimmer weight is optional */
function tag(g, part, y = 0, z = 0) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = part; a[i * 3 + 1] = typeof y === 'function' ? y(i) : y; a[i * 3 + 2] = z; }
  g.setAttribute('aK', new THREE.BufferAttribute(a, 3));
  return g;
}

// ───────────────────────────── colours ─────────────────────────────
const COLORS = {
  oyster(c, q) {
    const n = vn(q.x * 90 + 3, q.z * 90), n2 = vn(q.x * 35 + 1, q.z * 35 + 9);
    if (!q.inner) {
      S(c, 0.5 + 0.14 * n2 + 0.05 * n, 0.47 + 0.11 * n2, 0.42 + 0.14 * n2 + 0.05 * n);   // chalky grey-brown, a hint of violet
      mixTo(c, K(0.78, 0.76, 0.7), smooth(0.5, 0.85, n2) * 0.32);                          // white encrusting patches
      mixTo(c, K(0.3, 0.25, 0.32), smooth(0.78, 1, q.m) * 0.7);                            // dark frilled margin
    } else {
      S(c, 0.84, 0.86, 0.82);
      mixTo(c, K(0.33, 0.27, 0.4), (1 - smooth(0, 0.24, Math.hypot((q.t - 0.55) * 0.9, q.u * 0.45))) * 0.85);   // muscle scar
      mixTo(c, K(0.3, 0.26, 0.32), smooth(0.8, 0.95, q.m));
    }
  },
  giantclam(c, q) {
    const n = vn(q.x * 6 + 3, q.z * 6), n2 = vn(q.x * 14 + 5, q.z * 14 + 7), n3 = vn(q.x * 28 + 2, q.z * 28);
    if (!q.inner) {
      const fold = 0.5 + 0.5 * Math.cos(10 * q.phi) * smooth(0.1, 0.5, q.rho);              // 1 on a fold's crest, 0 in the groove between
      S(c, 0.84 + 0.1 * n, 0.8 + 0.1 * n, 0.7 + 0.1 * n);                                   // cream-white limestone shell
      mixTo(c, K(0.42, 0.5, 0.36), (1 - fold) * 0.6 * smooth(0.25, 0.7, n2 + 0.2 * (1 - q.env)));   // green algal film in the grooves
      mixTo(c, K(0.96, 0.94, 0.88), smooth(0.8, 1, q.m) * 0.7);
    } else {
      // the mantle: bands of blue, teal, green and violet, bright ocelli and an electric blue rim
      const a = n * 0.55 + 0.45 * Math.sin(q.rho * 9 + n2 * 4) * 0.5 + 0.25;
      S(c, 0.12, 0.42, 0.95);                                                               // blue
      mixTo(c, K(0.08, 0.8, 0.66), smooth(0.25, 0.55, a));                                  // teal
      mixTo(c, K(0.42, 0.92, 0.16), smooth(0.55, 0.8, a) * 0.9);                            // green
      mixTo(c, K(0.66, 0.2, 0.95), smooth(0.62, 0.3, Math.abs(Math.sin(q.phi * 6 + 1.3) * 0.5 + n2 * 0.5 - 0.15)) * 0.65);   // violet streaks
      mixTo(c, K(0.4, 0.92, 1), smooth(0.68, 0.78, n3) * 0.9);                              // ocelli
      mixTo(c, K(0.82, 0.58, 0.1), smooth(0.72, 0.84, q.m) * 0.6 * smooth(0.3, 0.7, n2));   // golden brown near the lips
      mixTo(c, K(0.08, 0.3, 1), smooth(0.9, 1, q.m) * 0.9);                                 // electric blue rim
      mixTo(c, K(0.92, 0.92, 0.86), 1 - smooth(0.1, 0.24, q.rho));                          // bare shell at the hinge
    }
  },
  hardclam(c, q) {
    const n = vn(q.x * 120 + 4, q.z * 120), n2 = vn(q.x * 40 + 1, q.z * 40 + 5);
    if (!q.inner) {
      S(c, 0.66 + 0.1 * n2, 0.64 + 0.1 * n2, 0.58 + 0.08 * n2);                             // grey-white with a little brown
      mixTo(c, K(0.42, 0.38, 0.34), smooth(0.65, 0.9, n) * 0.5);
      mixTo(c, K(0.5, 0.45, 0.42), 1 - smooth(0.06, 0.2, q.rho));                           // the umbo
    } else {
      S(c, 0.94, 0.93, 0.9);
      mixTo(c, K(0.38, 0.15, 0.46), smooth(0.68, 0.92, q.m));                               // the violet inner margin
    }
  },
  pearloyster(c, q) {
    const n = vn(q.x * 80 + 4, q.z * 80), n2 = vn(q.x * 20 + 1, q.z * 20 + 5);
    if (!q.inner) {
      S(c, 0.08 + 0.05 * n2, 0.09 + 0.06 * n2, 0.08 + 0.04 * n2);                           // near black
      mixTo(c, K(0.2, 0.22, 0.15), smooth(0.55, 0.9, n) * 0.6);                             // olive scales
      mixTo(c, K(0.34, 0.31, 0.2), smooth(0.9, 1, q.m) * 0.7);                              // pale yellowish growth edge
    } else {
      S(c, 0.78, 0.84, 0.8);                                                                // silvery nacre
      mixTo(c, K(0.42, 0.7, 0.58), smooth(0.3, 0.7, n2) * 0.8);                             // green sheen
      mixTo(c, K(0.8, 0.68, 0.8), smooth(0.66, 0.85, n) * 0.5);                             // pink flashes
      mixTo(c, K(0.7, 0.7, 0.64), 1 - smooth(0.08, 0.2, q.rho));                            // dull hinge area
      mixTo(c, K(0.03, 0.04, 0.035), smooth(0.8, 0.9, q.m));                                // the black lip
    }
  },
};

// ───────────────────────────── assembly ─────────────────────────────
function siphons() {   // hard clam: an inhalant and a thinner exhalant siphon leave the posterior margin (-x), curve up toward the hinge side (-z) and end in a fringe of pale tips
  const col = (c, { v }) => { S(c, 0.86, 0.8, 0.68); mixTo(c, K(0.3, 0.27, 0.24), smooth(0.8, 1, v) * 0.7); };
  return [
    tube([[-0.04, 0.004, 0.032, 0.0095], [-0.066, 0.004, 0.02, 0.0092], [-0.082, 0.004, 0.004, 0.0085], [-0.088, 0.004, -0.012, 0.0078]], { segs: 8, sides: 8, colorFn: col }),
    tube([[-0.044, -0.006, 0.026, 0.0062], [-0.064, -0.006, 0.014, 0.006], [-0.076, -0.006, 0.0, 0.0056], [-0.08, -0.006, -0.014, 0.005]], { segs: 8, sides: 8, colorFn: col }),
  ];
}

const cache = new Map();
function parts(id) {
  const P = SPECS[id], seed = { oyster: 3, giantclam: 11, hardclam: 17, pearloyster: 23 }[id], colorFn = COLORS[id], out = [];
  // shimmer weight: the pearl oyster's nacre all over, the giant clam's mantle toward the lips
  const shimFn = (q) => (!q.inner ? 0 : id === 'pearloyster' ? 1 : id === 'giantclam' ? 0.4 + 0.6 * smooth(0.3, 0.9, q.m) : 0);
  for (const side of [-1, 1]) {
    const part = side > 0 ? 1 : 0;
    for (const inner of [false, true]) {
      const g = surface(P, side, P.grid[inner ? 1 : 0], inner, seed, colorFn, shimFn), w = g.userData.shim;
      out.push(tag(g, part, (i) => w[i], inner ? 0 : 1));
    }
  }
  // hinge ligament
  const hw = P.W * P.w(0) * 0.9 + 0.006 * P.L / 0.16;
  out.push(tag(blob([0, 0, P.L * 0.012], [hw, P.L * 0.03, P.L * 0.04], K(0.36, 0.32, 0.26), { w: 8, h: 5 }), 0));
  if (id === 'hardclam') for (const g of siphons()) out.push(tag(g, 2));
  if (id === 'pearloyster') {   // the pearl rests on the mantle in the lower valve, off centre
    const q = shape(P, -1, 0.5, 0.1, true, seed), r = 0.0175;
    out.push(tag(blob([q.x, q.y + r * 0.55, q.z], [r, r, r], K(0.5, 0.58, 0.58), { w: 14, h: 10 }), 3));
  }
  return out;
}

/** The animated model: closed shell with the `aK` attribute (see above). One shared geometry per species. */
export function baseGeometry(id) {
  let g = cache.get(id);
  if (!g) {
    const ps = parts(id);
    for (const p of ps) for (const k of Object.keys(p.attributes)) if (!['position', 'normal', 'color', 'aK'].includes(k)) p.deleteAttribute(k);
    g = mergeGeometries(ps, false);
    // the valves turn about the x axis through the origin, which keeps every distance to it: that sphere bounds the shell at any gape
    let r2 = 0; const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) r2 = Math.max(r2, p.getX(i) ** 2 + p.getY(i) ** 2 + p.getZ(i) ** 2);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.sqrt(r2) * 1.06);
    cache.set(id, g);
  }
  return g;
}

/** Fresh geometry of the shell opened by `open` radians (Encyclopedia view, mesh check); the `aK` attribute is dropped. */
export function staticGeometry(id, open = SPECS[id].open) {
  const P = SPECS[id], g = baseGeometry(id).clone(), p = g.attributes.position, n = g.attributes.normal, k = g.attributes.aK, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const part = k.getX(i), a = part === 1 ? open * (1 - P.split) : -open * P.split, c = Math.cos(a), s = Math.sin(a);
    for (const at of [p, n]) { const y = at.getY(i), z = at.getZ(i); at.setY(i, y * c + z * s); at.setZ(i, -y * s + z * c); }
  }
  g.deleteAttribute('aK'); g.computeBoundingSphere();
  return g;
}
