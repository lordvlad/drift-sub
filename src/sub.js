import * as THREE from 'three';
import { bus } from './bus.js';
import { registerSetting } from './settings.js';
import { sea } from './sea.js';
import { HEAT_FROM, HEAT_GAIN, HEAT_COOL, HEAT_RELEASE, HEAT_CAP, HEAT_CAP_SPEED, HEAT_CRAWL } from './autopilot/heat.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
/** Motor overheating. Heat rises when the sub runs above HEAT_FROM of its full-power top speed (boost about doubles that), cools faster the slower it goes. The constants live in autopilot/heat.js (the autopilot's duty cycle and its offline model use the same numbers). */
/** debug settings (src/settings.js): burst = thrust factor while boosting (default 1.6), heat = motor heat on, damage = hull damage on (off: nothing ever raises `damage`) */
const DBG = { burst: 1.6, heat: true, damage: true };
registerSetting({ id: 'sub.burst', group: 'Sub', label: 'Burst thrust factor (x, 1.6 = normal)', type: 'number', min: 1, max: 6, step: 0.1, value: 1.6, apply: (v) => { DBG.burst = v; } });
registerSetting({ id: 'sub.heat', group: 'Sub', label: 'Motor heat', type: 'bool', value: true, apply: (v) => { DBG.heat = v; } });
registerSetting({ id: 'sub.damage', group: 'Sub', label: 'Hull damage (off = invulnerable)', type: 'bool', value: true, apply: (v) => { DBG.damage = v; } });
/** Surface physics (see Sub._medium): trimB = buoyancy factor B while floating (surface trim, 1 = neutral), airDrag / gravity = scales, entry drag spike */
const GRAV = 9.81;
const SURF = { trimB: 1.35, airDrag: 1, gravity: 1 };
registerSetting({ id: 'surface.trim', group: 'Surface', label: 'Surface trim buoyancy B (x, 1 = neutral; floats with a quarter of the hull out at 1.35)', type: 'number', min: 1, max: 2.5, step: 0.05, value: 1.35, apply: (v) => { SURF.trimB = v; } });
registerSetting({ id: 'surface.airdrag', group: 'Surface', label: 'Air drag (x)', type: 'number', min: 0, max: 8, step: 0.1, value: 1, apply: (v) => { SURF.airDrag = v; } });
registerSetting({ id: 'surface.gravity', group: 'Surface', label: 'Gravity (x, 9.81 m/s² out of the water)', type: 'number', min: 0, max: 3, step: 0.05, value: 1, apply: (v) => { SURF.gravity = v; } });
let surfacedSeen = false;   // the 'drift-surfaced' key (the first time any sub floats), cached
try { surfacedSeen = localStorage.getItem('drift-surfaced') === '1'; } catch { /* no storage */ }
const wrapPi = (a) => a - 6.283185307179586 * Math.round(a / 6.283185307179586);
/**
 * Colliders that live in modules the Sub must not import (the sea ice floes of src/seaice.js, set by features/seaice.js): `floes` = { collide(pos, vel, hull) -> impact speed, hit: { x, y, z } of the contact,
 * min: the speed (m/s) from which it hurts, k: its hardness }. They work on the ground velocity like the fauna colliders; a touch under `min` only pushes the hull out.
 */
export const EXTRA = { floes: null };
const _fo = { x: 0, y: 0, z: 0, speed: 0, depth: 0 };   // scratch for field.currents.at
const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };

