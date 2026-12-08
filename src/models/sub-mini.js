import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Mini sub: a small camera drone (~0.95 m long, ~1.4k triangles). Orange pill hull with a white belt, a dark camera dome in the nose, two ducted
 * thrusters on the flanks, a top mast with a blinking beacon, landing rails, two small lamps and a tail propeller. Nose points +z.
 * Same contract as the other sub models (see subs.js).
 */
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clean = (g) => { g.deleteAttribute('uv'); g.deleteAttribute('color'); return g; };
const placed = (g, m) => clean(g.applyMatrix4(m));

export function buildMini({ makeProp, makeLamps, finishModel }) {
  const g = new THREE.Group();
  const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.1, ...o });
  const hullMat = mat(0xff7a1a, { roughness: 0.4, metalness: 0.15 });
  const beltMat = mat(0xf4f7f8, { roughness: 0.5, metalness: 0.05 });
  const glassMat = mat(0x16394b, { roughness: 0.08, metalness: 0.5, emissive: 0x1f6f8f, emissiveIntensity: 0.6 });
  const steelMat = mat(0x6f7a85, { roughness: 0.4, metalness: 0.6 });
  const bladeMat = mat(0xc9d2da, { roughness: 0.3, metalness: 0.6 });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff3b2a });
  const P = { hull: [], belt: [], glass: [], steel: [] };
  const add = (k, geo, m) => P[k].push(m ? placed(geo, m) : clean(geo));
  const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);

  // ---- hull: a pill along z (lathe profile, radius over z), nose a little blunter than the tail
  const HL = 0.46, HR = 0.19;
  const prof = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12, z = -HL + 2 * HL * t, u = (z + 0.02) / (z > -0.02 ? HL + 0.02 : HL - 0.02);   // -1 tail .. 1 nose
    prof.push(new THREE.Vector2(Math.max(0.001, HR * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.6)), 1 / 2.6)), z));
  }
  const hullGeo = new THREE.LatheGeometry(prof, 16); hullGeo.rotateX(Math.PI / 2);   // lathe axis y -> z
  P.hull.push(clean(hullGeo));
  // belt: a thin torus around the hull
  add('belt', new THREE.TorusGeometry(HR * 0.99, 0.022, 5, 18), T(0, 0, -0.06));
  // camera dome: dark glass half-sphere in the nose with a steel rim
  { const dome = new THREE.SphereGeometry(0.105, 12, 7, 0, Math.PI * 2, 0, Math.PI / 2); dome.rotateX(Math.PI / 2); add('glass', dome, T(0, 0, HL - 0.2));
    add('steel', new THREE.TorusGeometry(0.108, 0.012, 4, 14), T(0, 0, HL - 0.2)); }
  // flank thruster ducts: a ring with a short pylon back to the hull
  for (const s of [1, -1]) {
    add('steel', new THREE.TorusGeometry(0.085, 0.017, 5, 12), new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(s * 0.3, 0.02, -0.08));
    add('hull', new THREE.CylinderGeometry(0.02, 0.02, 0.15, 6), new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(s * 0.235, 0.02, -0.08));
    add('steel', new THREE.CylinderGeometry(0.028, 0.028, 0.012, 8), new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(s * 0.3, 0.02, -0.08));
  }
  // mast with a beacon on top, and landing rails underneath
  add('steel', new THREE.CylinderGeometry(0.006, 0.01, 0.2, 5), T(0, HR + 0.07, -0.18));
  for (const s of [1, -1]) {
    add('steel', new THREE.CylinderGeometry(0.01, 0.01, 0.62, 6), new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(s * 0.11, -HR - 0.055, 0));
    for (const z of [0.15, -0.2]) add('steel', new THREE.CylinderGeometry(0.008, 0.008, 0.08, 5), T(s * 0.11, -HR - 0.01, z));
  }
  // tail ring around the propeller
  add('steel', new THREE.TorusGeometry(0.1, 0.014, 5, 14), T(0, 0, -HL - 0.03));
  for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 + 0.5; add('steel', new THREE.CylinderGeometry(0.006, 0.006, 0.09, 4), new THREE.Matrix4().makeRotationZ(a - Math.PI / 2).setPosition(Math.cos(a) * 0.05, Math.sin(a) * 0.05, -HL - 0.03)); }

  const merged = (k, m) => { const o = new THREE.Mesh(mergeGeometries(P[k], false), m); o.name = k; g.add(o); return o; };
  merged('hull', hullMat); merged('belt', beltMat); merged('glass', glassMat); merged('steel', steelMat);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), beaconMat); beacon.position.set(0, HR + 0.18, -0.18); g.add(beacon);

  const { prop, disc } = makeProp(g, { z: -HL - 0.03, hubR: 0.018, hubLen: 0.07, bladeLen: 0.085, bladeW: 0.03, blades: 3, discR: 0.1, steel: steelMat, bladeMat });
  const rig = makeLamps(g, [{ pos: V(0.1, -0.03, HL - 0.14), target: V(0.25, -0.1, 6) }, { pos: V(-0.1, -0.03, HL - 0.14), target: V(-0.25, -0.1, 6) }]);
  // small lamps: a shorter beam and a lighter spot than a full-size sub
  for (const b of rig.beams) b.scale.setScalar(0.45);
  for (const s of rig.spots) { s.distance = 28; s.angle = 0.6; }
  const model = finishModel(g, { prop, disc }, rig, -HL - 0.08, 0.25, { base: [hullMat], trim: [], accent: [beltMat], prop: [bladeMat] }, []);
  const setLamps = model.setLamps;
  model.setLamps = (level, red = false) => {
    setLamps(level); for (const s of rig.spots) s.intensity *= 0.55;
    if (red) {   // red-light filter (same look as equipment.js tintLamps on the big subs)
      for (const s of rig.spots) s.color.setHex(0xff2a18);
      rig.beamMat.color.setRGB(0.14 * level, 0.016 * level, 0.01 * level); rig.lampMat.color.setRGB(0.3 + 0.7 * level, 0.06 + 0.03 * level, 0.04);
    }
  };
  model.beacon = beaconMat;   // blinked by the controller (minisub.js)
  return model;
}
