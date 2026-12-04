import * as THREE from 'three';
import { loft, fin, tube, blob, hash, smooth } from './kit.js';
import { surfaceTools, pfin, merged, mirrored, blotch, eyes } from './pinnipeds.js';

/**
 * Ocean sunfish, Mola mola (see src/groups/sunfish.js). Conventions of src/models/kit.js (nose +z, y up, x = left / right, vertex colours), except for the scale:
 * the fish is a tall disc, so the model is one unit HIGH from the tip of the dorsal fin to the tip of the anal fin (y = +-0.5) and about 0.7 long (snout +0.31, back of the clavus -0.34).
 * Its parts: a laterally flattened disc body, no tail but the clavus (a short, scalloped rudder), tall swept dorsal and anal fins above and below, a small beaked mouth,
 * a round eye, a small paddle-like pectoral fin on each flank. Silvery grey-brown skin with pale and dark mottles, rough and a little darker on the head and back.
 */

const C = (hex) => new THREE.Color(hex);

const BODY = [
  [0.31, 0.004, 0.004, 0.004, -0.012], [0.303, 0.02, 0.032, 0.028, -0.012], [0.285, 0.036, 0.075, 0.07, -0.01], [0.25, 0.05, 0.135, 0.125, -0.004],
  [0.2, 0.064, 0.19, 0.18, 0], [0.12, 0.076, 0.228, 0.223, 0], [0.02, 0.08, 0.24, 0.24, 0], [-0.08, 0.072, 0.24, 0.24, 0],
  [-0.16, 0.052, 0.228, 0.228, 0], [-0.225, 0.028, 0.216, 0.216, 0, 2.6], [-0.262, 0.013, 0.205, 0.205, 0, 3],
];

/** Same shape mirrored top-to-bottom (the clavus' lower half). */
function mirrorY(g) {
  const m = g.clone(); m.scale(1, -1, 1);
  const ix = m.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  m.index.needsUpdate = true; m.computeVertexNormals();
  return m;
}

