import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loft, tube, fin, blob, hash, smooth } from './kit.js';
import { vn, S, K, mixTo, carapace, tag, lim, walkingLeg, claw, eye } from './crabs.js';

/**
 * Animals of the mangrove coast's mud and shallow flat (src/groups/mangrove-shore.js): mudskipper, fiddler crab, upside-down jellyfish (Cassiopea).
 * Built in metres at the animal's REAL size (the group scales every instance by a larger-than-life factor), nose / eyes toward +z, x across, y up, the feet / pads / bell on y = 0.
 * Tris: mudskipper ~1300, fiddler crab ~2400, Cassiopea ~1700.
 *
 * Vertex attributes (all baked into the shared geometry; the shaders are in the group file):
 *   aK (vec4) and aP (vec3), as in models/crabs.js:
 *     mudskipper  x = part (0 static, 1 body and tail: y = weight along the tail 0..1.3, 2 first dorsal fin: y = height over its base 0..1, z = base height, 3 pectoral fin / arm, aP = shoulder, 4 eyeball: blinks, 5 mouth)
 *     fiddlercrab x = part (0 static, 1 walking leg: y gait phase, z weight along the leg, 2 the +x claw, 3 the -x claw: aP = shoulder, 4 eye: aP = base of the stalk)
 *     cassiopea   x = part (0 bell: y = radius 0..1, 1 oral arm: y = distance along the arm 0..1, z = the arm's own phase, w = 0, aP = the arm's root; 2 frond bulb: as an arm, 3 the dark gut spot)
 */

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const CM = 0.01;

// ───────────────────────────── species ─────────────────────────────
// Shape of the fiddler crab (see models/crabs.js SPECS for the keys); the major claw `big` and the minor one (the same arm scaled by `minor` about the shoulder)
export const SPECS = {
  mudskipper: { span: 0.18, body: 0.03 },   // span: apparent length (m); body: height of the body centre over the ground
  fiddlercrab: {
    cw: 0.0175, cl: 0.0125, cy: 0.0115, ht: 0.0055, hb: 0.0045, te: 0.6, be: 0.55, wf: [0.9, 1], pw: 3.2, ns: 24, nh: 5, by: 0.0105, kh: 0.0165, legIn: 0.92, legSides: 5,
    legShape: [[-0.4, { b: 0 }, 1], [0, { b: 0.0025 }, 0.98], [0.2, 1, 0.95], [0.55, 0.55, 0.78], [0.82, 0.18, 0.55], [1, 0, 0.16]],
    pairs: [{ z: 0.0075, ang: 0.45, L: 0.028, h: 1.0, r: 0.0026 }, { z: 0.0018, ang: 0.12, L: 0.034, h: 1.05, r: 0.0027 }, { z: -0.0042, ang: -0.18, L: 0.034, h: 1.05, r: 0.0026 }, { z: -0.0095, ang: -0.5, L: 0.028, h: 0.98, r: 0.0024 }],
    claw: { sh: [0.0095, 0.0115, 0.0105], el: [0.0185, 0.0125, 0.0135], wr: [0.0225, 0.0105, 0.0205], pc: [0.0215, 0.0085, 0.0335], pr: [0.009, 0.01, 0.0155], tip: [0.0185, 0.0075, 0.0585], r: [0.002, 0.0022, 0.0018] },
    minor: 0.3, gait: { axis: 'x', stride: 0.0105, lift: 0.011 }, raise: 1.1, spread: 0.55, sink: 0.03, fold: 0.5, span: 0.07, body: 0.0115,
  },
  cassiopea: { span: 0.2, rad: 0.1, arms: 8 },
};
export const MS_IDS = Object.keys(SPECS);

// ───────────────────────────── helpers ─────────────────────────────
const finish = (g) => { g.scale(CM, CM, CM); return g; };
/** tag a geometry (built in cm) with fn(x, y, z) -> [part, a, b, c] per vertex (cm) and a pivot (cm); the pivot is stored in metres */
function tagFn(g, fn, pivot = [0, 0, 0]) {
  const n = g.attributes.position.count, p = g.attributes.position, a = new Float32Array(n * 4), b = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = fn(p.getX(i), p.getY(i), p.getZ(i), i);
    a[i * 4] = r[0]; a[i * 4 + 1] = r[1] ?? 0; a[i * 4 + 2] = r[2] ?? 0; a[i * 4 + 3] = r[3] ?? 0;
    b[i * 3] = pivot[0] * CM; b[i * 3 + 1] = pivot[1] * CM; b[i * 3 + 2] = pivot[2] * CM;
  }
  g.setAttribute('aK', new THREE.BufferAttribute(a, 4)); g.setAttribute('aP', new THREE.BufferAttribute(b, 3));
  return finish(g);
}
const tagC = (g, part, pivot) => tagFn(g, () => [part], pivot);

