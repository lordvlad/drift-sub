import * as THREE from 'three';
import { loft, fin, blob, mirrorX, merge, hash, smooth } from './kit.js';

/**
 * Penguins (see src/models/kit.js for the conventions; src/groups/penguins.js animates them): emperor, Adelie and gentoo penguin, and the grey chick.
 * Modelled in the SWIMMING pose, body length 1: bill tip at z = +0.5, tail and feet at z = -0.5, y up (dorsal), flippers spread along x and swept back.
 * The group stands a penguin up by pitching the whole body ~80 degrees (head up, tail down); a runtime shader (penguinMaterial in groups/penguins.js) does the rest from two
 * per-instance numbers: the flippers beat about the shoulder (aWing.x) and swing from the swimming pose into the hanging pose along the body (aWing.y, a 120 degree turn about
 * (1, 1, -1) through the shoulder, which also twists the flipper so its broad face looks sideways), and the feet (aFoot = 1 on their vertices) turn from trailing behind the tail
 * to flat on the ground under a standing body (aWing.z).
 * Only the flippers reach beyond |x| > PENGUIN_SHOULDER[id]; body, head, bill, tail and feet stay inside it.
 */

const C = (hex) => new THREE.Color(hex);
const noise = (c, a, b, amt = 0.05) => c.multiplyScalar(1 - amt * 0.5 + amt * hash(a, b));
const tag = (g, v) => { const n = g.attributes.position.count; g.setAttribute('aFoot', new THREE.BufferAttribute(new Float32Array(n).fill(v), 1)); return g; };
const build = (parts, feet) => { const g = merge([...parts.map((p) => tag(p, 0)), ...feet.map((p) => tag(p, 1))]); g.computeBoundingBox(); return g; };

/** x half width (model units) of everything but the flippers, plus a small margin; z of the flipper root (the pivot of the swing) */
export const PENGUIN_SHOULDER = { emperor: 0.19, adelie: 0.205, gentoo: 0.2, chick: 0.2 };
export const PENGUIN_PIVOT = { emperor: [0.12, -0.03], adelie: [0.12, -0.03], gentoo: [0.12, -0.03], chick: [0.1, -0.02] };   // [z, y]
/** z of the foot pivot (the turn of the feet is about the x axis through it) */
export const PENGUIN_FOOT = { emperor: [-0.43, -0.02], adelie: [-0.43, -0.02], gentoo: [-0.43, -0.02], chick: [-0.4, -0.02] };

/** flippers: rows [s (0 root .. 1 tip), leading-edge z, chord, y, thickness] from x = xs to H; the right one and its mirror */
function flippers({ xs, H, rows, top, under, edge }) {
  const st = rows.map(([s, le, ch, y, t]) => { const x = xs + (H - xs) * s; return { le: [x, y, le], te: [x, y, le - ch], t }; });
  const colorFn = (c, { u, v, up }) => {
    c.copy(up ? top : under);
    if (!up) c.lerp(edge, 0.9 * smooth(0.74, 0.94, u) + 0.9 * smooth(0.86, 1, v));   // dark rim and tip on the white underside
    noise(c, u * 23, v * 29, 0.04);
  };
  const f = fin(st, { side: [0, 1, 0], span: 6, chord: 5, color: top, colorFn });
  return [f, mirrorX(f)];
}

const eyes = (x, y, z, r, col = 0x0d0b0a) => [blob([x, y, z], [r, r, r], col, { w: 6, h: 4 }), blob([-x, y, z], [r, r, r], col, { w: 6, h: 4 })];

/** webbed feet, laid out behind the tail (swimming); the shader turns them flat under a standing body. Two flat blobs and a short stiff tail wedge. */
function feet(col) {
  const out = [];
  for (const sg of [1, -1]) out.push(blob([sg * 0.06, -0.03, -0.49], [0.043, 0.012, 0.07], col, { w: 6, h: 4 }));
  return out;
}
function tail(col, len, rows = 3) {
  const mk = (sg) => ([x, le, te, y, t]) => ({ le: [sg * x, y, le], te: [sg * x, y, te], t });
  const R = [[0, -0.42, -0.42 - len, -0.02, 0.02], [0.03, -0.42, -0.42 - len * 0.96, -0.02, 0.016], [0.06, -0.42, -0.42 - len * 0.7, -0.02, 0.01]];
  const st = [...R.slice(1).reverse().map(mk(-1)), ...R.map(mk(1))];
  return fin(st, { side: [0, 1, 0], span: Math.max(6, st.length), chord: 4, color: col });
}

