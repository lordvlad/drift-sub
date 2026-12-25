import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32, createNoise } from './noise.js';

/** Accumulates non-indexed triangles: position, normal, color, sway amplitude. */
export class Builder {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.sway = []; }
  get count() { return this.pos.length / 3; }
  vert(x, y, z, nx, ny, nz, r, g, b, s) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.col.push(r, g, b); this.sway.push(s);
  }
  /** bake a three geometry. colorFn(x,y,z,c) mutates c. swayFn(x,y,z)->amp */
  add(geo, m, colorFn, swayFn) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal, e = m.elements;
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const nx = n.getX(i), ny = n.getY(i), nz = n.getZ(i);
      const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
      const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
      let ax = e[0] * nx + e[4] * ny + e[8] * nz, ay = e[1] * nx + e[5] * ny + e[9] * nz, az = e[2] * nx + e[6] * ny + e[10] * nz;
      const l = Math.hypot(ax, ay, az) || 1;
      c.setRGB(1, 1, 1);
      if (colorFn) colorFn(wx, wy, wz, c);
      this.vert(wx, wy, wz, ax / l, ay / l, az / l, c.r, c.g, c.b, swayFn ? swayFn(wx, wy, wz) : 0);
    }
    g.dispose(); if (g !== geo) geo.dispose();
  }
  finish() {
    return {
      pos: new Float32Array(this.pos), nor: new Float32Array(this.nor),
      col: new Float32Array(this.col), sway: new Float32Array(this.sway), count: this.count,
    };
  }
}

const _m = new THREE.Matrix4();
const gl = (rng, a, b) => a + rng() * (b - a);
const V = (x, y, z, l, s = 0) => ({ x, y, z, l, s });

/** push indexed triangles into the builder; smooth = area-weighted vertex normals, else flat per-face normals */
function emit(b, vs, tris, smooth = false) {
  const fn = tris.map(([i, j, k]) => {
    const A = vs[i], B = vs[j], C = vs[k];
    const ux = B.x - A.x, uy = B.y - A.y, uz = B.z - A.z, wx = C.x - A.x, wy = C.y - A.y, wz = C.z - A.z;
    return [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
  });
  let acc = null;
  if (smooth) {
    acc = vs.map(() => [0, 0, 0]);
    tris.forEach((t, f) => { for (const q of t) { acc[q][0] += fn[f][0]; acc[q][1] += fn[f][1]; acc[q][2] += fn[f][2]; } });
  }
  tris.forEach((t, f) => {
    for (const q of t) {
      const n = smooth ? acc[q] : fn[f], l = Math.hypot(n[0], n[1], n[2]), v = vs[q];
      if (l < 1e-12) b.vert(v.x, v.y, v.z, 0, 1, 0, v.l, v.l, v.l, v.s);
      else b.vert(v.x, v.y, v.z, n[0] / l, n[1] / l, n[2] / l, v.l, v.l, v.l, v.s);
    }
  });
}

/** connect consecutive vertex rows (all the same length) with quads; closed wraps each row into a ring */
function skin(vs, tris, rows, closed) {
  const k = rows[0].length, o = vs.length;
  for (const r of rows) for (const v of r) vs.push(v);
  const m = closed ? k : k - 1;
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < m; j++) {
    const a = o + i * k + j, b = o + i * k + (j + 1) % k, c = o + (i + 1) * k + (j + 1) % k, d = o + (i + 1) * k + j;
    tris.push([a, b, c], [a, c, d]);
  }
}

const incl = (o, t) => o.p0 + (o.p1 - o.p0) * Math.pow(t, o.pw || 1) + (o.wob ? o.wob * Math.sin(t * o.wfq + o.ph) : 0);
/**
 * Centreline frames of a curved blade/stipe in the vertical plane of azimuth o.az: the inclination from vertical blends p0 -> p1 (t^pw),
 * o.tw twists the width axis about the tangent. Frame: position, tangent (tx..), width axis (wx..), in-plane normal (nx..), t in [0, 1].
 */
function path(o) {
  const ds = o.L / o.segs, dx = Math.cos(o.az), dz = Math.sin(o.az), out = [];
  let x = o.x, y = o.y || 0, z = o.z;
  for (let i = 0; i <= o.segs; i++) {
    const t = i / o.segs;
    if (i) { const ph = incl(o, (i - 0.5) / o.segs); x += dx * Math.sin(ph) * ds; y += Math.cos(ph) * ds; z += dz * Math.sin(ph) * ds; }
    const ph = incl(o, t), sp = Math.sin(ph), cp = Math.cos(ph), tw = (o.tw || 0) * t, ct = Math.cos(tw), st = Math.sin(tw);
    out.push({
      x, y, z, t, tx: dx * sp, ty: cp, tz: dz * sp,
      wx: -dz * ct + dx * cp * st, wy: -sp * st, wz: dx * ct + dz * cp * st,
      nx: dx * cp * ct + dz * st, ny: -sp * ct, nz: dz * cp * ct - dx * st,
    });
  }
  return out;
}

