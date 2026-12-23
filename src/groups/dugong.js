import * as THREE from 'three';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { DUGONG_SHEETS } from '../data/dugong-sheets.js';
import { dugongGeometry } from '../models/dugong.js';
import { registerModel } from '../models/registry.js';
import { Member } from './pinnipeds.js';
import { rngFor } from '../rng.js';
import { DEFER, FAST } from '../spawnplan.js';

/**
 * Dugong (Dugong dugon): a calm seagrass grazer, alone or as mother + calf (the "dugong" fauna group, one party at a time).
 * It lives at seagrass meadows (field.featuresNear 'meadow' places, field.meadowAt density): it cruises slowly over the meadow, nose down, muzzle on the seabed, and every 2-5 minutes
 * swims up to breathe, hangs at the surface for a few seconds and sinks back. It tolerates a slow sub (and now and then lifts its head to look at it), and drifts away from a fast one.
 * Without meadows nearby a dugong only now and then turns up on plain shallow sandy seabed. The calf follows the mother's flank. The members are the individually animated
 * `Member`s of the pinnipeds (src/groups/pinnipeds.js): body bend, tail beat (up-down here), flipper stroke, seabed probes. All meshes are allocated once.
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;

// sMin / sMax: seabed depth window for spawning and grazing; graze / travel [m/s]: speed while grazing and while moving between places; shy: alarm sensitivity (1 = reefs' fish);
// probes: [z, y, margin?] points on the underside (model units, nose +z) that must stay above the seabed (the muzzle gets a tiny margin: it touches the sand while grazing);
// chain: sphere-chain collision body [z, r]; mat: creature material (the tail beats up and down: axis y); f0 / f1: beat rate (rad/s) = f0 + f1 * speed; fl / fx: flipper stroke
// (see pinnipedMaterial)
export const DUGONGS = [
  { id: 'dugong', name: 'Dugong', cls: 'dugong', min: 2, max: 20, value: 140, weight: 1, len: [2.4, 3.0], calf: [1.1, 1.3], sMin: 3, sMax: 20,
    graze: [0.14, 0.3], travel: 1.1, cruise: [0.5, 1.0], burst: 2.4, acc: 0.5, dec: 0.5, turn: 0.6, bank: 0.5, shy: 0.6, ceil: 0.6, clear: 0.12,
    probes: [[0.49, -0.185, 0.02], [0.43, -0.165, 0.06], [0.3, -0.11], [0.1, -0.095], [-0.12, -0.088], [-0.3, -0.055], [-0.5, 0, 0.12]],
    chain: [[0.44, 0.07], [0.32, 0.09], [0.15, 0.1], [-0.05, 0.1], [-0.25, 0.07], [-0.4, 0.035]],
    mat: { amp: 0.04, freq: 1.5, wave: 2.6, axis: [0, 1, 0], from: 0 }, f0: 1.0, f1: 1.3, fl: 0.4, fx: 0.104, bend: { cap: [0.7, 0.6] },
    act: { night: 0.6, dawn: 1, morning: 1.1, day: 1.1, evening: 1 } },
];
const SP = DUGONGS[0];
const DRIFT = 0.1;   // share of the local water flow (drift.js) that carries a grazing dugong (Member.drift, applied in Member.drive)
const GAIN = 1.6;   // the vertex colours are authored for the model preview; the sea is darker
registerSpecies(DUGONGS);
registerSheets(DUGONG_SHEETS);

// ───────────────────────────── spawn sites ─────────────────────────────
const _b = {};
/** Plain shallow sandy seabed: gentle, no rock, reef, vent or canyon. */
function sandy(f, x, z) {
  if (f.rockAt(x, z) > 0.1 || f.reefAt(x, z) > 0.12) return false;
  const b = f.biomeAt(x, z, _b); if (b.bigreef > 0.05 || b.vent > 0.05 || b.magma > 0.05 || b.trench > 0.05 || b.cave > 0.1 || b.wreck > 0.1) return false;
  const sx = (f.heightAt(x + 5, z) - f.heightAt(x - 5, z)) / 10, sz = (f.heightAt(x, z + 5) - f.heightAt(x, z - 5)) / 10;
  return Math.hypot(sx, sz) < 0.14;
}
const inWindow = (f, x, z) => { const d = -f.heightAt(x, z); return d >= SP.sMin && d <= SP.sMax; };

