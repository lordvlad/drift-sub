import * as THREE from 'three';
import { loft, fin, blob, mirrorX, merge, hash, smooth } from './kit.js';

/**
 * Seabirds of the sea surface (see src/models/kit.js for the conventions): bill tip at z = +0.5, tail tip at z = -0.5, y up,
 * modelled in a gliding pose with the wings fully spread along x (real wingspan / length ratio of the species).
 * A runtime shader folds the wings of a resting bird by scaling |x| beyond BIRD_SHOULDER[id] toward the shoulder and flaps them by
 * displacing y growing with |x|, so ONLY the wings reach beyond that half width: body, head, bill, pouch, tail and feet stay inside it.
 */

const C = (hex) => new THREE.Color(hex);
const mix = (c, hex, a) => (a > 0 ? c.lerp(C(hex), a) : c);

/** x half width (model units) of everything but the wings, plus a small margin. */
export const BIRD_SHOULDER = { browngull: 0.095, laughinggull: 0.095, booby: 0.095, frigatebird: 0.068, albatross: 0.1, puffin: 0.138, pelican: 0.113 };

/** Right wing and its mirror. rows: [s (0 root .. 1 tip), leading-edge z, chord, y, thickness]; x runs from xs to H (the half span). */
function wings({ xs, H, rows, color, colorFn, span = 10, chord = 8 }) {
  const st = rows.map(([s, le, ch, y, t]) => { const x = xs + (H - xs) * s; return { le: [x, y, le], te: [x, y, le - ch], t }; });
  const w = fin(st, { side: [0, 1, 0], span, chord, color, colorFn });
  return [w, mirrorX(w)];
}

/** Flat tail from the right half rows [x, leZ, teZ, y, t], the first row on the centre line (x = 0); listed tip to tip. */
function tailFin({ rows, color, colorFn, span = 9, chord = 6 }) {
  const mk = (sg) => ([x, le, te, y, t]) => ({ le: [sg * x, y, le], te: [sg * x, y, te], t });
  const st = [...rows.slice(1).reverse().map(mk(-1)), ...rows.map(mk(1))];
  return fin(st, { side: [0, 1, 0], span: Math.max(span, st.length), chord, color, colorFn });
}

const eyes = (x, y, z, r, col = 0x15100c) => [blob([x, y, z], [r, r, r], col, { w: 6, h: 4 }), blob([-x, y, z], [r, r, r], col, { w: 6, h: 4 })];
const noise = (c, a, b, amt = 0.06) => c.multiplyScalar(1 - amt * 0.5 + amt * hash(a, b));
const build = (parts) => { const g = merge(parts); g.computeBoundingBox(); return g; };

// ===================================================== GULLS (brown-hooded, laughing) =====================================================
const GULL_BODY = [
  [0.402, 0.008, 0.008, 0.008, 0.005], [0.392, 0.03, 0.034, 0.03, 0.004], [0.36, 0.048, 0.052, 0.046, 0.004], [0.325, 0.056, 0.058, 0.05, 0.004],
  [0.28, 0.052, 0.055, 0.048, 0.003], [0.2, 0.07, 0.075, 0.066, 0], [0.08, 0.08, 0.088, 0.078, 0], [-0.05, 0.078, 0.084, 0.07, 0],
  [-0.15, 0.058, 0.06, 0.05, 0], [-0.24, 0.032, 0.03, 0.026, 0], [-0.3, 0.008, 0.008, 0.007, 0],
];

