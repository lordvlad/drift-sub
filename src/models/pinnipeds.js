import * as THREE from 'three';
import { loft, fin, tube, blob, mirrorX, merge, hash, smooth, resample } from './kit.js';

/**
 * Seals, sea lions and the walrus (see src/groups/pinnipeds.js). Conventions of src/models/kit.js: nose +z, body length ~1 (nose +0.5, hind flipper tips -0.5), y up, x = left/right, vertex colours.
 *   sealGeometry      harbour seal: plump spindle, no ear flaps, short fore-flippers with claws, hind flippers fanned out behind, spotted silver-grey coat
 *   seaLionGeometry   California sea lion: sleek, long neck, pointed muzzle with small ear flaps, long black fore-flippers, brown coat, forehead crest
 *   walrusGeometry    walrus: huge barrel body, small head with a broad whiskered muzzle and two ivory tusks, wrinkled cinnamon-pink skin, squarish fore-flippers
 */

const C = (hex) => new THREE.Color(hex);

/** Analytic body surface (same spline as the loft) for placing eyes, mouths and whiskers exactly on the skin. */
function surfaceTools(sections) {
  const dense = resample(sections.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 0, s[5] ?? 2]), 400);
  const rowAt = (z) => { let b = 0, d = 9; for (let i = 0; i < dense.length; i++) { const e = Math.abs(dense[i][0] - z); if (e < d) { d = e; b = i; } } return dense[b]; };
  const surf = (z, a, k = 1) => {
    const [, w, top, bot, yo, p] = rowAt(z), e = 2 / Math.max(0.5, p), co = Math.cos(a), si = Math.sin(a);
    return [Math.sign(co) * Math.pow(Math.abs(co), e) * w * k, Math.sign(si) * Math.pow(Math.abs(si), e) * (si >= 0 ? top : bot) * k + yo, z];
  };
  return { rowAt, surf };
}
/** Paired fin (right side) from rows [x, y, leZ, teZ, t]: spans outward along x. */
const pfin = (rows) => rows.map(([x, y, le, te, t]) => ({ le: [x, y, le], te: [x, y, te], t }));
const merged = (parts) => { const g = merge(parts); g.computeBoundingBox(); return g; };
const mirrored = (parts) => parts.flatMap((g) => [g, mirrorX(g)]);

/** Soft round blotches on the 3D surface (no texture seams): a jittered blob in every cell of a 3D grid; returns 0..1. */
function blotch(x, y, z, cell, fill, seed = 0, soft = 0.55, rMin = 0.2, rMax = 0.2) {
  const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell); let m = 0;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    const a = cx + i, b = cy + j, c = cz + k;
    if (hash(a * 1.31 + c * 7.7 + seed, b * 1.77 - c * 3.1 + seed) > fill) continue;
    const px = (a + 0.2 + 0.6 * hash(a + 3.1 + seed, b * 1.1 + c)) * cell, py = (b + 0.2 + 0.6 * hash(b + 5.3, c * 1.3 + a + seed)) * cell, pz = (c + 0.2 + 0.6 * hash(c + 7.9 + seed, a * 1.7 + b)) * cell;
    const r = cell * (rMin + rMax * hash(a + 1.3, b + c * 2.1 + seed)), d = Math.hypot(x - px, y - py, z - pz);
    m = Math.max(m, 1 - smooth(r * (1 - soft), r, d));
  }
  return m;
}

