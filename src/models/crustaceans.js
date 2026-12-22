import * as THREE from 'three';
import { hash, smooth } from './kit.js';
import { Mesh, K, mixc, vn } from './echinoderms.js';

/**
 * Crustaceans (see src/groups/crustaceans.js): Caribbean spiny lobster, European lobster, peacock mantis shrimp, goose barnacle, giant acorn barnacle and the krill that swarms in open water.
 * One merged indexed geometry per species at its REAL size in metres (the game scales them up like the clams and crabs): y up, nose / front toward +z, the animal rests on y = 0 (the burrow mouth of the
 * mantis shrimp, the rock under a barnacle).
 * Vertex attributes (every vertex has both, zero where unused; `Mesh` of src/models/echinoderms.js):
 *   aK (vec3)  part, p1, p2        aD (vec4)  pivot (xyz) and a part parameter
 *   lobsters   part 0 body, 1 walking leg (p1 gait phase, p2 position along the leg 0 root .. 1 tip, pivot = root), 2 claw (raised about the shoulder pivot), 3 antenna (p1 phase, p2 0 root .. 1 tip, pivot = root),
 *              5 swimmeret / tail fan (small beat), 7 eye (stays visible when the lobster hides in a crevice)
 *   mantis     part 0 body (tilted up out of its burrow), 3 antenna (as above), 4 eye (p1 side; swivels about the pivot), 8 raptorial claw (pivot = shoulder, p1 side), 9 burrow (never moves)
 *   barnacles  part 0 stalk / wall, 6 cirrus (p1 phase, p2 root .. tip, pivot = root), 7 valve (p1 side -1 | +1; pivot = hinge)
 *   krill      part 0 body, 1 tail (p2 0 .. 1 from the joint to the tip; pivot = the joint)
 * The animation is all in the vertex shaders (src/groups/crustaceans.js, src/groups/krill.js).
 * Tris: spinylobster ~2800, europeanlobster ~3300, peacockmantis ~2300, goosebarnacle ~900, giantbarnacle ~1200, krill swarm member 24 (the encyclopedia krill ~700).
 */

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ───────────────────────────── species ─────────────────────────────
// span: the whole animal (m, for the photo scorer), rad: half of it on the ground (footprint and spacing), body: height of the photo centre over the ground (m)
export const SPECS = {
  spinylobster: { kind: 'lobster', span: 0.36, rad: 0.17, body: 0.05, gait: { stride: 0.03, lift: 0.022 }, raise: 0, spread: 0, sink: 0.07, fold: 0.6, ant: 0.045, tilt: 0.1 },
  europeanlobster: { kind: 'lobster', span: 0.5, rad: 0.2, body: 0.06, gait: { stride: 0.035, lift: 0.025 }, raise: 0.9, spread: 0.28, sink: 0.08, fold: 0.6, ant: 0.03, tilt: 0.1 },
  peacockmantis: { kind: 'mantis', span: 0.16, rad: 0.06, body: 0.03, pitch: 0.95, retreat: 0.14 },
  goosebarnacle: { kind: 'barnacle', span: 0.09, rad: 0.015, body: 0.045, valve: 0.3, sweep: 0.5 },
  giantbarnacle: { kind: 'barnacle', span: 0.16, rad: 0.04, body: 0.07, valve: 0.42, sweep: 0.42 },
  krill: { kind: 'krill', span: 0.05, rad: 0.02, body: 0.01 },
};
export const CRUSTACEAN_IDS = Object.keys(SPECS);

// ───────────────────────────── building blocks ─────────────────────────────
/** write the part tags into the vertices created from index `from` on is not needed: every builder takes `tag(ctx) -> [k0, k1, k2, d0, d1, d2, d3]` */
const T0 = [0, 0, 0, 0, 0, 0, 0];

/**
 * A tube along a Catmull-Rom path through pts [x, y, z, radius]; colour col(c, { t, a, s, co }), tag(ctx) = { t, j } -> tag array. Closed at both ends.
 * flat < 1 squashes the cross-section along the second frame axis; wob(t, a) scales the radius.
 */
function tubeM(m, pts, { sides = 6, segs = Math.max(3, (pts.length - 1) * 2), col, tag = () => T0, flat = 1, wob = null }) {
  const from = m.i.length, curve = new THREE.CatmullRomCurve3(pts.map((p) => V(p[0], p[1], p[2])), false, 'catmullrom', 0.5), rows = [], c = new THREE.Color();
  const tan = V(), b = V(), q = V(), pos = V(); let nrm = null; const first = [], last = [];
  for (let j = 0; j <= segs; j++) {
    const t = j / segs; curve.getPoint(t, pos); curve.getTangent(t, tan).normalize();
    if (!nrm) nrm = Math.abs(tan.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0);
    nrm.sub(q.copy(tan).multiplyScalar(nrm.dot(tan))).normalize(); b.crossVectors(tan, nrm);
    const u = t * (pts.length - 1), k = Math.min(pts.length - 2, Math.floor(u)), r0 = lerp(pts[k][3], pts[k + 1][3], u - k), row = [];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * TAU, co = Math.cos(a), si = Math.sin(a), r = r0 * (wob ? wob(t, a) : 1);
      col(c, { t, a, s: si, co });
      const g = tag({ t, j, s: si, co });
      row.push(m.v(pos.x + (nrm.x * si * flat + b.x * co) * r, pos.y + (nrm.y * si * flat + b.y * co) * r, pos.z + (nrm.z * si * flat + b.z * co) * r, c, ...g));
    }
    rows.push(row);
  }
  m.rings(rows);
  for (const [ring, t] of [[rows[0], 0], [rows[segs], 1]]) { col(c, { t, a: 0, s: 0, co: 1 }); m.cap(ring, c, ...tag({ t, j: t ? segs : 0, s: 0, co: 0 })); }
  m.solid(from);
  return rows;
}

/** an ellipsoid; col(c, { x, y, z, nx, ny, nz }) with the offset from the centre and the unit normal */
function ellM(m, ctr, r, { col, tag = () => T0, w = 8, h = 6, rot = null }) {
  const from = m.i.length, c = new THREE.Color(), rows = [], top = [], tmp = V();
  const at = (th, ph) => {
    const nx = Math.sin(th) * Math.cos(ph), ny = Math.cos(th), nz = Math.sin(th) * Math.sin(ph);
    tmp.set(nx * r[0], ny * r[1], nz * r[2]); if (rot) tmp.applyMatrix4(rot);
    col(c, { x: tmp.x, y: tmp.y, z: tmp.z, nx, ny, nz, th });
    return m.v(ctr[0] + tmp.x, ctr[1] + tmp.y, ctr[2] + tmp.z, c, ...tag({ nx, ny, nz, th }));
  };
  const a0 = at(0, 0); top.push(a0);
  for (let i = 1; i < h; i++) { const row = []; for (let j = 0; j < w; j++) row.push(at((i / h) * Math.PI, (j / w) * TAU)); rows.push(row); }
  const a1 = at(Math.PI, 0);
  for (let j = 0; j < w; j++) { m.t(a0, rows[0][(j + 1) % w], rows[0][j]); m.t(a1, rows[h - 2][j], rows[h - 2][(j + 1) % w]); }
  m.rings(rows); m.solid(from);
}

