import * as THREE from 'three';
import { buildMini } from './models/sub-mini.js';
import { installDecals } from './decals.js';
import { makeWetU, wetPatchAll } from './wet.js';
import { fitHull } from './hull.js';
import { buildSquid } from './models/sub-squid.js';
import { buildManta } from './models/sub-manta.js';
import { buildBarracuda } from './models/sub-barracuda.js';
import { buildLemon } from './models/sub-lemon.js';
import { attachMast } from './models/periscope-mast.js';
import { LAMP_MK1, lampRig } from './lamps.js';

/**
 * Submarine models. Contract for every type: createSubModel(type) returns
 * { group, prop, disc, setLamps(level 0..1), setHidden(bool), setPeriscope(k, lift) (periscope mast, not on the mini sub), propZ (local z of the propeller, for bubbles), radius (sphere of the buoyancy samples and surface effects, m), hull (collision capsule(s), hull.js; finishModel fits it) }.
 * Contract addition: model.setLampWide(bool) widens the headlight cones (Headlight Mk II, lamps.js); the mini sub never gets it.
 * Nose points +z; group.rotation.order = 'YXZ'.
 */
export const SUB_TYPES = ['lemon', 'manta', 'barracuda', 'squid'];

/** local z of each sub's periscope mast on the hull's top (models/periscope-mast.js; the mini sub has none) */
const MAST_Z = { lemon: 0.65, manta: 0.3, barracuda: 0.7, squid: 0.1 };   // ahead of the Lemon's conning tower, off the Barracuda's dorsal fin and the squid's mantle stripe
export function createSubModel(type = 'lemon') {
  let m;
  if (type === 'lemon') m = lemonModel();
  else if (type === 'manta') m = mantaModel();
  else if (type === 'barracuda') m = barracudaModel();
  else if (type === 'squid') m = squidModel();
  else throw new Error('unknown sub type ' + type);
  return attachMast(m, MAST_Z[type]);   // model.setPeriscope(k, lift) / model.periscope
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** spinning propeller group (hub + blades + additive blur disc) at local z */
function makeProp(g, { z, hubR = 0.06, hubLen = 0.2, bladeLen = 0.2, bladeW = 0.075, blades = 4, discR = 0.25, steel, bladeMat }) {
  const prop = new THREE.Group(); prop.position.z = z; g.add(prop);
  const hub = new THREE.Mesh(new THREE.ConeGeometry(hubR, hubLen, 10), steel);
  hub.rotation.x = -Math.PI / 2; hub.position.z = -hubLen * 0.3; prop.add(hub);
  const bladeGeo = new THREE.BoxGeometry(bladeLen, 0.012, bladeW);
  bladeGeo.translate(bladeLen / 2 + hubR * 0.4, 0, 0);
  for (let i = 0; i < blades; i++) {
    const holder = new THREE.Group(); holder.rotation.z = (i / blades) * Math.PI * 2;
    const b = new THREE.Mesh(bladeGeo, bladeMat); b.rotation.x = 0.55; holder.add(b); prop.add(holder);
  }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(discR, 20), new THREE.MeshBasicMaterial({ color: 0xcfeaff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  disc.position.z = -0.02; prop.add(disc);
  return { prop, disc };
}

/**
 * Twin headlights: lamp bulb, spot light and soft additive beam per side.
 * defs: [{ pos: Vector3, target: Vector3 }] (group-local). Returns { setLamps, beams, getHidden hooks }.
 */
function makeLamps(g, defs) {
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff6c8 });
  const beamGeo = new THREE.ConeGeometry(1.7, 14, 18, 1, true); beamGeo.rotateX(-Math.PI / 2); beamGeo.translate(0, 0, 7);
  { const p = beamGeo.attributes.position, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const t = p.getZ(i) / 14, f = Math.min(1, t / 0.12) * Math.pow(1 - t, 2.5); c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = f; }
    beamGeo.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
  const beamMat = new THREE.MeshBasicMaterial({ color: 0x000000, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const spots = [], beams = [];
  for (const d of defs) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), lampMat);
    lamp.position.copy(d.pos); g.add(lamp);
    const spot = new THREE.SpotLight(0xdff6ff, 0, LAMP_MK1.distance, LAMP_MK1.angle, LAMP_MK1.penumbra, 1.2);
    spot.position.copy(d.pos);
    const target = new THREE.Object3D(); target.position.copy(d.target);
    g.add(spot); g.add(target); spot.target = target; spots.push(spot);
    const beam = new THREE.Mesh(beamGeo, beamMat); beam.position.copy(d.pos);
    beam.quaternion.setFromUnitVectors(V(0, 0, 1), d.target.clone().sub(d.pos).normalize());
    beam.visible = false; g.add(beam); beams.push(beam);
  }
  return { spots, beams, lampMat, beamMat };
}