// ───────────────────────────── mudskipper ─────────────────────────────
/**
 * Mudskipper (Periophthalmus): a long, grey-brown fish with blue-white speckles, bulging eyes on top of the head, muscular front fins it props itself up on, a tall first dorsal fin (the sail it raises in a display),
 * a fused pelvic sucker, a low second dorsal fin and a rounded tail. The model is the PROPPED pose (arms down, fin up); the shader folds it.
 */
function mudskipper() {
  const out = [];
  const tailW = (z) => clamp((1.0 - z) / 9.5, 0, 1.3);
  const bodyC = (c, { z, s, co, x, y }) => {
    const n = vn(x * 2.2 + 3, z * 2.2), n2 = vn(x * 6 + 1, z * 6 + 4), sp = smooth(0.7, 0.84, vn(x * 9 + 5, z * 8 + y * 3));   // blue-white speckles
    c.setRGB(0, 0, 0); S(c, 0.56 + 0.08 * n, 0.52 + 0.06 * n, 0.4 + 0.06 * n);
    mixTo(c, K(0.24, 0.22, 0.2), smooth(0.45, 0.8, n2) * 0.6);                                    // darker mottling on the back
    mixTo(c, K(0.55, 0.78, 0.9), sp * smooth(-0.1, 0.5, s) * 0.9);                                 // blue speckles on the back and flanks
    mixTo(c, K(0.86, 0.8, 0.66), smooth(0.05, -0.55, s) * 0.85);                                   // pale belly and throat
    mixTo(c, K(0.22, 0.2, 0.17), smooth(6.2, 6.9, z) * smooth(0.2, -0.3, s) * 0.8);                // the dark lips
  };
  const body = loft([
    [7.0, 0.15, 0.25, 0.25, 3.1], [6.5, 0.75, 0.95, 0.75, 3.15], [5.5, 1.3, 1.45, 1.0, 3.2], [4.0, 1.5, 1.7, 1.2, 3.15], [2.0, 1.5, 1.7, 1.3, 3.05], [0.0, 1.4, 1.65, 1.35, 3.0],
    [-2.5, 1.15, 1.45, 1.2, 2.9], [-5.0, 0.8, 1.1, 0.95, 2.8], [-7.0, 0.42, 0.75, 0.7, 2.75], [-8.4, 0.18, 0.5, 0.5, 2.7],
  ], { rings: 16, sides: 14, back: 0x6f5f48, belly: 0xd8c9a8, colorFn: bodyC });
  out.push(tagFn(body, (x, y, z) => [1, tailW(z)]));
  // the rounded tail fin
  const tailC = (c, { u, v }) => { S(c, 0.48, 0.42, 0.32); mixTo(c, K(0.55, 0.75, 0.9), smooth(0.55, 0.9, vn(u * 9, v * 9 + 2)) * 0.5); mixTo(c, K(0.9, 0.55, 0.25), smooth(0.8, 1, u) * 0.7); };
  out.push(tagFn(fin([{ le: [0, 1.9, -7.9], te: [0, 1.5, -10.6], t: 0.14 }, { le: [0, 2.7, -8.2], te: [0, 2.7, -11.3], t: 0.2 }, { le: [0, 3.6, -7.9], te: [0, 3.9, -10.6], t: 0.14 }], { side: [1, 0, 0], span: 5, chord: 6, colorFn: tailC }), (x, y, z) => [1, tailW(z)]));
  // the second dorsal fin and the anal fin: low, along the tail
  const lowC = (c, { u, v }) => { S(c, 0.5, 0.45, 0.34); mixTo(c, K(0.88, 0.62, 0.3), smooth(0.7, 1, v) * 0.7); mixTo(c, K(0.6, 0.8, 0.92), smooth(0.7, 0.9, vn(u * 8 + 3, v * 8)) * 0.4); };
  out.push(tagFn(fin([{ le: [0, 4.2, -1.6], te: [0, 4.2, -2.4], t: 0.12 }, { le: [0, 5.2, -2.2], te: [0, 5.0, -6.2], t: 0.12 }, { le: [0, 5.7, -3.0], te: [0, 5.3, -6.6], t: 0.1 }], { side: [1, 0, 0], span: 4, chord: 6, colorFn: lowC }), (x, y, z) => [1, tailW(z)]));
  out.push(tagFn(fin([{ le: [0, 1.9, -3.2], te: [0, 1.9, -3.8], t: 0.12 }, { le: [0, 0.9, -3.6], te: [0, 1.0, -6.4], t: 0.1 }], { side: [1, 0, 0], span: 3, chord: 5, colorFn: lowC }), (x, y, z) => [1, tailW(z)]));
  // the first dorsal fin: a tall sail with a dark field, blue-white spots and an orange edge; part 2 carries its base height (z) and the height over it (y)
  const sailC = (c, { u, v }) => { S(c, 0.3, 0.36, 0.46); mixTo(c, K(0.6, 0.82, 0.95), smooth(0.7, 0.9, vn(u * 11 + 1, v * 9)) * 0.75 * smooth(0.1, 0.5, v)); mixTo(c, K(0.95, 0.55, 0.12), smooth(0.82, 1, v) * 0.85); mixTo(c, K(0.5, 0.42, 0.3), 1 - smooth(0, 0.22, v)); };
  const sail = fin([{ le: [0, 4.3, 3.2], te: [0, 4.3, -1.4], t: 0.14 }, { le: [0, 6.3, 2.6], te: [0, 6.3, -1.2], t: 0.12 }, { le: [0, 8.3, 1.6], te: [0, 8.3, -0.5], t: 0.1 }], { side: [1, 0, 0], span: 6, chord: 8, colorFn: sailC });
  out.push(tagFn(sail, (x, y) => [2, clamp((y - 4.3) / 4.0, 0, 1), 4.3 * CM]));
  // pelvic sucker
  out.push(tagC(blob([0, 1.95, 2.3], [0.9, 0.38, 1.0], 0xd9ccaa, { w: 7, h: 5 }), 0));
  // eyes: a mound on the head and the bulging bronze eyeball with its dark pupil (part 4: blinks down)
  for (const s of [1, -1]) {
    out.push(tagC(blob([s * 0.78, 4.8, 5.3], [0.66, 0.6, 0.66], 0x6a5a44, { w: 8, h: 5 }), 0));
    const ball = blob([s * 0.8, 5.35, 5.35], [0.6, 0.62, 0.6], 0xb98a35, { w: 8, h: 6 });
    out.push(tagC(ball, 4)); out.push(tagC(blob([s * 0.8, 5.55, 5.8], [0.28, 0.3, 0.2], 0x0c0a08, { w: 6, h: 4 }), 4));
  }
  // the 'arms': a muscular front fin: a stout stalk from the shoulder out and down to a paddle that rests flat on the mud; part 3 swings about the shoulder
  const armC = (c, { v }) => { S(c, 0.5, 0.44, 0.33); mixTo(c, K(0.84, 0.76, 0.58), smooth(0.4, 1, v) * 0.5); };
  for (const s of [1, -1]) {
    const sh = [s * 1.2, 2.9, 3.7];
    const arm = lim([[s * 1.0, 3.0, 3.6, 0.8], [s * 1.9, 2.5, 3.9, 0.7], [s * 2.8, 1.5, 4.3, 0.55], [s * 3.2, 0.8, 4.6, 0.42]], 5, armC);
    out.push(tagC(arm, 3, sh));
    out.push(tagC(blob([s * 3.3, 0.38, 4.8], [0.34, 0.38, 1.35], 0xd8c8a4, { w: 7, h: 5 }), 3, sh));
    out.push(tagC(fin([{ le: [s * 3.2, 0.45, 4.2], te: [s * 3.2, 0.45, 6.2], t: 0.18 }, { le: [s * 3.9, 0.3, 4.2], te: [s * 3.9, 0.3, 6.0], t: 0.14 }], { side: [0, 1, 0], span: 3, chord: 5, colorFn: (c, { u }) => { S(c, 0.82, 0.74, 0.56); mixTo(c, K(0.5, 0.42, 0.3), smooth(0.7, 1, u) * 0.5); } }), 3, sh));
  }
  return out;
}

