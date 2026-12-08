import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { resample, smooth, tube, fin, mirrorX } from './kit.js';

/**
 * Manta submarine: a flat manta-ray glider. Nose +z, span along x (3 m), ~2.8 m long incl. tail.
 * One closed wing/body surface (falcate swept tips, gentle camber, tips curling up), rolled cephalic lips framing a wrap-around
 * bubble canopy at the front, slender tail boom with a ducted prop at the end.
 * buildManta(mats) -> { meshes, trimMesh, lampDefs, hullMeshes }, to be added to the model group by mantaModel() in subs.js.
 * Material slots: teal = base (centre body top, tail boom), deep = trim (belly + outer wing tops), orange = accent (lips, stripes, tail fins).
 */
const HALF = 1.5;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

// ───────────── planform and section ─────────────
const tab = (rows) => { const t = resample(rows.map((z) => [z]), 301); return (a) => { const u = clamp01(a / HALF) * 300, i = Math.min(299, Math.floor(u)); return t[i][0] + (t[i + 1][0] - t[i][0]) * (u - i); }; };
const LE = tab([1.0, 0.97, 0.88, 0.7, 0.45, 0.12, -0.3]);             // leading edge z at a = |x| = 0 .. 1.5 (convex, swept back)
const TE = tab([-0.8, -0.78, -0.7, -0.58, -0.5, -0.42, -0.36]);       // trailing edge z (gently concave toward the falcate tip)
const yB = (a) => 0.11 * Math.pow(a / HALF, 2.2);                      // tips curl up
const T = (a) => 0.05 * (1 - a / HALF) + 0.27 * Math.exp(-((a / 0.52) ** 2));   // thin wing, raised body
const BOT = 0.6;                                                       // belly depth relative to the top
const PA = 1.0, PB = 0.6, PN = 1 / (Math.pow(PA / (PA + PB), PA) * Math.pow(PB / (PA + PB), PB));
const prof = (v) => PN * Math.pow(v, PA) * Math.pow(1 - v, PB);        // sharp trailing edge, rounded leading edge
const cam = (a, v) => 0.035 * Math.sin(Math.PI * v) * Math.min(1, a / 0.6) * (1 - 0.5 * a / HALF);
export function surf(x, z, top = true) {
  const a = Math.min(HALF, Math.abs(x)), te = TE(a), le = LE(a), v = clamp01((z - te) / (le - te));
  const h = T(a) * prof(v);
  return yB(a) + cam(a, v) + (top ? h : -BOT * h);
}
const surfNormal = (x, z) => { const e = 0.01, dx = (surf(x + e, z) - surf(x - e, z)) / (2 * e), dz = (surf(x, z + e) - surf(x, z - e)) / (2 * e); return V(-dx, 1, -dz).normalize(); };

