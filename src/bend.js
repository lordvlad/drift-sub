import * as THREE from 'three';
import { shared } from './materials.js';

/**
 * Per-instance body bend for instanced animals (pods, schools, deep-sea groups): the instanced twin of Big.bendBody in fauna.js.
 * The creature / deep materials read a per-instance vec2 attribute `aBend` (sideways, up-down) when built with `bend: true` and displace every
 * vertex by bend * z^2 (z: model units along the body, 0 = the animal's position): the body lies on the arc of its own path. See arcBend.
 *
 *   enableBend(mesh, cap)                                  once, after creating the InstancedMesh (gives it its own geometry copy + the attribute)
 *   bendInstance(mesh, i, x, y, z, yaw, pitch, len, cap)   every frame for every drawn instance i, with its pose (yaw/pitch in radians, len in metres)
 *   resetBend(mesh)                                        when the group despawns
 * The yaw / pitch / speed are measured from the pose change since the previous call, so callers need no velocity of their own.
 */
/**
 * Bend that lays the body on the arc of its path: an animal of length `len` (m) moving at `spd` (m/s) while turning at `yawRate` / climbing at
 * `pitchRate` (rad/s) follows a circle of curvature k = rate / spd; a body point z (model units, scaled by len) then sits k * len * z^2 / 2 to the
 * inside of the tangent, so bend = rate * len / (2 spd), positive toward the turn (+x for a growing yaw, +y for a rising nose).
 * `cap` [sideways, up-down] limits it to what the body can do (bend 1 = the tips a quarter body length off the axis). Eased, so it follows the path.
 */
export function arcBend(b, dt, yawRate, pitchRate, spd, len, cap) {
  const v = Math.max(0.6, spd || 0), e = 1 - Math.exp(-dt * 6);
  b.x += (Math.max(-cap[0], Math.min(cap[0], yawRate * len / (2 * v))) - b.x) * e;
  b.y += (Math.max(-cap[1], Math.min(cap[1], pitchRate * len / (2 * v))) - b.y) * e;
}
const MAX = 8;   // frames: a gap longer than this many seconds (slot reused by another animal, group hidden) restarts the measurement

export function enableBend(mesh, cap) {
  mesh.geometry = mesh.geometry.clone();   // geometries are shared between meshes; the attribute is per mesh
  const attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2); attr.setUsage(THREE.DynamicDrawUsage);
  mesh.geometry.setAttribute('aBend', attr);
  mesh.userData.bend = { prev: new Float32Array(cap * 5), have: new Uint8Array(cap), t: new Float32Array(cap), cap };
}

/** Per-instance head turn for materials built with makeCreatureMaterial({ head }): vec2 attribute `aHead` (yaw, pitch in radians, 0 = looking straight ahead). Call after enableBend (which gives the mesh its own geometry copy); write mesh.geometry.attributes.aHead.array[i * 2 ...] and set needsUpdate. */
export function enableHead(mesh, cap) {
  const attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2); attr.setUsage(THREE.DynamicDrawUsage);
  mesh.geometry.setAttribute('aHead', attr);
}

const _b = { x: 0, y: 0 };
export function bendInstance(mesh, i, x, y, z, yaw, pitch, len, cap) {
  const st = mesh.userData.bend; if (!st) return;
  const a = mesh.geometry.attributes.aBend, p = st.prev, o = i * 5, now = shared.uTime.value, dt = now - st.t[i];
  _b.x = a.array[i * 2]; _b.y = a.array[i * 2 + 1];
  if (st.have[i] && dt > 1e-3 && dt < 0.5) {
    let dy = yaw - p[o + 3]; dy -= Math.PI * 2 * Math.round(dy / (Math.PI * 2));
    const yr = Math.max(-3, Math.min(3, dy / dt)), pr = Math.max(-3, Math.min(3, (pitch - p[o + 4]) / dt));
    arcBend(_b, dt, yr, pr, Math.hypot(x - p[o], y - p[o + 1], z - p[o + 2]) / dt, len, cap);
  } else { _b.x = _b.y = 0; }
  const bx = _b.x, by = _b.y;
  p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = yaw; p[o + 4] = pitch; st.have[i] = 1; st.t[i] = now;
  a.array[i * 2] = bx; a.array[i * 2 + 1] = by; a.needsUpdate = true;
}

export function resetBend(mesh) {
  const st = mesh.userData.bend; if (!st) return;
  st.have.fill(0); mesh.geometry.attributes.aBend.array.fill(0); mesh.geometry.attributes.aBend.needsUpdate = true;
  const h = mesh.geometry.attributes.aHead; if (h) { h.array.fill(0); h.needsUpdate = true; }
}
