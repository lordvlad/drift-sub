import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loft, fin, tube, blob, resample } from './kit.js';

/**
 * Squid sub: a deep-sea research submersible built as a squid. Nose (+z) = the head with a ring of eight curling arms and two longer
 * feeding tentacles with clubs; two big eyes are the viewports; the mantle trails behind (-z) ending in diamond fins and the siphon,
 * which is the ducted propeller. White pressure-hull paint, orange fins / arms / stripes.
 * Helpers from subs.js are passed in (makeProp, makeLamps, finishModel) to avoid an import cycle.
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DZ = -0.1;   // whole model is built around z = 0 then shifted so the bounding box is centred like the old sub

/** position + normal + white colour only, so every part merges (kit parts carry vertex colours, three primitives do not) */
function plain(g) {
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const c = new Float32Array(g.attributes.position.count * 3).fill(1);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
/** kit tubes are wound inside-out (the creature materials are double-sided); these materials are not */
function outward(g) {
  const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  g.index.needsUpdate = true; g.computeVertexNormals(); return g;
}
function mergeAll(parts) { const g = mergeGeometries(parts.map((p) => plain(p.userData.kind === 'tube' ? outward(p) : p)), false); g.translate(0, 0, DZ); g.computeBoundingSphere(); return g; }

/** rotation whose +z axis points along dir */
const faceZ = (dir) => new THREE.Matrix4().lookAt(V(0, 0, 0), dir.clone().negate(), V(0, 1, 0));
/** ellipsoid with radii r (local x, y, z), local z along dir, centred at c */
function ell(c, r, dir, w = 12, h = 8) {
  const g = new THREE.SphereGeometry(1, w, h); g.scale(r[0], r[1], r[2]); g.applyMatrix4(faceZ(dir.clone().normalize())); g.translate(c.x, c.y, c.z); return g;
}
function ring(c, dir, R, tubeR, seg = 24, sides = 6) {
  const g = new THREE.TorusGeometry(R, tubeR, sides, seg); g.applyMatrix4(faceZ(dir.clone().normalize())); g.translate(c.x, c.y, c.z); return g;
}
/** closed elliptical band around the hull axis at z (tube radius r, half-buried in the skin) */
function loop(z, rx, ry, r, segs = 32, sides = 5) {
  const pos = [], idx = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2, co = Math.cos(a), si = Math.sin(a), nl = Math.hypot(co * ry, si * rx) || 1, nx = (co * ry) / nl, ny = (si * rx) / nl;
    for (let k = 0; k < sides; k++) {
      const b = (k / sides) * Math.PI * 2, cb = Math.cos(b) * r, sb = Math.sin(b) * r;
      pos.push(co * rx + nx * cb, si * ry + ny * cb, z + sb);
    }
  }
  for (let i = 0; i < segs; i++) for (let k = 0; k < sides; k++) {
    const a = i * sides + k, b = ((i + 1) % segs) * sides + k, c = i * sides + ((k + 1) % sides), d = ((i + 1) % segs) * sides + ((k + 1) % sides);
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

// hull sections, nose (head dome) first: [z, halfWidth, top, bottom]
const HULL = [
  [1.12, 0.04, 0.04, 0.04], [1.06, 0.17, 0.17, 0.17], [0.97, 0.27, 0.27, 0.27], [0.84, 0.33, 0.32, 0.32], [0.7, 0.31, 0.3, 0.3],
  [0.56, 0.4, 0.39, 0.39], [0.3, 0.48, 0.47, 0.47], [-0.05, 0.5, 0.49, 0.49], [-0.45, 0.46, 0.45, 0.45], [-0.85, 0.36, 0.35, 0.35],
  [-1.15, 0.25, 0.24, 0.24], [-1.34, 0.17, 0.17, 0.17], [-1.42, 0.14, 0.14, 0.14],
];
const PROFILE = resample(HULL.map((s) => [s[0], s[1], s[2]]), 200);
/** half-width and half-height of the hull at z */
function prof(z) {
  for (let i = 0; i < PROFILE.length - 1; i++) {
    const a = PROFILE[i], b = PROFILE[i + 1];
    if (a[0] >= z && b[0] <= z) { const t = (a[0] - z) / (a[0] - b[0] || 1); return { w: a[1] + (b[1] - a[1]) * t, h: a[2] + (b[2] - a[2]) * t }; }
  }
  return { w: 0.1, h: 0.1 };
}

/** one of the eight arms: beaded (segmented) tube that splays out of the head ring and curls at the tip */
function arm(theta, L, curl, twist, r0) {
  const rd = V(Math.cos(theta), Math.sin(theta), 0), tg = V(-Math.sin(theta), Math.cos(theta), 0), Z = V(0, 0, 1);
  const p = rd.clone().multiplyScalar(0.2); p.z = 0.95;
  const n = 20, ds = L / n, phi0 = 0.32, pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, bead = 1 + 0.2 * Math.cos(t * Math.PI * 2 * 7), r = r0 * (1 - 0.78 * Math.pow(t, 0.85)) * bead;
    pts.push([p.x, p.y, p.z, Math.max(0.008, r)]);
    const phi = phi0 + (curl - phi0) * Math.pow(t, 2.4), a = twist + Math.sign(twist) * 1.3 * t * t;   // the curl plane turns along the arm: a corkscrew tip
    const side = rd.clone().multiplyScalar(Math.cos(a)).addScaledVector(tg, Math.sin(a));
    const dir = Z.clone().multiplyScalar(Math.cos(phi)).addScaledVector(side, Math.sin(phi));
    p.addScaledVector(dir, ds);
  }
  return tube(pts, { segs: pts.length, sides: 6, color: 0xffffff });
}

export function buildSquid({ makeProp, makeLamps, finishModel }) {
  const g = new THREE.Group();
  const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, vertexColors: true, ...o });
  const white = mat(0xf1efe8, { roughness: 0.4, metalness: 0.1 });
  const orange = mat(0xff7a1a, { roughness: 0.45, metalness: 0.1 });
  const trim = mat(0x59636d, { roughness: 0.45, metalness: 0.5 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x9fe3ff, roughness: 0.05, metalness: 0.3, emissive: 0x2a7fa8, emissiveIntensity: 0.55 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x07121a, roughness: 0.2, metalness: 0.2 });
  const add = (geo, m) => { const o = new THREE.Mesh(geo, m); g.add(o); return o; };

  // --- pressure hull: head dome + neck + long mantle tapering to the siphon
  const hullGeo = loft(HULL.map((s) => [s[0], s[1], s[2], s[3], 0, 2]), { rings: 48, sides: 32, back: 0xffffff, belly: 0xd8d8d4 });
  hullGeo.translate(0, 0, DZ);
  const hull = add(hullGeo, white);

  // --- accent (orange): fins, arms, feeding tentacles, dorsal stripe, mantle bands
  const acc = [];
  for (const s of [1, -1]) {   // rhombic posterior fins, slightly cambered up
    const st = [
      { le: [0.2, 0.0, -0.3], te: [0.14, 0.0, -1.4], t: 0.1 },
      { le: [0.5, 0.03, -0.55], te: [0.4, 0.03, -1.36], t: 0.07 },
      { le: [0.8, 0.07, -0.82], te: [0.72, 0.07, -1.24], t: 0.05 },
      { le: [1.02, 0.12, -1.04], te: [1.0, 0.12, -1.14], t: 0.03 },
    ].map((q) => ({ le: [q.le[0] * s, q.le[1], q.le[2]], te: [q.te[0] * s, q.te[1], q.te[2]], t: q.t }));
    acc.push(fin(st, { side: [0, 1, 0], span: 12, chord: 12, color: 0xffffff }));
  }
  // eight arms: dorsal, dorso-lateral, ventro-lateral, ventral pairs
  for (let k = 0; k < 8; k++) {
    const theta = (k + 0.5) * (Math.PI / 4), up = Math.sin(theta);
    const L = 0.8 + 0.12 * Math.abs(Math.cos(theta)) + (up < 0 ? 0.06 : 0);
    const curl = 1.7 + 0.9 * ((k * 5) % 4) / 3, twist = (k % 2 ? -1 : 1) * (0.2 + 0.15 * (k % 3));
    acc.push(arm(theta, L, curl, twist, 0.088));
  }
  // two feeding tentacles with clubs (suckers on the club inner face)
  const suckers = [];
  for (const s of [1, -1]) {
    const pts = [[s * 0.07, -0.13, 0.94, 0.034], [s * 0.1, -0.16, 1.12, 0.026], [s * 0.15, -0.2, 1.34, 0.021], [s * 0.23, -0.21, 1.55, 0.02],
      [s * 0.31, -0.17, 1.72, 0.03], [s * 0.37, -0.12, 1.82, 0.06], [s * 0.41, -0.08, 1.9, 0.064], [s * 0.43, -0.05, 1.96, 0.04], [s * 0.43, -0.03, 1.99, 0.012]];
    acc.push(tube(pts, { segs: 26, sides: 6, color: 0xffffff }));
    for (const [z, x, y, rr] of [[1.78, 0.35, -0.13, 0.017], [1.84, 0.385, -0.1, 0.019], [1.9, 0.41, -0.07, 0.019], [1.95, 0.42, -0.05, 0.015]]) {
      suckers.push(blob([s * (x - 0.05), y - 0.04, z], [rr, rr, rr], 0xffffff, { w: 6, h: 4 }));
      suckers.push(blob([s * (x - 0.01), y - 0.045, z + 0.03], [rr * 0.85, rr * 0.85, rr * 0.85], 0xffffff, { w: 6, h: 4 }));
    }
  }
  // dorsal stripe (the pen / gladius line) along the mantle top
  { const pts = []; for (let i = 0; i <= 26; i++) { const z = 0.5 - (i / 26) * 1.88, p = prof(z); pts.push([0, p.h - 0.004, z, 0.026 * (1 - 0.6 * Math.pow(i / 26, 3))]); }
    acc.push(tube(pts, { segs: pts.length, sides: 6, color: 0xffffff })); }
  for (const z of [0.38, -0.24]) { const p = prof(z); acc.push(loop(z, p.w + 0.004, p.h + 0.004, 0.024)); }
  { const p = prof(0.12), hatch = new THREE.CylinderGeometry(0.12, 0.145, 0.07, 16); hatch.translate(0, p.h, 0.12); acc.push(hatch); }
  add(mergeAll(acc), orange);

  // --- ballast pods along the lower flanks (separate meshes: decal mount)
  const podSect = [[0.5, 0.02, 0.02, 0.02], [0.4, 0.09, 0.09, 0.09], [0.2, 0.13, 0.13, 0.13], [-0.25, 0.14, 0.14, 0.14], [-0.5, 0.1, 0.1, 0.1], [-0.64, 0.02, 0.02, 0.02]];
  const pods = [1, -1].map((s) => {
    const geo = loft(podSect.map((q) => [q[0], q[1], q[2], q[3], 0, 2]), { rings: 20, sides: 12, back: 0xffffff, belly: 0xffffff });
    geo.translate(s * 0.4, -0.3, 0); plain(geo); geo.translate(0, 0, DZ); geo.computeBoundingSphere();
    return add(geo, orange);
  });

  // --- trim (graphite): neck collar, arm-ring collar, eye bezels, lamp housings, hatch, siphon duct, stators, suckers
  const tr = [];
  { const p = prof(0.56); tr.push(loop(0.56, p.w + 0.006, p.h + 0.006, 0.04, 32, 5)); }
  { const p = prof(0.99); tr.push(loop(0.99, p.w + 0.004, p.h + 0.004, 0.032, 28, 5)); }
  { const p = prof(0.12), lug = new THREE.TorusGeometry(0.05, 0.013, 6, 12); lug.rotateY(Math.PI / 2); lug.translate(0, p.h + 0.08, 0.12); tr.push(lug); }
  const eyes = [], pupils = [];
  for (const s of [1, -1]) {
    const dir = V(s * 0.88, 0, 0.47).normalize(), c = V(s * 0.37, 0.02, 0.8);
    tr.push(ring(c.clone().addScaledVector(dir, 0.09), dir, 0.178, 0.028, 24, 6));
    eyes.push(ell(c, [0.2, 0.2, 0.2], dir, 18, 12));
    // horizontal squid pupil
    pupils.push(ell(c.clone().addScaledVector(dir, 0.188), [0.08, 0.032, 0.02], dir, 14, 6));
    // lamp housing on the brow
    const h = new THREE.CylinderGeometry(0.055, 0.075, 0.16, 16); h.rotateX(Math.PI / 2); h.translate(s * 0.3, 0.27, 0.6); tr.push(h);
  }
  tr.push(...suckers);
  // siphon / prop duct: thick-walled nozzle behind the mantle tip, four stators
  { const prof2 = [[0.255, -1.74], [0.235, -1.55], [0.2, -1.34], [0.17, -1.34], [0.17, -1.4], [0.225, -1.74]].map((q) => new THREE.Vector2(q[0], q[1]));
    prof2.push(prof2[0].clone());
    const duct = new THREE.LatheGeometry(prof2, 28); duct.rotateX(Math.PI / 2); tr.push(duct); }
  for (let i = 0; i < 4; i++) { const b = new THREE.BoxGeometry(0.2, 0.022, 0.07); b.translate(0.14, 0, 0); b.rotateZ((i / 4) * Math.PI * 2 + Math.PI / 4); b.translate(0, 0, -1.5); tr.push(b); }
  add(mergeAll(tr), trim);

  // --- eyes: glass domes + pupils
  add(mergeAll(eyes), glass);
  add(mergeAll(pupils), pupilMat);

  // --- propeller in the siphon
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xc9d2da, roughness: 0.3, metalness: 0.6 });
  const { prop, disc } = makeProp(g, { z: -1.6 + DZ, hubR: 0.05, hubLen: 0.16, bladeLen: 0.17, bladeW: 0.07, blades: 4, discR: 0.235, steel: trim, bladeMat });
  // headlights on the brow
  const rig = makeLamps(g, [-1, 1].map((s) => ({ pos: V(s * 0.3, 0.27, 0.69 + DZ), target: V(s * 0.9, -0.2, 10) })));

  return finishModel(g, { prop, disc }, rig, -1.78 + DZ, 1.3, { base: [white], trim: [trim], accent: [orange], prop: [bladeMat] }, [
    { id: 'side', size: 0.42, up: [0, 1, 0], spots: [{ mesh: hull, o: [3, 0.1, 0.05 + DZ], d: [-1, 0, 0], flip: true }, { mesh: hull, o: [-3, 0.1, 0.05 + DZ], d: [1, 0, 0] }] },
    { id: 'tank', size: 0.26, contrast: true, up: [0, 1, 0], spots: pods.map((t, i) => ({ mesh: t, o: [(i ? -1 : 1) * 3, -0.31, -0.05 + DZ], d: [(i ? 1 : -1), 0, 0], flip: !i })) },
  ]);
}
