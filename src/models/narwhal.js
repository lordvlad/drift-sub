import * as THREE from 'three';
import { loft, fin, tube, blob, mirrorX, merge, resample, hash, smooth } from './kit.js';

/**
 * Narwhal (Monodon monoceros): spindle body ~1 long without the tusk (nose +z, y up, animal's left = +x), small rounded head with a bulging
 * melon and a tiny downturned mouth, NO dorsal fin (only a low rounded ridge), short rounded flippers whose tips curl up, flukes with a
 * convex trailing edge and forward-swept tips. Mottled grey-black back, pale belly with dark spots. `tusk: true` adds the male's tusk:
 * the long straight left-handed spiral from the left side of the upper jaw (0.46 body lengths visible, it never bends with the body).
 */

const K = (hex) => new THREE.Color(hex);
const sm = smooth;

/** Smooth 3D value noise (0..1) */
export const vn = (x, y, z) => {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), fx = x - xi, fy = y - yi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const h = (i, j, k) => hash(xi + i + (zi + k) * 57, yi + j + (zi + k) * 113);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v), l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v), w);
};

/** surf(z, a, grow): point on the loft surface at body station z and ring angle a (0 = +x, pi/2 = top), pushed out by grow */
export function surface(sections, n = 400) {
  const rows = resample(sections.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 0, s[5] ?? 2]), n);
  return (z, a, grow = 0) => {
    let lo = 0, hi = rows.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (rows[m][0] > z) lo = m; else hi = m; }
    const r = Math.abs(rows[lo][0] - z) < Math.abs(rows[hi][0] - z) ? rows[lo] : rows[hi];
    const [, w, top, bot, yo, p] = r, e = 2 / Math.max(0.5, p), co = Math.cos(a), si = Math.sin(a);
    const x = Math.sign(co) * Math.pow(Math.abs(co), e) * w, y = Math.sign(si) * Math.pow(Math.abs(si), e) * (si >= 0 ? top : bot);
    const len = Math.hypot(x, y) || 1;
    return [x + (x / len) * grow, y + yo + (y / len) * grow, z];
  };
}

// [z, halfWidth, top, bottom, yOffset, squareness]: robust spindle, max girth ahead of the middle, blunt rounded head with the melon above the jaw line, slim tail stock
const NARWHAL = [
  [0.5, 0.008, 0.008, 0.008, -0.012], [0.492, 0.03, 0.026, 0.02, -0.012], [0.478, 0.05, 0.046, 0.034, -0.01],
  [0.458, 0.068, 0.07, 0.05, -0.006], [0.43, 0.082, 0.092, 0.066, 0], [0.38, 0.092, 0.104, 0.078, 0.002],
  [0.3, 0.1, 0.108, 0.09, 0.002], [0.18, 0.102, 0.108, 0.094, 0.001], [0.04, 0.097, 0.103, 0.092, 0],
  [-0.1, 0.082, 0.088, 0.08, 0.001], [-0.22, 0.062, 0.068, 0.062, 0.003], [-0.32, 0.045, 0.052, 0.048, 0.005, 2.2],
  [-0.4, 0.032, 0.04, 0.038, 0.006, 2.2], [-0.455, 0.022, 0.03, 0.03, 0.007, 2.2], [-0.49, 0.012, 0.016, 0.016, 0.007, 2.2],
  [-0.5, 0.007, 0.01, 0.01, 0.007, 2.2],
];
// short, broad, rounded flipper [x, y, leZ, teZ, t]: hangs out and down, the tip curls up
const PEC = [
  [0.05, -0.075, 0.245, 0.15, 0.016], [0.09, -0.095, 0.246, 0.14, 0.014], [0.125, -0.108, 0.24, 0.135, 0.011],
  [0.155, -0.111, 0.23, 0.135, 0.008], [0.18, -0.102, 0.216, 0.14, 0.0055], [0.196, -0.088, 0.2, 0.147, 0.0035], [0.203, -0.078, 0.188, 0.158, 0.002],
];
// flukes, right half [x, leZ, teZ, t, y]: convex trailing edge, tips swept forward ("backwards" fan, as in adults)
const FLUKE = [
  [0, -0.462, -0.528, 0.02, 0.007], [0.012, -0.464, -0.536, 0.0195, 0.0072], [0.04, -0.472, -0.552, 0.0165, 0.0082], [0.075, -0.472, -0.556, 0.0125, 0.0105],
  [0.11, -0.462, -0.538, 0.0085, 0.0135], [0.14, -0.448, -0.505, 0.0052, 0.017], [0.158, -0.436, -0.47, 0.0025, 0.02],
];