/** a species: body sections, colours by (z, s = +1 dorsal .. -1 ventral, co = +1 on the +x side), head parts and bill */
function penguin(o) {
  const black = C(o.black), back = C(o.back), white = C(o.white);
  const body = loft(o.sections, {
    rings: 20, sides: 10, back: o.back, belly: o.white,
    colorFn: (c, i) => { o.paint(c, i, { black, back, white }); noise(c, i.z * 31, i.co * 19, 0.045); },
  });
  const parts = [body];
  parts.push(loft(o.bill.sections, { rings: 8, sides: 6, back: o.bill.back, belly: o.bill.belly, colorFn: o.bill.paint }));
  parts.push(...eyes(o.eye[0], o.eye[1], o.eye[2], o.eye[3]));
  if (o.decor) parts.push(...o.decor());
  parts.push(...flippers({ xs: 0.15, H: o.H, rows: o.flipper, top: C(o.flipTop), under: C(o.flipUnder), edge: C(o.flipEdge) }));
  parts.push(tail(C(o.back), o.tailLen));
  return build(parts, feet(C(o.feet)));
}

// ===================================================== EMPEROR PENGUIN =====================================================
export function emperorGeometry() {
  const yellow = C(0xf0a626), pale = C(0xf3e49a);
  return penguin({
    sections: [
      [0.405, 0.01, 0.01, 0.01], [0.392, 0.044, 0.048, 0.044], [0.362, 0.064, 0.068, 0.062], [0.322, 0.068, 0.072, 0.068], [0.275, 0.066, 0.068, 0.068],
      [0.215, 0.098, 0.1, 0.1], [0.12, 0.15, 0.152, 0.158], [0.0, 0.178, 0.18, 0.186], [-0.12, 0.172, 0.172, 0.18], [-0.24, 0.14, 0.14, 0.146], [-0.35, 0.09, 0.09, 0.088], [-0.43, 0.04, 0.04, 0.034], [-0.48, 0.01, 0.01, 0.008],
    ],
    black: 0x14161a, back: 0x20262e, white: 0xf5f3ec,
    paint: (c, { z, s, co }, { black, back, white }) => {
      c.copy(back).lerp(white, smooth(0.16, -0.1, s));                                       // dark back, white belly, the border runs along the flank
      c.lerp(pale, smooth(0.3, 0.18, z) * smooth(0.0, -0.5, s) * smooth(0.0, 0.2, z));       // the breast is pale yellow below the neck, white by the belly
      c.lerp(black, smooth(0.268, 0.3, z));                                                   // black head and throat
      const patch = smooth(0.22, 0.25, z) * smooth(0.3, 0.27, z) * smooth(0.2, 0.55, Math.abs(co)) * smooth(0.75, 0.3, Math.abs(s));
      c.lerp(yellow, patch);                                                                   // the orange-yellow ear patch on the side of the neck
    },
    bill: {
      sections: [[0.5, 0.003, 0.003, 0.003, -0.016], [0.485, 0.01, 0.012, 0.01, -0.012], [0.45, 0.02, 0.022, 0.02, -0.006], [0.415, 0.03, 0.03, 0.03, -0.002], [0.38, 0.036, 0.036, 0.036, 0]],
      back: 0x1d1c1f, belly: 0xe08a5e,
      paint: (c, { s }) => { c.set(0x1d1c1f).lerp(C(0xe58c5e), smooth(0.05, -0.5, s) * 0.95); },   // black bill with a pink-orange stripe along the lower mandible
    },
    eye: [0.052, 0.016, 0.338, 0.0085],
    H: 0.62, flipper: [[0, 0.17, 0.13, -0.02, 0.03], [0.25, 0.135, 0.11, -0.035, 0.022], [0.55, 0.07, 0.1, -0.045, 0.016], [0.85, -0.01, 0.07, -0.055, 0.012], [1, -0.1, 0.035, -0.06, 0.008]],
    flipTop: 0x1b2027, flipUnder: 0xf0eee8, flipEdge: 0x1b2027, feet: 0x1a1a1c, tailLen: 0.07,
  });
}

