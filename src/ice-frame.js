import * as THREE from 'three';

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
  top(x, z, n, fb = -50) {
    const ice = this.ice, b = this.berg, h = ice.topY(b, x, z);
    if (!(h > -1e8)) { if (n) { n[0] = 0; n[1] = 1; n[2] = 0; } return fb; }
    if (n) {
      const e = 0.6, a = ice.topY(b, x + e, z), c = ice.topY(b, x - e, z), d = ice.topY(b, x, z + e), f = ice.topY(b, x, z - e);
      const gx = ((a > -1e8 ? a : h) - (c > -1e8 ? c : h)) / (2 * e), gz = ((d > -1e8 ? d : h) - (f > -1e8 ? f : h)) / (2 * e), l = Math.hypot(gx, 1, gz);
      n[0] = -gx / l; n[1] = 1 / l; n[2] = -gz / l;
    }
    return h;
  }
  world(x, y, z, out) { return this.ice.toWorld(this.berg, x, y, z, out); }
  localSub(sub) {
    const s = this.lsub, ice = this.ice, b = this.berg;
    ice.toLocal(b, sub.pos.x, sub.pos.y, sub.pos.z, s.pos);
    ice.toLocal(b, sub.pos.x + sub.fwd.x, sub.pos.y + sub.fwd.y, sub.pos.z + sub.fwd.z, _a); s.fwd.copy(_a).sub(s.pos);
    s.speed = sub.speed; return s;
  }
}
