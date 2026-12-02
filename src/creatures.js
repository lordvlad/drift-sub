import * as THREE from 'three';
import * as K from './models/kit.js';

// ───────────── cetaceans and manta: kit-based builds (see models/kit.js for the conventions) ─────────────

const C = (hex) => new THREE.Color(hex);
const sm = K.smooth;
/** Smoothstep curve through ascending control points [x, y]. */
const curve = (pts) => (x) => {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + (y1 - y0) * sm(x0, x1, x); }
  return pts[pts.length - 1][1];
};
/** Right-side fin stations from rows [x, y, leZ, teZ, t]. */
const pairFin = (rows) => rows.map(([x, y, le, te, t]) => ({ le: [x, y, le], te: [x, y, te], t }));
/** Median fin stations from rows [y, leZ, teZ, t]. */
const medianFin = (rows) => rows.map(([y, le, te, t]) => ({ le: [0, y, le], te: [0, y, te], t }));
/** Horizontal tail flukes (both lobes, one fin) from the right half, rows [x, leZ, teZ, t, y]; x = 0 is the median notch. */
const flukes = (half) => [...half.slice(1).reverse().map(([x, le, te, t, y]) => ({ le: [-x, y, le], te: [-x, y, te], t })), ...half.map(([x, le, te, t, y]) => ({ le: [x, y, le], te: [x, y, te], t }))];

/** Analytic surface of a K.loft body (the loft's own spline), for placing eyes, mouth lines and colour patches. Ring angle 0 = +x, pi/2 = top. */
function bodySurface(sections) {
  const rows = K.resample(sections.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 0, s[5] ?? 2]), 800);
  const rowAt = (z) => {
    let i = 0; while (i < rows.length - 2 && rows[i + 1][0] > z) i++;
    const a = rows[i], b = rows[i + 1], t = Math.min(1, Math.max(0, (a[0] - z) / (a[0] - b[0] || 1)));
    return a.map((v, j) => v + (b[j] - v) * t);
  };
  const surf = (z, ang, lift = 0) => {
    const [, w, top, bot, yo, p] = rowAt(z), e = 2 / Math.max(0.5, p), co = Math.cos(ang), si = Math.sin(ang);
    const x = Math.sign(co) * Math.pow(Math.abs(co), e) * w, y = Math.sign(si) * Math.pow(Math.abs(si), e) * (si >= 0 ? top : bot);
    const r = Math.hypot(x, y) || 1, k = 1 + lift / r;
    return [x * k, y * k + yo, z];
  };
  const topY = (z, x) => { const [, w, top, , yo, p] = rowAt(z); return yo + top * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(x) / w), p)), 1 / p); };
  return { surf, topY };
}

