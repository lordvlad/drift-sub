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
/** the parts merged, then the feet marked: kit.merge keeps only position, normal and colour, so aFoot (1 on the foot vertices, which the shader turns flat under a standing body) is set on the merged geometry */
const build = (parts, feet) => {
  const counts = [...parts, ...feet].map((p) => p.attributes.position.count), g = merge([...parts, ...feet]), foot = new Float32Array(g.attributes.position.count);
  foot.fill(1, counts.slice(0, parts.length).reduce((a, b) => a + b, 0));
  g.setAttribute('aFoot', new THREE.BufferAttribute(foot, 1)); g.computeBoundingBox(); return g;
};

/** x half width (model units) of everything but the flippers, plus a small margin; z of the flipper root (the pivot of the swing) */
export const PENGUIN_SHOULDER = { emperor: 0.116, adelie: 0.125, gentoo: 0.122, chick: 0.15 };
export const PENGUIN_PIVOT = { emperor: [0.1, -0.035], adelie: [0.1, -0.035], gentoo: [0.1, -0.035], chick: [0.08, -0.03] };   // [z, y]
/** how much a standing penguin fluffs up its belly and flanks (the swimming body is sleek: feathers pressed flat): the shader widens the lower body by this share when aWing.z = 1 */
export const PENGUIN_FLUFF = { emperor: 0.3, adelie: 0.32, gentoo: 0.34, chick: 0.06 };
/** z of the foot pivot (the turn of the feet is about the x axis through it) */
export const PENGUIN_FOOT = { emperor: [-0.47, -0.02], adelie: [-0.47, -0.02], gentoo: [-0.47, -0.02], chick: [-0.46, -0.02] };

/** flippers: rows [s (0 root .. 1 tip), leading-edge z, chord, y, thickness] from x = xs to H; the right one and its mirror */
function flippers({ xs, H, rows, top, under, edge }) {
  const st = rows.map(([s, le, ch, y, t]) => { const x = xs + (H - xs) * s; return { le: [x, y, le], te: [x, y, le - ch], t }; });
  const colorFn = (c, { u, v, up }) => {
    c.copy(up ? top : under);
    if (!up) c.lerp(edge, 0.9 * smooth(0.74, 0.94, u) + 0.9 * smooth(0.86, 1, v));   // dark rim and tip on the white underside
    noise(c, u * 23, v * 29, 0.04);
  };
  const f = fin(st, { side: [0, 1, 0], span: 8, chord: 5, color: top, colorFn });
  return [f, mirrorX(f)];
}

/** the paddle shared by the adults: about 0.3 body lengths beyond the shoulder, broadest (about a third of its length) just outside the body, a rounded tip, the leading edge swept back ~25 degrees; scaled a little per species */
const PADDLE = [[0, 0.16, 0.12, -0.03, 0.03], [0.13, 0.15, 0.116, -0.035, 0.026], [0.4, 0.12, 0.108, -0.042, 0.019], [0.68, 0.075, 0.09, -0.048, 0.015], [0.88, 0.03, 0.066, -0.05, 0.012], [0.96, 0.005, 0.042, -0.05, 0.009], [1, -0.005, 0.012, -0.05, 0.006]];

const eyes = (x, y, z, r, col = 0x0d0b0a) => [blob([x, y, z], [r, r, r], col, { w: 6, h: 4 }), blob([-x, y, z], [r, r, r], col, { w: 6, h: 4 })];

/** webbed feet, laid out behind the tail (swimming); the shader turns them flat under a standing body. Two flat blobs and a short stiff tail wedge. */
function feet(col) {
  const out = [];
  for (const sg of [1, -1]) out.push(blob([sg * 0.042, -0.03, -0.49], [0.034, 0.011, 0.062], col, { w: 6, h: 4 }));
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
    rings: 20, sides: 12, back: o.back, belly: o.white,
    colorFn: (c, i) => { o.paint(c, i, { black, back, white }); noise(c, i.z * 31, i.co * 19, 0.045); },
  });
  const parts = [body];
  parts.push(loft(o.bill.sections, { rings: 8, sides: 6, back: o.bill.back, belly: o.bill.belly, colorFn: o.bill.paint }));
  parts.push(...eyes(o.eye[0], o.eye[1], o.eye[2], o.eye[3]));
  if (o.decor) parts.push(...o.decor());
  parts.push(...flippers({ xs: o.xs ?? 0.07, H: o.H, rows: o.flipper, top: C(o.flipTop), under: C(o.flipUnder), edge: C(o.flipEdge) }));
  parts.push(tail(C(o.back), o.tailLen));
  return build(parts, feet(C(o.feet)));
}