/** a four sided cone: base centre `at`, direction `dir`, base radius r, length h */
function coneM(m, at, dir, r, h, col, tag = T0) {
  const from = m.i.length, d = V(...dir).normalize(), u = V(-d.z, 0, d.x); if (u.lengthSq() < 1e-6) u.set(1, 0, 0); u.normalize(); const w = V().crossVectors(d, u), base = [];
  for (let s = 0; s < 4; s++) { const a = (s / 4) * TAU + 0.78, cu = Math.cos(a) * r, cw = Math.sin(a) * r; base.push(m.v(at[0] + u.x * cu + w.x * cw, at[1] + u.y * cu + w.y * cw, at[2] + u.z * cu + w.z * cw, col, ...tag)); }
  const ap = m.v(at[0] + d.x * h, at[1] + d.y * h, at[2] + d.z * h, col, ...tag);
  for (let s = 0; s < 4; s++) m.t(base[s], base[(s + 1) % 4], ap);
  m.cap(base, col, ...tag); m.solid(from);
}

/** a flat leaf from `root` to `tip` (width w, lateral direction side); two faces so it is closed */
function leafM(m, root, tip, w, side, colIn, tag = T0, th = 0.0012) {
  const col = typeof colIn === 'function' ? (() => { const c = new THREE.Color(); colIn(c); return c; })() : colIn, from = m.i.length, d = V(tip[0] - root[0], tip[1] - root[1], tip[2] - root[2]), s = V(...side).normalize(), n = V().crossVectors(d, s).normalize().multiplyScalar(th);
  const pt = (u, k) => [root[0] + d.x * u + s.x * w * k, root[1] + d.y * u + s.y * w * k, root[2] + d.z * u + s.z * w * k];
  const ring = [[0, 0], [0.4, 1], [0.85, 0.7], [1, 0], [0.85, -0.7], [0.4, -1]].map(([u, k]) => pt(u, k));
  const top = ring.map((p) => m.v(p[0] + n.x, p[1] + n.y, p[2] + n.z, col, ...tag)), bot = ring.map((p) => m.v(p[0] - n.x, p[1] - n.y, p[2] - n.z, col, ...tag));
  for (let i = 1; i < 5; i++) m.t(top[0], top[i], top[i + 1]);
  for (let i = 1; i < 5; i++) m.t(bot[0], bot[i + 1], bot[i]);
  for (let i = 0; i < 6; i++) { const j = (i + 1) % 6; m.t(top[i], bot[i], top[j]); m.t(top[j], bot[i], bot[j]); }
  m.solid(from);
}

/**
 * A shell along z through sections [{ z, cx, cy, rx, ry, e (superellipse exponent, 2 = ellipse), bot (scale of the lower half)}]; col(c, ctx), tag(ctx) -> tag array. Closed at both ends.
 */
function shellM(m, secs, { sides = 10, col, tag = () => T0 }) {
  const from = m.i.length, c = new THREE.Color(), rows = [];
  secs.forEach((s, i) => {
    const row = [], e = s.e ?? 2;
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * TAU, cs = Math.cos(a), sn = Math.sin(a), sup = (v) => Math.sign(v) * Math.pow(Math.abs(v), 2 / e);
      const x = (s.cx ?? 0) + s.rx * sup(cs), y = s.cy + s.ry * sup(sn) * (sn < 0 ? s.bot ?? 1 : 1);
      const ctx = { i, a, top: sn > 0, side: Math.abs(cs), x, y, z: s.z, t: i / (secs.length - 1), cs, sn };
      col(c, ctx); row.push(m.v(x, y, s.z, c, ...tag(ctx)));
    }
    rows.push(row);
  });
  m.rings(rows);
  for (const i of [0, rows.length - 1]) { const s = secs[i], ctx = { i, a: 0, top: true, side: 0, x: 0, y: s.cy, z: s.z, t: i ? 1 : 0, cs: 0, sn: 1 }; col(c, ctx); m.cap(rows[i], c, ...tag(ctx)); }
  m.solid(from);
  return rows;
}
/** radii and centre of a section list at z (linear) */
function secAt(secs, z) {
  const dir = secs[0].z < secs[secs.length - 1].z ? 1 : -1;
  for (let i = 0; i < secs.length - 1; i++) {
    const a = secs[i], b = secs[i + 1];
    if ((z - a.z) * dir >= 0 && (z - b.z) * dir <= 0) { const t = (z - a.z) / (b.z - a.z || 1); return { cx: lerp(a.cx ?? 0, b.cx ?? 0, t), cy: lerp(a.cy, b.cy, t), rx: lerp(a.rx, b.rx, t), ry: lerp(a.ry, b.ry, t) }; }
  }
  const s = z * dir < secs[0].z * dir ? secs[0] : secs[secs.length - 1]; return { cx: s.cx ?? 0, cy: s.cy, rx: s.rx, ry: s.ry };
}

const tg = (k0, k1 = 0, k2 = 0, d = [0, 0, 0, 0]) => [k0, k1, k2, d[0], d[1], d[2], d[3]];
const paint = (fn) => (c, q) => { fn(c, q); };

// ───────────────────────────── lobsters ─────────────────────────────
const LOB = {
  // the Caribbean spiny lobster: orange-brown, spiny, long thick antennae, no claws, pale spots on every tail segment
  spinylobster: {
    car: [[-0.025, 0.025, 0.022], [0.0, 0.034, 0.03], [0.03, 0.04, 0.034], [0.06, 0.039, 0.033], [0.09, 0.031, 0.027], [0.115, 0.021, 0.019], [0.133, 0.011, 0.011]], cy: 0.056,
    abd: { n: 6, z0: -0.025, len: 0.0335, rx: [0.03, 0.026], ry: [0.027, 0.02], cy: [0.052, 0.034] },
    legs: [[0.098, 0.04, 0.083], [0.075, 0.02, 0.098], [0.052, 0.0, 0.105], [0.03, -0.025, 0.1], [0.008, -0.05, 0.09]], leg: { r: 0.0056, kneeH: 0.085 },
    horns: true, spines: 26, claws: null,
    eye: { x: 0.016, y: 0.066, z: 0.121, r: 0.0085 },
    antennae: { thick: [[0.02, 0.054, 0.125, 0.0115], [0.04, 0.074, 0.19, 0.0098], [0.065, 0.082, 0.29, 0.0066], [0.098, 0.072, 0.4, 0.0042], [0.14, 0.058, 0.5, 0.0019], [0.175, 0.05, 0.57, 0.0005]] },
    lets: [[0.008, 0.054, 0.13, 0.0016], [0.012, 0.064, 0.17, 0.0014], [0.018, 0.066, 0.21, 0.0009], [0.026, 0.062, 0.24, 0.0004]],
    fan: { z: -0.2, len: 0.06, w: 0.02 },
  },
  // the European lobster: deep blue, two unequal claws (a crusher and a cutter), long thin antennae
  europeanlobster: {
    car: [[-0.035, 0.036, 0.032], [0.0, 0.049, 0.043], [0.04, 0.055, 0.049], [0.08, 0.052, 0.046], [0.12, 0.04, 0.037], [0.155, 0.025, 0.024], [0.178, 0.009, 0.011]], cy: 0.07,
    abd: { n: 6, z0: -0.035, len: 0.0385, rx: [0.043, 0.034], ry: [0.037, 0.027], cy: [0.066, 0.044] },
    legs: [[0.13, 0.04, 0.098], [0.1, 0.02, 0.112], [0.07, 0.0, 0.118], [0.04, -0.03, 0.11]], leg: { r: 0.0075, kneeH: 0.105 },
    horns: false, spines: 0, rostrum: true,
    claws: { big: { sh: [0.032, 0.065, 0.15], el: [0.075, 0.06, 0.2], wr: [0.1, 0.05, 0.27], pc: [0.105, 0.052, 0.325], pr: [0.042, 0.03, 0.074], tip: [0.09, 0.046, 0.455], r: [0.013, 0.012, 0.0105] },
      small: { sh: [0.032, 0.065, 0.15], el: [0.07, 0.058, 0.205], wr: [0.088, 0.05, 0.275], pc: [0.09, 0.051, 0.32], pr: [0.027, 0.02, 0.06], tip: [0.078, 0.047, 0.45], r: [0.0105, 0.0095, 0.008] } },
    eye: { x: 0.02, y: 0.08, z: 0.155, r: 0.009 },
    antennae: { thin: [[0.02, 0.07, 0.17, 0.0028], [0.07, 0.09, 0.3, 0.0022], [0.14, 0.08, 0.45, 0.0015], [0.2, 0.06, 0.62, 0.0009], [0.24, 0.045, 0.78, 0.0003]] },
    lets: [[0.008, 0.07, 0.175, 0.0017], [0.014, 0.08, 0.215, 0.0013], [0.02, 0.078, 0.25, 0.0008], [0.026, 0.074, 0.275, 0.0003]],
    fan: { z: -0.27, len: 0.075, w: 0.024 },
  },
};

