import * as THREE from 'three';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { wetPatch } from './wet.js';

/**
 * Hull decals for the submarine models (cosmetic). A model declares its mount points; the wardrobe fills them with decal art.
 *
 * mount  = { id, size (m, nominal side of the printed square), up: [x,y,z] (direction of the art's top, in model space), contrast?: bool
 *            (the mount sits on an accent-coloured part: the art is inked with the hull colour instead), spots: [spot] }
 * spot   = { mesh (the surface to project onto), o: [x,y,z] ray origin outside the hull, d: [x,y,z] ray direction, flip?: bool
 *            (mirror the art so it faces the bow on both flanks) }
 * art    = { id, draw(ctx, S, colors), aspect? }  (src/features/decal-art.js; the art faces right and is upright)
 * model.setDecals({ [mountId]: { art, colors: { fg, bg, hi } } | null })  rebuilds every decal; installed by installDecals().
 */
const S = 256;
const texCache = new Map();   // art + colours -> canvas (shared); the materials are cached per model (each model has its own wet uniforms, src/wet.js)

function canvasFor(art, colors) {
  const key = art.id + '|' + colors.fg + '|' + colors.bg + '|' + colors.hi;
  let c = texCache.get(key);
  if (!c) {
    c = document.createElement('canvas'); c.width = c.height = S;
    const ctx = c.getContext('2d'); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    try { art.draw(ctx, S, colors); } catch (e) { console.warn('decal art failed', art.id, e); }
    texCache.set(key, c);
  }
  return { key, canvas: c };
}
/** one material per model + art + colours + mirrored */
function materialFor(art, colors, flip, matCache, wetU) {
  const { key, canvas } = canvasFor(art, colors), k = key + (flip ? '|f' : '');
  let m = matCache.get(k);
  if (!m) {
    const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
    if (flip) { map.wrapS = THREE.RepeatWrapping; map.repeat.x = -1; map.offset.x = 1; }
    m = new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, roughness: 0.42, metalness: 0.05 });
    if (wetU) wetPatch(m, wetU);
    matCache.set(k, m);
  }
  return m;
}

const ray = new THREE.Raycaster(), helper = new THREE.Object3D(), nm = new THREE.Matrix3();
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);

export function installDecals(model, mounts, root) {
  const group = model.group, matCache = new Map();
  model.mounts = mounts.map((m) => m.id);
  let built = [];
  model.setDecals = (cfg = {}) => {
    for (const mesh of built) { mesh.geometry.dispose(); root.remove(mesh); }
    built = [];
    if (!mounts.some((m) => cfg[m.id])) return;
    // DecalGeometry works in world space: build with the model at the origin, so the result is model-local, then restore the pose
    const pos = group.position.clone(), quat = group.quaternion.clone(), scl = group.scale.clone(), vis = root.visible;
    group.position.set(0, 0, 0); group.quaternion.identity(); group.scale.set(1, 1, 1); group.updateMatrixWorld(true);
    for (const m of mounts) {
      const d = cfg[m.id]; if (!d || !d.art) continue;
      const aspect = Math.min(1.4, Math.max(1, d.art.aspect || 1)), size = m.size * aspect;
      const colors = m.contrast ? { fg: d.colors.base || d.colors.fg, bg: d.colors.bg, hi: d.colors.hi } : d.colors;
      for (const sp of m.spots) {
        ray.set(V(sp.o), V(sp.d).normalize());
        const hit = ray.intersectObject(sp.mesh, false)[0]; if (!hit) continue;
        nm.getNormalMatrix(sp.mesh.matrixWorld);
        const n = hit.face.normal.clone().applyMatrix3(nm).normalize();
        helper.position.copy(hit.point); helper.up.copy(V(m.up)); helper.lookAt(hit.point.clone().add(n));
        const geo = new DecalGeometry(sp.mesh, hit.point, helper.rotation.clone(), new THREE.Vector3(size, size, size * 0.8 + 0.1));
        if (!geo.attributes.position.count) { geo.dispose(); continue; }
        const mesh = new THREE.Mesh(geo, materialFor(d.art, colors, !!sp.flip, matCache, model.wetU)); mesh.renderOrder = 2; mesh.userData.decal = true;
        root.add(mesh); built.push(mesh);
      }
    }
    group.position.copy(pos); group.quaternion.copy(quat); group.scale.copy(scl); group.updateMatrixWorld(true); root.visible = vis;
  };
}
