import { loft, tube, hash, smooth } from './kit.js';
import { tag, assemble, lerpC, scaleRGB } from './deep.js';

/**
 * Shallow-water jellyfish (src/groups/jellies.js). Same conventions and per-vertex attributes as models/deep.js
 * (aGlow = emissive colour, aMove = pulse weight: >= 0 contracts the bell, < 0 sways the hanging parts). Bell diameter = 1 unit, y up.
 * Parts are merged inner structures first, bell last: the group draws them with a see-through material, so the bell veils whatever hangs inside / below it.
 */

const TAU = Math.PI * 2;
const tentMove = (reach) => (x, y) => -Math.min(1, -y / reach);

/** Moon jelly (Aurelia aurita): clear, saucer-shaped bell with four horseshoe-shaped gonad rings, a fringe of short tentacles and four short oral arms. */
export function moonJellyGeometry() {
  const parts = [];
  // four gonad rings seen through the dome
  for (let k = 0; k < 4; k++) {
    const a0 = Math.PI / 4 + (k * Math.PI) / 2, cx = Math.cos(a0) * 0.15, cz = Math.sin(a0) * 0.15, pts = [];
    for (let j = 0; j <= 8; j++) { const a = 0.45 + (j / 8) * (TAU - 0.9); pts.push([cx + Math.cos(a) * 0.082, 0.07 + 0.012 * Math.sin(2 * a), cz + Math.sin(a) * 0.082, 0.017]); }
    parts.push(tag(tube(pts, { segs: 10, sides: 5, color: 0xd69ad8, colorFn: (c, { v }) => lerpC(c, 0xf3c9ea, 0.5 * Math.sin(v * Math.PI)) }), scaleRGB([0.5, 0.18, 0.62], 0.5), 0.1));
  }
  // short oral arms
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4, ca = Math.cos(a), sa = Math.sin(a), w = 0.03 * Math.sin(i * 2.1);
    const pts = [[ca * 0.05, -0.03, sa * 0.05, 0.03], [ca * 0.08 + w, -0.18, sa * 0.08, 0.026], [ca * 0.06 - w, -0.34, sa * 0.06 + w, 0.016], [ca * 0.07, -0.5 - 0.05 * hash(i, 3), sa * 0.07, 0.004]];
    parts.push(tag(tube(pts, { segs: 6, sides: 4, color: 0xe6d2ee, colorFn: (c, { v }) => lerpC(c, 0xf8eaf6, v * 0.5) }), 0, tentMove(0.5)));
  }
  // fringe of fine tentacles along the rim
  const N = 28;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * TAU, ca = Math.cos(a), sa = Math.sin(a), L = 0.2 + 0.1 * hash(i, 7);
    const pts = [[ca * 0.49, -0.01, sa * 0.49, 0.007], [ca * 0.5, -L * 0.4, sa * 0.5, 0.005], [ca * 0.49, -L * 0.75, sa * 0.49, 0.003], [ca * 0.48, -L, sa * 0.48, 0.0012]];
    parts.push(tag(tube(pts, { segs: 3, sides: 3, color: 0xe3eef6 }), 0, tentMove(0.3)));
  }
  // the bell: a shallow, glassy saucer
  const bell = loft([
    [0.3, 0.004, 0.004, 0.004], [0.29, 0.12, 0.12, 0.12], [0.26, 0.24, 0.24, 0.24], [0.2, 0.36, 0.36, 0.36], [0.12, 0.44, 0.44, 0.44], [0.05, 0.485, 0.485, 0.485], [0.0, 0.5, 0.5, 0.5],
    [-0.015, 0.49, 0.49, 0.49], [-0.03, 0.4, 0.4, 0.4], [-0.04, 0.25, 0.25, 0.25], [-0.04, 0.1, 0.1, 0.1], [-0.035, 0.004, 0.004, 0.004],
  ], { rings: 14, sides: 16, back: 0xbfdcec, belly: 0xe2f0f8, colorFn: (c, { z }) => { if (z < 0.04) lerpC(c, 0xb9a8e6, 0.35); } });
  bell.rotateX(-Math.PI / 2);   // nose (+z) becomes the top (+y)
  parts.push(tag(bell, ({ x, y, z }) => { const rim = smooth(0.12, 0.0, Math.abs(y)) * smooth(0.3, 0.48, Math.hypot(x, z)); return [0.03 + 0.2 * rim, 0.07 + 0.34 * rim, 0.1 + 0.5 * rim]; }, (x, y, z) => Math.min(1, Math.hypot(x, z) / 0.5) * 0.9));
  return assemble(parts);
}

