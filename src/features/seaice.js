/**
 * Sea ice floes (field: src/seaice.js, plate: models/iceberg.js floeGeometry): in the polar sea (`w.polar` > 0.5) a field of loose plates floats at the surface, one instanced draw.
 *   - Instances are made (about 1.5 ms) when the camera has moved 20 m since the last build, for the cells within 165 m of the camera; a plate shrinks away between 120 and 160 m, so the edge
 *     of the field never pops. Floes keep out of the icebergs (disc of the footprint) and off the shore (seabed above -1 m).
 *   - They bob IN THE VERTEX SHADER with the same octave table as the water surface (`waves()` of src/sea.js WAVES_GLSL, driven by the Surface uniforms): the plate follows the height and
 *     the slope of the swell at its centre, no CPU per frame. Animals on a plate stand at `sea.waterline(x, z) + FLOE_TOP + offset` (`game.ice.floesNear`).
 *   - From below they are white-blue patches against the Snell window (the plates are opaque meshes at the waterline, the surface plane is drawn over them); no collision: a floating sub
 *     slides through a plate and a diving sub passes under it.
 * Debug: setting `surface.floes` (cover x, 0 = none), `__game.ice.floeStats()`.
 */
import * as THREE from 'three';
import { sea, WAVES_GLSL } from '../sea.js';
import { bus } from '../bus.js';
import { climateAt } from '../climate.js';
import { floeCell, FLOE_CELL, FLOE_TOP, FLOE_DEPTH } from '../seaice.js';
import { floeGeometry, patchIce } from '../models/iceberg.js';
import { registerSetting } from '../settings.js';
import { navSeed } from '../nav.js';

let ON = true;
registerSetting({ id: 'surface.floeDraw', group: 'Surface', label: 'Sea ice floes: draw them', type: 'bool', value: true, apply: (v) => { ON = v; } });

const RANGE = 165, MAXF = 1100, REBUILD = 20;
const CL = { w: {} }, F = [0, 0, 0, 0, 0];
let mesh = null, geo = null, aF = null, aO = null, nF = 0, lastX = 1e9, lastZ = 1e9, force = true, G = null;