/** frames along an arbitrary polyline; the width axis is tangent x ref */
function frames(P, ref) {
  return P.map((p, i) => {
    const a = P[Math.max(0, i - 1)], c = P[Math.min(P.length - 1, i + 1)];
    let tx = c[0] - a[0], ty = c[1] - a[1], tz = c[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    let wx = ty * ref[2] - tz * ref[1], wy = tz * ref[0] - tx * ref[2], wz = tx * ref[1] - ty * ref[0];
    const wl = Math.hypot(wx, wy, wz) || 1; wx /= wl; wy /= wl; wz /= wl;
    return {
      x: p[0], y: p[1], z: p[2], t: i / (P.length - 1), tx, ty, tz, wx, wy, wz,
      nx: wy * tz - wz * ty, ny: wz * tx - wx * tz, nz: wx * ty - wy * tx,
    };
  });
}

/**
 * Strap (blade) along frames F: 2 columns, or 3 with fold > 0 (midrib sunk by fold * half-width = V cross-section). o: w half-width,
 * wf(t) width factor, wr corrugation (left/right edges zig-zag along the normal), lum(t, col, row), s(t) sway amplitude.
 */
function strap(vs, tris, F, o) {
  const rows = F.map((p, i) => {
    const hw = o.w * o.wf(p.t), z = o.wr ? o.wr * (i & 1 ? 1 : -1) : 0, s = o.s(p.t);
    const row = [V(p.x - p.wx * hw + p.nx * z, p.y - p.wy * hw + p.ny * z, p.z - p.wz * hw + p.nz * z, o.lum(p.t, 0, i), s)];
    if (o.fold) row.push(V(p.x - p.nx * hw * o.fold, p.y - p.ny * hw * o.fold, p.z - p.nz * hw * o.fold, o.lum(p.t, 1, i), s));
    row.push(V(p.x + p.wx * hw - p.nx * z, p.y + p.wy * hw - p.ny * z, p.z + p.wz * hw - p.nz * z, o.lum(p.t, 2, i), s));
    return row;
  });
  skin(vs, tris, rows, false);
}

/** thin open tube along frames F (radius r0 -> r1), lum(t, side), s(t) sway */
function tube(vs, tris, F, o) {
  const rows = F.map((p) => {
    const r = o.r0 + (o.r1 - o.r0) * p.t, s = o.s(p.t), row = [];
    for (let j = 0; j < o.sides; j++) {
      const a = (j / o.sides) * Math.PI * 2, c = Math.cos(a) * r, d = Math.sin(a) * r;
      row.push(V(p.x + p.wx * c + p.nx * d, p.y + p.wy * c + p.ny * d, p.z + p.wz * c + p.nz * d, o.lum(p.t, j), s));
    }
    return row;
  });
  skin(vs, tris, rows, true);
}

/** small spindle (3-sided bipyramid = 6 triangles) centred at c, long axis = frame f's tangent: gas bladders, tentacle bulbs */
function spindle(vs, tris, c, f, r, hl, l, s) {
  const o = vs.length;
  for (let j = 0; j < 3; j++) {
    const a = (j / 3) * Math.PI * 2, u = Math.cos(a) * r, w = Math.sin(a) * r;
    vs.push(V(c[0] + f.wx * u + f.nx * w, c[1] + f.wy * u + f.ny * w, c[2] + f.wz * u + f.nz * w, l, s));
  }
  vs.push(V(c[0] + f.tx * hl, c[1] + f.ty * hl, c[2] + f.tz * hl, l, s), V(c[0] - f.tx * hl, c[1] - f.ty * hl, c[2] - f.tz * hl, l, s));
  for (let j = 0; j < 3; j++) tris.push([o + j, o + (j + 1) % 3, o + 3], [o + (j + 1) % 3, o + j, o + 4]);
}

/** scale a finished template uniformly so its largest bounding-box side is size (+-3%); the base stays at y = 0 */
function fit(tpl, size, rng) {
  const p = tpl.pos; let mx = 0;
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < p.length; i++) { const a = i % 3; if (p[i] < lo[a]) lo[a] = p[i]; if (p[i] > hi[a]) hi[a] = p[i]; }
  for (let a = 0; a < 3; a++) mx = Math.max(mx, hi[a] - lo[a]);
  const k = size * gl(rng, 0.97, 1.03) / mx;
  for (let i = 0; i < p.length; i++) p[i] *= k;
  return tpl;
}

/** the fitted sphere is grown by 4% about its centre: a hull then sinks less than ~10 cm into the stone on a typical hit (the plain least-squares sphere left a stone's lumps outside it) */
const FIT_MARGIN = 1.04;