/** Big round dark eyes seated on the skin at (z, angle a) with a tiny glint. */
function eyes(parts, T, z, a, r, k = 0.985, glint = 0x9aa3a8) {
  for (const sx of [1, -1]) {
    const [ex, ey, ez] = T.surf(z, sx > 0 ? a : Math.PI - a, k);
    parts.push(blob([ex, ey, ez], [r * 0.7, r, r * 1.05], 0x0b0908, { w: 10, h: 7 }));
    parts.push(blob([ex + sx * r * 0.42, ey + r * 0.35, ez + r * 0.3], [r * 0.22, r * 0.22, r * 0.22], glint, { w: 5, h: 3 }));
  }
}
/** A thin dark line along the skin: points [z, angle] on the +x side, mirrored for the -x side. */
function skinLine(parts, T, pts, r, color, k = 0.996) {
  const R = pts.map(([z, a]) => { const p = T.surf(z, a, k); return [p[0], p[1], p[2], r]; });
  const Lf = pts.map(([z, a]) => { const p = T.surf(z, Math.PI - a, k); return [p[0], p[1], p[2], r]; });
  parts.push(tube(R, { segs: pts.length, sides: 4, color }), tube(Lf, { segs: pts.length, sides: 4, color }));
}
/** Vibrissae: `n` thin whiskers per side fanning out from the muzzle: rows [z, angle, dx, dy, dz, radius]. */
function whiskers(parts, T, rows, color, straight = false) {
  for (const [z, a, dx, dy, dz, r] of rows) for (const sx of [1, -1]) {
    const p = T.surf(z, sx > 0 ? a : Math.PI - a, 0.97);
    parts.push(tube(straight ? [[p[0], p[1], p[2], r], [p[0] + sx * dx, p[1] + dy, p[2] + dz, r * 0.3]] : [[p[0], p[1], p[2], r], [p[0] + sx * dx * 0.55, p[1] + dy * 0.5, p[2] + dz * 0.6, r * 0.7], [p[0] + sx * dx, p[1] + dy, p[2] + dz, r * 0.25]], { segs: straight ? 2 : 3, sides: 3, color }));
  }
}