const LOB_COL = {
  spinylobster: {
    car(c, q) {
      const n = vn(q.x * 90 + 3, q.z * 90), n2 = vn(q.x * 28 + 1, q.z * 28 + 7);
      c.copy(K(0.62 + 0.08 * n2, 0.27 + 0.06 * n2, 0.12)); mixc(c, K(0.33, 0.12, 0.07), smooth(0.5, 0.85, n2) * 0.55); mixc(c, K(0.85, 0.5, 0.2), smooth(0.7, 1, n) * 0.35);   // orange-brown, mottled
      mixc(c, K(0.82, 0.76, 0.58), (q.top ? 0 : 1) * 0.85); mixc(c, K(0.2, 0.08, 0.05), smooth(0.9, 1, q.t) * 0.3);
    },
    abd(c, q) {
      const n = vn(q.x * 70 + 9, q.z * 70);
      c.copy(K(0.6, 0.25, 0.1)); mixc(c, K(0.3, 0.1, 0.06), smooth(0.45, 0.9, n) * 0.5);
      const spot = (q.top && q.side > 0.45 && q.side < 0.88 ? 1 : 0) * smooth(0.2, 0.45, q.u) * (1 - smooth(0.6, 0.85, q.u));   // the pale oval spot on each side of a segment
      mixc(c, K(0.96, 0.9, 0.6), spot * 0.95); mixc(c, K(0.86, 0.78, 0.6), (q.top ? 0 : 1) * 0.8);
    },
    leg(c, q) { c.copy(K(0.58, 0.24, 0.1)); const band = smooth(0.55, 0.62, Math.sin(q.t * 17 + 1) * 0.5 + 0.5); mixc(c, K(0.93, 0.85, 0.55), band * 0.8); mixc(c, K(0.35, 0.12, 0.07), smooth(0.9, 1, q.t) * 0.6); },
    ant(c, q) { c.copy(K(0.55, 0.22, 0.1)); mixc(c, K(0.93, 0.85, 0.6), smooth(0.6, 0.7, Math.sin(q.t * 30) * 0.5 + 0.5) * 0.7 * q.t); },
    fan(c) { c.copy(K(0.62, 0.25, 0.1)); mixc(c, K(0.95, 0.88, 0.55), 0.45); },
    eye: K(0.06, 0.05, 0.05), spine: K(0.92, 0.82, 0.55), stalk: K(0.62, 0.3, 0.14),
  },
  europeanlobster: {
    car(c, q) {
      const n = vn(q.x * 120 + 3, q.z * 120), n2 = vn(q.x * 22 + 1, q.z * 22 + 7);
      c.copy(K(0.07 + 0.04 * n2, 0.1 + 0.05 * n2, 0.42 + 0.12 * n2)); mixc(c, K(0.03, 0.04, 0.2), smooth(0.45, 0.85, n2) * 0.6); mixc(c, K(0.3, 0.38, 0.8), smooth(0.75, 1, n) * 0.35);   // blue, marbled
      mixc(c, K(0.5, 0.28, 0.2), smooth(0.8, 0.95, vn(q.x * 40 + 5, q.z * 40)) * 0.3);
      mixc(c, K(0.88, 0.82, 0.78), (q.top ? 0 : 1) * 0.85);
    },
    abd(c, q) {
      const n = vn(q.x * 80 + 9, q.z * 80), n2 = vn(q.x * 25 + 4, q.z * 25 + 2);
      c.copy(K(0.06 + 0.04 * n2, 0.09 + 0.04 * n2, 0.4 + 0.1 * n2)); mixc(c, K(0.03, 0.04, 0.2), smooth(0.4, 0.8, n) * 0.55); mixc(c, K(0.34, 0.42, 0.82), smooth(0.8, 1, n2) * 0.4);
      mixc(c, K(0.86, 0.8, 0.78), (q.top ? 0 : 1) * 0.85);
    },
    leg(c, q) { c.copy(K(0.1, 0.12, 0.5)); mixc(c, K(0.6, 0.5, 0.55), smooth(0.4, 0.9, q.t) * 0.5); mixc(c, K(0.75, 0.55, 0.5), smooth(0.85, 1, q.t) * 0.7); },
    ant(c, q) { c.copy(K(0.1, 0.12, 0.45)); mixc(c, K(0.6, 0.32, 0.22), q.t * 0.6); },
    fan(c) { c.copy(K(0.08, 0.12, 0.5)); mixc(c, K(0.55, 0.4, 0.4), 0.3); },
    eye: K(0.04, 0.04, 0.05), spine: K(0.4, 0.45, 0.8), stalk: K(0.2, 0.2, 0.5),
  },
};

