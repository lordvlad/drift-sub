import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loft, fin, tube, blob, mirrorX, resample } from './kit.js';

/**
 * Barracuda submarine: a long, slim predator. Pointed snout with a protruding lower jaw (teeth), big round eyes as viewports,
 * gill covers, a lateral stripe with dark flank bars, a set-back first and second dorsal and an anal fin, swept pectoral
 * hydroplanes and a forked tail whose lobes frame the shrouded propeller. ~4.5 m, nose +z.
 * buildBarracuda(makeProp, makeLamps) returns the pieces subs.js hands to finishModel().
 */
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DEG = Math.PI / 180, UPV = V(0, 1, 0);

/** nose first: [z, half width, top, bottom, y offset] (kit loft sections) */
const HULL = [
  [2.05, 0.012, 0.010, 0.010, 0.0],
  [1.98, 0.045, 0.040, 0.030, 0.006],
  [1.80, 0.100, 0.090, 0.062, 0.012],
  [1.55, 0.185, 0.175, 0.120, 0.010],
  [1.25, 0.300, 0.310, 0.250, 0.0],
  [0.90, 0.380, 0.400, 0.360, 0.0],
  [0.40, 0.410, 0.430, 0.390, 0.0],
  [-0.10, 0.400, 0.420, 0.380, 0.0],
  [-0.60, 0.350, 0.370, 0.330, 0.0],
  [-1.05, 0.270, 0.280, 0.260, 0.0],
  [-1.45, 0.170, 0.170, 0.160, 0.0],
  [-1.75, 0.100, 0.100, 0.100, 0.0],
  [-1.93, 0.075, 0.075, 0.075, 0.0],
];
/** lower jaw: sits under the snout and reaches past its tip (the underbite) */
const JAW = [
  [2.17, 0.010, 0.010, 0.010, -0.050],
  [2.09, 0.034, 0.022, 0.028, -0.062],
  [1.90, 0.068, 0.034, 0.050, -0.083],
  [1.60, 0.112, 0.050, 0.075, -0.125],
  [1.30, 0.165, 0.075, 0.100, -0.185],
  [1.00, 0.195, 0.090, 0.110, -0.245],
];

/** surface evaluator for a loft section list (same spline rows as the loft itself) */
function surface(sections, rings) {
  const rows = resample(sections.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 0]), rings);
  const row = (z) => {
    let i = 0; while (i < rows.length - 2 && rows[i + 1][0] > z) i++;
    const a = rows[i], b = rows[i + 1], t = Math.min(1, Math.max(0, (a[0] - z) / (a[0] - b[0] || 1)));
    return a.map((v, k) => v + (b[k] - v) * t);
  };
  /** point on the ring at angle a (0 = +x, +90deg = top), pushed `off` along the outward normal; n = outward normal */
  const at = (z, a, off = 0) => {
    const [, w, top, bot, yo] = row(z), co = Math.cos(a), si = Math.sin(a), h = si >= 0 ? top : bot;
    const n = V(co / Math.max(w, 1e-3), si / Math.max(h, 1e-3), 0).normalize();
    const p = V(co * w, si * h + yo, z).addScaledVector(n, off); p.n = n; return p;
  };
  return { row, at, top: (z) => { const r = row(z); return r[2] + r[4]; }, bot: (z) => { const r = row(z); return r[4] - r[3]; }, half: (z) => row(z)[1] };
}

const mirrorA = (a, s) => (s > 0 ? a : Math.PI - a);

/** strip between two (z, angle) polylines laid on a surface, lifted by `off`; vertex colours white */
function strip(sf, A, B, s, off) {
  const pos = [], idx = [], n = A.length; let hint = null;
  for (let i = 0; i < n; i++) {
    const p = sf.at(A[i][0], mirrorA(A[i][1], s), off), q = sf.at(B[i][0], mirrorA(B[i][1], s), off);
    if (!hint) hint = p.n.clone();
    pos.push(p.x, p.y, p.z, q.x, q.y, q.z);
  }
  for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const P = (k) => V(pos[idx[k] * 3], pos[idx[k] * 3 + 1], pos[idx[k] * 3 + 2]);
  const nrm = P(1).sub(P(0)).cross(P(2).sub(P(0)));
  if (nrm.dot(hint) < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } g.setIndex(idx); }
  g.computeVertexNormals();
  return paintWhite(g);
}