/** Wrap a patch (pos / idx) into a coloured geometry whose winding faces `outward(p)`. */
function decal(pos, idx, color, outward) {
  const c = C(color), col = [];
  for (let i = 0; i < pos.length / 3; i++) col.push(c.r, c.g, c.b);
  const p = (i) => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  const a = p(idx[0]), n = p(idx[1]).sub(a).cross(p(idx[2]).sub(a)), o = outward(a);
  if (n.x * o[0] + n.y * o[1] + n.z * o[2] < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/**
 * Flat colour patch hugging a surface: `outline` is a closed polygon [u, v] that is star-shaped about its centroid,
 * `map(u, v, lift)` puts a parameter point on the surface `lift` above it (the rim sits lower so the patch has no step).
 */
function patch(outline, map, color, outward, { segs = 24, rings = 3, lift = 0.002 } = {}) {
  const n = outline.length, cum = [0], ring = [];
  for (let i = 0; i < n; i++) { const a = outline[i], b = outline[(i + 1) % n]; cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  for (let s = 0, i = 0; s < segs; s++) {
    const d = (s / segs) * cum[n]; while (cum[i + 1] < d) i++;
    const t = (d - cum[i]) / (cum[i + 1] - cum[i]), a = outline[i], b = outline[(i + 1) % n];
    ring.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  const cu = ring.reduce((s, p) => s + p[0], 0) / segs, cv = ring.reduce((s, p) => s + p[1], 0) / segs, pos = [], idx = [];
  for (let j = 0; j < rings; j++) { const lam = 1 - j / rings, lf = lift * (j === 0 ? 0.5 : 1); for (const [u, v] of ring) pos.push(...map(cu + (u - cu) * lam, cv + (v - cv) * lam, lf)); }
  pos.push(...map(cu, cv, lift));
  for (let j = 0; j < rings; j++) for (let s = 0; s < segs; s++) {
    const a = j * segs + s, b = j * segs + ((s + 1) % segs);
    if (j < rings - 1) idx.push(a, a + segs, b, b, a + segs, b + segs); else idx.push(a, rings * segs, b);
  }
  return decal(pos, idx, color, outward);
}
/** Tapering band along a spline: ctrl rows [u, v, width]. */
function ribbon(ctrl, map, color, outward, { along = 14, across = 3, lift = 0.002 } = {}) {
  const rows = K.resample(ctrl, along), pos = [], idx = [];
  rows.forEach(([u, v, w], j) => {
    const p = rows[Math.max(0, j - 1)], q = rows[Math.min(along - 1, j + 1)];
    let tu = q[0] - p[0], tv = q[1] - p[1]; const l = Math.hypot(tu, tv) || 1; tu /= l; tv /= l;
    for (let k = 0; k < across; k++) { const f = -1 + (2 * k) / (across - 1); pos.push(...map(u - tv * f * w * 0.5, v + tu * f * w * 0.5, lift * (1 - 0.5 * Math.abs(f)))); }
  });
  for (let j = 0; j < along - 1; j++) for (let k = 0; k < across - 1; k++) { const a = j * across + k, d = a + across; idx.push(a, d, a + 1, a + 1, d, d + 1); }
  return decal(pos, idx, color, outward);
}
const noise = (z, co, s) => 0.97 + 0.05 * K.hash(z * 53, co * 9 + s * 3);
const assemble = (parts) => { const g = K.merge(parts); g.computeBoundingBox(); return g; };

// ───────────── bottlenose dolphin ─────────────

// [z, halfWidth, top, bottom, yOffset, squareness]: short beak, steep rounded melon, max girth ahead of the dorsal, laterally flattened tail stock.
const DOLPHIN = [
  [0.5, 0.004, 0.004, 0.004, -0.012], [0.49, 0.012, 0.009, 0.009, -0.012], [0.474, 0.019, 0.012, 0.012, -0.0125, 2.5],
  [0.455, 0.025, 0.015, 0.014, -0.012, 2.5], [0.436, 0.032, 0.022, 0.018, -0.011], [0.418, 0.046, 0.04, 0.03, -0.008],
  [0.394, 0.06, 0.062, 0.043, -0.004], [0.36, 0.071, 0.079, 0.056, -0.001], [0.3, 0.079, 0.088, 0.068, 0],
  [0.22, 0.083, 0.092, 0.077, 0], [0.12, 0.083, 0.093, 0.08, 0], [0.0, 0.077, 0.089, 0.076, 0],
  [-0.12, 0.062, 0.07, 0.062, 0.002], [-0.24, 0.043, 0.05, 0.043, 0.004], [-0.34, 0.029, 0.036, 0.033, 0.006, 2.2],
  [-0.42, 0.019, 0.028, 0.027, 0.007, 2.2], [-0.47, 0.012, 0.019, 0.019, 0.007, 2.2], [-0.5, 0.006, 0.009, 0.009, 0.007, 2.2],
];
// dorsal [y, leZ, teZ, t] (falcate: leading edge sweeps back, concave trailing edge)
const DOLPHIN_DORSAL = [[0.055, 0.06, -0.11, 0.018], [0.095, 0.042, -0.108, 0.016], [0.12, 0.018, -0.098, 0.013], [0.15, -0.012, -0.095, 0.01], [0.178, -0.05, -0.1, 0.0065], [0.205, -0.098, -0.112, 0.003]];
// pectoral [x, y, leZ, teZ, t]: pointed, swept back
const DOLPHIN_PEC = [[0.045, -0.052, 0.255, 0.17, 0.014], [0.08, -0.068, 0.245, 0.14, 0.012], [0.115, -0.09, 0.225, 0.115, 0.009], [0.15, -0.108, 0.195, 0.095, 0.0065], [0.185, -0.124, 0.15, 0.075, 0.004], [0.212, -0.134, 0.09, 0.062, 0.0025]];
// flukes (right half) [x, leZ, teZ, t, y]: median notch, concave trailing edge, tips swept back and slightly up
const DOLPHIN_FLUKE = [[0, -0.466, -0.52, 0.014, 0.006], [0.012, -0.466, -0.534, 0.0135, 0.0062], [0.035, -0.47, -0.552, 0.012, 0.0068], [0.065, -0.485, -0.575, 0.0095, 0.008], [0.095, -0.51, -0.598, 0.007, 0.0105], [0.12, -0.54, -0.615, 0.0048, 0.0135], [0.14, -0.575, -0.622, 0.0032, 0.017], [0.15, -0.605, -0.624, 0.0015, 0.019]];

/** Bottlenose dolphin: beak with mouth line, rounded melon with blowhole, falcate dorsal, pointed flippers, notched flukes, countershaded grey. */
export function dolphinGeometry() {
  const bs = bodySurface(DOLPHIN);
  const cBack = C(0x46535f), cFlank = C(0x7a8895), cBelly = C(0xe4eaee), cPale = C(0xb4bec6);
  const B1 = curve([[-0.5, 0.55], [-0.3, 0.3], [-0.05, 0.14], [0.1, 0.1], [0.3, 0.3], [0.36, 0.35], [0.46, -0.05], [0.5, -0.2]]);       // back / flank (cape) line
  const B2 = curve([[-0.5, -0.55], [-0.3, -0.42], [0, -0.34], [0.25, -0.3], [0.4, -0.15], [0.5, 0.0]]);                                   // flank / belly line
  const body = K.loft(DOLPHIN, {
    rings: 42, sides: 28,
    colorFn: (c, { z, s, co }) => {
      c.copy(cBack).lerp(cFlank, sm(B1(z) + 0.18, B1(z) - 0.18, s)).lerp(cBelly, sm(B2(z) + 0.2, B2(z) - 0.2, s));
      c.multiplyScalar(noise(z, co, s));
    },
  });
  const parts = [body];

  for (const sx of [1, -1]) {                                                          // eyes
    const [x, y, z] = bs.surf(0.314, sx > 0 ? 0.22 : Math.PI - 0.22);
    parts.push(K.blob([x + sx * 0.001, y, z], [0.0045, 0.0055, 0.0055], 0x14181d, { w: 8, h: 5 }));
  }
  const mouth = []; for (let i = 0; i <= 10; i++) { const t = i / 10, [x, y, z] = bs.surf(0.495 - 0.15 * t, -0.06 + 0.14 * t * t); mouth.push([x, y, z, 0.0015]); }
  const mouthR = K.tube(mouth, { segs: 11, sides: 4, color: 0x36404a }); parts.push(mouthR, K.mirrorX(mouthR));   // mouth line
  const bh = []; for (let i = 0; i <= 6; i++) { const x = (i / 3 - 1) * 0.0075, z = 0.338 - 0.0035 * (1 - (x / 0.0075) ** 2); bh.push([x, bs.topY(z, x) + 0.0004, z, 0.0015]); }
  parts.push(K.tube(bh, { segs: 7, sides: 4, color: 0x1c2228 }));                    // blowhole crescent (horns forward)

  parts.push(K.fin(medianFin(DOLPHIN_DORSAL), { side: [1, 0, 0], span: 10, chord: 8, color: 0x424f5b }));
  const pec = K.fin(pairFin(DOLPHIN_PEC), { side: [0.44, 0.9, 0], span: 8, chord: 8, color: 0x424f5b, colorFn: (c, { up, v }) => { if (!up) c.lerp(cPale, 0.55 * (1 - 0.4 * v)); } });
  parts.push(pec, K.mirrorX(pec));
  parts.push(K.fin(flukes(DOLPHIN_FLUKE), { side: [0, 1, 0], span: 20, chord: 10, color: 0x424f5b, colorFn: (c, { up, u }) => { if (!up) c.lerp(cPale, 0.5 * (1 - 0.5 * u)); } }));
  return assemble(parts);
}

// ───────────── orca ─────────────

// bulky torso (deeper and wider than the dolphin), blunt rounded head without a beak, powerful tail stock
const ORCA = [
  [0.5, 0.006, 0.006, 0.006, -0.012], [0.494, 0.03, 0.026, 0.02, -0.013], [0.482, 0.052, 0.044, 0.034, -0.012],
  [0.465, 0.07, 0.06, 0.05, -0.01], [0.44, 0.088, 0.078, 0.066, -0.008], [0.4, 0.103, 0.098, 0.084, -0.004],
  [0.34, 0.115, 0.114, 0.098, -0.001], [0.26, 0.122, 0.126, 0.108, 0], [0.14, 0.124, 0.132, 0.114, 0],
  [0.02, 0.12, 0.13, 0.112, 0], [-0.1, 0.104, 0.113, 0.098, 0.001], [-0.22, 0.08, 0.088, 0.076, 0.003],
  [-0.32, 0.058, 0.066, 0.056, 0.005], [-0.4, 0.04, 0.05, 0.042, 0.006, 2.2], [-0.455, 0.026, 0.036, 0.028, 0.007, 2.2],
  [-0.49, 0.014, 0.018, 0.016, 0.007, 2.2], [-0.5, 0.008, 0.01, 0.01, 0.007, 2.2],
];
// tall triangular dorsal (adult male), [y, leZ, teZ, t]
const ORCA_DORSAL = [[0.1, 0.06, -0.115, 0.032], [0.15, 0.035, -0.108, 0.027], [0.22, 0.004, -0.098, 0.02], [0.29, -0.026, -0.09, 0.013], [0.34, -0.05, -0.086, 0.008], [0.37, -0.07, -0.087, 0.003]];
// broad paddle pectoral [x, y, leZ, teZ, t]
const ORCA_PEC = [[0.05, -0.055, 0.265, 0.16, 0.03], [0.1, -0.075, 0.262, 0.14, 0.026], [0.15, -0.1, 0.25, 0.115, 0.022], [0.2, -0.125, 0.225, 0.1, 0.016], [0.24, -0.145, 0.19, 0.088, 0.01], [0.262, -0.157, 0.15, 0.092, 0.006], [0.27, -0.162, 0.125, 0.105, 0.003]];
// broad flukes, right half [x, leZ, teZ, t, y]
const ORCA_FLUKE = [[0, -0.465, -0.545, 0.02, 0.007], [0.015, -0.466, -0.56, 0.0195, 0.0072], [0.05, -0.475, -0.585, 0.017, 0.0085], [0.09, -0.5, -0.605, 0.014, 0.01], [0.13, -0.535, -0.622, 0.011, 0.0125], [0.17, -0.575, -0.632, 0.007, 0.016], [0.2, -0.61, -0.636, 0.003, 0.0185]];

/** Orca: black with white eye patch, white chin / belly with posterior flank lobes, grey saddle, tall dorsal, paddle pectorals, broad flukes. */
export function orcaGeometry() {
  const bs = bodySurface(ORCA);
  const black = C(0x0f1317), white = C(0xf0f0ea), grey = C(0x767a80), cPale = C(0xe2e4e0);
  // white belly band below s = B(z) (s = sin of the ring angle); the chin and posterior flank lobe are patches
  const B = curve([[-0.5, -0.5], [-0.42, -0.42], [-0.1, -0.36], [0.2, -0.4], [0.5, -0.55]]);
  const body = K.loft(ORCA, {
    rings: 42, sides: 28,
    colorFn: (c, { z, s, co }) => {
      c.copy(black).lerp(white, sm(B(z) + 0.09, B(z) - 0.09, s));
      c.multiplyScalar(noise(z, co, s));
    },
  });
  const parts = [body];
  const radial = (p) => [p.x, p.y, 0], onBody = (z, a, lift) => bs.surf(z, a, lift);
  const mouthAng = curve([[0.37, 0.0], [0.385, -0.02], [0.41, -0.12], [0.44, -0.3], [0.47, -0.43], [0.497, -0.52]]);  // mouth line: ring angle by z
  // grey saddle behind the dorsal fin, wrapping over the back [z, ring angle]
  parts.push(patch([[-0.12, 0.55], [-0.11, 1.0], [-0.125, 1.57], [-0.11, 2.14], [-0.12, 2.59], [-0.2, 2.55], [-0.26, 2.1], [-0.275, 1.57], [-0.26, 1.04], [-0.2, 0.6]], onBody, grey, radial, { segs: 28, rings: 3, lift: 0.0018 }));
  // white posterior flank lobe: rises from the belly band and tapers toward the tail
  const lobe = patch([[-0.055, -0.6], [-0.075, -0.1], [-0.1, 0.2], [-0.14, 0.36], [-0.2, 0.3], [-0.28, 0.17], [-0.36, 0.0], [-0.43, -0.2], [-0.43, -0.6], [-0.3, -0.7], [-0.15, -0.7]], onBody, white, radial, { segs: 26, rings: 2, lift: 0.002 });
  parts.push(lobe, K.mirrorX(lobe));
  // white chin: bounded above by the mouth line, running back as the throat into the belly band
  const chin = patch([[0.497, -0.52], [0.47, -0.43], [0.44, -0.3], [0.41, -0.12], [0.385, -0.02], [0.37, 0.0], [0.33, -0.08], [0.28, -0.2], [0.23, -0.32], [0.2, -0.42], [0.2, -0.85], [0.3, -0.9], [0.42, -0.85], [0.495, -0.7]], onBody, white, radial, { segs: 30, rings: 2, lift: 0.002 });
  parts.push(chin, K.mirrorX(chin));
  // eye patch: teardrop above and behind the eye, long axis rising toward the rear
  const outline = []; const tilt = 0.42;
  for (let i = 0; i < 20; i++) {
    const th = (i / 20) * Math.PI * 2, ex = 0.054 * Math.cos(th), ey = 0.021 * Math.sin(th) * (1 - 0.3 * Math.cos(th));
    outline.push([0.335 - ex * Math.cos(tilt) + ey * Math.sin(tilt), 0.46 + (ex * Math.sin(tilt) + ey * Math.cos(tilt)) / 0.1]);
  }
  const eyeR = patch(outline, onBody, white, radial, { segs: 20, rings: 3, lift: 0.0022 });
  parts.push(eyeR, K.mirrorX(eyeR));
  for (const sx of [1, -1]) {                                                          // eye just in front of the patch
    const [x, y, z] = bs.surf(0.404, sx > 0 ? 0.2 : Math.PI - 0.2, 0.001);
    parts.push(K.blob([x, y, z], [0.0055, 0.006, 0.006], 0x050607, { w: 8, h: 5 }));
  }
  const mouth = []; for (let i = 0; i <= 12; i++) { const z = 0.494 - 0.124 * (i / 12), [x, y, zz] = bs.surf(z, mouthAng(z), 0.0004); mouth.push([x, y, zz, 0.0015]); }
  const mouthR = K.tube(mouth, { segs: 13, sides: 4, color: 0x2c3137 }); parts.push(mouthR, K.mirrorX(mouthR));

  parts.push(K.fin(medianFin(ORCA_DORSAL), { side: [1, 0, 0], span: 10, chord: 8, color: 0x0f1317 }));
  const pec = K.fin(pairFin(ORCA_PEC), { side: [0.45, 0.89, 0], span: 9, chord: 8, color: 0x0f1317, colorFn: (c, { up, v }) => { if (!up) c.lerp(cPale, 0.5 * sm(0.7, 0.0, v)); } });
  parts.push(pec, K.mirrorX(pec));
  parts.push(K.fin(flukes(ORCA_FLUKE), { side: [0, 1, 0], span: 16, chord: 10, color: 0x0f1317, colorFn: (c, { up }) => { if (!up) c.lerp(white, 0.8); } }));
  return assemble(parts);
}

// ───────────── manta ─────────────

const MANTA_LE = [0.236, 0.234, 0.22, 0.19, 0.14, 0.09, 0.03, -0.04, -0.125];                    // leading edge z at a = |x| = 0, 1/16 .. 8/16 (convex, swept back, falcate tip)
const MANTA_TE = [-0.138, -0.132, -0.115, -0.092, -0.072, -0.072, -0.086, -0.104, -0.125];       // trailing edge z (concave between the body and the tip)
const tabulate = (zs) => { const t = K.resample(zs.map((z) => [z]), 401); return (a) => { const u = Math.min(1, Math.max(0, a / 0.5)) * 400, i = Math.min(399, Math.floor(u)); return t[i][0] + (t[i + 1][0] - t[i][0]) * (u - i); }; };

/** Manta ray: flat diamond wings with falcate tips (span 1 along x, nose +z), cephalic lobes, terminal mouth, whip tail; shoulder chevrons, white belly with gill slits. */
export function mantaGeometry() {
  const zLE = tabulate(MANTA_LE), zTE = tabulate(MANTA_TE);
  const yB = (a) => -0.016 * Math.pow(2 * a, 2.2);                                                  // wings droop gently toward the tips
  const T = (a) => 0.021 * Math.pow(Math.max(0, 1 - 2 * a), 1.4) + 0.031 * Math.exp(-((a / 0.085) ** 2));  // top thickness: thin wing, raised body
  const prof = (v) => 2.375 * Math.pow(v, 0.8) * Math.pow(1 - v, 0.5);                                // chord section: blunt leading edge, sharp trailing edge
  const surfY = (x, z, up) => { const a = Math.min(0.5, Math.abs(x)), te = zTE(a), v = Math.min(1, Math.max(0, (z - te) / (zLE(a) - te))), h = T(a) * prof(v); return yB(a) + (up ? h : -0.55 * h); };
  const dark = C(0x151b23), mid = C(0x2c3947), white = C(0xeff2f4), trim = C(0x434d57), cc = new THREE.Color();

  // wing + body: one closed surface of chordwise rings (trailing edge -> top -> leading edge -> bottom), tips collapsed to points
  const Nh = 26, M = 13, R = 2 * M, vs = Array.from({ length: M + 1 }, (_, k) => (1 - Math.cos((Math.PI * k) / M)) / 2);
  const pos = [], col = [], idx = [], start = [];
  for (let k = 0; k <= 2 * Nh; k++) {
    const x = -0.5 + k / (2 * Nh), a = Math.abs(x), te = zTE(a), le = zLE(a);
    start.push(pos.length / 3);
    if (k === 0 || k === 2 * Nh) { pos.push(x, yB(a), le); col.push(dark.r, dark.g, dark.b); continue; }
    for (let q = 0; q < R; q++) {
      const top = q <= M, v = vs[top ? q : 2 * M - q], z = te + v * (le - te), h = T(a) * prof(v);
      pos.push(x, yB(a) + (top ? h : -0.55 * h), z);
      if (top) { cc.copy(dark).lerp(mid, 0.25 * sm(0.1, 0.5, a) + 0.35 * sm(0.25, 0, v)); cc.multiplyScalar(0.94 + 0.12 * K.hash(x * 70, z * 70)); }
      else cc.copy(white).lerp(trim, Math.max(0.9 * sm(0.1, 0, v), 0.9 * sm(0.44, 0.5, a)));
      col.push(cc.r, cc.g, cc.b);
    }
  }
  for (let k = 0; k < 2 * Nh; k++) {
    const A = start[k], Bn = start[k + 1];
    for (let q = 0; q < R; q++) {
      const q1 = (q + 1) % R;
      if (k === 0) idx.push(A, Bn + q, Bn + q1);
      else if (k === 2 * Nh - 1) idx.push(Bn, A + q1, A + q);
      else idx.push(A + q, Bn + q, A + q1, A + q1, Bn + q, Bn + q1);
    }
  }
  let vol = 0; for (let i = 0; i < idx.length; i += 3) { const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]].map((j) => new THREE.Vector3(pos[j * 3], pos[j * 3 + 1], pos[j * 3 + 2])); vol += a.dot(b.clone().cross(c)); }
  if (vol < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  const wing = new THREE.BufferGeometry();
  wing.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); wing.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  wing.setIndex(idx); wing.computeVertexNormals();
  const parts = [wing];

  // cephalic lobes: rolled head fins either side of the mouth, reaching forward and curling inward [z, outerX, innerX, y, t]
  const lobeRows = [[0.2, 0.115, 0.05, 0, 0.012], [0.235, 0.112, 0.056, -0.004, 0.012], [0.27, 0.105, 0.059, -0.012, 0.01], [0.3, 0.096, 0.062, -0.02, 0.008], [0.33, 0.084, 0.064, -0.028, 0.004]];
  const lobe = K.fin(lobeRows.map(([z, xo, xi, y, t]) => ({ le: [xo, y, z], te: [xi, y, z], t })), { side: [0, 1, 0], span: 7, chord: 6, color: 0x2a3441, colorFn: (c, { up }) => { if (!up) c.lerp(white, 0.45); } });
  parts.push(lobe, K.mirrorX(lobe));

  // terminal mouth: dark gape under the leading edge between the lobes
  const gape = []; for (let i = 0; i < 16; i++) { const th = (i / 16) * Math.PI * 2, ct = Math.cos(th), st = Math.sin(th); gape.push([0.058 * Math.sign(ct) * Math.pow(Math.abs(ct), 0.6), 0.217 + 0.016 * Math.sign(st) * Math.pow(Math.abs(st), 0.8)]); }
  parts.push(patch(gape, (x, z, lift) => [x, surfY(x, z, false) - lift, z], 0x2a2f36, () => [0, -1, 0], { segs: 16, rings: 2, lift: 0.002 }));
  // five gill slits per side, slanting forward toward the outer ends
  const slits = [];
  for (let i = 0; i < 5; i++) {
    const z0 = 0.105 - 0.035 * i, x0 = 0.04 + 0.006 * i, x1 = 0.125 - 0.008 * i, pts = [];
    for (let j = 0; j < 4; j++) { const f = j / 3, x = x0 + (x1 - x0) * f, z = z0 + 0.014 * f * f; pts.push([x, surfY(x, z, false) - 0.0004, z, 0.0021 * (j === 0 || j === 3 ? 0.7 : 1)]); }
    slits.push(K.tube(pts, { segs: 4, sides: 3, color: 0x2b323a }));
  }
  for (const s of slits) parts.push(s, K.mirrorX(s));
  // belly spots (individual markings), irregular small ovals
  for (const [x, z, r] of [[0.06, -0.085, 0.012], [0.12, -0.065, 0.008], [-0.07, -0.1, 0.01], [-0.15, -0.045, 0.007], [0.02, -0.108, 0.007], [0.1, -0.1, 0.006], [-0.03, -0.05, 0.006], [-0.12, -0.095, 0.006], [0.17, -0.03, 0.005], [-0.2, -0.03, 0.005]]) {
    if (z < zTE(Math.abs(x)) + r + 0.006) continue;
    const o = []; for (let i = 0; i < 8; i++) { const th = (i / 8) * Math.PI * 2; o.push([x + r * Math.cos(th) * (1 + 0.25 * Math.sin(3 * th + x * 90)), z + 0.8 * r * Math.sin(th) * (1 + 0.25 * Math.cos(2 * th + z * 90))]); }
    parts.push(patch(o, (u, v, lift) => [u, surfY(u, v, false) - lift, v], 0x39424b, () => [0, -1, 0], { segs: 8, rings: 2, lift: 0.0018 }));
  }
  // pale shoulder chevrons on the back [x, z, width]
  const chev = ribbon([[0.035, 0.09, 0.03], [0.09, 0.105, 0.06], [0.15, 0.085, 0.058], [0.21, 0.04, 0.03], [0.255, 0.0, 0.004]], (x, z, lift) => [x, surfY(x, z, true) + lift, z], 0xe3e8ea, () => [0, 1, 0], { along: 14, across: 3, lift: 0.002 });
  parts.push(chev, K.mirrorX(chev));

  // whip tail with a tiny dorsal fin at its root
  parts.push(K.tube([[0, 0.003, -0.09, 0.015], [0, 0.002, -0.14, 0.012], [0, 0, -0.22, 0.0078], [0, 0, -0.34, 0.0052], [0, 0, -0.48, 0.003], [0, 0, -0.58, 0.0018], [0, 0, -0.62, 0.0007]], { segs: 14, sides: 6, color: 0x1b222a, colorFn: (c, { s }) => { c.lerp(C(0x7b838b), sm(0.1, -0.7, s)); } }));
  const dfin = K.fin(medianFin([[0.004, -0.105, -0.15, 0.01], [0.03, -0.115, -0.152, 0.007], [0.052, -0.128, -0.153, 0.004], [0.066, -0.142, -0.155, 0.0015]]), { side: [1, 0, 0], span: 5, chord: 6, color: 0x1b222a });
  dfin.userData.median = false;                                                                          // keep its shape: the thin wing under it must not pull it flat
  parts.push(dfin);
  return assemble(parts);
}
