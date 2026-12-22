import * as THREE from 'three';
import { loft, fin, tube, blob, hash, smooth } from './kit.js';
import { surfaceTools, pfin, merged, mirrored, blotch, eyes } from './pinnipeds.js';
import { disc } from './dugong.js';

/**
 * West Indian manatee (Trichechus manatus, see src/groups/manatee.js). Conventions of src/models/kit.js: nose +z, body length ~1 (nose +0.5, paddle tip -0.5), y up, x = left/right, vertex colours.
 * Round grey-brown barrel with wrinkled skin, algae specks and pale propeller scars on the back, a small head with a blunt, square snout and two bristled upper-lip pads, tiny eyes,
 * nostrils on top of the snout, broad flipper arms with four nails at the tip, NO dorsal fin and a single broad rounded paddle for a tail (horizontal, not notched: the dugong has a fluke).
 */

const C = (hex) => new THREE.Color(hex);

// [z, halfWidth, top, bottom, yOffset, squareness]: a plump, round barrel; the head droops a little and ends in a blunt, boxy snout, the tail stock is thick and flattens into the paddle
const MANATEE = [
  [0.5, 0.012, 0.01, 0.012, -0.062],
  [0.496, 0.034, 0.026, 0.04, -0.064, 2.3],
  [0.484, 0.055, 0.044, 0.062, -0.062, 2.3],
  [0.462, 0.07, 0.062, 0.078, -0.056, 2.2],
  [0.43, 0.082, 0.078, 0.088, -0.044],
  [0.38, 0.093, 0.093, 0.097, -0.026],
  [0.31, 0.104, 0.108, 0.104, -0.011],
  [0.2, 0.116, 0.12, 0.109, -0.002],
  [0.06, 0.12, 0.122, 0.11, 0],
  [-0.06, 0.115, 0.117, 0.105, 0],
  [-0.17, 0.098, 0.1, 0.09, 0],
  [-0.26, 0.076, 0.08, 0.07, 0.002],
  [-0.33, 0.056, 0.058, 0.05, 0.004],
  [-0.385, 0.044, 0.03, 0.026, 0.006, 2.2],
  [-0.42, 0.04, 0.016, 0.014, 0.006, 2.0],
  [-0.46, 0.022, 0.009, 0.008, 0.006, 2.0],
];
// broad flipper (right side) [x, y, leZ, teZ, t]: a paddle with a rounded, wide tip, held out and down
const FLIPPER = [[0.09, -0.07, 0.26, 0.16, 0.03], [0.14, -0.098, 0.268, 0.13, 0.022], [0.19, -0.118, 0.262, 0.1, 0.016], [0.235, -0.13, 0.24, 0.08, 0.011], [0.268, -0.136, 0.205, 0.085, 0.007], [0.288, -0.139, 0.17, 0.105, 0.003]];
// the tail paddle (right half) [x, y, leZ, teZ, t]: one broad spoon, rounded at the corners, no notch
const PADDLE = [[-0.012, 0.0, -0.35, -0.53, 0.034], [0.05, 0.002, -0.352, -0.545, 0.026], [0.1, 0.005, -0.362, -0.55, 0.016], [0.14, 0.008, -0.385, -0.545, 0.009], [0.165, 0.01, -0.425, -0.525, 0.005], [0.178, 0.011, -0.465, -0.48, 0.002]];
// propeller scars on the back: groups of parallel slashes [x, z, angle (0 = along the body), length, count]
const SCARS = [[0.045, 0.12, 0.95, 0.12, 3], [-0.05, -0.08, 0.7, 0.1, 2], [0.07, -0.02, 1.2, 0.09, 3], [-0.03, 0.27, 0.55, 0.07, 2]];

/** distance from (x, z) to the nearest scar slash of the back (0 on a slash line) */
function scarDist(x, z) {
  let best = 1;
  for (const [cx, cz, a, len, n] of SCARS) {
    const ca = Math.cos(a), sa = Math.sin(a);
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * 0.014, px = cx + ca * off, pz = cz - sa * off;   // parallel lines, offset sideways
      const dx = x - px, dz = z - pz, along = dx * sa + dz * ca, side = Math.abs(dx * ca - dz * sa);
      if (Math.abs(along) < len / 2) best = Math.min(best, side);
    }
  }
  return best;
}