/** a claw: arm, palm and two fingers, tagged part 2 around the shoulder */
function clawM(m, C, s, col, big) {
  const o = C.sh, piv = [o[0] * s, o[1], o[2]], P = (p) => [p[0] * s, p[1], p[2]], tag = (extra = 0) => tg(2, extra, 0, [...piv, 0]);
  const mid = [(C.sh[0] + C.el[0]) / 2, (C.sh[1] + C.el[1]) / 2 + 0.004, (C.sh[2] + C.el[2]) / 2], arm = [[...P(C.sh), C.r[0]], [...P(mid), C.r[0] * 1.05], [...P(C.el), C.r[1]], [...P(C.wr), C.r[2]]];
  tubeM(m, arm, { sides: 6, segs: 6, col: (c, q) => { c.copy(col.claw); mixc(c, col.tip, smooth(0.5, 1, q.t) * 0.3); }, tag: () => tag() });
  const pc = P(C.pc);
  ellM(m, pc, C.pr, { w: 9, h: 6, col: (c, q) => { c.copy(col.claw); mixc(c, col.tip, smooth(0.3, 1, q.nz) * 0.25 + (q.ny < -0.2 ? 0.15 : 0)); }, tag: () => tag() });
  const fr = Math.min(C.pr[0], C.pr[1]) * 0.4, gap = Math.min(C.pr[0], C.pr[1]) * 0.9, tip = P(C.tip);
  for (const side of [-1, 1]) {   // fixed finger below, movable finger above
    const b = [pc[0], pc[1] + side * fr * 0.4, pc[2] + C.pr[2] * 0.55], t = [tip[0] - s * (big ? 0.004 : 0), tip[1] + side * gap * (big ? 0.35 : 0.5), tip[2]];
    tubeM(m, [[...b, fr], [(b[0] + t[0]) / 2 - s * fr * 0.35, (b[1] + t[1]) / 2, (b[2] + t[2]) / 2, fr * 0.8], [...t, fr * 0.2]], { sides: 4, segs: 3, col: (c, q) => { c.copy(col.claw); mixc(c, col.tip, smooth(0.2, 1, q.t) * 0.85); }, tag: () => tag() });
  }
}

function lobster(id) {
  const P = SPECS[id], L = LOB[id], C = LOB_COL[id], m = new Mesh(), sides = 10;
  // carapace
  const car = L.car.map(([z, rx, ry], i) => ({ z, cy: L.cy, rx, ry, e: 2.4, bot: 0.75 }));
  shellM(m, car, { sides, col: (c, q) => C.car(c, { ...q, x: q.x * 1, z: q.z }), tag: () => tg(0) });
  const topAt = (x, z) => { const s = secAt(car, z); return s.cy + s.ry * Math.sqrt(Math.max(0, 1 - (x / s.rx) ** 2)); };
  if (L.horns) for (const s of [1, -1]) {   // the big frontal horns above the eyes
    coneM(m, [s * 0.014, topAt(0.014, 0.097) - 0.004, 0.097], [s * 0.18, 0.55, 1], 0.0085, 0.045, C.spine, tg(0));
    coneM(m, [s * 0.024, topAt(0.024, 0.085) - 0.004, 0.085], [s * 0.6, 0.5, 0.5], 0.005, 0.02, C.spine, tg(0));
  }
  if (L.rostrum) coneM(m, [0, topAt(0, 0.165) - 0.004, 0.165], [0, 0.15, 1], 0.0075, 0.05, C.spine, tg(0));
  for (let i = 0; i < L.spines; i++) {   // rows of small spines over the back
    const z = -0.01 + 0.12 * hash(i, 3), x = (hash(i, 7) - 0.5) * 1.3 * secAt(car, z).rx * 0.8, y = topAt(x, z);
    coneM(m, [x, y - 0.003, z], [x * 6, 1, 0.5], 0.0038, 0.012 + 0.008 * hash(i, 9), C.spine, tg(0));
  }
  // abdomen: segments with a groove between
  const A = L.abd, ab = [];
  for (let i = 0; i < A.n; i++) {
    const f = i / (A.n - 1), rx = lerp(A.rx[0], A.rx[1], f), ry = lerp(A.ry[0], A.ry[1], f), cy = lerp(A.cy[0], A.cy[1], f), z0 = A.z0 - i * A.len;
    for (const [u, k] of [[0, 0.93], [0.1, 1], [0.82, 1.04], [0.97, 0.94]]) ab.push({ z: z0 - u * A.len, cy, rx: rx * k, ry: ry * k, e: 2.6, bot: 0.7, seg: i, u });
  }
  shellM(m, ab, { sides, col: (c, q) => C.abd(c, { ...q, u: ab[q.i].u }), tag: () => tg(0) });
  // tail fan
  const F = L.fan, fy = A.cy[1] - 0.007, fz = A.z0 - A.n * A.len;
  const fanC = (c) => C.fan(c);
  leafM(m, [0, fy, fz + 0.004], [0, fy - 0.006, fz - F.len], F.w * 0.9, [1, 0, 0], fanC, tg(5, 0, 0.5));
  for (const s of [1, -1]) { leafM(m, [s * 0.008, fy, fz + 0.004], [s * 0.032, fy - 0.006, fz - F.len * 0.9], F.w * 0.85, [1, 0, -s * 0.3], fanC, tg(5, 0, 1)); leafM(m, [s * 0.012, fy, fz + 0.006], [s * 0.052, fy - 0.008, fz - F.len * 0.55], F.w * 0.75, [1, 0, -s * 0.5], fanC, tg(5, 0, 1)); }
  for (let i = 0; i < 4; i++) for (const s of [1, -1]) {   // swimmerets under the tail
    const z = A.z0 - (i + 0.5) * A.len * 1.05, sc = secAt(ab, z);
    tubeM(m, [[s * sc.rx * 0.5, sc.cy - sc.ry * 0.7, z, 0.003], [s * (sc.rx * 0.7 + 0.004), sc.cy - sc.ry * 1.05, z - 0.004, 0.0026], [s * (sc.rx * 0.7 + 0.01), sc.cy - sc.ry * 1.35, z - 0.008, 0.0012]], { sides: 3, segs: 2, col: (c) => C.fan(c), tag: () => tg(5, i * 0.7, 1) });
  }
  // eyes
  for (const s of [1, -1]) {
    const e = L.eye;
    tubeM(m, [[s * e.x * 0.8, e.y - 0.014, e.z - 0.014, e.r * 0.7], [s * e.x, e.y - 0.002, e.z, e.r * 0.7]], { sides: 5, segs: 2, col: (c) => c.copy(C.stalk), tag: () => tg(7) });
    ellM(m, [s * e.x, e.y + 0.002, e.z + 0.001], [e.r, e.r, e.r], { w: 8, h: 5, col: (c) => c.copy(C.eye), tag: () => tg(7) });
  }
  // antennae: the long whips (part 3, p1 phase, p2 from the root to the tip)
  const antCol = (c, q) => C.ant(c, q);
  for (const s of [1, -1]) {
    const pts = (L.antennae.thick || L.antennae.thin).map((p) => [p[0] * s, p[1], p[2], p[3]]);
    tubeM(m, pts, { sides: 5, segs: 10, col: antCol, tag: (q) => tg(3, s * 0.9, q.t, [pts[0][0], pts[0][1], pts[0][2], 1]) });
    const lp = L.lets.map((p) => [p[0] * s * 0.7, p[1], p[2], p[3]]);
    tubeM(m, lp, { sides: 4, segs: 4, col: antCol, tag: (q) => tg(3, s * 0.4, q.t, [lp[0][0], lp[0][1], lp[0][2], 0]) });
  }
  // walking legs (part 1): root under the carapace, knee up and out, foot on the ground (y = 0)
  L.legs.forEach(([z, dz, lat], i) => {
    for (const s of [1, -1]) {
      const sc = secAt(car, z), root = [s * sc.rx * 0.75, L.cy - sc.ry * 0.45, z], kn = [s * lat * 0.58, L.leg.kneeH, z + dz * 0.35], mid = [s * lat * 0.86, L.leg.kneeH * 0.42, z + dz * 0.8], ft = [s * lat, 0, z + dz];
      const ph = (((i % 2) + (s > 0 ? 0 : 1)) % 2) * Math.PI + i * 0.35, r = L.leg.r, pts = [[...root, r * 1.15], [...kn, r * 1.05], [...mid, r * 0.85], [...ft, r * 0.25]];
      tubeM(m, pts, { sides: 5, segs: 6, col: (c, q) => C.leg(c, q), tag: (q) => tg(1, ph, q.t, [root[0], root[1], root[2], 0]) });
    }
  });
  if (L.claws) for (const [which, s] of [['big', 1], ['small', -1]]) clawM(m, L.claws[which], s, { claw: K(0.08, 0.12, 0.5), tip: K(0.82, 0.72, 0.7) }, which === 'big');
  return m;
}

