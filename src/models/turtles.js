import * as THREE from 'three';
import { loft, fin, tube, blob, mirrorX, merge, hash, smooth, resample } from './kit.js';

/**
 * Green sea turtle (Chelonia mydas), see src/groups/turtles.js. Conventions of src/models/kit.js: nose +z, length ~1 (head tip +0.47, carapace -0.405 .. +0.30, flippers reach x +-0.64), y up,
 * vertex colours. A broad, smooth, heart-shaped carapace (no keel, no serrated rim) in olive and brown with radiating dark streaks, a small rounded head with a blunt beak, big paddle front flippers
 * (the 'flap' creature material beats them), short hind flippers. About 5000 triangles.
 */

const C = (hex) => new THREE.Color(hex);

/** Analytic surface of a loft (same spline) for placing eyes and mouth lines exactly on the skin. */
function surfaceTools(sections) {
  const dense = resample(sections.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 0, s[5] ?? 2]), 400);
  const rowAt = (z) => { let b = 0, d = 9; for (let i = 0; i < dense.length; i++) { const e = Math.abs(dense[i][0] - z); if (e < d) { d = e; b = i; } } return dense[b]; };
  const surf = (z, a, k = 1) => {
    const [, w, top, bot, yo, p] = rowAt(z), e = 2 / Math.max(0.5, p), co = Math.cos(a), si = Math.sin(a);
    return [Math.sign(co) * Math.pow(Math.abs(co), e) * w * k, Math.sign(si) * Math.pow(Math.abs(si), e) * (si >= 0 ? top : bot) * k + yo, z];
  };
  return { rowAt, surf };
}
/** Paired fin (right side) from rows [x, y, leZ, teZ, t]. */
const pfin = (rows) => rows.map(([x, y, le, te, t]) => ({ le: [x, y, le], te: [x, y, te], t }));
const tip = (c, v, a, b, col, amt = 1) => c.lerp(col, amt * smooth(a, b, v));

const SHELL = [
  [0.3, 0.05, 0.026, 0.014, 0, 2.2], [0.27, 0.15, 0.066, 0.03, 0.002, 2.3], [0.2, 0.245, 0.102, 0.04, 0.004, 2.4], [0.1, 0.285, 0.12, 0.046, 0.006, 2.5],
  [0.0, 0.285, 0.126, 0.048, 0.006, 2.5], [-0.1, 0.255, 0.118, 0.046, 0.005, 2.5], [-0.2, 0.2, 0.098, 0.04, 0.004, 2.4], [-0.3, 0.125, 0.07, 0.03, 0.003, 2.3],
  [-0.37, 0.06, 0.036, 0.018, 0.002, 2.2], [-0.405, 0.012, 0.012, 0.008, 0.001, 2.2],
];
const HEAD = [
  [0.47, 0.006, 0.008, 0.007, -0.012], [0.46, 0.028, 0.025, 0.019, -0.012], [0.44, 0.045, 0.038, 0.032, -0.01], [0.41, 0.056, 0.047, 0.042, -0.008],
  [0.37, 0.06, 0.052, 0.047, -0.006], [0.32, 0.058, 0.052, 0.05, -0.005], [0.27, 0.055, 0.05, 0.05, -0.004], [0.22, 0.05, 0.05, 0.05, -0.004],
];