// ===================================================== HARBOUR SEAL =====================================================
const SEAL = [
  [0.5, 0.004, 0.004, 0.004, -0.011], [0.492, 0.018, 0.016, 0.014, -0.012], [0.478, 0.032, 0.03, 0.025, -0.012], [0.458, 0.046, 0.046, 0.036, -0.009],
  [0.43, 0.06, 0.064, 0.047, -0.004], [0.395, 0.07, 0.08, 0.057, 0.0], [0.35, 0.078, 0.084, 0.066, 0.0], [0.29, 0.092, 0.092, 0.082, 0],
  [0.2, 0.112, 0.113, 0.106, -0.003], [0.1, 0.124, 0.125, 0.119, -0.005], [0.0, 0.127, 0.126, 0.12, -0.006], [-0.1, 0.118, 0.117, 0.112, -0.004],
  [-0.2, 0.098, 0.097, 0.092, -0.002], [-0.29, 0.07, 0.069, 0.064, 0], [-0.36, 0.044, 0.043, 0.039, 0], [-0.42, 0.024, 0.022, 0.02, 0, 2.4],
];
export function sealGeometry({ rings = 48, sides = 26 } = {}) {
  const T = surfaceTools(SEAL), silver = C(0x9a9c97), grey = C(0x7a7c78), dk = C(0x1d1f22), belly = C(0xd3d0c6), face = C(0x6a655e);
  const body = loft(SEAL, {
    rings, sides, back: 0x6c6e6c, belly: 0xd3d0c6,
    colorFn: (c, { x, y, z, s }) => {
      c.copy(grey).lerp(silver, smooth(0.9, -0.1, s) * 0.8).lerp(belly, smooth(0.05, -0.55, s));            // dark back fading to a pale silver belly
      const sp = blotch(x, y, z, 0.058, 0.9, 3, 0.4, 0.24, 0.2), sp2 = blotch(x + 0.4, y, z - 0.3, 0.034, 0.65, 9, 0.45, 0.22, 0.2);
      c.lerp(dk, (0.9 * sp + 0.7 * sp2) * smooth(-0.55, 0.0, s) * (z < 0.43 ? 1 : 0.5));                  // dark spots, thinning out on the belly
      if (z > 0.3) c.lerp(face, 0.4 * smooth(0.3, 0.42, z) * smooth(-0.6, 0.2, s));                          // darker, plainer head
      c.multiplyScalar(0.95 + 0.08 * hash(z * 71, y * 53 + x * 19));
    },
  });
  const parts = [body];
  eyes(parts, T, 0.405, 0.5, 0.0125, 0.99);
  parts.push(blob([0, -0.006, 0.497], [0.014, 0.01, 0.012], 0x151413, { w: 8, h: 6 }));                      // wide dark nose pad
  skinLine(parts, T, [[0.49, -0.35], [0.468, -0.3], [0.44, -0.22], [0.415, -0.12], [0.395, -0.06]], 0.0022, 0x1c1a19, 0.997);   // mouth
  whiskers(parts, T, [[0.47, 0.0, 0.045, 0.012, 0.03, 0.0014], [0.462, -0.12, 0.05, 0.002, 0.026, 0.0014], [0.45, -0.26, 0.044, -0.012, 0.018, 0.0013]], 0xe2ddd0);
  for (const sx of [1, -1]) {   // brow whiskers
    const p = T.surf(0.43, sx > 0 ? 0.85 : Math.PI - 0.85, 0.97);
    parts.push(tube([[p[0], p[1], p[2], 0.0011], [p[0] + sx * 0.012, p[1] + 0.012, p[2] + 0.012, 0.0006], [p[0] + sx * 0.02, p[1] + 0.02, p[2] + 0.024, 0.0003]], { segs: 3, sides: 3, color: 0xe2ddd0 }));
  }
  // short fore-flippers on the chest, held back along the flanks, with five claws on the tips
  const fl = fin(pfin([[0.09, -0.06, 0.22, 0.145, 0.026], [0.125, -0.078, 0.205, 0.115, 0.018], [0.16, -0.092, 0.165, 0.075, 0.012], [0.19, -0.1, 0.115, 0.04, 0.007], [0.205, -0.104, 0.085, 0.03, 0.004]]), {
    side: [0.3, 1, 0], span: 7, chord: 7, color: 0x5d5e5c,
    colorFn: (c, { u, v, up }) => { c.lerp(up ? dk : belly, up ? 0.35 : 0.5).lerp(silver, up ? 0.3 * smooth(0.0, 0.4, v) : 0); if (up) c.lerp(dk, 0.5 * smooth(0.65, 1, u)); },
  });
  const claws = [];
  for (let i = 0; i < 5; i++) {   // along the rounded tip, evenly spread between leading and trailing edge
    const u = 0.14 + i * 0.18, x = 0.2 + 0.006 * Math.sin(u * 3.14), z = 0.085 + (0.03 - 0.085) * u;
    claws.push(tube([[x - 0.002, -0.104, z, 0.0034], [x + 0.008, -0.108, z - 0.004, 0.0024], [x + 0.016, -0.112, z - 0.012, 0.0008]], { segs: 3, sides: 4, color: 0x1f1d1b }));
  }
  parts.push(...mirrored([fl, ...claws]));
  // hind flippers: fanned out backwards in the horizontal plane (they sweep side to side), toes spread
  const hind = fin(pfin([[0.012, -0.002, -0.3, -0.4, 0.016], [0.045, -0.002, -0.33, -0.472, 0.012], [0.085, -0.002, -0.35, -0.5, 0.008], [0.12, -0.002, -0.37, -0.495, 0.005], [0.14, -0.002, -0.395, -0.47, 0.003]]), {
    side: [0, 1, 0], span: 8, chord: 8, color: 0x5d5e5c,
    colorFn: (c, { u, v, up }) => { c.lerp(up ? dk : belly, up ? 0.4 : 0.55); if (up && hash(Math.floor(v * 9), Math.floor(u * 4)) > 0.7) c.lerp(dk, 0.35); },
  });
  parts.push(...mirrored([hind]));
  return merged(parts);
}

