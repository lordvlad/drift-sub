import * as THREE from 'three';
import { loft, fin, tube, blob, mirrorX, merge, hash, smooth, resample } from './kit.js';

/**
 * Whale shark (Rhincodon typus; see src/groups/whaleshark.js). Conventions of src/models/kit.js: nose +z, body length 1 (nose +0.5, peduncle -0.5, the caudal
 * fin reaches about -0.7), y up, x = left/right, vertex colours.
 * A broad, flat head with a wide terminal mouth (slightly open: a filter feeder), tiny eyes at the outer front corners, three prominent longitudinal ridges
 * per side along the back and flanks, five painted gill slits, a tall first dorsal and a small second dorsal, a small anal fin, long falcate pectoral fins and
 * a large crescent caudal fin with the longer upper lobe. Dark blue-grey back and flanks with a checkerboard of pale spots and thin pale stripes, white belly.
 */

const K = (hex) => new THREE.Color(hex);
const TAU = Math.PI * 2;

const SIDES = 40, RINGS = 46;
// [z, halfWidth, top, bottom, yOffset, squareness]: a flat, broad, almost square-fronted head, the widest girth at the pectoral fins, a slim keeled tail stock
const BODY = [
  [0.5, 0.084, 0.012, 0.012, -0.004, 4], [0.492, 0.098, 0.022, 0.019, -0.004, 3.6], [0.475, 0.109, 0.034, 0.028, -0.004, 3.2],
  [0.44, 0.115, 0.05, 0.04, -0.002, 2.9], [0.38, 0.12, 0.068, 0.056, 0, 2.7], [0.29, 0.126, 0.088, 0.072, 0.002, 2.55],
  [0.16, 0.126, 0.1, 0.082, 0.004, 2.4], [0.0, 0.118, 0.098, 0.08, 0.004, 2.4], [-0.15, 0.097, 0.08, 0.066, 0.003, 2.3],
  [-0.28, 0.07, 0.057, 0.049, 0.003, 2.2], [-0.38, 0.045, 0.038, 0.034, 0.003, 2.2], [-0.45, 0.03, 0.026, 0.025, 0.004, 2.2],
  [-0.5, 0.02, 0.018, 0.017, 0.004, 2.2],
];
const ROWS = resample(BODY.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 0, s[5] ?? 2]), 400);   // dense copy of the spline for placing details on the skin
const rowAt = (z) => { let b = 0, d = 9; for (let i = 0; i < ROWS.length; i++) { const e = Math.abs(ROWS[i][0] - z); if (e < d) { d = e; b = i; } } return ROWS[b]; };
/** point on the (un-ridged) body surface at station z and ring angle a (0 = +x, pi/2 = top), pushed out by `grow` */
function surf(z, a, grow = 0) {
  const [, w, top, bot, yo, p] = rowAt(z), e = 2 / Math.max(0.5, p), co = Math.cos(a), si = Math.sin(a);
  const x = Math.sign(co) * Math.pow(Math.abs(co), e) * w, y = Math.sign(si) * Math.pow(Math.abs(si), e) * (si >= 0 ? top : bot), len = Math.hypot(x, y) || 1;
  return [x + (x / len) * grow, y + yo + (y / len) * grow, z];
}

// ridge columns on the +x side (ring vertex indices, so the crests are exactly on vertices; the -x side mirrors them): upper flank, lateral, lower flank
const RIDGE = [[5, 0.9], [1, 1], [-3, 0.8]];
const CREST = new Set(RIDGE.flatMap(([k]) => [k, SIDES / 2 - k]).map((k) => (k > SIDES / 2 ? k - SIDES : k)));   // signed ring indices of all six crests
const ridgeScale = (z, k) => {
  const h = smooth(0.3, 0.17, z) * smooth(-0.5, -0.3, z);   // from behind the gills to the tail stock
  if (h <= 0) return 1;
  let g = 0; for (const [rk, amp] of RIDGE) for (const kk of [rk, SIDES / 2 - rk]) { let d = Math.abs(((k - kk + SIDES * 1.5) % SIDES) - SIDES / 2); d = SIDES / 2 - d; g = Math.max(g, amp * Math.exp(-((d / 0.8) ** 2))); }
  return 1 + 0.19 * h * g;
};

