/**
 * A small picture of the sub's forward view, rendered offscreen (JPEG ~640 px) for the mini games' record lists (hot pursuit, canyon run).
 */
import * as THREE from 'three';
import { sea } from '../sea.js';
import { mediumClip, airSpace } from '../fogpatch.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
let rt = null, snapCam = null;
const Q180 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI), EUL = new THREE.Euler(0, 0, 0, 'YXZ');

/** Renders what the sub sees ahead (its own hull hidden) and resolves a JPEG blob (null when the browser cannot encode it). */
export function captureView(game) {
  const { renderer, scene, sub, camera, bubbles, snow, shafts, surface, sky } = game;
  const asp = clamp(innerWidth / Math.max(1, innerHeight), 1, 2), w = 640, h = Math.round(w / asp);
  if (!rt || rt.width !== w || rt.height !== h) { rt?.dispose(); rt = new THREE.WebGLRenderTarget(w, h, { samples: 4, colorSpace: THREE.SRGBColorSpace }); }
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
  sky.setAir(air, sea.waterline(snapCam.position.x, snapCam.position.z) - snapCam.position.y); airSpace(false);
  renderer.setRenderTarget(rt); renderer.render(scene, snapCam); renderer.setRenderTarget(null);
  sky.setAir(game.camAir, sea.waterline(camera.position.x, camera.position.z) - camera.position.y); airSpace(true);
  for (const o of hidden) o.visible = true;
  bubbles.uScale.value = oldB; snow.u.uScale.value = oldS; pk.value = oldP;
  snow.u.uCam.value.copy(camera.position); shafts.u.uCam.value.copy(camera.position); surface.follow(camera.position);
  const buf = new Uint8Array(w * h * 4); renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const img = new ImageData(new Uint8ClampedArray(w * h * 4), w, h), row = w * 4;
  for (let y = 0; y < h; y++) img.data.set(buf.subarray((h - 1 - y) * row, (h - y) * row), y * row);   // GL rows are bottom-up
  cv.getContext('2d').putImageData(img, 0, 0);
  return new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.82));
}