// ───────────────────────────── peacock mantis shrimp ─────────────────────────────
function mantis(still = false) {
  const P = SPECS.peacockmantis, m = new Mesh(), from0 = m.p.length, pivFrom = m.i.length;
  const green = (c, q) => { const n = vn(q.x * 150 + 3, q.z * 150 + 1), n2 = vn(q.x * 40, q.z * 40 + 5); c.copy(K(0.18 + 0.06 * n2, 0.56 + 0.1 * n2, 0.2 + 0.05 * n)); mixc(c, K(0.05, 0.3, 0.15), smooth(0.5, 0.9, n) * 0.4); if (!q.top) mixc(c, K(0.7, 0.85, 0.5), 0.55); };
  // carapace: a short green shield over the head and the front of the thorax, an orange-red front margin
  const car = [[0.02, 0.014, 0.0095], [0.035, 0.0185, 0.012], [0.055, 0.019, 0.0125], [0.072, 0.015, 0.011], [0.082, 0.009, 0.0075], [0.088, 0.004, 0.004]].map(([z, rx, ry]) => ({ z, cy: 0.0, rx, ry, e: 2.4, bot: 0.55 }));
  shellM(m, car, { sides: 10, col: (c, q) => { green(c, q); mixc(c, K(0.95, 0.3, 0.12), smooth(0.7, 1, q.t) * 0.7); }, tag: () => tg(0) });
  // abdomen: six broad, flat plates, each edged blue and red-orange; the first ones green
  const ab = [];
  for (let i = 0; i < 6; i++) {
    const f = i / 5, rx = lerp(0.0185, 0.0235, Math.sin(f * 3)), ry = lerp(0.0085, 0.0065, f), z0 = 0.024 - i * 0.0172;
    for (const [u, k] of [[0, 0.95], [0.1, 1], [0.84, 1.03], [0.97, 0.95]]) ab.push({ z: z0 - u * 0.0172, cy: -0.0005, rx: rx * k, ry: ry * k, e: 3, bot: 0.7, u, seg: i });
  }
  shellM(m, ab, { sides: 10, col: (c, q) => { green(c, q); const u = ab[q.i].u; mixc(c, K(0.2, 0.45, 0.9), smooth(0.7, 0.95, q.side) * 0.7); mixc(c, K(0.95, 0.35, 0.1), smooth(0.9, 1, u) * 0.75 + smooth(0.05, 0, u) * 0.5); }, tag: () => tg(0) });
  // telson: a rounded shield with orange-red spines and the uropods
  const zt = 0.024 - 6 * 0.0172;
  leafM(m, [0, -0.001, zt + 0.002], [0, -0.003, zt - 0.03], 0.017, [1, 0, 0], (c) => { c.copy(K(0.9, 0.3, 0.1)); mixc(c, K(0.25, 0.6, 0.2), 0.3); }, tg(0), 0.002);
  for (const s of [1, -1]) {
    leafM(m, [s * 0.01, -0.001, zt + 0.003], [s * 0.026, -0.004, zt - 0.026], 0.011, [1, 0, -s * 0.4], (c) => { c.copy(K(0.95, 0.38, 0.12)); mixc(c, K(0.2, 0.55, 0.3), 0.25); }, tg(5, 0, 1), 0.0017);
    for (const k of [0, 1, 2]) coneM(m, [s * (0.012 + k * 0.004), -0.002, zt - 0.025 + k * 0.0035], [s * 0.3, 0, -1], 0.0022, 0.012, K(0.95, 0.25, 0.08), tg(0));
  }
  // legs and swimmerets: a row of red-orange feathery pleopods under the abdomen
  for (let i = 0; i < 5; i++) for (const s of [1, -1]) {
    const z = 0.024 - (i + 0.5) * 0.0172;
    tubeM(m, [[s * 0.011, -0.004, z, 0.0016], [s * 0.019, -0.008, z - 0.002, 0.0013], [s * 0.024, -0.007, z - 0.006, 0.0006]], { sides: 3, segs: 2, col: (c) => c.copy(K(0.92, 0.3, 0.12)), tag: () => tg(0) });
  }
  // raptorial claws folded under the head: a bent arm and the spotted club (part 8)
  for (const s of [1, -1]) {
    const piv = [s * 0.011, -0.004, 0.047], tag = () => tg(8, s, 0, [...piv, 0]);
    tubeM(m, [[s * 0.009, -0.0035, 0.044, 0.0042], [s * 0.012, -0.007, 0.058, 0.0044], [s * 0.013, -0.011, 0.07, 0.0036], [s * 0.0125, -0.0105, 0.06, 0.0034]], { sides: 6, segs: 6, col: (c, q) => { c.copy(K(0.95, 0.8, 0.7)); mixc(c, K(0.9, 0.35, 0.2), smooth(0.4, 1, q.t) * 0.6); }, tag });
    ellM(m, [s * 0.0128, -0.0105, 0.078], [0.0053, 0.0048, 0.0135], { w: 9, h: 6, tag, col: (c, q) => { c.copy(K(0.9, 0.32, 0.14)); const sp = vn(q.x * 380 + 2, q.z * 380 + q.y * 380); mixc(c, K(0.95, 0.9, 0.85), smooth(0.7, 0.8, sp) * 0.9 * smooth(-0.6, 0.1, q.ny)); mixc(c, K(0.3, 0.55, 0.9), smooth(0.85, 1, vn(q.x * 220 + 8, q.z * 220)) * 0.5); } });
    tubeM(m, [[s * 0.0128, -0.0095, 0.088, 0.0022], [s * 0.0124, -0.0075, 0.0975, 0.0013], [s * 0.012, -0.0066, 0.1, 0.0004]], { sides: 4, segs: 3, col: (c) => c.copy(K(0.95, 0.9, 0.82)), tag });
  }
  // the walking legs and maxillipeds: two small pairs beside the club
  for (const k of [0, 1]) for (const s of [1, -1]) {
    tubeM(m, [[s * 0.012, -0.006, 0.03 + k * 0.012, 0.0022], [s * 0.02, -0.012, 0.034 + k * 0.012, 0.0018], [s * 0.024, -0.02, 0.04 + k * 0.01, 0.0009]], { sides: 4, segs: 3, col: (c) => c.copy(K(0.9, 0.35, 0.18)), tag: () => tg(0) });
  }
  // eyes on stalks (part 4, p1 side, pivot at the stalk root): a green stalk and a wide, banded eye
  for (const s of [1, -1]) {
    const root = [s * 0.0105, 0.0085, 0.074], tip = [s * 0.0185, 0.0185, 0.082], tag = () => tg(4, s, 0, [...root, 0]);
    tubeM(m, [[...root, 0.0032], [s * 0.0145, 0.0135, 0.078, 0.0029], [...tip, 0.0026]], { sides: 5, segs: 3, col: (c) => c.copy(K(0.2, 0.6, 0.3)), tag });
    ellM(m, [s * 0.0198, 0.0198, 0.0835], [0.0074, 0.0072, 0.0058], { w: 10, h: 7, tag, col: (c, q) => {
      const b = q.ny * 0.5 + 0.5;   // bands across the eye: a pale ring, a blue band, a yellow, a red-orange and green-yellow
      c.copy(K(0.1, 0.12, 0.06)); mixc(c, K(0.95, 0.85, 0.2), smooth(0.58, 0.64, b) * (1 - smooth(0.68, 0.72, b))); mixc(c, K(0.2, 0.45, 0.95), smooth(0.4, 0.46, b) * (1 - smooth(0.52, 0.56, b)));
      mixc(c, K(0.95, 0.3, 0.12), smooth(0.72, 0.76, b) * (1 - smooth(0.8, 0.84, b))); mixc(c, K(0.5, 0.85, 0.3), smooth(0.28, 0.34, b) * (1 - smooth(0.36, 0.4, b)));
    } });
  }
  // antennules, and the red-orange antennal scales
  for (const s of [1, -1]) {
    const piv = [s * 0.005, 0.0, 0.086];
    tubeM(m, [[...piv, 0.0016], [s * 0.009, 0.003, 0.098, 0.0011], [s * 0.013, 0.004, 0.108, 0.0005]], { sides: 4, segs: 4, col: (c) => c.copy(K(0.9, 0.35, 0.2)), tag: (q) => tg(3, s, q.t, [...piv, 0]) });
    leafM(m, [s * 0.008, -0.002, 0.082], [s * 0.022, -0.001, 0.103], 0.0055, [1, 0, 0.2], (c) => c.copy(K(0.96, 0.32, 0.1)), tg(3, s * 0.5, 0.3, [s * 0.008, -0.002, 0.082, 0]), 0.001);
  }
  // tilt the animal up out of its burrow: about x through a point on its axis (the burrow mouth is the origin)
  if (still) return m;   // the Encyclopedia: the animal on its own, level, without the burrow
  const th = P.pitch, zc = 0.04, cs = Math.cos(-th), sn = Math.sin(-th), tr = (arr, o, hasW) => { const y = arr[o + 1], z = arr[o + 2] - zc; arr[o + 1] = y * cs - z * sn; arr[o + 2] = y * sn + z * cs; };
  for (let i = 0; i < m.p.length; i += 3) tr(m.p, i);
  for (let i = 0; i < m.d.length; i += 4) if (m.d[i] || m.d[i + 1] || m.d[i + 2]) tr(m.d, i);
  // the burrow: a dark mouth and a rim of rubble (never moves, part 9)
  const bc = (c, q) => { const n = vn(q.x * 120, q.z * 120); c.copy(K(0.74, 0.68, 0.46)); mixc(c, K(0.5, 0.44, 0.32), n * 0.55); mixc(c, K(0.88, 0.84, 0.7), smooth(0.75, 0.95, vn(q.x * 300 + 4, q.z * 300)) * 0.6); };
  const rim = [], rimIn = [], N = 14, from = m.i.length;
  for (let k = 0; k < N; k++) {
    const a = (k / N) * TAU, rx = 0.034 + 0.004 * hash(k, 3), rz = 0.056 + 0.006 * hash(k, 5), c = new THREE.Color(), cx = Math.cos(a), sz = Math.sin(a);
    bc(c, { x: cx * rx, z: sz * rz }); rim.push(m.v(cx * (rx + 0.014), -0.006, sz * (rz + 0.016), c, 9, 0, 0, 0, 0, 0, 0));
    bc(c, { x: cx * rx, z: sz * rz }); rimIn.push(m.v(cx * rx * 1.02, 0.004 + 0.006 * hash(k, 9), sz * rz * 1.02, c, 9, 0, 0, 0, 0, 0, 0));
  }
  const mouth = [], deep = [], dark = K(0.02, 0.02, 0.025);
  for (let k = 0; k < N; k++) { const a = (k / N) * TAU; mouth.push(m.v(Math.cos(a) * 0.029, 0.0012, Math.sin(a) * 0.046, dark, 9, 0, 0, 0, 0, 0, 0)); deep.push(m.v(Math.cos(a) * 0.02, -0.03, Math.sin(a) * 0.03 - 0.008, dark, 9, 0, 0, 0, 0, 0, 0)); }
  m.rings([rim, rimIn]); m.rings([rimIn, mouth]); m.rings([mouth, deep]); m.cap(deep, dark, 9, 0, 0);
  for (let k = 0; k < 9; k++) {   // a few pebbles of rubble on the rim
    const a = hash(k, 21) * TAU, rr = 0.9 + 0.25 * hash(k, 22), s = 0.004 + 0.006 * hash(k, 23), c = new THREE.Color();
    c.copy(K(0.62, 0.58, 0.5)); mixc(c, K(0.9, 0.86, 0.78), hash(k, 24) * 0.7);
    ellM(m, [Math.cos(a) * 0.043 * rr, 0.004, Math.sin(a) * 0.066 * rr], [s * 1.3, s * 0.8, s], { w: 6, h: 4, col: (cc) => cc.copy(c), tag: () => tg(9) });
  }
  void from; void from0; void pivFrom;
  return m;
}