export class Sub {
  constructor(model) {
    this.model = model; this._d = 0;
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.fwd = new THREE.Vector3(0, 0, 1);
    this.yaw = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.pitchRate = 0;
    this.throttle = 0; this.omega = 0; this.speed = 0; this.vf = 0; this.propAngle = 0;
    this.t = 0; this.touchedGround = 0; this.bumpN = 0;   // bumpN: contacts so far (every one cuts the engine; the autopilot counts them)
    this.propPos = new THREE.Vector3(); this.limit = 0;
    /** surface state (see _medium), read by everyone: phi = submerged fraction 0..1 (1 = fully under), water = waterline height under the sub (m), air = hull centre above that (m, negative under),
     *  airborne = phi < 0.05 and not touching the ground, floating = at the waterline (|air| < 1.2 R, not airborne, surface trim on or phi < 0.95) */
    this.phi = 1; this.airborne = false; this.floating = false; this.water = 0; this.air = -99;
    this.phiProp = 1; this.sBow = 1; this.sStern = 1; this.sPort = 1; this.sStar = 1;   // submersion of the bow, stern, port and starboard samples and of the propeller
    this.trim = 0; this.trimOn = false; this.riseHold = 0;   // surface trim: B eases to SURF.trimB while the rise lever is held near the waterline
    this.grounded = false; this.beachT = 0; this._n = [0, 1, 0]; this._gn = [0, 1, 0];
    this.B = 1; this.trimK = 0; this._kAir = 0; this._phiPrev = 1;
    this._in = true; this._airT = 0; this._apex = 0; this._airPrev = -99; this.leaps = 0; this.apexBest = 0;
    this.damage = 0; this.depthCap = 60; this.maxDepth = 60; this.stats = { thrust: 1, turn: 1, fragility: 1, lateral: false };
    this.radius = model.radius ?? 0.9; this.hull = model.hull; this.latThrottle = 0; this.hurtFlash = 0; this.scrape = 0; this.hitCool = 0; this.hitCount = 0; this.hitSev = 0;
    /** small handling multipliers earned through the logbook (see features/logbook.js): turn, thrust, bump (hull damage taken), repair (self-repair rate). Each within ±15%. */
    this.tweaks = { turn: 1, thrust: 1, bump: 1, repair: 1 };
    /** pinned: a mini game holds the sub in place (it still turns and pitches; drift is braked to a stop, the motors push nothing) */
    this.pinned = false;
    /** ocean currents (src/currents.js, `field.currents`): `vel` / `speed` / `vf` are the motion THROUGH THE WATER (thrust, drag, propeller noise, bow wave, blur, gauge all use them);
     *  `flow` is the water's own velocity at the hull (m/s, horizontal; zero when pinned, in the air or over shallow water), `gvel` / `gspeed` the ground velocity (vel + flow: position, camera, contact),
     *  `current` = |flow|. The ground velocity is conserved while the water around the hull changes (see _flow), so a current never yanks the sub. */
    this.calm = false; this.flow = new THREE.Vector3(); this.gvel = new THREE.Vector3(); this.gspeed = 0; this.current = 0; this._lp = new THREE.Vector3(1e9, 0, 0);
    /** repairLock: the slow self-repair pauses (fleet.repairLock, set during the canyon run). forceRise: seconds left of an involuntary ascent (a mini game refreshes it): vertical input is overridden to a full rise, thrust is limited */
    this.repairLock = false; this.forceRise = 0;
    /** motor heat: heat 0..1 (overheated at 1, released at HEAT_RELEASE), capK thrust/speed cap multiplier (1 normal .. HEAT_CAP), gain/cool: current rates per second */
    this.motor = { heat: 0, overheated: false, capK: 1, gain: HEAT_GAIN, cool: HEAT_COOL };
  }
  /** hull damage 0..1; with the debug setting 'sub.damage' off nothing can raise it (repairs still lower it) */
  get damage() { return this._d; }
  set damage(v) { this._d = v > this._d && !DBG.damage ? this._d : v; }
  /** Swap in another submarine model (position, heading and velocity are kept). */
  setModel(model) { this.model = model; this.radius = model.radius ?? 0.9; this.hull = model.hull; }
  /** Apply the effective stats of the active sub (see fleet.js); the depth limit jumps to the new value, then eases with damage as usual. */
  setStats(st) {
    if (this.stats.id !== st.id && this.stats.id) { this.motor.heat = 0; this.motor.overheated = false; }   // each sub has its own motor
    this.stats = st; this.depthCap = st.maxDepth;
    if (!st.lateral) this.latThrottle = 0;
    this.maxDepth = st.maxDepth * (1 - 0.6 * this.damage);
  }
  /** impact at speed `spd` against something of hardness k (rock 1 .. sand 0.15). Gentle touches are free. */
  hit(spd, k) {
    this.bumped = true; this.bumpN++; this.throttle = 0;   // any contact cuts the engine (the controls reset the thrust lever, see main.js)
    if (!DBG.damage) return;   // invulnerable: the contact still cuts the engine (above), nothing else happens
    if (this.hitCool > 0 || spd < 0.6) return;
    this.hitCool = 0.35;
    this.damage = Math.min(1, this.damage + 0.03 * Math.pow(spd - 0.4, 1.3) * k * this.stats.fragility * this.tweaks.bump);
    this.hitSev = clamp(spd * k / 5, 0.1, 1); this.hurtFlash = Math.max(this.hurtFlash, 0.4 + this.hitSev * 0.6); this.hitCount++;
    bus.emit('hit', { speed: spd, k });
  }
  /** 0.15 (flat sand) .. 1 (rock): mirrors the seabed colouring, steep or rock-zone ground is hard */
  groundHardness(n, field) {
    const steep = clamp((0.93 - n[1]) / 0.12, 0, 1), rock = Math.max(steep, field.rockAt(this.pos.x, this.pos.z) * 0.55 * clamp((0.985 - n[1]) / 0.05, 0, 1));
    return 0.15 + 0.85 * rock;
  }
  _splash(dir, vrel) {
    const power = clamp(Math.abs(vrel) / 9, 0, 1);
    if (power >= 0.04) bus.emit('splash', { x: this.pos.x, y: this.water, z: this.pos.z, power, dir, vy: this.vel.y });
  }
  /**
   * The medium around the hull, once per step: waterline under the sub (`water`, `air`), the submerged fraction `phi` from bow, stern, port and starboard samples (each a
   * sphere of the hull radius against sea.waterline), the propeller's own submersion `phiProp`, then the surface trim (buoyancy B eases to SURF.trimB while the rise lever
   * is held for 0.6 s within 1.5 m of the waterline; diving eases it back), and the contract events (splash in / out, leap, surfaced).
   * Fully under: every sample is 1, B = 1 and nothing here changes the old neutral-hull behaviour.
   */
  _medium(dt, inRise, forced) {
    const p = this.pos, f = this.fwd, R = this.radius, st = this.stats, keel = st.keel || 0, hl = 0.6 * R, side = 0.7 * R;
    const w = this.water = sea.waterline(p.x, p.z), air = this.air = p.y - w, S = sea.state;
    if (p.y - keel + hl + R < -1.06 * S.amp * (1 + S.gust)) {   // even the highest sample is below the deepest trough: fully under
      this.phi = 1; this.phiProp = 1; this.sBow = this.sStern = this.sPort = this.sStar = 1;
    } else {
      const yb = p.y - keel, inv = 0.5 / R, rx = -Math.cos(this.yaw), rz = Math.sin(this.yaw);   // keel: how far the displaced volume sits below the hull centre (the drone floats high)
      const hx = f.x * hl, hy = f.y * hl, hz = f.z * hl, sx = rx * side, sz = rz * side;
      this.sBow = clamp(0.5 + (sea.waterline(p.x + hx, p.z + hz) - (yb + hy)) * inv, 0, 1);
      this.sStern = clamp(0.5 + (sea.waterline(p.x - hx, p.z - hz) - (yb - hy)) * inv, 0, 1);
      this.sPort = clamp(0.5 + (sea.waterline(p.x - sx, p.z - sz) - yb) * inv, 0, 1);
      this.sStar = clamp(0.5 + (sea.waterline(p.x + sx, p.z + sz) - yb) * inv, 0, 1);
      this.phi = (this.sBow + this.sStern + this.sPort + this.sStar) * 0.25;
      const pp = this.propPos, ph = clamp(R * 0.3, 0.1, 0.35);
      this.phiProp = clamp(0.5 + (sea.waterline(pp.x, pp.z) - pp.y) * 0.5 / ph, 0, 1);
    }
    const phi = this.phi;
    // crossings of the hull: splash events with a power from the vertical speed relative to the waterline (hysteresis, so bobbing does not chatter)
    const vrel = this._airPrev > -50 && dt > 1e-4 ? (air - this._airPrev) / dt : 0; this._airPrev = air;
    if (this._in && phi < 0.4) { this._in = false; this._splash('out', vrel); }
    else if (!this._in && phi > 0.6) { this._in = true; this._splash('in', vrel); }
    // airborne arcs: the apex is measured above the waterline, 'leap' fires when the arc ends
    const was = this.airborne;
    this.airborne = phi < 0.05 && !this.grounded;
    if (this.airborne) { this._airT += dt; if (air > this._apex) this._apex = air; }
    else if (was) {
      if (this._airT >= 0.25) { this.leaps++; this.apexBest = Math.max(this.apexBest, this._apex); bus.emit('leap', { height: this._apex, t: this._airT }); }
      this._airT = 0; this._apex = 0;
    }
    // surface trim: rise lever held 0.6 s near the waterline -> B eases to trimB; the lever then only holds it there. Lowering the lever (diving) eases B back to 1 with a gurgle.
    const near = air > -1.5;
    if (inRise < -0.05 || !near) {
      if (this.trimOn && near && this.trim > 0.4) bus.emit('gurgle', { x: p.x, y: w, z: p.z });
      this.trimOn = false; this.riseHold = 0;
    } else if (inRise > 0.05 && !forced) { this.riseHold += dt; if (this.riseHold >= 0.6) this.trimOn = true; }
    else if (!this.trimOn) this.riseHold = 0;
    this.trim += ((this.trimOn ? 1 : 0) - this.trim) * (1 - Math.exp(-dt * (this.trimOn ? 3 : 4)));
    const tb = Math.min(SURF.trimB, st.buoyMax || 99);
    this.trimK = tb > 1 ? this.trim * clamp(1 - Math.max(0, -air - 0.5 * R), 0, 1) : 0;   // full strength from the waterline down to the hull top, fading out over the next metre
    let B = 1 + (tb - 1) * this.trimK;
    this.B = B;
    this.floating = !this.airborne && Math.abs(air) < R * 1.2 && (this.trim > 0.5 || phi < 0.95);
    if (this.floating && !surfacedSeen) {
      surfacedSeen = true;
      try { localStorage.setItem('drift-surfaced', '1'); } catch { /* no storage */ }
      bus.emit('surfaced', {});
    }
  }
  /**
   * Ocean currents, once per step before the forces: the water velocity at the hull (`flow`) from field.currents, scaled by how much of the hull is in the water (a leap carries no current,
   * a floating hull the surface current). Pinned subs (mini games) and `calm` ones (the canyon run) ignore currents. The sub keeps its GROUND velocity while the water around it changes (it enters a current at rest
   * and is then accelerated by drag: no jerk), except after a teleport (the position moved by more than 30 m since the last step).
   */
  _flow(field, gh) {
    const v = this.vel, p = this.pos, w = this.flow, cu = field.currents;
    let fx = 0, fz = 0;
    if (cu && !this.pinned && !this.calm) {
      cu.at(p.x, p.y, p.z, _fo, gh);
      if (_fo.speed > 0) { const k = sstep(0.05, 0.5, this.phi); fx = _fo.x * k; fz = _fo.z * k; }
    }
    const dx = p.x - this._lp.x, dz = p.z - this._lp.z;
    if (dx * dx + dz * dz < 900) { v.x += w.x - fx; v.z += w.z - fz; }
    w.set(fx, 0, fz); this.current = Math.hypot(fx, fz);
  }
  /**
   * A collider took speed off the ground velocity (v0 is the velocity before it, `this.vel` the one after, both in the ground frame): the impact that counts is only the part along the
   * push-back that the sub brings through the water itself (+ `extra` m/s for a collider that moves), never more than `bump`.
   */
  _rel(bump, x0, y0, z0, extra) {
    const v = this.vel, w = this.flow, dx = v.x - x0, dy = v.y - y0, dz = v.z - z0, m = Math.hypot(dx, dy, dz);
    if (m < 1e-6) return bump;
    const through = -((x0 - w.x) * dx + y0 * dy + (z0 - w.z) * dz) / m;   // inward speed of the water-relative velocity (the push-back points out of the obstacle)
    return Math.min(bump, Math.max(0, through) + extra);
  }
  update(dt, input, terrain, field, fauna) {
    this.t += dt;
    const forced = this.forceRise > 0;
    if (forced) this.forceRise = Math.max(0, this.forceRise - dt);
    const inThrust = forced ? Math.min(input.thrust, 0.25) : input.thrust, inRise = forced ? 1 : input.rise;
    this._medium(dt, inRise, forced);
    const phi = this.phi;
    const gh = field.heightAt(this.pos.x, this.pos.z);
    this._flow(field, gh);
    const wf = this.flow, flowing = this.current > 0;
    const sp = this.vel.length();
    const eff = 0.45 + 0.55 * Math.min(1, sp / 4);
    // angular inertia: key torque + mouse impulses, exponential damping
    const tk = this.stats.turn * this.tweaks.turn, mk = Math.sqrt(tk);   // agile subs: stronger torque and higher rate limits (mouse a little less so)
    this.yawRate += (-input.turn * 2.4 * eff * tk) * dt * phi - input.takeLookX() * 0.0094 * input.sens * mk * phi;   // rudder and steering need water (phi = submerged fraction)
    this.pitchRate += -input.takeLookY() * 0.0094 * input.sens * mk * phi;
    if (phi < 1) {   // at the waterline the bow / stern submersion tilts the hull with the waves; in the air the nose follows the velocity like a dart
      const vv = this.vel, kAir = clamp((1 - phi - 0.5) * 2, 0, 1);
      this.pitchRate += 10 * (this.sBow - this.sStern) * dt / (1 + vv.y * vv.y * 0.16);   // (a hull ploughing through the surface at speed is not turned by it)
      if (kAir > 0 && sp > 0.8) this.pitchRate += wrapPi(Math.atan2(vv.y, Math.hypot(vv.x, vv.z)) - this.pitch) * 10 * kAir * dt;
      this._kAir = kAir;
    } else this._kAir = 0;
    const damp = Math.exp(-dt * 2.6);
    this.yawRate = clamp(this.yawRate * damp, -1.5 * tk, 1.5 * tk);
    const pLim = 1.2 * mk * (1 + this._kAir);
    this.pitchRate = clamp(this.pitchRate * damp, -pLim, pLim);
    this.yaw += this.yawRate * dt;
    this.pitch += this.pitchRate * dt;
    if (Math.abs(this.pitchRate) < 0.05) this.pitch -= this.pitch * 0.1 * dt * phi;           // gentle self-righting
    if (this.pitch > 1.2) { this.pitch = 1.2; this.pitchRate = Math.min(0, this.pitchRate); }
    if (this.pitch < -1.2) { this.pitch = -1.2; this.pitchRate = Math.max(0, this.pitchRate); }

    // motor spool
    const target = inThrust >= 0 ? inThrust : inThrust * 0.45;
    this.throttle += (target - this.throttle) * (1 - Math.exp(-dt * 1.5));
    // sideways thrusters (manoeuvring kit): same spool-up as the main motor, thrust along the right vector
    const latTarget = this.stats.lateral ? clamp(input.strafe || 0, -1, 1) : 0;
    this.latThrottle += (latTarget - this.latThrottle) * (1 - Math.exp(-dt * 1.5));

    const cp = Math.cos(this.pitch);
    this.fwd.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    const f = this.fwd, v = this.vel;
    const vf = v.dot(f);
    const lx = v.x - f.x * vf, ly = v.y - f.y * vf, lz = v.z - f.z * vf;
    const lm = Math.hypot(lx, ly, lz);
    // motor heat (see HEAT_*): load is the actual speed against this sub's full-power top speed (no boost). Overheated = capped thrust and a speed limit, no boost.
    const mo = this.motor, st = this.stats, tt = 5.2 * st.thrust * this.tweaks.thrust;
    const vtop = (Math.sqrt(0.1024 + 0.14 * tt) - 0.32) / 0.07, vcap = Math.max(HEAT_CRAWL, HEAT_CAP_SPEED * vtop);
    const load = sp / vtop, th = Math.max(0, this.throttle);
    mo.gain = HEAT_GAIN * (st.heatGain ?? 1); mo.cool = HEAT_COOL * (st.coolRate ?? 1);
    const hot = clamp((load - HEAT_FROM) / (1 - HEAT_FROM), 0, 2), calm = 1 - clamp(Math.max(load, th * 0.6), 0, 1);
    mo.heat = DBG.heat ? clamp(mo.heat + (mo.gain * hot - mo.cool * (0.15 + 0.85 * calm)) * dt, 0, 1) : 0;
    if (!mo.overheated && mo.heat >= 1) mo.overheated = true; else if (mo.overheated && mo.heat <= HEAT_RELEASE) mo.overheated = false;
    mo.capK += ((mo.overheated ? HEAT_CAP : 1) - mo.capK) * (1 - Math.exp(-dt * (mo.overheated ? 1.2 : 0.8)));
    const boost = input.boost && !mo.overheated, over = clamp((1 - mo.capK) / (1 - HEAT_CAP), 0, 1);
    this.boosting = !!boost;   // read by the fauna (dolphins riding the bow wave leave when the sub boosts)
    const thrust = this.throttle * tt * (boost ? DBG.burst : 1) * mo.capK;
    const along = thrust * this.phiProp - phi * (0.32 * vf + 0.035 * vf * Math.abs(vf)) - over * 2.5 * Math.max(0, vf - vcap) * phi;
    const latK = (1.5 + 0.25 * lm) * phi;
    // water entry: a drag spike while the submerged fraction ramps up (the hull slams the surface); in the air only a small quadratic drag
    const entry = 0.11 * clamp((phi - this._phiPrev) / Math.max(dt, 1e-4) * 0.6, 0, 1), cAir = 0.006 * SURF.airDrag * (1 - phi);
    this._phiPrev = phi;
    // gravity -g always, buoyancy +g * phi * B: zero net force while fully under at B = 1 (the old neutral hull)
    const gnet = GRAV * SURF.gravity * (phi * this.B - 1);
    let ax = f.x * along - lx * latK - v.x * sp * (entry + cAir), ay = f.y * along - ly * latK + inRise * 2.4 * (forced ? 3.2 : 1) * phi * (1 - this.trimK) + gnet - v.y * sp * (entry + cAir), az = f.z * along - lz * latK - v.z * sp * (entry + cAir);
    const rx0 = -Math.cos(this.yaw), rz0 = Math.sin(this.yaw), lat = this.latThrottle * 4.2 * this.stats.thrust * this.phiProp;
    ax += rx0 * lat; az += rz0 * lat;
    ay -= v.y * (0.5 * (inRise !== 0 ? 0 : 0.3) * phi + 10 * phi * (1 - phi) / (1 + v.y * v.y * 0.5));   // a touch of extra vertical damping when hovering; the hull at the waterline damps its slow heave (not a fast climb out)
    if (this.pinned) { ax = -v.x * 4; ay = -v.y * 4 + gnet; az = -v.z * 4; }   // held in place: brake whatever drift is left (a pinned hull still floats)

    // ground cushion + contact (stats.cushion: how far above the seabed the soft push starts; a mini drone gets a short one so it fits narrow gaps)
    // clearances are measured from the hull capsule (hull.js, `radius` stays the sphere of the buoyancy samples) to the plane of the ground under its centre, along the ground normal
    const H = this.hull.place(this.pos, this.pitch, this.yaw, this.roll), c = H.c, CU = this.stats.cushion ?? 2.5;
    const gn = field.normalAt(c.x, c.z, this._gn), clear = (c.y - field.heightAt(c.x, c.z)) * gn[1] - H.support(gn[0], gn[1], gn[2]);
    if (clear < CU) {
      const push = (CU - clear) * 2.2;
      ax += gn[0] * push; ay += gn[1] * push; az += gn[2] * push;
      // the cushion usually softens a landing, but ploughing into the seabed still thumps the hull
      const vin = v.x * gn[0] + v.y * gn[1] + v.z * gn[2];   // through the water; a current's own push is never an impact: only the part of the approach that the sub brings itself counts
      const imp = flowing ? Math.min(-(vin + wf.x * gn[0] + wf.z * gn[2]), Math.max(0, -vin)) : -vin;
      if (clear < 0.1 && imp > 0.8) this.hit(imp, this.groundHardness(gn, field));
    }
    v.x += ax * dt; v.y += ay * dt; v.z += az * dt;
    if (st.vyCap && this.air > -2 && v.y > st.vyCap) v.y = st.vyCap;   // the mini drone never climbs fast enough near the surface to leave the water
    this.pos.addScaledVector(v, dt);
    if (flowing) { this.pos.x += wf.x * dt; this.pos.z += wf.z * dt; }   // ground motion = through the water + the water's own motion
    if (st.vyCap) { const top = sea.waterline(this.pos.x, this.pos.z) + 0.05 + (st.keel || 0) * 0.2; if (this.pos.y > top) { this.pos.y = top; if (v.y > 0) v.y = 0; } }   // the drone rides the waves: it can never get airborne

    // hard contact: the hull may press 5 cm into the ground plane (the seabed mesh is a 1.6 m grid over the true height field), never deeper
    c.copy(this.pos).add(H.off);
    const gh2 = field.heightAt(c.x, c.z), n2 = field.normalAt(c.x, c.z, this._gn), low = (H.support(n2[0], n2[1], n2[2]) - 0.05) / Math.max(n2[1], 0.2);   // centre height over the ground at contact
    this.grounded = false;
    if (c.y < gh2 + low) {
      const n = n2;
      this.pos.y += gh2 + low - c.y; c.y = gh2 + low; this.grounded = true;
      const vnw = v.x * n[0] + v.y * n[1] + v.z * n[2], vn = flowing ? vnw + wf.x * n[0] + wf.z * n[2] : vnw;   // vn: against the ground, vnw: through the water
      if (vn < 0) {
        const imp = flowing ? Math.min(-vn, Math.max(0, -vnw)) : -vn;   // the current never counts against the player: a hull that only drifts into the ground just stops
        v.x -= n[0] * vn * 1.1; v.y -= n[1] * vn * 1.1; v.z -= n[2] * vn * 1.1; this.touchedGround = Math.min(1, imp / 3);
        // how rocky is this patch? mirrors the seabed colouring: steep or rock-zone ground is hard, flat sand is soft
        const settle = GRAV * SURF.gravity * Math.max(0, 1 - phi * this.B) * dt * 1.5;   // a hull resting partly out of the water sinks into the ground by one step of gravity every frame: no impact, and no engine cut, or a beached sub could never back off (fully submerged: 0, as before)
        if ((!flowing || imp > 0.02) && imp > settle) this.hit(imp, this.groundHardness(n, field));
      }
    }
    // beaching: aground with most of the hull out of the water, sand drags the hull; stuck for 2 s, it slides slowly back down the slope into the water
    if (this.grounded && phi < 0.3) {
      this.beachT += dt;
      const k = Math.exp(-dt * 3); v.x *= k; v.z *= k;
      if (this.beachT > 2) {
        const n = field.normalAt(this.pos.x, this.pos.z, this._n), hm = Math.hypot(n[0], n[2]);
        if (hm > 0.005) { v.x += (n[0] / hm) * 1.2 * dt; v.z += (n[2] / hm) * 1.2 * dt; }
      }
    } else this.beachT = Math.max(0, this.beachT - dt * 2);
    // colliders (rocks, coral, whales) work on the ground velocity; what they take away comes off the through-water velocity. They push the hull centre; the sub moves with it
    if (flowing) { v.x += wf.x; v.z += wf.z; }
    c.copy(this.pos).add(H.off);
    const bx = v.x, by = v.y, bz = v.z;
    let bump = terrain.collide(c, v, H);
    if (bump > 0 && flowing) bump = this._rel(bump, bx, by, bz, 0);
    if (bump > 0) this.hit(bump, terrain.impactK);
    const wx = v.x, wy = v.y, wz = v.z;
    let whump = fauna ? fauna.collide(c, v, H) : 0;   // whales are big and do not step aside
    if (whump > 0 && flowing) whump = this._rel(whump, wx, wy, wz, 1.5);
    if (whump > 0) this.hit(whump, 0.7);
    const fl = EXTRA.floes;
    if (fl) {   // sea ice: plates do not drift, so the impact is the ground speed against them (no current discount); gentle touches only push
      const ih = fl.collide(c, v, H);
      if (ih >= fl.min) { this.hit(ih, fl.k); bus.emit('splash', { x: fl.hit.x, y: sea.waterline(fl.hit.x, fl.hit.z), z: fl.hit.z, power: clamp(ih / 16, 0.05, 0.5), dir: 'out', vy: clamp(ih * 0.6, 1, 6) }); }
    }
    if (flowing) { v.x -= wf.x; v.z -= wf.z; }
    this.pos.copy(c).sub(H.off);
    // seaweed scrapes the hull while ploughing through it
    const wc = this.speed > 0.3 ? terrain.weedContact(c, H) : 0;
    this.scrape += ((wc ? 1 : 0) - this.scrape) * (1 - Math.exp(-dt * 4));
    if (wc) this.damage = Math.min(1, this.damage + dt * 0.0028 * (0.4 + this.speed) * Math.min(wc, 4) * this.stats.fragility);
    this.hitCool = Math.max(0, this.hitCool - dt); this.hurtFlash = Math.max(0, this.hurtFlash - dt * 1.6);
    if (!this.repairLock) this.damage = Math.max(0, this.damage - dt * this.tweaks.repair / 720);   // slow self-repair: a full wreck mends in about 12 minutes
    this.maxDepth += (this.depthCap * (1 - 0.6 * this.damage) - this.maxDepth) * (1 - Math.exp(-dt * 2));
    // depth limit: pressure wall. Soft push over the last 4 m, hard stop at the sub's depth cap.
    const deep = -this.pos.y - (this.maxDepth - 4);
    if (deep > 0) { v.y += deep * 2.2 * dt; if (v.y < 0) v.y *= Math.exp(-dt * deep * 0.8); }
    if (this.pos.y < -this.depthCap) { this.pos.y = -this.depthCap; v.y = Math.max(0, v.y); }
    this.limit = clamp((-this.pos.y - (this.maxDepth - 8)) / 8, 0, 1);
    // (the old ceiling at the surface is gone: the submersion model above lets the hull float, or leave the water)

    this.speed = v.length();
    this.vf = v.dot(f);
    this.gvel.set(v.x + wf.x, v.y, v.z + wf.z); this.gspeed = this.gvel.length(); this._lp.copy(this.pos);

    // propeller follows actual speed (plus a little for spool-up)
    const wTarget = Math.sign(this.throttle || this.vf) * Math.min(34, Math.abs(this.throttle) * 4 + Math.abs(this.vf) * 3.1);
    this.omega += (wTarget - this.omega) * (1 - Math.exp(-dt * 3.5));
    this.propAngle += this.omega * dt;

    // visuals
    const rx = -Math.cos(this.yaw), rz = Math.sin(this.yaw);   // right vector
    const slip = v.x * rx + v.z * rz;
    const rollT = phi < 1 ? clamp(-this.yawRate * 0.5 - slip * 0.05 - 1.6 * (this.sStar - this.sPort), -0.7, 0.7) : clamp(-this.yawRate * 0.5 - slip * 0.05, -0.5, 0.5);   // at the waterline the waves heel the hull (starboard side deeper = starboard side lifts)
    this.roll += (rollT - this.roll) * (1 - Math.exp(-dt * 3));
    const m = this.model.group;
    const bob = Math.sin(this.t * 0.8) * 0.04;
    m.position.copy(this.pos); m.position.y += bob;
    m.rotation.set(-this.pitch, this.yaw, this.roll + Math.sin(this.t * 0.6) * 0.012);
    this.model.prop.rotation.z = this.propAngle;
    this.model.disc.material.opacity = THREE.MathUtils.smoothstep(Math.abs(this.omega), 12, 32) * 0.28;
    m.updateMatrixWorld(true);
    this.propPos.set(0, 0, this.model.propZ ?? -1.78).applyMatrix4(m.matrixWorld);
  }
}
