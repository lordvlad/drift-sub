import * as THREE from 'three';
import { hash, smooth, resample } from './kit.js';
import { Mesh, K, mixc, vn } from './echinoderms.js';

/**
 * Sea slugs and snails (see src/groups/gastropods.js): eight procedural models, one merged indexed geometry per species at its REAL size in metres (the game scales them up like the clams):
 * +z is the way the animal crawls, y is up, the animal rests on y = lowY(id).
 * Extra vertex attributes (on every vertex):
 *   aK (vec3)  part, and two part parameters
 *   aD (vec4)  pivot (xyz) the part moves about, and a sway amplitude (w); for a shell: unused
 *   slug      part 0 body and mantle (aK.y = rim weight 0..1 toward the mantle edge, aK.z = phase along the edge) | 1 stalk: rhinophore, gill leaf, tentacle (aK.y = 0 base .. 1 tip, aK.z = phase, aD = base and sway) | 2 flap: the sea hare's parapodia (aK.y = edge weight)
 *   snail     part 0 shell (aK.y = turn 0 apex .. 1 aperture or position along the axis, aK.z = angle round the whorl 0..1) | 1 soft body: foot, neck, head (aD = the aperture, where it retracts to) | 2 stalk: tentacle, eye stalk, siphon, proboscis (aK.y = 0..1, aD = aperture, sway)
 *             | 3 mantle (the cowrie's; aD.xyz = the spot under the shell it pulls back to) | 4 mantle papilla (aD.xyz as 3)
 *   dragon    part 0 body | 1 the stalk of a cluster of cerata (aK.y = 0..1) | 2 a ceras, a finger (aK.y = 0 base .. 1 tip, aD.xyz = its base, aD.w = fan position -1..1 in its cluster)
 * Tris: spanishdancer ~2400, chromodoris ~1100, seahare ~1300, bluedragon ~1700, conesnail ~1800, triton ~3300, queenconch ~3200, tigercowrie ~2200.
 */

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ───────────────────────────── species ─────────────────────────────
// kind: slug | snail | dragon; L: body length (m, slug: tail to head; the shader's t = z / L + 0.5); len: shell length; span: the whole animal across / along (m, for the photo scorer);
// rad: half of it on the ground (footprint and spacing); cy: height of the animal's centre over the ground (photo centre)
export const SPECS = {
  spanishdancer: { kind: 'slug', L: 0.40, span: 0.46, rad: 0.2, cy: 0.03 },
  chromodoris: { kind: 'slug', L: 0.055, span: 0.06, rad: 0.026, cy: 0.006 },
  seahare: { kind: 'slug', L: 0.26, span: 0.28, rad: 0.1, cy: 0.05 },
  bluedragon: { kind: 'dragon', L: 0.035, span: 0.055, rad: 0.02, cy: 0 },
  conesnail: { kind: 'snail', len: 0.12, span: 0.15, rad: 0.05, cy: 0.03 },
  triton: { kind: 'snail', len: 0.36, span: 0.4, rad: 0.15, cy: 0.1 },
  queenconch: { kind: 'snail', len: 0.28, span: 0.32, rad: 0.14, cy: 0.09, pivZ: 0.1 },   // pivZ: where the shell pitches about in a hop (the front, on the ground)
  tigercowrie: { kind: 'snail', len: 0.11, span: 0.14, rad: 0.055, cy: 0.03 },
};
export const GASTROPOD_IDS = Object.keys(SPECS);

// ───────────────────────────── building blocks ─────────────────────────────
/**
 * A lofted body along z: rows of closed rings from tail (t = 0) to head (t = 1); half width W, height H of the dome over the sole, rim (the height of the mantle edge over the ground) and ff (the sole's share of the
 * width) come from the profile rows [t, W, H, rim, ff]. Above the sole the top is a superellipse (k, kp), below it the sole is flat and rises to the rim. `ruf` ruffles the rim, nR waves along its length.
 * The ring runs right edge, over the top, left edge, under the sole: a knife edge at the two rim points.
 */
function loftBody(m, o, colFn) {
  const c = new THREE.Color(), R = o.rows, N = o.ring, prof = resample(o.prof, R), rows = [], from = m.i.length, pv = o.pivot || [0, 0, 0];
  const q = { t: 0, u: 0, au: 0, top: true, edge: 0, y: 0, H: 0, x: 0, z: 0 };
  for (let r = 0; r < R; r++) {
    const [t, W, H, rim, ff] = prof[r], z = o.z0 + t * o.L, row = [];
    for (let j = 0; j < N; j++) {
      const phi = (j / N) * TAU, u = Math.cos(phi), top = Math.sin(phi) >= 0, au = Math.abs(u);
      let y = top ? rim + (H - rim) * Math.pow(Math.max(0, 1 - Math.pow(au, o.k)), o.kp) : rim * smooth(ff, 1, au);
      const edge = smooth(o.edge0, 1, au), ap = TAU * o.nR * t + (u < 0 ? 2.3 : 0);
      y += o.ruf * edge * (Math.sin(ap) + 0.45 * Math.sin(1.9 * ap + 1.3));
      q.t = t; q.u = u; q.au = au; q.top = top; q.edge = edge; q.y = y; q.H = H; q.x = W * u; q.z = z;
      colFn(c, q);
      row.push(m.v(W * u, y, z, c, o.part, edge, ap, pv[0], pv[1], pv[2], o.sway || 0));
    }
    rows.push(row);
  }
  m.rings(rows);
  for (const [r, s] of [[0, 0], [R - 1, 1]]) { q.t = s; q.u = 0; q.au = 0; q.top = true; q.edge = 0; q.y = prof[r][2]; q.H = prof[r][2]; colFn(c, q); m.cap(rows[r], c, o.part, 0, 0, pv[0], pv[1], pv[2], o.sway || 0); }
  m.solid(from);
  const at = (t) => { let r = 0; while (r < R - 2 && prof[r + 1][0] < t) r++; const a = prof[r], b = prof[r + 1], f = clamp((t - a[0]) / Math.max(1e-6, b[0] - a[0]), 0, 1); return a.map((v, i) => v + (b[i] - v) * f); };
  /** a point on the dome at (t, u): x, y, z */
  const dorsal = (t, u) => { const [, W, H, rim] = at(t); return [W * u, rim + (H - rim) * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), o.k)), o.kp), o.z0 + t * o.L]; };
  return { at, dorsal };
}

