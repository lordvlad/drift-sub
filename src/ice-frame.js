import * as THREE from 'three';

/**
 * The ground the animals on a berg stand on is the MESH the player sees, not the analytic `topY` of the shape field: the mesh is the surface nets of that field on a 0.8-2.2 m lattice (2.6 x coarser far
 * away), and where the top is not flat or a ledge ends it lies up to a quarter of a metre under the analytic value (measured: median 14 cm, 90 % within 52 cm, so animals hovered).
 * `meshTop(berg, x, z)` is the height of the upward-facing triangles of the berg's built mesh (near, else far) at a berg-local (x, z): a 2 m bucket grid of the triangles (built once per geometry,
 * cached on a WeakMap, a few milliseconds for the biggest bergs), then a point-in-triangle test per candidate. -Infinity where no ice faces up, `NaN` while no mesh is built yet (the callers fall
 * back to the analytic top). Nothing allocates per call.
 */
const BUCKET = 2;
class TopGrid {
  constructor(geo) {
    const P = geo.attributes.position.array, I = geo.index.array, nt = I.length / 3;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < P.length; i += 3) { if (P[i] < x0) x0 = P[i]; if (P[i] > x1) x1 = P[i]; if (P[i + 2] < z0) z0 = P[i + 2]; if (P[i + 2] > z1) z1 = P[i + 2]; }
    this.P = P; this.I = I; this.x0 = x0; this.z0 = z0; this.nx = Math.ceil((x1 - x0) / BUCKET) + 1; this.nz = Math.ceil((z1 - z0) / BUCKET) + 1;
    const nb = this.nx * this.nz, cnt = new Int32Array(nb + 1), up = new Uint8Array(nt);
    for (let t = 0; t < nt; t++) {   // the triangles that face up (the mesher winds them outward) and reach above the water: walls, the keel and the roofs of tunnels never carry an animal
      const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
      if (Math.max(P[a + 1], P[b + 1], P[c + 1]) < -0.5) continue;
      const ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2], fx = P[c] - P[a], fy = P[c + 1] - P[a + 1], fz = P[c + 2] - P[a + 2];
      const nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx, l = Math.hypot(nx, ny, nz);
      if (!(l > 1e-12) || ny / l < 0.05) continue;
      up[t] = 1; this._cells(t, (k) => { cnt[k + 1]++; });
    }
    for (let k = 0; k < nb; k++) cnt[k + 1] += cnt[k];
    this.start = cnt; this.tri = new Int32Array(cnt[nb]); const fill = cnt.slice(0, nb);
    for (let t = 0; t < nt; t++) if (up[t]) this._cells(t, (k) => { this.tri[fill[k]++] = t; });
  }
  _cells(t, fn) {
    const P = this.P, I = this.I, a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const ix0 = Math.floor((Math.min(P[a], P[b], P[c]) - this.x0) / BUCKET), ix1 = Math.floor((Math.max(P[a], P[b], P[c]) - this.x0) / BUCKET);
    const iz0 = Math.floor((Math.min(P[a + 2], P[b + 2], P[c + 2]) - this.z0) / BUCKET), iz1 = Math.floor((Math.max(P[a + 2], P[b + 2], P[c + 2]) - this.z0) / BUCKET);
    for (let k = iz0; k <= iz1; k++) for (let i = ix0; i <= ix1; i++) fn(i + this.nx * k);
  }
  /** the highest upward-facing surface at (x, z): its height, -Infinity if there is none */
  top(x, z) {
    const ix = Math.floor((x - this.x0) / BUCKET), iz = Math.floor((z - this.z0) / BUCKET);
    if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) return -Infinity;
    const P = this.P, I = this.I, k = ix + this.nx * iz; let best = -Infinity;
    for (let q = this.start[k]; q < this.start[k + 1]; q++) {
      const t = this.tri[q], a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
      const ax = P[a], az = P[a + 2], bx = P[b] - ax, bz = P[b + 2] - az, cx = P[c] - ax, cz = P[c + 2] - az, det = bx * cz - bz * cx;
      if (Math.abs(det) < 1e-12) continue;
      const px = x - ax, pz = z - az, u = (px * cz - pz * cx) / det, v = (bx * pz - bz * px) / det, e = -1e-6;
      if (u < e || v < e || u + v > 1 - e) continue;
      const y = P[a + 1] + u * (P[b + 1] - P[a + 1]) + v * (P[c + 1] - P[a + 1]);
      if (y > best) best = y;
    }
    return best;
  }
}
const GRIDS = new WeakMap();
/** the grid of the mesh that is drawn for the berg (the near one while it is shown, else the far one; before the first frame whichever is built); null while there is none */
function gridOf(b) {
  const m = b.near && b.near.visible ? b.near : b.far && b.far.visible ? b.far : b.near || b.far; if (!m) return null;
  let g = GRIDS.get(m.geometry); if (!g) { g = new TopGrid(m.geometry); GRIDS.set(m.geometry, g); }
  return g;
}
export function meshTop(b, x, z) { const g = gridOf(b); return g ? g.top(x, z) : NaN; }
/**
 * The ground at a berg-local (x, z) for an animal: the analytic shape decides whether there is ice at all (`ice.topY`), the drawn mesh gives the height and the normal (into n = [nx, ny, nz], berg-local);
 * where the mesh has no top surface (the rounded rim) or is not built yet the analytic height and its slope are used. `fb`: the value where there is no ice.
 */