export function sunfishGeometry({ rings = 38, sides = 20 } = {}) {
  const T = surfaceTools(BODY), flank = C(0xa3a49f), dorsal = C(0x7a756c), belly = C(0xc6c4bb), pale = C(0xdcd8ca), dark = C(0x57534d), head = C(0x857a69);
  const body = loft(BODY, {
    rings, sides, back: 0x8f908c, belly: 0xb4b2aa,
    colorFn: (c, { x, y, z }) => {
      const h = y / 0.24;
      c.copy(flank).lerp(dorsal, smooth(0.15, 1, h) * 0.85).lerp(belly, smooth(-0.1, -1, h) * 0.8);
      c.lerp(head, 0.3 * smooth(0.12, 0.3, z));                                                              // browner, plainer head
      c.lerp(pale, 0.85 * blotch(x, y, z, 0.11, 0.6, 3, 0.5, 0.25, 0.3));                                   // pale mottles
      c.lerp(dark, 0.55 * blotch(x + 0.2, y, z, 0.065, 0.5, 8, 0.5, 0.22, 0.2));                             // dark freckles
      c.multiplyScalar(0.93 + 0.1 * hash(z * 79 + x * 31, y * 61));                                          // rough skin
    },
  });
  const parts = [body];
  for (const sx of [1, -1]) { const p = T.surf(0.205, sx > 0 ? 0.2 : Math.PI - 0.2, 0.975); parts.push(blob(p, [0.007, 0.02, 0.02], 0x8c8574, { w: 8, h: 6 })); }   // pale socket ring
  eyes(parts, T, 0.205, 0.2, 0.0145, 0.99, 0xb5b8b0);
  // small beaked mouth: the fused teeth form a pale beak, a dark slit in front of it
  parts.push(blob([0, -0.014, 0.3], [0.016, 0.014, 0.014], 0xd2cbb8, { w: 10, h: 6 }));
  parts.push(blob([0, -0.016, 0.311], [0.008, 0.0045, 0.004], 0x1f1710, { w: 6, h: 4 }));
  // a short vertical gill slit in front of each pectoral fin
  for (const sx of [1, -1]) {
    const pts = [[0.172, -0.34], [0.176, -0.12], [0.176, 0.12], [0.172, 0.34]].map(([z, a]) => { const p = T.surf(z, sx > 0 ? a : Math.PI - a, 0.995); return [p[0], p[1], p[2], 0.0022]; });
    parts.push(tube(pts, { segs: 4, sides: 4, color: 0x2b2824 }));
  }
  // dorsal and anal fin: tall, narrow, swept back, a little thick at the root
  const medianFin = (sg, tip) => fin([
    { le: [0, sg * 0.21, -0.03], te: [0, sg * 0.21, -0.215], t: 0.034 },
    { le: [0, sg * 0.3, -0.075], te: [0, sg * 0.3, -0.222], t: 0.026 },
    { le: [0, sg * 0.385, -0.12], te: [0, sg * 0.385, -0.23], t: 0.018 },
    { le: [0, sg * 0.45, -0.162], te: [0, sg * 0.45, -0.238], t: 0.011 },
    { le: [0, sg * (tip - 0.02), -0.2], te: [0, sg * (tip - 0.02), -0.245], t: 0.005 },
    { le: [0, sg * tip, -0.226], te: [0, sg * tip, -0.243], t: 0.002 },
  ], {
    side: [1, 0, 0], span: 11, chord: 9, color: 0x766d63,
    colorFn: (c, { u, v, up }) => {
      c.lerp(dorsal, 0.25 * smooth(0, 0.6, v)).lerp(pale, 0.3 * smooth(0.82, 1, u) + (up ? 0.1 : 0) * smooth(0.2, 0.9, v));
      c.multiplyScalar(0.92 + 0.12 * hash(Math.floor(v * 14), Math.floor(u * 6) + (up ? 0 : 5)));
    },
  });
  parts.push(medianFin(1, 0.5), medianFin(-1, 0.495));
  // clavus: the scalloped rudder where the tail should be; upper half built as a fin along y, the lower half is its mirror image
  const lobes = [-0.336, -0.309, -0.334, -0.307, -0.332, -0.305, -0.328, -0.3, -0.322];
  const upper = fin(lobes.map((te, i) => ({ le: [0, i * 0.0255, -0.2], te: [0, i * 0.0255, te], t: 0.028 })), {
    side: [1, 0, 0], span: 19, chord: 6, color: 0x8e8b82,
    colorFn: (c, { u, v }) => { c.lerp(dorsal, 0.35 * smooth(0.5, 1, v)).lerp(pale, 0.4 * smooth(0.75, 1, u)); c.multiplyScalar(0.94 + 0.1 * hash(Math.floor(v * 19), Math.floor(u * 6))); },
  });
  upper.userData.kind = 'plate';   // the clavus is part of the body line: it must not be pulled onto the body like a fin root
  parts.push(upper, mirrorY(upper));
  // small paddle-like pectoral fins on the flanks, tilted outward and down
  const pec = fin(pfin([[0.072, -0.02, 0.152, 0.092, 0.014], [0.084, -0.06, 0.157, 0.087, 0.012], [0.094, -0.1, 0.142, 0.082, 0.009], [0.1, -0.135, 0.117, 0.072, 0.005], [0.102, -0.15, 0.092, 0.066, 0.002]]), {
    side: [1, 0.23, 0], span: 8, chord: 7, color: 0x847e74,
    colorFn: (c, { u, v }) => { c.lerp(pale, 0.3 * smooth(0.7, 1, u)).lerp(dark, 0.2 * smooth(0.3, 1, v)); },
  });
  parts.push(...mirrored([pec]));
  return merged(parts);
}
