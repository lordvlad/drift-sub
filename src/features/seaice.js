/**
 * Sea ice floes (field: src/seaice.js, plate: models/iceberg.js floeGeometry): in the polar sea (`w.polar` > 0.5) a field of loose plates floats at the surface, two instanced draws (the small
 * plates, radius up to 12 m, 16 outline vertices; the medium floes and pans, 12-46 m, 32 vertices).
 *   - Instances are made (about 2 ms) when the camera has moved 20 m since the last build, for the plates within 165 m of the camera (a pan counts by its edge); a plate shrinks away between 120
 *     and 160 m, so the edge of the field never pops. Floes keep out of the icebergs (disc of the footprint) and off the shore (seabed above -1 m, a pan also at eight points of its rim).
 *   - They bob IN THE VERTEX SHADER with the same octave table as the water surface (`waves()` of src/sea.js WAVES_GLSL, driven by the Surface uniforms): the plate follows the height and
 *     the slope of the swell at its centre (a big one much less, `floeDamp`), no CPU per frame; the outline is `rimR` per plate (phases in aShape), the thickness `floeThick`. The animals on a
 *     plate and the collision use the same numbers on the CPU (`floePlane`, `floeEdge` of src/seaice.js). `game.ice.floesNear` lists the plates for them.
 *   - Collision: `FL.on` makes Sub.update run `floeCollide` (src/seaice.js): a sub can no longer slide through a plate or rise through it; impacts from 0.8 m/s hurt (hardness 0.55).
 *   - From below they are white-blue patches against the Snell window (the plates are opaque meshes at the waterline, the surface plane is drawn over them).
 * Debug: setting `surface.floes` (cover x, 0 = none), `__game.ice.floeStats()`.
 */
import * as THREE from 'three';
import { WAVES_GLSL } from '../sea.js';
import { bus } from '../bus.js';
import { climateAt } from '../climate.js';
import { floesIn, FL, FLOE_STRIDE, FLOE_UP, BIG_R, floeThick, floeCollide, HIT, ICE_MIN, ICE_K } from '../seaice.js';
import { EXTRA } from '../sub.js';
import { floeGeometry, patchIce } from '../models/iceberg.js';
import { registerSetting } from '../settings.js';
import { navSeed } from '../nav.js';

let ON = true;
registerSetting({ id: 'surface.floeDraw', group: 'Surface', label: 'Sea ice floes: draw them', type: 'bool', value: true, apply: (v) => { ON = v; } });

const RANGE = 165, MAXS = 1100, MAXB = 160, REBUILD = 20;
const CL = { w: {} };
let lastX = 1e9, lastZ = 1e9, force = true, G = null, layers = null;
const SCR = new Float64Array(FLOE_STRIDE * (MAXS + MAXB)), BG = [];