// ===================================================== EMPEROR PENGUIN =====================================================
export function emperorGeometry() {
  const yellow = C(0xf0a626), pale = C(0xf3e49a);
  return penguin({
    sections: [
      [0.405, 0.01, 0.01, 0.01], [0.392, 0.036, 0.04, 0.036], [0.362, 0.048, 0.052, 0.048], [0.322, 0.05, 0.053, 0.05], [0.275, 0.044, 0.046, 0.046],
      [0.215, 0.064, 0.068, 0.068], [0.15, 0.098, 0.1, 0.102], [0.09, 0.105, 0.108, 0.112], [0.0, 0.102, 0.104, 0.108], [-0.12, 0.088, 0.09, 0.092], [-0.24, 0.069, 0.069, 0.07], [-0.34, 0.046, 0.045, 0.043], [-0.43, 0.025, 0.024, 0.02], [-0.48, 0.008, 0.008, 0.006],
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
      sections: [[0.5, 0.003, 0.003, 0.003, -0.016], [0.485, 0.009, 0.011, 0.009, -0.012], [0.45, 0.017, 0.019, 0.017, -0.006], [0.415, 0.025, 0.026, 0.025, -0.002], [0.38, 0.03, 0.031, 0.03, 0]],
      back: 0x1d1c1f, belly: 0xe08a5e,
      paint: (c, { s }) => { c.set(0x1d1c1f).lerp(C(0xe58c5e), smooth(0.05, -0.5, s) * 0.95); },   // black bill with a pink-orange stripe along the lower mandible
    },
    eye: [0.044, 0.012, 0.338, 0.0085],
    H: 0.43, flipper: PADDLE,
    flipTop: 0x1b2027, flipUnder: 0xf0eee8, flipEdge: 0x1b2027, feet: 0x1a1a1c, tailLen: 0.07,
  });
}

// ===================================================== ADELIE PENGUIN =====================================================
export function adelieGeometry() {
  const ring = 0xfafaf7;
  return penguin({
    sections: [
      [0.405, 0.01, 0.01, 0.01], [0.39, 0.042, 0.046, 0.042], [0.358, 0.058, 0.062, 0.057], [0.318, 0.062, 0.064, 0.062], [0.27, 0.056, 0.058, 0.058],
      [0.2, 0.078, 0.082, 0.084], [0.15, 0.1, 0.103, 0.106], [0.09, 0.115, 0.117, 0.122], [0.0, 0.111, 0.113, 0.118], [-0.12, 0.098, 0.1, 0.102], [-0.25, 0.075, 0.075, 0.074], [-0.35, 0.05, 0.049, 0.046], [-0.43, 0.026, 0.025, 0.022], [-0.48, 0.008, 0.008, 0.006],
    ],
    black: 0x101114, back: 0x191b20, white: 0xf9f9f6,
    paint: (c, { z, s }, { black, back, white }) => {
      c.copy(back).lerp(white, smooth(0.14, -0.1, s));
      c.lerp(black, smooth(0.2, 0.24, z) * smooth(0.5, -0.2, s) + smooth(0.24, 0.28, z));      // the black of the head runs down the throat in a bib, the belly is brilliant white
    },
    bill: {
      sections: [[0.495, 0.004, 0.004, 0.004, -0.004], [0.48, 0.009, 0.01, 0.009, -0.003], [0.452, 0.018, 0.02, 0.016, -0.001], [0.42, 0.029, 0.032, 0.027, 0], [0.38, 0.037, 0.04, 0.035, 0]],
      back: 0x2a1c1a, belly: 0x2a1c1a,
      paint: (c, { t }) => { c.set(0x2c1a18).lerp(C(0x8c3a30), smooth(0.35, 0.7, t) * 0.5).lerp(C(0x101012), smooth(0.2, 0.0, t)); },   // dark red-brown, the base buried in feathers
    },
    eye: [0.0575, 0.02, 0.338, 0.0105],
    decor: () => { const out = []; for (const sg of [1, -1]) out.push(blob([sg * 0.0505, 0.02, 0.336], [0.0135, 0.021, 0.022], ring, { w: 8, h: 5 })); return out; },   // the white eye ring
    H: 0.42, flipper: PADDLE,
    flipTop: 0x181a1f, flipUnder: 0xf4f4f0, flipEdge: 0x181a1f, feet: 0xd9a190, tailLen: 0.09,
  });
}