/** keep position/normal only and add a white colour attribute so every part merges with kit geometry */
function paintWhite(g, color = 0xffffff) {
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

/** primitive placed with its +y axis along `dir` (cones: teeth, torus rings: axis z) */
function place(g, pos, quat = new THREE.Quaternion(), scale = V(1, 1, 1)) {
  g.applyMatrix4(new THREE.Matrix4().compose(pos, quat, scale)); return paintWhite(g);
}
const qTo = (from, to) => new THREE.Quaternion().setFromUnitVectors(from, to.clone().normalize());

/** linear station resampling, so root/tip halves of one fin line up exactly */
function lerpStations(st, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * (st.length - 1), k = Math.min(st.length - 2, Math.floor(u)), t = u - k, a = st[k], b = st[k + 1];
    const mix = (p, q) => p.map((v, j) => v + (q[j] - v) * t);
    out.push({ le: mix(a.le, b.le), te: mix(a.te, b.te), t: a.t + (b.t - a.t) * t });
  }
  return out;
}
const finOf = (st, side, tone = 0.2, chord = 8) => fin(st, {
  side, span: st.length, chord, color: 0xffffff,
  colorFn: (c, { v }) => c.multiplyScalar(1 - tone * v),
});
/** fin cut into a root part (trim) and a tip part (accent) at station index `cut` of `n` */
function splitFin(st, side, n, cut, tone) {
  const L = lerpStations(st, n);
  return [finOf(L.slice(0, cut + 1), side, tone), finOf(L.slice(cut), side, tone)];
}

