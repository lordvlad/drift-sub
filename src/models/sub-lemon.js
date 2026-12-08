import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fin, tube, smooth, hash } from './kit.js';

/**
 * Lemon sub: a lemon-shaped bathysphere. Lemon-profile hull (ellipsoid with a nipple at each end, subtle peel dimples),
 * a glass canopy forming the front third of the lemon, a stem-like snorkel with a leaf pair on the conning tower,
 * leaf-shaped tail cross + dive planes, flank portholes and a leaf-bladed prop. Nose is +z.
 *
 * buildLemon({ makeLamps, finishModel }) returns the finished model (lamps + shared contract come from subs.js).
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;

// ---- hull profile ------------------------------------------------------------------------------------------------
const HL = 1.25;          // half length
const HR = 0.6;           // half width at the equator
const HY = 0.88;          // height / width
const NIP = 0.13;          // nipple radius
const ZC = 0.93;          // canopy collar: hull (painted) behind, glass canopy ahead
const smax = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; };
/** hull radius (x half-width) at z: lemon ellipsoid + filleted nipple at both ends */
function radiusAt(z) {
  const a = Math.min(1, Math.abs(z) / HL);
  const body = HR * Math.sqrt(Math.max(0, 1 - (a / 0.9) * (a / 0.9)));
  const nip = a < 0.8 ? NIP : NIP * Math.sqrt(Math.max(0, 1 - ((a - 0.8) / 0.2) * ((a - 0.8) / 0.2)));
  return smax(body, nip, 0.06);
}
/** surface point + frame at (z, angle th around the axis, 0 = +x flank, pi/2 = top) pushed `off` along the normal */
function hullFrame(z, th, off = 0) {
  const r = radiusAt(z), c = Math.cos(th), s = Math.sin(th), e = 0.01;
  const dr = (radiusAt(z + e) - radiusAt(z - e)) / (2 * e);
  const tt = V(-r * s, r * HY * c, 0), tz = V(dr * c, dr * HY * s, 1);
  const n = new THREE.Vector3().crossVectors(tt, tz).normalize();
  if (n.x * c + n.y * s < 0) n.negate();
  const p = V(r * c, r * HY * s, z).addScaledVector(n, off);
  return { p, n, t: tt.normalize() };
}
/** matrix placing local +z along the hull normal, local +x along the circumference */
function frameMatrix({ p, n, t }) {
  const x = t.clone().addScaledVector(n, -t.dot(n)).normalize(), y = new THREE.Vector3().crossVectors(n, x);
  return new THREE.Matrix4().makeBasis(x, y, n).setPosition(p);
}

// ---- geometry helpers --------------------------------------------------------------------------------------------
const clean = (g) => { g.deleteAttribute('uv'); g.deleteAttribute('color'); return g; };
const placed = (g, m) => clean(g.applyMatrix4(m));

