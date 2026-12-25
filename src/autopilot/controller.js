/**
 * The autopilot's pilot: turns a route and the state of a sub into the inputs a player has (thrust lever, turn, rise / dive, and the mouse's vertical look) once per frame.
 * Pure (no DOM): `s` is a Sub (pos, vel, gvel, flow, yaw, pitch, yawRate, pitchRate, speed, phi, motor, stats, tweaks, maxDepth, bumpN, throttle), `w.floor(x, z)` the
 * seabed height including anything solid that stands on it, and `step(dt, s, w)` writes `out` = { thrust, turn, rise, look } (look: mouse y units, see Sub.update, sens 1).
 * The physics stay authoritative: the pilot only ever moves the controls. tools/autopilot/pilot.test.mjs flies it on the real Sub class.
 *
 * - Speed: `HeatGovernor` (heat.js): full power until the motor is `backoff` hot, then the cooling speed until it is down to `resume`; never trips. Near the end the speed comes down
 *   (0.4 m/s per metre), a large heading error slows the sub so that it turns inside its own circle.
 * - Course: pure pursuit on the route polyline (look-ahead 2.2 s + 20 m, 30..80 m) with the CRAB angle against the current: the heading is chosen so that heading * speed + flow
 *   points along the course (`asin(-cross flow / speed)`), then a yaw-rate loop (rate limit 0.55 turn-rate rad/s, deadbeat on the sub's own torque and damping, so it neither hunts nor
 *   exceeds what the hull can do; the Manta (turn x1.6) simply turns faster).
 * - Depth: probes along the course (7 distances up to 13 s of travel, 3 lateral offsets) give the climb envelope `max(ground + clearance - slope * d)`; the cruise depth is
 *   `max(envelope, -cruiseDepth)` between 6 m under the waves and 12 m above the sub's own limit. A vertical speed is chosen from the depth error and flown with the nose
 *   (the mouse's pitch, the way a player climbs at speed) plus the rise lever for the residual; at rest only the lever. An envelope above the surface margin means a wall: the pilot
 *   tries courses +-12 .. 60 degrees, else slows and asks for a new route round it (`replan`).
 * - Contacts: `s.bumpN` going up (every contact cuts the engine) starts a recovery: reverse, rise, then a new route round the spot (`replan`), at most 4 times in a row (`failed`).
 * - Arrival: within `arriveR` of the end it holds station (velocity hold against the current, depth hold) until the caller stops it.
 */
import { HeatGovernor, powerOf, vtopOf, throttleFor, neutralLoad, HEAT_GAIN, HEAT_COOL } from './heat.js';

export const PILOT = { speed: 1, clearance: 12, cruiseDepth: 18, surface: 6, wall: 12, slope: 0.2, minClear: 4, hardClear: 6, arriveR: 25, hold: 45, maxAttempts: 4 };

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
/** the depth the pilot cruises at over a seabed of height `floor`: the cruise depth, lifted to clear the ground, between 6 m under the waves and 12 m above the sub's own limit */
export const cruiseY = (floor, maxDepth, cfg = PILOT) => clamp(Math.max(floor + cfg.clearance, -cfg.cruiseDepth), -(maxDepth - cfg.wall), -cfg.surface);
const TAU = Math.PI * 2;
const wrapPi = (a) => a - TAU * Math.round(a / TAU);
const FR = [0.08, 0.2, 0.35, 0.5, 0.68, 0.84, 1], HWID = 6;
const ANG = [0.21, -0.21, 0.44, -0.44, 0.7, -0.7, 1.05, -1.05];

