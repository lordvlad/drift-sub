import * as THREE from 'three';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { DUGONG_SHEETS } from '../data/dugong-sheets.js';
import { dugongGeometry } from '../models/dugong.js';
import { registerModel } from '../models/registry.js';
import { Member } from './pinnipeds.js';

/**
 * Dugong (Dugong dugon): a calm seagrass grazer, alone or as mother + calf (the "dugong" fauna group, one party at a time).
 * It lives at seagrass meadows (field.featuresNear 'meadow' places, field.meadowAt density): it cruises slowly over the meadow, nose down, muzzle on the seabed, and every 2-5 minutes
 * swims up to breathe, hangs at the surface for a few seconds and sinks back. It tolerates a slow sub (and now and then lifts its head to look at it), and drifts away from a fast one.
 * Without meadows nearby a dugong only now and then turns up on plain shallow sandy seabed. The calf follows the mother's flank. The members are the individually animated
 * `Member`s of the pinnipeds (src/groups/pinnipeds.js): body bend, tail beat (up-down here), flipper stroke, seabed probes. All meshes are allocated once.
 */

const R = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;

// sMin / sMax: seabed depth window for spawning and grazing; graze / travel [m/s]: speed while grazing and while moving between places; shy: alarm sensitivity (1 = reefs' fish);
// probes: [z, y, margin?] points on the underside (model units, nose +z) that must stay above the seabed (the muzzle gets a tiny margin: it touches the sand while grazing);
// chain: sphere-chain collision body [z, r]; mat: creature material (the tail beats up and down: axis y); f0 / f1: beat rate (rad/s) = f0 + f1 * speed; fl / fx: flipper stroke
// (see pinnipedMaterial); fallback: chance per attempt that a dugong turns up on plain sand when no meadow is near
export const DUGONGS = [
  { id: 'dugong', name: 'Dugong', cls: 'dugong', min: 2, max: 20, value: 140, weight: 1, len: [2.4, 3.0], calf: [1.1, 1.3], sMin: 3, sMax: 20,
    graze: [0.14, 0.3], travel: 1.1, cruise: [0.5, 1.0], burst: 2.4, acc: 0.5, dec: 0.5, turn: 0.6, bank: 0.5, shy: 0.6, ceil: 0.6, clear: 0.12,
    probes: [[0.49, -0.185, 0.02], [0.43, -0.165, 0.06], [0.3, -0.11], [0.1, -0.095], [-0.12, -0.088], [-0.3, -0.055], [-0.5, 0, 0.12]],
    chain: [[0.44, 0.07], [0.32, 0.09], [0.15, 0.1], [-0.05, 0.1], [-0.25, 0.07], [-0.4, 0.035]],
    mat: { amp: 0.04, freq: 1.5, wave: 2.6, axis: [0, 1, 0], from: 0 }, f0: 1.0, f1: 1.3, fl: 0.4, fx: 0.104, bend: { cap: [0.7, 0.6] },
    first: [30, 90], next: [150, 330], fallback: 0.05, act: { night: 0.6, dawn: 1, morning: 1.1, day: 1.1, evening: 1 } },
];
const SP = DUGONGS[0];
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

/** A spot inside a meadow 50-165 m from the sub (not in plain sight), seabed inside the depth window, on a dense patch of the meadow. */
function meadowSpot(f, sub) {
  let best = null;
  for (const m of f.featuresNear(sub.pos.x, sub.pos.z, 150)) {
    if (m.type !== 'meadow') continue;
    for (let k = 0; k < 6; k++) {
      const a = R(0, TAU), d = Math.sqrt(Math.random()) * m.r * 0.75, x = m.x + Math.sin(a) * d, z = m.z + Math.cos(a) * d;
      const ds = Math.hypot(x - sub.pos.x, z - sub.pos.z), dens = f.meadowAt(x, z);
      if (ds < 50 || ds > 165 || dens < 0.3 || !inWindow(f, x, z)) continue;
      const s = dens * R(0.8, 1);
      if (!best || s > best.s) best = { x, z, s, area: { x: m.x, z: m.z, r: m.r * 0.85 }, grass: true };
    }
  }
  return best;
}
/** A spot of plain sandy seabed 60-130 m from the sub (the rare fallback without meadows). */
function sandSpot(f, sub) {
  const head = Math.atan2(sub.fwd.x, sub.fwd.z);
  for (let i = 0; i < 8; i++) {
    const a = head + R(-2.2, 2.2), d = R(60, 130), x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d;
    if (inWindow(f, x, z) && sandy(f, x, z)) return { x, z, area: { x, z, r: 22 }, grass: false };
  }
  return null;
}