function gull({ H, hood, hoodZ, mantle, bill, billDroop, arcs }) {
  const white = C(0xf6f6f2), hoodC = C(hood), mantleC = C(mantle), black = C(0x16181c);
  const body = loft(GULL_BODY, {
    rings: 24, sides: 12, back: mantle, belly: 0xf6f6f2,
    colorFn: (c, { z, s, x }) => {
      c.copy(white).lerp(mantleC, smooth(0.1, 0.5, s) * smooth(-0.2, -0.12, z));
      c.lerp(hoodC, smooth(hoodZ - 0.03, hoodZ + 0.02, z));
      noise(c, z * 31, x * 17, 0.05);
    },
  });
  const parts = [body];
  parts.push(loft([[0.5, 0.003, 0.003, 0.003, -0.004 - billDroop], [0.486, 0.009, 0.009, 0.007, -0.006 - billDroop], [0.45, 0.016, 0.017, 0.013, -0.003], [0.41, 0.02, 0.022, 0.017, 0], [0.38, 0.022, 0.026, 0.02, 0.003]],
    { rings: 10, sides: 8, back: bill, belly: bill }));
  parts.push(...eyes(0.043, 0.014, 0.362, 0.011));
  if (arcs) for (const sg of [1, -1]) for (const dy of [0.014, -0.012]) parts.push(blob([sg * 0.043, 0.014 + dy, 0.362], [0.012, 0.003, 0.013], 0xf8f8f4, { w: 6, h: 4 }));
  const wcol = (c, { u, v, up }) => {
    if (up) { c.copy(mantleC); c.lerp(white, 0.9 * smooth(0.9, 0.97, u) * smooth(0.05, 0.3, v) + 0.6 * smooth(0.16, 0.04, u) * (1 - smooth(0.0, 0.5, v))); }
    else c.copy(white).lerp(mantleC, 0.18 * smooth(0.7, 1, u));
    c.lerp(black, smooth(0.8, 0.9, v + 0.12 * u));
    noise(c, u * 23, v * 29, 0.04);
  };
  parts.push(...wings({ xs: 0.065, H, color: mantle, colorFn: wcol, rows: [
    [0, 0.17, 0.3, 0.03, 0.035], [0.2, 0.18, 0.24, 0.08, 0.028], [0.4, 0.17, 0.17, 0.1, 0.02], [0.6, 0.12, 0.13, 0.085, 0.014], [0.8, 0.05, 0.09, 0.06, 0.01], [1, -0.04, 0.05, 0.03, 0.006],
  ] }));
  parts.push(tailFin({ color: 0xf6f6f2, colorFn: (c, { u }) => { c.copy(white).multiplyScalar(0.97 + 0.03 * u); },
    rows: [[0, -0.2, -0.49, 0.008, 0.014], [0.045, -0.22, -0.495, 0.008, 0.012], [0.09, -0.3, -0.47, 0.008, 0.008]] }));
  return build(parts);
}

export const browngullGeometry = () => gull({ H: 1.2, hood: 0x6a4630, hoodZ: 0.27, mantle: 0xb4bdc6, bill: 0xd23a2e, billDroop: 0, arcs: false });
export const laughinggullGeometry = () => gull({ H: 1.3, hood: 0x2a2c31, hoodZ: 0.285, mantle: 0x6a727c, bill: 0x8c2a26, billDroop: 0.008, arcs: true });