export function greenTurtleGeometry({ rings = 56, sides = 40 } = {}) {
  const S = surfaceTools(SHELL), H = surfaceTools(HEAD);
  const olive = C(0x5a5a28), brown = C(0x4a3318), dark = C(0x241a0b), cream = C(0xe3d49a), amber = C(0x8a7a3c), pale = C(0xa89a58), cdark = C(0x2a1e0d);
  const shell = loft(SHELL, {
    rings, sides, back: 0x5a5a28, belly: 0xe3d49a,
    colorFn: (c, { z, x, s }) => {
      if (s < 0.08) { c.copy(cream).lerp(C(0xc2b075), 0.3 * hash(z * 20, x * 20)); return; }                           // plastron: cream yellow
      const th = Math.atan2(x, z + 0.1), wob = 2.4 * Math.sin(z * 13 + th * 2) + 1.6 * Math.sin(th * 5 + 1);
      const streak = 0.5 + 0.5 * Math.sin(th * 34 + z * 6 + wob);                                                        // dark streaks radiating from the front of the back
      const mott = hash(Math.floor(z * 26), Math.floor(th * 9));
      c.copy(olive).lerp(brown, 0.55 * smooth(0.2, 0.9, mott));
      c.lerp(cdark, 0.62 * smooth(0.5, 0.92, streak) * smooth(0.1, 0.55, s));
      c.lerp(amber, 0.3 * smooth(0.45, 0.1, streak) * smooth(0.0, 0.6, s));
      const seam = Math.max(smooth(0.47, 0.5, Math.abs(((z + 0.42) * 6.6) % 1 - 0.5)), smooth(0.02, 0.0, Math.abs(x)) * 0.8);   // scute seams, soft: the shell is smooth
      c.lerp(dark, 0.4 * seam * smooth(0.25, 0.7, s));
      c.lerp(pale, 0.4 * smooth(0.2, 0.04, s));                                                                          // lighter rim of the shell
      c.multiplyScalar(0.95 + 0.1 * hash(z * 33, x * 33));
    },
  });
  const head = loft(HEAD, {
    rings: 20, sides: 16, back: 0x4a3a1c, belly: 0xd6c486,
    colorFn: (c, { z, s, co }) => {
      c.lerp(C(0x7a6430), 0.35 * smooth(0.2, 0.8, s));
      const cell = hash(Math.floor(z * 46), Math.floor(co * 7 + s * 7 + 9));
      if (cell > 0.72) c.lerp(C(0xc9b25a), 0.55);                                                                        // scales edged in yellow
      if (cell < 0.14) c.lerp(dark, 0.4);
      if (s < -0.25) c.lerp(cream, 0.75);
    },
  });
  const parts = [shell, head];
  for (const sx of [1, -1]) {
    const [ex, ey, ez] = H.surf(0.395, sx > 0 ? 0.3 : Math.PI - 0.3, 0.99);
    parts.push(blob([ex, ey, ez], [0.005, 0.012, 0.012], 0x15100a, { w: 8, h: 5 }), blob([ex + sx * 0.002, ey, ez + 0.001], [0.0035, 0.008, 0.008], 0x040302, { w: 6, h: 4 }));
    const nz = H.surf(0.46, sx > 0 ? 1.15 : Math.PI - 1.15, 1); parts.push(blob(nz, [0.0025, 0.0025, 0.003], 0x15100a, { w: 4, h: 3 }));   // small nostril
    const line = [[0.465, -0.2], [0.44, -0.2], [0.41, -0.16], [0.38, -0.08], [0.355, 0.0]].map(([z, a]) => { const p = H.surf(z, sx > 0 ? a : Math.PI - a, 0.998); return [p[0], p[1], p[2], 0.0036]; });
    parts.push(tube(line, { segs: 6, sides: 4, color: 0x20160a }));                                                       // the straight, unhooked gape
  }
  const front = fin(pfin([[0.2, -0.012, 0.21, 0.04, 0.034], [0.3, -0.02, 0.22, -0.02, 0.028], [0.4, -0.03, 0.18, -0.08, 0.02], [0.5, -0.04, 0.1, -0.13, 0.013], [0.58, -0.05, 0.0, -0.16, 0.008], [0.635, -0.058, -0.09, -0.18, 0.005]]), {
    side: [0, 1, 0], span: 10, chord: 8, color: 0x4d3c1d,
    colorFn: (c, { u, v, up }) => {
      if (!up) { c.copy(cream).lerp(C(0xb7a56a), 0.35); return; }
      c.copy(olive).lerp(brown, 0.5 * smooth(0, 0.7, v));
      const cell = hash(Math.floor(u * 8), Math.floor(v * 11));
      if (cell > 0.74) c.lerp(dark, 0.35);
      c.lerp(C(0xcdb86a), 0.55 * smooth(0.14, 0.0, u));                                                                  // pale leading edge
      tip(c, v, 0.85, 1, C(0x2c2110), 0.4);
    },
  });
  parts.push(front, mirrorX(front));
  const claw = blob([0.585, -0.05, -0.012], [0.006, 0.005, 0.014], 0xd9c78a, { w: 5, h: 4 });                           // the single claw at the front of each flipper
  parts.push(claw, mirrorX(claw));
  const hind = fin(pfin([[0.1, -0.012, -0.26, -0.36, 0.022], [0.17, -0.02, -0.28, -0.4, 0.016], [0.24, -0.03, -0.32, -0.44, 0.009], [0.28, -0.038, -0.37, -0.46, 0.005]]), {
    side: [0, 1, 0], span: 6, chord: 5, color: 0x4d3c1d,
    colorFn: (c, { up }) => { if (!up) c.copy(cream).lerp(C(0xb7a56a), 0.35); else c.copy(olive).lerp(brown, 0.45); },
  });
  parts.push(hind, mirrorX(hind));
  parts.push(tube([[0, 0.0, -0.39, 0.015], [0, -0.004, -0.43, 0.009], [0, -0.008, -0.455, 0.003]], { segs: 4, sides: 5, color: 0x4a3a1c }));
  const g = merge(parts); g.computeBoundingBox();
  return g;
}
