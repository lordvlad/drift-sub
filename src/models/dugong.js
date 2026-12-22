import * as THREE from 'three';
import { loft, fin, tube, blob, hash, smooth } from './kit.js';
import { surfaceTools, pfin, merged, mirrored, blotch, eyes } from './pinnipeds.js';

/**
 * Dugong (Dugong dugon, see src/groups/dugong.js). Conventions of src/models/kit.js: nose +z, body length ~1 (nose +0.5, fluke tips -0.52), y up, x = left/right, vertex colours.
 * Plump grey-brown spindle with countershading, a big rounded head whose snout bends sharply down into a broad two-lobed muzzle disc studded with stiff bristles
 * (the trunk-like grazing snout), tiny eyes, crescent nostrils on top of the head, short paddle flippers, NO dorsal fin, and a slim tail stock ending in a
 * whale-like fluke (pointed, backswept lobes, concave trailing edge with a central notch).
 */

const C = (hex) => new THREE.Color(hex);

// [z, halfWidth, top, bottom, yOffset, squareness]: the head droops (yOffset falls) so that the muzzle hangs below the belly line, the tail stock is slim and tall
const DUGONG = [
  [0.5, 0.012, 0.01, 0.012, -0.093], [0.496, 0.028, 0.02, 0.028, -0.094], [0.486, 0.045, 0.034, 0.046, -0.093],
  [0.47, 0.059, 0.05, 0.066, -0.088], [0.44, 0.069, 0.068, 0.08, -0.064], [0.4, 0.077, 0.082, 0.088, -0.038],
  [0.34, 0.085, 0.092, 0.092, -0.014], [0.26, 0.092, 0.098, 0.092, 0], [0.14, 0.097, 0.1, 0.091, 0],
  [0.0, 0.095, 0.099, 0.089, 0], [-0.12, 0.082, 0.089, 0.081, 0], [-0.22, 0.064, 0.074, 0.067, 0.001],
  [-0.3, 0.044, 0.06, 0.052, 0.004, 2.1], [-0.36, 0.028, 0.046, 0.04, 0.006, 2.0], [-0.405, 0.016, 0.034, 0.028, 0.006, 2.0],
  [-0.43, 0.007, 0.022, 0.018, 0.006, 2.0],
];
// paddle flipper (right side) [x, y, leZ, teZ, t]: short, broad, rounded tip, hangs out and down
const FLIPPER = [[0.08, -0.058, 0.265, 0.2, 0.026], [0.12, -0.082, 0.262, 0.178, 0.019], [0.16, -0.102, 0.245, 0.15, 0.014], [0.19, -0.115, 0.215, 0.124, 0.009], [0.208, -0.121, 0.185, 0.122, 0.004]];
// fluke (right half) [x, y, leZ, teZ, t]: backswept leading edge, trailing edge concave from the central notch out to the pointed tips
const FLUKE = [[0.004, 0.006, -0.372, -0.436, 0.026], [0.04, 0.007, -0.378, -0.455, 0.018], [0.085, 0.011, -0.398, -0.482, 0.012], [0.122, 0.018, -0.43, -0.508, 0.008], [0.148, 0.027, -0.474, -0.522, 0.0045], [0.16, 0.034, -0.512, -0.528, 0.002]];

/** A flattened ellipsoid (flat along local y), tilted about x and moved to `c`; colorFn(c, { lx, ly, lz }) gets the unit-sphere position. Returns { geo, m }: `m` maps a point of the scaled local frame (radii applied, not yet tilted) into model space. */
export function disc(c, radii, tilt, colorFn, { w = 14, h = 8 } = {}) {
  const g = new THREE.SphereGeometry(1, w, h); g.deleteAttribute('uv');
  const p = g.attributes.position, n = p.count, col = new Float32Array(n * 3), k = new THREE.Color();
  for (let i = 0; i < n; i++) { k.set(0xffffff); colorFn(k, { lx: p.getX(i), ly: p.getY(i), lz: p.getZ(i) }); col[i * 3] = k.r; col[i * 3 + 1] = k.g; col[i * 3 + 2] = k.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.Matrix4().makeTranslation(c[0], c[1], c[2]).multiply(new THREE.Matrix4().makeRotationX(tilt));
  g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().makeScale(radii[0], radii[1], radii[2])));
  return { geo: g, m };
}

