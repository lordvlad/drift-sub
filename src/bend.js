import * as THREE from 'three';
import { shared } from './materials.js';

/**
 * Per-instance body bend for instanced animals (pods, schools, deep-sea groups): the instanced twin of Big.bendBody in fauna.js.
 * The creature / deep materials read a per-instance vec2 attribute `aBend` (sideways, up-down; in body lengths) when built with `bend: true`;
 * the tail then trails along the arc by bend * (distance behind the nose)^2.
 *
 *   enableBend(mesh, cap)                                  once, after creating the InstancedMesh (gives it its own geometry copy + the attribute)
 *   bendInstance(mesh, i, x, y, z, yaw, pitch, len, k, cap)  every frame for every drawn instance i, with its pose (yaw/pitch in radians, len in metres)
 *   resetBend(mesh)                                        when the group despawns
 * The yaw / pitch / speed are measured from the pose change since the previous call, so callers need no velocity of their own.
 */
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

export function bendInstance(mesh, i, x, y, z, yaw, pitch, len, k, cap = [0.3, 0.2]) {
  const st = mesh.userData.bend; if (!st) return;
  const a = mesh.geometry.attributes.aBend, p = st.prev, o = i * 5, now = shared.uTime.value, dt = now - st.t[i];
  let bx = a.array[i * 2], by = a.array[i * 2 + 1];
  if (st.have[i] && dt > 1e-3 && dt < 0.5) {
    let dy = yaw - p[o + 3]; dy -= Math.PI * 2 * Math.round(dy / (Math.PI * 2));
    const yr = Math.max(-1.5, Math.min(1.5, dy / dt)), pr = Math.max(-1.5, Math.min(1.5, (pitch - p[o + 4]) / dt));
    const spd = Math.hypot(x - p[o], y - p[o + 1], z - p[o + 2]) / dt, sw = Math.max(1.2, spd) * 2, e = 1 - Math.exp(-dt * 1.3);
    bx += (Math.max(-cap[0], Math.min(cap[0], -yr * len / sw * k)) - bx) * e;
    by += (Math.max(-cap[1], Math.min(cap[1], -pr * len / sw * k)) - by) * e;
  } else { bx = by = 0; }
  p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = yaw; p[o + 4] = pitch; st.have[i] = 1; st.t[i] = now;
  a.array[i * 2] = bx; a.array[i * 2 + 1] = by; a.needsUpdate = true;
}

export function resetBend(mesh) {
  const st = mesh.userData.bend; if (!st) return;
  st.have.fill(0); mesh.geometry.attributes.aBend.array.fill(0); mesh.geometry.attributes.aBend.needsUpdate = true;
  const h = mesh.geometry.attributes.aHead; if (h) { h.array.fill(0); h.needsUpdate = true; }
}