export class Pilot {
  constructor(cfg = PILOT) {
    this.cfg = cfg; this.gov = new HeatGovernor();
    this.out = { thrust: 0, turn: 0, rise: 0, look: 0 };
    this.pts = new Float64Array(0); this.n = 0; this.suffix = new Float64Array(0);
    this.seg = 0; this.along = 0; this.rem = 0; this.dEnd = 0;
    this.state = 'idle'; this.arrived = false; this.failed = ''; this.replan = null; this.attempts = 0;
    this.ty = undefined; this.hasY = false; this.tx = 0; this.tz = 0;
    this.yReq = -100; this.yDes = -18; this.probeT = 0; this.avoidA = 0; this.avoidT = 0; this.wall = false;
    this.recoverT = 0; this.bumpSeen = 0; this.waitCount = 0; this.lastWait = -99; this.stuckT = 0; this.cleanT = 0; this.vAvg = 0; this.eta = 0; this.load = 0; this.cmdLoad = 0; this.t = 0;
    this.aimX = 0; this.aimZ = 0; this.crab = 0; this.yawErr = 0;
  }
  /** a new route (frame coordinates, Float64Array x, z, ...) and the target (x, z, y?) in the same frame */
  setRoute(pts, target) {
    const n = pts.length >> 1; this.pts = pts; this.n = n; this.seg = 0; this.along = 0; this.arrived = false; this.failed = ''; this.replan = null;
    this.suffix = new Float64Array(n); for (let i = n - 2; i >= 0; i--) this.suffix[i] = this.suffix[i + 1] + Math.hypot(pts[2 * i + 2] - pts[2 * i], pts[2 * i + 3] - pts[2 * i + 1]);
    this.tx = pts[2 * n - 2]; this.tz = pts[2 * n - 1];
    this.hasY = !!target && Number.isFinite(target.y); this.ty = this.hasY ? target.y : undefined;
    this.state = 'cruise'; this.rem = this.suffix[0]; this.probeT = 0; this.stuckT = 0; this.avoidT = 0;
  }
  /** the controller starts from a state of the sub that is already underway (progress from a record) */
  resume(seg, along) { this.seg = Math.min(Math.max(seg, 0), Math.max(0, this.n - 2)); this.along = along; this.vAvg = 0; }
  stop() { this.state = 'idle'; const o = this.out; o.thrust = o.turn = o.rise = o.look = 0; }