export function dugongGeometry({ rings = 50, sides = 24 } = {}) {
  const T = surfaceTools(DUGONG);
  const back = C(0x7a6e63), flank = C(0x8a7d70), belly = C(0xad9f8e), dark = C(0x4f453d), pale = C(0xb8aa98), head = C(0x6f645a), lip = C(0x95796d), lipDark = C(0x4d3a33);
  const body = loft(DUGONG, {
    rings, sides, back: 0x7a6e63, belly: 0xad9f8e,
    colorFn: (c, { x, y, z, s }) => {
      c.copy(back).lerp(flank, smooth(0.85, 0.0, s) * 0.85).lerp(belly, smooth(-0.05, -0.75, s));                 // dark back, tan flanks, pale belly
      c.lerp(dark, 0.4 * blotch(x, y, z * 1.4, 0.075, 0.55, 4, 0.7, 0.3, 0.25) * smooth(-0.6, 0.6, s));         // soft darker mottling
      c.lerp(pale, 0.3 * blotch(x, y, z * 0.3, 0.06, 0.28, 11, 0.35, 0.12, 0.12) * smooth(-0.5, 0.6, s));      // long pale scratches
      if (z > 0.3) c.lerp(head, 0.45 * smooth(0.3, 0.45, z) * smooth(-0.4, 0.5, s));                            // the head is a shade darker
      if (z < -0.28) c.lerp(dark, 0.55 * smooth(-0.28, -0.4, z));                                               // tail stock
      c.multiplyScalar(0.94 + 0.1 * hash(z * 67, y * 47 + x * 21));
    },
  });
  const parts = [body];
  eyes(parts, T, 0.383, 0.32, 0.0068, 0.985, 0x8f877d);
  for (const sx of [1, -1]) {   // crescent nostrils on top of the head, above the snout
    const p = T.surf(0.458, sx > 0 ? 1.2 : Math.PI - 1.2, 0.995); parts.push(blob(p, [0.009, 0.0035, 0.0065], 0x1d1613, { w: 6, h: 4 }));
  }
  // the muzzle: two broad fleshy lobes hanging below the downturned snout, facing forward and down, thick stiff bristles along their lower faces and rims
  const rx = 0.048, ry = 0.02, rz = 0.056, tilt = -0.85;
  for (const sx of [1, -1]) {
    const { geo, m } = disc([sx * 0.032, -0.148, 0.474], [rx, ry, rz], tilt, (c, { lx, ly, lz }) => {
      c.copy(lip).lerp(head, smooth(0.1, 0.7, ly) * 0.8);                                    // the top blends into the head skin
      c.lerp(lipDark, 0.55 * smooth(0.45, 1.0, -lx * sx) * smooth(0.2, -0.5, ly));         // the groove between the lobes
      if (ly < -0.2 && hash(Math.floor(lx * 9) + 3, Math.floor(lz * 9) + sx * 5) > 0.6) c.lerp(lipDark, 0.5);   // bristle follicles
    }, { w: 14, h: 7 });
    parts.push(geo);
    const v = new THREE.Vector3(), q = new THREE.Vector3();
    [[0.35, 5], [0.68, 9], [0.97, 13]].forEach(([r, count], ri) => {
      for (let i = 0; i < count; i++) {
        const phi = (i + 0.5 * (ri % 2)) / count * Math.PI * 2, ca = Math.cos(phi), sa = Math.sin(phi);
        const lx = r * ca, lz = r * sa, ly = -Math.sqrt(Math.max(0.02, 1 - r * r));                     // point on the lower face (unit sphere)
        const nx = lx / (rx * rx), ny = ly / (ry * ry), nz = lz / (rz * rz), nl = Math.hypot(nx, ny, nz);
        const len = 0.013 + 0.005 * hash(i * 3.1 + ri, sx * 7) + 0.004 * ri;
        v.set(lx * rx, ly * ry, lz * rz).applyMatrix4(m);
        q.set(lx * rx + (nx / nl) * len, ly * ry + (ny / nl) * len * 0.9, lz * rz + (nz / nl) * len).applyMatrix4(m);
        parts.push(tube([[v.x, v.y, v.z, 0.0042], [q.x, q.y, q.z, 0.0018]], { segs: 2, sides: 3, color: 0xd2c19a }));
      }
    });
  }
  // flippers: short paddles held out and slightly back
  const fl = fin(pfin(FLIPPER), {
    side: [0.3, 1, 0], span: 6, chord: 6, color: 0x6a5f55,
    colorFn: (c, { u, v, up }) => { c.lerp(up ? back : belly, up ? 0.6 : 0.5); c.lerp(dark, 0.3 * smooth(0.55, 1, v) * (up ? 1 : 0.5)); },
  });
  parts.push(...mirrored([fl]));
  // the fluke: horizontal, whale-like
  const fk = fin(pfin(FLUKE), {
    side: [0, 1, 0], span: 8, chord: 8, color: 0x5a5047,
    colorFn: (c, { u, v, up }) => { c.lerp(up ? dark : belly, up ? 0.45 : 0.3); c.lerp(back, 0.25 * smooth(0.9, 0.4, u)); c.multiplyScalar(0.95 + 0.1 * hash(Math.floor(v * 11), Math.floor(u * 6))); },
  });
  parts.push(...mirrored([fk]));
  return merged(parts);
}
