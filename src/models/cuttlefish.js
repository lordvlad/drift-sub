import * as THREE from 'three';
import { loft, fin, tube, blob, merge, hash, smooth, resample } from './kit.js';

/**
 * Common cuttlefish (see src/groups/cuttlefish.js). Conventions of src/models/kit.js: nose (arm tips) +z, total length ~1 (arm tips +0.5, mantle end -0.5), y up, x = left/right, vertex colours.
 * The mantle is a broad, flattened oval (z -0.5 .. +0.22) with a continuous fin skirt along both sides, a head with two bulging eyes (W-shaped pupils, small papillae above them),
 * a funnel under the head, and eight short arms held together in a point (the two feeding tentacles lie hidden inside the bundle).
 * Extra vertex attribute `aSk` (vec2) for the skin shader: x = how far out on the fin skirt (0 root .. 1 free edge, 0 elsewhere), y = 1 on skin that takes colour patterns, 0 on eyes.
 * About 2300 triangles.
 */

const C = (hex) => new THREE.Color(hex);

// [z, halfWidth, top, bottom, yOffset, squareness], nose first
const BODY = [
  [0.375, 0.008, 0.008, 0.008, -0.006], [0.36, 0.034, 0.03, 0.028, -0.006], [0.335, 0.062, 0.05, 0.044, -0.003], [0.3, 0.088, 0.06, 0.05, 0],
  [0.265, 0.092, 0.058, 0.05, 0], [0.23, 0.096, 0.054, 0.046, 0], [0.2, 0.118, 0.054, 0.042, 0, 2.2], [0.13, 0.146, 0.058, 0.045, 0, 2.4],
  [0.02, 0.159, 0.062, 0.046, 0, 2.6], [-0.12, 0.155, 0.061, 0.045, 0, 2.6], [-0.26, 0.133, 0.054, 0.04, 0, 2.4], [-0.38, 0.095, 0.042, 0.032, 0, 2.2],
  [-0.46, 0.05, 0.026, 0.02, 0, 2], [-0.5, 0.008, 0.008, 0.008, 0],
];
const DENSE = resample(BODY.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 0, s[5] ?? 2]), 400);
const rowAt = (z) => { let b = 0, d = 9; for (let i = 0; i < DENSE.length; i++) { const e = Math.abs(DENSE[i][0] - z); if (e < d) { d = e; b = i; } } return DENSE[b]; };

// fin skirt: [z, outward width, thickness]; its inner edge hides in the mantle flank
const SKIRT = [[0.2, 0.004, 0.006], [0.17, 0.02, 0.009], [0.12, 0.036, 0.011], [0.04, 0.05, 0.012], [-0.06, 0.057, 0.012], [-0.16, 0.058, 0.012], [-0.26, 0.05, 0.011],
  [-0.35, 0.038, 0.01], [-0.42, 0.026, 0.008], [-0.47, 0.014, 0.006], [-0.495, 0.004, 0.004]];

/** Fin skirt on one side (sx = +1 right, -1 left): the span runs along z, the chord outward from the mantle flank. */
function skirt(sx) {
  const st = SKIRT.map(([z, w, t]) => { const hw = rowAt(z)[1]; return { le: [sx * hw * 0.955, -0.004, z], te: [sx * (hw * 0.955 + w + 0.012), -0.004, z - 0.002], t }; });
  const g = fin(st, { side: [0, 1, 0], span: 24, chord: 3, color: 0xa08560, colorFn: (c, { u, up }) => {
    c.lerp(C(0xe9ddc2), 0.5 * smooth(0.72, 1, u));            // pale free edge
    c.lerp(C(0x5a4630), (up ? 0.35 : 0.05) * smooth(0.5, 0.2, Math.abs(u - 0.4)));   // darker band along the middle of the upper face
    if (!up) c.lerp(C(0xdccfb0), 0.55);                        // underside pale
  } });
  g.userData.kind = 'skirt';   // not a median fin, and its root is a whole edge: no auto-seating (kit.merge)
  return g;
}

/** Slit-W pupil on the lateral face of an iris ellipsoid: a thin ribbon following a W, sitting just above the surface. */
function pupil(cx, cy, cz, rx, ry, rz, sx) {
  const N = 9, pos = [], idx = [], A = 0.011, half = 0.0034;
  for (let i = 0; i < N; i++) {
    const s = -1 + (2 * i) / (N - 1), u = s * 0.024, vc = A * (0.45 * Math.cos(Math.PI * 2 * s) + 0.55 * s * s) - 0.004;
    for (const dv of [half, -half]) {
      const v = vc + dv, q = Math.max(0, 1 - (u / rz) ** 2 - (v / ry) ** 2);
      pos.push(cx + sx * rx * Math.sqrt(q) * 1.04, cy + v, cz + u);
    }
  }
  for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry(), col = new Float32Array(pos.length), k = C(0x040302);
  for (let i = 0; i < pos.length; i += 3) { col[i] = k.r; col[i + 1] = k.g; col[i + 2] = k.b; }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  if (sx < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.computeVertexNormals(); }
  return g;
}

