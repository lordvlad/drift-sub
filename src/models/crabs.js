import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { blob, tube, hash, smooth } from './kit.js';

/**
 * Shallow-water crabs (see src/groups/crabs.js): Sally Lightfoot crab, giant (Japanese) spider crab, common hermit crab.
 * Built in metres at the animal's nominal size, nose / eyes toward +z, x across, y up, the leg tips on y = 0. The game scales the instance (a larger-than-life factor).
 * Tris: lightfoot ~1500, spider crab ~1900, hermit crab ~1500.
 *
 * Vertex attributes (all baked into the shared geometry):
 *   aK (vec4): x = part (0 static, 1 walking leg, 2 claw arm, 5 soft part that is pulled into the shell when a hermit crab hides),
 *              y = gait phase of the leg (tetrapod gait: legs of the same group step together), or a waving seed on a claw,
 *              z = position along the leg (0 root .. 1 tip), which weights how far the vertex follows the step,
 *   aP (vec3): pivot: the leg's root (the hide fold), the claw's shoulder (the claw is raised about it)
 * The legs cycle and the claws rise in the vertex shader of src/groups/crabs.js; the Encyclopedia gets the rest pose (staticGeometry).
 */

const TAU = Math.PI * 2;
export const vn = (x, y) => {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const S = (c, r, g, b) => c.setRGB(r, g, b, THREE.SRGBColorSpace);   // colours below are authored in sRGB
export const K = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
export const mixTo = (c, k, a) => c.lerp(k, clamp(a, 0, 1));

// ───────────────────────────── species ─────────────────────────────
// Shape: cw / cl carapace half width / length, cy rim height, ht / hb dome height above / below the rim, te / be dome exponents (small = flat top, steep rim), wf [back, front] width factor, pw squareness of the outline,
//   ns x nh carapace grid, by where the legs leave the body, kh knee height, pairs: the walking legs of the +x side (z where it leaves, ang its azimuth from +x toward +z, L reach past the rim, h knee scale, r radius),
//   claw: the claw arm, mirrored (sh shoulder, el elbow, wr wrist, pc palm centre, pr palm radii, tip finger tip, r arm radii).
// Motion (read by the shader and the group): axis of the gait, stride (peak foot travel along the axis, m), lift (foot height, m), raise (claw pitch when displayed, rad), spread (claws swing out, rad),
//   sink (how far the body drops when hidden, m), fold (what is left of a limb's length when it is pulled in), mouth (hermit: where the limbs go), eyeY (height of the body centre above the feet), span (apparent length, m).
export const SPECS = {
  lightfoot: {
    cw: 0.040, cl: 0.034, cy: 0.031, ht: 0.020, hb: 0.014, te: 0.55, be: 0.5, wf: [0.86, 1], pw: 2.7, ns: 28, nh: 6, by: 0.027, kh: 0.05, legIn: 0.92, legSides: 6,
    legShape: [[-0.4, { b: 0 }, 1], [0, { b: 0.003 }, 0.98], [0.2, 1, 0.95], [0.55, 0.55, 0.78], [0.82, 0.18, 0.55], [1, 0, 0.16]],
    pairs: [{ z: 0.016, ang: 0.62, L: 0.05, h: 1.0, r: 0.0054 }, { z: 0.005, ang: 0.22, L: 0.062, h: 1.05, r: 0.0058 }, { z: -0.007, ang: -0.14, L: 0.065, h: 1.05, r: 0.0056 }, { z: -0.018, ang: -0.5, L: 0.056, h: 0.98, r: 0.0049 }],
    claw: { sh: [0.017, 0.027, 0.026], el: [0.035, 0.036, 0.036], wr: [0.036, 0.031, 0.051], pc: [0.033, 0.030, 0.063], pr: [0.0078, 0.0074, 0.0115], tip: [0.029, 0.026, 0.084], r: [0.0046, 0.0048, 0.0042] },
    gait: { axis: 'x', stride: 0.020, lift: 0.019 }, raise: 1.05, spread: 0.35, sink: 0.05, fold: 0.5, span: 0.2, body: 0.03,
  },
  spidercrab: {
    cw: 0.19, cl: 0.205, cy: 0.340, ht: 0.105, hb: 0.065, te: 0.6, be: 0.55, wf: [1, 0.52], pw: 2.3, ns: 28, nh: 6, by: 0.33, kh: 0.62, legIn: 0.82, legSides: 6,
    legShape: [[-0.4, { b: 0 }, 1], [0, { b: 0.005 }, 0.96], [0.22, 1, 0.9], [0.58, 0.62, 0.6], [0.84, 0.2, 0.38], [1, 0, 0.12]],
    pairs: [{ z: 0.09, ang: 0.62, L: 0.74, h: 0.95, r: 0.03 }, { z: 0.025, ang: 0.26, L: 0.86, h: 1.05, r: 0.032 }, { z: -0.05, ang: -0.18, L: 0.86, h: 1.05, r: 0.031 }, { z: -0.12, ang: -0.62, L: 0.72, h: 0.95, r: 0.028 }],
    claw: { sh: [0.1, 0.31, 0.15], el: [0.36, 0.53, 0.58], wr: [0.57, 0.45, 0.98], pc: [0.60, 0.43, 1.07], pr: [0.045, 0.04, 0.095], tip: [0.585, 0.385, 1.27], r: [0.04, 0.036, 0.028] },
    gait: { axis: 'z', stride: 0.16, lift: 0.15 }, raise: 0.95, spread: 0.3, sink: 0.14, fold: 0.55, span: 1.6, body: 0.34,
  },
  hermitcrab: {
    // the shell (a turbinate coil, see shellGeom) and the crab living in it; the aperture faces forward and a little down
    shell: { rings: 36, sides: 12, whorls: 2.7, grow: 2.4, rhoEnd: 0.0145, k: 1.15, T: 1.1 },
    gait: { axis: 'z', stride: 0.0085, lift: 0.0065 }, raise: 0.9, spread: 0.3, sink: 0.002, fold: 0.18, span: 0.05, body: 0.013,
  },
};
export const CRAB_IDS = Object.keys(SPECS);
// the hermit crab's pulled-in limbs gather at the aperture; set by hermit() (model units)
SPECS.hermitcrab.mouth = [0, 0.012, 0.002];

// ───────────────────────────── building blocks ─────────────────────────────
/** the carapace: a lens, a dome over and under an outline, a grid of ns around x (2 nh - 1) rings from pole to pole; colorFn(c, { x, y, z, rho, top, th }) */
export function carapace(P, colorFn, bump) {
  const { ns, nh } = P, R = 2 * nh - 1, pos = [], col = [], c = new THREE.Color(), idx = [];
  const sup = (v) => Math.sign(v) * Math.pow(Math.abs(v), 2 / P.pw);
  const vert = (rho, phi, th, up) => {
    const cs = Math.cos(th), sn = Math.sin(th), w = P.wf[0] + (P.wf[1] - P.wf[0]) * (sn + 1) / 2;
    const x = rho * P.cw * sup(cs) * w, z = rho * P.cl * sup(sn);
    const cp = Math.cos(phi), h = up ? P.ht * Math.pow(Math.max(0, cp), P.te) : -P.hb * Math.pow(Math.max(0, -cp), P.be);
    const y = P.cy + h + (up ? bump(x, z, rho) : 0);
    colorFn(c, { x, y, z, rho, top: up, th });
    pos.push(x, y, z); col.push(c.r, c.g, c.b);
  };
  vert(0, 0, 0, true);
  for (let j = 1; j <= R; j++) { const phi = (Math.PI * j) / (2 * nh); for (let k = 0; k < ns; k++) vert(Math.sin(phi), phi, (k / ns) * TAU, phi <= Math.PI / 2 + 1e-6); }
  vert(0, Math.PI, 0, false);
  const v = (j, k) => 1 + (j - 1) * ns + (k % ns), bot = 1 + R * ns;
  for (let k = 0; k < ns; k++) idx.push(0, v(1, k + 1), v(1, k));
  for (let j = 1; j < R; j++) for (let k = 0; k < ns; k++) idx.push(v(j, k), v(j, k + 1), v(j + 1, k), v(j, k + 1), v(j + 1, k + 1), v(j + 1, k));
  for (let k = 0; k < ns; k++) idx.push(bot, v(R, k), v(R, k + 1));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  // outward normals: flip the winding when the first guess came out inside
  const p = g.attributes.position, n = g.attributes.normal; let s = 0;
  for (let i = 0; i < p.count; i++) s += n.getX(i) * p.getX(i) + n.getY(i) * (p.getY(i) - P.cy) + n.getZ(i) * p.getZ(i);
  if (s < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
  return g;
}

/** tag a part: aK = (part, phase, weight along the limb), aP = pivot. A tube's weight runs 0 at its first ring to 1 at its last. */
export function tag(g, part, phase = 0, pivot = [0, 0, 0]) {
  const n = g.attributes.position.count, a = new Float32Array(n * 4), b = new Float32Array(n * 3), sides = g.userData.ring, rows = sides ? (n - 1) / sides : 1;
  for (let i = 0; i < n; i++) {
    const w = sides ? (i < n - 1 ? Math.floor(i / sides) / Math.max(1, rows - 1) : 1) : 1;
    a[i * 4] = part; a[i * 4 + 1] = phase; a[i * 4 + 2] = w;
    b[i * 3] = pivot[0]; b[i * 3 + 1] = pivot[1]; b[i * 3 + 2] = pivot[2];
  }
  g.setAttribute('aK', new THREE.BufferAttribute(a, 4)); g.setAttribute('aP', new THREE.BufferAttribute(b, 3));
  return g;
}

export const lim = (pts, sides, colorFn) => tube(pts, { segs: pts.length, sides, colorFn });   // one ring per point: sharp joints
const mir = (p, s) => [p[0] * s, p[1], p[2]];

/** a leg of the +x (s = 1) or -x side from a spec pair: root inside the body, knee up and out, then down to the ground */
export function walkingLeg(P, p, s, colorFn) {
  const sn = clamp(p.z / P.cl, -1, 1), xr = s * (P.cw * (P.wf[0] + (P.wf[1] - P.wf[0]) * (sn + 1) / 2) * Math.sqrt(Math.max(0.06, 1 - sn * sn)) * P.legIn + 0.003), dx = s * Math.cos(p.ang), dz = Math.sin(p.ang), kh = P.kh * p.h;
  const at = (o, y) => [xr + dx * p.L * o, y, p.z + dz * p.L * o];
  const pt = (o, y, r) => [...at(o, y), p.r * r];
  return lim(P.legShape.map(([o, y, r]) => pt(o, typeof y === 'object' ? P.by + y.b : kh * y, r)), P.legSides, colorFn);
}

/** a claw (cheliped) of the +x (s = 1) or -x side: arm, palm and two fingers, all part 2 around the shoulder */
export function claw(C, s, colorArm, colorPalm, colorTip, sides = 6, scale = 1) {
  const o = C.sh, f = (p) => [o[0] * s + (p[0] * s - o[0] * s) * scale, o[1] + (p[1] - o[1]) * scale, o[2] + (p[2] - o[2]) * scale];
  const [r0, r1, r2] = C.r.map((r) => r * scale), pc = f(C.pc), pr = C.pr.map((r) => r * scale), tip = f(C.tip), sh = f(C.sh), el = f(C.el), wr = f(C.wr);
  const arm = lim([[...sh, r0], [...f([(C.sh[0] + C.el[0]) / 2, (C.sh[1] + C.el[1]) / 2 + 0.002, (C.sh[2] + C.el[2]) / 2]), r0 * 1.02], [...el, r1], [...wr, r2]], sides, colorArm);
  const palm = blob(pc, pr, 0xffffff, { w: 8, h: 6 }), p = palm.attributes.position, col = palm.attributes.color, c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { colorPalm(c, { x: p.getX(i) - pc[0], y: p.getY(i) - pc[1], z: p.getZ(i) - pc[2], r: pr }); col.setXYZ(i, c.r, c.g, c.b); }
  const fr = Math.min(pr[0], pr[1]) * 0.55, gap = Math.min(pr[0], pr[1]) * 0.75;
  const fin = (dy, side) => {   // a finger from the front of the palm to the tip: the fixed finger below (side -1), the movable one above, a little apart
    const b = [pc[0], pc[1] + dy, pc[2] + pr[2] * 0.55], t = [tip[0], tip[1] + side * gap, tip[2]];
    return lim([[...b, fr], [(b[0] + t[0]) / 2 - s * fr * 0.4, (b[1] + t[1]) / 2, (b[2] + t[2]) / 2, fr * 0.75], [...t, fr * 0.2]], 4, colorTip);
  };
  return [tag(arm, 2, 0, sh), tag(palm, 2, 0, sh), tag(fin(-fr * 0.4, -1), 2, 0, sh), tag(fin(fr * 0.4, 1), 2, 0, sh)];
}

/** an eye: a short stalk and a ball; part p */
export function eye(base, tip, rs, rb, part, stalkCol, ballCol = 0x0a0a0c) {
  return [tag(lim([[...base, rs], [...tip, rs * 0.9]], 4, (c) => { c.copy(stalkCol); }), part), tag(blob(tip, [rb, rb, rb], ballCol, { w: 7, h: 5 }), part)];
}

const spike = (at, dir, r, h, color) => {
  const g = new THREE.ConeGeometry(r, h, 4, 1); g.deleteAttribute('uv'); g.translate(0, h / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize())); g.translate(at[0], at[1], at[2]);
  const n = g.attributes.position.count, col = new Float32Array(n * 3); for (let i = 0; i < n; i++) { col[i * 3] = color.r; col[i * 3 + 1] = color.g; col[i * 3 + 2] = color.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
};

// ───────────────────────────── Sally Lightfoot crab ─────────────────────────────
function lightfoot() {
  const P = SPECS.lightfoot, out = [];
  const body = (c, q) => {
    if (q.top) {
      const n = vn(q.x * 150 + 3, q.z * 150), n2 = vn(q.x * 48 + 1, q.z * 48 + 7);
      S(c, 0.8 + 0.06 * n2, 0.17 + 0.05 * n2, 0.07);                                                  // red-orange
      mixTo(c, K(0.96, 0.5, 0.1), smooth(0.45, 0.8, n2) * 0.55);                                     // orange-yellow marbling
      mixTo(c, K(0.5, 0.07, 0.05), smooth(0.62, 0.92, n) * 0.4);                                     // dark red specks
      mixTo(c, K(0.98, 0.84, 0.35), smooth(0.8, 1, q.rho) * 0.42);                                   // pale rim
      mixTo(c, K(0.6, 0.12, 0.1), 1 - smooth(0.04, 0.2, Math.hypot(q.x * 1.2, q.z + 0.004) / P.cw));  // the darker middle of the back
    } else {
      S(c, 0.82, 0.8, 0.76); mixTo(c, K(0.55, 0.72, 0.85), smooth(0.2, 0.7, vn(q.x * 40, q.z * 40)) * 0.7); mixTo(c, K(0.92, 0.5, 0.2), smooth(0.5, 1, q.rho) * 0.55);   // creamy blue-white belly
    }
  };
  const bump = (x, z, rho) => (vn(x * 220 + 5, z * 220) - 0.5) * 0.0016 * smooth(0.05, 0.4, rho) + 0.0014 * Math.exp(-((z - 0.006) ** 2 / 0.00012 + x * x / 0.0016)) * 0;
  const cara = carapace(P, body, bump); out.push(tag(cara, 0));
  const legCol = (c, { v }) => { S(c, 0.84, 0.2, 0.08); mixTo(c, K(0.98, 0.78, 0.3), smooth(0.28, 0.36, v) * (1 - smooth(0.5, 0.58, v)) * 0.85); mixTo(c, K(0.36, 0.07, 0.05), smooth(0.82, 1, v) * 0.7); };
  for (const s of [1, -1]) P.pairs.forEach((p, i) => out.push(tag(walkingLeg(P, p, s, legCol), 1, ((i % 2) + (s > 0 ? 0 : 1)) % 2 * Math.PI + i * 0.35, [s * P.cw * 0.6, P.by, p.z])));
  const armC = (c, { v }) => { S(c, 0.88, 0.3, 0.1); mixTo(c, K(0.98, 0.8, 0.35), smooth(0.7, 1, v) * 0.7); };
  const palmC = (c, { y, z, r }) => { S(c, 0.9, 0.38, 0.12); mixTo(c, K(0.6, 0.8, 0.95), smooth(0.3, 1, z / r[2]) * 0.3); mixTo(c, K(0.98, 0.86, 0.55), smooth(0, -0.9, y / r[1]) * 0.5); };
  const tipC = (c, { v }) => { S(c, 0.82, 0.78, 0.8); mixTo(c, K(0.55, 0.78, 0.95), smooth(0, 1, 1 - v) * 0.55); mixTo(c, K(0.35, 0.1, 0.08), smooth(0.8, 1, v) * 0.6); };
  for (const s of [1, -1]) out.push(...claw(P.claw, s, armC, palmC, tipC, 6));
  for (const s of [1, -1]) out.push(...eye([s * 0.015, 0.039, 0.024], [s * 0.0175, 0.0485, 0.0285], 0.002, 0.0029, 0, K(0.9, 0.55, 0.3)));
  for (const s of [1, -1]) out.push(tag(lim([[s * 0.005, 0.045, 0.03, 0.0008], [s * 0.008, 0.05, 0.041, 0.0006], [s * 0.011, 0.053, 0.05, 0.0003]], 3, (c) => S(c, 0.9, 0.55, 0.3)), 0));   // antennae
  return out;
}

// ───────────────────────────── giant spider crab ─────────────────────────────
function spidercrab() {
  const P = SPECS.spidercrab, out = [], white = K(0.97, 0.9, 0.78);
  const body = (c, q) => {
    if (q.top) {
      const n = vn(q.x * 38 + 4, q.z * 38), n2 = vn(q.x * 10 + 1, q.z * 10 + 7);
      S(c, 0.9 + 0.05 * n2, 0.44 + 0.08 * n2, 0.23 + 0.06 * n2);                                    // orange-salmon, the texture of a rough stone
      mixTo(c, K(0.62, 0.22, 0.13), smooth(0.55, 0.85, n2) * 0.4);
      mixTo(c, white, smooth(0.8, 0.95, n) * 0.75);                                                  // pale tubercle tips
      mixTo(c, K(0.98, 0.78, 0.6), smooth(0.85, 1, q.rho) * 0.45);
    } else { S(c, 0.95, 0.72, 0.55); mixTo(c, white, smooth(0.5, 1, vn(q.x * 15, q.z * 15)) * 0.4); }
  };
  const bump = (x, z, rho) => ((vn(x * 60 + 5, z * 60) - 0.5) * 0.012 + (vn(x * 16, z * 16 + 3) - 0.5) * 0.014) * smooth(0.05, 0.5, rho) + 0.01 * Math.exp(-((z + 0.02) ** 2 / 0.003 + x * x / 0.004));
  const cara = carapace(P, body, bump); out.push(tag(cara, 0));
  // tubercles and spines: two rows along the middle, a ring of short ones near the rim, a pair of horns on the front
  const sp = [], dirOf = (x, z) => [x * 1.2, 1, z * 1.2];
  const topY = (x, z) => { const rho = Math.min(1, Math.hypot(x / P.cw, z / P.cl) * 0.92), cp = Math.sqrt(Math.max(0, 1 - rho * rho)); return P.cy + P.ht * Math.pow(cp, P.te); };
  for (const [x, z] of [[0, 0.1], [0, 0.02], [0, -0.05], [0.07, 0.04], [-0.07, 0.04], [0.08, -0.06], [-0.08, -0.06], [0.11, 0.0], [-0.11, 0.0], [0.05, 0.12], [-0.05, 0.12], [0, -0.12]])
    sp.push(spike([x, topY(x, z) - 0.006, z], dirOf(x * 0.5, z * 0.5), 0.012, 0.03, white));
  for (const s of [1, -1]) out.push(tag(lim([[s * 0.018, 0.375, 0.1, 0.016], [s * 0.026, 0.405, 0.2, 0.011], [s * 0.03, 0.43, 0.31, 0.0]], 5, (c) => { S(c, 0.92, 0.5, 0.28); }), 0));
  for (const g of sp) out.push(tag(g, 0));
  const legCol = (c, { v }) => { S(c, 0.88, 0.42, 0.2); const band = smooth(0.55, 0.8, Math.sin(v * 21 + 1)); mixTo(c, white, band * 0.55); mixTo(c, K(0.55, 0.16, 0.1), smooth(0.9, 1, v) * 0.5); };
  for (const s of [1, -1]) P.pairs.forEach((p, i) => out.push(tag(walkingLeg(P, p, s, legCol), 1, ((i % 2) + (s > 0 ? 0 : 1)) % 2 * Math.PI + i * 0.3, [s * P.cw * 0.6, P.by, p.z])));
  const armC = (c, { v }) => { S(c, 0.9, 0.42, 0.22); mixTo(c, white, smooth(0.55, 0.8, Math.sin(v * 15)) * 0.5); };
  const palmC = (c, { z, r }) => { S(c, 0.92, 0.5, 0.28); mixTo(c, white, smooth(0.3, 1, z / r[2]) * 0.5); };
  const tipC = (c, { v }) => { S(c, 0.95, 0.62, 0.42); mixTo(c, white, smooth(0.4, 1, v) * 0.9); };
  for (const s of [1, -1]) out.push(...claw(P.claw, s, armC, palmC, tipC, 6));
  for (const s of [1, -1]) out.push(...eye([s * 0.045, 0.4, 0.1], [s * 0.052, 0.432, 0.124], 0.008, 0.011, 0, K(0.9, 0.5, 0.3)));
  return out;
}

// ───────────────────────────── common hermit crab ─────────────────────────────
/** a turbinate shell: a circle (axial plane) growing along a logarithmic coil, spire up; returns the geometry in its own frame plus the aperture centre and normal */
function shellGeom(P) {
  const { rings, sides, whorls, grow, rhoEnd, k, T } = P.shell, g = Math.log(grow) / TAU, rho0 = rhoEnd / Math.pow(grow, whorls), thE = whorls * TAU;
  const pos = [], col = [], idx = [], c = new THREE.Color();
  for (let i = 0; i <= rings; i++) {
    const th = (i / rings) * thE, rho = rho0 * Math.exp(g * th) * (i === 0 ? 0.35 : 1), Rc = k * rho, yc = -T * rho;
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * TAU, r = (Rc + rho * Math.cos(a)) * 1, x = r * Math.cos(th), z = r * Math.sin(th), y = yc + rho * Math.sin(a);
      const n = vn(th * 2.2, a * 1.3 + 4), stripe = smooth(0.62, 0.9, Math.sin(a * 2 + th * 0.8) * 0.5 + 0.5), fl = smooth(0.6, 0.85, vn(th * 5 + 9, a * 2.2));
      S(c, 0.86 + 0.06 * n, 0.76 + 0.07 * n, 0.6 + 0.06 * n);                                       // cream
      mixTo(c, K(0.5, 0.3, 0.17), stripe * 0.65); mixTo(c, K(0.42, 0.24, 0.14), fl * 0.4);           // brown spiral bands and flammules
      mixTo(c, K(0.95, 0.9, 0.8), 1 - smooth(0, 0.14, i / rings));                                  // pale apex
      if (i >= rings - 1 && Math.cos(a) < 0.1) mixTo(c, K(0.93, 0.62, 0.55), 0.8);                   // the pink lip
      pos.push(x, y, z); col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) { const a = i * sides + j, b = i * sides + ((j + 1) % sides); idx.push(a, a + sides, b, b, a + sides, b + sides); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx);
  geo.computeVertexNormals();
  // the aperture: centre of the last ring and the growth direction (+theta), which is the way the shell opens
  const rhoE = rho0 * Math.exp(g * thE), ce = new THREE.Vector3((k * rhoE) * Math.cos(thE), -T * rhoE, (k * rhoE) * Math.sin(thE)), ne = new THREE.Vector3(-Math.sin(thE), 0, Math.cos(thE));
  // the middle of the tube and its radius at angle th (the abdomen lies along it)
  const inside = (th) => { const r = rho0 * Math.exp(g * th); return { c: new THREE.Vector3(k * r * Math.cos(th), -T * r, k * r * Math.sin(th)), r }; };
  return { geo, ce, ne, inside, thE };
}

function hermitcrab() {
  const P = SPECS.hermitcrab, out = [], { geo, ce, ne, inside, thE } = shellGeom(P);
  // orient the shell: the opening faces forward and a little down, the spire up and back
  const nT = new THREE.Vector3(0, -0.3, 1).normalize(), uT = new THREE.Vector3(0, 1, -0.55);
  uT.sub(nT.clone().multiplyScalar(uT.dot(nT))).normalize();
  const uS = new THREE.Vector3(0, 1, 0); uS.sub(ne.clone().multiplyScalar(uS.dot(ne))).normalize();
  const bs = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(uS, ne), uS, ne), bt = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(uT, nT), uT, nT);
  const Rm = bt.multiply(bs.invert()), ap = ce.clone().applyMatrix4(Rm);
  geo.applyMatrix4(Rm); geo.translate(-ap.x, -ap.y, -ap.z);
  geo.computeBoundingBox();
  const lift = 0.0025 - geo.boundingBox.min.y; geo.translate(0, lift, 0);
  const M = [0, lift, 0];   // the aperture centre
  P.mouth = [0, lift + 0.0005, 0.003];
  geo.computeVertexNormals();
  out.push(tag(geo, 0));
  const at = (x, y, z) => [M[0] + x, M[1] + y, M[2] + z];
  const bodyC = (c) => S(c, 0.88, 0.4, 0.16), pale = K(0.97, 0.88, 0.7);
  // abdomen inside the shell, thorax in the opening
  // the abdomen coils up inside the shell: blobs along the tube behind the aperture
  for (const [d, f] of [[0.5, 0.85], [1.15, 0.8], [1.8, 0.72]]) {
    const q = inside(thE - d), v = q.c.applyMatrix4(Rm).sub(ap); v.y += lift;
    out.push(tag(blob([v.x, v.y, v.z], [q.r * f, q.r * f, q.r * f], K(0.82, 0.5, 0.36), { w: 8, h: 6 }), 0));
  }
  out.push(tag(blob(at(0, -0.0008, 0.008), [0.0085, 0.0075, 0.0095], K(0.9, 0.42, 0.16), { w: 8, h: 6 }), 5));
  for (const s of [1, -1]) {
    out.push(...eye(at(s * 0.0034, 0.0035, 0.012), at(s * 0.0048, 0.0118, 0.0205), 0.0009, 0.0015, 5, K(0.95, 0.75, 0.6)));
    out.push(tag(lim([[...at(s * 0.003, 0.004, 0.015), 0.0005], [...at(s * 0.006, 0.0075, 0.026), 0.0004], [...at(s * 0.009, 0.007, 0.036), 0.00025]], 3, (c) => S(c, 0.9, 0.6, 0.35)), 5));
    out.push(tag(lim([[...at(s * 0.002, 0.002, 0.016), 0.0004], [...at(s * 0.004, 0.0, 0.026), 0.0003], [...at(s * 0.005, -0.002, 0.034), 0.0002]], 3, (c) => S(c, 0.9, 0.6, 0.35)), 5));
  }
  // claws: the right one (+x) is the big door of the shell
  const armC = (c, { v }) => { S(c, 0.9, 0.46, 0.2); mixTo(c, pale, smooth(0.6, 1, v) * 0.5); };
  const palmC = (c, { y, z, r }) => { S(c, 0.94, 0.68, 0.45); mixTo(c, pale, smooth(0.1, 1, z / r[2]) * 0.55); mixTo(c, K(0.7, 0.3, 0.14), smooth(0.6, 1, vn(y * 900 + z * 400, z * 700)) * 0.35); };
  const tipC = (c, { v }) => { S(c, 0.97, 0.9, 0.78); mixTo(c, K(0.4, 0.2, 0.12), smooth(0.9, 1, v) * 0.5); };
  const bigC = { sh: at(0.0065, -0.004, 0.013), el: at(0.013, -0.002, 0.02), wr: at(0.0135, -0.001, 0.026), pc: at(0.0135, 0.0005, 0.0335), pr: [0.0068, 0.0053, 0.0105], tip: at(0.011, -0.001, 0.047), r: [0.0021, 0.0022, 0.002] };
  const smallC = { sh: at(0.0065, -0.004, 0.013), el: at(0.011, -0.002, 0.0185), wr: at(0.011, -0.001, 0.0225), pc: at(0.0112, 0, 0.027), pr: [0.0043, 0.0035, 0.0066], tip: at(0.0098, -0.001, 0.038), r: [0.0016, 0.0017, 0.0015] };
  out.push(...claw(bigC, 1, armC, palmC, tipC, 5), ...claw(smallC, -1, armC, palmC, tipC, 5));
  // walking legs: two pairs reaching out of the shell's mouth to the ground; the pairs not shown stay hidden inside
  const legC = (c, { v }) => { S(c, 0.9, 0.44, 0.2); mixTo(c, pale, smooth(0.5, 0.7, Math.sin(v * 15 + 1)) * 0.5); };
  [[0.003, 0.012], [-0.004, -0.004]].forEach(([zr, dz], i) => {   // [z of the root, how far the tip lies ahead of it]
    for (const s of [1, -1]) {
      const root = at(s * 0.004, -0.0022, zr), tz = M[2] + zr + dz, ky = M[1] + 0.0065;
      out.push(tag(lim([[...at(s * 0.0006, -0.0024, zr), 0.0016], [...root, 0.0016], [s * 0.012, ky, (root[2] + tz) / 2, 0.0013], [s * 0.0205, ky * 0.55, tz, 0.001], [s * 0.0275, 0.0025, tz, 0.0007], [s * 0.03, 0, tz, 0.0003]], 5, legC), 1, (((i % 2) + (s > 0 ? 0 : 1)) % 2) * Math.PI + i * 0.4, root));
    }
  });
  return out;
}

// ───────────────────────────── assembly ─────────────────────────────
const BUILD = { lightfoot, spidercrab, hermitcrab };
const cache = new Map();

/** The animated model: one shared geometry per species with the `aK` / `aP` attributes (see the header). */
export function baseGeometry(id) {
  let g = cache.get(id);
  if (!g) {
    const ps = BUILD[id]();
    for (const p of ps) { for (const k of Object.keys(p.attributes)) if (!['position', 'normal', 'color', 'aK', 'aP'].includes(k)) p.deleteAttribute(k); if (!p.index) p.setIndex([...Array(p.attributes.position.count).keys()]); }
    g = mergeGeometries(ps, false);
    // the legs and claws move: bound them generously (the claws raised, the legs' step, the sink)
    g.computeBoundingBox(); const b = g.boundingBox, r = Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z, b.max.y) * 1.25;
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
