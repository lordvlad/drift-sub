import * as THREE from 'three';
import { loft, fin, tube, blob, mirrorX, merge, hash, smooth } from './kit.js';
import { vn, surface } from './narwhal.js';

/**
 * Beluga (Delphinapterus leucas): stocky creamy-white body ~1 long (nose +z, y up, animal's left = +x), small head with a large round bulging melon
 * above a short beak, a visible neck crease (the neck vertebrae are not fused, so the head turns), NO dorsal fin (only a low dorsal ridge),
 * broad paddle flippers whose tips curl up, wide flukes with a convex trailing edge and a median notch. Adults are white; calves are grey
 * (the pod tints them with the instance colour).
 * The pod material (makeCreatureMaterial { head }) bends the front of the body about HEAD_PIVOT so the head can turn toward the sub.
 */

const K = (hex) => new THREE.Color(hex);
const sm = smooth;

/** z of the neck crease: the pod shader rotates everything ahead of it as the head turns */
export const HEAD_PIVOT = 0.325;

// [z, halfWidth, top, bottom, yOffset, squareness]: plump spindle, max girth just ahead of the middle, short beak under a steep round melon, neck crease behind the head, slim tail stock
const BELUGA = [
  [0.5, 0.006, 0.006, 0.006, -0.05], [0.492, 0.02, 0.014, 0.014, -0.05], [0.475, 0.036, 0.026, 0.026, -0.048],
  [0.455, 0.054, 0.05, 0.034, -0.04], [0.435, 0.076, 0.098, 0.046, -0.024], [0.41, 0.092, 0.118, 0.064, -0.012],
  [0.38, 0.099, 0.114, 0.082, -0.006], [0.35, 0.099, 0.102, 0.09, -0.003], [0.325, 0.097, 0.095, 0.09, 0],
  [0.298, 0.114, 0.116, 0.102, 0], [0.2, 0.13, 0.13, 0.114, 0.002], [0.06, 0.134, 0.132, 0.118, 0.002],
  [-0.08, 0.118, 0.118, 0.108, 0.002], [-0.2, 0.09, 0.093, 0.086, 0.003], [-0.3, 0.064, 0.07, 0.065, 0.004],
  [-0.38, 0.042, 0.049, 0.046, 0.005, 2.2], [-0.44, 0.028, 0.035, 0.035, 0.006, 2.2], [-0.485, 0.014, 0.018, 0.018, 0.007, 2.2],
  [-0.5, 0.007, 0.01, 0.01, 0.007, 2.2],
];
// broad rounded paddle [x, y, leZ, teZ, t]: hangs out and down, the tip curls up
const PEC = [
  [0.06, -0.075, 0.268, 0.145, 0.019], [0.1, -0.094, 0.268, 0.13, 0.016], [0.14, -0.106, 0.258, 0.118, 0.013],
  [0.178, -0.112, 0.245, 0.113, 0.0095], [0.21, -0.112, 0.23, 0.117, 0.0068], [0.235, -0.104, 0.212, 0.124, 0.0046],
  [0.253, -0.092, 0.195, 0.134, 0.0026], [0.259, -0.08, 0.18, 0.146, 0.0012],
];
// flukes, right half [x, leZ, teZ, t, y]: wide, convex trailing edge with a median notch, tips curl up a little
const FLUKE = [
  [0, -0.462, -0.53, 0.02, 0.007], [0.012, -0.462, -0.546, 0.0195, 0.0072], [0.04, -0.466, -0.572, 0.0165, 0.0085], [0.075, -0.466, -0.58, 0.0125, 0.0115],
  [0.11, -0.456, -0.567, 0.0085, 0.0155], [0.14, -0.442, -0.53, 0.0052, 0.02], [0.162, -0.43, -0.486, 0.0025, 0.026],
];