/**
 * Collision sphere of one placed template `tpl` (a rock, a coral head, a lava block ...) whose origin is at (x, yo, z), scaled sx / sy / sz, on ground of height gy: pushes
 * [x, y, z, r, k] (k = hardness: 1 rock, 0.6 coral) onto `list`. Most of these are squat domes (a rock about 2.2 wide and 0.6 high above the seabed per unit scale, a brain coral 1.3 by 0.4),
 * so a sphere that holds all of one is an invisible bubble twice its height. This sphere sits on the object's axis and is the least-squares sphere through the template's vertices above the
 * ground (|p - c|^2 = r^2 is linear in the centre height and r^2 - cy^2: five sums): it meets the top and the ring where the object leaves the seabed, most of it is buried, and above
 * the ground it hugs the shape. Its radius stays within `rmax` times the horizontal scale (the readers that keep animals off boulders take r as a footprint); past that the top is kept and
 * the centre moves up. Then r grows by FIT_MARGIN. Reads no random numbers (the decor stream is untouched) and allocates nothing.
 */
export function fitCollider(list, k, tpl, x, yo, z, gy, sx, sy, sz = sx, rmax = 1.5) {
  const P = tpl.pos, N = tpl.count * 3, hs = Math.max(sx, sz); let n = 0, su = 0, suu = 0, sq = 0, suq = 0, top = 0;
  for (let i = 0; i < N; i += 3) {
    const u = P[i + 1] * sy + yo - gy; if (u < 0) continue;   // (the part under the seabed does not count)
    const px = P[i] * sx, pz = P[i + 2] * sz, q = px * px + pz * pz + u * u;
    n++; su += u; suu += u * u; sq += q; suq += u * q; if (u > top) top = u;
  }
  const det = suu * n - su * su;
  if (n < 8 || det < 1e-9) { list.push(x, gy + 0.2 * sy, z, 0.9 * hs, k); return; }   // all but buried: a small sphere on the ground
  let cy = (suq * n - su * sq) / (2 * det), r = Math.sqrt(Math.max(0, (suu * sq - su * suq) / det + cy * cy));
  if (r > rmax * hs) { r = rmax * hs; cy = top - r; }
  list.push(x, gy + cy, z, r * FIT_MARGIN, k);
}

function rockTemplate(rng, noise, detail) {
  let geo = new THREE.IcosahedronGeometry(1, detail);
  geo.deleteAttribute('normal'); geo.deleteAttribute('uv'); geo = mergeVertices(geo, 1e-4);
  const p = geo.attributes.position;
  const ox = rng() * 50, sy = 0.55 + rng() * 0.3, sz = 0.8 + rng() * 0.4;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const l = Math.hypot(x, y, z); x /= l; y /= l; z /= l;
    const d = 1 + 0.26 * noise(x * 1.6 + ox, y * 1.6 + z * 1.3) + 0.09 * noise(x * 4.1 + z * 2 + ox, y * 4.1 - z);
    p.setXYZ(i, x * d, Math.max(y * d * sy, -0.45), z * d * sz);
  }
  geo.computeVertexNormals();
  const b = new Builder();
  b.add(geo, new THREE.Matrix4(), (x, y, z, c) => { const v = 0.38 + 0.22 * (y + 0.5) + noise(x * 3, z * 3) * 0.08; c.setRGB(v * 1.02, v * 0.97, v * 0.9); });
  return b.finish();
}