export function buildBarracuda({ makeProp, makeLamps, finishModel }) {
  const g = new THREE.Group();
  const silver = new THREE.MeshStandardMaterial({ color: 0xc4ccd4, roughness: 0.3, metalness: 0.4, vertexColors: true });
  const graphite = new THREE.MeshStandardMaterial({ color: 0x30363d, roughness: 0.4, metalness: 0.5, vertexColors: true });
  const red = new THREE.MeshStandardMaterial({ color: 0xff4a1a, roughness: 0.4, metalness: 0.15, vertexColors: true });
  const glass = new THREE.MeshStandardMaterial({ color: 0x9fe3ff, roughness: 0.05, metalness: 0.3, emissive: 0x2a7fa8, emissiveIntensity: 0.55, vertexColors: true });
  const steel = new THREE.MeshStandardMaterial({ color: 0x6f7a85, roughness: 0.4, metalness: 0.6, vertexColors: true });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xc9d2da, roughness: 0.3, metalness: 0.6 });

  const hs = surface(HULL, 64), js = surface(JAW, 24);
  const base = [], trim = [], acc = [], gl = [], st = [];

  // ---- hull (own mesh: decals are projected onto it) and lower jaw ----
  const hullGeo = loft(HULL, { rings: 64, sides: 32, back: 0xd6dade, belly: 0xffffff });
  const hullMesh = new THREE.Mesh(hullGeo, silver); g.add(hullMesh);
  base.push(loft(JAW, { rings: 24, sides: 20, back: 0xd6dade, belly: 0xffffff }));

  // ---- lateral stripe, dark flank bars ----
  for (const s of [-1, 1]) {
    const A = [], B = [];
    for (let i = 0; i <= 40; i++) {
      const z = 0.98 - (2.4 * i) / 40, k = Math.min(1, (0.98 - z) / 0.15, (z + 1.5) / 0.5), hw = Math.max(0.004, 0.022 * k) / Math.max(hs.half(z), 0.05);
      A.push([z, 14 * DEG + hw]); B.push([z, 14 * DEG - hw]);
    }
    acc.push(strip(hs, A, B, s, 0.006));
    for (let k = 0; k < 7; k++) {
      const z0 = 0.52 - k * 0.265, PA = [], PB = [];
      for (let j = 0; j <= 6; j++) {
        const u = j / 6, a = (30 + 36 * u) * DEG, zc = z0 - 0.15 * u, w = 0.028 * (0.55 + 0.45 * Math.sin(Math.PI * u));
        PA.push([zc + w, a]); PB.push([zc - w, a]);
      }
      trim.push(strip(hs, PA, PB, s, 0.005));
    }
  }

  // ---- eyes (viewports), bezels, gill covers, lamps ----
  const lampDefs = [];
  for (const s of [-1, 1]) {
    const ea = mirrorA(24 * DEG, s), e = hs.at(1.50, ea, -0.012);
    gl.push(blob([e.x, e.y, e.z], [0.062, 0.078, 0.078], 0xffffff, { w: 16, h: 10 }));
    const pupil = hs.at(1.50, ea, 0.052);
    trim.push(blob([pupil.x, pupil.y, pupil.z], [0.032, 0.04, 0.04], 0xffffff, { w: 10, h: 7 }));
    const nrm = hs.at(1.50, ea, 0).n;
    trim.push(place(new THREE.TorusGeometry(0.074, 0.013, 6, 18), V(e.x, e.y, e.z).addScaledVector(nrm, 0.03), qTo(V(0, 0, 1), nrm.clone().add(V(0, 0, 0.0)))));
    // gill cover: a curved ridge plus a thin second slit behind it
    for (const [zc, a0, a1, r] of [[1.13, 70, -52, 0.012], [1.04, 55, -35, 0.007]]) {
      const pts = [];
      for (let i = 0; i <= 14; i++) { const t = i / 14, a = (a0 + (a1 - a0) * t) * DEG, z = zc - 0.09 * Math.sin(Math.PI * t), p = hs.at(z, mirrorA(a, s), 0.003); pts.push([p.x, p.y, p.z, r * (0.7 + 0.3 * Math.sin(Math.PI * t))]); }
      trim.push(paintWhite(tube(pts, { segs: 14, sides: 5, color: 0xffffff })));
    }
    // headlight cheeks
    const la = mirrorA(-34 * DEG, s), lp = hs.at(1.32, la, -0.02), ln = hs.at(1.32, la, 0).n;
    lampDefs.push({ pos: V(lp.x, lp.y, lp.z), target: V(s * 1.0, -0.5, 10) });
    trim.push(place(new THREE.TorusGeometry(0.082, 0.014, 6, 18), V(lp.x, lp.y, lp.z).addScaledVector(ln, 0.036), qTo(V(0, 0, 1), ln)));
  }

  // ---- mouth: lip lines and teeth ----
  for (const s of [-1, 1]) {
    const lip = [];
    for (let z = 1.25; z <= 1.99; z += 0.1) { const p = hs.at(z, mirrorA(-44 * DEG, s), 0.004); lip.push([p.x, p.y, p.z, 0.008]); }
    trim.push(paintWhite(tube(lip, { segs: 8, sides: 5, color: 0xffffff })));
    for (let z = 1.30; z <= 1.97; z += 0.067) {
      const p = hs.at(z, mirrorA(-44 * DEG, s), -0.006), dir = V(-s * 0.12, -1, 0.1).normalize(), h = 0.048;
      st.push(place(new THREE.ConeGeometry(0.0115, h, 5, 1), V(p.x, p.y, p.z).addScaledVector(dir, h * 0.5), qTo(UPV, dir)));
    }
    for (let z = 1.42; z <= 2.02; z += 0.085) {
      const p = js.at(z, mirrorA(55 * DEG, s), -0.004), dir = V(s * 0.1, 1, 0.12).normalize(), h = 0.04;
      st.push(place(new THREE.ConeGeometry(0.01, h, 5, 1), V(p.x, p.y, p.z).addScaledVector(dir, h * 0.5), qTo(UPV, dir)));
    }
  }

  // ---- canopy (bubble over the cockpit), frame ribs, mast ----
  gl.push(blob([0, 0.37, 0.68], [0.19, 0.13, 0.38], 0xffffff, { w: 22, h: 12 }));
  const cy = 0.37, cz = 0.68;
  for (const dz of [-0.16, 0.12, 0.30]) {
    const k = Math.sqrt(Math.max(0, 1 - (dz / 0.38) ** 2)), pts = [];
    for (let i = 0; i <= 10; i++) { const a = (-85 + 170 * (i / 10)) * DEG; pts.push([0.19 * k * Math.sin(a) * 1.01, cy + 0.13 * k * Math.cos(a) * 1.04 + 0.003, cz + dz, 0.0085]); }
    trim.push(paintWhite(tube(pts, { segs: 10, sides: 5, color: 0xffffff })));
  }
  { const pts = []; for (let i = 0; i <= 10; i++) { const dz = -0.36 + 0.72 * (i / 10), k = Math.sqrt(Math.max(0, 1 - (dz / 0.38) ** 2)); pts.push([0, cy + 0.13 * k * 1.04 + 0.003, cz + dz, 0.0085]); }
    trim.push(paintWhite(tube(pts, { segs: 10, sides: 5, color: 0xffffff }))); }
  trim.push(paintWhite(tube([[0, 0.40, 0.2, 0.024], [0, 0.55, 0.195, 0.017], [0, 0.66, 0.19, 0.012]], { segs: 6, sides: 6, color: 0xffffff })));
  st.push(blob([0, 0.675, 0.19], [0.03, 0.03, 0.03], 0xffffff, { w: 10, h: 7 }));

  // ---- fins ----
  const T = (z) => Math.min(hs.top(z), hs.top(z - 0.2)) - 0.05;
  { // first dorsal: swept sail with an accent tip
    const r = T(-0.62), s0 = [
      { le: [0, r, 0.08], te: [0, r, -0.62], t: 0.06 }, { le: [0, r + 0.16, 0.0], te: [0, r + 0.16, -0.62], t: 0.045 },
      { le: [0, r + 0.34, -0.20], te: [0, r + 0.34, -0.62], t: 0.03 }, { le: [0, r + 0.47, -0.42], te: [0, r + 0.47, -0.60], t: 0.014 }];
    const [a, b] = splitFin(s0, [1, 0, 0], 9, 6, 0.1); trim.push(a); acc.push(b);
  }
  { // second dorsal and anal fin, set back
    const r = 0.14;
    trim.push(finOf([{ le: [0, r, -0.95], te: [0, r, -1.34], t: 0.04 }, { le: [0, r + 0.17, -1.05], te: [0, r + 0.17, -1.35], t: 0.028 }, { le: [0, r + 0.32, -1.22], te: [0, r + 0.32, -1.40], t: 0.012 }], [1, 0, 0]));
    const rb = -0.115;   // inside the belly
    const [a, b] = splitFin([{ le: [0, rb, -0.80], te: [0, rb, -1.32], t: 0.045 }, { le: [0, rb - 0.20, -0.92], te: [0, rb - 0.20, -1.34], t: 0.032 }, { le: [0, rb - 0.46, -1.16], te: [0, rb - 0.46, -1.42], t: 0.012 }], [1, 0, 0], 8, 5, 0.1);
    trim.push(a); acc.push(b);
  }
  { // ventral keel plate
    trim.push(finOf([{ le: [0, -0.30, 0.95], te: [0, -0.30, -0.65], t: 0.07 }, { le: [0, -0.40, 0.78], te: [0, -0.40, -0.50], t: 0.045 }, { le: [0, -0.49, 0.55], te: [0, -0.49, -0.30], t: 0.022 }], [1, 0, 0], 0.1, 10));
  }
  // pectoral hydroplanes and tail stabilisers (one side built, then mirrored)
  const pect = finOf([
    { le: [0.26, -0.20, 1.12], te: [0.26, -0.20, 0.70], t: 0.05 }, { le: [0.50, -0.22, 0.98], te: [0.50, -0.22, 0.58], t: 0.04 },
    { le: [0.78, -0.25, 0.74], te: [0.78, -0.25, 0.40], t: 0.028 }, { le: [1.00, -0.27, 0.45], te: [1.00, -0.27, 0.28], t: 0.016 }], [0, 1, 0], 0.15, 10);
  const stab = finOf([
    { le: [0.09, 0, -1.35], te: [0.09, 0, -1.72], t: 0.035 }, { le: [0.32, 0, -1.50], te: [0.32, 0, -1.78], t: 0.025 },
    { le: [0.55, 0, -1.66], te: [0.55, 0, -1.84], t: 0.013 }], [0, 1, 0], 0.15, 8);
  trim.push(pect, mirrorX(pect), stab, mirrorX(stab));

  // ---- tail: shrouded prop, stator vanes, forked caudal lobes ----
  const zDuct = -2.0;
  { const prof = resample([[0.325, -2.17], [0.340, -2.10], [0.345, -1.98], [0.342, -1.86], [0.325, -1.79], [0.305, -1.765], [0.285, -1.78],
      [0.282, -1.85], [0.274, -1.97], [0.282, -2.08], [0.296, -2.15], [0.310, -2.172], [0.325, -2.17]], 24);
    const lathe = new THREE.LatheGeometry(prof.map((p) => new THREE.Vector2(p[0], p[1])), 40);
    lathe.rotateX(Math.PI / 2); trim.push(paintWhite(lathe)); }
  for (let k = 0; k < 4; k++) {
    const v = finOf([{ le: [0, 0.05, -1.79], te: [0, 0.05, -1.88], t: 0.022 }, { le: [0, 0.30, -1.79], te: [0, 0.30, -1.86], t: 0.02 }], [1, 0, 0], 0, 4);
    v.rotateZ(k * Math.PI / 2); st.push(v);
  }
  for (const sy of [1, -1]) {
    const lobe = [
      { le: [0, 0.27 * sy, -1.80], te: [0, 0.27 * sy, -2.18], t: 0.05 }, { le: [0, 0.45 * sy, -1.90], te: [0, 0.45 * sy, -2.28], t: 0.04 },
      { le: [0, 0.65 * sy, -2.04], te: [0, 0.65 * sy, -2.37], t: 0.028 }, { le: [0, 0.86 * sy, -2.22], te: [0, 0.86 * sy, -2.43], t: 0.012 }];
    const [a, b] = splitFin(lobe, [1, 0, 0], 11, 6, 0.1); trim.push(a); acc.push(b);
  }

  // ---- merge per material ----
  const mk = (list, mat) => { if (!list.length) return null; const m = new THREE.Mesh(mergeGeometries(list.map(clean), false), mat); g.add(m); return m; };
  mk(base, silver); mk(trim, graphite); mk(acc, red); mk(gl, glass); mk(st, steel);

  const { prop, disc } = makeProp(g, { z: zDuct, hubR: 0.075, hubLen: 0.3, bladeLen: 0.22, bladeW: 0.1, blades: 5, discR: 0.27, steel, bladeMat });
  const rig = makeLamps(g, lampDefs);
  return finishModel(g, { prop, disc }, rig, -2.3, 1.25, { base: [silver], trim: [graphite], accent: [red], prop: [bladeMat] }, [
    { id: 'side', size: 0.27, up: [0, 1, 0], spots: [{ mesh: hullMesh, o: [3, -0.14, 0.2], d: [-1, 0, 0], flip: true }, { mesh: hullMesh, o: [-3, -0.14, 0.2], d: [1, 0, 0] }] },
  ]);
}

/** geometry attributes the merge needs: position, normal, color, indexed */
function clean(geo) {
  for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'color'].includes(k)) geo.deleteAttribute(k);
  if (!geo.index) { const n = geo.attributes.position.count, idx = new Uint32Array(n); for (let i = 0; i < n; i++) idx[i] = i; geo.setIndex(new THREE.BufferAttribute(idx, 1)); }
  return geo;
}