/** a tapered tube through `pts` (radius rad(s) or an array), closed at both ends; colFn(c, s, angle) */
function tube(m, pts, rad, sides, colFn, part, ph = 0, sway = 0, ref = [0, 1, 0], pv = pts[0]) {
  const c = new THREE.Color(), n = pts.length, from = m.i.length, rows = [];
  for (let k = 0; k < n; k++) {
    const s = k / (n - 1), a = pts[Math.max(0, k - 1)], b = pts[Math.min(n - 1, k + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2]; const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    let sx = ty * ref[2] - tz * ref[1], sy = tz * ref[0] - tx * ref[2], sz = tx * ref[1] - ty * ref[0], sl = Math.hypot(sx, sy, sz);
    if (sl < 1e-4) { sx = 1; sy = 0; sz = 0; sl = 1; }
    sx /= sl; sy /= sl; sz /= sl;
    const ux = sy * tz - sz * ty, uy = sz * tx - sx * tz, uz = sx * ty - sy * tx, r = typeof rad === 'function' ? rad(s) : rad[k], row = [];
    for (let j = 0; j < sides; j++) {
      const an = (j / sides) * TAU, cx = Math.cos(an) * r, cy = Math.sin(an) * r; colFn(c, s, an);
      row.push(m.v(pts[k][0] + sx * cx + ux * cy, pts[k][1] + sy * cx + uy * cy, pts[k][2] + sz * cx + uz * cy, c, part, s, ph, pv[0], pv[1], pv[2], sway));
    }
    rows.push(row);
  }
  m.rings(rows);
  colFn(c, 0, 0); m.cap(rows[0], c, part, 0, ph, pv[0], pv[1], pv[2], sway);
  colFn(c, 1, 0); m.cap(rows[n - 1], c, part, 1, ph, pv[0], pv[1], pv[2], sway);
  m.solid(from);
}

/** a leaf: a strip along `pts`, half width half(s), the broad side along `side`, bowed a little; `zig` serrates the edge; open and double sided */
function ribbon(m, pts, half, side, colFn, part, ph = 0, sway = 0, zig = 0, pv = pts[0]) {
  const c = new THREE.Color(), n = pts.length, rows = [];
  for (let k = 0; k < n; k++) {
    const s = k / (n - 1), w = (typeof half === 'function' ? half(s) : half) * (1 + zig * (k % 2 ? 0.3 : -0.2)), row = [];
    for (const e of [-1, 0, 1]) {
      colFn(c, s, e);
      const bow = e === 0 ? 0.25 * w : 0;
      row.push(m.v(pts[k][0] + side[0] * w * e + 0 * bow, pts[k][1] + side[1] * w * e + bow, pts[k][2] + side[2] * w * e, c, part, s, ph, pv[0], pv[1], pv[2], sway));
    }
    rows.push(row);
  }
  for (let k = 0; k < n - 1; k++) for (let j = 0; j < 2; j++) { const A = rows[k], B = rows[k + 1]; m.t(A[j], B[j], A[j + 1]); m.t(A[j + 1], B[j], B[j + 1]); }
}

// ───────────────────────────── sea slugs ─────────────────────────────
const SLUG = {
  spanishdancer: {
    L: 0.40, rows: 40, ring: 26, z0: -0.20, k: 2.6, kp: 0.8, edge0: 0.4, ruf: 0.016, nR: 5,
    prof: [[0, 0.008, 0.01, 0.003, 0.6], [0.07, 0.07, 0.028, 0.012, 0.42], [0.22, 0.15, 0.046, 0.03, 0.27], [0.42, 0.19, 0.054, 0.036, 0.23], [0.62, 0.175, 0.052, 0.034, 0.25], [0.82, 0.105, 0.036, 0.018, 0.4], [0.94, 0.05, 0.022, 0.011, 0.6], [1, 0.01, 0.01, 0.004, 0.8]],
    col(c, q) {
      const n = vn(q.x * 40 + 3, q.z * 40), n2 = vn(q.x * 9 + 1, q.z * 9 + 7);
      if (!q.top) { c.copy(K(0.96, 0.62, 0.5)); mixc(c, K(0.88, 0.3, 0.2), (1 - smooth(0.2, 0.55, q.au)) * 0.5 * n); return; }
      c.copy(K(0.86, 0.1, 0.05)); mixc(c, K(0.7, 0.04, 0.04), smooth(0.4, 0.8, n2) * 0.55); mixc(c, K(0.98, 0.36, 0.1), smooth(0.45, 0.98, q.au) * 0.65 * (0.6 + 0.4 * n));
      mixc(c, K(1, 0.78, 0.58), smooth(0.93, 1, q.au) * 0.7);
    },
  },
  chromodoris: {
    L: 0.055, rows: 22, ring: 20, z0: -0.0275, k: 2.2, kp: 0.7, edge0: 0.62, ruf: 0.0006, nR: 5,
    prof: [[0, 0.002, 0.003, 0.0008, 0.7], [0.1, 0.0085, 0.008, 0.0022, 0.5], [0.3, 0.0132, 0.011, 0.0032, 0.4], [0.55, 0.0145, 0.0118, 0.0036, 0.38], [0.8, 0.011, 0.0095, 0.0032, 0.45], [0.93, 0.006, 0.0062, 0.002, 0.6], [1, 0.002, 0.003, 0.0008, 0.8]],
    col(c, q) {
      if (!q.top) { c.copy(K(0.55, 0.72, 0.98)); mixc(c, K(0.9, 0.92, 1), q.au * 0.3); return; }
      c.copy(K(0.03, 0.2, 0.9));
      const lines = Math.max(smooth(0.045, 0.0, Math.abs(q.au - 0.22)), smooth(0.04, 0.0, Math.abs(q.au - 0.55)));
      mixc(c, K(0.01, 0.03, 0.32), lines * 0.85); mixc(c, K(0.2, 0.55, 1), smooth(0.2, 0.5, vn(q.x * 300, q.z * 300)) * 0.18 * (1 - lines));
      mixc(c, K(1, 0.74, 0.1), smooth(0.8, 0.93, q.au)); mixc(c, K(1, 0.95, 0.55), smooth(0.97, 1, q.au));
    },
  },
  seahare: {
    L: 0.26, rows: 26, ring: 20, z0: -0.13, k: 2, kp: 0.72, edge0: 0.97, ruf: 0, nR: 3,
    prof: [[0, 0.004, 0.006, 0.002, 0.6], [0.08, 0.016, 0.026, 0.003, 0.5], [0.2, 0.038, 0.06, 0.004, 0.55], [0.38, 0.056, 0.095, 0.005, 0.58], [0.55, 0.052, 0.088, 0.005, 0.6], [0.68, 0.032, 0.052, 0.004, 0.65], [0.78, 0.021, 0.034, 0.003, 0.7], [0.9, 0.023, 0.031, 0.003, 0.75], [0.97, 0.012, 0.018, 0.002, 0.8], [1, 0.004, 0.008, 0.001, 0.8]],
    col(c, q) {
      const n = vn(q.x * 70 + 3, q.z * 70 + q.y * 30), n2 = vn(q.x * 18 + 5, q.z * 18 + 2), n3 = vn(q.x * 160 + 9, q.z * 160 + q.y * 90);
      if (!q.top) { c.copy(K(0.5, 0.36, 0.4)); mixc(c, K(0.7, 0.58, 0.58), n * 0.5); return; }
      c.copy(K(0.3, 0.13, 0.24)); mixc(c, K(0.5, 0.26, 0.34), smooth(0.45, 0.85, n2) * 0.75); mixc(c, K(0.12, 0.05, 0.1), smooth(0.5, 0.9, n) * 0.5);
      mixc(c, K(0.8, 0.7, 0.72), smooth(0.8, 0.95, n3) * 0.55);   // pale flecks
    },
  },
};

function addSlug(m, id) {
  const S = SLUG[id], L = S.L, body = loftBody(m, { ...S, part: 0 }, S.col), { at, dorsal } = body;
  const red = (c, s) => c.copy(K(0.9, 0.2, 0.1)).lerp(K(1, 0.5, 0.3), s * 0.6);
  if (id === 'spanishdancer') {
    for (const sg of [-1, 1]) {   // rhinophores: two clubs on the front of the back
      const b = dorsal(0.81, sg * 0.3), pts = [[b[0], b[1] - 0.004, b[2]], [b[0] * 1.2, b[1] + 0.022, b[2] + 0.01], [b[0] * 1.45, b[1] + 0.045, b[2] + 0.018]];
      tube(m, pts, (s) => (0.0035 + 0.0045 * smooth(0.35, 0.8, s) * (1 - 0.5 * smooth(0.92, 1, s))) * (1 + 0.18 * smooth(0.35, 0.6, s) * Math.sin(s * 70)), 6, (c, s) => red(c, s), 1, sg > 0 ? 0 : 1.7, 0.006);
    }
    const g = dorsal(0.27, 0);   // the gills: six feathery leaves in a ring round the vent
    for (let i = 0; i < 6; i++) for (let b = -1; b <= 1; b++) {
      const a = (i / 6) * TAU + 0.3 + b * 0.22, ca = Math.cos(a), sa = Math.sin(a), r0 = 0.017, lean = b === 0 ? 1 : 0.8, base = [ca * r0, g[1] - 0.003, g[2] + sa * r0 * 1.2];
      const pts = [base, [ca * 0.034 * lean, g[1] + 0.02, g[2] + sa * 0.042 * lean], [ca * 0.052 * lean, g[1] + 0.036, g[2] + sa * 0.066 * lean], [ca * 0.062 * lean, g[1] + 0.04, g[2] + sa * 0.08 * lean]];
      ribbon(m, pts, (s) => 0.0075 * Math.sin(Math.PI * Math.min(1, s * 1.15)) + 0.0015, [-sa, 0, ca], (c, s) => c.copy(K(0.9, 0.12, 0.08)).lerp(K(1, 0.55, 0.45), s * 0.8), 1, i * 1.1 + b, 0.008, 1);
    }
  } else if (id === 'chromodoris') {
    for (const sg of [-1, 1]) {
      const b = dorsal(0.8, sg * 0.28), pts = [[b[0], b[1] - 0.001, b[2]], [b[0] * 1.25, b[1] + 0.006, b[2] + 0.002], [b[0] * 1.45, b[1] + 0.012, b[2] + 0.003]];
      tube(m, pts, (s) => 0.0006 + 0.0009 * smooth(0.3, 0.8, s) * (1 - 0.5 * smooth(0.92, 1, s)), 5, (c, s) => c.copy(K(1, 0.82, 0.25)).lerp(K(1, 0.95, 0.65), s), 1, sg > 0 ? 0 : 1.7, 0.0016);
    }
    const g = dorsal(0.3, 0);   // two gill plumes, left and right of the vent, each a fan of leaves
    for (const sg of [-1, 1]) for (let i = 0; i < 5; i++) {
      const a = (i / 4 - 0.5) * 1.5, ca = Math.sin(a), sa = Math.cos(a), x0 = sg * 0.0042, base = [x0, g[1] - 0.001, g[2] + (i - 2) * 0.0012];
      const pts = [base, [x0 + sg * ca * 0.004 + sg * 0.002, g[1] + 0.006, g[2] + sa * 0.0025 - 0.002], [x0 + sg * ca * 0.0085 + sg * 0.003, g[1] + 0.011, g[2] + sa * 0.005 - 0.004], [x0 + sg * ca * 0.012 + sg * 0.004, g[1] + 0.0125, g[2] + sa * 0.0075 - 0.005]];
      ribbon(m, pts, (s) => 0.0026 * Math.sin(Math.PI * Math.min(1, s * 1.1)) + 0.0004, [sa, 0, -ca], (c, s) => c.copy(K(1, 0.74, 0.12)).lerp(K(1, 0.96, 0.62), s * 0.9), 1, i * 0.9 + sg, 0.0026, 1);
    }
  } else {   // sea hare
    for (const sg of [-1, 1]) {   // parapodia: two flaps rising from the sides of the back, ruffled at the edge
      const rowsF = [], nA = 14, nB = 5;
      for (let a = 0; a < nA; a++) {
        const t = 0.2 + (0.5 * a) / (nA - 1), env = Math.sin(Math.PI * (a / (nA - 1))) ** 0.6, [, W] = at(t), base = dorsal(t, sg * 0.55), row = [];
        for (let b = 0; b < nB; b++) {
          const f = b / (nB - 1), x = base[0] * (1 - f * 0.55) + sg * 0.006 * Math.sin(Math.PI * f) * 1.2 * (W / 0.05), y = base[1] + env * (0.01 + 0.052 * f) + 0.0035 * f * f * Math.sin(t * 90 + sg);
          const c = new THREE.Color(); c.copy(K(0.3, 0.12, 0.24)); mixc(c, K(0.62, 0.34, 0.42), f * 0.8); mixc(c, K(0.82, 0.68, 0.7), smooth(0.85, 1, f) * 0.6);
          row.push(m.v(x, y, base[2], c, 2, f, t * 40, 0, 0, 0, 0));
        }
        rowsF.push(row);
      }
      for (let a = 0; a < nA - 1; a++) for (let b = 0; b < nB - 1; b++) { const A = rowsF[a], B = rowsF[a + 1]; m.t(A[b], B[b], A[b + 1]); m.t(A[b + 1], B[b], B[b + 1]); }
    }
    for (const sg of [-1, 1]) {
      const b = dorsal(0.93, sg * 0.35);   // rhinophores: tall rolled ears
      ribbon(m, [[b[0], b[1] - 0.003, b[2]], [b[0] * 1.5, b[1] + 0.018, b[2] - 0.004], [b[0] * 2.1, b[1] + 0.038, b[2] - 0.01], [b[0] * 2.4, b[1] + 0.05, b[2] - 0.016]], (s) => 0.0075 * Math.sin(Math.PI * Math.min(1, s * 0.9 + 0.1)) + 0.002, [0, 0, 1], (c, s) => c.copy(K(0.2, 0.08, 0.16)).lerp(K(0.55, 0.3, 0.4), s * 0.7), 1, sg > 0 ? 0 : 1.7, 0.004, 0);
      const o = dorsal(0.985, sg * 0.4);   // oral tentacles: two broad, short flaps at the snout
      ribbon(m, [[o[0], o[1] - 0.01, o[2] - 0.004], [o[0] * 1.6, o[1] - 0.016, o[2] + 0.004], [o[0] * 2.2, o[1] - 0.022, o[2] + 0.012]], (s) => 0.0065 * (1 - s * 0.8) + 0.001, [0, 1, 0], (c, s) => c.copy(K(0.35, 0.18, 0.26)).lerp(K(0.7, 0.5, 0.55), s * 0.5), 1, sg > 0 ? 0.4 : 2.1, 0.002, 0);
    }
  }
}

// ───────────────────────────── blue dragon ─────────────────────────────
function addDragon(m, id) {
  const body = loftBody(m, {
    L: 0.035, rows: 14, ring: 12, z0: -0.0175, k: 2, kp: 0.7, edge0: 0.9, ruf: 0, nR: 1, part: 0,
    prof: [[0, 0.001, 0.002, 0.0006, 0.5], [0.15, 0.0042, 0.0042, 0.0012, 0.5], [0.4, 0.0062, 0.0052, 0.0015, 0.55], [0.7, 0.0052, 0.0048, 0.0015, 0.55], [0.9, 0.0033, 0.0034, 0.001, 0.6], [1, 0.001, 0.002, 0.0006, 0.6]],
  }, (c, q) => {
    if (q.top) { c.copy(K(0.64, 0.74, 0.84)); mixc(c, K(0.22, 0.38, 0.68), smooth(0.5, 0, q.au) * 0.7); mixc(c, K(0.88, 0.94, 1), smooth(0.4, 1, q.au) * 0.3); }
    else { c.copy(K(0.08, 0.38, 1)); mixc(c, K(0.02, 0.12, 0.6), smooth(0.35, 0.05, Math.abs(q.au - 0.3)) * 0.7); mixc(c, K(0.6, 0.85, 1), smooth(0.6, 1, q.au) * 0.5); }
  });
  const at = body.at;
  for (const sg of [-1, 1]) for (let ci = 0; ci < 3; ci++) {   // three clusters of cerata on each side: a short flat stalk, a fan of fingers
    const t = 0.3 + ci * 0.17, [, W] = at(t), z = -0.0175 + t * 0.035, ph = ci * 1.9 + (sg > 0 ? 0 : 0.9), out = 0.0062 - ci * 0.0006;
    const sp = [[sg * W * 0.8, 0.0004, z], [sg * (W + out * 0.5), -0.0006, z - 0.0016], [sg * (W + out), -0.0007, z - 0.0034]];
    tube(m, sp, [0.0013, 0.001, 0.0008], 5, (c, s) => c.copy(K(0.1, 0.4, 1)).lerp(K(0.55, 0.8, 1), s * 0.4), 1, ph, 0.0006, [0, 1, 0]);
    const nF = 7 - ci;
    for (let f = 0; f < nF; f++) {
      const fx = nF === 1 ? 0 : (f / (nF - 1)) * 2 - 1, k = 0.25 + 0.75 * (f / Math.max(1, nF - 1)), base = [sg * (W + out * k * 0.95), -0.0007, z - 0.0034 * k + 0.0004];
      const ang = fx * 0.95, dx = sg * Math.cos(ang), dz = -Math.sin(ang) * 0.9 - 0.25, dl = Math.hypot(dx, dz), Lf = 0.0135 * (0.75 + 0.4 * Math.cos(fx * 1.3)) * (0.85 + 0.3 * hash(ci * 9 + f, sg + 3));
      const ux = dx / dl, uz = dz / dl, pts = [base, [base[0] + ux * Lf * 0.34, base[1] + Lf * 0.04, base[2] + uz * Lf * 0.34], [base[0] + ux * Lf * 0.68, base[1] + Lf * 0.07, base[2] + uz * Lf * 0.68], [base[0] + ux * Lf, base[1] + Lf * 0.04, base[2] + uz * Lf]];
      tube(m, pts, (s) => 0.00085 * (1 - s * 0.85) + 0.00008, 4, (c, s) => { c.copy(K(0.05, 0.3, 0.98)); mixc(c, K(0.02, 0.1, 0.55), smooth(0.25, 0.5, s) * (1 - smooth(0.5, 0.75, s)) * 0.8); mixc(c, K(0.93, 0.97, 1), smooth(0.72, 1, s)); }, 2, ph + f * 0.7, fx, [0, 1, 0], base);   // fx (the finger's place in the fan, -1..1) rides in aD.w
    }
  }
  for (const sg of [-1, 1]) {   // two tiny rhinophores at the head
    const z = 0.0175 - 0.002, pts = [[sg * 0.0016, 0.0022, z], [sg * 0.0022, 0.0042, z + 0.0016], [sg * 0.0026, 0.006, z + 0.0026]];
    tube(m, pts, [0.0007, 0.0006, 0.0004], 4, (c, s) => c.copy(K(0.2, 0.5, 1)).lerp(K(0.9, 0.95, 1), s), 1, sg > 0 ? 0 : 1, 0.0008);
  }
}

// ───────────────────────────── shells ─────────────────────────────
/**
 * A Raup shell in its own frame (apex at the top, y up): the aperture is an ellipse (semi axes ra radially, rb along the axis, in units of the whorl size s) swept along a logarithmic spiral:
 * the size grows by W each turn, the centre is D sizes from the axis and sinks T sizes (times s) down the axis. `mod(th, ph, th1)` -> [fa, fb, dr] reshapes the ellipse per point (flare, knobs, canal).
 * The result is scaled to the length `len` along the axis, turned so the aperture opens toward +z, tipped back by `tilt`, lifted so its lowest point is `yS` and its aperture centre sits at z = zAp.
 * Returns the aperture: { x, y, z, r (half height of the opening) }.
 */
function spiralShell(m, S, colFn) {
  const c = new THREE.Color(), nP = S.nPhi, k = Math.log(S.W) / TAU, th1 = S.turns * TAU, ths = [];
  for (let th = 0; th < th1; ) { ths.push(th); const fromEnd = (th1 - th) / TAU; th += TAU / (fromEnd < 1 ? S.rLast : fromEnd < 2 ? S.rMid : S.rOld); }
  ths.push(th1);
  const P = [], at = (th, ph) => {
    const s = Math.pow(S.W, (th - th1) / TAU), cp = Math.cos(ph), sp = Math.sin(ph), [fa, fb, dr] = S.mod ? S.mod(th, ph, th1, cp, sp) : [1, 1, 0];
    const rr = S.D * s + s * (S.ra * cp * fa + dr), y = -S.T * s + s * S.rb * sp * fb;
    return [rr * Math.cos(th), y, rr * Math.sin(th), s];
  };
  for (const th of ths) { const row = []; for (let j = 0; j < nP; j++) row.push(at(th, (j / nP) * TAU)); P.push(row); }
  // aperture centre, size and the turn that puts it facing +z
  const last = P[P.length - 1], ctr = [0, 0, 0]; for (const p of last) { ctr[0] += p[0] / nP; ctr[1] += p[1] / nP; ctr[2] += p[2] / nP; }
  let y0 = 1e9, y1 = -1e9; for (const row of P) for (const p of row) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const f = S.len / (y1 - y0), a = th1, ca = Math.cos(a), sa = Math.sin(a), tb = -S.tilt * Math.PI / 180, cb = Math.cos(tb), sb = Math.sin(tb), cr = Math.cos(S.roll || 0), sr = Math.sin(S.roll || 0);
  const tr = (p) => {   // scale, yaw about y (aperture toward +z), tip about x, roll about z
    let x = p[0] * f, y = p[1] * f, z = p[2] * f;
    let x1 = x * ca + z * sa, z1 = -x * sa + z * ca; x = x1; z = z1;
    const y2 = y * cb - z * sb, z2 = y * sb + z * cb; y = y2; z = z2;
    const x3 = x * cr - y * sr, y3 = x * sr + y * cr; return [x3, y3, z];
  };
  let ymin = 1e9; const T = P.map((row) => row.map((p) => { const q = tr(p); ymin = Math.min(ymin, q[1]); return q; }));
  const A = tr(ctr), dx = -A[0], dy = S.yS - ymin, dz = S.zAp - A[2];
  const from = m.i.length, rows = [];
  for (let r = 0; r < T.length; r++) {
    const row = [], th = ths[r];
    for (let j = 0; j < nP; j++) {
      const q = T[r][j]; colFn(c, { th: th / th1, v: j / nP, ph: (j / nP) * TAU, cs: Math.cos((j / nP) * TAU), sn: Math.sin((j / nP) * TAU), x: q[0], y: q[1], z: q[2], th1: th, end: smooth(th1 - 1.1, th1, th), r });
      row.push(m.v(q[0] + dx, q[1] + dy, q[2] + dz, c, 0, th / th1, j / nP, 0, 0, 0, 0));
    }
    rows.push(row);
  }
  m.rings(rows);
  colFn(c, { th: 0, v: 0, ph: 0, cs: 1, sn: 0, x: 0, y: 0, z: 0, th1: 0, end: 0, r: 0 }); m.cap(rows[0], c, 0, 0, 0);
  // the opening: a fan to a point set back inside the shell (the soft body fills it)
  const L2 = T[T.length - 2], q1 = T[T.length - 1], cc = [0, 0, 0], c2 = [0, 0, 0]; for (let j = 0; j < nP; j++) for (let e = 0; e < 3; e++) { cc[e] += q1[j][e] / nP; c2[e] += L2[j][e] / nP; }
  let hy = 0; for (let j = 0; j < nP; j++) hy = Math.max(hy, Math.abs(q1[j][1] - cc[1]));
  const dl = Math.hypot(cc[0] - c2[0], cc[1] - c2[1], cc[2] - c2[2]) || 1, back = hy * 0.9;
  colFn(c, { th: 1, v: 0, ph: 0, cs: 0, sn: 0, x: 0, y: 0, z: 0, th1: th1, end: 1, r: -1 });
  const ci = m.v(cc[0] + dx - ((cc[0] - c2[0]) / dl) * back, cc[1] + dy - ((cc[1] - c2[1]) / dl) * back, cc[2] + dz - ((cc[2] - c2[2]) / dl) * back, c, 0, 1, 0.5, 0, 0, 0, 0);
  for (let j = 0; j < nP; j++) m.t(rows[rows.length - 1][j], rows[rows.length - 1][(j + 1) % nP], ci);
  m.solid(from);
  return { x: A[0] + dx, y: A[1] + dy, z: A[2] + dz, r: hy, w: Math.max(...q1.map((p) => Math.abs(p[0] - cc[0]))), f };
}

const SHELL = {
  triton: {
    len: 0.36, W: 1.62, D: 0.95, T: 3.3, ra: 1.0, rb: 1.0, turns: 8.4, nPhi: 14, rLast: 30, rMid: 18, rOld: 8, tilt: 38, roll: 0, yS: 0.045, zAp: 0.12,
    mod(th, ph, th1, cp, sp) {
      const late = smooth(th1 - 4.6, th1 - 0.4, th), sh = Math.pow(Math.max(0, Math.cos(ph - 0.9)), 3), vr = Math.pow(0.5 + 0.5 * Math.cos(th * 1.25), 7);
      return [1 + 0.035 * vr * (1 + sh) + 0.06 * late * sh * (0.5 + 0.5 * Math.cos(th * 9)) + 0.12 * smooth(th1 - 1.5, th1, th) * Math.max(0, cp), 1 + 0.55 * smooth(th1 - 2.4, th1, th) * Math.max(0, -sp), 0];
    },
    col(c, q) {
      const n = vn(q.th * 90 + 2, q.v * 14 + 1), n2 = vn(q.th * 30 + 7, q.v * 5 + 3), band = 0.5 + 0.5 * Math.cos(q.ph * 3.0 + q.th * 2.0);
      c.copy(K(0.94, 0.86, 0.7)); mixc(c, K(0.62, 0.34, 0.16), smooth(0.5, 0.78, n) * 0.85 * smooth(0.2, 0.9, band)); mixc(c, K(0.78, 0.5, 0.26), smooth(0.45, 0.8, n2) * 0.45);
      mixc(c, K(0.96, 0.92, 0.84), smooth(0.55, 1, q.cs) * 0.15);
      if (q.end > 0.5) { const lip = smooth(0.7, 1, q.end) * smooth(0.1, 0.8, q.cs + 0.4); mixc(c, K(0.98, 0.7, 0.4), lip * 0.8); }
      if (q.r === -1) c.copy(K(0.98, 0.62, 0.32));
    },
  },
  queenconch: {
    len: 0.28, W: 2.2, D: 1.0, T: 2.6, ra: 1.0, rb: 0.95, turns: 5.6, nPhi: 14, rLast: 34, rMid: 22, rOld: 9, tilt: 30, roll: 0, yS: 0.04, zAp: 0.1,
    mod(th, ph, th1, cp, sp) {
      const lip = smooth(th1 - 1.9, th1 - 0.15, th), out = Math.max(0, cp), late = smooth(th1 - 4 * Math.PI, th1 - 0.6, th), sh = Math.pow(Math.max(0, Math.cos(ph - 0.75)), 4);
      const kn = late * sh * Math.pow(0.5 + 0.5 * Math.cos(th * 7 + 1), 2.2) * 0.38;
      return [1 + 0.15 * late + 0.75 * lip * Math.pow(out, 1.2) + kn, (1 + 0.8 * smooth(th1 - 2.2, th1, th) * Math.max(0, -sp)) * (1 - 0.3 * lip * out), 0];
    },
    col(c, q) {
      const n = vn(q.th * 60 + 2, q.v * 9 + 1), n2 = vn(q.th * 20 + 5, q.v * 3 + 8);
      c.copy(K(0.9, 0.8, 0.62)); mixc(c, K(0.78, 0.58, 0.36), smooth(0.4, 0.8, n2) * 0.55); mixc(c, K(0.55, 0.38, 0.22), smooth(0.6, 0.9, n) * 0.35 * (1 - q.end));
      if (q.end > 0.35) { const inner = smooth(-0.4, 0.8, q.cs) * smooth(0.35, 1, q.end); mixc(c, K(1, 0.62, 0.58), inner * 0.95); mixc(c, K(1, 0.86, 0.78), inner * smooth(0.8, 1, q.end) * 0.4); }
      if (q.r === -1) c.copy(K(1, 0.6, 0.56));
    },
  },
};

/** the cone: a surface of revolution about z; apex (spire) at -z, the narrow end (where the animal comes out) at +z */
function addConeShell(m, len, colFn) {
  const R = 26, N = 24, c = new THREE.Color(), rows = [], from = m.i.length, Rm = 0.28 * len, z0 = -0.5 * len;
  const rad = (u) => {   // u: 0 apex .. 1 narrow end
    const sp = 0.14;
    if (u < sp) { const s = u / sp; return Rm * 0.72 * Math.pow(s, 0.9) * (1 + 0.05 * Math.sin(s * 22)); }
    const v = (u - sp) / (1 - sp);
    return Rm * (v < 0.04 ? 0.72 + 0.28 * (v / 0.04) : 1 - 0.86 * Math.pow((v - 0.04) / 0.96, 0.95) * (1 + 0.08 * Math.sin(v * 3)));
  };
  for (let r = 0; r < R; r++) {
    const u = r / (R - 1), z = z0 + u * len, rr = Math.max(0.0008, rad(u)), row = [];
    for (let j = 0; j < N; j++) {
      const a = (j / N) * TAU, slit = Math.exp(-Math.pow(Math.atan2(Math.sin(a + 1.2), Math.cos(a + 1.2)) / 0.16, 2)), rj = rr * (1 - 0.1 * slit * smooth(0.3, 0.9, u)), x = Math.cos(a) * rj, y = Math.sin(a) * rj * 0.93 + Rm * 0.93 * 0.0;
      colFn(c, { u, v: j / N, slit, a, x, y, z }); row.push(m.v(x, y, z, c, 0, u, j / N, 0, 0, 0, 0));
    }
    rows.push(row);
  }
  m.rings(rows); colFn(c, { u: 0, v: 0, slit: 0, a: 0, x: 0, y: 0, z: 0 }); m.cap(rows[0], c, 0, 0, 0); colFn(c, { u: 1, v: 0, slit: 1, a: 0, x: 0, y: 0, z: 0 }); m.cap(rows[R - 1], c, 0, 1, 0);
  m.solid(from);
  return { rMax: Rm };
}

/** a cowrie shell: long, glossy egg, flat underneath with a toothed slit; returns a function giving the point of the shell at (u 0..1 along, a angle: 0 right side, pi/2 top, pi left side, 3pi/2 underneath) */
function cowrieSurface(len, wid, hgt) {
  return (u, a) => {
    const e = Math.sin(Math.PI * Math.pow(u, 0.88)), pr = Math.pow(Math.max(e, 1e-4), 0.62), ca = Math.cos(a), sa = Math.sin(a);
    const x = ca * wid * 0.5 * pr * (0.85 + 0.15 * u), top = sa >= 0, zc = (u - 0.5) * len;
    let y = top ? sa * hgt * pr : sa * hgt * 0.42 * pr;
    const slit = !top ? Math.exp(-Math.pow(x / (0.1 * wid * Math.max(0.2, pr)), 2)) : 0;
    y += slit * hgt * 0.22 * pr; return [x, y, zc, slit];
  };
}

// ───────────────────────────── snails ─────────────────────────────
function addSnail(m, id) {
  const P = SPECS[id], c = new THREE.Color();
  let ap;
  if (id === 'triton' || id === 'queenconch') {
    const S = SHELL[id]; ap = spiralShell(m, S, S.col);
    ap.pv = [0, ap.y, ap.z + 0.012];
    spiralBody(m, id, ap, P);
  } else if (id === 'conesnail') {
    const len = P.len, Rm = 0.28 * len;
    const sc = (c, q) => {   // cream with soft brown bands; the net of brown lines and tents is drawn in the fragment shader (PAT_NET)
      c.copy(K(0.93, 0.86, 0.72)); mixc(c, K(0.5, 0.28, 0.12), smooth(0.35, 0.8, vn(q.u * 9 + 3, q.v * 6 + 2)) * 0.45);
      mixc(c, K(0.98, 0.84, 0.78), q.slit * 0.9); mixc(c, K(0.85, 0.7, 0.5), (1 - smooth(0, 0.14, q.u)) * 0.6);
    };
    // the cone lies on its body: tipped so its axis rises toward the back; built about the z axis and moved up
    addConeShell(m, len, sc);
    const tip = 0.14, ct = Math.cos(tip), st = Math.sin(tip), lift = Rm * 0.8 + 0.006;
    for (let i = 0, p = m.p; i < p.length; i += 3) { const y = p[i + 1], z = p[i + 2]; p[i + 1] = y * ct + z * st + lift; p[i + 2] = -y * st + z * ct; }
    ap = { x: 0, y: lift - 0.002, z: len * 0.5, r: Rm * 0.35, w: Rm * 0.4, pv: [0, lift - Rm * 0.2, len * 0.45] };
    snailBody(m, id, ap, P);
  } else {   // tiger cowrie
    const len = P.len, wid = 0.078, hgt = 0.05, sur = cowrieSurface(len, wid, hgt), NU = 18, NA = 16, rows = [], from = m.i.length, yb = 0.012, anch = [], mrows = [];
    const col = (cc, u, a, slit, lipt) => {
      cc.copy(K(0.96, 0.9, 0.78)); const n = vn(u * 60 + 2, a * 10 + 1);
      if (Math.sin(a) > 0.1) { mixc(cc, K(0.72, 0.46, 0.2), smooth(0.2, 0.8, Math.sin(a)) * 0.55); mixc(cc, K(0.95, 0.88, 0.72), smooth(0.65, 0.95, n) * 0.4); }
      else { mixc(cc, K(0.88, 0.66, 0.42), 0.4); if (slit > 0.2) cc.copy(lipt ? K(0.96, 0.86, 0.7) : K(0.5, 0.28, 0.16)); }
    };
    for (let r = 0; r <= NU; r++) {
      const u = r / NU, row = [];
      for (let j = 0; j < NA; j++) { const a = (j / NA) * TAU, [x, y, z, slit] = sur(u, a); col(c, u, a, slit, (r + (j > NA / 2 ? 1 : 0)) % 2); row.push(m.v(x, y + yb + hgt * 0.5 * 0, z, c, 0, u, j / NA, 0, 0, 0, 0)); }
      rows.push(row);
    }
    m.rings(rows); col(c, 0, 0, 0, 0); m.cap(rows[0], c, 0, 0, 0); m.cap(rows[NU], c, 0, 1, 0); m.solid(from);
    // the mantle: a draped skin over the back and flanks, standing off the shell; it pulls back under the shell when the animal is frightened (aD = the point on the shell it goes to)
    const mfrom = m.i.length, MU = 16, MA = 12, a0 = -0.28, a1 = Math.PI + 0.28;
    const mcol = (cc, u, t, n) => { cc.copy(K(0.62, 0.4, 0.22)); mixc(cc, K(0.35, 0.2, 0.12), smooth(0.4, 0.85, n) * 0.5); mixc(cc, K(0.82, 0.6, 0.4), smooth(0.55, 1, 1 - Math.abs(t * 2 - 1)) * 0.4); };
    const mrowsA = [];
    for (let r = 0; r <= MU; r++) {
      const u = 0.02 + (r / MU) * 0.96, row = [];
      for (let j = 0; j <= MA; j++) {
        const t = j / MA, a = a0 + (a1 - a0) * t, [x, y, z] = sur(u, a), nl = Math.hypot(Math.cos(a) / (wid * 0.5), Math.sin(a) / hgt) || 1;
        const nx = Math.cos(a) / (wid * 0.5) / nl, ny = Math.sin(a) / hgt / nl, off = (0.0065 + 0.0055 * Math.sin(Math.PI * u)) * (0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, t * 1.05 + 0.02))) + (j === 0 || j === MA ? 0.002 : 0);
        const px = x + nx * off, py = y + yb + ny * off, pz = z, n = vn(u * 50 + 3, a * 7);
        mcol(c, u, t, n); const k = 0.9; row.push(m.v(px, py, pz, c, 3, u, t, x * k, (y + yb) * k, z * k, 0));
        if (j === 0 || j === MA) { /* the edge turns under: handled by the next ring below */ }
      }
      mrowsA.push(row);
    }
    for (let r = 0; r < MU; r++) for (let j = 0; j < MA; j++) { const A = mrowsA[r], B = mrowsA[r + 1]; m.t(A[j], B[j], A[j + 1]); m.t(A[j + 1], B[j], B[j + 1]); }
    // papillae: soft branching filaments on the mantle
    const NP = 80;
    for (let i = 0; i < NP; i++) {
      const u = 0.08 + 0.84 * hash(i, 4), t = 0.08 + 0.84 * hash(i, 9), a = a0 + (a1 - a0) * t, [x, y, z] = sur(u, a), nl = Math.hypot(Math.cos(a) / (wid * 0.5), Math.sin(a) / hgt) || 1;
      const nx = Math.cos(a) / (wid * 0.5) / nl, ny = Math.sin(a) / hgt / nl, off = (0.0065 + 0.0055 * Math.sin(Math.PI * u)) * (0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, t * 1.05 + 0.02))), Lp = 0.0095 * (0.6 + 0.6 * hash(i, 13)) * (0.5 + 0.5 * Math.sin(Math.PI * u));
      const bx = x + nx * (off - 0.002), by = y + yb + ny * (off - 0.002), bz = z, ax = nx * 0.85, ay = ny * 0.85 + 0.15, az = (hash(i, 6) - 0.5) * 0.5, al = Math.hypot(ax, ay, az), anc = [x * 0.9, (y + yb) * 0.9, z * 0.9];
      const f2 = m.i.length, ua = -az, uz = ax, ul = Math.hypot(ua, uz) || 1, ex = ua / ul, ez = uz / ul, base = [];
      for (let s = 0; s < 4; s++) { const a2 = (s / 4) * TAU + 0.7, cu = Math.cos(a2) * 0.0024, cw = Math.sin(a2) * 0.0024; c.copy(K(0.7, 0.52, 0.34)); base.push(m.v(bx + ex * cu, by + cw, bz + ez * cu, c, 4, 0, 0, anc[0], anc[1], anc[2], 0)); }
      c.copy(K(0.95, 0.8, 0.55)); const apex = m.v(bx + (ax / al) * Lp, by + (ay / al) * Lp, bz + (az / al) * Lp, c, 4, 1, 0, anc[0], anc[1], anc[2], 0);
      for (let s = 0; s < 4; s++) m.t(base[s], base[(s + 1) % 4], apex);
      m.cap(base, c, 4, 0, 0, anc[0], anc[1], anc[2], 0); m.solid(f2);
    }
    ap = { x: 0, y: yb + hgt * 0.15, z: len * 0.5, r: hgt * 0.3, w: wid * 0.35, pv: [0, yb + 0.004, len * 0.1] };
    snailBody(m, id, ap, P);
  }
}