/** Acropora hyacinthus: stalk + flat plate, fine upward branchlets on top, scalloped lacy rim; stony, no sway */
function table(rng, noise) {
  const b = new Builder(), ox = rng() * 50, S = 20, R = 1.5;
  const lobes = 4 + Math.floor(rng() * 4), ph = rng() * 6.28, dish = gl(rng, 0.03, 0.14), tx = gl(rng, -0.08, 0.08), tz = gl(rng, -0.08, 0.08);
  const ribs = 10 + Math.floor(rng() * 5), yP = 0.9;
  const nos = (x, z) => noise(x * 2.2 + ox, z * 2.2);
  const rimR = (a, s) => R * (1 + 0.07 * Math.sin(a * lobes + ph)) * (s & 1 ? 0.89 : 1);   // scallops + lacy serration
  const hAt = (x, z, f) => yP + tx * x + tz * z + dish * f * f + 0.04 * f * Math.cos(Math.atan2(z, x) * ribs + ph) + 0.05 * nos(x, z) * f + 0.02 * Math.sin(f * 14 + ph);
  const sw = () => 0;
  // top plate
  const vs = [], tris = [], F = [0.3, 0.65, 1];
  const top = [[V(0, hAt(0, 0, 0) + 0.03, 0, 0.8)]];
  const rims = [];
  for (let ri = 0; ri < F.length; ri++) {
    const row = [];
    for (let s = 0; s < S; s++) {
      const a = (s / S) * 6.28318 + 0, rr = (ri === F.length - 1 ? rimR(a, s) : rimR(a, 0) * F[ri]);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr, f = rr / R;
      row.push(V(x, hAt(x, z, f) - (ri === F.length - 1 ? 0.02 : 0), z, 0.78 + 0.22 * f + 0.1 * nos(x, z), sw()));
    }
    top.push(row);
  }
  vs.push(top[0][0]);
  for (let ri = 1; ri < top.length; ri++) for (const v of top[ri]) vs.push(v);
  const idx = (ri, s) => 1 + (ri - 1) * S + (s % S);
  for (let s = 0; s < S; s++) tris.push([0, idx(1, s), idx(1, s + 1)]);
  for (let ri = 1; ri < F.length; ri++) for (let s = 0; s < S; s++) {
    const a = idx(ri, s), c = idx(ri, s + 1), d = idx(ri + 1, s), e = idx(ri + 1, s + 1);
    tris.push([a, d, e], [a, e, c]);
  }
  emit(b, vs, tris, true);
  // underside (shares the rim positions, darker)
  const uv = [], ut = [];
  uv.push(V(0, yP - 0.25, 0, 0.4));
  for (let s = 0; s < S; s++) { const t = top[F.length][s]; uv.push(V(t.x, t.y, t.z, 0.44)); }
  for (let s = 0; s < S; s++) ut.push([0, 1 + s, 1 + (s + 1) % S]);
  emit(b, uv, ut, true);
  // stalk
  const sv = [], st = [], jig = gl(rng, -0.05, 0.05);
  skin(sv, st, [[-0.1, 0.27], [0.3, 0.14], [yP - 0.05, 0.2]].map(([y, r], i) => {
    const row = [];
    for (let j = 0; j < 6; j++) { const a = (j / 6) * 6.28318; row.push(V(Math.cos(a) * r + jig * i, y, Math.sin(a) * r, 0.5 + 0.12 * i + (j & 1) * 0.05)); }
    return row;
  }), true);
  emit(b, sv, st, true);
  // upward branchlets (3-sided cones) in concentric rows, leaning outward
  const kv = [], kt = [];
  const rowsR = [0.15, 0.28, 0.41, 0.54, 0.67, 0.8, 0.93];
  rowsR.forEach((rf, ri) => {
    const n = Math.round(rf * 18 * R) + 2;
    for (let q = 0; q < n; q++) {
      const a = (q + gl(rng, -0.25, 0.25) + ri * 0.37) / n * 6.28318, rr = (rf + gl(rng, -0.04, 0.04)) * R * (1 + 0.07 * Math.sin(a * lobes + ph));
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr, y = hAt(x, z, rr / R) - 0.01, h = gl(rng, 0.1, 0.19), br = 0.035;
      const o = kv.length, lean = 0.35 * h;
      for (let j = 0; j < 3; j++) { const aa = (j / 3) * 6.28318 + q; kv.push(V(x + Math.cos(aa) * br, y, z + Math.sin(aa) * br, 0.92 + 0.1 * nos(x, z))); }
      kv.push(V(x + Math.cos(a) * lean, y + h, z + Math.sin(a) * lean, 1.28));
      for (let j = 0; j < 3; j++) kt.push([o + j, o + (j + 1) % 3, o + 3]);
    }
  });
  emit(b, kv, kt, false);
  return b.finish();
}

/** Gorgonia sea fan: trunk + fan of ribs (tubes, with forked finer ribs) joined by arc-shaped cross-links into a slightly cupped lattice */
function fan(rng, noise) {
  const b = new Builder(), vs = [], tris = [], ox = rng() * 40, Z = [0, 0, 1];
  const K = 11 + Math.floor(rng() * 4), span = gl(rng, 0.8, 1), Rmax = gl(rng, 1.45, 1.75), TR = 0.3, HUB = 0.38, cup = gl(rng, 0.1, 0.28);
  const wob = gl(rng, 0.03, 0.06), rungP = gl(rng, 0.8, 0.93), fork = rng() < 0.85, nRing = 8 + Math.floor(rng() * 3);
  const pt = (r, th, k) => {
    const a = th + wob * Math.sin(r * 4.5 + k * 1.7), x = r * Math.sin(a), y = TR - HUB + r * Math.cos(a);
    return [x, y, cup * x * x + 0.07 * noise(x * 1.6 + ox, y * 1.6)];
  };
  const R = (th) => Rmax * (0.88 + 0.12 * noise(th * 2 + ox, 3)) * (1 - 0.3 * Math.pow(Math.abs(th) / span, 3));
  const sw = (rs, re) => (t) => 0.1 * Math.pow((rs + (re - rs) * t) / Rmax, 2);
  const ribsL = [];
  for (let k = 0; k < K; k++) {
    const th = -span + 2 * span * (k + (k > 0 && k < K - 1 ? gl(rng, -0.2, 0.2) : 0)) / (K - 1);
    ribsL.push({ th, rs: HUB, re: R(th), k, thick: true });
  }
  if (fork) for (let k = 0; k < K - 1; k++) {
    if (rng() < 0.12) continue;
    const th = (ribsL[k].th + ribsL[k + 1].th) / 2;
    ribsL.push({ th, rs: gl(rng, 0.7, 0.95), re: R(th) * 0.97, k: k + 0.5, thick: false });
  }
  tube(vs, tris, frames([[0, -0.1, 0], [0, 0.1, 0], [0, TR + 0.04, 0]], Z), { r0: 0.07, r1: 0.05, sides: 4, lum: () => 0.45, s: () => 0 });
  for (const r of ribsL) if (r.thick) {   // splay from the trunk top into each rib
    const F = frames([[0, TR + 0.04, 0], pt(r.rs, r.th, r.k)], Z);
    strap(vs, tris, F, { w: 0.016, wf: () => 1, lum: () => 0.7, s: () => 0 });
  }
  for (const r of ribsL) {
    const n = r.thick ? 4 : 3, P = [];
    for (let i = 0; i <= n; i++) P.push(pt(r.rs + (r.re - r.rs) * i / n, r.th, r.k));
    const F = frames(P, Z), s = sw(r.rs, r.re), lm = (t) => 0.82 + 0.3 * (r.rs + (r.re - r.rs) * t) / Rmax;
    if (r.thick) tube(vs, tris, F, { r0: 0.02, r1: 0.011, sides: 3, lum: (t, j) => lm(t) + (j ? 0.05 : 0), s });
    else strap(vs, tris, F, { w: 0.012, wf: () => 1, lum: (t) => lm(t) - 0.08, s });
  }
  // cross-links between neighbouring ribs at concentric radii
  for (let q = 0; q < nRing; q++) {
    const rho = HUB + 0.12 + (Rmax - HUB - 0.2) * q / (nRing - 1) + gl(rng, -0.03, 0.03);
    const act = ribsL.filter((r) => r.rs < rho - 0.02 && r.re > rho + 0.04).sort((p, q2) => p.th - q2.th);
    for (let i = 0; i < act.length - 1; i++) {
      if (rng() > rungP) continue;
      const A = act[i], B = act[i + 1], F = frames([pt(rho, A.th, A.k), pt(rho + gl(rng, -0.02, 0.03), B.th, B.k)], Z);
      strap(vs, tris, F, { w: 0.009, wf: () => 1, lum: () => 0.7 + 0.2 * rng(), s: () => 0.1 * Math.pow(rho / Rmax, 2) });
    }
  }
  emit(b, vs, tris, false);
  return b.finish();
}