// ===================================================== CALIFORNIA SEA LION =====================================================
const SEALION = [
  [0.5, 0.004, 0.004, 0.004, -0.004], [0.492, 0.011, 0.011, 0.01, -0.005], [0.475, 0.019, 0.02, 0.017, -0.006], [0.45, 0.026, 0.028, 0.023, -0.005],
  [0.42, 0.032, 0.038, 0.029, -0.003], [0.385, 0.041, 0.056, 0.037, 0], [0.35, 0.047, 0.066, 0.042, 0.002], [0.305, 0.05, 0.054, 0.046, 0.002],
  [0.24, 0.058, 0.06, 0.056, 0.001], [0.16, 0.078, 0.078, 0.073, 0], [0.06, 0.093, 0.092, 0.087, -0.002], [-0.04, 0.09, 0.09, 0.085, -0.002],
  [-0.14, 0.077, 0.077, 0.072, -0.001], [-0.24, 0.058, 0.058, 0.054, 0], [-0.33, 0.037, 0.036, 0.033, 0], [-0.4, 0.02, 0.019, 0.017, 0, 2.4],
];
export function seaLionGeometry({ rings = 56, sides = 24 } = {}) {
  const T = surfaceTools(SEALION), brown = C(0x3e2b1e), flank = C(0x4f3827), belly = C(0x62493a), crest = C(0x7b5d3f), black = C(0x1b1410);
  const body = loft(SEALION, {
    rings, sides, back: 0x3e2b1e, belly: 0x62493a,
    colorFn: (c, { x, y, z, s }) => {
      c.copy(brown).lerp(flank, smooth(0.9, 0.0, s) * 0.8).lerp(belly, smooth(0.0, -0.55, s));
      if (z > 0.24 && z < 0.45) c.lerp(crest, 0.5 * smooth(0.28, 0.34, z) * smooth(0.47, 0.4, z) * smooth(0.45, 0.8, s));   // the paler male forehead crest
      c.lerp(C(0x6d5036), 0.25 * blotch(x, y, z, 0.1, 0.4, 5, 0.6, 0.2, 0.2));
      if (z > 0.43) c.lerp(C(0x5a4535), 0.5 * smooth(0.43, 0.47, z));                                  // paler muzzle
      c.multiplyScalar(0.95 + 0.08 * hash(z * 67, y * 59 + x * 23));
    },
  });
  const parts = [body];
  eyes(parts, T, 0.385, 0.52, 0.0115, 0.99);
  parts.push(blob([0, -0.002, 0.498], [0.0085, 0.007, 0.01], 0x120e0b, { w: 8, h: 5 }));              // nose pad
  skinLine(parts, T, [[0.492, -0.3], [0.47, -0.26], [0.44, -0.2], [0.41, -0.12], [0.385, -0.05]], 0.0018, 0x1a1411, 0.997);
  whiskers(parts, T, [[0.455, -0.02, 0.075, 0.01, 0.05, 0.0012], [0.45, -0.14, 0.085, -0.004, 0.044, 0.0012], [0.44, -0.26, 0.078, -0.02, 0.034, 0.0011]], 0xd8d0be);
  for (const sx of [1, -1]) {   // small, rolled external ear flaps behind the eyes
    const p = T.surf(0.3, sx > 0 ? 0.62 : Math.PI - 0.62, 0.99);
    parts.push(tube([[p[0], p[1], p[2], 0.0105], [p[0] + sx * 0.012, p[1] + 0.008, p[2] - 0.008, 0.0075], [p[0] + sx * 0.02, p[1] + 0.014, p[2] - 0.022, 0.0016]], { segs: 4, sides: 5, color: 0x2f2118 }));
  }
  // long, narrow, hairless fore-flippers, swept back
  const fl = fin(pfin([[0.065, -0.03, 0.17, 0.07, 0.03], [0.12, -0.05, 0.16, 0.04, 0.022], [0.2, -0.075, 0.115, 0.0, 0.015], [0.28, -0.095, 0.05, -0.07, 0.009], [0.335, -0.105, -0.015, -0.11, 0.004]]), {
    side: [0.3, 1, 0], span: 9, chord: 8, color: 0x1f1712,
    colorFn: (c, { u, v, up }) => { if (!up) c.lerp(C(0x3a2a1f), 0.55); c.multiplyScalar(1 - 0.12 * smooth(0.5, 1, u)); if (up && hash(Math.floor(v * 11), Math.floor(u * 5)) > 0.8) c.lerp(C(0x35261b), 0.4); },
  });
  parts.push(...mirrored([fl]));
  // hind flippers, trailing behind (they can be turned forward when the animal is on land)
  const hind = fin(pfin([[0.012, 0, -0.33, -0.4, 0.016], [0.04, 0, -0.35, -0.462, 0.012], [0.08, 0, -0.372, -0.505, 0.007], [0.118, 0, -0.4, -0.5, 0.004]]), {
    side: [0, 1, 0], span: 7, chord: 7, color: 0x1f1712, colorFn: (c, { up }) => { if (!up) c.lerp(C(0x3a2a1f), 0.5); },
  });
  parts.push(...mirrored([hind]));
  return merged(parts);
}

