import * as THREE from 'three';
import { hash, smooth } from './kit.js';

/**
 * Echinoderms (see src/groups/echinoderms.js): three sea stars, three sea urchins, three sea cucumbers, all procedural, one merged indexed geometry per species at its REAL size in metres
 * (the game scales them up like the clams): y up, the animal rests on y = lowY(id).
 * Extra vertex attributes (both on every vertex, zero where unused):
 *   aK (vec3)  part, and a part parameter: star: (0 body | 1 spine, s = 0 centre .. 1 arm tip, arm phase); urchin: (0 test | 1 spine | 2 stalk | 3 flower head, rim flag, head centre height);
 *              cucumber: (0 body | 1 papilla | 2 tentacle, 0, 0)
 *   aD (vec4)  urchin: spine axis (unit) and the radius where the spine leaves the test; cucumber tentacle: its pivot and phase; unused for stars
 * The animation is all in the vertex shader (src/groups/echinoderms.js): arm ripple and curl, spines that sway / tilt / pull in, flower heads that close, a peristaltic body wave and a sweeping tentacle fringe.
 * Tris: bluestar ~950, crownofthorns ~3200, sunflowerstar ~2300, diadema ~1050, pencilurchin ~1250, flowerurchin ~2400, leopard / california / black sea cucumber ~1000 / ~1500 / ~1000.
 */

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const vn = (x, y) => {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
};
export const K = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);   // colours below are authored in sRGB
export const mixc = (c, k, a) => c.lerp(k, clamp(a, 0, 1));