/** Heteractis: short column + oral disc ringed by curved tentacles (2-3 rings) with bulb tips; only tentacles sway */
const ANE = [{ n: [5, 8, 11], sg: [2, 2, 2] }, { n: [7, 11, 15], sg: [1, 1, 1] }, { n: [6, 10], sg: [2, 2] }, { n: [5, 9, 12], sg: [2, 1, 1] }];
function anemone(rng, cfg) {
  const b = new Builder(), body = [], bt = [], tv = [], tt = [];
  const hC = gl(rng, 0.15, 0.22), rC = gl(rng, 0.1, 0.14), rD = gl(rng, 0.32, 0.4), SD = 8;
  const ring = (y, r, l, w = 0) => Array.from({ length: SD }, (_, j) => { const a = ((j + w) / SD) * 6.28318; return V(Math.cos(a) * r, y, Math.sin(a) * r, l + (j & 1) * 0.04); });
  const rows = [ring(-0.03, rC, 0.42), ring(hC, rC * 1.25, 0.52), ring(hC + 0.02, rD, 0.38, 0.5), ring(hC + 0.01, rD * 0.38, 0.3)];
  skin(body, bt, rows, true);
  const c = body.length; body.push(V(0, hC - 0.025, 0, 0.18));
  const o3 = body.length - 1 - SD;   // inner ring starts here
  for (let j = 0; j < SD; j++) bt.push([c, o3 + j, o3 + (j + 1) % SD]);
  emit(b, body, bt, true);
  const rr = [0.1, 0.19, 0.27].map((r) => r * rD / 0.3), Lt = [0.16, 0.21, 0.27], A0 = [0.2, 0.5, 0.85];
  cfg.n.forEach((n, ri) => {
    const off = rng() * 6.28, sg = cfg.sg[ri], amp = 0.1 + ri * 0.03;
    for (let i = 0; i < n; i++) {
      const th = off + (i / n) * 6.28318 + gl(rng, -0.12, 0.12), ox = Math.cos(th), oz = Math.sin(th);
      const L = Lt[ri] * gl(rng, 0.85, 1.15), a0 = A0[ri] + gl(rng, -0.15, 0.15), curve = sg > 1 ? gl(rng, 0.5, 0.8) : 0.3;
      let x = ox * rr[ri], y = hC + 0.02, z = oz * rr[ri];
      const P = [[x, y, z]];
      for (let m = 0; m < sg; m++) {
        const a = a0 + m * curve + (sg === 1 ? curve : 0), d = L / sg;
        x += ox * Math.sin(a) * d; y += Math.cos(a) * d; z += oz * Math.sin(a) * d;
        P.push([x, y, z]);
      }
      const F = frames(P, [-oz, 0, ox]), last = F[F.length - 1];
      tube(tv, tt, F, { r0: 0.033, r1: 0.016, sides: 3, lum: (t, j) => 0.62 + 0.4 * t + (j ? 0.06 : 0), s: (t) => amp * Math.pow(t, 1.5) });
      spindle(tv, tt, [x + last.tx * 0.04, y + last.ty * 0.04, z + last.tz * 0.04], last, 0.042, 0.06, 1.25, amp);
    }
  });
  emit(b, tv, tt, false);
  return b.finish();
}