// Planned sites per km2 and 10-minute window at multiplier 1, calibrated by simulation against the timer system this replaced: a sub cruising past four meadows (radius 30-55 m each)
// met 2.2 parties in 20 minutes on average; meadows are a tiny share of the ground, so MEADOW_DENS is large per km2 of ground. SAND: the rare party on plain sand when no meadow is near (the old 1 in 20
// attempts every ~14 s with a quiet sub), not measurable in a short run: kept at the estimate.
const MEADOW_DENS = 170, SAND_DENS = 2.3;
/** a site on a dense patch of a meadow, seabed inside the depth window; the old "densest of 6 samples" (density x R(0.8, 1)) becomes the chance that the site is taken: a stable roll of the site (pure) */
function meadowOk(plan, f, site) {
  const d = f.meadowAt(site.x, site.z);
  if (d < 0.3 || !inWindow(f, site.x, site.z)) return false;
  const r = rngFor(plan.seed, site.sid, 'acc');
  return r() < d * r.R(0.8, 1);
}
/** plain sandy seabed inside the depth window (the rare fallback) */
const sandOk = (f, site) => inWindow(f, site.x, site.z) && sandy(f, site.x, site.z);
/** the grazing area of a meadow site: the meadow whose disc holds it (the meadow's centre and 0.85 of its radius), else a patch around the site */
function meadowArea(f, site) {
  let best = null, bk = 2;
  for (const m of f.featuresNear(site.x, site.z, 0)) {
    if (m.type !== 'meadow') continue;
    const k = Math.hypot(site.x - m.x, site.z - m.z) / (m.r || 1);
    if (k < bk) { bk = k; best = m; }
  }
  return best ? { x: best.x, z: best.z, r: best.r * 0.85 } : { x: site.x, z: site.z, r: 35 };
}