/** Compass jelly (Chrysaora hysoscella): golden bell with sixteen brown V-shaped stripes, a scalloped rim, long thread-like tentacles and four long frilly oral arms. */
export function compassJellyGeometry() {
  const parts = [];
  for (let i = 0; i < 4; i++) {   // frilly oral arms
    const a = (i / 4) * TAU + 0.3, ca = Math.cos(a), sa = Math.sin(a), w = 0.05 * Math.sin(i * 1.7 + 1);
    const pts = [[ca * 0.05, -0.04, sa * 0.05, 0.042], [ca * 0.1 + w, -0.4, sa * 0.1, 0.036], [ca * 0.07 - w, -0.9, sa * 0.08 + w, 0.022], [ca * 0.1 + w, -1.45 - 0.1 * hash(i, 4), sa * 0.09, 0.004]];
    parts.push(tag(tube(pts, { segs: 9, sides: 5, color: 0xf2dcc0, colorFn: (c, { v }) => { lerpC(c, 0xfff1de, v * 0.4); if (Math.floor(v * 14) % 2 === 0) c.multiplyScalar(0.9); } }), 0, tentMove(1.0)));
  }
  const N = 24;   // long tentacles
  for (let i = 0; i < N; i++) {
    const a = ((i + 0.5) / N) * TAU, ca = Math.cos(a), sa = Math.sin(a), L = 0.9 + 0.5 * hash(i, 11), w = 0.1 * Math.sin(i * 1.3);
    const pts = [[ca * 0.5, -0.01, sa * 0.5, 0.01], [ca * 0.52 + w * 0.3, -L * 0.3, sa * 0.52, 0.006], [ca * 0.5 - w * 0.3, -L * 0.65, sa * 0.5 + w * 0.3, 0.004], [ca * 0.48 + w, -L, sa * 0.48, 0.0015]];
    parts.push(tag(tube(pts, { segs: 6, sides: 3, color: 0xc98a4c, colorFn: (c, { v }) => lerpC(c, 0xe7c08a, v * 0.5) }), 0, tentMove(1.0)));
  }
  const bell = loft([
    [0.38, 0.004, 0.004, 0.004], [0.37, 0.1, 0.1, 0.1], [0.34, 0.22, 0.22, 0.22], [0.28, 0.34, 0.34, 0.34], [0.2, 0.42, 0.42, 0.42], [0.1, 0.47, 0.47, 0.47], [0.03, 0.5, 0.5, 0.5], [0.0, 0.5, 0.5, 0.5],
    [-0.02, 0.46, 0.46, 0.46], [-0.035, 0.3, 0.3, 0.3], [-0.04, 0.12, 0.12, 0.12], [-0.04, 0.004, 0.004, 0.004],
  ], {
    rings: 14, sides: 32, back: 0xf1e2b6, belly: 0xf7eed4,
    colorFn: (c, { z, x, y }) => {
      const r = Math.hypot(x, y) / 0.5, u = ((Math.atan2(y, x) / TAU) * 16 + 16) % 1, wv = 0.04 + 0.2 * r;
      if (z > -0.01 && r > 0.2 && r < 0.97 && Math.abs(u - 0.5) < wv) lerpC(c, 0x9c5826, 0.82);
      if (z < 0.03 && z > -0.025) lerpC(c, 0x8a4a22, 0.5);
    },
  });
  bell.rotateX(-Math.PI / 2);
  parts.push(tag(bell, ({ x, y, z }) => { const rim = smooth(0.12, 0.0, Math.abs(y)) * smooth(0.3, 0.48, Math.hypot(x, z)); return [0.05 + 0.3 * rim, 0.04 + 0.2 * rim, 0.02 + 0.08 * rim]; }, (x, y, z) => Math.min(1, Math.hypot(x, z) / 0.5) * 0.9));
  return assemble(parts);
}

export const MODELS = { moonjelly: moonJellyGeometry, compassjelly: compassJellyGeometry };