// ───────────────────────────── barnacles ─────────────────────────────
const CIRR = (m, n, root, sp, colA, colB, size, tagBase, lens) => {
  // n curled cirri fanning from a slit: each a comma of 5 points, root pivot (aD) for the sweep
  for (let i = 0; i < n; i++) {
    const f = n === 1 ? 0 : i / (n - 1) - 0.5, ph = hash(i, sp) * TAU, len = size * (0.8 + 0.5 * hash(i, sp + 3)), a = f * 1.4, r0 = root(f), dz = Math.sin(a), dx = Math.cos(a) * (hash(i, 5) - 0.5) * 0.3;
    const pts = [[r0[0], r0[1], r0[2], 0.001 * size / 0.01], [r0[0] + dx * len * 0.2, r0[1] + len * 0.35, r0[2] + dz * len * 0.28, 0.0009 * size / 0.01], [r0[0] + dx * len * 0.4, r0[1] + len * 0.7, r0[2] + dz * len * 0.7, 0.00065 * size / 0.01], [r0[0] + dx * len * 0.5, r0[1] + len * 0.92, r0[2] + dz * len * 1.15, 0.00045 * size / 0.01], [r0[0] + dx * len * 0.45, r0[1] + len * 0.8, r0[2] + dz * len * 1.5, 0.0002 * size / 0.01]];
    tubeM(m, pts, { sides: 4, segs: 5, col: (c, q) => { c.copy(colA); mixc(c, colB, smooth(0.3, 1, q.t)); }, tag: (q) => tg(6, ph, q.t, [r0[0], r0[1], r0[2], f]) });
  }
};