/**
 * common tail of every model: lamp control, first-person hiding, cosmetic paint and the contract object.
 * `paint` lists the materials each cosmetic slot recolours: { base, trim, accent, prop: [MeshStandardMaterial] }.
 * Contract addition: model.setPaint({ base, trim, accent, lamp, prop }) — each a colour (hex number / CSS string) or null/undefined
 * to restore that slot's built-in colour; lamp recolours the headlight bulbs, spot lights and beams. Purely cosmetic.
 */
const LAMP_DEFAULT = { spot: new THREE.Color(0xdff6ff), bulb: [1, 0.97, 0.8], beam: [0.07, 0.1, 0.12] };
function finishModel(g, { prop, disc }, rig, propZ, radius, paint = {}, mounts = [], hullCaps) {
  g.rotation.order = 'YXZ';
  let hidden = false, lampLevel = 0, tint = LAMP_DEFAULT, rigK = LAMP_MK1;
  /** level 0..1 */
  const setLamps = (level) => {
    lampLevel = level;
    for (const sp of rig.spots) { sp.intensity = rigK.intensity * level; sp.color.copy(tint.spot); }
    const k = 0.25 + 0.75 * level;
    rig.lampMat.color.setRGB(tint.bulb[0] * k, tint.bulb[1] * k, tint.bulb[2] * k);
    rig.beamMat.color.setRGB(tint.beam[0] * level, tint.beam[1] * level, tint.beam[2] * level); for (const b of rig.beams) b.visible = !hidden && level > 0.02;
  };
  /** Headlight Mk II (fleet item lamp2): the same lights with wider cones (lamps.js: spot angle, penumbra, range, peak; the beam meshes widen with them). Not for the mini sub. */
  const setLampWide = (wide) => {
    const r = lampRig(wide); if (r === rigK) return; rigK = r;
    for (const sp of rig.spots) { sp.angle = r.angle; sp.penumbra = r.penumbra; sp.distance = r.distance; }
    for (const b of rig.beams) b.scale.set(r.beamR, r.beamR, r.beamL);
    setLamps(lampLevel);
  };
  const bodyMeshes = []; g.traverse((o) => { if (o.isMesh && !rig.beams.includes(o)) bodyMeshes.push(o); });
  /** first-person (viewfinder): hide hull and beams, lights keep shining */
  const decalRoot = new THREE.Group(); g.add(decalRoot);   // hull decals (decals.js); hidden with the hull in first person
  const setHidden = (h) => { if (h === hidden) return; hidden = h; decalRoot.visible = !h; for (const m of bodyMeshes) m.visible = !h; for (const b of rig.beams) b.visible = !h && lampLevel > 0.02; };
  const orig = new Map(); for (const k of ['base', 'trim', 'accent', 'prop']) for (const m of paint[k] || []) orig.set(m, { c: m.color.clone(), metal: m.metalness });
  const setPaint = ({ base, trim, accent, lamp, prop: propC } = {}) => {
    for (const [k, c] of [['base', base], ['trim', trim], ['accent', accent], ['prop', propC]]) for (const m of paint[k] || []) {
      const o = orig.get(m);
      if (c == null) { m.color.copy(o.c); m.metalness = o.metal; } else { m.color.set(c); if (k !== 'prop') m.metalness = Math.min(o.metal, 0.2); }   // repainted metal reads as lacquer (no env map: pure metal looks black)
    }
    if (lamp == null) tint = LAMP_DEFAULT;
    else { const c = new THREE.Color(lamp), mx = Math.max(c.r, c.g, c.b, 1e-3); tint = { spot: c, bulb: [c.r / mx, c.g / mx, c.b / mx], beam: [c.r / mx * 0.11, c.g / mx * 0.11, c.b / mx * 0.11] }; }
    setLamps(lampLevel);
  };
  const wetU = makeWetU(); wetPatchAll(g, wetU);   // wet hull (src/wet.js): uWet / uWetY are driven by features/wake.js
  const model = { group: g, prop, disc, setLamps, setLampWide, setHidden, setPaint, propZ, radius, wetU, hull: fitHull(g, hullCaps) };   // radius: buoyancy and surface effects; hull: the collision capsule(s) (hull.js)
  installDecals(model, mounts, decalRoot);   // model.mounts (ids) + model.setDecals(cfg)
  return model;
}