function floeMaterial(surface) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    patchIce(shader);
    for (const k of ['uTime', 'uAmp', 'uFreq', 'uSpeed', 'uGust']) shader.uniforms[k] = surface.u[k];
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aFloe;\nattribute float aOff;\n${WAVES_GLSL}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
{ float cy = cos(aFloe.w), sy = sin(aFloe.w); objectNormal = vec3(normal.x * cy + normal.z * sy, normal.y, -normal.x * sy + normal.z * cy); }`)
      .replace('vLY = position.y; vOP = position;', `vLY = position.y > 0.0 ? 1.0 : position.y * 3.0; vOP = position * vec3(aFloe.z, 1.0, aFloe.z) + vec3(aFloe.x, 0.0, aFloe.y);
{ float fk = 1.0 - smoothstep(120.0, 160.0, length(aFloe.xy - cameraPosition.xz));
  float cy = cos(aFloe.w), sy = sin(aFloe.w);
  vec2 lp = vec2(position.x * cy + position.z * sy, -position.x * sy + position.z * cy) * aFloe.z * fk;
  vec2 gr; float wh = waves(aFloe.xy, 4, gr);
  transformed = vec3(aFloe.x + lp.x, wh + aOff + 0.2 * dot(gr, lp) + position.y, aFloe.y + lp.y); }`);
  };
  mat.customProgramCacheKey = () => 'floe';
  return mat;
}

/** rebuild the instance buffers around (cx, cz) */
function build(game, cx, cz) {
  const n = Math.ceil(RANGE / FLOE_CELL) + 1, ix0 = Math.floor(cx / FLOE_CELL), iz0 = Math.floor(cz / FLOE_CELL), seed = navSeed(), field = game.field, af = aF.array, ao = aO.array;
  const bergs = game.ice ? game.ice.near(cx, cz, RANGE + 90, TMP) : TMP;
  let c = 0;
  for (let j = -n; j <= n && c < MAXF; j++) for (let i = -n; i <= n && c < MAXF; i++) {
    if (!floeCell(seed, ix0 + i, iz0 + j, F)) continue;
    const x = F[0], z = F[1], r = F[2];
    if ((x - cx) * (x - cx) + (z - cz) * (z - cz) > (RANGE + 6) * (RANGE + 6)) continue;
    let hit = false;
    for (let k = 0; k < bergs.length; k++) { const b = bergs[k]; if (Math.hypot(x - b.f.x, z - b.f.z) < b.f.r * 1.06 + r + 16) { hit = true; break; } }
    if (hit || field.heightAt(x, z) > -1) continue;
    const o = c * 4; af[o] = x; af[o + 1] = z; af[o + 2] = r; af[o + 3] = F[3]; ao[c] = F[4]; c++;
  }
  nF = c; geo.instanceCount = c; aF.needsUpdate = true; aO.needsUpdate = true;
  lastX = cx; lastZ = cz; force = false;
}
const TMP = [];

export default {
  name: 'seaice',
  init(game) {
    G = game;
    geo = new THREE.InstancedBufferGeometry(); const base = floeGeometry();
    geo.setAttribute('position', base.attributes.position); geo.setAttribute('normal', base.attributes.normal); geo.setAttribute('color', base.attributes.color); geo.setIndex(base.index);
    aF = new THREE.InstancedBufferAttribute(new Float32Array(MAXF * 4), 4); aF.setUsage(THREE.DynamicDrawUsage); aO = new THREE.InstancedBufferAttribute(new Float32Array(MAXF), 1); aO.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFloe', aF); geo.setAttribute('aOff', aO); geo.instanceCount = 0;
    mesh = new THREE.Mesh(geo, floeMaterial(game.surface)); mesh.frustumCulled = false; mesh.visible = false; game.scene.add(mesh);
    bus.on('setting', (id) => { if (id === 'surface.floes' || id === 'world.climate' || id === 'surface.icebergs') force = true; });
    const ice = game.ice;
    /**
     * Pushes [x, z, radius, standing height over the waterline (m)] of every plate within r of (x, z) into `out` (cleared first); the plate is the same as the drawn one
     * (ice bergs and the shore are kept clear). Not for the frame loop: it makes the cells again.
     */
    ice.floesNear = (x, z, r, out) => {
      out.length = 0;
      const n = Math.ceil(r / FLOE_CELL) + 1, ix0 = Math.floor(x / FLOE_CELL), iz0 = Math.floor(z / FLOE_CELL), bergs = ice.near(x, z, r + 90, []);
      for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
        if (!floeCell(navSeed(), ix0 + i, iz0 + j, F)) continue;
        const fx = F[0], fz = F[1], fr = F[2];
        if ((fx - x) * (fx - x) + (fz - z) * (fz - z) > r * r) continue;
        let hit = false;
        for (let k = 0; k < bergs.length; k++) { const b = bergs[k]; if (Math.hypot(fx - b.f.x, fz - b.f.z) < b.f.r * 1.06 + fr + 16) { hit = true; break; } }
        if (hit || game.field.heightAt(fx, fz) > -1) continue;
        out.push(fx, fz, fr, FLOE_TOP + F[4]);
      }
      return out;
    };
    ice.floeStats = () => ({ plates: nF, visible: !!mesh.visible, top: FLOE_TOP, depth: FLOE_DEPTH });
  },
  update(dt, game) {
    const cam = game.camera.position;
    if (!ON) { mesh.visible = false; return; }
    climateAt(cam.x, cam.z, CL);
    if (CL.w.polar < 0.2) { mesh.visible = false; nF = 0; force = true; return; }
    if (force || Math.hypot(cam.x - lastX, cam.z - lastZ) > REBUILD) build(game, cam.x, cam.z);
    mesh.visible = nF > 0;
  },
};