// ───────────── geometry helpers ─────────────
function prep(geo, color) {
  for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'color'].includes(k)) geo.deleteAttribute(k);
  geo.userData = {};
  if (!geo.attributes.color || color) {
    const n = geo.attributes.position.count, c = new THREE.Color(color ?? 0xffffff), a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  }
  return geo;
}
const join = (list) => { const g = mergeGeometries(list.map((p) => prep(p)), false); g.computeBoundingSphere(); return g; };
const place = (geo, p, q) => { if (q) geo.applyQuaternion(q); geo.translate(p.x, p.y, p.z); return geo; };
const rodGeo = (a, b, r, seg = 6) => {
  const d = b.clone().sub(a), len = d.length(), g = new THREE.CylinderGeometry(r, r, len, seg, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize())); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); return g;
};
/** ellipsoid (or its upper part) with analytic normals */
function ellipsoid(c, r, { w = 28, h = 16, thetaLen = Math.PI } = {}) {
  const g = new THREE.SphereGeometry(1, w, h, 0, Math.PI * 2, 0, thetaLen), p = g.attributes.position, n = g.attributes.normal, v = V(0, 0, 0);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    v.set(x / r[0], y / r[1], z / r[2]).normalize(); n.setXYZ(i, v.x, v.y, v.z);
    p.setXYZ(i, c[0] + x * r[0], c[1] + y * r[1], c[2] + z * r[2]);
  }
  return g;
}
/** grid surface from rows of points ((nv+1) x (nu+1)), first triangle oriented toward `to` */
function grid(P, nu, nv, to, shade = 1) {
  const idx = [], col = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, d = a + nu + 1, e = d + 1; idx.push(a, d, b, b, d, e); }
  const pos = P.flat(); const A = V(pos[idx[0] * 3], pos[idx[0] * 3 + 1], pos[idx[0] * 3 + 2]), B = V(pos[idx[1] * 3], pos[idx[1] * 3 + 1], pos[idx[1] * 3 + 2]), C = V(pos[idx[2] * 3], pos[idx[2] * 3 + 1], pos[idx[2] * 3 + 2]);
  if (B.sub(A).cross(C.sub(A)).dot(to) < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  for (let i = 0; i < P.length; i++) col.push(shade, shade, shade);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** decal-like strip lying on the hull surface: path [[x, z]...] (dense), width(t 0..1) */
function ribbon(path, widthFn, { top = true, lift = 0.007, shade = 1 } = {}) {
  const n = path.length, pos = [], idx = [], col = [];
  for (let i = 0; i < n; i++) {
    const p0 = path[Math.max(0, i - 1)], p1 = path[Math.min(n - 1, i + 1)];
    let tx = p1[0] - p0[0], tz = p1[1] - p0[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const w = widthFn(i / (n - 1)) / 2, px = -tz * w, pz = tx * w, [x, z] = path[i];
    for (const s of [1, -1]) { const X = x + px * s, Z = z + pz * s; pos.push(X, surf(X, Z, top) + (top ? lift : -lift), Z); col.push(shade, shade, shade); }
  }
  for (let i = 0; i < n - 1; i++) { const a = 2 * i, b = a + 1, c = a + 2, d = a + 3; idx.push(a, c, b, b, c, d); }
  const A = V(pos[idx[0] * 3], pos[idx[0] * 3 + 1], pos[idx[0] * 3 + 2]), B = V(pos[idx[1] * 3], pos[idx[1] * 3 + 1], pos[idx[1] * 3 + 2]), C = V(pos[idx[2] * 3], pos[idx[2] * 3 + 1], pos[idx[2] * 3 + 2]);
  if (B.sub(A).cross(C.sub(A)).y * (top ? 1 : -1) < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const line = (a, b, n = 20) => Array.from({ length: n }, (_, i) => [a[0] + (b[0] - a[0]) * i / (n - 1), a[1] + (b[1] - a[1]) * i / (n - 1)]);

// ───────────── hull: one closed wing/body surface split into base / trim by region ─────────────
function buildHull() {
  const Nh = 44, M = 18, R = 2 * M, KC = 13, dx = HALF / Nh;
  const vs = Array.from({ length: M + 1 }, (_, k) => (1 - Math.cos((Math.PI * k) / M)) / 2);
  const pos = [], col = [], start = [], idxBase = [], idxTrim = [];
  for (let k = 0; k <= 2 * Nh; k++) {
    const x = -HALF + k * dx, a = Math.abs(x);
    start.push(pos.length / 3);
    if (k === 0 || k === 2 * Nh) { pos.push(x, yB(HALF), (LE(HALF) + TE(HALF)) / 2); col.push(0.86, 0.86, 0.86); continue; }
    const te = TE(a), le = LE(a);
    for (let q = 0; q < R; q++) {
      const top = q <= M, v = vs[top ? q : 2 * M - q], z = te + v * (le - te), h = T(a) * prof(v);
      pos.push(x, yB(a) + cam(a, v) + (top ? h : -BOT * h), z);
      const s = top ? 1 - 0.14 * smooth(0.3, 1.5, a) : 0.9;
      col.push(s, s, s);
    }
  }
  for (let k = 0; k < 2 * Nh; k++) {
    const A = start[k], B = start[k + 1], centre = k >= Nh - KC && k < Nh + KC;
    for (let q = 0; q < R; q++) {
      const q1 = (q + 1) % R, dst = q < M && centre ? idxBase : idxTrim;
      if (k === 0) dst.push(A, B + q, B + q1);
      else if (k === 2 * Nh - 1) dst.push(B, A + q1, A + q);
      else dst.push(A + q, B + q, A + q1, A + q1, B + q, B + q1);
    }
  }
  let vol = 0; const all = idxBase.concat(idxTrim), P = (i) => V(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  for (let i = 0; i < all.length; i += 3) vol += P(all[i]).dot(P(all[i + 1]).cross(P(all[i + 2])));
  if (vol < 0) for (const arr of [idxBase, idxTrim]) for (let i = 0; i < arr.length; i += 3) { const t = arr[i + 1]; arr[i + 1] = arr[i + 2]; arr[i + 2] = t; }
  const full = new THREE.BufferGeometry();
  full.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); full.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); full.setIndex(idxBase.concat(idxTrim)); full.computeVertexNormals();
  const norm = full.attributes.normal.array;
  const sub = (idx) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); return g; };
  return { base: sub(idxBase), trim: sub(idxTrim) };
}

// ───────────── cephalic lip: rolled scroll reaching forward off the leading edge, curling inward ─────────────
function lipGeo() {
  const NV = 14, NU = 12, outer = [], inner = [];
  for (let j = 0; j <= NV; j++) {
    const v = j / NV, cx = 0.56 - 0.22 * v, cy = -0.012 - 0.035 * v, cz = 0.76 + 0.54 * v;
    const R = 0.1 * (1 - 0.78 * Math.pow(v, 1.2)) + 0.012, ry = 0.46 * R, th0 = -0.3 * Math.PI + 0.2 * Math.PI * v, Th = (1.5 - 0.5 * v) * Math.PI, thick = 0.016 * (1 - 0.5 * v);
    const ro = [], ri = [];
    for (let i = 0; i <= NU; i++) {
      const u = i / NU, th = th0 + u * Th, c = Math.cos(th), s = Math.sin(th), e = thick * Math.min(1, 2.6 * Math.sqrt(u) * (1 - u) + 0.04);
      const nx = c, ny = s * R / ry; const l = Math.hypot(nx, ny);
      ro.push([cx + R * c + (nx / l) * e, cy + ry * s + (ny / l) * e, cz]);
      ri.push([cx + R * c - (nx / l) * e, cy + ry * s - (ny / l) * e, cz]);
    }
    outer.push(...ro); inner.push(...ri);
  }
  const t0 = -0.3 * Math.PI, n0 = V(Math.cos(t0), Math.sin(t0), 0);
  return join([grid(outer, NU, NV, n0, 1), grid(inner, NU, NV, n0.clone().negate(), 0.72)]);
}

// ───────────── whole sub ─────────────
export function buildManta({ teal, deep, orange, glass, steel, dark }) {
  const hull = buildHull();
  const base = [], trim = [hull.trim], accent = [], metal = [], glassP = [], darkP = [];
  const tail = tube([[0, 0.005, -0.55, 0.13], [0, 0.005, -0.8, 0.085], [0, 0.005, -1.1, 0.06], [0, 0.005, -1.37, 0.052]], { segs: 18, sides: 12 });
  base.push(hull.base, tail);

  // cephalic lips (accent), left and right
  const lip = lipGeo(); accent.push(lip, mirrorX(lip));

  // tail fins (accent): swept dorsal fin and two small elevators
  accent.push(fin([{ le: [0, 0.04, -0.84], te: [0, 0.04, -1.2], t: 0.04 }, { le: [0, 0.16, -0.95], te: [0, 0.15, -1.2], t: 0.03 }, { le: [0, 0.3, -1.1], te: [0, 0.28, -1.22], t: 0.018 }], { side: [1, 0, 0], span: 8, chord: 8 }));
  const elev = fin([{ le: [0.03, 0.005, -1.0], te: [0.03, 0.005, -1.28], t: 0.035 }, { le: [0.25, 0.012, -1.1], te: [0.2, 0.012, -1.28], t: 0.025 }, { le: [0.5, 0.03, -1.2], te: [0.46, 0.03, -1.3], t: 0.012 }], { side: [0, 1, 0], span: 8, chord: 8 });
  accent.push(elev, mirrorX(elev));

  // accent stripes on the hull: along the body/wing seam, then out along the leading edge
  { const xs = 0.4432, zt = LE(xs) - 0.1 * (LE(xs) - TE(xs)), zb = TE(xs) + 0.03;
    for (const s of [-1, 1]) accent.push(ribbon(line([s * xs, zt], [s * xs, zb], 30), () => 0.034)); }
  for (const s of [-1, 1]) {
    const path = Array.from({ length: 40 }, (_, i) => { const a = 0.4432 + (1.4 - 0.4432) * i / 39, le = LE(a), te = TE(a); return [s * a, le - 0.1 * (le - te) - 0.02]; });
    accent.push(ribbon(path, (t) => 0.05 * (1 - 0.8 * t) + 0.01));
  }

  // spiracle louvres on the shoulders (dark), gill slits on the belly
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
    darkP.push(ribbon(line([s * 0.5, 0.2 - 0.11 * i], [s * 0.72, 0.28 - 0.11 * i], 8), (t) => 0.024 * Math.sin(Math.PI * (0.1 + 0.8 * t)) + 0.004, { lift: 0.005 }));
  }
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
    darkP.push(ribbon(line([s * 0.14, 0.26 - 0.13 * i], [s * 0.62, 0.36 - 0.13 * i], 10), (t) => 0.026 * Math.sin(Math.PI * (0.08 + 0.84 * t)) + 0.004, { top: false, lift: 0.005 }));
  }

  // portholes on the shoulders: steel rim + glass
  for (const s of [-1, 1]) for (const z of [-0.08, -0.42]) {
    const x = s * 0.27, p = V(x, surf(x, z), z), n = surfNormal(x, z), q = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), n);
    metal.push(place(new THREE.TorusGeometry(0.064, 0.015, 6, 16), p, q));
    const disc = new THREE.CylinderGeometry(0.057, 0.057, 0.03, 14, 1); disc.rotateX(Math.PI / 2);
    glassP.push(place(disc, p.clone().addScaledVector(n, 0.0), q));
  }

  // wrap-around bubble canopy: front bulges past the leading edge between the lips; steel ribs
  const cc = [0, 0.1, 0.62], cr = [0.36, 0.27, 0.47];
  glassP.push(ellipsoid(cc, cr, { w: 30, h: 16, thetaLen: Math.PI * 0.56 }));
  for (const f of [-0.55, 0, 0.55]) {
    const sx = Math.sqrt(1 - f * f), pts = [];
    for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI; pts.push([cc[0] + cr[0] * f * 1.012, cc[1] + cr[1] * 1.012 * sx * Math.sin(a), cc[2] + cr[2] * 1.012 * sx * Math.cos(a), 0.011]); }
    metal.push(tube(pts, { segs: 16, sides: 5 }));
  }

  // lamp pods hung under the leading edge
  const lampDefs = [];
  for (const s of [-1, 1]) {
    const pod = new THREE.CapsuleGeometry(0.07, 0.2, 6, 16); pod.rotateX(Math.PI / 2); pod.translate(s * 0.9, -0.02, 0.5);
    metal.push(pod);
    lampDefs.push({ pos: V(s * 0.9, -0.02, 0.66), target: V(s * 0.85, -0.35, 9) });
  }

  // propeller duct: lathe shroud + four radial struts from the tail hub
  const profile = [[0.205, -0.08], [0.214, -0.088], [0.234, -0.062], [0.245, 0], [0.234, 0.062], [0.214, 0.088], [0.205, 0.08], [0.2, 0], [0.205, -0.08]].map(([r, y]) => new THREE.Vector2(r, y));
  const duct = new THREE.LatheGeometry(profile, 30); duct.rotateX(Math.PI / 2); duct.translate(0, 0, -1.44);
  metal.push(duct);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + Math.PI / 4; metal.push(rodGeo(V(Math.cos(a) * 0.04, Math.sin(a) * 0.04, -1.33), V(Math.cos(a) * 0.205, Math.sin(a) * 0.205, -1.42), 0.013, 5)); }
  metal.push(place(new THREE.SphereGeometry(0.056, 12, 8), V(0, 0.005, -1.37)));

  const mk = (parts, mat) => { const m = new THREE.Mesh(join(parts), mat); return m; };
  const meshes = [mk(base, teal), mk(trim, deep), mk(accent, orange), mk(metal, steel), mk(glassP, glass), mk(darkP, dark)];
  return { meshes, trimMesh: meshes[1], baseMesh: meshes[0], lampDefs };
}