// ===================================================== BROWN BOOBY =====================================================
export function boobyGeometry() {
  const brown = C(0x654530), white = C(0xf6f4ee), dark = C(0x3c291d);
  const body = loft([
    [0.372, 0.008, 0.008, 0.008], [0.36, 0.03, 0.032, 0.03], [0.33, 0.046, 0.05, 0.045], [0.29, 0.05, 0.055, 0.048], [0.22, 0.068, 0.075, 0.068],
    [0.08, 0.08, 0.088, 0.08], [-0.08, 0.074, 0.08, 0.07], [-0.2, 0.05, 0.05, 0.045], [-0.3, 0.025, 0.024, 0.02], [-0.36, 0.006, 0.006, 0.005],
  ], {
    rings: 26, sides: 12, back: 0x654530, belly: 0xf6f4ee,
    colorFn: (c, { z, s, x }) => {
      const belly = smooth(0.0, -0.3, s) * smooth(0.2, 0.12, z) * smooth(-0.26, -0.16, z);   // sharp brown breast / white belly line
      c.copy(brown).lerp(white, belly);
      noise(c, z * 27, x * 19, 0.06);
    },
  });
  const parts = [body];
  parts.push(loft([[0.5, 0.004, 0.004, 0.004, -0.002], [0.49, 0.01, 0.01, 0.008, -0.003], [0.46, 0.017, 0.017, 0.014, -0.002], [0.41, 0.024, 0.024, 0.022, 0], [0.34, 0.03, 0.032, 0.028, 0.002]],
    { rings: 10, sides: 8, back: 0xe9d98a, belly: 0xe9d98a, colorFn: (c, { t }) => { mix(c, 0xa9c8d2, smooth(0.62, 0.85, t)); } }));
  parts.push(...eyes(0.04, 0.014, 0.332, 0.01, 0x201810));
  const wcol = (c, { u, v, up }) => {
    c.copy(brown);
    if (!up) c.lerp(white, 0.95 * smooth(0.05, 0.22, u) * smooth(0.85, 0.6, u) * smooth(0.9, 0.55, v) * smooth(0.0, 0.1, v));
    c.lerp(dark, 0.4 * smooth(0.5, 1, v));
    noise(c, u * 21, v * 25, 0.05);
  };
  parts.push(...wings({ xs: 0.065, H: 0.95, color: 0x654530, colorFn: wcol, rows: [
    [0, 0.12, 0.22, 0.03, 0.03], [0.25, 0.11, 0.17, 0.05, 0.022], [0.5, 0.08, 0.13, 0.06, 0.015], [0.75, 0.0, 0.09, 0.045, 0.01], [1, -0.17, 0.035, 0.02, 0.005],
  ] }));
  parts.push(tailFin({ color: 0x4a3222, colorFn: (c, { u }) => { c.copy(dark).lerp(brown, 0.4 * (1 - u)); },
    rows: [[0, -0.2, -0.495, 0.008, 0.014], [0.035, -0.22, -0.46, 0.008, 0.011], [0.09, -0.3, -0.36, 0.008, 0.007]] }));
  return build(parts);
}

// ===================================================== MAGNIFICENT FRIGATEBIRD =====================================================
export function frigatebirdGeometry() {
  const black = C(0x25272d), sheen = C(0x3a4a58);
  const body = loft([
    [0.352, 0.007, 0.007, 0.007], [0.34, 0.022, 0.024, 0.022], [0.31, 0.035, 0.04, 0.035], [0.27, 0.04, 0.046, 0.04], [0.2, 0.05, 0.055, 0.048],
    [0.05, 0.055, 0.06, 0.055], [-0.08, 0.045, 0.05, 0.045], [-0.18, 0.028, 0.03, 0.026], [-0.26, 0.008, 0.008, 0.007],
  ], { rings: 24, sides: 12, back: 0x25272d, belly: 0x25272d, colorFn: (c, { z, s, x }) => { c.copy(black).lerp(sheen, 0.25 * smooth(0.2, 0.9, s)); noise(c, z * 31, x * 23, 0.06); } });
  const parts = [body];
  parts.push(loft([[0.5, 0.003, 0.003, 0.003, -0.026], [0.494, 0.008, 0.008, 0.007, -0.016], [0.47, 0.011, 0.012, 0.01, -0.003], [0.42, 0.014, 0.016, 0.013, 0], [0.34, 0.02, 0.022, 0.018, 0.003]],
    { rings: 10, sides: 8, back: 0x9fb0bd, belly: 0x9fb0bd }));
  parts.push(blob([0, -0.032, 0.3], [0.03, 0.032, 0.06], 0xe2362c, { w: 10, h: 7 }));          // inflated red throat pouch
  parts.push(...eyes(0.03, 0.014, 0.328, 0.009));
  const wcol = (c, { u, v, up }) => { c.copy(black).lerp(sheen, up ? 0.3 * smooth(0.1, 0.8, v) : 0.05); c.lerp(C(0x4a4d55), 0.35 * smooth(0.55, 1, u)); noise(c, u * 21, v * 31, 0.05); };
  parts.push(...wings({ xs: 0.038, H: 1.15, color: 0x25272d, colorFn: wcol, span: 10, chord: 7, rows: [
    [0, 0.12, 0.2, 0.02, 0.028], [0.15, 0.15, 0.17, 0.06, 0.022], [0.33, 0.2, 0.14, 0.09, 0.018], [0.55, 0.1, 0.095, 0.07, 0.012], [0.8, -0.12, 0.06, 0.04, 0.008], [1, -0.36, 0.035, 0.02, 0.005],
  ] }));
  parts.push(tailFin({ color: 0x25272d, colorFn: (c, { u }) => { c.copy(black).lerp(C(0x3a3d44), 0.3 * u); }, span: 11, chord: 6,
    rows: [[0, -0.12, -0.3, 0.008, 0.012], [0.015, -0.12, -0.32, 0.008, 0.011], [0.03, -0.14, -0.38, 0.008, 0.009], [0.045, -0.2, -0.46, 0.008, 0.007], [0.055, -0.3, -0.5, 0.008, 0.005]] }));
  return build(parts);
}