// ───────────────────────────── fiddler crab ─────────────────────────────
/**
 * Fiddler crab (Uca): a squarish olive-brown carapace with a turquoise patch, long eye stalks at the front corners, thin banded legs, and the male's one huge orange claw (the +x one here, the -x claw is the same arm
 * at 30%; the shader scales either claw per instance by aJ). The claws are parts 2 (+x) and 3 (-x): they pivot about their shoulders.
 */
function fiddlercrab() {
  const P = SPECS.fiddlercrab, out = [];
  const body = (c, q) => {
    if (q.top) {
      const n = vn(q.x * 220 + 3, q.z * 220), n2 = vn(q.x * 70 + 1, q.z * 70 + 7);
      S(c, 0.47 + 0.07 * n2, 0.42 + 0.06 * n2, 0.25 + 0.04 * n2);                                // olive-brown
      mixTo(c, K(0.2, 0.62, 0.7), smooth(0.2, 0.0, Math.hypot(q.x / P.cw * 1.1, (q.z - 0.002) / P.cl * 1.5)) * 0.8);   // the turquoise patch on the front of the back
      mixTo(c, K(0.78, 0.72, 0.5), smooth(0.62, 0.9, n2) * 0.4);                                 // pale sandy blotches
      mixTo(c, K(0.25, 0.2, 0.12), smooth(0.65, 0.95, n) * 0.35);                                // dark specks
      mixTo(c, K(0.88, 0.84, 0.66), smooth(0.86, 1, q.rho) * 0.5);                               // pale rim
    } else { S(c, 0.82, 0.78, 0.66); mixTo(c, K(0.62, 0.52, 0.34), smooth(0.4, 1, q.rho) * 0.5); }
  };
  const bump = (x, z, rho) => (vn(x * 400 + 5, z * 400) - 0.5) * 0.0007 * smooth(0.05, 0.4, rho);
  out.push(tag(carapace(P, body, bump), 0));
  const legCol = (c, { v }) => { S(c, 0.5, 0.4, 0.26); mixTo(c, K(0.86, 0.78, 0.56), smooth(0.26, 0.34, v) * (1 - smooth(0.46, 0.54, v)) * 0.8); mixTo(c, K(0.25, 0.17, 0.1), smooth(0.82, 1, v) * 0.7); };
  for (const s of [1, -1]) P.pairs.forEach((p, i) => out.push(tag(walkingLeg(P, p, s, legCol), 1, ((i % 2) + (s > 0 ? 0 : 1)) % 2 * Math.PI + i * 0.35, [s * P.cw * 0.6, P.by, p.z])));
  const armC = (c, { v }) => { S(c, 0.88, 0.42, 0.14); mixTo(c, K(0.98, 0.78, 0.4), smooth(0.7, 1, v) * 0.6); };
  const palmC = (c, { y, z, r }) => { S(c, 0.92, 0.45, 0.13); mixTo(c, K(0.97, 0.72, 0.3), smooth(0.2, 1, z / r[2]) * 0.55); mixTo(c, K(0.7, 0.28, 0.1), smooth(0.3, 1, -y / r[1]) * 0.4); mixTo(c, K(0.98, 0.9, 0.7), smooth(0.4, 1, vn(y * 800 + z * 300, z * 600)) * 0.18); };
  const tipC = (c, { v }) => { S(c, 0.95, 0.92, 0.82); mixTo(c, K(0.55, 0.3, 0.12), smooth(0.8, 1, v) * 0.5); mixTo(c, K(0.96, 0.6, 0.25), smooth(0, 0.35, 1 - v) * 0.5); };
  const retag = (parts, part) => { for (const g of parts) { const a = g.getAttribute('aK'); for (let i = 0; i < a.count; i++) a.setX(i, part); } return parts; };
  out.push(...claw(P.claw, 1, armC, palmC, tipC, 6));
  out.push(...retag(claw(P.claw, -1, armC, palmC, tipC, 6, P.minor), 3));   // the -x claw is built small; the shader scales either claw about its shoulder, so a female's big claw can shrink to 30% and the left-handed males grow it
  for (const s of [1, -1]) {
    const e = eye([s * 0.0105, 0.0155, 0.0105], [s * 0.0128, 0.0265, 0.0118], 0.0011, 0.0019, 4, K(0.55, 0.44, 0.28), 0x0a0a0c);
    for (const g of e) { const b = g.getAttribute('aP'); for (let i = 0; i < b.count; i++) b.setXYZ(i, s * 0.0105, 0.0155, 0.0105); }
    out.push(...e);
  }
  return out;
}

