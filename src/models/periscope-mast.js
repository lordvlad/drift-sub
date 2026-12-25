import * as THREE from 'three';

/**
 * The periscope's mast (equipment item `periscope`, src/periscope.js): a thin dark tube with a camera head, sunk into the top of a sub's hull and drawn only while it is out.
 * `attachMast(model, z)` adds it to a finished sub model (src/subs.js createSubModel; never the mini sub): the base sits on the hull's top at local z (found by a ray
 * straight down through the body meshes), the tube always stays vertical in the world (pitch and roll of the hull are cancelled), the head looks along the sub's heading.
 *
 *   model.setPeriscope(k, lift)   k 0..1 (eased by the caller), lift = mast length at k = 1 (m); hidden below k = 0.01
 *   model.periscope               { base, tip: world Vector3 (valid after setPeriscope), len }
 *
 * `setHidden(true)` (the viewfinder's own eye) hides the mast too: it would stand in the picture. Allocation free per frame; 3 meshes, one shared material pair.
 */
const tubeGeo = new THREE.CylinderGeometry(0.03, 0.036, 1, 8, 1, false); tubeGeo.translate(0, 0.5, 0);
const collarGeo = new THREE.CylinderGeometry(0.075, 0.095, 0.07, 10);
const headGeo = new THREE.BoxGeometry(0.15, 0.115, 0.24);
const lensGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.03, 12); lensGeo.rotateX(Math.PI / 2);
const capGeo = new THREE.CylinderGeometry(0.045, 0.03, 0.04, 8); capGeo.translate(0, 0.02, 0);

let mats = null;
function materials() {
  return (mats ||= {
    steel: new THREE.MeshStandardMaterial({ color: 0x4d5d6a, roughness: 0.4, metalness: 0.5 }),
    head: new THREE.MeshStandardMaterial({ color: 0x2c3a45, roughness: 0.5, metalness: 0.35 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x9fe3ff, roughness: 0.05, metalness: 0.3, emissive: 0x2a7fa8, emissiveIntensity: 0.55 }),
  });
}

const ray = new THREE.Raycaster(), DOWN = new THREE.Vector3(0, -1, 0), ORIGIN = new THREE.Vector3();

/** local y of the hull's top at (x = 0, z), or null when nothing is there */
function hullTop(g, meshes, z) {
  g.updateMatrixWorld(true);
  ray.set(ORIGIN.set(0, 20, z), DOWN); ray.far = 40;
  let top = null;
  for (const h of ray.intersectObjects(meshes, false)) { const y = 20 - h.distance; if (top === null || y > top) top = y; }
  return top;
}

export function attachMast(model, z) {
  const g = model.group, m = materials();
  const meshes = []; g.traverse((o) => { if (o.isMesh && o.visible) meshes.push(o); });
  const top = hullTop(g, meshes, z) ?? 0.5;
  const mast = new THREE.Group(); mast.position.set(0, top - 0.05, z); mast.rotation.order = 'ZXY';   // child of the model group only while the mast is out (code that measures the group, hull fitting and its tests, never sees it)
  const tube = new THREE.Mesh(tubeGeo, m.steel); mast.add(tube);
  const collar = new THREE.Mesh(collarGeo, m.steel); collar.position.y = 0.04; mast.add(collar);
  const head = new THREE.Group(); mast.add(head);
  const cap = new THREE.Mesh(capGeo, m.steel); head.add(cap);
  const box = new THREE.Mesh(headGeo, m.head); box.position.y = 0.095; head.add(box);
  const lens = new THREE.Mesh(lensGeo, m.glass); lens.position.set(0, 0.095, 0.135); head.add(lens);
  const base = new THREE.Vector3(), tip = new THREE.Vector3(), local = new THREE.Vector3(0, top - 0.05, z);
  const info = { base, tip, len: 0 };
  let k = 0, hidden = false;
  const show = () => { const on = k > 0.01 && !hidden; mast.visible = on; if (on !== (mast.parent === g)) { if (on) g.add(mast); else g.remove(mast); } };
  model.setPeriscope = (kk, lift) => {
    k = kk; show(); if (!mast.visible) { info.len = 0; return; }
    const len = Math.max(0.02, k * lift);
    tube.scale.y = len; head.position.y = len; info.len = len;
    mast.rotation.set(-g.rotation.x, 0, -g.rotation.z);   // g.rotation is YXZ: this leaves only the heading, the tube stands upright in the world
    base.copy(local).applyEuler(g.rotation).add(g.position); tip.copy(base); tip.y += len;
  };
  model.periscope = info;
  const setHidden = model.setHidden;
  model.setHidden = (h) => { setHidden(h); hidden = h; show(); };
  return model;
}
