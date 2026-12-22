import * as THREE from 'three';
import { loft, fin, tube, blob, mirrorX, merge, hash, smooth, resample } from './kit.js';

/**
 * Fish of the mangrove coast (src/groups/mangrove-fish.js). Conventions of src/models/kit.js: nose +z, body length 1 (nose +0.5, tail root -0.45, the tail fins reach further), y up, x = left / right, vertex colours.
 * The lemon shark pup is `sharkGeometry('lemon')` (src/models/shark.js).
 *   archerfishGeometry()   banded archerfish: silver, five black saddles, upturned mouth, dorsal and anal fin far back (school member, ~700 triangles)
 *   fryGeometry()          mangrove fry: a tiny slender silver fish with a dark lateral stripe and a yellow tail (school member, ~250 triangles)
 *   tarponGeometry()       Atlantic tarpon: deep silver body with big scales, upturned mouth, the last dorsal ray drawn out into a long thread (a single, ~4000 triangles)
 */

const C = (hex) => new THREE.Color(hex);
const TAU = Math.PI * 2;
const tip = (c, v, a, b, col, amt = 1) => c.lerp(col, amt * smooth(a, b, v));

/** Analytic body surface (same spline as the loft) so eyes, mouth lines and gill covers sit exactly on the skin. */
function surfaceTools(sections) {
  const dense = resample(sections.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 0, s[5] ?? 2]), 400);
  const rowAt = (z) => { let b = 0, d = 9; for (let i = 0; i < dense.length; i++) { const e = Math.abs(dense[i][0] - z); if (e < d) { d = e; b = i; } } return dense[b]; };
  const surf = (z, a, k = 1) => {
    const [, w, top, bot, yo, p] = rowAt(z), e = 2 / Math.max(0.5, p), co = Math.cos(a), si = Math.sin(a);
    return [Math.sign(co) * Math.pow(Math.abs(co), e) * w * k, Math.sign(si) * Math.pow(Math.abs(si), e) * (si >= 0 ? top : bot) * k + yo, z];
  };
  return { rowAt, surf, top: (z) => { const r = rowAt(z); return r[4] + r[2]; }, bot: (z) => { const r = rowAt(z); return r[4] - r[3]; } };
}
/** Vertical fin in the x = 0 plane from rows [y, leZ, teZ, t] (root -> tip). */
const vfin = (rows, dy = 0, dz = 0) => rows.map(([y, le, te, t]) => ({ le: [0, y + dy, le + dz], te: [0, y + dy, te + dz], t }));
/** Paired fin (right side) from rows [x, y, leZ, teZ, t]. */
const pfin = (rows) => rows.map(([x, y, le, te, t]) => ({ le: [x, y, le], te: [x, y, te], t }));
/** Forked caudal fin centred on y = dy: z0 = root, half = half span, sweep = how far the tips trail behind, c0 / cT = chord at the centre / tips. */
function forked({ z0, half, sweep, c0, cT, t0 = 0.01, tT = 0.003, n = 9, dy = 0, pow = 1.6 }) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = -1 + (2 * i) / (n - 1), a = Math.abs(s), le = z0 - sweep * Math.pow(a, pow), ch = c0 + (cT - c0) * a;
    out.push({ le: [0, dy + s * half, le], te: [0, dy + s * half, le - ch], t: t0 + (tT - t0) * a });
  }
  return out;
}
/** eyes: iris ball with a black pupil (lite: one flat dark ball), on the skin at (z, angle a) */
function eyes(parts, T, z, a, r, iris, lite = false, k = 0.985) {
  for (const sx of [1, -1]) {
    const [ex, ey, ez] = T.surf(z, sx > 0 ? a : Math.PI - a, k), out = sx * r * 0.28;
    if (lite) { parts.push(blob([ex + out * 0.6, ey, ez], [r * 0.5, r, r], 0x0b0d0e, { w: 5, h: 3 })); continue; }
    parts.push(blob([ex + out * 0.5, ey, ez], [r * 0.5, r * 1.05, r * 1.05], iris, { w: 9, h: 6 }));
    parts.push(blob([ex + out * 1.2, ey, ez], [r * 0.4, r * 0.62, r * 0.62], 0x060708, { w: 8, h: 5 }));
  }
}
/** a thin dark line along the skin: points [z, angle] on the +x side, mirrored to -x (joined across the front if `across`) */
function skinLine(parts, T, pts, r, color, k = 0.996, across = false, sides = 4) {
  const R = pts.map(([z, a]) => { const p = T.surf(z, a, k); return [p[0], p[1], p[2], r]; });
  const L = pts.map(([z, a]) => { const p = T.surf(z, Math.PI - a, k); return [p[0], p[1], p[2], r]; });
  if (across) parts.push(tube([...L.slice().reverse(), ...R], { segs: pts.length * 2 - 1, sides, color }));
  else parts.push(tube(R, { segs: pts.length, sides, color }), tube(L, { segs: pts.length, sides, color }));
}
const merged = (parts) => { const g = merge(parts); g.computeBoundingBox(); return g; };