/** Lemon: cheerful lemon-shaped bathysphere (src/models/sub-lemon.js): dimpled lemon hull with nipple ends, glass canopy nose, stem snorkel with leaves, leaf-shaped tail fins, leaf-bladed prop. ~2.5 m. */
function lemonModel() { return buildLemon({ makeLamps, finishModel }); }

/** the manta's collision capsules (model space): a body along its length and a wing across it; one capsule is either too thin for the wings or a metre too fat above and below them (tools/hull/fit.test.mjs) */
const MANTA_HULL = [[0, 0.02, -1.1, 0, 0.02, 0.8, 0.5], [-1, 0.02, 0.05, 1, 0.02, 0.05, 0.5]];
/** Manta: flat manta-ray glider (geometry in models/sub-manta.js): swept wing body, cephalic lips framing a bubble canopy, slender tail with a ducted prop. ~3 m span. */
function mantaModel() {
  const g = new THREE.Group();
  const teal = new THREE.MeshStandardMaterial({ color: 0x1b8ea0, roughness: 0.35, metalness: 0.2 });
  const deep = new THREE.MeshStandardMaterial({ color: 0x2678b5, roughness: 0.4, metalness: 0.25 });
  const orange = new THREE.MeshStandardMaterial({ color: 0xff8a3d, roughness: 0.45 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x9fe3ff, roughness: 0.05, metalness: 0.3, emissive: 0x2a7fa8, emissiveIntensity: 0.55 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x6f7a85, roughness: 0.4, metalness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x0e1a22, roughness: 0.6, metalness: 0.2 });
  const { meshes, trimMesh, lampDefs } = buildManta({ teal, deep, orange, glass, steel, dark });
  for (const m of meshes) g.add(m);
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xc9d2da, roughness: 0.3, metalness: 0.6 });
  const { prop, disc } = makeProp(g, { z: -1.44, hubR: 0.05, bladeLen: 0.17, bladeW: 0.07, blades: 3, discR: 0.22, steel, bladeMat });
  const rig = makeLamps(g, lampDefs);
  return finishModel(g, { prop, disc }, rig, -1.6, 1.15, { base: [teal], trim: [deep], accent: [orange], prop: [bladeMat] }, [
    { id: 'wing', size: 0.6, up: [0, 0, 1], spots: [-1, 1].map((s) => ({ mesh: trimMesh, o: [s * 0.98, 3, -0.05], d: [0, -1, 0] })) },
  ], MANTA_HULL);
}

/** Barracuda: long slim predator sub (src/models/sub-barracuda.js): pointed snout with underbite and teeth, eyes as viewports, lateral stripe, set-back fins, forked tail around the shrouded prop. ~4.5 m. */
function barracudaModel() { return buildBarracuda({ makeProp, makeLamps, finishModel }); }

/** Squid: a research sub built as a squid (src/models/sub-squid.js): eyes as viewports, eight curling arms + two feeding tentacles, rhombic fins, siphon prop duct. ~3.5 m. */
function squidModel() { return buildSquid({ makeProp, makeLamps, finishModel }); }

/** Mini sub (the equipment item, src/minisub.js): a small camera drone, same model contract as the submarines. ~0.95 m, radius 0.25 m. */
export function createMiniModel() { return buildMini({ makeProp, makeLamps, finishModel }); }