// ===================================================== WANDERING ALBATROSS =====================================================
export function albatrossGeometry() {
  const white = C(0xf8f7f2), black = C(0x1a1b1f), grey = C(0xb9b6ae);
  const body = loft([
    [0.37, 0.01, 0.01, 0.01], [0.355, 0.04, 0.045, 0.04], [0.32, 0.058, 0.062, 0.055], [0.27, 0.06, 0.065, 0.058], [0.19, 0.078, 0.085, 0.075],
    [0.05, 0.088, 0.095, 0.085], [-0.1, 0.08, 0.085, 0.075], [-0.22, 0.055, 0.055, 0.048], [-0.31, 0.025, 0.025, 0.02], [-0.37, 0.006, 0.006, 0.005],
  ], { rings: 26, sides: 12, back: 0xf8f7f2, belly: 0xffffff, colorFn: (c, { z, s, x }) => { c.copy(white).lerp(grey, 0.14 * smooth(0.2, 0.9, s) * smooth(0.3, 0.1, z)); noise(c, z * 27, x * 19, 0.04); } });
  const parts = [body];
  parts.push(loft([[0.5, 0.004, 0.004, 0.004, -0.024], [0.494, 0.011, 0.012, 0.009, -0.016], [0.47, 0.019, 0.022, 0.016, -0.005], [0.42, 0.026, 0.03, 0.024, 0], [0.35, 0.033, 0.038, 0.03, 0.003]],
    { rings: 10, sides: 8, back: 0xeaa2a0, belly: 0xeaa2a0, colorFn: (c, { t }) => { mix(c, 0xf2d9c8, 0.7 * smooth(0.0, 0.2, t) * smooth(0.12, 0.0, t)); } }));
  parts.push(...eyes(0.047, 0.014, 0.335, 0.011));
  const wcol = (c, { u, v, up }) => {
    c.copy(white);
    c.lerp(grey, 0.18 * (up ? 1 : 0.3) * smooth(0.3, 0.9, v));
    c.lerp(black, smooth(0.78, 0.92, u) * smooth(0.25, 0.7, v) * (up ? 1 : 0.9) + smooth(0.85, 0.97, v));
    noise(c, u * 21, v * 25, 0.04);
  };
  parts.push(...wings({ xs: 0.07, H: 1.275, color: 0xf8f7f2, colorFn: wcol, span: 10, rows: [
    [0, 0.1, 0.22, 0.03, 0.03], [0.2, 0.09, 0.17, 0.04, 0.022], [0.5, 0.05, 0.11, 0.035, 0.014], [0.8, -0.02, 0.07, 0.02, 0.009], [1, -0.1, 0.035, 0.0, 0.005],
  ] }));
  parts.push(tailFin({ color: 0xf6f5f0, colorFn: (c, { u }) => { c.copy(white).lerp(C(0x4a4b4f), 0.55 * smooth(0.8, 1, u)); },
    rows: [[0, -0.2, -0.49, 0.008, 0.014], [0.045, -0.22, -0.495, 0.008, 0.012], [0.095, -0.3, -0.46, 0.008, 0.008]] }));
  return build(parts);
}