// ───────────────────────────── the party ─────────────────────────────
class DugongParty {
  constructor(group, scene, geo) {
    this.group = group; this.sp = SP; this.id = SP.id;
    this.members = [new Member(scene, SP, geo), new Member(scene, SP, geo)];
    this.n = 0; this.active = false; this.timer = R(SP.first[0], SP.first[1]);
    this.state = 'graze'; this.t = 0; this.st = 0; this.look = 0; this.air = 0; this.wp = null; this.wpT = 0; this.pickT = 0; this.area = { x: 0, z: 0, r: 20 }; this.grass = false; this.leaveJit = 0;
  }
  get live() { return this.members.slice(0, this.n); }
  /** put a mother (and maybe a calf) at `spot` ({ x, z, area, grass }) */
  spawn(spot, sub, ctx, forceN) {
    const f = ctx.field, n = forceN ?? (Math.random() < 0.4 ? 2 : 1); this.n = clamp(n, 1, 2);
    this.state = 'graze'; this.t = R(0, 50); this.st = 0; this.look = R(8, 40); this.air = R(40, 250); this.wp = null; this.wpT = 0; this.area = { ...spot.area }; this.grass = spot.grass;
    const yaw = R(0, TAU);
    this.members.forEach((m, i) => {
      if (i >= this.n) { if (m.active) m.deactivate(); return; }
      m.len = (i ? R(SP.calf[0], SP.calf[1]) : R(SP.len[0], SP.len[1])) * sizeMul(SP); m.mesh.scale.setScalar(m.len);
      const x = spot.x + (i ? Math.cos(yaw) * 1.3 : 0), z = spot.z + (i ? -Math.sin(yaw) * 1.3 : 0), g = f.heightAt(x, z);
      m.pos.set(x, g + 0.4 * m.len + 0.2, z);
      m.yaw = yaw + R(-0.2, 0.2); m.pitch = -0.5; m.roll = 0; m.yawRate = 0; m.v = 0.2; m.fs = 0; m.trick = null; m.phi = R(0, TAU);
      m.off = [(i % 2 ? 1 : -1) * 1.3, -0.5 * m.len * 0.5, 0];
      const g0 = GAIN * (i ? 1.1 : 1); m.mat.color.setRGB(g0 * R(0.94, 1.06), g0 * R(0.94, 1.04), g0 * R(0.92, 1.04));
      m.mat.userData.u.uBend.value.set(0, 0);
      m.activate();
    });
    this.active = true;
  }
  despawn() { this.active = false; for (const m of this.members) if (m.active) m.deactivate(); this.timer = R(SP.next[0], SP.next[1]); }
  sights(emit) { for (const m of this.live) if (m.active) emit(SP, 'big', m.len * 1.12, m.pos.x, m.pos.y, m.pos.z, { maxDist: 150, minFrac: 0.012 }); }
  threat(push, r) { for (const m of this.live) if (m.active) push({ x: m.pos.x, y: m.pos.y, z: m.pos.z, r }); }
  collide(pos, vel, r) { let best = 0; for (const m of this.live) best = Math.max(best, m.hit(pos, vel, r)); return best; }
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
    let best = null, bs = -1e9;
    for (let k = 0; k < 9; k++) {
      const a = lead.yaw + R(-1.6, 1.6), d = R(6, 20), x = lead.pos.x + Math.sin(a) * d, z = lead.pos.z + Math.cos(a) * d;
      if (Math.hypot(x - this.area.x, z - this.area.z) > this.area.r || !this.ok(f, x, z)) continue;
      const s = (this.grass ? f.meadowAt(x, z) : 0.5) + R(0, 0.5) - Math.abs(a - lead.yaw) * 0.15;
      if (s > bs) { bs = s; best = { x, z }; }
    }
    this.wp = best || { x: this.area.x, z: this.area.z }; this.wpT = R(25, 60); this.pickT = best ? 0 : 0.5;   // no good ground in reach: the fallback (the area's middle) is not re-searched every frame
  }
  startLeave(lead, sub, fear) {
    this.state = 'leave'; this.st = R(10, 18); this.leaveJit = R(-0.45, 0.45); this.burst = fear > 0.65;
    for (const m of this.live) m.trick = null;
  }
  update(dt, sub, ctx) {
    const f = ctx.field, live = this.live, lead = live[0];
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
  constructor() { this.id = 'dugong'; this.party = null; this.field = null; }
  init(game) {
    this.field = game.field; this.game = game;
    this.party = new DugongParty(this, game.scene, dugongGeometry());
    game.fauna.addGroup(this);
  }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1);
    const p = this.party;
    if (p.active) { p.update(dt, sub, ctx); return; }
    p.timer -= dt * (SP.act[ctx.phase] ?? 1) * spawnMul(SP, 'dugong');
    if (p.timer > 0) return;
    const spot = meadowSpot(ctx.field, sub) || (Math.random() < SP.fallback ? sandSpot(ctx.field, sub) : null);
    if (spot) p.spawn(spot, sub, ctx); else p.timer = R(8, 20);
  }
  threats(push) { if (this.party.active) this.party.threat(push, 3); }
  collide(pos, vel, radius) { return this.party.active ? this.party.collide(pos, vel, radius) : 0; }
  sightings(emit) { if (this.party.active) this.party.sights(emit); }
  hideAll() { if (this.party.active) this.party.despawn(); }
  /** Test / debug helper: put a dugong (n = 1 alone, 2 with calf) `dist` metres from the sub, `yawOff` radians off its heading, on seabed inside its depth window; grazes where it is
   *  (on grass if there is a meadow under it, else on plain sand). Returns the party, or null if no seabed in the window was found. */
  spawnNear(id = 'dugong', dist = 24, n, yawOff = 0, sub = this.game.sub) {
    const p = this.party, f = this.field; if (p.active) p.despawn();
    const head = Math.atan2(sub.fwd.x, sub.fwd.z), ctx = { field: f, phase: 'day', profile: 'lemon' };
    for (let k = 0; k < 60; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d;
      if (!inWindow(f, x, z)) continue;
      const grass = f.meadowAt(x, z) >= 0.3;
      p.spawn({ x, z, area: { x, z, r: grass ? 35 : 22 }, grass }, sub, ctx, n); return p;
    }
    return null;
  }
}

// Encyclopedia 3D view: the same model, tinted with the in-sea brightness gain
registerModel(SP.id, { geometry: () => dugongGeometry(), tint: new THREE.Color().setScalar(GAIN), kind: 'single' });

export const dugong = new DugongGroup();
export default { name: 'dugong', init(game) { dugong.init(game); game.dugong = dugong; } };