// ===================================================== BANDED ARCHERFISH (school member) =====================================================
const ARCHER = [
  [0.5, 0.004, 0.006, 0.006, -0.012], [0.48, 0.02, 0.022, 0.028, -0.014], [0.44, 0.04, 0.05, 0.05, -0.012], [0.36, 0.056, 0.09, 0.095, -0.005],
  [0.22, 0.063, 0.126, 0.126, 0], [0.05, 0.063, 0.136, 0.13, 0], [-0.12, 0.052, 0.116, 0.108, 0], [-0.27, 0.036, 0.076, 0.07, 0],
  [-0.37, 0.022, 0.045, 0.043, 0], [-0.43, 0.014, 0.03, 0.03, 0, 2.5],
];
export function archerfishGeometry({ rings = 28, sides = 12 } = {}) {
  const T = surfaceTools(ARCHER), black = C(0x0c0d0f), olive = C(0x8f8f6a), silver = C(0xe9ede9), gold = C(0xd8c66a);
  const bands = [0.27, 0.12, -0.03, -0.16, -0.28];   // five black saddles from the back down over the upper flank, leaning forward
  const body = loft(ARCHER, {
    rings, sides, back: 0x77775a, belly: 0xf1f2ec,
    colorFn: (c, { z, s }) => {
      c.lerp(olive, 0.28 * smooth(0.25, 0.85, s)); c.lerp(silver, 0.55 * smooth(0.3, -0.4, s));
      let b = 0; for (const zb of bands) b = Math.max(b, 1 - smooth(0.028, 0.04, Math.abs(z - zb - 0.03 * (s - 0.3))));
      c.lerp(black, 0.97 * b * smooth(-0.3, 0.05, s));
      c.multiplyScalar(0.97 + 0.05 * hash(z * 41, s * 7));
    },
  });
  const parts = [body];
  eyes(parts, T, 0.385, 0.34, 0.026, 0xc9b24a, true);
  parts.push(blob([0, -0.016, 0.488], [0.013, 0.01, 0.018], 0xcfd0bd, { w: 6, h: 4 }));   // the lower jaw sticks out in front of the upper one: the mouth points up
  const fy = (col, edge) => (c, { u, v }) => { c.copy(col); tip(c, u, 0.78, 1, edge, 0.7); };
  const dsf = C(0x9a9560), dk = C(0x1c1c18);
  parts.push(fin(vfin([[0.125, -0.12, -0.2, 0.008], [0.15, -0.14, -0.2, 0.006], [0.17, -0.16, -0.215, 0.004]]), { side: [1, 0, 0], span: 3, chord: 3, color: 0x9a9560, colorFn: fy(dsf, dk) }));       // dorsal, far back
  parts.push(fin(vfin([[-0.115, -0.1, -0.2, 0.008], [-0.15, -0.135, -0.205, 0.006], [-0.17, -0.16, -0.22, 0.004]]), { side: [1, 0, 0], span: 3, chord: 3, color: 0x9a9560, colorFn: fy(dsf, dk) })); // anal
  parts.push(fin(forked({ z0: -0.42, half: 0.11, sweep: 0.05, c0: 0.07, cT: 0.1, n: 5, pow: 1.3 }), { side: [1, 0, 0], span: 5, chord: 3, color: 0xbfb865, colorFn: (c, { u }) => tip(c, u, 0.8, 1, dk, 0.65) }));
  const pec = fin(pfin([[0.058, -0.03, 0.27, 0.22, 0.004], [0.07, -0.04, 0.265, 0.17, 0.003], [0.082, -0.05, 0.26, 0.15, 0.002]]), { side: [0.2, 1, 0], span: 3, chord: 3, color: 0x9ea48a });
  parts.push(pec, mirrorX(pec));
  return merged(parts);
}