function goose() {
  const m = new Mesh(), stalk = (c, q) => { const n = vn(q.a * 3 + 2, q.t * 20), n2 = vn(q.a * 7, q.t * 45 + 3); c.copy(K(0.55 + 0.08 * n, 0.4 + 0.06 * n, 0.38 + 0.06 * n)); mixc(c, K(0.82, 0.68, 0.6), smooth(0.7, 1, n2) * 0.5); mixc(c, K(0.3, 0.22, 0.22), (1 - q.t) * 0.3); };
  // the fleshy neck: a scaly, slightly curved stalk with soft ridges
  tubeM(m, [[0, -0.006, 0, 0.0085], [0.0008, 0.01, 0.0006, 0.0072], [0.0026, 0.026, 0.0016, 0.0066], [0.0034, 0.04, 0.002, 0.0063]], { sides: 8, segs: 9, col: stalk, tag: () => tg(0), wob: (t, a) => 1 + 0.07 * Math.sin(t * 60 + a * 2) });
  // the head: two big valves (the movable plates; they part to let the cirri out) and a ring of smaller plates
  const plate = (c, q) => { const n = vn(q.x * 260 + 3, q.y * 260 + q.z * 140); c.copy(K(0.86, 0.84, 0.78)); mixc(c, K(0.55, 0.52, 0.5), smooth(0.5, 0.9, n) * 0.5); mixc(c, K(0.22, 0.2, 0.22), smooth(0.9, 1, Math.abs(Math.sin(q.ny * 9))) * 0.35); mixc(c, K(0.35, 0.3, 0.3), smooth(0.1, -0.9, q.ny) * 0.6); };
  const hinge = [0, 0.041, 0.002];
  for (const s of [-1, 1]) ellM(m, [s * 0.0055, 0.0585, 0.0022], [0.0068, 0.0215, 0.0098], { w: 9, h: 7, col: plate, tag: () => tg(7, s, 0, [...hinge, 0]), rot: new THREE.Matrix4().makeRotationX(0.12) });
  for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU + 0.3; ellM(m, [Math.cos(a) * 0.0072, 0.0435 + 0.002 * hash(i, 4), Math.sin(a) * 0.0068 + 0.002], [0.0044, 0.0072, 0.0042], { w: 6, h: 5, col: plate, tag: () => tg(0) }); }
  CIRR(m, 11, (f) => [0, 0.0735, 0.002 + f * 0.011], 3, K(1, 0.78, 0.55), K(0.9, 0.5, 0.4), 0.036, 6);
  return m;
}

function giant() {
  const m = new Mesh(), rows = [], N = 24;
  const wall = (c, q) => {
    const n = vn(q.a * 6 + 1, q.y * 90), n2 = vn(q.a * 2.5 + 4, q.y * 30 + 2), rib = 0.5 + 0.5 * Math.cos(q.a * 6);
    c.copy(K(0.96, 0.84, 0.78)); mixc(c, K(0.72, 0.44, 0.5), smooth(0.3, 0.9, 1 - rib) * 0.55); mixc(c, K(0.55, 0.42, 0.34), smooth(0.5, 0.95, n) * 0.3); mixc(c, K(0.3, 0.5, 0.25), smooth(0.7, 1, n2) * 0.35 * (1 - q.y / 0.13));
    mixc(c, K(0.96, 0.9, 0.86), smooth(0.6, 1, q.y / 0.13) * 0.25);
  };
  const prof = [[-0.006, 0.043], [0.0, 0.049], [0.012, 0.047], [0.034, 0.041], [0.06, 0.035], [0.09, 0.0305], [0.113, 0.028], [0.126, 0.0295], [0.132, 0.026]];
  const from = m.i.length, c = new THREE.Color();
  prof.forEach(([y, r], i) => {
    const row = [];
    for (let k = 0; k < N; k++) {
      const a = (k / N) * TAU, rib = 1 + 0.08 * Math.cos(a * 6) + 0.03 * Math.cos(a * 12 + y * 20), rr = r * rib * (1 + 0.025 * Math.sin(y * 70 + a * 3));
      wall(c, { a, y: Math.max(0, y) }); row.push(m.v(Math.cos(a) * rr, y, Math.sin(a) * rr, c, 0, 0, 0, 0, 0, 0, 0));
    }
    rows.push(row);
  });
  m.rings(rows);
  c.copy(K(0.2, 0.12, 0.14)); const inner = []; for (let k = 0; k < N; k++) { const a = (k / N) * TAU; inner.push(m.v(Math.cos(a) * 0.022, 0.125, Math.sin(a) * 0.022, c, 0, 0, 0, 0, 0, 0, 0)); }
  m.rings([rows[rows.length - 1], inner]); m.cap(inner, c, 0, 0, 0); m.cap(rows[0], K(0.5, 0.4, 0.38), 0, 0, 0); m.solid(from);
  // the operculum: two beaked valves that part (hinge along z at the rim)
  const hinge = [0, 0.128, 0], op = (c, q) => { const n = vn(q.x * 200 + 2, q.y * 200 + q.z * 100); c.copy(K(0.92, 0.82, 0.78)); mixc(c, K(0.55, 0.36, 0.42), smooth(0.5, 0.9, n) * 0.5); mixc(c, K(0.3, 0.2, 0.24), smooth(0.2, -0.8, q.ny) * 0.5); };
  for (const s of [-1, 1]) {
    ellM(m, [s * 0.0105, 0.1335, 0], [0.0112, 0.0098, 0.0225], { w: 10, h: 7, col: op, tag: () => tg(7, s, 0, [...hinge, 0]) });
    coneM(m, [s * 0.0085, 0.1395, 0.005], [s * 0.1, 1, 0.55], 0.0085, 0.026, K(0.93, 0.84, 0.8), tg(7, s, 0, [...hinge, 0]));   // the beak of each valve
  }
  CIRR(m, 8, (f) => [0, 0.132, f * 0.02], 11, K(0.95, 0.6, 0.5), K(0.8, 0.35, 0.4), 0.032, 6);
  return m;
}

