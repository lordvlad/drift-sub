/**
 * Collision shape of a submarine: one capsule (a segment plus a radius) fitted to its model, or a few of them for a hull that is not one long body (the manta:
 * a body along its length and a wing across it). It turns with pitch, yaw and roll like the model (subs.js, order YXZ).
 *
 * The obstacles are spheres (rock and coral colliders, animal body chains) and the seabed (taken as the plane through the ground under the hull):
 * - hit(dx, dy, dz, r): a sphere of radius r whose centre lies at offset d from the hull centre. Returns how deep it is inside the hull (0 = apart) and sets
 *   (nx, ny, nz), the unit direction that moves the hull out of it (from the obstacle's centre to the hull's closest segment point). Exact: |p - segment| < radius + r.
 * - support(nx, ny, nz): how far the hull extends along the unit vector n from its centre (exact): it clears a plane with normal n while its centre is farther than that.
 * - reach(dx, dy, dz): distance from the hull centre to its surface along d (any length; the exact ray exit).
 * - max: the largest distance from the centre to any point of the hull (quick rejects).
 * - ns, sph, sr: the hull as ns spheres (offset of sphere k from the centre = sph[3k..3k+2] in the world, radius sr[k], spaced one radius apart along each capsule, caps included), for obstacles that are
 *   only known as a distance field (icebergs): the spheres' union is within 0.13 r of the capsule, inside it.
 * After place(), `c` is the world centre: obstacles push `c` and the sub moves by the same amount (`off` = c - the model's position).
 * Everything is plain numbers on preallocated fields: nothing here allocates per call.
 */
import * as THREE from 'three';

const _e = new THREE.Euler(0, 0, 0, 'YXZ'), _m = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _v = new THREE.Vector3();