function floeMaterial(surface, big) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    patchIce(shader);
    for (const k of ['uTime', 'uAmp', 'uFreq', 'uSpeed', 'uGust']) shader.uniforms[k] = surface.u[k];
    shader.uniforms.uBig = { value: big ? 1 : 0 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aFloe;   // x, z, radius, yaw
attribute float aOff;   // height offset (m)
attribute vec4 aShape;  // thickness (m), outline phases a1 a2 a3
uniform float uBig;
${WAVES_GLSL}
float floeRim(float th, vec3 a) {   // the same expression as rimR() of src/seaice.js
  float r = 0.8 + 0.07 * sin(2.0 * th + a.x) + 0.06 * sin(3.0 * th + a.y) + 0.05 * sin(5.0 * th + a.z);
  return r + uBig * (0.04 * sin(7.0 * th + 2.3 * a.x) + 0.03 * sin(11.0 * th + 1.7 * a.y));
}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
{ float cy = cos(aFloe.w), sy = sin(aFloe.w); objectNormal = vec3(normal.x * cy + normal.z * sy, normal.y, -normal.x * sy + normal.z * cy); }`)
      .replace('vLY = position.y; vOP = position;', `float fT = aShape.x, fL = length(position.xz), fth = fL > 1e-4 ? atan(position.z, position.x) : 0.0;
vec2 pxz = position.xz * (fL > 1e-4 ? floeRim(fth, aShape.yzw) : 1.0);
vLY = position.y > 0.0 ? 1.0 : position.y * fT * 3.0; vOP = vec3(pxz.x * aFloe.z + aFloe.x, position.y * fT, pxz.y * aFloe.z + aFloe.y);
{ float dd = max(length(aFloe.xy - cameraPosition.xz) - aFloe.z * 0.9, 0.0), fk = 1.0 - smoothstep(120.0, 160.0, dd);
  float cy = cos(aFloe.w), sy = sin(aFloe.w), fe = max(aFloe.z - 6.0, 0.0), dmp = 1.0 / (1.0 + fe * fe * 0.01);
  vec2 lp = vec2(pxz.x * cy + pxz.y * sy, -pxz.x * sy + pxz.y * cy) * aFloe.z * fk;
  vec2 gr; float wh = waves(aFloe.xy, 4, gr);
  transformed = vec3(aFloe.x + lp.x, wh * dmp + aOff + 0.2 * dmp * dot(gr, lp) + position.y * fT, aFloe.y + lp.y); }`);
  };
  mat.customProgramCacheKey = () => 'floe' + (big ? 'B' : 'S');
  return mat;
}

function makeLayer(game, big, cap) {
  const geo = new THREE.InstancedBufferGeometry(), base = floeGeometry(big ? 32 : 16);
  geo.setAttribute('position', base.attributes.position); geo.setAttribute('normal', base.attributes.normal); geo.setAttribute('color', base.attributes.color); geo.setIndex(base.index);
  const aF = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4), aO = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1), aS = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
  for (const a of [aF, aO, aS]) a.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aFloe', aF); geo.setAttribute('aOff', aO); geo.setAttribute('aShape', aS); geo.instanceCount = 0;
  const mesh = new THREE.Mesh(geo, floeMaterial(game.surface, big)); mesh.frustumCulled = false; mesh.visible = false; game.scene.add(mesh);
  return { geo, mesh, aF, aO, aS, n: 0, cap, big };
}

/** rebuild the instance buffers around (cx, cz) */
function build(game, cx, cz) {
  const seed = navSeed(), n = floesIn(seed, cx, cz, RANGE + 6, SCR);
  FL.seed = seed;
  const S = layers[0], B = layers[1]; S.n = 0; B.n = 0;
  for (let i = 0; i < n; i++) {
    const o = i * FLOE_STRIDE, r = SCR[o + 2], L = r > BIG_R ? B : S;
    if (L.n >= L.cap) continue;
    if (Math.hypot(SCR[o] - cx, SCR[o + 1] - cz) - r * 0.9 > RANGE + 6) continue;
    const k = L.n++, af = L.aF.array, as = L.aS.array;
    af[k * 4] = SCR[o]; af[k * 4 + 1] = SCR[o + 1]; af[k * 4 + 2] = r; af[k * 4 + 3] = SCR[o + 3]; L.aO.array[k] = SCR[o + 4];
    as[k * 4] = floeThick(r); as[k * 4 + 1] = SCR[o + 5]; as[k * 4 + 2] = SCR[o + 6]; as[k * 4 + 3] = SCR[o + 7];
  }
  for (const L of layers) { L.geo.instanceCount = L.n; L.aF.needsUpdate = true; L.aO.needsUpdate = true; L.aS.needsUpdate = true; }
  lastX = cx; lastZ = cz; force = false;
}

const total = () => (layers ? layers[0].n + layers[1].n : 0);

export default {
  name: 'seaice',
  init(game) {
    G = game;
    layers = [makeLayer(game, false, MAXS), makeLayer(game, true, MAXB)];
    bus.on('setting', (id) => { if (id === 'surface.floes' || id === 'world.climate' || id === 'surface.icebergs') force = true; });
    const ice = game.ice, field = game.field;
    /** no plate in an iceberg's footprint or on the shore: the drawing, the animals and the collision all ask this */
    FL.exclude = (x, z, r) => {
      const bergs = ice.near(x, z, r + 90, BG);
      for (let k = 0; k < bergs.length; k++) { const b = bergs[k]; if (Math.hypot(x - b.f.x, z - b.f.z) < b.f.r * 1.06 + r + 16) return true; }
      if (field.heightAt(x, z) > -1) return true;
      if (r > 8) for (let k = 0; k < 8; k++) { const a = k * 0.7854; if (field.heightAt(x + Math.cos(a) * r * 0.8, z + Math.sin(a) * r * 0.8) > -1) return true; }
      return false;
    };
    FL.seed = navSeed(); FL.on = true;
    EXTRA.floes = { collide: floeCollide, hit: HIT, min: ICE_MIN, k: ICE_K };
    /**
     * Pushes FLOE_STRIDE numbers per plate (x, z, radius, yaw, height offset, outline phases a1 a2 a3, see src/seaice.js) of every plate whose disc reaches within r of (x, z) into `out`
     * (cleared first); the plates are the drawn ones (icebergs and the shore are kept clear). Not for the frame loop: it makes the cells again.
     */
    ice.floesNear = (x, z, r, out) => {
      out.length = 0;
      const n = floesIn(navSeed(), x, z, r, SCR);
      for (let i = 0; i < n * FLOE_STRIDE; i++) out.push(SCR[i]);
      return out;
    };
    ice.floeStats = () => ({ small: layers[0].n, big: layers[1].n, plates: total(), visible: layers[0].mesh.visible || layers[1].mesh.visible, up: FLOE_UP });
  },
  update(dt, game) {
    const cam = game.camera.position;
    FL.seed = navSeed();
    if (!ON) { for (const L of layers) L.mesh.visible = false; return; }
    climateAt(cam.x, cam.z, CL);
    if (CL.w.polar < 0.2) { for (const L of layers) { L.mesh.visible = false; L.n = 0; } force = true; return; }
    if (force || Math.hypot(cam.x - lastX, cam.z - lastZ) > REBUILD) build(game, cam.x, cam.z);
    for (const L of layers) L.mesh.visible = L.n > 0;
  },
};