/** Thalassia: tuft of 8-11 strap blades with a midrib fold, gentle curves, a few old blades bent over, dark base -> pale speckled tips */
function seagrass(rng) {
  const b = new Builder(), vs = [], tris = [], n = 8 + Math.floor(rng() * 4), nOld = 2 + (rng() < 0.3 ? 1 : 0), H = 1.5;
  const wBase = gl(rng, 0.04, 0.06), spread = gl(rng, 0.14, 0.26), segs = n <= 9 ? 5 : 4;
  for (let i = 0; i < n; i++) {
    const a = rng() * 6.28, d = Math.sqrt(rng()) * spread, old = i < nOld;
    const h = H * (old ? gl(rng, 0.6, 0.85) : gl(rng, 0.6, 1)), p0 = gl(rng, 0.05, 0.3);
    const o = {
      x: Math.cos(a) * d, z: Math.sin(a) * d, az: a + gl(rng, -0.6, 0.6), L: h * 1.12, segs, p0, pw: old ? 1.4 : 1.5,
      p1: old ? gl(rng, 1.4, 2.0) : p0 + gl(rng, 0.35, 0.95), tw: gl(rng, -0.6, 0.6),
    };
    const w = wBase * gl(rng, 0.8, 1.25), bright = gl(rng, -0.06, 0.06), speck = old ? 0.65 : 0.45;
    strap(vs, tris, path(o), {
      w, wf: (t) => (0.75 + 0.25 * Math.min(1, t * 4)) * (t > 0.55 ? 1 - 0.72 * Math.pow((t - 0.55) / 0.45, 1.5) : 1), fold: 0.35,
      lum: (t, j) => 0.36 + 0.34 * t + bright + (j === 1 ? 0.1 : 0) + (t > 0.4 && rng() < speck ? gl(rng, 0.2, 0.5) : 0),
      s: (t) => 0.15 * t * t,
    });
  }
  emit(b, vs, tris, false);
  return b.finish();
}

/** Zostera: 6-9 long narrow ribbons that stand up, then bend over and trail with the current */
function eelgrass(rng) {
  const b = new Builder(), vs = [], tris = [], n = 6 + Math.floor(rng() * 4), segs = Math.min(16, Math.floor(216 / (2 * n)));
  const cur = rng() * 6.28, spread = gl(rng, 0.12, 0.25), wBase = gl(rng, 0.04, 0.06);
  for (let i = 0; i < n; i++) {
    const a = rng() * 6.28, d = Math.sqrt(rng()) * spread, p0 = gl(rng, 0.03, 0.2);
    const o = {
      x: Math.cos(a) * d, z: Math.sin(a) * d, az: cur + gl(rng, -0.55, 0.55), L: gl(rng, 2.8, 4), segs, p0, p1: gl(rng, 1.4, 1.85),
      pw: gl(rng, 1.3, 1.9), tw: gl(rng, -0.4, 0.4), wob: gl(rng, 0, 0.06), wfq: gl(rng, 3, 7), ph: rng() * 6.28,
    };
    const bright = gl(rng, -0.08, 0.08), w = wBase * gl(rng, 0.8, 1.2);
    strap(vs, tris, path(o), {
      w, wf: (t) => (0.8 + 0.2 * Math.min(1, t * 5)) * (t > 0.9 ? 1 - 0.7 * (t - 0.9) / 0.1 : 1),
      lum: (t, j, r) => 0.4 + 0.5 * t + bright + (r & 1 ? 0.03 : 0), s: (t) => 0.3 * t * t,
    });
  }
  emit(b, vs, tris, false);
  return b.finish();
}

/** Lawn tufts of the seagrass meadows (T.meadow): n, blade length range, spread of the blade roots, half-width of a blade, all in metres at unit scale */
const MEADOW_TUFTS = [
  { n: 13, l0: 0.30, l1: 0.50, spread: 0.30, w: 0.060 },   // short and dense (Zostera noltii)
  { n: 11, l0: 0.45, l1: 0.80, spread: 0.34, w: 0.066 },   // tall (Posidonia)
  { n: 12, l0: 0.35, l1: 0.65, spread: 0.32, w: 0.062 },
  { n: 10, l0: 0.30, l1: 0.60, spread: 0.28, w: 0.078 },   // broad straps
  { n: 13, l0: 0.40, l1: 0.70, spread: 0.36, w: 0.060 },
];
/**
 * Posidonia / Zostera lawn tuft: n strap blades 0.3-0.8 m long that lean outward and curve over, each a bent quad plus a pointed tip (3 triangles, so a tuft is 27-39).
 * Dark base to bright tip; the sway grows towards the tip. Meant to be placed by the thousand: terrain decor tiles a meadow with them (landmarks.js).
 */