// first dorsal (tall, raked back), second dorsal, anal fin: rows [y, leZ, teZ, t] from root to tip
const D1 = [[0.072, 0.1, -0.04, 0.02], [0.11, 0.072, -0.037, 0.018], [0.15, 0.042, -0.038, 0.015], [0.185, 0.014, -0.042, 0.011], [0.212, -0.012, -0.05, 0.007], [0.226, -0.03, -0.058, 0.005]];
const D2 = [[0.05, -0.285, -0.345, 0.012], [0.07, -0.298, -0.352, 0.01], [0.088, -0.312, -0.36, 0.007], [0.1, -0.325, -0.372, 0.005]];
const ANAL = [[-0.045, -0.29, -0.35, 0.012], [-0.065, -0.3, -0.355, 0.01], [-0.082, -0.315, -0.365, 0.007], [-0.092, -0.33, -0.375, 0.005]];
// caudal fin, upper tip -> lower tip: big crescent, the upper lobe longer than the lower
const CAUDAL = [
  [0.225, -0.66, -0.7, 0.005], [0.195, -0.63, -0.696, 0.007], [0.16, -0.605, -0.68, 0.009], [0.12, -0.572, -0.652, 0.011], [0.08, -0.54, -0.61, 0.013],
  [0.04, -0.505, -0.572, 0.015], [0.005, -0.492, -0.553, 0.016], [-0.03, -0.497, -0.56, 0.015], [-0.062, -0.515, -0.58, 0.013], [-0.092, -0.54, -0.605, 0.01],
  [-0.12, -0.565, -0.63, 0.008], [-0.148, -0.585, -0.645, 0.005],
];
// pectoral fin (right side) rows [x, y, leZ, teZ, t]: long, falcate, sweeping back from the lower flank
const PEC = [
  [0.11, -0.05, 0.285, 0.135, 0.022], [0.15, -0.065, 0.27, 0.11, 0.019], [0.19, -0.085, 0.245, 0.085, 0.015], [0.23, -0.108, 0.205, 0.055, 0.011],
  [0.27, -0.13, 0.155, 0.025, 0.008], [0.305, -0.148, 0.1, 0.0, 0.005], [0.33, -0.158, 0.055, -0.015, 0.0035],
];
const PEL = [[0.05, -0.058, -0.17, -0.235, 0.01], [0.085, -0.074, -0.18, -0.24, 0.008], [0.118, -0.088, -0.195, -0.245, 0.005]];
const vfin = (rows, dy = 0) => rows.map(([y, le, te, t]) => ({ le: [0, y + dy, le], te: [0, y + dy, te], t }));
const pfin = (rows) => rows.map(([x, y, le, te, t]) => ({ le: [x, y, le], te: [x, y, te], t }));