// ===================================================== GENTOO PENGUIN =====================================================
export function gentooGeometry() {
  const patch = 0xf6f6f2, orange = C(0xf0662a);
  return penguin({
    sections: [
      [0.405, 0.01, 0.01, 0.01], [0.392, 0.04, 0.044, 0.04], [0.36, 0.054, 0.058, 0.052], [0.32, 0.057, 0.059, 0.057], [0.272, 0.05, 0.052, 0.052],
      [0.2, 0.074, 0.078, 0.08], [0.15, 0.098, 0.1, 0.103], [0.09, 0.112, 0.114, 0.119], [0.0, 0.108, 0.11, 0.115], [-0.12, 0.096, 0.097, 0.1], [-0.25, 0.073, 0.073, 0.072], [-0.35, 0.049, 0.048, 0.045], [-0.43, 0.026, 0.025, 0.022], [-0.48, 0.008, 0.008, 0.006],
    ],
    black: 0x131418, back: 0x2a2e37, white: 0xf7f6f1,
    paint: (c, { z, s, co }, { black, back, white }) => {
      c.copy(back).lerp(white, smooth(0.16, -0.1, s));
      c.lerp(black, smooth(0.24, 0.28, z) * smooth(0.55, -0.2, s) + smooth(0.28, 0.31, z));    // a black hood
      c.lerp(C(patch), smooth(0.3, 0.33, z) * smooth(0.36, 0.33, z) * smooth(0.25, 0.7, s) * smooth(0.05, 0.4, Math.abs(co)));   // the white band over the eye, running across the crown
    },
    bill: {
      sections: [[0.5, 0.003, 0.003, 0.003, -0.006], [0.486, 0.008, 0.01, 0.008, -0.005], [0.452, 0.016, 0.02, 0.015, -0.002], [0.418, 0.025, 0.029, 0.023, 0], [0.382, 0.031, 0.035, 0.03, 0]],
      back: 0xf0662a, belly: 0xf0662a,
      paint: (c, { s, t }) => { c.copy(orange).lerp(C(0x2a1a14), smooth(0.35, 0.9, s) * smooth(0.7, 0.2, t) + smooth(0.06, 0.0, t) * 0.9); },   // orange-red with a dark ridge and tip
    },
    eye: [0.046, 0.02, 0.334, 0.009],
    H: 0.42, flipper: PADDLE,
    flipTop: 0x23262d, flipUnder: 0xf2f1ec, flipEdge: 0x23262d, feet: 0xee7a28, tailLen: 0.11,
  });
}

// ===================================================== CHICK =====================================================
/** a downy grey chick (every species' chicks use it, tinted a little): round bundle, black mask with a pale face, stubby flippers, short black bill */
export function chickGeometry() {
  const down = C(0x8d8f94), pale = C(0xc9cbce), dark = C(0x2a2b2f);
  const body = loft([
    [0.42, 0.01, 0.01, 0.01], [0.4, 0.04, 0.044, 0.04], [0.365, 0.066, 0.07, 0.066], [0.31, 0.074, 0.077, 0.074], [0.25, 0.084, 0.087, 0.09], [0.16, 0.118, 0.12, 0.125],
    [0.05, 0.14, 0.14, 0.148], [-0.08, 0.142, 0.142, 0.15], [-0.22, 0.112, 0.112, 0.116], [-0.34, 0.066, 0.066, 0.062], [-0.42, 0.027, 0.027, 0.022], [-0.46, 0.008, 0.008, 0.006],
  ], {
    rings: 16, sides: 12, back: 0x8d8f94, belly: 0xc9cbce,
    colorFn: (c, { z, s, co }) => {
      c.copy(down).lerp(pale, smooth(0.2, -0.3, s) * 0.8);
      c.lerp(dark, smooth(0.3, 0.35, z) * smooth(-0.1, 0.5, s) + smooth(0.385, 0.4, z) * 0.6);       // dark crown
      c.lerp(C(0xe6e6e4), smooth(0.32, 0.36, z) * smooth(0.35, 0.2, z) * smooth(0.3, 0.65, Math.abs(co)));   // pale cheek patches
      noise(c, z * 33, co * 21, 0.1);
    },
  });
  const parts = [body, loft([[0.5, 0.004, 0.004, 0.004, -0.006], [0.482, 0.01, 0.012, 0.01, -0.004], [0.455, 0.019, 0.021, 0.018, -0.002], [0.42, 0.027, 0.029, 0.025, 0], [0.385, 0.029, 0.031, 0.027, 0]], { rings: 7, sides: 6, back: 0x1b1a1c, belly: 0x1b1a1c }),
    ...eyes(0.05, 0.026, 0.352, 0.011)];
  parts.push(...flippers({ xs: 0.09, H: 0.265, rows: [[0, 0.13, 0.11, -0.025, 0.036], [0.4, 0.105, 0.1, -0.035, 0.028], [0.8, 0.07, 0.07, -0.04, 0.02], [1, 0.045, 0.02, -0.042, 0.012]], top: C(0x7b7d83), under: C(0xcfd0d2), edge: C(0x7b7d83) }));
  return build(parts, feet(0x2a2a2d));
}