function meadowTuft(rng, cfg) {
  const b = new Builder(), vs = [], tris = [];
  for (let i = 0; i < cfg.n; i++) {
    const a = rng() * 6.28, d = Math.sqrt(rng()) * cfg.spread, p0 = gl(rng, 0.2, 0.55);
    const F = path({ x: Math.cos(a) * d, z: Math.sin(a) * d, az: a + gl(rng, -0.7, 0.7), L: gl(rng, cfg.l0, cfg.l1), segs: 2, p0, p1: p0 + gl(rng, 0.3, 0.9), pw: 1.2, tw: gl(rng, -0.5, 0.5) });
    const w = cfg.w * gl(rng, 0.8, 1.2), bright = gl(rng, -0.06, 0.06), o = vs.length;
    const edge = (p, k, l, s) => [V(p.x - p.wx * w * k, p.y - p.wy * w * k, p.z - p.wz * w * k, l, s), V(p.x + p.wx * w * k, p.y + p.wy * w * k, p.z + p.wz * w * k, l, s)];
    vs.push(...edge(F[0], 0.8, 0.5 + bright, 0), ...edge(F[1], 1, 0.74 + bright + (rng() < 0.3 ? 0.12 : 0), 0.05), V(F[2].x, F[2].y, F[2].z, 1.0 + bright, 0.15));
    tris.push([o, o + 1, o + 3], [o, o + 3, o + 2], [o + 2, o + 3, o + 4]);
  }
  emit(b, vs, tris, false);
  return b.finish();
}

/** Macrocystis: 3-5 stipes from a holdfast, each carrying alternating wrinkled blades on tiny gas bladders, blades splayed flat at the surface canopy */
function kelp(rng, ns) {
  const b = new Builder(), vs = [], tris = [], nodes = ns === 5 ? 5 : ns === 4 ? 7 : 9, H = 8.6, cur = rng() * 6.28;
  const s15 = (t) => Math.pow(t, 1.5);
  for (let s = 0; s < ns; s++) {
    const a = cur + gl(rng, -0.9, 0.9), d0 = gl(rng, 0.04, 0.12), ha = rng() * 6.28, p0 = gl(rng, 0.04, 0.2);
    const o = {
      x: Math.cos(ha) * d0, z: Math.sin(ha) * d0, az: a, L: H * gl(rng, 0.88, 1), segs: 8, p0, p1: gl(rng, 0.4, 0.95), pw: 1.6,
      wob: gl(rng, 0.04, 0.1), wfq: gl(rng, 4, 7), ph: rng() * 6.28,
    };
    const P = path(o);
    tube(vs, tris, P, { r0: 0.055, r1: 0.03, sides: 3, lum: (t, j) => 0.36 + 0.3 * t + (j ? 0.06 : 0), s: (t) => 1.0 * s15(t) });
    const sample = (t) => {
      const f = t * o.segs, i = Math.min(o.segs - 1, Math.floor(f)), u = f - i, A = P[i], B = P[i + 1];
      return [A.x + (B.x - A.x) * u, A.y + (B.y - A.y) * u, A.z + (B.z - A.z) * u];
    };
    const blade = (pos, az, p0b, len, hw, s0, lift) => {
      const ob = { x: pos[0], y: pos[1], z: pos[2], az, L: len, segs: 3, p0: p0b, p1: p0b + gl(rng, 0.4, 0.9), pw: 1.3, tw: gl(rng, -0.5, 0.5) };
      const F = path(ob), br = gl(rng, -0.08, 0.08);
      strap(vs, tris, F, {
        w: hw, wf: (t) => Math.sin(Math.PI * Math.min(1, 0.12 + 0.88 * t)), wr: 0.03,
        lum: (t, j, i) => 0.72 + 0.22 * t + br + ((i + j) & 1 ? 0.1 : -0.04), s: (t) => s0 + 0.12 * t,
      });
      return F[0];
    };
    for (let k = 0; k < nodes; k++) {
      const tn = 0.15 + 0.8 * (k / (nodes - 1)), pos = sample(tn), side = k & 1 ? 1 : -1;
      const baz = a + side * Math.PI / 2 + gl(rng, -0.5, 0.5), p0b = gl(rng, 0.5, 0.9);
      const sn = s15(tn), dirx = Math.cos(baz) * Math.sin(p0b), diry = Math.cos(p0b), dirz = Math.sin(baz) * Math.sin(p0b);
      const start = [pos[0] + dirx * 0.14, pos[1] + diry * 0.14, pos[2] + dirz * 0.14];
      const f0 = blade(start, baz, p0b, gl(rng, 1.0, 1.4), gl(rng, 0.13, 0.19), sn);
      spindle(vs, tris, [pos[0] + dirx * 0.07, pos[1] + diry * 0.07, pos[2] + dirz * 0.07], f0, 0.045, 0.08, 1.12, sn);
    }
    const top = P[P.length - 1];
    for (let c = 0; c < 3; c++) blade([top.x, top.y, top.z], a + (c / 3) * 6.28 + gl(rng, -0.4, 0.4), gl(rng, 1.3, 1.5), gl(rng, 1.3, 1.8), 0.15, 1.0);
  }
  emit(b, vs, tris, false);
  const g = new THREE.IcosahedronGeometry(0.16, 0);
  _m.makeScale(1, 0.6, 1); _m.setPosition(0, 0.03, 0);
  b.add(g, _m, (x, y, z, c) => c.setRGB(0.36, 0.36, 0.36));
  return b.finish();
}