// ===================================================== MANGROVE FRY (school member, tiny) =====================================================
const FRY = [
  [0.5, 0.004, 0.006, 0.006, 0], [0.46, 0.02, 0.03, 0.03, 0], [0.36, 0.038, 0.06, 0.06, 0], [0.2, 0.045, 0.072, 0.07, 0],
  [0, 0.04, 0.068, 0.064, 0], [-0.2, 0.03, 0.05, 0.046, 0], [-0.35, 0.018, 0.03, 0.028, 0], [-0.43, 0.011, 0.02, 0.019, 0, 2.5],
];
export function fryGeometry({ rings = 9, sides = 6 } = {}) {
  const T = surfaceTools(FRY), stripe = C(0x2b3a3c), glass = C(0xdde9e8), back = C(0x8fa59d);
  const body = loft(FRY, {
    rings, sides, back: 0x8fa59d, belly: 0xf4f7f4,
    colorFn: (c, { z, s }) => {
      c.lerp(back, 0.55 * smooth(0.3, 0.9, s)); c.lerp(glass, 0.4 * smooth(0.1, -0.6, s));
      c.lerp(stripe, 0.8 * (1 - smooth(0.12, 0.3, Math.abs(s - 0.05))) * smooth(0.4, 0.28, z) * smooth(-0.42, -0.3, z));   // dark lateral stripe from the eye to the tail stock
      if (z < -0.28) c.lerp(C(0xf2d24a), 0.7 * smooth(-0.28, -0.4, z));                                                      // yellow tail stock
    },
  });
  const parts = [body];
  eyes(parts, T, 0.4, 0.3, 0.02, 0, true);
  parts.push(fin(forked({ z0: -0.42, half: 0.1, sweep: 0.06, c0: 0.06, cT: 0.1, n: 5, pow: 1.3 }), { side: [1, 0, 0], span: 5, chord: 2, color: 0xf0cf46 }));
  parts.push(fin(vfin([[0.07, 0.05, -0.04, 0.005], [0.1, 0.03, -0.045, 0.003]]), { side: [1, 0, 0], span: 2, chord: 2, color: 0xcfe0dc }));
  parts.push(fin(vfin([[-0.065, -0.1, -0.2, 0.005], [-0.095, -0.12, -0.21, 0.003]]), { side: [1, 0, 0], span: 2, chord: 2, color: 0xf0e08a }));
  return merged(parts);
}