/** rows x sides grid around an axis; `at(i, k)` -> [x, y, z]; apexA closes row 0 (reversed), apexB closes the last row */
function sweep(rows, sides, at, { apexA = null, apexB = null, colors = null } = {}) {
  const pos = [], idx = [], col = colors ? [] : null;
  for (let i = 0; i < rows; i++) for (let k = 0; k < sides; k++) { pos.push(...at(i, k)); if (col) col.push(...colors(i, k)); }
  for (let i = 0; i < rows - 1; i++) for (let k = 0; k < sides; k++) {
    const a = i * sides + k, b = i * sides + ((k + 1) % sides), c = a + sides, d = b + sides;
    idx.push(a, b, c, b, d, c);
  }
  const cap = (apex, ring, front) => {
    const ap = pos.length / 3; pos.push(...apex); if (col) col.push(col[ring * sides * 3], col[ring * sides * 3 + 1], col[ring * sides * 3 + 2]);
    for (let k = 0; k < sides; k++) { const a = ring * sides + k, b = ring * sides + ((k + 1) % sides); front ? idx.push(a, b, ap) : idx.push(ap, b, a); }
  };
  if (apexA) cap(apexA, 0, false);
  if (apexB) cap(apexB, rows - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (col) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** nearest peel dimple strength (0..1) at (z, th): staggered lattice, jittered, ~0.19 m pitch */
const DZ = 0.19, NC = 19, SIG = 0.062;
function dimple(z, th) {
  let best = 0;
  const j0 = Math.round(z / DZ), step = TAU / NC;
  for (let j = j0 - 1; j <= j0 + 1; j++) {
    const stag = (j & 1) * 0.5, k0 = Math.round(th / step - stag);
    for (let k = k0 - 1; k <= k0 + 1; k++) {
      const jz = hash(j, k) - 0.5, jt = hash(k + 7, j + 3) - 0.5, sz = SIG * (0.8 + 0.5 * hash(j + 11, k + 5));
      const zc = (j + jz * 0.35) * DZ, tc = (k + stag + jt * 0.35) * step;
      let dt = th - tc; dt -= Math.round(dt / TAU) * TAU;
      const r = Math.max(0.2, radiusAt(zc)), dd = ((z - zc) ** 2 + (dt * r) ** 2) / (sz * sz);
      if (dd < 9) best = Math.max(best, Math.exp(-dd));
    }
  }
  return best;
}

/** raised band around the hull (belt stripe, canopy collar): rounded section, sunk into the hull at both edges */
function band(zc, half, lift, sides = 48, rows = 6) {
  return clean(sweep(rows, sides, (i, k) => {
    const z = zc + ((i / (rows - 1)) * 2 - 1) * half, q = (z - zc) / half;
    const f = hullFrame(z, (k / sides) * TAU, -0.006 + (lift + 0.006) * Math.sqrt(Math.max(0, 1 - q * q)));
    return [f.p.x, f.p.y, f.p.z];
  }));
}

/**
 * Leaf: local +x = span (root at 0), +z = chord (leading edge), y = thickness. Pointed-oval planform with a stout midrib.
 */
function leaf(L, W, { thick = 0.03, sweepBack = 0.0, curl = 0, rootW = 0.3, rib = true, span = 9, chord = 8 } = {}) {
  const S = [0, 0.1, 0.25, 0.45, 0.65, 0.82, 0.95, 1], st = [], rp = [];
  for (const s of S) {
    const w = Math.max(0.004, W * (rootW * (1 - s) * (1 - s) + Math.sin(Math.PI * Math.pow(s, 0.8)))), zc = -sweepBack * s * s, y = curl * s * s;
    st.push({ le: [s * L, y, zc + w], te: [s * L, y, zc - w], t: thick * (1 - 0.45 * s) });
    if (s < 0.97) rp.push([s * L, y, zc, thick * (0.62 - 0.45 * s) + 0.002]);
  }
  const parts = [fin(st, { side: [0, 1, 0], span, chord })];
  if (rib) parts.push(tube(rp, { segs: 8, sides: 5 }));
  return clean(mergeGeometries(parts.map(clean), false));
}
/** matrix: leaf span along d, thickness along the hint's perpendicular, root at p */
function leafMatrix(p, d, up = V(0, 1, 0)) {
  const x = d.clone().normalize(), y = up.clone().addScaledVector(x, -up.dot(x)).normalize(), z = new THREE.Vector3().crossVectors(x, y);
  if (z.z < 0) { y.negate(); z.negate(); }   // leading edge always faces the bow
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(p);
}

export function buildLemon({ makeLamps, finishModel }) {
  const g = new THREE.Group();
  const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.1, ...o });
  const hullMat = mat(0xffcc1a, { roughness: 0.38, metalness: 0.15, vertexColors: true });
  const towerMat = mat(0xffcc1a, { roughness: 0.38, metalness: 0.15 });
  const trimMat = mat(0xe0a000, { roughness: 0.5, metalness: 0.2 });
  const accentMat = mat(0xd8432a, { roughness: 0.5, metalness: 0 });
  const glassMat = mat(0x9fe3ff, { roughness: 0.05, metalness: 0.3, emissive: 0x2a7fa8, emissiveIntensity: 0.55 });
  const steelMat = mat(0x6f7a85, { roughness: 0.4, metalness: 0.6 });
  const leafMat = mat(0x5aa030, { roughness: 0.6, metalness: 0 });
  const bladeMat = mat(0xc9d2da, { roughness: 0.3, metalness: 0.6 });
  const P = { trim: [], accent: [], glass: [], steel: [], leaf: [] };
  const add = (k, geo, m) => { P[k].push(m ? placed(geo, m) : clean(geo)); };
  const mesh = (geo, m) => { const o = new THREE.Mesh(geo, m); g.add(o); return o; };

  // ---- hull: dimpled lemon, tail apex to the canopy collar
  const HULL_ROWS = 44, HULL_SIDES = 54, zA = -HL + 0.004;
  const portHoles = [];   // [z, th] of the flank portholes (dimples fade out around them)
  const PORTS = [[0.2, 0], [-0.5, 0]];
  for (const [z] of PORTS) { portHoles.push([z, 0], [z, Math.PI]); }
  const zOf = (i) => { const t = i / (HULL_ROWS - 1), w = 0.65 * t + 0.35 * t * t * (3 - 2 * t); return zA + (ZC - zA) * w; };
  const hullGeo = sweep(HULL_ROWS, HULL_SIDES, (i, k) => {
    const z = zOf(i), th = (k / HULL_SIDES) * TAU, r = radiusAt(z);
    const d = dimpleAt(z, th, r);
    const rr = r - 0.011 * d, c = Math.cos(th), s = Math.sin(th);
    return [rr * c, rr * HY * s, z];
  }, {
    apexA: [0, 0, -HL],
    colors: (i, k) => { const z = zOf(i), th = (k / HULL_SIDES) * TAU, v = 1 - 0.09 * dimpleAt(z, th, radiusAt(z)); return [v, v, v]; },
  });
  function dimpleAt(z, th, r) {
    // no pits on the nipples, around the belt, the collar and the portholes
    let m = smooth(0.14, 0.4, r) * smooth(0.07, 0.13, Math.abs(z + 0.3)) * smooth(0.04, 0.1, ZC - z);
    for (const [pz, pt] of portHoles) { let dt = th - pt; dt -= Math.round(dt / TAU) * TAU; m *= smooth(0.12, 0.22, Math.hypot(z - pz, dt * r)); }
    return m > 0.001 ? dimple(z, th) * m : 0;
  }
  const hull = mesh(hullGeo, hullMat);

  // ---- glass canopy: the front third of the lemon, nipple included
  const CAN_ROWS = 12, CAN_SIDES = 40;
  mesh(clean(sweep(CAN_ROWS, CAN_SIDES, (i, k) => {
    const t = i / (CAN_ROWS - 1), z = ZC - 0.02 + (HL - 0.004 - (ZC - 0.02)) * (0.7 * t + 0.3 * t * t), th = (k / CAN_SIDES) * TAU, r = radiusAt(z) + 0.004;
    return [r * Math.cos(th), r * HY * Math.sin(th), z];
  }, { apexB: [0, 0, HL + 0.002] })), glassMat);
  // canopy ribs + nose button
  for (const th of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
    const pts = []; for (let i = 0; i <= 8; i++) { const z = ZC + ((HL - 0.09 - ZC) * i) / 8, f = hullFrame(z, th, 0.012); pts.push([f.p.x, f.p.y, f.p.z, 0.014]); }
    P.steel.push(clean(tube(pts, { segs: 9, sides: 5 })));
  }
  add('steel', new THREE.SphereGeometry(0.052, 10, 7), new THREE.Matrix4().makeTranslation(0, 0, HL - 0.01));

  // ---- belt stripe (accent) + canopy collar
  add('accent', band(-0.3, 0.05, 0.02));
  add('accent', band(ZC, 0.04, 0.026));

  // ---- portholes (flanks): steel rim + bolts + glass dome
  for (const [pz] of PORTS) for (const side of [1, -1]) {
    const th = side > 0 ? 0.0 + asinSafe(0.08 / (radiusAt(pz) * HY)) : Math.PI - asinSafe(0.08 / (radiusAt(pz) * HY));
    const f = frameMatrix(hullFrame(pz, th, 0.004));
    add('steel', new THREE.TorusGeometry(0.118, 0.022, 5, 18), f);
    for (let b = 0; b < 5; b++) {
      const a = (b / 5) * TAU + 0.3, bm = new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(Math.cos(a) * 0.15, Math.sin(a) * 0.15, 0.012);
      add('steel', new THREE.CylinderGeometry(0.014, 0.017, 0.022, 5, 1), new THREE.Matrix4().multiplyMatrices(f, bm));
    }
    const dome = new THREE.SphereGeometry(1, 16, 5, 0, TAU, 0, Math.PI / 2); dome.rotateX(Math.PI / 2); dome.scale(0.108, 0.108, 0.06);
    add('glass', dome, f);
  }
  function asinSafe(v) { return Math.asin(Math.max(-1, Math.min(1, v))); }

  // ---- belly sonar dome
  { const d = new THREE.SphereGeometry(0.1, 12, 6, 0, TAU, 0, Math.PI / 2); d.scale(1, 0.55, 1.5);
    add('steel', d, new THREE.Matrix4().makeRotationX(Math.PI).setPosition(0, -HR * HY + 0.015, 0.25)); }

  // ---- conning tower: calyx-like button with a stem, a leaf pair and a snorkel/periscope head
  const TZ = -0.05, TY = -0.07;
  {
    const prof = [[0.27, 0.34], [0.265, 0.46], [0.235, 0.53], [0.2, 0.6], [0.185, 0.67], [0.19, 0.71], [0.12, 0.715], [0, 0.715]].map(([r, y]) => new THREE.Vector2(r, y));
    const tg = clean(new THREE.LatheGeometry(prof, 24)); tg.translate(0, TY, TZ);
    mesh(tg, towerMat).name = 'tower';
    const cap = [[0.19, 0.69], [0.22, 0.715], [0.22, 0.755], [0.19, 0.79], [0.12, 0.81], [0.05, 0.82], [0, 0.82]].map(([r, y]) => new THREE.Vector2(r, y));
    const cg = clean(new THREE.LatheGeometry(cap, 24)); cg.translate(0, TY, TZ);
    P.trim.push(cg);
    // stem
    const stem = [[0, 0.78 + TY, TZ, 0.062], [0, 0.93 + TY, TZ - 0.01, 0.05], [0, 1.06 + TY, TZ + 0.015, 0.042], [0, 1.15 + TY, TZ + 0.08, 0.04], [0, 1.19 + TY, TZ + 0.17, 0.04]];
    P.leaf.push(clean(tube(stem, { segs: 14, sides: 8 })));
    // periscope head on the stem tip
    const barrel = new THREE.CylinderGeometry(0.058, 0.058, 0.2, 12); barrel.rotateX(Math.PI / 2);
    add('steel', barrel, new THREE.Matrix4().makeTranslation(0, 1.2 + TY, TZ + 0.27));
    const lens = new THREE.SphereGeometry(0.05, 10, 5, 0, TAU, 0, Math.PI / 2); lens.rotateX(Math.PI / 2);
    add('glass', lens, new THREE.Matrix4().makeTranslation(0, 1.2 + TY, TZ + 0.37));
    // leaf pair
    for (const s of [1, -1]) {
      add('leaf', leaf(0.44, 0.125, { thick: 0.016, sweepBack: 0.12, curl: 0.06, rootW: 0.15, span: 9, chord: 8 }), leafMatrix(V(s * 0.03, 0.9 + TY, TZ - 0.02), V(s * 0.78, 0.46, -0.42), V(0, 1, 0)));
    }
  }

  // ---- tail: leaf cross, motor pod, shroud ring, struts
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4, d = V(Math.cos(a), Math.sin(a), 0), y = V(-Math.sin(a), Math.cos(a), 0);
    const m = new THREE.Matrix4().makeBasis(d, y, V(0, 0, 1)).setPosition(d.x * 0.1, d.y * 0.1, -0.98);
    add('trim', leaf(0.5, 0.14, { thick: 0.04, sweepBack: 0.2, curl: 0.05, rootW: 0.45, span: 8, chord: 6 }), m);
  }
  // flank dive planes: small leaves low on the shoulders, angled down
  for (const s of [1, -1]) {
    const f = hullFrame(0.08, s > 0 ? -0.95 : Math.PI + 0.95, -0.02), d = V(s * 0.9, -0.44, 0.0);
    add('trim', leaf(0.36, 0.085, { thick: 0.026, sweepBack: 0.1, curl: -0.02, rootW: 0.5, span: 7, chord: 6 }), leafMatrix(f.p, d));
  }
  {
    // motor pod behind the rear nipple
    // (radius, z) profile, lathed about y then turned onto the z axis
    const prof = [[0.0, -1.12], [0.115, -1.13], [0.105, -1.25], [0.09, -1.4], [0.095, -1.5], [0.075, -1.54], [0.0, -1.55]].map(([r, z]) => new THREE.Vector2(r, z));
    const pod = clean(new THREE.LatheGeometry(prof, 14)); pod.rotateX(Math.PI / 2);
    P.steel.push(pod);
    const shroud = new THREE.TorusGeometry(0.275, 0.032, 6, 24);
    add('steel', shroud, new THREE.Matrix4().makeTranslation(0, 0, -1.58));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4, r0 = 0.07, r1 = 0.275, len = r1 - r0, st = new THREE.CylinderGeometry(0.014, 0.017, len, 5);
      const m = new THREE.Matrix4().makeRotationZ(a - Math.PI / 2).setPosition(Math.cos(a) * (r0 + r1) / 2, Math.sin(a) * (r0 + r1) / 2, -1.52);
      add('steel', st, m);
    }
  }

  // ---- lamps: steel cups on the lower shoulders just behind the collar
  const lamps = [];
  for (const s of [1, -1]) {
    const f = hullFrame(0.8, s > 0 ? -0.62 : Math.PI + 0.62, 0.0);
    const cup = new THREE.CylinderGeometry(0.075, 0.085, 0.13, 12); cup.rotateX(Math.PI / 2);
    add('steel', cup, new THREE.Matrix4().makeTranslation(f.p.x + f.n.x * 0.02, f.p.y + f.n.y * 0.02, f.p.z + 0.04));
    lamps.push({ pos: V(f.p.x + f.n.x * 0.02, f.p.y + f.n.y * 0.02, f.p.z + 0.11), target: V(s * 0.9, -0.5, 9) });
  }

  // ---- merge static parts per material
  const merged = (k, m) => { const o = mesh(mergeGeometries(P[k], false), m); o.name = k; return o; };
  merged('trim', trimMat); merged('accent', accentMat); merged('steel', steelMat); merged('glass', glassMat); merged('leaf', leafMat);
  const tower = g.children.find((o) => o.name === 'tower');

  // ---- prop: spinner + five leaf blades (one merged mesh), blur disc
  const prop = new THREE.Group(); prop.position.z = -1.6; g.add(prop);
  {
    const parts = [];
    const sp = new THREE.ConeGeometry(0.062, 0.2, 12); sp.rotateX(-Math.PI / 2); sp.translate(0, 0, -0.06); parts.push(clean(sp));
    const NB = 5;
    for (let i = 0; i < NB; i++) {
      const b = fin([
        { le: [0.03, 0.012, 0.035], te: [0.03, -0.012, -0.03], t: 0.016 },
        { le: [0.09, 0.02, 0.075], te: [0.09, -0.02, -0.05], t: 0.012 },
        { le: [0.16, 0.022, 0.07], te: [0.16, -0.022, -0.04], t: 0.01 },
        { le: [0.215, 0.018, 0.02], te: [0.215, -0.018, -0.012], t: 0.006 },
        { le: [0.24, 0.012, 0.004], te: [0.24, -0.012, -0.004], t: 0.002 },
      ], { side: [0, 1, 0], span: 7, chord: 5 });
      parts.push(placed(b, new THREE.Matrix4().makeRotationZ((i / NB) * TAU)));
    }
    const pm = new THREE.Mesh(mergeGeometries(parts, false), bladeMat); prop.add(pm);
  }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.25, 20), new THREE.MeshBasicMaterial({ color: 0xcfeaff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  disc.position.z = -0.02; prop.add(disc);

  const both = (id, size, up, m, o, extra = {}) => ({ id, size, up, ...extra, spots: [{ mesh: m, o: [o[0], o[1], o[2]], d: [-1, 0, 0], flip: true }, { mesh: m, o: [-o[0], o[1], o[2]], d: [1, 0, 0] }] });
  const rig = makeLamps(g, lamps);
  return finishModel(g, { prop, disc }, rig, -1.78, 0.9, { base: [hullMat, towerMat], trim: [trimMat], accent: [accentMat], prop: [bladeMat] }, [
    { id: 'top', size: 0.5, up: [0, 0, 1], spots: [{ mesh: hull, o: [0, 3, -0.7], d: [0, -1, 0] }] },
    both('side', 0.38, [0, 1, 0], hull, [3, 0.08, 0.62]),
    both('tower', 0.2, [0, 1, 0], tower, [3, 0.55 + TY * 0.5, TZ]),
  ]);
}