// ===================================================== ADELIE PENGUIN =====================================================
export function adelieGeometry() {
  const ring = 0xfafaf7;
  return penguin({
    sections: [
      [0.405, 0.01, 0.01, 0.01], [0.39, 0.05, 0.055, 0.05], [0.358, 0.072, 0.078, 0.07], [0.318, 0.078, 0.08, 0.078], [0.27, 0.085, 0.085, 0.088],
      [0.2, 0.12, 0.122, 0.124], [0.1, 0.17, 0.172, 0.178], [-0.02, 0.2, 0.2, 0.205], [-0.14, 0.188, 0.19, 0.194], [-0.25, 0.15, 0.15, 0.152], [-0.35, 0.095, 0.095, 0.09], [-0.43, 0.042, 0.04, 0.036], [-0.48, 0.01, 0.01, 0.008],
    ],
    black: 0x101114, back: 0x191b20, white: 0xf9f9f6,
    paint: (c, { z, s }, { black, back, white }) => {
      c.copy(back).lerp(white, smooth(0.14, -0.1, s));
      c.lerp(black, smooth(0.2, 0.24, z) * smooth(0.5, -0.2, s) + smooth(0.24, 0.28, z));      // the black of the head runs down the throat in a bib, the belly is brilliant white
    },
    bill: {
      sections: [[0.495, 0.004, 0.004, 0.004, -0.004], [0.48, 0.011, 0.012, 0.011, -0.003], [0.452, 0.022, 0.024, 0.02, -0.001], [0.42, 0.036, 0.04, 0.034, 0], [0.38, 0.046, 0.05, 0.044, 0]],
      back: 0x2a1c1a, belly: 0x2a1c1a,
      paint: (c, { t }) => { c.set(0x2c1a18).lerp(C(0x8c3a30), smooth(0.35, 0.7, t) * 0.5).lerp(C(0x101012), smooth(0.2, 0.0, t)); },   // dark red-brown, the base buried in feathers
    },
    eye: [0.066, 0.02, 0.336, 0.0105],
    decor: () => { const out = []; for (const sg of [1, -1]) out.push(blob([sg * 0.0625, 0.02, 0.336], [0.0185, 0.0205, 0.0215], ring, { w: 8, h: 5 })); return out; },   // the white eye ring
    H: 0.6, flipper: [[0, 0.17, 0.14, -0.02, 0.032], [0.25, 0.13, 0.12, -0.035, 0.024], [0.55, 0.065, 0.105, -0.045, 0.018], [0.85, -0.015, 0.075, -0.055, 0.012], [1, -0.1, 0.04, -0.06, 0.008]],
    flipTop: 0x181a1f, flipUnder: 0xf4f4f0, flipEdge: 0x181a1f, feet: 0xd9a190, tailLen: 0.09,
  });
}

