/**
 * What starts the barracuda pursuit: keeping company with a family of Great barracuda for a while (pure logic, no rendering; the feature itself is pursuit.js).
 *
 * The sub has to PACE a school: stay within `enter` metres of one of its fish (`stay` once it is there), actually swim (through the water, `sub.speed`, so a
 * current alone that carries a parked sub along does not count) and move with the school's own ground velocity, within a tolerance of `tolAbs + tolRel * speed`
 * (a calm school drifts at 0.2-0.5 m/s, a startled one races at up to 8.5 m/s: the rule is relative, so it covers both). Passing a school fast, sitting still next
 * to it or swimming around it do not count. The pacing seconds ACCUMULATE in an interest meter (rising 1 per second of pacing, falling `decay` per second otherwise),
 * so a fish that turns away, a gust of current or a clumsy minute do not start the count over; the chase triggers when the meter reaches `time` seconds (about 30-60 s of
 * decent pacing). While the sub paces, the school gets used to its company: `school.ease` (0..1, read by School.update) shrinks the sub's alarm radius and the darting
 * of the fish near the hull, so keeping up does not scare the family away (a sub that arrives fast or swerves is not pacing, so it is startled as ever).
 * The meter works on the family (the school): the fish that bolts is the member nearest to the sub at that moment.
 */
import { drift } from '../drift.js';

export const FOLLOW = {
  time: 30,          // s of accumulated pacing until the fish bolts
  decay: 0.5,        // meter loss per second while not pacing (a lapse of 10 s costs 5 s)
  enter: 12,         // m to the nearest fish of a school: pacing starts
  stay: 16,          // m: and may drift this far before it stops counting
  minSpeed: 0.3,     // m/s through the water: the sub has to be swimming
  tolAbs: 0.4, tolRel: 0.4,    // allowed velocity difference to the school: tolAbs + tolRel * max(sub speed, school speed) m/s
  minCos: 0.7, dirSpeed: 0.6,   // heading: cos of the angle between the two velocities (45 deg), judged only when both move faster than dirSpeed m/s
  easeIn: 1.5, easeOut: 4,   // s: how fast the school gets used to the company / forgets it
};

/** are two ground velocities (m/s) "keeping pace" with each other? */
export function keepsPace(c, svx, svy, svz, fvx, fvy, fvz) {
  const ss = Math.hypot(svx, svy, svz), fs = Math.hypot(fvx, fvy, fvz), rel = Math.hypot(svx - fvx, svy - fvy, svz - fvz);
  if (rel > c.tolAbs + c.tolRel * Math.max(ss, fs)) return false;
  return ss < c.dirSpeed || fs < c.dirSpeed || svx * fvx + svy * fvy + svz * fvz >= c.minCos * ss * fs;   // and the heading is about the same (not judged at a crawl, where there is none)
}

/** the accumulated interest: seconds of pacing, gently falling when the sub lets up */
export class Interest {
  constructor(cfg = FOLLOW) { this.cfg = cfg; this.v = 0; }
  reset() { this.v = 0; }
  /** advance dt seconds; returns true once the threshold is reached */
  step(dt, pacing) {
    const c = this.cfg;
    this.v = pacing ? Math.min(c.time, this.v + dt) : Math.max(0, this.v - c.decay * dt);
    return this.v >= c.time;
  }
  get fraction() { return this.v / this.cfg.time; }
}

const _o = {};

/** Watches the great barracuda schools for a pacing sub: update() returns { school, i } when the interest is full. */
export class Follower {
  constructor(cfg = FOLLOW) {
    this.cfg = cfg; this.school = null; this.i = -1; this.meter = new Interest(cfg); this.pacing = false; this.dist = 0;
    this.cur = {}; this.sv = [0, 0, 0]; this.fv = [0, 0, 0];
  }
  /** forget the school (and let it go: its `ease` falls back to 0 in a moment through release) */
  reset() { if (this.school) this.school.ease = 0; this.school = null; this.i = -1; this.meter.reset(); this.pacing = false; }
  get interest() { return this.meter.v; }
  /** the member of school s nearest to the sub (index, distance in this.dist) or -1 */
  nearest(sub, s) {
    let bi = -1, bd = 1e18; const P = s.P, sp = sub.pos;
    for (let i = 0; i < s.n; i++) {
      if (i === s.hid) continue;
      const dx = P[i * 3] - sp.x, dy = P[i * 3 + 1] - sp.y, dz = P[i * 3 + 2] - sp.z, d = dx * dx + dy * dy + dz * dz;
      if (d < bd) { bd = d; bi = i; }
    }
    this.dist = Math.sqrt(bd);
    return bi;
  }
  /** the school's velocity over the ground (own swimming + the share of the water's flow that carries it) into this.fv */
  schoolVel(s) {
    const w = drift.at(s.c.x, s.c.y, s.c.z), k = s.drift || 0;
    this.fv[0] = s.vc.x + w.x * k; this.fv[1] = s.vc.y; this.fv[2] = s.vc.z + w.z * k;
  }
  /** is the sub pacing school s right now? (needs this.dist from nearest()); `range` = the distance that still counts */
  paces(sub, s, range) {
    const c = this.cfg;
    if (this.dist > range || sub.speed < c.minSpeed) return false;
    this.schoolVel(s); const v = sub.gvel, f = this.fv;
    return keepsPace(c, v.x, v.y, v.z, f[0], f[1], f[2]);
  }
  /** call every frame while a chase may start; schools = the pelagic group's schools */
  update(dt, sub, schools) {
    const c = this.cfg;
    let s = this.school, pacing = false;
    if (s && (!s.active || s.sp.id !== 'gbarracuda')) { this.reset(); s = null; }
    if (s) {
      this.i = this.nearest(sub, s);
      if (this.i < 0) { this.reset(); s = null; } else pacing = this.paces(sub, s, c.stay);
    }
    if (!pacing) {   // the tracked school is not being paced: another one may be (the nearest fish within `enter` of a school that moves with the sub)
      for (let k = 0; k < schools.length; k++) {
        const q = schools[k]; if (q === s || !q.active || q.sp.id !== 'gbarracuda') continue;
        const i = this.nearest(sub, q);
        if (i >= 0 && this.paces(sub, q, c.enter)) { this.reset(); this.school = s = q; this.i = i; pacing = true; break; }
      }
    }
    if (!s) return null;
    this.pacing = pacing;
    const full = this.meter.step(dt, pacing);
    // the school gets used to a steady companion (and forgets it again)
    const tgt = pacing ? 1 : 0;
    s.ease += (tgt - s.ease) * (1 - Math.exp(-dt / (tgt > s.ease ? c.easeIn : c.easeOut)));
    if (!pacing && this.meter.v <= 0) { this.nearest(sub, s); if (this.dist > c.enter) this.reset(); }   // nothing left of the interest and nothing near: look around again
    return full ? { school: s, i: this.i } : null;
  }
}