// ───────────────────────────── krill ─────────────────────────────
/** the member of a swarm: 24 triangles (three triangular segments and a small tail fan); part 1 flicks about the joint at z = joint */
function krillLow() {
  const m = new Mesh(), body = K(1.0, 0.6, 0.38), mid = K(0.98, 0.44, 0.26), dark = K(0.1, 0.03, 0.04), red = K(0.92, 0.28, 0.22), JY = 0.02, JZ = -0.05;
  // four sided rings, a little flat, along a body that curves down toward the tail; the tail rings (part 1) flick about the joint
  const ring = (z, y, r, col, part = 0, t = 0) => [0, 1, 2, 3].map((k) => { const a = (k / 4) * TAU + Math.PI / 4; return m.v(Math.cos(a) * r * 0.9, y + Math.sin(a) * r * 0.8, z, col, part, 0, t, 0, JY, JZ, 0); });
  const r0 = ring(0.52, 0.03, 0.04, dark), r1 = ring(0.4, 0.03, 0.2, dark), r2 = ring(0.18, 0.03, 0.27, body), r3 = ring(-0.05, 0.02, 0.24, mid);
  const j = ring(-0.05, 0.02, 0.24, mid, 1, 0), t1 = ring(-0.3, -0.04, 0.19, red, 1, 0.45), t2 = ring(-0.52, -0.13, 0.13, mid, 1, 0.8), t3 = ring(-0.68, -0.21, 0.06, red, 1, 1);
  const link = (A, B) => { for (let k = 0; k < 4; k++) { const k2 = (k + 1) % 4; m.t(A[k], B[k], A[k2]); m.t(A[k2], B[k], B[k2]); } };
  link(r0, r1); link(r1, r2); link(r2, r3); link(j, t1); link(t1, t2); link(t2, t3);
  for (const s of [1, -1]) { const b0 = m.v(s * 0.15, -0.2, -0.7, red, 1, 0, 1, 0, JY, JZ, 0), a0 = m.v(0, -0.21, -0.66, red, 1, 0, 1, 0, JY, JZ, 0), c2 = m.v(s * 0.07, -0.3, -0.98, body, 1, 0, 1, 0, JY, JZ, 0); m.t(a0, b0, c2); m.t(a0, c2, b0); }
  return m;
}
/** the encyclopedia krill: the same animal with more rings, eyes, antennae, thoracic legs and a tail fan (the part tags are dropped there) */
function krillDetail() {
  const m = new Mesh(), L = 0.04;
  const body = (c, q) => { c.copy(K(1.0, 0.5, 0.22)); mixc(c, K(0.95, 0.25, 0.15), smooth(0.5, 1, vn(q.t * 20, q.a * 2)) * 0.4); mixc(c, K(0.5, 0.1, 0.08), smooth(0.85, 1, Math.abs(Math.sin(q.t * 34))) * 0.18); };
  const spine = [[0, 0.0, 0.52 * L, 0.02 * L], [0, 0.02 * L, 0.46 * L, 0.16 * L], [0, 0.03 * L, 0.3 * L, 0.19 * L], [0, 0.035 * L, 0.1 * L, 0.17 * L], [0, 0.02 * L, -0.1 * L, 0.13 * L], [0, 0.0, -0.3 * L, 0.1 * L], [0, -0.02 * L, -0.46 * L, 0.07 * L], [0, -0.03 * L, -0.56 * L, 0.03 * L]];
  tubeM(m, spine, { sides: 8, segs: 16, col: body, tag: () => tg(0), flat: 0.85, wob: (t) => 1 + 0.06 * Math.sin(t * 40) });
  for (const s of [1, -1]) {
    ellM(m, [s * 0.095 * L, 0.05 * L, 0.44 * L], [0.07 * L, 0.07 * L, 0.07 * L], { w: 7, h: 5, col: (c) => c.copy(K(0.03, 0.02, 0.03)), tag: () => tg(0) });
    tubeM(m, [[s * 0.03 * L, 0.05 * L, 0.5 * L, 0.012 * L], [s * 0.1 * L, 0.12 * L, 0.66 * L, 0.01 * L], [s * 0.2 * L, 0.1 * L, 0.8 * L, 0.004 * L]], { sides: 3, segs: 3, col: (c) => c.copy(K(0.95, 0.5, 0.35)), tag: () => tg(0) });
    for (let k = 0; k < 6; k++) tubeM(m, [[s * 0.07 * L, -0.06 * L, (0.4 - k * 0.06) * L, 0.012 * L], [s * 0.13 * L, -0.15 * L, (0.38 - k * 0.06) * L, 0.008 * L], [s * 0.15 * L, -0.22 * L, (0.36 - k * 0.06) * L, 0.003 * L]], { sides: 3, segs: 2, col: (c) => c.copy(K(0.95, 0.55, 0.4)), tag: () => tg(0) });
    for (let k = 0; k < 5; k++) tubeM(m, [[s * 0.05 * L, -0.06 * L, (-0.05 - k * 0.08) * L, 0.01 * L], [s * 0.1 * L, -0.13 * L, (-0.08 - k * 0.08) * L, 0.007 * L], [s * 0.12 * L, -0.19 * L, (-0.12 - k * 0.08) * L, 0.003 * L]], { sides: 3, segs: 2, col: (c) => c.copy(K(0.95, 0.4, 0.3)), tag: () => tg(0) });
    leafM(m, [s * 0.02 * L, -0.02 * L, -0.55 * L], [s * 0.1 * L, -0.03 * L, -0.78 * L], 0.05 * L, [1, 0, 0], (c) => c.copy(K(0.95, 0.4, 0.3)), tg(0), 0.003 * L);
  }
  leafM(m, [0, -0.02 * L, -0.55 * L], [0, -0.03 * L, -0.78 * L], 0.05 * L, [1, 0, 0], (c) => c.copy(K(0.95, 0.4, 0.3)), tg(0), 0.003 * L);
  for (let k = 0; k < 6; k++) ellM(m, [0, -0.095 * L, (0.3 - k * 0.1) * L], [0.017 * L, 0.017 * L, 0.017 * L], { w: 5, h: 4, col: (c) => c.copy(K(0.6, 0.9, 1)), tag: () => tg(0) });   // photophores
  return m;
}

// ───────────────────────────── assembly ─────────────────────────────
const cache = new Map(), lows = new Map();
const BUILD = {
  spinylobster: () => lobster('spinylobster'), europeanlobster: () => lobster('europeanlobster'), peacockmantis: mantis, goosebarnacle: goose, giantbarnacle: giant, krill: krillLow,
};
/** the animated model (attributes aK, aD): one shared geometry per species */
export function baseGeometry(id) {
  let g = cache.get(id);
  if (!g) {
    g = BUILD[id]().geometry(); cache.set(id, g);
    let y = 1e9; const p = g.attributes.position; for (let i = 0; i < p.count; i++) y = Math.min(y, p.getY(i));
    lows.set(id, id === 'peacockmantis' ? 0 : y);
    if (SPECS[id].kind !== 'krill') {   // the legs, claws, antennae and cirri move: bound them generously
      g.computeBoundingBox(); const b = g.boundingBox, r = Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z, b.max.y) * 1.3;
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3((b.min.x + b.max.x) / 2, Math.max(0, b.max.y / 2), (b.min.z + b.max.z) / 2), r);
    }
  }
  return g;
}
/** the height of the animal's origin over what it stands on: the model's lowest point (a mantis shrimp's burrow mouth is its origin) */
export function lowY(id) { baseGeometry(id); return lows.get(id); }
/** fresh geometry for the Encyclopedia view and the mesh check: the rest pose without the animation attributes (the krill: its detailed body) */
export function staticGeometry(id) {
  const g = id === 'krill' ? krillDetail().geometry() : id === 'peacockmantis' ? mantis(true).geometry() : baseGeometry(id).clone();
  g.deleteAttribute('aK'); g.deleteAttribute('aD'); g.computeBoundingSphere();
  return g;
}
/** length (m) of the swarm member model along z */
export const KRILL_MODEL_LEN = 1.45;
/** the direction (unit, in the animal's frame) in which the +x eye stalk of the mantis shrimp rests: root to tip, tilted up out of the burrow with the body */
export function mantisEyeDir() {
  const th = SPECS.peacockmantis.pitch, x = 0.008, y = 0.01, z = 0.008, yy = y * Math.cos(th) + z * Math.sin(th), zz = -y * Math.sin(th) + z * Math.cos(th), l = Math.hypot(x, yy, zz);
  return [x / l, yy / l, zz / l];
}
