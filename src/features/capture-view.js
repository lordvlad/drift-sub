/**
 * A small picture of the sub's forward view, rendered offscreen (JPEG ~640 px) for the mini games' record lists (hot pursuit, canyon run).
 */
import * as THREE from 'three';
import { sea } from '../sea.js';
import { mediumClip } from '../fogpatch.js';
import { screenTarget } from '../gpu.js';
import { encode } from '../encoder.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
let rt = null, snapCam = null;
const Q180 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI), EUL = new THREE.Euler(0, 0, 0, 'YXZ');

/** Renders what the sub sees ahead (its own hull hidden) right now and resolves a JPEG blob (null when the browser cannot encode it). */
export async function captureView(game) {
  const { renderer, scene, sub, camera, bubbles, snow, shafts, surface, sky } = game;
  const asp = clamp(innerWidth / Math.max(1, innerHeight), 1, 2), w = 640, h = Math.round(w / asp);
  if (!rt || rt.width !== w || rt.height !== h) { rt?.dispose(); rt = screenTarget(renderer, w, h, { samples: 4 }); }
  snapCam ||= new THREE.PerspectiveCamera(58, 1, 0.1, 320);
  snapCam.aspect = w / h; snapCam.updateProjectionMatrix();
  snapCam.position.copy(sub.pos).addScaledVector(sub.fwd, 1.0); snapCam.position.y += 0.12;
  snapCam.quaternion.setFromEuler(EUL.set(-sub.pitch, sub.yaw, 0)).multiply(Q180); snapCam.updateMatrixWorld(true);
  const air = mediumClip(snapCam, snapCam.position.y > sea.waterline(snapCam.position.x, snapCam.position.z));   // the same clip planes as the game camera: the sky and the far air above the waves
  const hidden = []; game.subModel.group.traverse((o) => { if (o.isMesh && o.visible) { o.visible = false; hidden.push(o); } });
  const ps = (h * 0.5) / Math.tan(THREE.MathUtils.degToRad(snapCam.fov) / 2), oldB = bubbles.uScale.value, oldS = snow.u.uScale.value;
  const pk = game.plankton.u.uScale, oldP = pk.value;
  bubbles.uScale.value = ps; snow.u.uScale.value = ps; pk.value = ps;
  snow.u.uCam.value.copy(snapCam.position); shafts.u.uCam.value.copy(snapCam.position); surface.follow(snapCam.position);
  sky.setAir(air, sea.waterline(snapCam.position.x, snapCam.position.z) - snapCam.position.y);
  renderer.setRenderTarget(rt); renderer.render(scene, snapCam); renderer.setRenderTarget(null);
  sky.setAir(game.camAir, sea.waterline(camera.position.x, camera.position.z) - camera.position.y);
  for (const o of hidden) o.visible = true;
  bubbles.uScale.value = oldB; snow.u.uScale.value = oldS; pk.value = oldP;
  snow.u.uCam.value.copy(camera.position); shafts.u.uCam.value.copy(camera.position); surface.follow(camera.position);
  const buf = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h, new Uint8Array(w * h * 4));   // everything above ran in this frame; only the readback is awaited
  const px = new Uint8ClampedArray(w * h * 4), row = w * 4;
  for (let y = 0; y < h; y++) px.set(buf.subarray((h - 1 - y) * row, (h - y) * row), y * row);   // GL rows are bottom-up
  return (await encode({ px, w, h, out: [{ w, h, q: 0.82, as: 'blob' }] })).out[0];
}