export class Hull {
  /**
   * centre: [x, y, z] in the model's frame (nose +z), the point the obstacles push;
   * caps: [[ax, ay, az, bx, by, bz, r], ...] model-space segment ends and radius of each capsule (a = b: a sphere)
   */
  constructor(centre, caps) {
    this.o = new THREE.Vector3(...centre); this.caps = caps; this.n = caps.length;
    this.c = new THREE.Vector3(); this.off = new THREE.Vector3(); this.q = new THREE.Quaternion();
    this.u = new Float64Array(9);   // the model's x, y, z axes in the world, row by row
    const n = caps.length;
    this.mo = new Float64Array(n * 3); this.ma = new Float64Array(n * 3); this.r = new Float64Array(n);   // model space: segment midpoint minus centre, half axis, radius
    this.wo = new Float64Array(n * 3); this.wa = new Float64Array(n * 3); this.wl = new Float64Array(n);   // world space (after place), half axis length squared
    let max = 0;
    for (let i = 0; i < n; i++) {
      const [ax, ay, az, bx, by, bz, r] = caps[i], k = i * 3;
      this.mo[k] = (ax + bx) / 2 - centre[0]; this.mo[k + 1] = (ay + by) / 2 - centre[1]; this.mo[k + 2] = (az + bz) / 2 - centre[2];
      this.ma[k] = (bx - ax) / 2; this.ma[k + 1] = (by - ay) / 2; this.ma[k + 2] = (bz - az) / 2; this.r[i] = r;
      max = Math.max(max, Math.hypot(this.mo[k], this.mo[k + 1], this.mo[k + 2]) + Math.hypot(this.ma[k], this.ma[k + 1], this.ma[k + 2]) + r);
    }
    this.max = max;
    const mb = [], sr = [];   // the sphere decomposition
    for (let i = 0; i < n; i++) {
      const k = i * 3, len = 2 * Math.hypot(this.ma[k], this.ma[k + 1], this.ma[k + 2]), m = len < 1e-9 ? 1 : Math.ceil(len / this.r[i]) + 1;
      for (let j = 0; j < m; j++) { const t = m === 1 ? 0 : (2 * j) / (m - 1) - 1; mb.push(this.mo[k] + this.ma[k] * t, this.mo[k + 1] + this.ma[k + 1] * t, this.mo[k + 2] + this.ma[k + 2] * t); sr.push(this.r[i]); }
    }
    this.ns = sr.length; this.mb = Float64Array.from(mb); this.sph = new Float64Array(mb.length); this.sr = Float64Array.from(sr);
    this.nx = 0; this.ny = 1; this.nz = 0;   // push direction of the last hit()
    this.place(_v.set(0, 0, 0), 0, 0, 0);
  }
  /** pose of the model: position, pitch, yaw, roll (as Sub sets model.group.rotation); returns this */
  place(pos, pitch, yaw, roll) {
    this.q.setFromEuler(_e.set(-pitch, yaw, roll)); _m.makeRotationFromQuaternion(this.q);
    const e = _m.elements, u = this.u;
    u[0] = e[0]; u[1] = e[1]; u[2] = e[2]; u[3] = e[4]; u[4] = e[5]; u[5] = e[6]; u[6] = e[8]; u[7] = e[9]; u[8] = e[10];
    const wo = this.wo, wa = this.wa, mo = this.mo, ma = this.ma;
    for (let i = 0, k = 0; i < this.n; i++, k += 3) {
      for (let j = 0; j < 3; j++) {
        wo[k + j] = mo[k] * u[j] + mo[k + 1] * u[3 + j] + mo[k + 2] * u[6 + j];
        wa[k + j] = ma[k] * u[j] + ma[k + 1] * u[3 + j] + ma[k + 2] * u[6 + j];
      }
      this.wl[i] = wa[k] * wa[k] + wa[k + 1] * wa[k + 1] + wa[k + 2] * wa[k + 2];
    }
    const mb = this.mb, sph = this.sph;
    for (let k = 0; k < mb.length; k += 3) for (let j = 0; j < 3; j++) sph[k + j] = mb[k] * u[j] + mb[k + 1] * u[3 + j] + mb[k + 2] * u[6 + j];
    this.off.copy(this.o).applyQuaternion(this.q); this.c.copy(pos).add(this.off);
    return this;
  }
  /** depth of a sphere (radius r, centre at offset d from the hull centre) inside the hull, 0 if clear; sets the push direction (nx, ny, nz) for the deepest capsule */
  hit(dx, dy, dz, r) {
    let best = 0;
    for (let i = 0, k = 0; i < this.n; i++, k += 3) {
      const ax = this.wa[k], ay = this.wa[k + 1], az = this.wa[k + 2], l = this.wl[i];
      const px = dx - this.wo[k], py = dy - this.wo[k + 1], pz = dz - this.wo[k + 2];   // the obstacle's centre from the capsule's midpoint
      let s = l > 1e-12 ? (px * ax + py * ay + pz * az) / l : 0; s = s < -1 ? -1 : s > 1 ? 1 : s;
      const wx = ax * s - px, wy = ay * s - py, wz = az * s - pz, d2 = wx * wx + wy * wy + wz * wz, R = this.r[i] + r;
      if (!(d2 < R * R)) continue;   // (also a NaN obstacle: it never moves the hull)
      const d = Math.sqrt(d2), pen = R - d;
      if (pen <= best) continue;
      best = pen;
      if (d > 1e-6) { this.nx = wx / d; this.ny = wy / d; this.nz = wz / d; } else { this.nx = 0; this.ny = 1; this.nz = 0; }   // dead centre: up
    }
    return best;
  }
  support(nx, ny, nz) {
    let best = 0;
    for (let i = 0, k = 0; i < this.n; i++, k += 3) {
      const s = this.wo[k] * nx + this.wo[k + 1] * ny + this.wo[k + 2] * nz + Math.abs(this.wa[k] * nx + this.wa[k + 1] * ny + this.wa[k + 2] * nz) + this.r[i];
      if (i === 0 || s > best) best = s;
    }
    return best;
  }
  reach(dx, dy, dz) {
    const L = Math.hypot(dx, dy, dz); if (L < 1e-9) return 0;
    const ux = dx / L, uy = dy / L, uz = dz / L; let best = 0;
    for (let i = 0, k = 0; i < this.n; i++, k += 3) {
      const t = this._exit(i, k, ux, uy, uz); if (t > best) best = t;
    }
    return best;
  }
  /** where the ray from the hull centre along the unit u leaves capsule i (0 if the centre is outside the capsule) */
  _exit(i, k, ux, uy, uz) {
    const r = this.r[i], hl = Math.sqrt(this.wl[i]);
    const ox = -this.wo[k], oy = -this.wo[k + 1], oz = -this.wo[k + 2];   // ray origin from the capsule's midpoint
    if (hl < 1e-9) return this._sphereExit(ox, oy, oz, ux, uy, uz, r);
    const ax = this.wa[k] / hl, ay = this.wa[k + 1] / hl, az = this.wa[k + 2] / hl;
    const oa = ox * ax + oy * ay + oz * az, ua = ux * ax + uy * ay + uz * az;
    const px = ox - ax * oa, py = oy - ay * oa, pz = oz - az * oa;   // the origin from the axis line
    const sc = oa < -hl ? -hl : oa > hl ? hl : oa, qx = ox - ax * sc, qy = oy - ay * sc, qz = oz - az * sc;
    if (qx * qx + qy * qy + qz * qz >= r * r) return 0;   // the origin is outside the capsule
    const vx = ux - ax * ua, vy = uy - ay * ua, vz = uz - az * ua, A = vx * vx + vy * vy + vz * vz;
    if (A > 1e-12) {   // out through the wall if the exit from the infinite cylinder lies within the segment
      const B = px * vx + py * vy + pz * vz, C = px * px + py * py + pz * pz - r * r, t = (-B + Math.sqrt(Math.max(0, B * B - A * C))) / A, s = oa + t * ua;
      if (s >= -hl && s <= hl) return t;
    }
    // out through a cap: the hemisphere on the side the ray travels to
    const sg = ua >= 0 ? 1 : -1;
    return this._sphereExit(ox - ax * hl * sg, oy - ay * hl * sg, oz - az * hl * sg, ux, uy, uz, r);
  }
  _sphereExit(ox, oy, oz, ux, uy, uz, r) {
    const b = ox * ux + oy * uy + oz * uz, C = ox * ox + oy * oy + oz * oz - r * r, D = b * b - C;
    if (D < 0) return 0;
    const t = -b + Math.sqrt(D); return t > 0 ? t : 0;
  }
}