  /**
   * the aim point: walking forward along the route from the progress, the first point that is `d` metres (straight line) from the sub (`aimX`, `aimZ`). Measured as a distance
   * from the sub, not along the route: where the route folds back on itself (the way round a column) a point `d` metres along the line can be right next to the sub, and a hull
   * that chases it just circles.
   */
  _aim(px, pz, d) {
    const P = this.pts, n = this.n;
    let a = this.along;
    for (let i = this.seg; i < n - 1; i++) {
      const ax = P[2 * i], az = P[2 * i + 1], dx = P[2 * i + 2] - ax, dz = P[2 * i + 3] - az, L = Math.hypot(dx, dz);
      if (L > 1e-6) {
        const ux = dx / L, uz = dz / L, wx = ax - px, wz = az - pz, b = wx * ux + wz * uz, c = wx * wx + wz * wz - d * d, disc = b * b - c;
        if (c >= 0 && ax + ux * a - px !== 0 && Math.hypot(ax + ux * a - px, az + uz * a - pz) >= d) { this.aimX = ax + ux * a; this.aimZ = az + uz * a; return; }   // already beyond d
        if (disc >= 0) { const t = -b + Math.sqrt(disc); if (t >= a && t <= L) { this.aimX = ax + ux * t; this.aimZ = az + uz * t; return; } }
      }
      a = 0;
    }
    this.aimX = P[2 * n - 2]; this.aimZ = P[2 * n - 1];
  }
  /** distance from (px, pz) to leg i of the route */
  _segDist(i, px, pz) {
    const P = this.pts, ax = P[2 * i], az = P[2 * i + 1], dx = P[2 * i + 2] - ax, dz = P[2 * i + 3] - az, L2 = dx * dx + dz * dz, u = L2 > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / L2, 0, 1) : 0;
    return Math.hypot(ax + dx * u - px, az + dz * u - pz);
  }
  _progress(px, pz) {
    const P = this.pts, n = this.n;
    for (let guard = 0; guard < 4 && this.seg < n - 2; guard++) {
      const i = this.seg, ax = P[2 * i], az = P[2 * i + 1], dx = P[2 * i + 2] - ax, dz = P[2 * i + 3] - az, L = Math.hypot(dx, dz) || 1;
      const t = ((px - ax) * dx + (pz - az) * dz) / L;
      if (t >= L - 1 || Math.hypot(P[2 * i + 2] - px, P[2 * i + 3] - pz) < 10 || this._segDist(i + 1, px, pz) + 2 < this._segDist(i, px, pz)) { this.seg++; this.along = 0; }   // (the last test: the sub is already nearer to the next leg, as on a leg that folds back)
      else { this.along = Math.max(0, t); break; }
    }
    if (this.seg >= n - 2) { const i = n - 2, dx = P[2 * i + 2] - P[2 * i], dz = P[2 * i + 3] - P[2 * i + 1], L = Math.hypot(dx, dz) || 1; this.along = clamp(((px - P[2 * i]) * dx + (pz - P[2 * i + 1]) * dz) / L, 0, L); }
    const i = this.seg, L = Math.hypot(P[2 * i + 2] - P[2 * i], P[2 * i + 3] - P[2 * i + 1]);
    this.rem = Math.max(0, L - this.along) + this.suffix[i + 1];
    this.dEnd = Math.hypot(this.tx - px, this.tz - pz);
  }
  /** envelope of the climb along the direction (dx, dz) from (px, pz): the depth the sub has to be at now to clear the ground ahead; also the distance of the worst point */
  _envelope(px, pz, dx, dz, Lv, w, C) {
    const c = this.cfg, nx = -dz, nz = dx, cap = -c.surface - 0.5; let req = -1e9, worst = 0;
    for (let k = 0; k < FR.length; k++) {
      const d = FR[k] * Lv, x = px + dx * d, z = pz + dz * d;
      let g = w.floor(x, z); const g1 = w.floor(x + nx * HWID, z + nz * HWID), g2 = w.floor(x - nx * HWID, z - nz * HWID); if (g1 > g) g = g1; if (g2 > g) g = g2;
      let top = g + C; if (top > cap && g + c.hardClear <= cap) top = cap;   // shallow water: all the room there is, down to hardClear under the keel
      const r = top - c.slope * d;
      if (r > req) { req = r; worst = d; }
    }
    this.worst = worst;
    return req;
  }

  step(dt, s, w) {
    const c = this.cfg, o = this.out, p = s.pos;
    this.t += dt;
    if (this.state === 'idle') return o;
    const st = s.stats, tt = powerOf(st.thrust, s.tweaks ? s.tweaks.thrust : 1), vtop = vtopOf(tt), mo = s.motor;
    const gx = s.gvel.x, gz = s.gvel.z, gs = Math.hypot(gx, gz), sp = s.speed;
    const yMax = -c.surface, yMin = -(s.maxDepth - c.wall);
    this._progress(p.x, p.z);

    // ---- contacts and being stuck ----
    if (this.state !== 'cruise') this.bumpSeen = s.bumpN;   // contacts while backing off or waiting are the same contact
    if (s.bumpN !== this.bumpSeen) {
      this.bumpSeen = s.bumpN;
      if (this.state === 'cruise') { this.state = 'recover'; this.recoverT = 0; this.cleanT = 0; this.attempts++; }
    }
    if (this.state === 'cruise') {
      this.cleanT += dt; if (this.cleanT > 60) this.attempts = 0;
      if (gs < 0.5 && this.cmdLoad > 0.3 && s.phi > 0.9 && !mo.overheated) { this.stuckT += dt; if (this.stuckT > 10) { this.stuckT = 0; this.state = 'recover'; this.recoverT = 0; this.attempts++; } } else this.stuckT = Math.max(0, this.stuckT - dt);
    }
    if (this.state === 'recover') {
      this.recoverT += dt;
      o.thrust = this.recoverT < 2.2 ? -0.45 : 0; o.turn = 0; o.rise = this.recoverT < 2.5 ? 0.6 : 0; o.look = 0;
      if (this.recoverT > 3) {
        if (this.attempts > c.maxAttempts) { this.failed = 'stuck'; this.state = 'idle'; o.thrust = o.rise = 0; return o; }
        const fx = s.fwd ? s.fwd.x : Math.sin(s.yaw), fz = s.fwd ? s.fwd.z : Math.cos(s.yaw);
        this.replan = { x: p.x + fx * 4, z: p.z + fz * 4, r: 40, rin: 18 };   // the spot of the contact is closed for the next plan (no leg within 18 m, no cell within 40 m)
        this.state = 'wait';
      }
      return o;
    }
    if (this.state === 'wait') { o.thrust = 0; o.turn = 0; o.rise = 0; o.look = 0; return o; }   // the caller plans a new route and calls setRoute (or ends)

    // ---- arrival and holding ----
    if (this.state === 'cruise' && this.dEnd < c.arriveR) { this.state = 'hold'; this.arrived = true; this.gov.reset(); }
    else if (this.state === 'hold' && this.dEnd > c.hold) { this.state = 'cruise'; this.arrived = false; this.pts = Float64Array.of(p.x, p.z, this.tx, this.tz); this.n = 2; this.suffix = Float64Array.of(this.dEnd, 0); this.seg = 0; this.along = 0; }

    // ---- surface start: dive first ----
    const wet = s.phi >= 0.85 && p.y < -3.2;

    // ---- desired course ----
    let yawDes = s.yaw, loadCap = 1, speedGoal = 0;
    if (this.state === 'hold') {
      const ex = this.tx - p.x, ez = this.tz - p.z, fx = s.flow.x, fz = s.flow.z;
      let ux = -fx + clamp(0.2 * ex, -1.6, 1.6), uz = -fz + clamp(0.2 * ez, -1.6, 1.6);
      const um = Math.hypot(ux, uz);
      if (um > 0.35) { yawDes = Math.atan2(ux, uz); speedGoal = Math.min(um, 0.35 * vtop); } else { speedGoal = 0; yawDes = s.yaw; }
      this.crab = 0;
    } else {
      this._aim(p.x, p.z, clamp(2.2 * Math.max(gs, 3) + 20, 30, 80));
      let dx = this.aimX - p.x, dz = this.aimZ - p.z; const dm = Math.hypot(dx, dz);
      if (dm < 1) { dx = Math.sin(s.yaw); dz = Math.cos(s.yaw); } else { dx /= dm; dz /= dm; }
      // a wall ahead: the best course round it
      if (this.avoidT > 0) { this.avoidT -= dt; const ca = Math.cos(this.avoidA), sa = Math.sin(this.avoidA), ex = dx * ca - dz * sa, ez = dx * sa + dz * ca; dx = ex; dz = ez; }
      // crab angle against the current
      const vw = Math.max(2, sp, 0.35 * vtop), cross = s.flow.x * -dz + s.flow.z * dx;
      const a = Math.asin(clamp(-cross / vw, -0.8, 0.8)), ca = Math.cos(a), sa = Math.sin(a);
      this.crab = a;
      yawDes = Math.atan2(dx * ca + -dz * sa, dz * ca + dx * sa);
      // terrain probes (10 Hz)
      this.probeT -= dt;
      if (this.probeT <= 0) {
        this.probeT = 0.1;
        const Lv = clamp(Math.max(gs, 4) * 13, 70, 200), near = this.hasY && this.dEnd < 150, C = near ? 5 : c.clearance;
        let req = this._envelope(p.x, p.z, dx, dz, Lv, w, C);
        this.wall = false;
        if (req > yMax - 0.5 && !(this.hasY && near)) {   // too tall to climb over: another course, or a new route
          this.wall = true; let found = false;
          for (let k = 0; k < ANG.length; k++) {
            const ca2 = Math.cos(ANG[k]), sa2 = Math.sin(ANG[k]), r2 = this._envelope(p.x, p.z, dx * ca2 - dz * sa2, dx * sa2 + dz * ca2, Lv, w, C);
            if (r2 <= yMax - 1) { this.avoidA = ANG[k]; this.avoidT = 3; found = true; break; }
          }
          if (!found) {
            const d = this.worst || 40;
            if (!this.replan && this.t - (this.lastReplan || -99) > 8) { this.replan = { x: p.x + dx * d, z: p.z + dz * d, r: 70, rin: 60 }; this.lastReplan = this.t; }
            if (d < 90) {
              this.waitCount = this.t - (this.lastWait || -99) < 25 ? this.waitCount + 1 : 1; this.lastWait = this.t;
              if (this.waitCount > 3) { this.failed = 'stuck'; this.state = 'idle'; o.thrust = o.turn = o.rise = o.look = 0; return o; }
              this.state = 'wait'; o.thrust = o.turn = o.rise = o.look = 0; return o;
            }   // the wall is close and no way round it yet: hold still until the new route arrives
          }
        }
        this.yReq = req;
        const pref = this.hasY && near ? this.ty : -c.cruiseDepth;
        this.yDes = clamp(Math.max(req, pref), yMin, this.hasY && near ? -2 : yMax);
      }
      loadCap = this.wall ? 0.4 : 1;
    }

    // ---- heading loop ----
    const e = wrapPi(yawDes - s.yaw); this.yawErr = e;
    const tk = st.turn * (s.tweaks ? s.tweaks.turn : 1), phi = Math.max(s.phi, 0.05), eff = 0.45 + 0.55 * Math.min(1, sp / 4);
    const A = 2.4 * eff * tk * phi, damp = Math.exp(-dt * 2.6);
    const rmax = 0.55 * tk, rGoal = clamp(1.1 * e, -rmax, rmax);
    const rTarget = s.yawRate + 0.6 * (rGoal - s.yawRate);
    o.turn = clamp(-((rTarget / damp) - s.yawRate) / Math.max(A * dt, 1e-6), -1, 1);
    if (this.state === 'hold' && speedGoal === 0) o.turn = 0;
    if (!wet) o.turn = 0;

    // ---- speed ----
    const gv = s.motor.gain || HEAT_GAIN, cv = s.motor.cool || HEAT_COOL;
    let load;
    if (this.state === 'hold') { load = speedGoal / vtop; this.gov.reset(); }
    else {
      load = this.gov.command(mo.heat, mo.overheated, Math.min(c.speed, loadCap), gv, cv);
      const vAllow = Math.max(1.4, 0.4 * (this.dEnd - 8)); load = Math.min(load, vAllow / vtop);
      load *= clamp(1.35 - Math.abs(e) / 1.05, 0.3, 1);   // turning hard: ease off (the hull turns in its own circle)
    }
    if (!wet) load = Math.min(load, 0.3);
    if (this.state === 'hold' && Math.abs(e) > 0.6) load = 0;
    this.cmdLoad = load;
    const vT = load * vtop;
    o.thrust = clamp(throttleFor(vT, tt) + clamp(0.5 * (vT - sp) / vtop, -0.1, 0.1), 0, 1);
    if (vT <= 0) o.thrust = 0;
    this.load = sp / vtop;

    // ---- depth loop ----
    let yDes = this.yDes;
    if (this.state === 'hold') {
      const near = this.hasY ? this.ty : -c.cruiseDepth; const g = w.floor(p.x, p.z);
      yDes = clamp(Math.max(near, g + 5), yMin, -2);
    }
    if (!wet) yDes = Math.min(yDes, -5.5);
    const dy = yDes - p.y, vzMax = Math.max(1.2, Math.min(0.45 * sp, 3.5));
    const vz = clamp(0.35 * dy, -vzMax, vzMax);
    const th = sp > 2.2 && wet ? clamp(Math.asin(clamp(vz / sp, -0.5, 0.5)), -0.42, 0.42) : 0;
    const mk = Math.sqrt(tk), pLim = 1.2 * mk, pr = clamp(1.6 * (th - s.pitch), -0.45 * mk, 0.45 * mk);
    const pT = s.pitchRate + 0.6 * (pr - s.pitchRate);
    o.look = s.phi > 0.5 ? -((pT / damp) - s.pitchRate) / (0.0094 * mk * Math.max(s.phi, 0.05)) : 0;
    o.look = clamp(o.look, -400, 400);
    o.rise = clamp(0.9 * (vz - s.gvel.y), -1, 1);
    if (p.y - w.floor(p.x, p.z) < c.minClear && this.state !== 'hold') o.rise = Math.max(o.rise, 0.8);
    if (!wet && p.y > -4.5) o.rise = -1;

    // ---- eta ----
    if (this.state === 'cruise') {
      const along = gs * Math.cos(Math.atan2(gx, gz) - Math.atan2(this.aimX - p.x, this.aimZ - p.z));
      const nominal = Math.max(1.5, neutralLoad(gv, cv) * vtop * Math.min(c.speed, 1));
      this.vAvg = this.vAvg ? this.vAvg + (Math.max(0, along) - this.vAvg) * (1 - Math.exp(-dt / 60)) : nominal;
      this.eta = this.rem / Math.max(1.5, this.vAvg);
    } else if (this.state === 'hold') this.eta = 0;
    return o;
  }
}