// ===================================================== ATLANTIC TARPON (single) =====================================================
const TARPON = [
  [0.5, 0.012, 0.016, 0.014, -0.035], [0.485, 0.03, 0.04, 0.036, -0.035], [0.45, 0.054, 0.075, 0.07, -0.025], [0.38, 0.075, 0.115, 0.11, -0.01],
  [0.28, 0.088, 0.15, 0.15, 0], [0.12, 0.094, 0.165, 0.165, 0.002], [-0.05, 0.088, 0.162, 0.155, 0.002], [-0.2, 0.07, 0.13, 0.12, 0.002],
  [-0.33, 0.046, 0.082, 0.075, 0.002], [-0.42, 0.028, 0.046, 0.044, 0.002], [-0.47, 0.02, 0.028, 0.028, 0.002, 2.5],
];
export function tarponGeometry({ rings = 52, sides = 28 } = {}) {
  const T = surfaceTools(TARPON), steel = C(0x3d5f72), silver = C(0xeef3f4), white = C(0xf7f9f7), rim = C(0x6c838c);
  const body = loft(TARPON, {
    rings, sides, back: 0x24404f, belly: 0xf4f6f4,
    colorFn: (c, { z, t, s, co }) => {
      c.lerp(steel, 0.55 * smooth(0.25, 0.8, s));                  // the dark blue-green back
      c.lerp(silver, 0.92 * smooth(0.6, 0.0, s) * smooth(-0.8, -0.15, s) + 0.4 * smooth(0.0, -0.5, s));   // a mirror flank
      c.lerp(white, 0.5 * smooth(-0.45, -0.9, s));
      // the huge scales: two rings and two columns of vertices per scale in brick rows, the rim a little darker than the middle
      const ring = Math.round(t * (rings - 1)), side = Math.round((Math.atan2(s, co) / TAU + 1) * sides) + (ring >> 1 & 1), k = smooth(0.46, 0.36, z) * smooth(-0.42, -0.3, z);
      const edge = (ring & 1) === 0 || (side & 1) === 0;
      if (edge) c.lerp(rim, 0.22 * k * smooth(-0.7, 0.2, s)); else c.multiplyScalar(1 + 0.05 * k);
      if (z > 0.36) c.lerp(C(0x9aa7a8), 0.3 * smooth(0.36, 0.45, z) * smooth(0.5, 0.1, s));   // the bony head plates are duller
      c.multiplyScalar(0.97 + 0.05 * hash(z * 37, s * 9));
    },
  });
  const parts = [body];
  eyes(parts, T, 0.385, 0.2, 0.031, 0xd4d8c4, false, 0.97);   // a big, pale eye
  // the mouth: a steep slit, the lower jaw juts up in front of the snout (the "upturned" tarpon mouth)
  parts.push(tube([[0, -0.085, 0.385, 0.022], [0, -0.07, 0.445, 0.02], [0, -0.04, 0.505, 0.016], [0, -0.005, 0.54, 0.0105]], { segs: 8, sides: 8, color: 0xd0d8d8 }));   // the lower jaw
  skinLine(parts, T, [[0.36, -0.15], [0.43, -0.2], [0.488, -0.28]], 0.0034, 0x1f2426, 0.998, true, 5);
  skinLine(parts, T, [[0.33, 0.6], [0.345, 0.2], [0.35, -0.3], [0.34, -0.7]], 0.0026, 0x445359, 0.998);   // the gill cover
  const dark = C(0x20323b), blue = C(0x3f6477);
  // one dorsal fin on the middle of the back, short and triangular; its last ray is drawn out into a long thread that trails over the tail
  parts.push(fin(vfin([[0.145, 0.04, -0.075, 0.012], [0.18, 0.01, -0.08, 0.009], [0.22, -0.02, -0.085, 0.007], [0.255, -0.052, -0.093, 0.005], [0.275, -0.075, -0.099, 0.003]]), {
    side: [1, 0, 0], span: 6, chord: 4, color: 0x4a6b7a, colorFn: (c, { u, v }) => { c.lerp(blue, 0.3 * v); tip(c, u, 0.7, 1, dark, 0.5); },
  }));
  parts.push(tube([[0, 0.155, -0.079, 0.0045], [0, 0.225, -0.135, 0.0034], [0, 0.265, -0.215, 0.0028], [0, 0.25, -0.31, 0.0022], [0, 0.225, -0.4, 0.0016], [0, 0.2, -0.47, 0.001]], { segs: 12, sides: 4, color: 0x2c4654 }));
  parts.push(fin(vfin([[-0.115, -0.17, -0.27, 0.008], [-0.15, -0.185, -0.27, 0.006], [-0.185, -0.2, -0.275, 0.005], [-0.21, -0.215, -0.28, 0.003]]), { side: [1, 0, 0], span: 5, chord: 4, color: 0xb9c4c6, colorFn: (c, { u }) => tip(c, u, 0.7, 1, C(0x46585d), 0.5) }));   // anal fin
  parts.push(fin(forked({ z0: -0.455, half: 0.22, sweep: 0.15, c0: 0.06, cT: 0.17, n: 9, pow: 1.25 }), { side: [1, 0, 0], span: 9, chord: 4, color: 0x7f949c, colorFn: (c, { u }) => { tip(c, u, 0.45, 1, dark, 0.7); } }));
  const pec = fin(pfin([[0.074, -0.075, 0.29, 0.21, 0.007], [0.1, -0.105, 0.28, 0.16, 0.005], [0.13, -0.14, 0.265, 0.125, 0.004]]), { side: [0.3, 1, 0], span: 4, chord: 4, color: 0xaebdc0, colorFn: (c, { u }) => tip(c, u, 0.6, 1, C(0x46585d), 0.4) });
  parts.push(pec, mirrorX(pec));
  const pel = fin(pfin([[0.03, -0.155, 0.03, -0.02, 0.005], [0.05, -0.185, 0.01, -0.07, 0.003]]), { side: [0.9, 0.4, 0], span: 3, chord: 3, color: 0xdfe5e5 });
  parts.push(pel, mirrorX(pel));
  return merged(parts);
}