/** The tusk: a straight tapered tooth with `K` helical grooves, left-handed (counter-clockwise going away from the head), buried at its root. */
function tuskGeometry(p0, p1, { rings = 28, sides = 12, grooves = 2, turns = 1.8 } = {}) {
  const r0 = 0.0105, ivory = K(0xe0d6bb), stain = K(0x6b5f3f);
  const ax = new THREE.Vector3(...p1).sub(new THREE.Vector3(...p0)), L = ax.length(), dir = ax.clone().normalize();
  const nrm = new THREE.Vector3(0, 1, 0).addScaledVector(dir, -dir.y).normalize(), bi = new THREE.Vector3().crossVectors(dir, nrm);   // bi = dir x up: the animal's right (-x), the viewer's right when looking from behind along the tusk
  const vs = [0, 0.1, ...Array.from({ length: rings - 2 }, (_, i) => 0.14 + 0.86 * (i / (rings - 3)))];
  const pos = [], col = [], idx = [], c = new THREE.Color();
  vs.forEach((v) => {
    const r = r0 * (1 - 0.7 * Math.pow(v, 1.15)), amp = 0.42 * sm(0.14, 0.26, v), phi = Math.PI * 2 * turns * v;
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2, g = Math.pow(0.5 + 0.5 * Math.cos(grooves * (a - phi)), 2);
      const rho = r * (1 - amp * g);
      // viewed from behind looking forward the animal's right is -x: screen angle a runs from "right" through "up", i.e. counter-clockwise
      const ox = -Math.cos(a) * rho, oy = Math.sin(a) * rho;
      pos.push(p0[0] + dir.x * L * v + nrm.x * oy - bi.x * ox, p0[1] + dir.y * L * v + nrm.y * oy - bi.y * ox, p0[2] + dir.z * L * v + nrm.z * oy - bi.z * ox);
      c.copy(ivory).lerp(stain, (g * 0.95 + 0.1 * v) * sm(0.14, 0.24, v)).multiplyScalar(0.96 + 0.08 * hash(v * 31, k));
      col.push(c.r, c.g, c.b);
    }
  });
  const R = vs.length;
  for (let j = 0; j < R - 1; j++) for (let k = 0; k < sides; k++) {
    const a = j * sides + k, b = j * sides + ((k + 1) % sides), d = a + sides, e = b + sides;
    idx.push(a, d, b, b, d, e);
  }
  const ap = pos.length / 3, tip = new THREE.Vector3(...p1).addScaledVector(dir, 0.012);
  pos.push(tip.x, tip.y, tip.z); col.push(col[(R - 1) * sides * 3], col[(R - 1) * sides * 3 + 1], col[(R - 1) * sides * 3 + 2]);
  for (let k = 0; k < sides; k++) idx.push((R - 1) * sides + k, (R - 1) * sides + ((k + 1) % sides), ap);
  // the root cap, buried in the head, faces back
  const rc = pos.length / 3; pos.push(...p0); col.push(col[0], col[1], col[2]);
  for (let k = 0; k < sides; k++) idx.push(rc, (k + 1) % sides, k);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  let vol = 0; for (let i = 0; i < idx.length; i += 3) { const [A, B, C] = [0, 1, 2].map((q) => new THREE.Vector3(pos[idx[i + q] * 3], pos[idx[i + q] * 3 + 1], pos[idx[i + q] * 3 + 2])); vol += A.dot(B.clone().cross(C)); }
  if (vol < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export function narwhalGeometry({ tusk = true } = {}) {
  const surf = surface(NARWHAL);
  const dark = K(0x2c3137), mid = K(0x6c7278), pale = K(0xc9cbc4), belly = K(0xe7e3d6), spot = K(0x565c63), cPale = K(0xdcdad0);
  const body = loft(NARWHAL, {
    rings: 50, sides: 26,
    colorFn: (c, { x, y, z, s }) => {
      const head = sm(0.28, 0.42, z), tail = sm(-0.2, -0.45, z);
      const flank = sm(0.65, -0.1, s), b = sm(0.0, -0.5, s) * (1 - 0.55 * tail);
      const n1 = vn(x * 15 + 1.3, y * 15, z * 12), n2 = vn(x * 22, y * 22 + 4.1, z * 17 + 9.7), n3 = vn(x * 24 + 7, y * 24, z * 20 + 2);
      c.copy(dark).lerp(mid, sm(0.42, 0.7, n1) * (0.85 - 0.3 * head));                          // mottled grey-black back
      c.lerp(pale, sm(0.6, 0.78, n2) * (0.25 + 0.55 * flank) * (1 - 0.65 * head) * (1 - 0.5 * tail));   // paler blotches, thickest down the flanks
      c.lerp(belly, b);                                                                       // pale belly
      c.lerp(spot, sm(0.36, 0.26, n3) * (0.12 + 0.75 * b) * (1 - 0.4 * head));                 // dark spots on the belly and flanks
      c.multiplyScalar(0.97 + 0.05 * hash(z * 53, s * 9 + x * 40));
    },
  });
  const parts = [body];

  for (const sx of [1, -1]) {                                                          // eyes: small, above the mouth corner
    const [x, y, z] = surf(0.412, sx > 0 ? 0.02 : Math.PI - 0.02, 0.001);
    parts.push(blob([x, y, z], [0.0045, 0.005, 0.005], 0x080a0c, { w: 8, h: 5 }));
  }
  const mouth = []; for (let i = 0; i <= 10; i++) { const t = i / 10, z = 0.497 - 0.064 * t, [x, y, zz] = surf(z, -0.14 - 0.14 * t * t, 0.0004); mouth.push([x, y, zz, 0.0014]); }
  const mouthR = tube(mouth, { segs: 11, sides: 4, color: 0x3a3f45 }); parts.push(mouthR, mirrorX(mouthR));   // small, slightly downturned mouth
  const bh = []; for (let i = 0; i <= 6; i++) { const x = (i / 3 - 1) * 0.0075, [, y] = surf(0.345, Math.PI / 2, 0); bh.push([x, y + 0.0004, 0.345 - 0.003 * (1 - (x / 0.0075) ** 2), 0.0015]); }
  parts.push(tube(bh, { segs: 7, sides: 4, color: 0x1a1e22 }));                          // blowhole crescent

  // no dorsal fin: a low rounded ridge along the back, from mid-body toward the tail
  const ridge = []; for (let i = 0; i <= 9; i++) { const z = 0.1 - 0.5 * (i / 9), [, y] = surf(z, Math.PI / 2, 0), h = Math.pow(Math.sin(Math.PI * Math.pow(i / 9, 0.7)), 0.8); ridge.push([0, y - 0.002, z, 0.0025 + 0.0095 * h]); }
  parts.push(tube(ridge, { segs: 14, sides: 6, color: 0x2c3137 }));

  const pec = fin(PEC.map(([x, y, le, te, t]) => ({ le: [x, y, le], te: [x, y, te], t })), { side: [0.3, 0.95, 0], span: 8, chord: 8, color: 0x353a40, colorFn: (c, { up, v }) => { if (!up) c.lerp(cPale, 0.5 * (1 - 0.5 * v)); } });
  parts.push(pec, mirrorX(pec));
  const half = FLUKE.map(([x, le, te, t, y]) => ({ le: [x, y, le], te: [x, y, te], t }));
  const flukes = [...FLUKE.slice(1).reverse().map(([x, le, te, t, y]) => ({ le: [-x, y, le], te: [-x, y, te], t })), ...half];
  parts.push(fin(flukes, { side: [0, 1, 0], span: 13, chord: 10, color: 0x2e3338, colorFn: (c, { up, u }) => { if (!up) c.lerp(cPale, 0.55 * (1 - 0.5 * u)); } }));

  if (tusk) parts.push(tuskGeometry([0.022, -0.012, 0.42], [0.052, -0.026, 0.955]));
  const g = merge(parts); g.computeBoundingBox();
  return g;
}