/** triton and conch: a low foot under the shell, a neck that rises into the aperture and drops to the head in front, then the head's feelers and eyes */
function spiralBody(m, id, ap, P) {
  const pv = ap.pv, len = P.len, w = clamp(Math.min(ap.w, ap.r * 0.9), 0.012, 0.07 * len / 0.3), hf = 0.1 * len, rn = Math.min(w, ap.r * 0.8) * 0.62;
  const col = id === 'triton'
    ? (cc, q) => { const n = vn(q.x * 90 + 4, q.z * 90); cc.copy(K(0.93, 0.74, 0.52)); mixc(cc, K(0.45, 0.22, 0.14), smooth(0.55, 0.85, n) * 0.9); if (!q.top) cc.copy(K(0.95, 0.82, 0.66)); }
    : (cc, q) => { const n = vn(q.x * 70 + 4, q.z * 70); cc.copy(K(0.82, 0.7, 0.5)); mixc(cc, K(0.5, 0.38, 0.22), smooth(0.45, 0.85, n) * 0.8); if (!q.top) cc.copy(K(0.9, 0.82, 0.66)); };
  const zb = ap.z - 0.62 * len, zf = ap.z + 0.24 * len;
  loftBody(m, { L: zf - zb, rows: 12, ring: 14, z0: zb, k: 2, kp: 0.7, edge0: 0.95, ruf: 0, nR: 1, part: 1, pivot: pv, prof: [[0, w * 0.3, hf * 0.5, 0.004, 0.6], [0.25, w * 0.95, hf, 0.004, 0.7], [0.62, w * 1.05, hf, 0.004, 0.7], [0.85, w * 0.8, hf * 0.9, 0.003, 0.7], [1, w * 0.3, hf * 0.5, 0.002, 0.8]] }, col);
  const hz = ap.z + 0.17 * len, hy = hf * 1.05;
  const nk = [[0, hf * 0.5, ap.z - 0.2 * len], [0, ap.y * 0.5, ap.z - 0.07 * len], [0, ap.y, ap.z + 0.01 * len], [0, ap.y * 0.7, ap.z + 0.08 * len], [0, hy, hz]];
  tube(m, nk, [rn * 0.75, rn * 0.95, rn, rn * 0.85, rn * 0.6], 9, (cc, s, a) => col(cc, { x: s * 0.5, z: a * 0.3, top: true }), 1, 0, 0, [1, 0, 0], pv);
  const u = len;
  if (id === 'queenconch') {   // two stalked eyes with a ring of colour, and a small pointed tentacle beside each
    for (const sg of [-1, 1]) {
      const b = [sg * rn * 0.45, hy + rn * 0.3, hz - 0.01 * u], e = [sg * rn * 0.8, b[1] + 0.12 * u, hz + 0.04 * u];
      tube(m, [b, [(b[0] + e[0]) / 2, (b[1] + e[1]) / 2, (b[2] + e[2]) / 2 + 0.01 * u], e], [0.0082, 0.0072, 0.0064], 7, (cc, s) => cc.copy(K(0.8, 0.7, 0.5)).lerp(K(0.62, 0.48, 0.28), s), 2, sg > 0 ? 0 : 1.4, 0.004, [0, 0, 1], pv);
      tube(m, [[e[0], e[1] - 0.001, e[2] - 0.002], [e[0] + sg * 0.003, e[1] + 0.006, e[2] + 0.007], [e[0] + sg * 0.004, e[1] + 0.009, e[2] + 0.011]], [0.0086, 0.0092, 0.005], 8, (cc, s) => cc.copy(s > 0.6 ? K(0.04, 0.04, 0.03) : K(0.94, 0.66, 0.2)), 2, sg > 0 ? 0 : 1.4, 0.004, [0, 0, 1], pv);
      tube(m, [[b[0] + sg * 0.004, b[1] + 0.008, b[2]], [b[0] + sg * 0.018, b[1] + 0.03, b[2] + 0.014], [b[0] + sg * 0.028, b[1] + 0.052, b[2] + 0.022]], (s) => 0.0036 * (1 - s * 0.85) + 0.0005, 5, (cc, s) => cc.copy(K(0.86, 0.76, 0.58)), 2, sg > 0 ? 0.7 : 2.1, 0.004, [0, 0, 1], pv);
    }
  } else {   // triton: two long banded tentacles, the eyes on small bumps at their bases
    for (const sg of [-1, 1]) {
      const b = [sg * rn * 0.4, hy + rn * 0.2, hz - 0.005 * u], pts = [b, [b[0] + sg * 0.025, b[1] + 0.012, b[2] + 0.05], [b[0] + sg * 0.06, b[1] + 0.022, b[2] + 0.1], [b[0] + sg * 0.09, b[1] + 0.03, b[2] + 0.14]];
      tube(m, pts, (s) => 0.0095 * (1 - s * 0.85) + 0.0013, 6, (cc, s) => { cc.copy(K(0.95, 0.78, 0.54)); mixc(cc, K(0.4, 0.2, 0.12), smooth(0.2, 0.5, vn(s * 14 + 3, 2)) * 0.7); }, 2, sg > 0 ? 0 : 1.4, 0.007, [0, 1, 0], pv);
      tube(m, [[b[0] + sg * 0.01, b[1] + 0.003, b[2] + 0.014], [b[0] + sg * 0.014, b[1] + 0.005, b[2] + 0.018]], [0.0048, 0.0048], 6, (cc) => cc.copy(K(0.05, 0.04, 0.03)), 2, sg > 0 ? 0 : 1.4, 0.005, [0, 1, 0], pv);
    }
  }
}