// ===================================================== WALRUS =====================================================
const WALRUS = [
  [0.5, 0.006, 0.006, 0.006, -0.046], [0.492, 0.028, 0.024, 0.03, -0.047, 2.6], [0.475, 0.054, 0.04, 0.052, -0.044, 2.6], [0.448, 0.064, 0.052, 0.058, -0.037, 2.5],
  [0.41, 0.066, 0.063, 0.058, -0.022], [0.36, 0.078, 0.078, 0.07, -0.01], [0.29, 0.11, 0.108, 0.1, -0.002], [0.19, 0.162, 0.158, 0.148, 0],
  [0.07, 0.19, 0.186, 0.17, 0], [-0.05, 0.192, 0.186, 0.166, -0.002], [-0.17, 0.168, 0.162, 0.143, -0.004], [-0.27, 0.125, 0.12, 0.103, -0.002],
  [-0.35, 0.077, 0.07, 0.062, 0], [-0.41, 0.036, 0.03, 0.027, 0, 2.4],
];
export function walrusGeometry({ rings = 52, sides = 26 } = {}) {
  const T = surfaceTools(WALRUS), cinn = C(0x9f7660), back = C(0x84604b), pink = C(0xbd9380), dark = C(0x4f362a), scar = C(0xd4b4a2), bristle = C(0xe0c58f);
  const body = loft(WALRUS, {
    rings, sides, back: 0x84604b, belly: 0xbd9380,
    colorFn: (c, { x, y, z, s }) => {
      c.copy(back).lerp(cinn, smooth(0.9, 0.0, s) * 0.85).lerp(pink, smooth(0.0, -0.6, s) * 0.85);
      const fold = 0.5 + 0.5 * Math.sin((z * 1.0 + y * 1.5) * 95 + 4 * Math.sin(x * 40 + z * 23));
      c.lerp(dark, 0.42 * smooth(0.5, 1, fold) * smooth(-0.5, 0.5, s));                                  // skin folds
      c.lerp(dark, 0.6 * blotch(x, y, z, 0.1, 0.6, 2, 0.6, 0.2, 0.25));                               // mottled, weathered hide
      c.lerp(scar, 0.5 * blotch(x + 0.3, y, z, 0.09, 0.4, 8, 0.7, 0.18, 0.2));                         // pale scars and scrapes
      if (z > 0.425 && s < 0.55) c.lerp(bristle, 0.55 * smooth(0.425, 0.46, z));                        // the whisker pad
      c.multiplyScalar(0.94 + 0.1 * hash(z * 61, y * 43 + x * 17));
    },
  });
  const parts = [body];
  eyes(parts, T, 0.395, 0.45, 0.0075, 0.99, 0xb09a86);
  for (const sx of [1, -1]) {   // nostrils on top of the muzzle
    const p = T.surf(0.485, sx > 0 ? 1.1 : Math.PI - 1.1, 0.995); parts.push(blob(p, [0.004, 0.0025, 0.007], 0x24150f, { w: 5, h: 3 }));
  }
  skinLine(parts, T, [[0.482, -0.55], [0.46, -0.5], [0.43, -0.42], [0.4, -0.3]], 0.0025, 0x2f1c13, 0.996);
  // the moustache: a thick mat of stiff bristles on the broad muzzle pad
  const rows = [];
  for (let i = 0; i < 24; i++) { const j = i % 8, k = Math.floor(i / 8); rows.push([0.492 - j * 0.0085, -0.02 - 0.17 * k - 0.03 * (j % 2), 0.016 + 0.005 * ((j + k) % 3), -0.004 - 0.008 * k, 0.014 + 0.004 * ((j + 2 * k) % 3), 0.0016]); }
  whiskers(parts, T, [...rows, [0.455, -0.06, 0.022, -0.01, 0.015, 0.0016], [0.44, -0.16, 0.024, -0.016, 0.01, 0.0016], [0.427, -0.24, 0.02, -0.02, 0.007, 0.0016]], 0xe3cc9a, true);
  // two long ivory tusks growing down from the upper lip, slightly curved inward and forward
  for (const sx of [1, -1]) {
    parts.push(tube([[sx * 0.036, -0.075, 0.455, 0.0135], [sx * 0.037, -0.125, 0.452, 0.0125], [sx * 0.034, -0.18, 0.455, 0.0098], [sx * 0.028, -0.23, 0.466, 0.006], [sx * 0.022, -0.265, 0.48, 0.002]], { segs: 8, sides: 8, color: 0xe9e0c8,
      colorFn: (c, { v }) => { c.lerp(C(0xcfbf98), 0.45 * smooth(0.0, 0.35, 1 - v) * (1 - smooth(0.2, 0.35, v) * 0)); if (v < 0.2) c.lerp(C(0xa68d63), 0.5 * (1 - v / 0.2)); } }));
  }
  // squarish fore-flippers, broad with blunt rounded ends
  const fl = fin(pfin([[0.13, -0.1, 0.2, 0.08, 0.05], [0.19, -0.13, 0.195, 0.045, 0.036], [0.26, -0.155, 0.165, 0.01, 0.024], [0.31, -0.168, 0.12, -0.005, 0.014], [0.335, -0.172, 0.085, 0.0, 0.007]]), {
    side: [0.3, 1, 0], span: 8, chord: 8, color: 0x7a5440,
    colorFn: (c, { u, v, up }) => { c.lerp(up ? back : pink, up ? 0.4 : 0.55); if (up) c.lerp(dark, 0.2 * smooth(0.5, 1, v)); if (hash(Math.floor(v * 9), Math.floor(u * 5)) > 0.8) c.lerp(dark, 0.2); },
  });
  parts.push(...mirrored([fl]));
  const hind = fin(pfin([[0.02, -0.02, -0.27, -0.4, 0.032], [0.065, -0.02, -0.305, -0.465, 0.022], [0.11, -0.02, -0.325, -0.5, 0.014], [0.15, -0.02, -0.355, -0.49, 0.008], [0.168, -0.02, -0.385, -0.465, 0.004]]), {
    side: [0, 1, 0], span: 8, chord: 8, color: 0x7a5440, colorFn: (c, { up, v, u }) => { c.lerp(up ? back : pink, up ? 0.4 : 0.55); if (hash(Math.floor(v * 7), Math.floor(u * 4)) > 0.78) c.lerp(dark, 0.2); },
  });
  parts.push(...mirrored([hind]));
  return merged(parts);
}

export { surfaceTools, pfin, merged, mirrored, blotch, eyes };   // shared with the dugong model (src/models/dugong.js)