export function manateeGeometry({ rings = 64, sides = 32 } = {}) {
  const T = surfaceTools(MANATEE);
  const back = C(0x6c685f), flank = C(0x7a756b), belly = C(0x948e82), dark = C(0x4a463f), pale = C(0xb4ad9c), head = C(0x77726a), lip = C(0x8a7d70), lipDark = C(0x453a33), algae = C(0x5d6a47), scar = C(0xc2bba9);
  const body = loft(MANATEE, {
    rings, sides, back: 0x6c685f, belly: 0x948e82,
    colorFn: (c, { x, y, z, s }) => {
      c.copy(back).lerp(flank, smooth(0.85, 0.0, s) * 0.85).lerp(belly, smooth(-0.05, -0.75, s));                          // grey-brown back, paler flanks and belly
      c.lerp(dark, 0.35 * blotch(x, y, z * 1.3, 0.07, 0.55, 5, 0.7, 0.3, 0.25) * smooth(-0.6, 0.6, s));                    // soft darker mottling
      c.lerp(algae, 0.45 * blotch(x, y, z * 0.8, 0.045, 0.34, 17, 0.5, 0.2, 0.25) * smooth(0.1, 0.8, s));                  // green algae specks on the back
      const fold = 0.5 + 0.5 * Math.sin(z * 150 + 3 * Math.sin(x * 38 + y * 22));
      c.lerp(dark, 0.16 * smooth(0.55, 1, fold) * smooth(0.45, 0.2, Math.abs(z - 0.32)));                                  // skin folds of the neck
      if (s > 0.3) c.lerp(scar, 0.45 * smooth(0.022, 0.004, scarDist(x, z)));                                              // propeller scars
      if (z > 0.3) c.lerp(head, 0.4 * smooth(0.3, 0.45, z) * smooth(-0.4, 0.5, s));
      if (z < -0.3) c.lerp(dark, 0.4 * smooth(-0.3, -0.42, z));
      c.multiplyScalar(0.94 + 0.1 * hash(z * 67, y * 47 + x * 21));
    },
  });
  const parts = [body];
  eyes(parts, T, 0.405, 0.3, 0.0072, 0.985, 0x9a9488);
  for (const sx of [1, -1]) {   // nostrils: two short slits on top of the blunt snout
    const p = T.surf(0.486, sx > 0 ? 1.18 : Math.PI - 1.18, 0.995); parts.push(blob(p, [0.0085, 0.0032, 0.007], 0x1d1814, { w: 6, h: 4 }));
  }
  // the upper lip: two fleshy pads under the snout, each ringed with short, thick bristles
  const rx = 0.04, ry = 0.022, rz = 0.044, tilt = -0.5;
  for (const sx of [1, -1]) {
    const { geo, m } = disc([sx * 0.03, -0.12, 0.466], [rx, ry, rz], tilt, (c, { lx, ly, lz }) => {
      c.copy(lip).lerp(head, smooth(0.1, 0.7, ly) * 0.8);
      c.lerp(lipDark, 0.55 * smooth(0.45, 1.0, -lx * sx) * smooth(0.2, -0.5, ly));      // the groove between the pads
      if (ly < -0.2 && hash(Math.floor(lx * 9) + 3, Math.floor(lz * 9) + sx * 5) > 0.62) c.lerp(lipDark, 0.5);   // bristle follicles
    }, { w: 12, h: 7 });
    parts.push(geo);
    const v = new THREE.Vector3(), q = new THREE.Vector3();
    [[0.45, 4], [0.8, 7], [1.0, 10]].forEach(([r, count], ri) => {
      for (let i = 0; i < count; i++) {
        const phi = (i + 0.5 * (ri % 2)) / count * Math.PI * 2, ca = Math.cos(phi), sa = Math.sin(phi);
        const lx = r * ca, lz = r * sa, ly = -Math.sqrt(Math.max(0.02, 1 - r * r));
        const nx = lx / (rx * rx), ny = ly / (ry * ry), nz = lz / (rz * rz), nl = Math.hypot(nx, ny, nz);
        const len = 0.007 + 0.003 * hash(i * 3.1 + ri, sx * 7) + 0.002 * ri;
        v.set(lx * rx, ly * ry, lz * rz).applyMatrix4(m);
        q.set(lx * rx + (nx / nl) * len, ly * ry + (ny / nl) * len * 0.9, lz * rz + (nz / nl) * len).applyMatrix4(m);
        parts.push(tube([[v.x, v.y, v.z, 0.0032], [q.x, q.y, q.z, 0.0013]], { segs: 2, sides: 3, color: 0x9a8a70 }));
      }
    });
  }
  // flippers with four small nails on the rim of the tip
  const fl = fin(pfin(FLIPPER), {
    side: [0.3, 1, 0], span: 6, chord: 6, color: 0x625d54,
    colorFn: (c, { u, v, up }) => { c.lerp(up ? back : belly, up ? 0.6 : 0.5); c.lerp(dark, 0.3 * smooth(0.55, 1, v) * (up ? 1 : 0.5)); },
  });
  const nails = [0.186, 0.162, 0.138, 0.114].map((z, i) => blob([0.28 + 0.002 * (i % 2), -0.1385, z - 0.003 * i], [0.0085, 0.0032, 0.0062], 0xcbc2ad, { w: 6, h: 4 }));
  parts.push(...mirrored([fl, ...nails]));
  // the paddle tail
  const pd = fin(pfin(PADDLE), {
    side: [0, 1, 0], span: 8, chord: 8, color: 0x57534b,
    colorFn: (c, { u, v, up }) => { c.lerp(up ? dark : belly, up ? 0.4 : 0.3); c.lerp(back, 0.25 * smooth(0.9, 0.4, u)); c.multiplyScalar(0.95 + 0.1 * hash(Math.floor(v * 11), Math.floor(u * 6))); },
  });
  parts.push(...mirrored([pd]));
  return merged(parts);
}