/**
 * Built once per session; all colors are luminance only, tinted per instance. `flora[k]` = template variants of Flora kind k (FLORA index);
 * this builds the kinds made from plain Builder geometry, src/models/flora.js buildDecorTemplates adds the rest.
 */
export function buildTemplates(seed = 4242) {
  const rng = mulberry32(seed), noise = createNoise(seed + 5);
  const T = { rocks: [], pebbles: [], flora: [] };
  for (let i = 0; i < 5; i++) T.rocks.push(rockTemplate(rng, noise, 2));
  for (let i = 0; i < 3; i++) T.pebbles.push(rockTemplate(rng, noise, 1));
  const sz = (id) => FLORA_SIZE[FK[id]];
  T.flora[FK['table-coral']] = [0, 1, 2].map(() => fit(table(rng, noise), sz('table-coral'), rng));
  T.flora[FK['sea-fan']] = [0, 1, 2, 3].map(() => fit(fan(rng, noise), sz('sea-fan'), rng));
  T.flora[FK.anemone] = ANE.map((cfg) => fit(anemone(rng, cfg), sz('anemone'), rng));
  T.flora[FK.seagrass] = [0, 1, 2, 3, 4, 5].map(() => fit(seagrass(rng), sz('seagrass'), rng));
  T.flora[FK.eelgrass] = [0, 1, 2, 3, 4].map(() => fit(eelgrass(rng), sz('eelgrass'), rng));
  T.flora[FK['giant-kelp']] = [3, 4, 5, 4].map((ns) => fit(kelp(rng, ns), sz('giant-kelp'), rng));
  const mrng = mulberry32(seed + 77);   // its own stream: the other templates stay exactly as they were
  T.meadow = MEADOW_TUFTS.map((cfg) => meadowTuft(mrng, cfg));
  for (const t of T.meadow) t.small = true;   // the lawn is left out of far chunks like every small plant (Out.place)
  return T;
}
/** template variant from an already drawn random number u in [0, 1) (lets callers draw it where the rng sequence expects it) */
export const variant = (list, u) => list[Math.floor(u * list.length)];

/**
 * Flora catalogue ids (the Encyclopedia "Flora" tab, src/encyclopedia/flora.js). Terrain decor records one of these per placed plant in
 * chunk.flora (Float32Array, stride 5: x, y, z, size, kind index); `size` = apparent extent in metres (height, or width for flat organisms).
 */
export const FLORA = ['staghorn', 'blue-coral', 'brain-coral', 'star-coral', 'table-coral', 'organ-pipe', 'tube-sponge', 'sea-fan', 'anemone',
  'pillar-coral', 'porites', 'soft-coral', 'sea-whip', 'seagrass', 'eelgrass', 'sargassum', 'red-algae', 'giant-kelp', 'tube-worm', 'microbial-mat'];
export const FK = Object.fromEntries(FLORA.map((id, i) => [id, i]));
/** nominal extent (m) of a unit-scale instance of each kind */
export const FLORA_SIZE = [1.4, 1.4, 1.3, 1.3, 3, 1.6, 1.6, 2, 1, 5.5, 5, 1.4, 3.3, 1.5, 3.3, 3.3, 1.1, 8, 1.5, 2];
const WARM = [1, 1, 0, 1, 0, 1, 0, 0];   // CORAL_TINTS index -> warm (pink, orange, yellow, red) or cool (purple, teal, white, blue)
/** coral patch family (0 branching, 1 dome, 2 table, 3 tubes, 4 fan, 5 anemone; picked by the patch weights) + CORAL_TINTS index -> flora kind index */
export function coralKind(fam, tintIdx) {
  const warm = WARM[tintIdx] === 1;
  switch (fam) {
    case 0: return warm ? FK.staghorn : FK['blue-coral'];
    case 1: return warm ? FK['brain-coral'] : FK['star-coral'];
    case 2: return FK['table-coral'];
    case 3: return tintIdx === 0 || tintIdx === 5 ? FK['organ-pipe'] : FK['tube-sponge'];
    case 4: return FK['sea-fan'];
    default: return FK.anemone;
  }
}
/** weed kind ('grass' | 'tall' | 'kelp') + WEED_TINTS index -> flora kind index */
export function weedKind(kind, tintIdx) {
  if (kind === 'kelp') return FK['giant-kelp'];
  if (tintIdx >= 5) return FK['red-algae'];
  if (kind === 'grass') return FK.seagrass;
  return tintIdx === 4 ? FK.sargassum : FK.eelgrass;
}