// ───────────────────────────── the party ─────────────────────────────
class DugongParty {
  constructor(group, scene, geo) {
    this.group = group; this.sp = SP; this.id = SP.id;
    this.members = [new Member(scene, SP, geo), new Member(scene, SP, geo)];
    for (const m of this.members) m.drift = DRIFT;
    this.n = 0; this.active = false; this.rng = null; this.sid = ''; this.scan = 1.3;
    this.state = 'graze'; this.t = 0; this.st = 0; this.look = 0; this.air = 0; this.wp = null; this.wpT = 0; this.pickT = 0; this.area = { x: 0, z: 0, r: 20 }; this.grass = false; this.leaveJit = 0;
  }
  get live() { return this.members.slice(0, this.n); }
  /** put a mother (and maybe a calf) at `site` ({ x, z, sid, rng }; scripted spawns pass a debug site) grazing over `area` ({ x, z, r }); grass: a meadow (else plain sand) */
  spawn(site, area, grass, sub, ctx, forceN) {
    const f = ctx.field, rng = this.rng = site.rng, R = rng.R; this.sid = site.sid;
    const n = forceN ?? (rng() < 0.4 ? 2 : 1); this.n = clamp(n, 1, 2);
    this.state = 'graze'; this.t = R(0, 50); this.st = 0; this.look = R(8, 40); this.air = R(40, 250); this.wp = null; this.wpT = 0; this.area = { ...area }; this.grass = grass;
    const yaw = R(0, TAU);
    this.members.forEach((m, i) => {
      if (i >= this.n) { if (m.active) m.deactivate(); return; }
      m.len = (i ? R(SP.calf[0], SP.calf[1]) : R(SP.len[0], SP.len[1])) * sizeMul(SP); m.mesh.scale.setScalar(m.len);
      const x = site.x + (i ? Math.cos(yaw) * 1.3 : 0), z = site.z + (i ? -Math.sin(yaw) * 1.3 : 0), g = f.heightAt(x, z);
      m.pos.set(x, g + 0.4 * m.len + 0.2, z);
      m.yaw = yaw + R(-0.2, 0.2); m.pitch = -0.5; m.roll = 0; m.yawRate = 0; m.v = 0.2; m.fs = 0; m.trick = null; m.phi = R(0, TAU);
      m.off = [(i % 2 ? 1 : -1) * 1.3, -0.5 * m.len * 0.5, 0];
      const g0 = GAIN * (i ? 1.1 : 1); m.mat.color.setRGB(g0 * R(0.94, 1.06), g0 * R(0.94, 1.04), g0 * R(0.92, 1.04));
      m.mat.userData.u.uBend.value.set(0, 0);
      m.activate();
    });
    this.active = true;
  }
  despawn() { this.active = false; for (const m of this.members) if (m.active) m.deactivate(); }
  sights(emit) { for (const m of this.live) if (m.active) emit(SP, 'big', m.len * 1.12, m.pos.x, m.pos.y, m.pos.z, { maxDist: 150, minFrac: 0.012 }); }
  threat(push, r) { for (const m of this.live) if (m.active) push({ x: m.pos.x, y: m.pos.y, z: m.pos.z, r }); }
  collide(pos, vel, hull) { let best = 0; for (const m of this.live) best = Math.max(best, m.hit(pos, vel, hull)); return best; }
  /** centre height at which the back just stays under the surface (the head tilted up a little, nostrils a few decimetres below it), and the matching Member ceiling margin */
  top(m) { return -(0.05 + 0.105 * m.len); }
  ceilFor(m) { return 0.05 - 0.015 * m.len; }
  /** can the dugong graze here? meadows: dense enough; sand: gentle; both: inside the depth window */
  ok(f, x, z) {
    if (!inWindow(f, x, z)) return false;
    return this.grass ? f.meadowAt(x, z) >= 0.25 : sandy(f, x, z);
  }
  /** the next grazing waypoint: 6-20 m ahead (roughly) on good ground inside the grazing area; falls back to the area's middle */
  pickWp(f, lead) {
    const R = this.rng.R; let best = null, bs = -1e9;
    for (let k = 0; k < 9; k++) {
      const a = lead.yaw + R(-1.6, 1.6), d = R(6, 20), x = lead.pos.x + Math.sin(a) * d, z = lead.pos.z + Math.cos(a) * d;
      if (Math.hypot(x - this.area.x, z - this.area.z) > this.area.r || !this.ok(f, x, z)) continue;
      const s = (this.grass ? f.meadowAt(x, z) : 0.5) + R(0, 0.5) - Math.abs(a - lead.yaw) * 0.15;
      if (s > bs) { bs = s; best = { x, z }; }
    }
    this.wp = best || { x: this.area.x, z: this.area.z }; this.wpT = R(25, 60); this.pickT = best ? 0 : 0.5;   // no good ground in reach: the fallback (the area's middle) is not re-searched every frame
  }
  startLeave(lead, sub, fear) {
    const R = this.rng.R; this.state = 'leave'; this.st = R(10, 18); this.leaveJit = R(-0.45, 0.45); this.burst = fear > 0.65;
    for (const m of this.live) m.trick = null;
  }
  update(dt, sub, ctx) {
    const f = ctx.field, live = this.live, lead = live[0], R = this.rng.R;
    this.t += dt; this.st -= dt; this.look -= dt; this.wpT -= dt; this.pickT -= dt; if (this.state !== 'rise' && this.state !== 'surface') this.air -= dt;
    let fear = 0; for (const m of live) { m.scare(sub, dt, SP.shy); fear = Math.max(fear, m.fs); }
    const ds = lead.distTo(sub), calm = sub.speed < 1.6, s = this.state;
    if (s !== 'leave' && fear > 0.25) this.startLeave(lead, sub, fear);
    else if (s === 'leave') { if (this.st <= 0) { this.recentre(f, lead, sub); this.state = 'graze'; this.wp = null; } else if (fear > 0.6) this.burst = true; }
    else if ((s === 'graze' || s === 'look') && this.air <= 0) { this.state = 'rise'; this.st = 90; }
    else if (s === 'graze' && this.look <= 0 && ds < 35 && ds > 5 && calm && fear < 0.1) { this.state = 'look'; this.st = R(5, 9); this.look = R(50, 120); }
    else if (s === 'look' && (this.st <= 0 || fear > 0.15 || !calm)) this.state = 'graze';
    else if (s === 'rise' && (lead.pos.y >= this.top(lead) - 0.45 || this.st <= 0)) { this.state = 'surface'; this.st = R(5, 9); }
    else if (s === 'surface' && this.st <= 0) { this.state = 'descend'; this.st = 90; this.air = R(120, 300); this.wp = null; }
    else if (s === 'descend' && (lead.pos.y - lead.floorY(f, SP.clear) < 2 || this.st <= 0)) this.state = 'graze';
    live.forEach((m, i) => m.drive(dt, f, this.want(m, i, lead, sub, f)));
    if (ds > 195) this.despawn();
  }
  /** after fleeing: graze where the animal ended up if that is good ground, else on the best ground within reach */
  recentre(f, lead, sub) {
    if (Math.hypot(lead.pos.x - this.area.x, lead.pos.z - this.area.z) <= this.area.r * 1.1) return;
    const x = lead.pos.x, z = lead.pos.z;
    if (this.ok(f, x, z)) this.area = { x, z, r: Math.min(this.area.r, 30) };
  }
  /** the heading / speed / pitch / height this animal wants right now */
  want(m, i, lead, sub, f) {
    const st = this.state, t = this.t, ph = m.phi, w = {}, floor = m.floorY(f, SP.clear);
    if (st === 'leave') {
      const away = Math.atan2(m.pos.x - sub.pos.x, m.pos.z - sub.pos.z) + this.leaveJit;
      w.yaw = away; w.speed = this.burst ? SP.burst : SP.travel * 1.2; w.turn = SP.turn * 1.5; w.agile = 2.2; w.y = floor + 1.2; w.fl = 0.9; w.pk = 0.25;
    } else if (st === 'rise' || st === 'surface') {
      w.yaw = m.yaw + 0.2 * Math.sin(t * 0.3 + ph); w.y = this.top(m); w.ceil = this.ceilFor(m);
      if (st === 'rise') { w.speed = SP.travel; w.pitchMax = 0.65; w.pk = 0.4; w.fl = 0.8; }
      else { w.speed = 0.15; w.pitch = 0.12; w.ease = 1.5; w.fl = 0.15; }
    } else if (st === 'descend') {
      if (!this.wp || this.wpT <= 0) this.pickWp(f, lead);
      w.yaw = Math.atan2(this.wp.x - m.pos.x, this.wp.z - m.pos.z) + 0.15 * Math.sin(t * 0.3 + ph); w.speed = SP.travel * 0.9; w.y = floor + 0.8; w.pitchMax = 0.7; w.pk = 0.4; w.fl = 0.7;
    } else if (st === 'look') {
      w.yaw = Math.atan2(sub.pos.x - m.pos.x, sub.pos.z - m.pos.z); w.speed = 0.04; w.turn = 0.35; w.agile = 1.0; w.pitch = 0.04; w.y = floor + 0.3; w.ease = 0.9; w.fl = 0.2; w.pRate = 1.0;
    } else {   // graze: nose down, muzzle on the sand, a few bites between the slow steps forward
      if (!this.wp || this.wpT <= 0 || (this.pickT <= 0 && Math.hypot(this.wp.x - lead.pos.x, this.wp.z - lead.pos.z) < 3)) this.pickWp(f, lead);
      const bite = Math.sin(t * 0.9 + ph);
      w.yaw = Math.atan2(this.wp.x - m.pos.x, this.wp.z - m.pos.z) + 0.2 * Math.sin(t * 0.27 + ph); w.turn = 0.4; w.agile = 1.0;
      w.speed = SP.graze[0] + (SP.graze[1] - SP.graze[0]) * (0.5 + 0.5 * bite); w.pitch = -0.55 + 0.07 * bite; w.pRate = 1.2; w.y = floor + 0.02; w.ease = 2.5; w.fl = 0.15;
    }
    if (i > 0) {   // the calf keeps to the mother's flank, a little behind
      const cy = Math.cos(lead.yaw), sy = Math.sin(lead.yaw), tx = lead.pos.x + cy * m.off[0] + sy * m.off[1], tz = lead.pos.z - sy * m.off[0] + cy * m.off[1], d = Math.hypot(tx - m.pos.x, tz - m.pos.z);
      w.yaw = d > 1.6 ? Math.atan2(tx - m.pos.x, tz - m.pos.z) : lead.yaw; w.speed = clamp(lead.v + (d - 0.7) * 0.6, 0.04, SP.burst); w.turn = SP.turn * 1.4; w.agile = 2.0;
    }
    return w;
  }
}