// ───────────────────────────── upside-down jellyfish ─────────────────────────────
/**
 * Cassiopea: a flat, saucer-shaped bell (diameter 0.2 m at nominal size; scalloped rim of 16 lobes, radial veins) that lies bell-down on the sand; from its centre eight stout oral arms branch into frilly fronds that
 * end in pale blue-white bulbs. Olive green-brown with the algae that live in it. Part 0 is the bell (aK.y = the vertex's radius 0..1: the rim flaps), part 1 the arms (aK.y = distance along the arm, aK.z = the arm's phase),
 * part 2 the bulbs on the fronds, part 3 the dark spot in the middle.
 */
function cassiopea() {
  const out = [], R0 = 10, ARMS = SPECS.cassiopea.arms;
  const bellC = (c, { z, s, x, y }) => {
    const r = Math.hypot(x, y) / R0, a = Math.atan2(y, x), vein = smooth(0.7, 0.95, Math.abs(Math.sin(a * 8))) * smooth(0.25, 0.5, r), n = vn(x * 0.7 + 2, y * 0.7), n2 = vn(x * 2.6 + 9, y * 2.6);
    if (z > 0.1) {   // the upper face, seen from above
      S(c, 0.46 + 0.1 * n, 0.48 + 0.1 * n, 0.27 + 0.05 * n);                                          // olive-green-brown (the algae)
      mixTo(c, K(0.6, 0.68, 0.42), smooth(0.55, 0.9, n2) * 0.4);
      mixTo(c, K(0.78, 0.86, 0.8), vein * 0.35);                                                      // pale radial canals
      mixTo(c, K(0.36, 0.34, 0.18), smooth(0.35, 0.0, r) * 0.6);                                      // darker in the middle
      mixTo(c, K(0.8, 0.88, 0.95), smooth(0.8, 1.0, r) * 0.7);                                        // pale blue-white edge of the lobes
    } else { S(c, 0.7, 0.68, 0.5); mixTo(c, K(0.5, 0.52, 0.34), smooth(0.4, 1, r) * 0.5); }
  };
  const bell = loft([
    [0.4, 0.05, 0.05, 0.05, 0], [0.5, 3, 3, 3, 0], [0.7, 6, 6, 6, 0], [0.95, 8.5, 8.5, 8.5, 0], [0.85, 10, 10, 10, 0], [0.45, 9.8, 9.8, 9.8, 0], [-0.3, 8.6, 8.6, 8.6, 0], [-1.0, 6, 6, 6, 0], [-1.4, 3, 3, 3, 0], [-1.5, 0.05, 0.05, 0.05, 0],
  ], { rings: 14, sides: 16, back: 0x75783f, belly: 0xb4a880, colorFn: bellC });
  bell.rotateX(-Math.PI / 2);
  { const p = bell.attributes.position;   // scalloped rim: 16 lobes, strongest at the edge
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z), th = Math.atan2(z, x), k = 1 + 0.04 * smooth(0.75, 1, r / R0) * Math.cos(th * 16); p.setX(i, x * k); p.setZ(i, z * k); }
    bell.computeVertexNormals(); }
  out.push(tagFn(bell, (x, y, z) => [0, clamp(Math.hypot(x, z) / R0, 0, 1)]));
  // the middle: a dark spot (the central gut opening) the arms grow around
  out.push(tagC(blob([0, 0.95, 0], [1.6, 0.35, 1.6], 0x4a4524, { w: 8, h: 4 }), 3));
  // eight oral arms: a thick stalk rising from the middle and bending outward, with side fronds ending in blue-white bulbs
  for (let k = 0; k < ARMS; k++) {
    const a = (k / ARMS) * TAU + 0.2, ca = Math.cos(a), sa = Math.sin(a), ph = hash(k, 5) * TAU, root = [ca * 1.2, 1.0, sa * 1.2];
    const radial = (d, y) => [ca * d, y, sa * d], side = (d, y, o) => [ca * d - sa * o, y, sa * d + ca * o];
    const armPts = [[...radial(1.2, 1.0), 0.9], [...radial(2.8, 2.6), 0.78], [...radial(4.4, 3.5), 0.6], [...radial(6.0, 3.6), 0.32]];
    const armC = (c, { v }) => { S(c, 0.42, 0.43, 0.22); mixTo(c, K(0.6, 0.55, 0.4), smooth(0.2, 0.9, v) * 0.5); mixTo(c, K(0.7, 0.62, 0.78), smooth(0.7, 1, v) * 0.3); };
    out.push(tagFn(tube(armPts, { segs: 4, sides: 4, colorFn: armC }), (x, y, z) => [1, clamp(Math.hypot(x, z) / 6.2, 0, 1), ph], root));
    // fronds: three pairs-ish along the arm, alternate sides, each curling up and out and ending in a bulb
    for (let j = 0; j < 4; j++) {
      const d = 2.2 + j * 1.15, o = (j % 2 ? 1 : -1), y0 = 2.4 + j * 0.35, L = 2.3 - j * 0.25;
      const pts = [[...side(d, y0, 0), 0.42], [...side(d + 0.4, y0 + 0.5, o * L * 0.5), 0.32], [...side(d + 0.9, y0 + 1.5, o * L), 0.2]];
      const frC = (c, { v }) => { S(c, 0.4, 0.44, 0.2); mixTo(c, K(0.55, 0.62, 0.82), smooth(0.4, 1, v) * 0.6); };
      out.push(tagFn(tube(pts, { segs: 3, sides: 3, colorFn: frC }), (x, y, z) => [1, clamp(Math.hypot(x, z) / 6.2, 0, 1) + 0.05, ph + j], root));
      if (j < 3) out.push(tagFn(blob(side(d + 1.0, y0 + 1.75, o * L * 1.05), [0.55, 0.5, 0.55], 0xcfe0f2, { w: 5, h: 3 }), (x, y, z) => [2, clamp(Math.hypot(x, z) / 6.2, 0, 1), ph + j], root));
    }
    out.push(tagFn(blob(radial(6.1, 3.75), [0.62, 0.55, 0.62], 0xdce8f4, { w: 5, h: 3 }), (x, y, z) => [2, 1, ph], root));
  }
  return out;
}