export function belugaGeometry() {
  const surf = surface(BELUGA);
  const white = K(0xf2f3f1), belly = K(0xf9faf8), shade = K(0xd4d9db), crease = K(0xb4b8bb), ridgeC = K(0xced3d4), cPale = K(0xe3e6e6);
  const body = loft(BELUGA, {
    rings: 54, sides: 28,
    colorFn: (c, { x, y, z, s }) => {
      const tail = sm(-0.2, -0.45, z), back = sm(0.2, 0.8, s);
      const n1 = vn(x * 11 + 3.1, y * 11, z * 9), n2 = vn(x * 26, y * 26 + 5.7, z * 20 + 1.3);
      c.copy(white).lerp(belly, sm(0.0, -0.6, s));                                    // creamy white, a touch brighter below
      c.lerp(shade, back * (0.25 + 0.35 * sm(0.4, 0.75, n1)) + 0.25 * tail);          // greyer back, flanks and tail stock
      c.lerp(shade, sm(0.62, 0.8, n2) * 0.22);                                        // faint scuffs
      c.lerp(crease, 0.55 * Math.exp(-Math.pow((z - 0.322) / 0.012, 2)));             // the neck crease reads as a soft grey line
      c.multiplyScalar(0.98 + 0.04 * hash(z * 53, s * 9 + x * 40));
    },
  });
  const parts = [body];

  for (const sx of [1, -1]) {                                                          // eyes: small and dark, above and behind the mouth corner
    const [x, y, z] = surf(0.392, sx > 0 ? 0.0 : Math.PI, 0.001);
    parts.push(blob([x, y, z], [0.0045, 0.005, 0.005], 0x0a0c0e, { w: 8, h: 5 }));
  }
  const mouth = []; for (let i = 0; i <= 12; i++) { const t = i / 12, z = 0.494 - 0.092 * t, [x, y, zz] = surf(z, -0.2 - 0.12 * Math.sin(t * Math.PI) - 0.16 * t * t, 0.0004); mouth.push([x, y, zz, 0.0014]); }
  const mouthR = tube(mouth, { segs: 13, sides: 4, color: 0x7d7f80 }); parts.push(mouthR, mirrorX(mouthR));   // short beak with a gentle "smile"
  const bh = []; for (let i = 0; i <= 6; i++) { const x = (i / 3 - 1) * 0.008, [, y] = surf(0.31, Math.PI / 2, 0); bh.push([x, y + 0.0004, 0.31 - 0.003 * (1 - (x / 0.008) ** 2), 0.0015]); }
  parts.push(tube(bh, { segs: 7, sides: 4, color: 0x45484a }));                          // blowhole crescent

  // no dorsal fin: a low ridge along the back from mid-body to the tail stock
  const ridge = []; for (let i = 0; i <= 10; i++) { const z = 0.08 - 0.5 * (i / 10), [, y] = surf(z, Math.PI / 2, 0), h = Math.pow(Math.sin(Math.PI * Math.pow(i / 10, 0.65)), 0.8); ridge.push([0, y - 0.003, z, 0.003 + 0.011 * h]); }
  parts.push(tube(ridge, { segs: 16, sides: 6, color: ridgeC }));

  const pec = fin(PEC.map(([x, y, le, te, t]) => ({ le: [x, y, le], te: [x, y, te], t })), { side: [0.3, 0.95, 0], span: 10, chord: 8, color: 0xc7c7bf, colorFn: (c, { up, u, v }) => { c.lerp(cPale, up ? 0.2 : 0.55 * (1 - 0.5 * v)); c.lerp(shade, 0.35 * u * v); } });
  parts.push(pec, mirrorX(pec));
  const half = FLUKE.map(([x, le, te, t, y]) => ({ le: [x, y, le], te: [x, y, te], t }));
  const flukes = [...FLUKE.slice(1).reverse().map(([x, le, te, t, y]) => ({ le: [-x, y, le], te: [-x, y, te], t })), ...half];
  parts.push(fin(flukes, { side: [0, 1, 0], span: 13, chord: 10, color: 0xc3c3bb, colorFn: (c, { up, u }) => { if (!up) c.lerp(cPale, 0.5 * (1 - 0.5 * u)); } }));

  const g = merge(parts); g.computeBoundingBox();
  return g;
}