/** the soft parts of a snail, drawn from `ap` (the aperture: x, y, z, r, w, pv = where it retracts to) */
function snailBody(m, id, ap, P) {
  const pv = ap.pv, c = new THREE.Color(), bodyCol = {
    triton: (cc, q) => { const n = vn(q.x * 90 + 4, q.z * 90); cc.copy(K(0.92, 0.72, 0.5)); mixc(cc, K(0.45, 0.22, 0.14), smooth(0.55, 0.85, n) * 0.9); if (!q.top) cc.copy(K(0.95, 0.82, 0.66)); },
    queenconch: (cc, q) => { const n = vn(q.x * 70 + 4, q.z * 70); cc.copy(K(0.82, 0.7, 0.5)); mixc(cc, K(0.5, 0.38, 0.22), smooth(0.45, 0.85, n) * 0.8); if (!q.top) cc.copy(K(0.9, 0.82, 0.66)); },
    conesnail: (cc, q) => { const n = vn(q.x * 120 + 4, q.z * 120); cc.copy(K(0.92, 0.84, 0.7)); mixc(cc, K(0.4, 0.22, 0.12), smooth(0.5, 0.8, n) * 0.85); if (!q.top) cc.copy(K(0.95, 0.88, 0.78)); },
    tigercowrie: (cc, q) => { const n = vn(q.x * 150 + 4, q.z * 150); cc.copy(K(0.95, 0.88, 0.72)); mixc(cc, K(0.35, 0.2, 0.12), smooth(0.6, 0.85, n) * 0.7); },
  }[id];
  // foot, neck and head: one loft from behind the shell to the snout, the sole on the ground
  const zb = ap.z - (id === 'conesnail' ? P.len * 0.78 : id === 'tigercowrie' ? P.len * 0.62 : P.len * 0.5), zf = ap.z + (id === 'conesnail' ? P.len * 0.14 : id === 'tigercowrie' ? P.len * 0.14 : P.len * 0.22), Lb = zf - zb, hA = ap.y + ap.r * 0.55, w = ap.w;
  const tA = (ap.z - zb) / Lb;
  const prof = id === 'conesnail'
    ? [[0, 0.004, 0.004, 0.001, 0.8], [0.2, 0.018, 0.012, 0.002, 0.85], [0.55, 0.02, 0.018, 0.002, 0.85], [0.85, 0.016, 0.022, 0.002, 0.8], [1, 0.006, 0.012, 0.001, 0.8]]
    : id === 'tigercowrie'
      ? [[0, 0.006, 0.008, 0.002, 0.8], [0.3, 0.032, 0.012, 0.003, 0.9], [0.62, 0.034, 0.014, 0.003, 0.9], [0.86, 0.022, 0.016, 0.002, 0.85], [1, 0.008, 0.01, 0.001, 0.8]]
      : [[0, 0.008, 0.012, 0.003, 0.6], [Math.max(0.1, tA - 0.35), Math.max(0.02, w * 0.85), hA * 0.5, 0.004, 0.7], [Math.max(0.2, tA - 0.08), Math.max(0.03, w * 1.0), hA, 0.004, 0.75], [Math.min(0.94, tA + 0.08), Math.max(0.025, w * 0.9), hA * 0.95, 0.004, 0.75], [Math.min(0.97, tA + 0.45), w * 0.5, hA * 0.5, 0.003, 0.75], [1, w * 0.2, hA * 0.25, 0.002, 0.8]];
  prof.sort((a, b) => a[0] - b[0]);
  const body = loftBody(m, { L: Lb, rows: 16, ring: 14, z0: zb, k: 2, kp: 0.7, edge0: 0.95, ruf: 0, nR: 1, part: 1, pivot: pv, prof }, bodyCol);
  const eyeC = (cc, s) => cc.copy(K(0.06, 0.05, 0.04)).lerp(K(0.9, 0.7, 0.3), 0);
  const front = zf - 0.004;
  if (id === 'queenconch') {   // two stalked eyes with a ring of colour, and a small pointed tentacle beside each
    for (const sg of [-1, 1]) {
      const h = body.at(0.93)[2] * 1.05, pts = [[sg * w * 0.3, h * 0.6, front - 0.02], [sg * w * 0.55, h * 1.15, front + 0.005], [sg * w * 0.75, h * 1.7, front + 0.02]];
      tube(m, pts, [0.0075, 0.0068, 0.006], 7, (cc, s) => cc.copy(K(0.8, 0.7, 0.5)).lerp(K(0.65, 0.5, 0.3), s), 2, sg > 0 ? 0 : 1.4, 0.004, [0, 0, 1], pv);
      const e = pts[2]; tube(m, [[e[0], e[1] + 0.001, e[2] + 0.001], [e[0] + sg * 0.002, e[1] + 0.006, e[2] + 0.008], [e[0] + sg * 0.003, e[1] + 0.009, e[2] + 0.012]], [0.0082, 0.0085, 0.0045], 8, (cc, s) => cc.copy(s > 0.55 ? K(0.04, 0.04, 0.03) : K(0.92, 0.66, 0.2)), 2, sg > 0 ? 0 : 1.4, 0.004, [0, 0, 1], pv);
      tube(m, [[sg * w * 0.45, h * 0.9, front - 0.004], [sg * w * 1.2, h * 1.4, front + 0.018], [sg * w * 1.45, h * 1.8, front + 0.034]], (s) => 0.004 * (1 - s * 0.8) + 0.0005, 5, (cc, s) => cc.copy(K(0.85, 0.75, 0.56)), 2, sg > 0 ? 0.7 : 2.1, 0.004, [0, 0, 1], pv);
    }
  } else if (id === 'triton') {   // two long tentacles with the eyes at their bases, a short snout
    for (const sg of [-1, 1]) {
      const h = body.at(0.95)[2], pts = [[sg * w * 0.35, h * 0.55, front - 0.03], [sg * w * 0.75, h * 0.75, front + 0.02], [sg * w * 1.25, h * 0.95, front + 0.06], [sg * w * 1.6, h * 1.1, front + 0.095]];
      tube(m, pts, (s) => 0.0085 * (1 - s * 0.85) + 0.0012, 6, (cc, s) => { cc.copy(K(0.95, 0.75, 0.5)); mixc(cc, K(0.4, 0.2, 0.12), smooth(0.2, 0.5, vn(s * 14 + 3, 2)) * 0.6); }, 2, sg > 0 ? 0 : 1.4, 0.007, [0, 1, 0], pv);
      const b = pts[1]; tube(m, [[b[0] + sg * 0.007, b[1] + 0.003, b[2] + 0.003], [b[0] + sg * 0.011, b[1] + 0.004, b[2] + 0.004]], [0.0045, 0.0045], 6, eyeC, 2, sg > 0 ? 0 : 1.4, 0.005, [0, 1, 0], pv);
    }
  } else if (id === 'conesnail') {   // the siphon: a long tube; the proboscis: a thin pink one that probes ahead
    const h = body.at(0.9)[2];
    tube(m, [[0.012, h * 0.7, front - 0.012], [0.017, h * 1.6, front + 0.012], [0.019, h * 2.3, front + 0.032], [0.018, h * 2.5, front + 0.052]], (s) => 0.0048 * (1 - s * 0.45), 7, (cc, s) => { cc.copy(K(0.92, 0.82, 0.66)); mixc(cc, K(0.36, 0.2, 0.12), smooth(0.4, 0.7, vn(s * 12, 5)) * 0.8); }, 2, 0, 0.006, [1, 0, 0], pv);
    tube(m, [[-0.002, h * 0.55, front], [-0.003, h * 0.8, front + 0.03], [-0.003, h * 0.85, front + 0.065], [-0.004, h * 0.8, front + 0.1]], (s) => 0.0034 * (1 - s * 0.6) + 0.0004, 6, (cc, s) => cc.copy(K(0.96, 0.66, 0.6)).lerp(K(1, 0.88, 0.8), s * 0.5), 2, 1.3, 0.012, [1, 0, 0], pv);
    for (const sg of [-1, 1]) tube(m, [[sg * 0.009, h * 0.7, front - 0.004], [sg * 0.014, h * 0.9, front + 0.006]], [0.0022, 0.0018], 5, (cc, s) => (s > 0.8 ? cc.copy(K(0.03, 0.03, 0.03)) : cc.copy(K(0.9, 0.8, 0.66))), 2, sg > 0 ? 0 : 1, 0.003, [0, 1, 0], pv);
  } else {   // cowrie: two long feelers with the eyes at their bases, a short siphon
    const h = body.at(0.9)[2];
    for (const sg of [-1, 1]) {
      const pts = [[sg * 0.011, h * 0.8, front - 0.014], [sg * 0.02, h * 1.0, front + 0.008], [sg * 0.03, h * 1.1, front + 0.03], [sg * 0.038, h * 1.1, front + 0.05]];
      tube(m, pts, (s) => 0.0034 * (1 - s * 0.85) + 0.0004, 5, (cc, s) => cc.copy(K(0.92, 0.82, 0.66)).lerp(K(0.55, 0.4, 0.28), s * 0.4), 2, sg > 0 ? 0 : 1.2, 0.006, [0, 1, 0], pv);
      tube(m, [[sg * 0.018, h * 1.0, front + 0.006], [sg * 0.022, h * 1.08, front + 0.009]], [0.0022, 0.0022], 5, eyeC, 2, sg > 0 ? 0 : 1.2, 0.003, [0, 1, 0], pv);
    }
    tube(m, [[0, h * 0.9, front - 0.004], [0, h * 1.3, front + 0.012], [0.001, h * 1.4, front + 0.024]], (s) => 0.0034 * (1 - s * 0.4), 5, (cc, s) => cc.copy(K(0.92, 0.82, 0.66)).lerp(K(0.7, 0.5, 0.35), s * 0.5), 2, 0.6, 0.004, [1, 0, 0], pv);
  }
}

// ───────────────────────────── assembly ─────────────────────────────
const cache = new Map(), lows = new Map();
/** the animated model (attributes aK, aD): one shared geometry per species */
export function baseGeometry(id) {
  let g = cache.get(id);
  if (!g) {
    const P = SPECS[id], m = new Mesh();
    if (P.kind === 'slug') addSlug(m, id); else if (P.kind === 'dragon') addDragon(m, id); else addSnail(m, id);
    g = m.geometry(); cache.set(id, g);
    let y = 1e9; const p = g.attributes.position; for (let i = 0; i < p.count; i++) y = Math.min(y, p.getY(i));
    lows.set(id, y);
  }
  return g;
}
/** the lowest point of the rest pose (m, negative or zero: it is what touches the ground) */
export function lowY(id) { baseGeometry(id); return lows.get(id); }
/** fresh geometry for the Encyclopedia view and the mesh check: the rest pose without the animation attributes */
export function staticGeometry(id) {
  const g = baseGeometry(id).clone(); g.deleteAttribute('aK'); g.deleteAttribute('aD'); g.computeBoundingSphere();
  return g;
}