// ===================================================== ATLANTIC PUFFIN =====================================================
export function puffinGeometry() {
  const black = C(0x1f2126), white = C(0xf6f4ee), faceW = C(0xf2f1ec);
  const body = loft([
    [0.37, 0.01, 0.01, 0.01], [0.355, 0.05, 0.06, 0.055], [0.31, 0.085, 0.09, 0.08], [0.24, 0.1, 0.1, 0.095], [0.1, 0.125, 0.12, 0.11],
    [-0.05, 0.125, 0.12, 0.11], [-0.2, 0.09, 0.08, 0.075], [-0.31, 0.04, 0.035, 0.03], [-0.37, 0.006, 0.006, 0.005],
  ], {
    rings: 26, sides: 12, back: 0x1f2126, belly: 0xf6f4ee,
    colorFn: (c, { z, s, co }) => {
      c.copy(black).lerp(white, smooth(0.0, -0.25, s) * smooth(0.27, 0.2, z));        // white breast and belly, black collar behind the face
      c.lerp(faceW, smooth(0.28, 0.32, z) * smooth(0.5, 0.15, s));                                     // pale face, the black crown stays above it
      noise(c, z * 29, co * 17, 0.04);
    },
  });
  const parts = [body];
  const billCol = (c, { t, s }) => {
    c.set(0xe9501f);
    mix(c, 0x8f9aa0, smooth(0.78, 0.9, t));                       // grey-blue base plate
    mix(c, 0xf1c232, smooth(0.62, 0.75, t) * smooth(0.95, 0.8, t)); // yellow band
  };
  parts.push(loft([[0.5, 0.004, 0.004, 0.004], [0.488, 0.012, 0.02, 0.02], [0.45, 0.019, 0.04, 0.037], [0.4, 0.024, 0.05, 0.046], [0.345, 0.03, 0.056, 0.05]],
    { rings: 10, sides: 8, back: 0xe9501f, belly: 0xe9501f, colorFn: billCol }));
  parts.push(...eyes(0.058, 0.018, 0.328, 0.012, 0x15100c));
  parts.push(...[1, -1].map((sg) => blob([sg * 0.058, 0.018, 0.328 + 0.0], [0.013, 0.004, 0.02], 0xcf3a2a, { w: 6, h: 4 })));   // red eye ring
  const wcol = (c, { u, v, up }) => { if (up) c.copy(black); else c.copy(C(0x8b8f95)).lerp(black, 0.5 * smooth(0.6, 1, u)); noise(c, u * 21, v * 25, 0.05); };
  parts.push(...wings({ xs: 0.108, H: 0.9, color: 0x1f2126, colorFn: wcol, rows: [
    [0, 0.1, 0.2, 0.03, 0.035], [0.3, 0.1, 0.16, 0.045, 0.026], [0.6, 0.06, 0.11, 0.035, 0.018], [0.85, 0.0, 0.07, 0.025, 0.012], [1, -0.05, 0.045, 0.02, 0.008],
  ] }));
  parts.push(tailFin({ color: 0x1f2126, rows: [[0, -0.2, -0.495, 0.0, 0.016], [0.04, -0.2, -0.49, 0.0, 0.012], [0.075, -0.26, -0.44, 0.0, 0.008]] }));
  for (const sg of [1, -1]) parts.push(blob([sg * 0.035, -0.04, -0.4], [0.026, 0.007, 0.05], 0xf08a1c, { w: 6, h: 4 }));   // orange feet trailing behind
  return build(parts);
}