export function bergGround(ice, b, x, z, n, fb = -50) {
  const h = ice.topY(b, x, z);
  if (!(h > -1e8)) { if (n) { n[0] = 0; n[1] = 1; n[2] = 0; } return fb; }
  const m = meshTop(b, x, z);
  if (m > -1e8) {
    if (n) {   // the slope over +-0.6 m (a single triangle of the surface nets is a poor normal: the mesh is lumpy at the lattice scale)
      const e = 0.6, a = meshTop(b, x + e, z), c = meshTop(b, x - e, z), d = meshTop(b, x, z + e), f = meshTop(b, x, z - e);
      const gx = ((a > -1e8 ? a : m) - (c > -1e8 ? c : m)) / (2 * e), gz = ((d > -1e8 ? d : m) - (f > -1e8 ? f : m)) / (2 * e), l = Math.hypot(gx, 1, gz);
      n[0] = -gx / l; n[1] = 1 / l; n[2] = -gz / l;
    }
    return m;
  }
  if (n) {
    const e = 0.6, a = ice.topY(b, x + e, z), c = ice.topY(b, x - e, z), d = ice.topY(b, x, z + e), f = ice.topY(b, x, z - e);
    const gx = ((a > -1e8 ? a : h) - (c > -1e8 ? c : h)) / (2 * e), gz = ((d > -1e8 ? d : h) - (f > -1e8 ? f : h)) / (2 * e), l = Math.hypot(gx, 1, gz);
    n[0] = -gx / l; n[1] = 1 / l; n[2] = -gz / l;
  }
  return h;
}

/**
 * The local frame of one iceberg (game.ice, features/icebergs.js) for the animals that live on it (the seal and walrus haul-outs of groups/pinnipeds.js): their logic runs in berg-local metres
 * (x, z across the ice, y above the berg's rest waterline), which do not move when the berg bobs, rolls and sways; only the pose that is drawn (`berg.m`, local to world, refreshed every frame by the
 * icebergs feature) and the world position the photo scorer reads are converted. Nothing allocates after the constructor.
 *   refresh()           false once the berg is gone (recycled by the icebergs feature); call a few times a second
 *   top(x, z, n, fb)    height of the ice surface at a local point (its normal into n = [nx, ny, nz]); `fb` where there is no ice
 *   world(x, y, z, out) local point to world (THREE.Vector3)
 *   localSub(sub)       a sub-like { pos, speed, fwd } in the local frame (the animal logic reads distances, `alarm` reads `fwd`)
 */
const _a = new THREE.Vector3();
export class BergFrame {
  constructor(game, berg) {
    this.ice = game.ice; this.berg = berg; this.id = berg.id; this.chk = 0; this._l = [];
    this.lsub = { pos: new THREE.Vector3(), speed: 0, fwd: new THREE.Vector3() };
  }
  get yaw() { return this.berg.yaw; }
  get m() { return this.berg.m; }
  refresh() {
    const l = this._l, b = this.berg; this.ice.near(b.x, b.z, 8, l);
    for (let i = 0; i < l.length; i++) if (l[i].id === this.id) { this.berg = l[i]; return true; }
    return false;
  }
  top(x, z, n, fb = -50) { return bergGround(this.ice, this.berg, x, z, n, fb); }
  world(x, y, z, out) { return this.ice.toWorld(this.berg, x, y, z, out); }
  localSub(sub) {
    const s = this.lsub, ice = this.ice, b = this.berg;
    ice.toLocal(b, sub.pos.x, sub.pos.y, sub.pos.z, s.pos);
    ice.toLocal(b, sub.pos.x + sub.fwd.x, sub.pos.y + sub.fwd.y, sub.pos.z + sub.fwd.z, _a); s.fwd.copy(_a).sub(s.pos);
    s.speed = sub.speed; return s;
  }
}