// ───────────────────────────── the group ─────────────────────────────
class DugongGroup {
  constructor() { this.id = 'dugong'; this.party = null; this.field = null; this.plan = null; this.meadowDef = null; this.sandDef = null; }
  init(game) {
    this.field = game.field; this.game = game; const plan = this.plan = game.fauna.plan;
    this.party = new DugongParty(this, game.scene, dugongGeometry());
    // meadows: 50-165 m from the sub (the old ring). sand: 60-130 m, and only while no meadow lies within 150 m of the sub (the old "no meadow spot" fallback); until the meadows are known the site waits
    this.meadowDef = plan.define('dugong.meadow', { dens: MEADOW_DENS, win: FAST, cap: 3, minD: 50, maxD: 165, test: (site, rng, f) => meadowOk(plan, f, site), species: (site, f) => (meadowOk(plan, f, site) ? SP.id : null), clim: SP });
    this.sandDef = plan.define('dugong.sand', { dens: SAND_DENS, win: FAST, cap: 3, minD: 60, maxD: 130, test: (site, rng, f, ctx) => {
      if (!sandOk(f, site)) return false;
      if (ctx.sub) for (const m of f.featuresNear(ctx.sub.pos.x, ctx.sub.pos.z, 150)) if (m.type === 'meadow') return DEFER;
      return true;
    }, species: (site, f) => (sandOk(f, site) ? SP.id : null), clim: SP });
    game.fauna.addGroup(this);
  }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1);
    const p = this.party;
    if (p.active) { p.update(dt, sub, ctx); return; }
    if ((p.scan -= dt) > 0) return;
    p.scan = 0.5;
    if (this.game.manatee && this.game.manatee.nearSub(sub)) return;   // one sirenian near the sub at a time: the manatee (groups/manatee.js) has a party here
    const rate = (SP.act[ctx.phase] ?? 1) * spawnMul(SP, 'dugong'), f = ctx.field, plan = this.plan;
    let site = plan.claim(this.meadowDef, sub, rate, f, ctx);
    if (site) { p.spawn(site, meadowArea(f, site), true, sub, ctx); plan.follow(site, p, p.members[0].pos); return; }
    site = plan.claim(this.sandDef, sub, rate, f, ctx);
    if (site) { p.spawn(site, { x: site.x, z: site.z, r: 22 }, false, sub, ctx); plan.follow(site, p, p.members[0].pos); }
  }
  threats(push) { if (this.party.active) this.party.threat(push, 3); }
  collide(pos, vel, hull) { return this.party.active ? this.party.collide(pos, vel, hull) : 0; }
  sightings(emit) { if (this.party.active) this.party.sights(emit); }
  hideAll() { if (this.party.active) this.party.despawn(); }
  /** Test / debug helper: put a dugong (n = 1 alone, 2 with calf) `dist` metres from the sub, `yawOff` radians off its heading, on seabed inside its depth window; grazes where it is
   *  (on grass if there is a meadow under it, else on plain sand). Returns the party, or null if no seabed in the window was found. */
  spawnNear(id = 'dugong', dist = 24, n, yawOff = 0, sub = this.game.sub) {
    const p = this.party, f = this.field; if (p.active) p.despawn();
    const head = Math.atan2(sub.fwd.x, sub.fwd.z), ctx = { field: f, phase: 'day', profile: 'lemon' }, site = this.plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R;
    for (let k = 0; k < 60; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d;
      if (!inWindow(f, x, z)) continue;
      const grass = f.meadowAt(x, z) >= 0.3;
      site.x = x; site.z = z; p.spawn(site, { x, z, r: grass ? 35 : 22 }, grass, sub, ctx, n); return p;
    }
    return null;
  }
}

// Encyclopedia 3D view: the same model, tinted with the in-sea brightness gain
registerModel(SP.id, { geometry: () => dugongGeometry(), tint: new THREE.Color().setScalar(GAIN), kind: 'single' });

export const dugong = new DugongGroup();
export default { name: 'dugong', init(game) { dugong.init(game); game.dugong = dugong; } };
