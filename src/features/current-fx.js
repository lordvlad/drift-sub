/**
 * Currents you can see (the field is src/currents.js, `field.currents`):
 *   - marine snow and the glowing plankton drift with the water: `Snow.advect` moves the snow lattice by the flow at the hull every frame (the offset is folded into one box, the shader's mod()
 *     stays exact), plankton.js adds the same flow to its own drift, and bubbles are carried in effects.js. A hull that rests in a current sees the particles stream past; one that is carried
 *     along sees them hold still and only the seabed (and the streaks below) slide by.
 *   - flow streaks: ~160 thin, faint, camera-facing strips in a wrapped 160 x 50 x 160 m box around the camera, fixed in the sea floor's frame. Each lies along the local flow, its length and
 *     opacity grow with the flow speed (nothing outside a current: opacity follows the ribbon profile smoothly), and a pale dash runs along it with the water's speed, so a ribbon reads as lines
 *     of moving water. One instanced draw call; every frame re-samples the flow of 1/8 of the strips (~20 `field.currents.at` calls, ~30 microseconds), the shader does the rest. Hidden when
 *     no strip is visible, above the waterline and in the camera view (snapshots do not show them).
 * Debug: `__game.currentFx` = { streaks (the Mesh), visible (strips with opacity), update(dt), setOn(bool) }; setting 'currents.streaks' (x of the opacity, 0 = off).
 */
import * as THREE from 'three';
import { shared } from '../materials.js';
import { registerSetting } from '../settings.js';
import { rngFor } from '../rng.js';

const N = 160, BX = 160, BY = 50, STEP = 8;   // strips, box (m), a strip is re-sampled every STEP frames
let kOpacity = 1;
registerSetting({ id: 'currents.streaks', group: 'Currents', label: 'Flow streaks inside a current (x of the opacity, 0 = off)', type: 'number', min: 0, max: 3, step: 0.1, value: 1, apply: (v) => { kOpacity = v; } });
const mod = (a, b) => a - b * Math.floor(a / b);
const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };

let G = null, mesh = null, flowAttr = null, base = null, vis = null, o = { x: 0, y: 0, z: 0, speed: 0 }, frame = 0, nVis = 0, on = true;
const u = { uCam: { value: new THREE.Vector3() }, uTime: shared.uTime, uMed: { value: 1 }, uK: { value: 1 } };

function build(scene, seed) {
  const r = rngFor(seed, 'currentfx');
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, -.5, 0, .5, .5, 0, -.5, .5, 0], 3));
  base = new Float32Array(N * 4); vis = new Float32Array(N);
  for (let i = 0; i < N; i++) { base[i * 4] = r(); base[i * 4 + 1] = r(); base[i * 4 + 2] = r(); base[i * 4 + 3] = r(); }
  geo.setAttribute('aBase', new THREE.InstancedBufferAttribute(base, 4));
  flowAttr = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aFlow', flowAttr); geo.instanceCount = N;
  const mat = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `attribute vec4 aBase; attribute vec3 aFlow; uniform vec3 uCam; uniform float uMed, uK; varying vec2 vUv; varying float vA, vLen, vSp, vSeed;
      void main(){
        vec3 box = vec3(${BX}., ${BY}., ${BX}.);
        vec3 q = mod(aBase.xyz * box - uCam + box * .5, box) - box * .5;
        vec3 c = q + uCam; float sp = length(aFlow.xy);
        vec3 dir = sp > 1e-4 ? normalize(vec3(aFlow.x, 0., aFlow.y)) : vec3(1., 0., 0.);
        float d = length(q), len = 5. + 7. * clamp(sp / 2.5, 0., 1.);
        vec3 side = normalize(cross(dir, normalize(-q) + vec3(0., 1e-4, 0.)));
        vec3 w = c + dir * position.x * len + side * position.y * (.03 + d * .0026);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
        float edge = max(abs(q.x) / (box.x * .5), max(abs(q.z) / (box.z * .5), abs(q.y) / (box.y * .5)));
        vA = aFlow.z * (1. - smoothstep(.55, 1., edge)) * smoothstep(2., 8., d) * (1. - smoothstep(60., 95., d)) * uMed * uK;
        vUv = position.xy + .5; vLen = len; vSp = sp; vSeed = aBase.w;
      }`,
    fragmentShader: `uniform float uTime; varying vec2 vUv; varying float vA, vLen, vSp, vSeed;
      void main(){
        float across = smoothstep(0., .85, 1. - abs(vUv.y * 2. - 1.)), along = sin(vUv.x * 3.14159);
        float ph = fract(vUv.x * vLen / 7. - uTime * vSp / 7. + vSeed);   // pale dashes run downstream with the water
        float dash = smoothstep(0., .12, ph) * (1. - smoothstep(.3, .55, ph));
        float a = across * along * (.22 + .78 * dash) * vA * .5;
        gl_FragColor = vec4(.78, .95, 1., a);
        #include <colorspace_fragment>
      }`,
  });
  mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 2; scene.add(mesh);
}

/** re-sample the flow of the strips whose turn it is; returns how many strips have any opacity */
function sweep(cam) {
  const a = flowAttr.array;
  for (let i = frame % STEP; i < N; i += STEP) {
    const x = mod(base[i * 4] * BX - cam.x + BX / 2, BX) - BX / 2 + cam.x, y = mod(base[i * 4 + 1] * BY - cam.y + BY / 2, BY) - BY / 2 + cam.y, z = mod(base[i * 4 + 2] * BX - cam.z + BX / 2, BX) - BX / 2 + cam.z;
    G.field.currents.at(x, Math.min(y, -1), z, o);
    const v = o.speed > 0 ? sstep(0.05, 0.45, o.speed) : 0;
    if (v > 0 !== vis[i] > 0) nVis += v > 0 ? 1 : -1;
    vis[i] = v; a[i * 3] = o.x; a[i * 3 + 1] = o.z; a[i * 3 + 2] = v;
  }
  flowAttr.needsUpdate = true;
}

export default {
  name: 'current-fx',
  init(game) {
    G = game; if (!game.field.currents) return;
    build(game.scene, game.field.seed);
    game.currentFx = { get streaks() { return mesh; }, get visible() { return nVis; }, update: (dt) => this.update(dt), setOn(v) { on = v; } };
  },
  update(dt) {
    if (!G || !G.field.currents) return;
    const a = G.active, cam = G.camera;
    G.snow.advect(dt, a.flow.x, a.flow.z);
    if (!mesh) return;
    const show = on && kOpacity > 0 && !G.viewfinder && G.camWater > 0.5;
    if (!show) { mesh.visible = false; return; }
    frame++; sweep(cam.position);
    u.uCam.value.copy(cam.position); u.uMed.value = G.camWater; u.uK.value = kOpacity;
    mesh.visible = nVis > 0;
  },
};
