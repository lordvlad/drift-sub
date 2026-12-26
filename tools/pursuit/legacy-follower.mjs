// The trigger rule of the pursuit up to v1.3.0-RC27, kept verbatim as the reference that follow.test.mjs shows to fail: the sub had to keep the SAME fish within 18 m, ahead
// of it, both moving faster than 1.5 m/s with velocities within 32 deg of each other, for 5 continuous seconds (0.6 s grace). A calm great barracuda cruises at 0.2-0.5 m/s, so it
// only qualified while it fled from the sub - and a sub that keeps up with a fleeing school keeps it frightened.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const OLD = {
  followTime: 5,          // seconds of genuine following before the fish bolts
  followDist: 18,         // m
  followCos: 0.85,        // velocity similarity
  followSpeed: 1.5,       // m/s, both
  followAhead: 0.5,       // cos(60 deg): the fish is within 60 deg of the sub's heading
  grace: 0.6,             // s a lost criterion may flicker before the follow timer resets
};
const CFG = OLD;
/** Detects "following one barracuda": returns the school / member index once the same fish has been followed for followTime seconds. */
export class LegacyFollower {
  constructor(cfg = CFG) { this.cfg = cfg; this.school = null; this.i = -1; this.time = 0; this.miss = 0; this.cur = {}; this.sv = [0, 0, 0]; }
  reset() { this.school = null; this.i = -1; this.time = 0; this.miss = 0; }
  /** does member i of school s qualify right now? (positions in m, velocities in m/s); the tracked fish is judged by its velocity averaged over ~0.4 s, so a flick does not break the follow */
  fits(sub, s, i, tracked) {
    const c = this.cfg, m = s.member(i, this.cur);
    const dx = m.x - sub.pos.x, dy = m.y - sub.pos.y, dz = m.z - sub.pos.z, d = Math.hypot(dx, dy, dz);
    if (d > c.followDist || d < 0.01) return false;
    const sv = this.sv, vx = tracked ? sv[0] : m.vx, vy = tracked ? sv[1] : m.vy, vz = tracked ? sv[2] : m.vz;
    const vs = sub.vel.length(), vf = Math.hypot(vx, vy, vz);
    if (vs < c.followSpeed || vf < c.followSpeed) return false;
    if ((sub.vel.x * vx + sub.vel.y * vy + sub.vel.z * vz) / (vs * vf) < c.followCos) return false;
    return (dx * sub.fwd.x + dy * sub.fwd.y + dz * sub.fwd.z) / d >= c.followAhead;
  }
  /** call every frame while the criteria may apply; returns { school, i } when the follow time is reached, else null */
  update(dt, sub, schools) {
    if (this.school && (!this.school.active || this.i >= this.school.n || this.i === this.school.hid)) this.reset();
    if (this.school) {
      const m = this.school.member(this.i, this.cur), k = 1 - Math.exp(-dt / 0.4), sv = this.sv;
      sv[0] += (m.vx - sv[0]) * k; sv[1] += (m.vy - sv[1]) * k; sv[2] += (m.vz - sv[2]) * k;
      if (!this.fits(sub, this.school, this.i, true)) {
        this.miss += dt;
        if (this.miss > this.cfg.grace) this.reset();
      } else this.miss = 0;
    }
    if (!this.school) {   // pick the nearest qualifying fish
      let bd = 1e9;
      for (const s of schools) {
        if (!s.active || s.sp.id !== 'gbarracuda') continue;
        for (let i = 0; i < s.n; i++) {
          if (i === s.hid || !this.fits(sub, s, i)) continue;
          const m = s.member(i, this.cur), d = Math.hypot(m.x - sub.pos.x, m.y - sub.pos.y, m.z - sub.pos.z);
          if (d < bd) { bd = d; this.school = s; this.i = i; this.time = 0; this.miss = 0; this.sv[0] = m.vx; this.sv[1] = m.vy; this.sv[2] = m.vz; }
        }
      }
      return null;
    }
    this.time += dt;
    return this.time >= this.cfg.followTime ? { school: this.school, i: this.i } : null;
  }
}