export function cuttlefishGeometry({ rings = 24, sides = 18 } = {}) {
  const back = C(0x97784f), belly = C(0xd8c9a6), dark = C(0x4e3a26), pale = C(0xe6d9b8);
  const body = loft(BODY, {
    rings, sides, back: 0x97784f, belly: 0xd8c9a6,
    colorFn: (c, { z, s, co, x }) => {
      c.copy(back).lerp(belly, smooth(0.35, -0.5, s));
      const band = hash(Math.floor((z + 0.5) * 22), 4.2), sp = hash(Math.floor(z * 60) + 7, Math.floor(co * 7 + 9));
      c.lerp(dark, 0.3 * smooth(0.55, 0.9, band) * smooth(-0.1, 0.5, s));       // faint transverse banding on the back
      c.lerp(pale, 0.5 * smooth(0.8, 0.95, sp) * smooth(0, 0.6, s));              // a few pale flecks
      if (z > 0.25) c.lerp(C(0x7a5e3c), 0.25 * smooth(0.25, 0.3, z));            // head a little darker
      if (Math.abs(x) > 0.14 && z < 0.1) c.lerp(pale, 0.15);
    },
  });
  const parts = [body], mask = [1];
  const add = (g, m = 1) => { parts.push(g); mask.push(m); };
  const fins = [skirt(1), skirt(-1)];
  fins.forEach((f) => add(f, 1));

  // eyes: bulging ball in skin colour, golden iris, W pupil
  for (const sx of [1, -1]) {
    const cx = sx * 0.098, cy = 0.004, cz = 0.272;
    add(blob([cx, cy, cz], [0.026, 0.036, 0.036], 0x7e6444, { w: 8, h: 6 }), 0.4);
    add(blob([cx + sx * 0.013, cy, cz + 0.003], [0.016, 0.03, 0.03], 0xd2aa44, { w: 8, h: 4 }), 0);
    add(pupil(cx + sx * 0.013, cy, cz + 0.003, 0.016, 0.03, 0.03, sx), 0);
    for (const [px, py, pz, r] of [[0.098, 0.036, 0.272, 0.012], [0.094, 0.034, 0.295, 0.008], [0.1, 0.03, 0.25, 0.008]])   // small papillae above the eye
      add(blob([sx * px, py, pz], [r * 0.8, r * 1.3, r], 0xb69868, { w: 5, h: 3 }), 1);
  }
  // funnel under the head
  add(tube([[0, -0.036, 0.2, 0.017], [0, -0.05, 0.25, 0.013], [0, -0.052, 0.3, 0.008]], { segs: 3, sides: 5, color: 0xc2ae88 }), 1);

  // eight arms held together in a point; ventral ones longer; the two tentacles lie hidden in the middle
  const armCol = (c, { v, s }) => { c.lerp(pale, 0.55 * smooth(0.1, -0.8, s)); c.lerp(dark, 0.3 * smooth(0.5, 0.9, hash(Math.floor(v * 7) + 3, Math.floor((s + 1) * 2))) * smooth(-0.3, 0.6, s)); };
  for (let i = 0; i < 8; i++) {
    const th = (i + 0.5) * Math.PI / 4, cx = Math.cos(th), cy = Math.sin(th), x0 = 0.03 * cx, y0 = 0.021 * cy - 0.004, len = cy < 0 ? 0.5 : 0.49;
    const wob = 0.004 * Math.sin(i * 2.1 + 1);
    add(tube([[x0, y0, 0.33, 0.018], [x0 * 0.68 + wob, y0 * 0.68, 0.41, 0.0125], [x0 * 0.33, y0 * 0.33 - 0.002, 0.465, 0.0065], [x0 * 0.1, y0 * 0.1 - 0.003, len, 0.0012]], { segs: 5, sides: 5, color: 0x97784f, colorFn: armCol }), 1);
  }
  for (const sx of [1, -1]) add(tube([[sx * 0.01, 0, 0.33, 0.01], [sx * 0.008, -0.002, 0.4, 0.008], [sx * 0.004, -0.003, 0.455, 0.005]], { segs: 3, sides: 4, color: 0x97784f }), 1);

  const counts = parts.map((g) => g.attributes.position.count);
  const out = merge(parts);
  const sk = new Float32Array(out.attributes.position.count * 2); let o = 0;
  parts.forEach((g, k) => {
    const n = counts[k], grid = g.userData.grid;
    for (let i = 0; i < n; i++) {
      let edge = 0;
      if (g.userData.kind === 'skirt') { const ci = (i % (grid.R * grid.W)) % grid.W; edge = (1 - Math.cos(Math.PI * ci / (grid.W - 1))) / 2; }
      sk[(o + i) * 2] = edge; sk[(o + i) * 2 + 1] = mask[k];
    }
    o += n;
  });
  out.setAttribute('aSk', new THREE.BufferAttribute(sk, 2));
  out.computeBoundingBox();
  return out;
}