// ===================================================== GROUND CONTACT =====================================================
/** how upright a penguin is by its pitch (0 swimming .. 1 standing): the `stand` of aWing.z, shared by the group and the table below */
export const standOf = (pit) => { const t = Math.min(1, Math.max(0, (pit - 0.5) / 0.8)); return t * t * (3 - 2 * t); };
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const pgFluff = (z) => sstep(-0.5, -0.35, z) * (1 - sstep(0.12, 0.27, z)) * (2 - sstep(-0.25, 0.05, z));

/**
 * The CPU twin of the vertex shader of groups/penguins.js (penguinMaterial), at rest (no flipper beat) for one standing amount `stand` and fold: the feet, the fluffed lower body, the hanging flipper and the bent head
 * of vertex `i` of `geo` into out[0..2] (model units, body length 1). KEEP IT IN STEP WITH THE SHADER: the ground contact below is measured with it.
 */
export function standVertex(geo, id, i, stand, fold, out) {
  const P = geo.attributes.position, px = P.getX(i), py = P.getY(i), pz = P.getZ(i), isFoot = geo.attributes.aFoot.getX(i) > 0.5;
  const sh = PENGUIN_SHOULDER[id], fl = PENGUIN_FLUFF[id], pv = PENGUIN_PIVOT[id], ft = PENGUIN_FOOT[id], ax = Math.abs(px), sx = px < 0 ? -1 : 1, wing = sstep(sh, sh + 0.03, ax);
  let x = px, y = py, z = pz;
  if (wing > 0) {   // the flipper turns 120 degrees x fold about (1, 1, -1) through the shoulder pivot
    const th = fold * 2.0944, ct = Math.cos(th), st = Math.sin(th), k = 0.57735, qx = ax - sh, qy = py - pv[1], qz = pz - pv[0], d = k * qx + k * qy - k * qz;
    const cx = k * qz + k * qy, cy = -k * qx - k * qz, cz = k * qy - k * qx;   // cross((k, k, -k), q)
    let rx = qx * ct + cx * st + k * d * (1 - ct); const ry = qy * ct + cy * st + k * d * (1 - ct), rz = qz * ct + cz * st - k * d * (1 - ct);
    rx += fold * (0.02 + 0.12 * Math.max(-rz, 0));
    x = x + (sx * (sh * (1 + fl * stand) + rx) - x) * wing; y = y + (pv[1] + ry - y) * wing; z = z + (pv[0] + rz - z) * wing;
  }
  if (isFoot) { const ph = -1.45 * stand, fc = Math.cos(ph), fs = Math.sin(ph), dy = py - ft[1], dz = pz - ft[0]; y = ft[1] + dy * fc - dz * fs; z = ft[0] + dy * fs + dz * fc; }
  const bk = fl * stand * (1 - wing) * (isFoot ? 0 : 1) * pgFluff(pz);
  x *= 1 + bk; if (py < 0) y *= 1 + 0.6 * bk;
  const hb = sstep(0.24, 0.31, pz) * 1.2 * stand;
  if (hb > 0) { const hc = Math.cos(hb), hs = Math.sin(hb), hz = pz - 0.25; y = py * hc - hz * hs; z = 0.25 + py * hs + hz * hc; }
  out[0] = x; out[1] = y; out[2] = z;
  return out;
}

/** pitch steps of the ground contact table */
export const LOW_N = 15, LOW_PIT = 1.5;
/**
 * The ground contact of a model: how far (body lengths) the lowest point of the body lies under its centre, measured along the body's own up axis, for the pitches 0 .. LOW_PIT in LOW_N steps
 * (the body pitched by `pit` turns y into y cos(pit) + z sin(pit), so the lowest point is the vertex with the smallest of those). `fixedStand`: the stand amount to use at every pitch (the chick
 * always stands); null: standOf(pit). Flippers hang (fold 1): a beating flipper is never the lowest part.
 */
export function lowTable(geo, id, fixedStand = null) {
  const n = geo.attributes.position.count, t = new Float32Array(LOW_N + 1), v = [0, 0, 0];
  for (let k = 0; k <= LOW_N; k++) {
    const pit = (k / LOW_N) * LOW_PIT, st = fixedStand ?? standOf(pit), cp = Math.cos(pit), sp = Math.sin(pit); let low = 0;
    for (let i = 0; i < n; i++) { standVertex(geo, id, i, st, 1, v); const u = v[1] * cp + v[2] * sp; if (u < low) low = u; }
    t[k] = -low;
  }
  return t;
}
/** the table value at a pitch (linear between the steps) */
export function lowAt(t, pit) {
  const f = Math.min(LOW_N, Math.max(0, (pit / LOW_PIT) * LOW_N)), k = Math.min(LOW_N - 1, Math.floor(f)), r = f - k;
  return t[k] + (t[k + 1] - t[k]) * r;
}