export function whaleSharkGeometry() {
  const cBack = K(0x2c4152), cFlank = K(0x44606e), cBelly = K(0xeef0e9), cSpot = K(0xe7ebdf), cLine = K(0x9db0b6), cGill = K(0x17232b);
  const dk = TAU / SIDES;
  const body = loft(BODY, {
    rings: RINGS, sides: SIDES, back: 0x2c4152, belly: 0xeef0e9,
    colorFn: (c, { z, t, s, co }) => {
      const i = Math.round(t * (RINGS - 1)), a = (Math.atan2(s, co) + TAU) % TAU, k = Math.round(a / dk) % SIDES;
      const kr = k > SIDES / 2 ? k - SIDES : k;                                          // signed ring index (0 = flank mid-line on +x)
      const upper = smooth(-0.1, 0.55, s), body_ = smooth(0.46, 0.34, z) * smooth(-0.46, -0.3, z);
      c.copy(cBack).lerp(cFlank, smooth(0.95, 0.15, s) * 0.9);                         // darker back, bluer flanks
      // the belly is white up to a wavy line, a little higher toward the head
      const line = -0.3 + 0.12 * smooth(-0.1, 0.4, z) + 0.05 * Math.sin(z * 31);
      c.lerp(cBelly, smooth(line + 0.1, line - 0.18, s));
      // checkerboard of pale spots (every other ring, every fourth vertex, staggered) with thin pale stripes on the in-between rings
      const spotRow = i % 2 === 0, col = k % 4 === 0, dense = z > -0.3 ? 1 : (i % 4 === 0 ? 1 : 0);
      if (spotRow && col && dense && s > -0.45) c.lerp(cSpot, 0.85 * Math.max(upper, 0.5) * body_);
      else if (s > -0.35) c.lerp(cLine, (spotRow ? (k % 4 === 2 ? 0.1 : 0) : 0.2) * Math.max(upper, 0.45) * body_);   // thin pale grid lines between the spots
      if (s > -0.45 && s < 0.35 && body_ > 0.1 && CREST.has(kr)) c.lerp(cLine, 0.26);   // pale crests of the ridges
      // head: dark with sparse small spots; the tail stock keeps its spots fading out
      c.lerp(cBack, smooth(0.38, 0.5, z) * 0.35);
      // five gill slits behind the head: dark bands down the flank
      for (let g = 0; g < 5; g++) { const gz = 0.335 - g * 0.027, d = Math.abs(z - gz); if (d < 0.0105 && s > -0.55 && s < 0.7) c.lerp(cGill, (1 - d / 0.0105) * 0.9); }
      c.multiplyScalar(0.96 + 0.06 * hash(z * 53, a * 9));
    },
  });
  // longitudinal ridges: push the skin out along the three crest columns of each side
  {
    const p = body.attributes.position, rows = resample(BODY.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 0, s[5] ?? 2]), RINGS);
    for (let i = 0; i < RINGS; i++) {
      const row = rows[i];
      for (let k = 0; k < SIDES; k++) {
        const v = i * SIDES + k, sc = ridgeScale(row[0], k), yo = row[4];
        p.setXYZ(v, p.getX(v) * sc, (p.getY(v) - yo) * sc + yo, p.getZ(v));
      }
    }
    // the two apex vertices of the loft sit on the axis: untouched
    body.computeVertexNormals();
  }
  const parts = [body];

  // ---- eyes: tiny, dark, at the outer front corners of the head, over a pale ring ----
  for (const sx of [1, -1]) {
    const [x, y, z] = surf(0.455, sx > 0 ? 0.35 : Math.PI - 0.35, -0.0005);
    parts.push(blob([x, y, z], [0.0065, 0.0065, 0.0075], 0x14191b, { w: 8, h: 5 }));
  }
  // ---- mouth: a broad, slightly open terminal gape: a dark void across the blunt front with pale upper and lower lips ----
  parts.push(blob([0, -0.0045, 0.4955], [0.066, 0.0062, 0.0055], 0x07090b, { w: 14, h: 5 }));
  const lip = (yy, dzz, color) => { const pts = []; for (let i = 0; i <= 12; i++) { const x = (i / 6 - 1) * 0.07; pts.push([x, yy + 0.0008 * (1 - (x / 0.07) ** 2) * (yy > -0.0045 ? 1 : -1), 0.4985 - dzz * (x / 0.07) ** 2, 0.0034 * (1 - 0.4 * Math.abs(x / 0.07))]); } return tube(pts, { segs: 12, sides: 4, color }); };
  parts.push(lip(0.0012, 0.012, 0x6f7f87), lip(-0.0105, 0.012, 0x8f9da3));
  // nostril flaps / barbels: two small bumps in front of the upper lip
  for (const sx of [1, -1]) parts.push(blob([sx * 0.03, 0.0035, 0.499], [0.004, 0.002, 0.0025], 0x1d2a33, { w: 6, h: 4 }));

  // ---- fins ----
  const d1Root = (rowAt(0.04)[4] + rowAt(0.04)[2]) - 0.026, d1 = D1.map(([y, le, te, t]) => [d1Root + (y - D1[0][0]), le, te, t]);
  const finTone = (c, { u, v, up }, spots = 0) => { c.set(0x35505f); if (!up) c.lerp(cBelly, 0.35 * (1 - v)); if (spots && v < spots && hash(Math.floor(u * 4) * 3.1, Math.floor(v * 6) * 1.7) > 0.55) c.lerp(cSpot, 0.2); };
  parts.push(fin(vfin(d1), { side: [1, 0, 0], span: 10, chord: 8, color: 0x35505f, colorFn: (c, i) => finTone(c, i, 0.6) }));
  parts.push(fin(vfin(D2), { side: [1, 0, 0], span: 6, chord: 6, color: 0x35505f }));
  parts.push(fin(vfin(ANAL), { side: [1, 0, 0], span: 6, chord: 6, color: 0x3d5866 }));
  parts.push(fin(vfin(CAUDAL), {
    side: [1, 0, 0], span: 16, chord: 8, color: 0x35505f,
    colorFn: (c, { u }) => { c.set(0x35505f); c.lerp(cLine, 0.2 * smooth(0.75, 1, u)); },
  }));
  // lateral keels on the tail stock
  const ky = rowAt(-0.44)[4], kw = 0.032;
  parts.push(fin([{ le: [-kw, ky, -0.452], te: [-kw, ky, -0.468], t: 0.002 }, { le: [0, ky, -0.41], te: [0, ky, -0.485], t: 0.008 }, { le: [kw, ky, -0.452], te: [kw, ky, -0.468], t: 0.002 }],
    { side: [0, 1, 0], span: 3, chord: 4, color: 0x3d5866 }));
  const pec = fin(pfin(PEC), { side: [0.45, 0.89, 0], span: 8, chord: 8, color: 0x35505f, colorFn: (c, { u, v, up }) => { finTone(c, { u, v, up }, 0.7); if (!up) c.lerp(cBelly, 0.5); } });
  parts.push(pec, mirrorX(pec));
  const pel = fin(pfin(PEL), { side: [0.3, 0.95, 0], span: 5, chord: 6, color: 0x3d5866, colorFn: (c, { up }) => { c.set(0x3d5866); if (!up) c.lerp(cBelly, 0.6); } });
  parts.push(pel, mirrorX(pel));

  const g = merge(parts); g.computeBoundingBox();
  return g;
}