/** vertex / triangle collector (also used by src/models/gastropods.js) */
export class Mesh {
  constructor() { this.p = []; this.c = []; this.k = []; this.d = []; this.i = []; }
  get n() { return this.p.length / 3; }
  v(x, y, z, col, k0 = 0, k1 = 0, k2 = 0, d0 = 0, d1 = 0, d2 = 0, d3 = 0) { this.p.push(x, y, z); this.c.push(col.r, col.g, col.b); this.k.push(k0, k1, k2); this.d.push(d0, d1, d2, d3); return this.n - 1; }
  t(a, b, c) { this.i.push(a, b, c); }
  /** a triangle whose normal points away from the interior point (ix, iy, iz) */
  out(a, b, c, ix, iy, iz) {
    const p = this.p, A = a * 3, B = b * 3, C = c * 3, ux = p[B] - p[A], uy = p[B + 1] - p[A + 1], uz = p[B + 2] - p[A + 2], vx = p[C] - p[A], vy = p[C + 1] - p[A + 1], vz = p[C + 2] - p[A + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, cx = (p[A] + p[B] + p[C]) / 3 - ix, cy = (p[A + 1] + p[B + 1] + p[C + 1]) / 3 - iy, cz = (p[A + 2] + p[B + 2] + p[C + 2]) / 3 - iz;
    if (nx * cx + ny * cy + nz * cz >= 0) this.i.push(a, b, c); else this.i.push(a, c, b);
  }
  /** a closed solid was added from index offset `from`: face its triangles outward (flip when the signed volume is negative) */
  solid(from) {
    const p = this.p, i = this.i; let vol = 0;
    for (let q = from; q < i.length; q += 3) {
      const a = i[q] * 3, b = i[q + 1] * 3, c = i[q + 2] * 3;
      vol += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    if (vol < 0) for (let q = from; q < i.length; q += 3) { const t = i[q + 1]; i[q + 1] = i[q + 2]; i[q + 2] = t; }
  }
  /** a grid of rings (rows of equal-length vertex index lists) joined into a closed tube */
  rings(rows) {
    for (let s = 0; s < rows.length - 1; s++) { const A = rows[s], B = rows[s + 1], m = A.length; for (let j = 0; j < m; j++) { const j2 = (j + 1) % m; this.t(A[j], B[j], A[j2]); this.t(A[j2], B[j], B[j2]); } }
  }
  /** close a ring with a fan to a new vertex at its centre */
  cap(ring, col, ...kd) {
    let x = 0, y = 0, z = 0; for (const q of ring) { x += this.p[q * 3]; y += this.p[q * 3 + 1]; z += this.p[q * 3 + 2]; }
    const m = ring.length, c = this.v(x / m, y / m, z / m, col, ...kd);
    for (let j = 0; j < m; j++) this.t(ring[j], ring[(j + 1) % m], c);
    return c;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aK', new THREE.Float32BufferAttribute(this.k, 3)); g.setAttribute('aD', new THREE.Float32BufferAttribute(this.d, 4));
    g.setIndex(this.i); g.computeVertexNormals(); g.computeBoundingSphere();
    return g;
  }
}

// ───────────────────────────── species ─────────────────────────────
// star: arms, R (centre to arm tip), wb (arm half width at the disc), taper (width lost along the arm), hb / htaper (arm height, lost along the arm), tipPow (roundness of the tip), rd / Hc (disc radius / height),
//       st / top (stations along an arm, vertices over the top of a section), bump / bf (dorsal roughness, its frequency), foot (tube-foot relief under the arm), spines: { rows, per, L, r }
// urchin: rt / ky (test radius, flattening), N spines of length L (Lmin: shortest share, lowK: share on the underside, long: share of extra long ones), rb / rtop (spine base / blunt top radius), sides
// cucumber: L (length), a (half width), b (half height share), papillae, tent (tentacles)
// span: the whole animal across / along (m, for the photo scorer); rad: half of it on the ground (footprint and spacing)
export const SPECS = {
  bluestar: { kind: 'star', arms: 5, rot: 0.2, R: 0.15, wb: 0.019, taper: 0.5, hb: 0.0155, htaper: 0.4, tipPow: 8, rd: 0.03, Hc: 0.0165, st: 9, top: 6, bump: 0.0009, bf: 150, foot: 0.0025, seed: 3, span: 0.3, rad: 0.15 },
  crownofthorns: { kind: 'star', arms: 15, rot: 0.1, R: 0.17, wb: 0.021, taper: 0.55, hb: 0.019, htaper: 0.45, tipPow: 5, rd: 0.068, Hc: 0.03, st: 6, top: 4, bump: 0.0018, bf: 90, foot: 0.003, seed: 11, span: 0.35, rad: 0.17, spines: { rows: 5, per: 3, L: 0.024, r: 0.0026 } },
  sunflowerstar: { kind: 'star', arms: 20, rot: 0, R: 0.3, wb: 0.025, taper: 0.62, hb: 0.021, htaper: 0.5, tipPow: 5, rd: 0.085, Hc: 0.034, st: 6, top: 4, bump: 0.0026, bf: 38, foot: 0.003, seed: 17, span: 0.6, rad: 0.3 },
  diadema: { kind: 'urchin', rt: 0.045, ky: 0.82, N: 110, L: 0.13, Lmin: 0.55, lowK: 0.3, long: 0.12, rb: 0.0016, rtop: 0, sides: 4, lat: 10, seed: 5, span: 0.32, rad: 0.15 },
  pencilurchin: { kind: 'urchin', rt: 0.035, ky: 0.8, N: 48, L: 0.055, Lmin: 0.7, lowK: 0.5, long: 0, rb: 0.0068, rtop: 0.005, sides: 6, lat: 10, seed: 9, span: 0.17, rad: 0.085 },
  flowerurchin: { kind: 'urchin', rt: 0.055, ky: 0.72, N: 30, L: 0.011, Lmin: 0.7, lowK: 0.8, long: 0, rb: 0.002, rtop: 0, sides: 4, lat: 10, flowers: 84, seed: 13, span: 0.15, rad: 0.075 },
  leopardcucumber: { kind: 'cucumber', L: 0.42, a: 0.052, b: 0.62, papillae: 0, tent: 11, seed: 7, span: 0.45, rad: 0.2 },
  californiacucumber: { kind: 'cucumber', L: 0.36, a: 0.042, b: 0.66, papillae: 64, tent: 10, seed: 19, span: 0.4, rad: 0.18 },
  blackcucumber: { kind: 'cucumber', L: 0.27, a: 0.034, b: 0.6, papillae: 0, tent: 10, seed: 23, span: 0.3, rad: 0.14 },
};
export const ECHINODERM_IDS = Object.keys(SPECS);

// ───────────────────────────── sea stars ─────────────────────────────
const STAR_COL = {
  bluestar(c, q) {
    const n = vn(q.X * 60 + 3, q.Z * 60), n2 = vn(q.X * 14 + 1, q.Z * 14 + 9);
    if (q.under) { c.copy(K(0.86, 0.78, 0.58)); mixc(c, K(0.7, 0.5, 0.35), smooth(0.5, 0.9, n) * 0.5); return; }
    c.copy(K(0.07, 0.26, 0.92)); mixc(c, K(0.02, 0.1, 0.55), smooth(0.45, 0.85, n2) * 0.55); mixc(c, K(0.28, 0.5, 1), smooth(0.4, 1, q.t) * 0.3 * n);   // rich cobalt blue, darker mottling, paler tips
    mixc(c, K(0.55, 0.3, 0.8), smooth(0.6, 1, q.f) * 0.18);                                                                                          // a touch of violet along the flanks
    if (q.disc) mixc(c, K(0.95, 0.85, 0.8), (1 - smooth(0.004, 0.011, Math.hypot(q.X - 0.012, q.Z + 0.01))) * 0.85);   // the madreporite, a pale plate
  },
  crownofthorns(c, q) {
    const n = vn(q.X * 40 + 3, q.Z * 40), n2 = vn(q.X * 11 + 5, q.Z * 11 + 2);
    if (q.under) { c.copy(K(0.92, 0.66, 0.46)); mixc(c, K(0.7, 0.4, 0.3), n * 0.5); return; }
    c.copy(K(0.46, 0.38, 0.52)); mixc(c, K(0.3, 0.26, 0.4), smooth(0.4, 0.8, n2) * 0.6);                 // mottled purple-grey
    mixc(c, K(0.88, 0.33, 0.14), smooth(0.55, 0.95, q.t) * 0.85 * (0.5 + 0.5 * n) + smooth(0.62, 0.8, n2) * 0.3);   // orange-red toward the tips, in patches
  },
  sunflowerstar(c, q) {
    const n = vn(q.X * 30 + 3, q.Z * 30), n2 = vn(q.X * 9 + 5, q.Z * 9 + 2);
    if (q.under) { c.copy(K(0.96, 0.9, 0.78)); mixc(c, K(0.85, 0.7, 0.6), n * 0.4); return; }
    c.copy(K(0.96, 0.6, 0.4)); mixc(c, K(0.78, 0.5, 0.74), smooth(0.35, 0.75, n2) * 0.75 + (q.disc ? 0.2 : 0));   // soft pastel orange mottled with lilac
    mixc(c, K(1, 0.86, 0.78), smooth(0.7, 1, n) * 0.4); mixc(c, K(0.62, 0.38, 0.62), (1 - smooth(0, 0.2, q.t)) * 0.3);
  },
};
const SPINE_COL = {
  crownofthorns(c, v) { c.copy(K(0.84, 0.26, 0.14)); mixc(c, K(0.98, 0.78, 0.35), smooth(0.55, 1, v)); },
};

function addStar(m, id, P) {
  const colFn = STAR_COL[id], c = new THREE.Color(), n = P.arms, N = P.st, T = P.top, tmp = { X: 0, Z: 0, t: 0, f: 0, under: false, disc: false };
  const put = (X, y, Z, t, f, ph, under, disc) => { tmp.X = X; tmp.Z = Z; tmp.t = t; tmp.f = f; tmp.under = under; tmp.disc = disc; colFn(c, tmp); return m.v(X, y, Z, c, 0, t, ph); };
  // the disc: a dome with a flat floor
  {
    const from = m.i.length, rows = [], K0 = 7, S0 = 18;
    for (let i = 0; i <= K0; i++) {
      const th = (i / K0) * (Math.PI / 2), r = P.rd * Math.sin(th), y = P.Hc * Math.cos(th), row = [];
      for (let j = 0; j < S0; j++) { const a = (j / S0) * TAU; row.push(put(Math.cos(a) * r, y, Math.sin(a) * r, 0, i / K0, 0, false, true)); }
      rows.push(row);
    }
    m.rings(rows);
    const e = rows[K0], floor = e.map((q) => put(m.p[q * 3], 0, m.p[q * 3 + 2], 0, 1, 0, true, true));
    m.rings([e, floor]); m.cap(floor, K(0.9, 0.8, 0.6), 0, 0, 0);
    m.solid(from);
  }
  for (let a = 0; a < n; a++) {
    const ang = a * (TAU / n) + P.rot, ca = Math.cos(ang), sa = Math.sin(ang), ph = hash(a + 1, P.seed) * TAU, from = m.i.length, rows = [], sect = [];
    for (let s = 0; s <= N; s++) {
      const v = s / N, x = P.R * (1 - Math.pow(1 - v, 1.5)), t = x / P.R, tip = Math.sqrt(Math.max(0, 1 - Math.pow(t, P.tipPow)));
      const w = Math.max(1e-5, P.wb * (1 - P.taper * t) * tip), h = P.hb * (1 - P.htaper * t) * tip, row = [];
      for (let j = 0; j <= T; j++) {
        const f = (Math.PI * j) / T, lat = w * Math.cos(f), X = ca * x - sa * lat, Z = sa * x + ca * lat;
        const y = h * Math.sin(f) + P.bump * (vn(X * P.bf, Z * P.bf) - 0.4) * Math.sin(f) * (tip > 0.2 ? 1 : 0);
        row.push(put(X, y, Z, t, j / T, ph, false, false));
        if (P.spines && j > 0 && j < T) sect.push([X, y, Z, t, lat / w, h, tip]);
      }
      for (let q = 1; q <= 3; q++) {   // the underside: a groove with rows of tube feet (bumps down)
        const lat = w * (-1 + q * 0.5), X = ca * x - sa * lat, Z = sa * x + ca * lat, y = -P.foot * (q === 2 ? 0.4 : 1) * (0.55 + 0.45 * Math.sin(x * 260 + q * 2) ) * tip;
        row.push(put(X, y, Z, t, 0.5, ph, true, false));
      }
      rows.push(row);
    }
    m.rings(rows);
    m.cap(rows[0], K(0.8, 0.6, 0.5), 0, 0, ph);
    m.solid(from);
    if (P.spines) {   // crown of thorns: rows of sharp spines along the back
      const sp = P.spines, sc = new THREE.Color();
      for (let r = 0; r < sp.rows; r++) {
        const t0 = 0.12 + (0.78 * r) / (sp.rows - 1), s = Math.min(N, Math.round(Math.pow(t0, 0.66) * N)), v = s / N, x = P.R * (1 - Math.pow(1 - v, 1.5)), t = x / P.R;
        const tip = Math.sqrt(Math.max(0, 1 - Math.pow(t, P.tipPow))), w = P.wb * (1 - P.taper * t) * tip, h = P.hb * (1 - P.htaper * t) * tip;
        for (let k = 0; k < sp.per; k++) {
          const lat = w * (sp.per === 1 ? 0 : (k / (sp.per - 1) - 0.5) * 1.1), f = Math.acos(clamp(lat / Math.max(w, 1e-5), -1, 1)), y = h * Math.sin(f) - 0.0015;
          const jx = (hash(a * 7 + r, k + P.seed) - 0.5) * 0.004, X0 = ca * (x + jx) - sa * lat, Z0 = sa * (x + jx) + ca * lat;
          const dx = ca * 0.35 - sa * (lat / Math.max(w, 1e-5)) * 0.35, dz = sa * 0.35 + ca * (lat / Math.max(w, 1e-5)) * 0.35, dl = Math.hypot(dx, 1, dz), ax = dx / dl, ay = 1 / dl, az = dz / dl;
          const L = sp.L * (0.75 + 0.5 * hash(a + r * 13, k * 3 + 1)) * (0.6 + 0.4 * tip), from2 = m.i.length;
          // a four sided cone: base ring sunk into the arm, apex along (ax, ay, az)
          let ux = -az, uz = ax, ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;
          const wx = ay * uz, wy = az * ux - ax * uz, wz = -ay * ux, base = [];
          for (let q = 0; q < 4; q++) { const a2 = (q / 4) * TAU + 0.78, cu = Math.cos(a2) * sp.r, cw = Math.sin(a2) * sp.r; SPINE_COL.crownofthorns(sc, 0); base.push(m.v(X0 + ux * cu + wx * cw, y + wy * cw, Z0 + uz * cu + wz * cw, sc, 1, t, ph)); }
          SPINE_COL.crownofthorns(sc, 1);
          const apex = m.v(X0 + ax * L, y + ay * L, Z0 + az * L, sc, 1, t, ph);
          for (let q = 0; q < 4; q++) m.t(base[q], base[(q + 1) % 4], apex);
          m.cap(base, sc, 1, t, ph);
          m.solid(from2);
        }
      }
    }
  }
}

// ───────────────────────────── sea urchins ─────────────────────────────
const TEST_COL = {
  diadema(c, q) {
    const n = vn(q.a.x * 30 + 3, q.a.z * 30 + q.a.y * 20);
    c.copy(K(0.05, 0.05, 0.07)); mixc(c, K(0.12, 0.1, 0.22), n * 0.7);
    mixc(c, K(0.9, 0.38, 0.1), (1 - smooth(0.05, 0.2, 1 - q.a.y)) * 0.9 * smooth(0.97, 0.9, q.a.y * 0 + (1 - q.a.y)) );   // the orange ring round the anal cone
  },
  pencilurchin(c, q) {
    const n = vn(q.a.x * 40 + 3, q.a.z * 40 + q.a.y * 30);
    c.copy(K(0.36, 0.1, 0.07)); mixc(c, K(0.55, 0.28, 0.2), n * 0.6);
  },
  flowerurchin(c, q) {
    const n = vn(q.a.x * 16 + 3, q.a.z * 16 + q.a.y * 12), band = 0.5 + 0.5 * Math.sin(Math.atan2(q.a.z, q.a.x) * 5 + n * 3);
    c.copy(K(0.93, 0.8, 0.77)); mixc(c, K(0.72, 0.34, 0.36), smooth(0.55, 1, band) * 0.5 * smooth(0.3, 0.9, 1 - Math.abs(q.a.y)));
  },
};
const SPINE_URCHIN = {
  diadema(c, v, h) { c.copy(K(0.04, 0.04, 0.055)); mixc(c, K(0.3, 0.28, 0.42), smooth(0.2, 1, v) * 0.6 * h); mixc(c, K(0.92, 0.9, 0.84), (h > 0.6 ? 1 : 0) * smooth(0.55, 0.65, v) * (1 - smooth(0.65, 0.72, v)) * 0.8); },   // black, a violet sheen and a pale band on some
  pencilurchin(c, v, h) { c.copy(K(0.4, 0.1, 0.06)); mixc(c, K(0.6, 0.3, 0.2), (0.5 + 0.5 * Math.sin(v * 22 + h * 6)) * 0.5); mixc(c, K(0.86, 0.62, 0.5), smooth(0.92, 1, v) * 0.8); },
  flowerurchin(c, v) { c.copy(K(0.55, 0.2, 0.18)); mixc(c, K(0.9, 0.75, 0.7), smooth(0.4, 1, v)); },
};

function addUrchin(m, id, P) {
  const c = new THREE.Color(), colT = TEST_COL[id], a = new THREE.Vector3(), q = { a };
  {   // the test
    const from = m.i.length, rows = [], S0 = 18;
    for (let i = 0; i <= P.lat; i++) {
      const th = (i / P.lat) * Math.PI, r = Math.sin(th), y = Math.cos(th), row = [];
      for (let j = 0; j < (i === 0 || i === P.lat ? 1 : S0); j++) {
        const ph = (j / S0) * TAU, x = r * Math.cos(ph), z = r * Math.sin(ph);
        a.set(x, y, z); colT(c, q);
        row.push(m.v(x * P.rt, y * P.rt * P.ky, z * P.rt, c, 0, 0, 0, x, y, z, P.rt));
      }
      rows.push(row);
    }
    // poles are a single vertex: fan to the next ring
    for (let i = 0; i < P.lat; i++) {
      const A = rows[i], B = rows[i + 1];
      if (A.length === 1) for (let j = 0; j < B.length; j++) m.t(A[0], B[j], B[(j + 1) % B.length]);
      else if (B.length === 1) for (let j = 0; j < A.length; j++) m.t(A[j], B[0], A[(j + 1) % A.length]);
      else for (let j = 0; j < A.length; j++) { const j2 = (j + 1) % A.length; m.t(A[j], B[j], A[j2]); m.t(A[j2], B[j], B[j2]); }
    }
    m.solid(from);
  }
  const golden = Math.PI * (3 - Math.sqrt(5));
  /** a spine / stalk: a prism (sides) from the base ring sunk into the test, radius rb at the base and rt at height L (0 = a point), axis `ax`; part, flag and head height go to aK */
  const prism = (p0, ax, L, rb, rtop, sides, part, colFn, k1 = 0, k2 = 0, cap = true) => {
    const from = m.i.length, tx = -ax.z, tz = ax.x, tl = Math.hypot(tx, tz) || 1, ux = tx / tl, uz = tz / tl, ux2 = ax.y * uz, uy2 = ax.z * ux - ax.x * uz, uz2 = -ax.y * ux;
    const baseR = p0.dot(ax), base = [], top = [];
    for (let s = 0; s < sides; s++) {
      const a2 = (s / sides) * TAU + 0.5, cu = Math.cos(a2), cw = Math.sin(a2);
      colFn(c, 0);
      base.push(m.v(p0.x + (ux * cu + ux2 * cw) * rb, p0.y + uy2 * cw * rb, p0.z + (uz * cu + uz2 * cw) * rb, c, part, k1, k2, ax.x, ax.y, ax.z, baseR));
    }
    if (rtop > 0) {
      for (let s = 0; s < sides; s++) {
        const a2 = (s / sides) * TAU + 0.5, cu = Math.cos(a2), cw = Math.sin(a2); colFn(c, 1);
        top.push(m.v(p0.x + ax.x * L + (ux * cu + ux2 * cw) * rtop, p0.y + ax.y * L + uy2 * cw * rtop, p0.z + ax.z * L + (uz * cu + uz2 * cw) * rtop, c, part, k1, k2, ax.x, ax.y, ax.z, baseR));
      }
      m.rings([base, top]); m.cap(top, c, part, k1, k2, ax.x, ax.y, ax.z, baseR);
    } else {
      colFn(c, 1);
      const apex = m.v(p0.x + ax.x * L, p0.y + ax.y * L, p0.z + ax.z * L, c, part, k1, k2, ax.x, ax.y, ax.z, baseR);
      for (let s = 0; s < sides; s++) m.t(base[s], base[(s + 1) % sides], apex);
      top.push(apex);
    }
    if (cap) { colFn(c, 0); m.cap(base, c, part, k1, k2, ax.x, ax.y, ax.z, baseR); }
    m.solid(from);
    return { base, top, baseR };
  };
  const dirAt = (i, N, jit) => {
    const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), ph = i * golden + (hash(i, P.seed) - 0.5) * jit;
    return new THREE.Vector3(r * Math.cos(ph), y + (hash(i + 99, P.seed) - 0.5) * jit * 0.4, r * Math.sin(ph)).normalize();
  };
  const onTest = (d, sink) => new THREE.Vector3(d.x * P.rt, d.y * P.rt * P.ky, d.z * P.rt).addScaledVector(d, -sink);
  const sc = SPINE_URCHIN[id];
  for (let i = 0; i < P.N; i++) {
    const d = dirAt(i, P.N, 0.35), h = hash(i, P.seed + 1);
    let L = P.L * (P.Lmin + (1 - P.Lmin) * h) * (h > 1 - P.long ? 1.35 : 1);
    L *= 1 - (1 - P.lowK) * smooth(-0.2, -0.85, d.y);   // the underside carries short spines: the animal stands on them
    prism(onTest(d, 0.004), d, L, P.rb, P.rtop, P.sides, 1, (col, v) => sc(col, v, h), 0, 0);
  }
  if (P.flowers) {   // flower urchin: stalked pedicellariae, a five petalled flower of pink and white on each
    const FL = P.flowers, S5 = 5, col = new THREE.Color();
    for (let i = 0; i < FL; i++) {
      const d = dirAt(i + 7, FL * 1.2, 0.5); if (d.y < -0.7) continue;
      const Ls = 0.007 + 0.004 * hash(i, P.seed + 5), p0 = onTest(d, 0.003), tx = -d.z, tz = d.x, tl = Math.hypot(tx, tz) || 1, ux = tx / tl, uz = tz / tl, ux2 = d.y * uz, uy2 = d.z * ux - d.x * uz, uz2 = -d.y * ux;
      const baseR = p0.dot(d), ring = (h, rad, rot, colr, k0, k1) => { const out = []; for (let s = 0; s < S5; s++) { const a2 = (s / S5) * TAU + rot, cu = Math.cos(a2) * rad, cw = Math.sin(a2) * rad; out.push(m.v(p0.x + d.x * h + ux * cu + ux2 * cw, p0.y + d.y * h + uy2 * cw, p0.z + d.z * h + uz * cu + uz2 * cw, colr(s), k0, k1, Ls, d.x, d.y, d.z, baseR)); } return out; };
      const mid = [p0.x + d.x * Ls * 0.5, p0.y + d.y * Ls * 0.5, p0.z + d.z * Ls * 0.5], top = [p0.x + d.x * Ls, p0.y + d.y * Ls, p0.z + d.z * Ls];
      const stalkC = (s) => col.copy(K(0.95, 0.88, 0.86)), rr = 0.0118 * (0.85 + 0.3 * hash(i, 3));
      const b0 = ring(0, 0.0022, 0.3, (s) => stalkC(s), 2, 0), b1 = ring(Ls, 0.0013, 0.3, (s) => stalkC(s), 2, 0);
      for (let s = 0; s < S5; s++) { const s2 = (s + 1) % S5; m.out(b0[s], b0[s2], b1[s], mid[0], mid[1], mid[2]); m.out(b0[s2], b1[s2], b1[s], mid[0], mid[1], mid[2]); }
      const hr = Ls + 0.0035, rim = ring(hr, rr, 0, (s) => col.copy(s % 2 ? K(0.98, 0.7, 0.8) : K(0.93, 0.36, 0.58)), 3, 1);
      const rim2 = ring(hr, rr, 0, (s) => col.copy(s % 2 ? K(0.99, 0.82, 0.88) : K(0.96, 0.5, 0.7)), 3, 1);   // a second ring for the top (flat shading apart from the underside)
      const ctr = m.v(top[0], top[1], top[2], K(1, 0.97, 0.96), 3, 0, Ls, d.x, d.y, d.z, baseR);
      const up = [top[0] + d.x * 0.02, top[1] + d.y * 0.02, top[2] + d.z * 0.02], dn = [top[0] - d.x * 0.02, top[1] - d.y * 0.02, top[2] - d.z * 0.02];
      for (let s = 0; s < S5; s++) { const s2 = (s + 1) % S5; m.out(b1[s], rim[s], b1[s2], up[0], up[1], up[2]); m.out(b1[s2], rim[s], rim[s2], up[0], up[1], up[2]); m.out(rim2[s], ctr, rim2[s2], dn[0], dn[1], dn[2]); }
    }
  }
}

// ───────────────────────────── sea cucumbers ─────────────────────────────
const CUC_COL = {
  leopardcucumber(c, q) {
    const n = vn(q.t * 30 + 3, q.th * 4), n2 = vn(q.t * 9 + 1, q.th * 2 + 5);
    c.copy(K(0.74, 0.6, 0.42)); mixc(c, K(0.46, 0.34, 0.22), smooth(0.35, 0.8, n2) * 0.55 * q.top); mixc(c, K(0.55, 0.42, 0.3), smooth(0.5, 0.9, n) * 0.2 * q.top);
    mixc(c, K(0.93, 0.88, 0.78), (1 - q.top) * 0.7);   // paler flanks and sole; the leopard spots come from the fragment shader
  },
  californiacucumber(c, q) {
    const n = vn(q.t * 24 + 3, q.th * 3), n2 = vn(q.t * 7 + 4, q.th * 1.5 + 5);
    c.copy(K(0.58, 0.2, 0.12)); mixc(c, K(0.4, 0.12, 0.08), smooth(0.35, 0.8, n2) * 0.6); mixc(c, K(0.78, 0.38, 0.2), smooth(0.6, 1, n) * 0.35);
    mixc(c, K(0.82, 0.62, 0.45), (1 - q.top) * 0.75);
  },
  blackcucumber(c, q) {
    const n = vn(q.t * 40 + 3, q.th * 5), n2 = vn(q.t * 12 + 4, q.th * 2 + 5);
    c.copy(K(0.045, 0.045, 0.05)); mixc(c, K(0.1, 0.09, 0.1), smooth(0.4, 0.9, n2) * 0.6); mixc(c, K(0.2, 0.17, 0.13), smooth(0.7, 1, n) * 0.5);
    mixc(c, K(0.2, 0.18, 0.15), (1 - q.top) * 0.7);
  },
};
const PAP_COL = { californiacucumber(c, v) { c.copy(K(0.62, 0.22, 0.12)); mixc(c, K(0.98, 0.65, 0.35), smooth(0.4, 1, v)); } };
const TENT_COL = {
  leopardcucumber(c, v) { c.copy(K(0.7, 0.55, 0.3)); mixc(c, K(0.88, 0.78, 0.5), v); },
  californiacucumber(c, v) { c.copy(K(0.9, 0.5, 0.25)); mixc(c, K(1, 0.85, 0.6), v); },
  blackcucumber(c, v) { c.copy(K(0.1, 0.09, 0.09)); mixc(c, K(0.55, 0.48, 0.4), v * 0.8); },
};

function addCucumber(m, id, P) {
  const c = new THREE.Color(), N = 26, S = 14, colFn = CUC_COL[id], q = { t: 0, th: 0, top: 1 }, rows = [], from = m.i.length;
  const prof = (t) => Math.pow(Math.max(0, 1 - Math.pow(Math.abs(2 * t - 1), 2.7)), 0.5) * (0.78 + 0.22 * t);   // plump, the rear a little tapered
  const bodyAt = (t, th) => {
    const f = prof(t), wr = 1 + 0.035 * (vn(t * 18 + P.seed, th * 2.2) - 0.5) + 0.02 * Math.sin(t * 40 + P.seed), x = P.a * f * Math.cos(th) * wr;
    let y = P.a * P.b * f * Math.sin(th) * wr; const floor = -0.8 * P.a * P.b * f; if (y < floor) y = floor;
    return [x, y, (t - 0.5) * P.L, f];
  };
  for (let s = 0; s <= N; s++) {
    const t = s / N, row = [];
    for (let j = 0; j < S; j++) { const th = (j / S) * TAU, [x, y, z] = bodyAt(t, th); q.t = t; q.th = th; q.top = smooth(-0.35, 0.55, Math.sin(th)); colFn(c, q); row.push(m.v(x, y, z, c, 0, 0, 0)); }
    rows.push(row);
  }
  m.rings(rows); m.cap(rows[0], K(0.3, 0.2, 0.2), 0); m.cap(rows[N], TENT_COL[id](c, 0) || c, 0);
  m.solid(from);
  if (P.papillae) {   // soft pointed papillae on the back and flanks
    const pc = PAP_COL[id];
    for (let i = 0; i < P.papillae; i++) {
      const row = i % 4, t = 0.1 + 0.8 * hash(i, P.seed), th = (0.12 + 0.76 * ((row + 0.5 * hash(i, 2)) / 4)) * Math.PI, [x, y, z, f] = bodyAt(t, th);
      const nx = Math.cos(th) / P.a, ny = Math.sin(th) / (P.a * P.b), nl = Math.hypot(nx, ny), ax = nx / nl, ay = ny / nl, az = 0.25, al = Math.hypot(ax, ay, az), L = 0.014 * (0.7 + 0.6 * hash(i, 5)) * (0.5 + 0.5 * f), rb = 0.0058, f2 = m.i.length;
      const ex = ay / Math.hypot(ax, ay), ey = -ax / Math.hypot(ax, ay), base = [];
      for (let s = 0; s < 4; s++) { const a2 = (s / 4) * TAU + 0.7; pc(c, 0); base.push(m.v(x - ax * 0.003 + ex * Math.cos(a2) * rb, y - ay * 0.003 + ey * Math.cos(a2) * rb, z + Math.sin(a2) * rb, c, 1, 0, 0)); }
      pc(c, 1); const apex = m.v(x + (ax / al) * L, y + (ay / al) * L, z + (az / al) * L, c, 1, 0, 0);
      for (let s = 0; s < 4; s++) m.t(base[s], base[(s + 1) % 4], apex);
      m.cap(base, c, 1, 0, 0); m.solid(f2);
    }
  }
  {   // the tentacle fringe round the mouth at the front (+z): peltate tentacles, a stalk and a little shield each
    const tc = TENT_COL[id], n = P.tent, z0 = P.L * 0.5 - 0.004;
    for (let i = 0; i < n; i++) {
      const al = (i / n) * TAU + 0.3, ca = Math.cos(al), sa = Math.sin(al), rr = P.a * 0.42, px = ca * rr, py = sa * rr * P.b * 0.9, f2 = m.i.length;
      let dx = ca * 0.5, dy = sa * 0.5, dz = 1; const dl = Math.hypot(dx, dy, dz); dx /= dl; dy /= dl; dz /= dl;
      const Lt = 0.04 * (0.8 + 0.4 * hash(i, P.seed)), rb = 0.0048, sides = 5, tx = -dy, ty = dx, tl = Math.hypot(tx, ty), ux = tx / tl, uy = ty / tl;
      const wx = dy * 0 - dz * uy, wy = dz * ux - dx * 0, wz = dx * uy - dy * ux, base = [], top = [], rim = [];
      for (let s = 0; s < sides; s++) {
        const a2 = (s / sides) * TAU, cu = Math.cos(a2), cw = Math.sin(a2); tc(c, 0);
        base.push(m.v(px - dx * 0.004 + (ux * cu + wx * cw) * rb, py - dy * 0.004 + (uy * cu + wy * cw) * rb, z0 - dz * 0.004 + wz * cw * rb, c, 2, 0, 0, px, py, z0, al));
        tc(c, 0.6); top.push(m.v(px + dx * Lt + (ux * cu + wx * cw) * rb * 0.7, py + dy * Lt + (uy * cu + wy * cw) * rb * 0.7, z0 + dz * Lt + wz * cw * rb * 0.7, c, 2, 0, 0, px, py, z0, al));
      }
      m.rings([base, top]); m.cap(base, c, 2, 0, 0, px, py, z0, al);
      const hx = px + dx * (Lt + 0.002), hy = py + dy * (Lt + 0.002), hz = z0 + dz * (Lt + 0.002);
      for (let s = 0; s < sides; s++) { const a2 = (s / sides) * TAU, cu = Math.cos(a2) * 0.012, cw = Math.sin(a2) * 0.012; tc(c, 1); rim.push(m.v(hx + ux * cu + wx * cw, hy + uy * cu + wy * cw, hz + wz * cw, c, 2, 0, 0, px, py, z0, al)); }
      m.rings([top, rim]); tc(c, 1); m.cap(rim, c, 2, 0, 0, px, py, z0, al);
      m.solid(f2);
    }
  }
}

// ───────────────────────────── assembly ─────────────────────────────
const cache = new Map(), lows = new Map();
/** the animated model (attributes aK, aD): one shared geometry per species */
export function baseGeometry(id) {
  let g = cache.get(id);
  if (!g) {
    const P = SPECS[id], m = new Mesh();
    if (P.kind === 'star') addStar(m, id, P); else if (P.kind === 'urchin') addUrchin(m, id, P); else addCucumber(m, id, P);
    g = m.geometry(); cache.set(id, g);
    let y = 1e9; const p = g.attributes.position; for (let i = 0; i < p.count; i++) y = Math.min(y, p.getY(i));
    lows.set(id, y);
  }
  return g;
}
/** the lowest point of the rest pose (m, negative: it is what touches the ground) */
export function lowY(id) { baseGeometry(id); return lows.get(id); }
/** fresh geometry for the Encyclopedia view and the mesh check: the rest pose without the animation attributes */
export function staticGeometry(id) {
  const g = baseGeometry(id).clone(); g.deleteAttribute('aK'); g.deleteAttribute('aD'); g.computeBoundingSphere();
  return g;
}