// ===================================================== BROWN PELICAN =====================================================
export function pelicanGeometry() {
  const white = C(0xf4f1e6), yellow = C(0xf1d668), chestnut = C(0x6b3a28), grey = C(0x9a9384), pale = C(0xb2aa99), dark = C(0x3a3229);
  const body = loft([
    [0.275, 0.008, 0.008, 0.008], [0.265, 0.03, 0.034, 0.03], [0.24, 0.045, 0.05, 0.042], [0.2, 0.048, 0.05, 0.042], [0.14, 0.044, 0.05, 0.044],
    [0.05, 0.07, 0.08, 0.07], [-0.05, 0.095, 0.105, 0.095], [-0.18, 0.1, 0.105, 0.09], [-0.3, 0.075, 0.08, 0.065], [-0.38, 0.04, 0.04, 0.03], [-0.43, 0.01, 0.01, 0.008],
  ], {
    rings: 26, sides: 12, back: 0x9a9384, belly: 0xb2aa99,
    colorFn: (c, { z, s, x }) => {
      c.copy(grey).lerp(pale, 0.5 * smooth(0.15, -0.3, s));
      c.lerp(chestnut, 0.9 * smooth(0.1, 0.45, s) * smooth(0.19, 0.14, z) * smooth(0.0, 0.07, z));    // dark hind neck
      c.lerp(white, smooth(0.15, 0.2, z));                                                              // white head and throat
      c.lerp(yellow, smooth(0.2, 0.24, z) * smooth(0.4, 0.7, s));                                      // yellow crown
      noise(c, z * 27, x * 19, 0.05);
    },
  });
  const parts = [body];
  parts.push(loft([[0.5, 0.005, 0.005, 0.005, -0.012], [0.49, 0.016, 0.014, 0.012, -0.014], [0.44, 0.028, 0.018, 0.016, 0], [0.36, 0.036, 0.022, 0.016, 0.002], [0.28, 0.042, 0.03, 0.022, 0.004], [0.22, 0.046, 0.038, 0.03, 0.004]],
    { rings: 12, sides: 8, back: 0xa8a090, belly: 0xa8a090, colorFn: (c, { t }) => { mix(c, 0xd8a47c, smooth(0.12, 0.0, t)); } }));
  parts.push(loft([[0.47, 0.012, 0.004, 0.01, -0.02], [0.4, 0.034, 0.004, 0.034, -0.026], [0.32, 0.044, 0.006, 0.05, -0.032], [0.24, 0.046, 0.01, 0.054, -0.026], [0.2, 0.04, 0.01, 0.044, -0.01]],
    { rings: 10, sides: 8, back: 0xc2a672, belly: 0xb69a68 }));
  parts.push(...eyes(0.04, 0.017, 0.245, 0.01, 0x201810));
  const wcol = (c, { u, v, up }) => {
    c.copy(up ? grey : pale).lerp(dark, smooth(0.42, 0.62, u) * (up ? 0.95 : 0.8));
    c.lerp(dark, 0.9 * smooth(0.82, 0.95, v));
    noise(c, u * 21, v * 27, 0.05);
  };
  parts.push(...wings({ xs: 0.083, H: 0.95, color: 0x9a9384, colorFn: wcol, chord: 7, rows: [
    [0, 0.12, 0.32, 0.04, 0.04], [0.2, 0.13, 0.27, 0.08, 0.032], [0.45, 0.11, 0.2, 0.09, 0.024], [0.7, 0.06, 0.15, 0.07, 0.016], [0.9, 0.0, 0.11, 0.05, 0.01], [1, -0.04, 0.06, 0.04, 0.006],
  ] }));
  parts.push(tailFin({ color: 0x6f675a, colorFn: (c, { u }) => { c.copy(grey).lerp(dark, 0.5 * u); },
    rows: [[0, -0.28, -0.49, 0.008, 0.016], [0.05, -0.28, -0.495, 0.008, 0.013], [0.105, -0.34, -0.45, 0.008, 0.009]] }));
  return build(parts);
}