/** A sphere of radius r with the Hull interface (fish bodies probing the rock colliders); set() re-sizes it and returns it. Its centre is the position it is tested at. */
export class Ball {
  constructor(r = 0) { this.max = r; this.nx = 0; this.ny = 1; this.nz = 0; this.ns = 1; this.sph = new Float64Array(3); this.sr = new Float64Array(1); this.sr[0] = r; }
  set(r) { this.max = r; this.sr[0] = r; return this; }
  hit(dx, dy, dz, r) {
    const R = this.max + r, d2 = dx * dx + dy * dy + dz * dz;
    if (!(d2 < R * R)) return 0;
    const d = Math.sqrt(d2);
    if (d > 1e-6) { this.nx = -dx / d; this.ny = -dy / d; this.nz = -dz / d; } else { this.nx = 0; this.ny = 1; this.nz = 0; }
    return R - d;
  }
  reach() { return this.max; }
  support() { return this.max; }
}

/**
 * Pushes a hull (`pos` = its centre) out of the sphere at (sx, sy, sz) with radius r, and cancels the part of `vel` that points into it (relative to a sphere moving at (ax, ay, az), bounced by `e`).
 * Returns the impact speed (the inward relative speed, 0 if the hull was clear or already moving away).
 */
export function bump(hull, pos, vel, sx, sy, sz, r, ax = 0, ay = 0, az = 0, e = 1.15) {
  const pen = hull.hit(sx - pos.x, sy - pos.y, sz - pos.z, r);
  if (pen <= 0) return 0;
  const nx = hull.nx, ny = hull.ny, nz = hull.nz;
  pos.x += nx * pen; pos.y += ny * pen; pos.z += nz * pen;
  const vn = (vel.x - ax) * nx + (vel.y - ay) * ny + (vel.z - az) * nz;
  if (vn >= 0) return 0;
  vel.x -= nx * vn * e; vel.y -= ny * vn * e; vel.z -= nz * vn * e;
  return -vn;
}

/**
 * The collision capsule(s) of a model, from the box of its solid meshes at rest (lamp beams, bulbs and the propeller disc are unlit or transparent and left out):
 * - no `caps`: one capsule along the model's length (z, nose +z) through the centre of the box; its radius is the mean of the half beam and the half height of the box,
 *   its hemispheres reach the nose and the tail. See CONTRIBUTING.md (Hull) for what it holds.
 * - `caps`: [[ax, ay, az, bx, by, bz, r], ...] model-space capsules for a hull that is not one long body (the manta); the centre is still the box centre.
 */
export function fitHull(group, caps) {
  group.updateMatrixWorld(true); _inv.copy(group.matrixWorld).invert(); const box = new THREE.Box3();
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.material.transparent || o.material.isMeshBasicMaterial) return;
    _m.multiplyMatrices(_inv, o.matrixWorld); const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) box.expandByPoint(_v.fromBufferAttribute(p, i).applyMatrix4(_m));
  });
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  if (caps) return new Hull(c.toArray(), caps);
  const r = (s.x + s.y) / 2, h = Math.max(0, s.z - r);
  return new Hull(c.toArray(), [[c.x, c.y, c.z - h, c.x, c.y, c.z + h, r]]);
}