// ───────────────────────────── burrow ─────────────────────────────
/** a fiddler crab's burrow: a low mud ring round a dark hole (in metres at the real scale, scaled by the group like the crab); y = 0 on the ground */
export function burrowGeometry() {
  const sides = 10, pos = [], col = [], idx = [], c = new THREE.Color();
  const ring = (r, y, shade) => { for (let k = 0; k < sides; k++) { const a = (k / sides) * TAU, w = 1 + 0.12 * Math.sin(a * 3 + r * 40); pos.push(Math.cos(a) * r * w, y, Math.sin(a) * r * w); S(c, 0.3 * shade, 0.24 * shade, 0.16 * shade); col.push(c.r, c.g, c.b); } };
  ring(0.0032, 0.0006, 0.12); ring(0.0075, 0.0030, 0.55); ring(0.0125, 0.0036, 0.9); ring(0.0185, 0.0018, 1); ring(0.026, 0.0002, 1);
  pos.push(0, 0.0004, 0); S(c, 0.04, 0.03, 0.02); col.push(c.r, c.g, c.b);
  for (let k = 0; k < sides; k++) idx.push(sides * 5, (k + 1) % sides, k);
  for (let j = 0; j < 4; j++) for (let k = 0; k < sides; k++) { const a = j * sides + k, b = j * sides + ((k + 1) % sides); idx.push(a, a + sides, b, b, a + sides, b + sides); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ───────────────────────────── assembly ─────────────────────────────
const BUILD = { mudskipper, fiddlercrab, cassiopea };
const cache = new Map();

/** The animated model: one shared geometry per species with the `aK` / `aP` attributes (see the header). */
export function baseGeometry(id) {
  let g = cache.get(id);
  if (!g) {
    const ps = BUILD[id]();
    for (const p of ps) { for (const k of Object.keys(p.attributes)) if (!['position', 'normal', 'color', 'aK', 'aP'].includes(k)) p.deleteAttribute(k); if (!p.index) p.setIndex([...Array(p.attributes.position.count).keys()]); }
    g = mergeGeometries(ps, false);
    if (id === 'cassiopea') {   // the bell's underside is the lowest point: it rests on y = 0
      g.translate(0, 0.015, 0); const b = g.getAttribute('aP'); for (let i = 0; i < b.count; i++) b.setY(i, b.getY(i) + 0.015);
    }
    // the parts move (arms and claws swing, a fin stands up, the bell flaps): bound them generously
    g.computeBoundingBox(); const b = g.boundingBox, r = Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z, b.max.y) * 1.3;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3((b.min.x + b.max.x) / 2, Math.max(0, b.max.y / 2), (b.min.z + b.max.z) / 2), r);
    cache.set(id, g);
  }
  return g;
}

/** Fresh geometry in the rest pose (Encyclopedia view, mesh check): the animation attributes are dropped. */
export function staticGeometry(id) {
  const g = baseGeometry(id).clone(); g.deleteAttribute('aK'); g.deleteAttribute('aP'); g.computeBoundingSphere();
  return g;
}