// ===================================================== GENTOO PENGUIN =====================================================
export function gentooGeometry() {
  const patch = 0xf6f6f2, orange = C(0xf0662a);
  return penguin({
    sections: [
      [0.405, 0.01, 0.01, 0.01], [0.392, 0.046, 0.05, 0.046], [0.36, 0.066, 0.07, 0.064], [0.32, 0.07, 0.072, 0.07], [0.272, 0.074, 0.075, 0.076],
      [0.2, 0.112, 0.114, 0.116], [0.1, 0.162, 0.164, 0.17], [-0.02, 0.19, 0.19, 0.196], [-0.14, 0.18, 0.18, 0.186], [-0.25, 0.145, 0.145, 0.148], [-0.35, 0.092, 0.09, 0.088], [-0.43, 0.04, 0.04, 0.035], [-0.48, 0.01, 0.01, 0.008],
    ],
    black: 0x131418, back: 0x2a2e37, white: 0xf7f6f1,
    paint: (c, { z, s, co }, { black, back, white }) => {
      c.copy(back).lerp(white, smooth(0.16, -0.1, s));
      c.lerp(black, smooth(0.24, 0.28, z) * smooth(0.55, -0.2, s) + smooth(0.28, 0.31, z));    // a black hood
      c.lerp(C(patch), smooth(0.3, 0.33, z) * smooth(0.36, 0.33, z) * smooth(0.25, 0.7, s) * smooth(0.05, 0.4, Math.abs(co)));   // the white band over the eye, running across the crown
    },
    bill: {
      sections: [[0.5, 0.003, 0.003, 0.003, -0.006], [0.486, 0.01, 0.012, 0.01, -0.005], [0.452, 0.02, 0.024, 0.018, -0.002], [0.418, 0.03, 0.034, 0.028, 0], [0.382, 0.038, 0.042, 0.036, 0]],
      back: 0xf0662a, belly: 0xf0662a,
      paint: (c, { s, t }) => { c.copy(orange).lerp(C(0x2a1a14), smooth(0.35, 0.9, s) * smooth(0.7, 0.2, t) + smooth(0.06, 0.0, t) * 0.9); },   // orange-red with a dark ridge and tip
    },
    eye: [0.056, 0.02, 0.334, 0.009],
    H: 0.6, flipper: [[0, 0.17, 0.13, -0.02, 0.03], [0.25, 0.13, 0.11, -0.035, 0.022], [0.55, 0.065, 0.1, -0.045, 0.016], [0.85, -0.015, 0.07, -0.055, 0.012], [1, -0.1, 0.035, -0.06, 0.008]],
    flipTop: 0x23262d, flipUnder: 0xf2f1ec, flipEdge: 0x23262d, feet: 0xee7a28, tailLen: 0.11,
  });
}

// ===================================================== CHICK =====================================================
/** a downy grey chick (every species' chicks use it, tinted a little): round bundle, black mask with a pale face, stubby flippers, short black bill */
export function chickGeometry() {
  const down = C(0x8d8f94), pale = C(0xc9cbce), dark = C(0x2a2b2f);
  const body = loft([
    [0.42, 0.01, 0.01, 0.01], [0.4, 0.05, 0.055, 0.05], [0.365, 0.09, 0.095, 0.088], [0.31, 0.105, 0.108, 0.105], [0.25, 0.115, 0.118, 0.12], [0.16, 0.17, 0.172, 0.18],
    [0.03, 0.215, 0.215, 0.225], [-0.1, 0.22, 0.22, 0.23], [-0.24, 0.17, 0.17, 0.175], [-0.36, 0.09, 0.09, 0.085], [-0.43, 0.03, 0.03, 0.025], [-0.46, 0.008, 0.008, 0.006],
  ], {
    rings: 16, sides: 10, back: 0x8d8f94, belly: 0xc9cbce,
    colorFn: (c, { z, s, co }) => {
      c.copy(down).lerp(pale, smooth(0.2, -0.3, s) * 0.8);
      c.lerp(dark, smooth(0.3, 0.35, z) * smooth(-0.1, 0.5, s) + smooth(0.385, 0.4, z) * 0.6);       // dark crown
      c.lerp(C(0xe6e6e4), smooth(0.32, 0.36, z) * smooth(0.35, 0.2, z) * smooth(0.3, 0.65, Math.abs(co)));   // pale cheek patches
      noise(c, z * 33, co * 21, 0.1);
    },
  });
  const parts = [body, loft([[0.5, 0.004, 0.004, 0.004, -0.006], [0.482, 0.012, 0.014, 0.012, -0.004], [0.455, 0.024, 0.026, 0.022, -0.002], [0.42, 0.034, 0.036, 0.032, 0], [0.385, 0.036, 0.038, 0.034, 0]], { rings: 7, sides: 6, back: 0x1b1a1c, belly: 0x1b1a1c }),
    ...eyes(0.056, 0.03, 0.352, 0.012)];
  parts.push(...flippers({ xs: 0.15, H: 0.38, rows: [[0, 0.14, 0.12, -0.02, 0.04], [0.5, 0.08, 0.1, -0.04, 0.03], [1, -0.02, 0.05, -0.05, 0.016]], top: C(0x7b7d83), under: C(0xcfd0d2), edge: C(0x7b7d83) }));
  return build(parts, feet(0x2a2a2d));
}
