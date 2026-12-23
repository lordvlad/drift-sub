import * as THREE from 'three';
import { registerSpecies, sizeMul, spawnMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { MANATEE_SHEETS } from '../data/manatee-sheets.js';
import { manateeGeometry } from '../models/manatee.js';
import { registerModel } from '../models/registry.js';
import { Member } from './pinnipeds.js';
import { rngFor } from '../rng.js';
import { FAST } from '../spawnplan.js';
import { climateMul } from '../climate.js';
import { sea } from '../sea.js';
import { bus } from '../bus.js';
import { loaded, blockedAt } from '../shore.js';
import { mangroveAt } from '../mangrove.js';
import { registerSetting } from '../settings.js';

/**
 * West Indian manatee (Trichechus manatus): the sirenian of the mangrove coast, a calm grazer alone, as a pair or as mother + calf (the "manatee" fauna group, one party at a time).
 * Two homes: the flat and the creeks of a mangrove island (`mangrove` places, src/mangrove.js), where it grazes the seagrass between the root thickets and now and then cruises
 * on to another patch, and the seagrass meadows of the tropical sea (field.meadowAt) like the dugong. Every few minutes it rises with its snout up, the nostrils break the water
 * (a ring and a small splash), it breathes for a few seconds and sinks back. It is tolerant of a slow sub, lifts its head to look at it, and swims off from a fast one.
 * Spawns: meadow sites from the plan (`manatee.meadow`, a cell definition like the dugong's) and one entity site per mangrove island and window (`manatee.flat`); the dugong and the manatee never
 * share a stretch of sea (one sirenian near the sub at a time: each group waits while the other has a party within `TUNE.apart` of the sub). The members are the individually animated `Member`s of the
 * pinnipeds (src/groups/pinnipeds.js): body bend, tail beat (up-down), flipper stroke, seabed probes. All meshes are allocated once.
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;

// sMin / sMax: seabed depth window of the meadows and the open water; fMin / fMax: water depth over the ground inside a mangrove flat (a creek is 1.5-4 m deep, the shallow flat is too thin to swim);
// graze / travel [m/s]: speed while grazing and while moving between places; cruise: speed range of a cruise between patches; shy: alarm sensitivity (1 = reefs' fish);
// probes: [z, y, margin?] points on the underside (model units, nose +z) that must stay above the seabed (the muzzle gets a tiny margin: it touches the ground while grazing);
// chain: sphere-chain collision body [z, r]; mat: creature material (the tail beats up and down: axis y); f0 / f1: beat rate (rad/s) = f0 + f1 * speed; fl / fx: flipper stroke
// (see pinnipedMaterial); where / look: the hint shop's place phrases (src/encyclopedia/hints.js)
export const MANATEES = [
  { id: 'manatee', name: 'West Indian manatee', cls: 'manatee', min: 1, max: 16, value: 170, rare: true, weight: 0.8, len: [2.6, 3.4], calf: [1.1, 1.35], sMin: 2.5, sMax: 16, fMin: 1.3, fMax: 6.5,
    where: 'in mangrove creeks and over seagrass meadows', look: 'in mangrove creeks, or over seagrass meadows',
    graze: [0.12, 0.28], travel: 1.0, cruise: [0.45, 0.9], burst: 2.2, acc: 0.45, dec: 0.5, turn: 0.55, bank: 0.5, shy: 0.5, ceil: 0.6, clear: 0.12,
    probes: [[0.48, -0.14, 0.02], [0.43, -0.135, 0.05], [0.3, -0.12], [0.1, -0.112], [-0.1, -0.106], [-0.3, -0.055], [-0.5, 0, 0.12]],
    chain: [[0.44, 0.075], [0.32, 0.1], [0.15, 0.115], [-0.05, 0.115], [-0.25, 0.08], [-0.4, 0.045]],
    mat: { amp: 0.04, freq: 1.4, wave: 2.6, axis: [0, 1, 0], from: 0 }, f0: 1.0, f1: 1.3, fl: 0.4, fx: 0.124, bend: { cap: [0.7, 0.6] },
    act: { night: 0.7, dawn: 1, morning: 1.1, day: 1.1, evening: 1 } },
];
const SP = MANATEES[0];
const DRIFT = 0.1;   // share of the local water flow (drift.js) that carries a grazing manatee (Member.drift, applied in Member.drive)
const GAIN = 1.6;   // the vertex colours are authored for the model preview; the sea is darker
const CALF_GAIN = 0.92;   // a calf is darker than its mother
registerSpecies(MANATEES);
registerSheets(MANATEE_SHEETS);

// tunable numbers, grouped for the debug menu: flat = share of the mangrove islands (per 10-minute window) that hold a manatee at rate 1; apart = how close to the sub a dugong party keeps the manatee away (m);
// ring = distance of a flat spawn from the sub (m); meadow sites per km2 and 10-minute window at multiplier 1: the dugong's meadows (170) thinned to a rarer sirenian
export const TUNE = { flat: 0.3, apart: 220, ring: [40, 170] };
let flatDef = null;   // the plan definition of the flat sites (the setting changes its admit share)
registerSetting({ id: 'manatee.flat', group: 'Species', label: 'Manatees: share of the mangrove islands with a manatee (x)', type: 'number', min: 0, max: 1, step: 0.05, value: TUNE.flat, toggle: true, apply: (v) => { TUNE.flat = v; if (flatDef) flatDef.k = v; } });
registerSetting({ id: 'manatee.apart', group: 'Species', label: 'Sirenians: a manatee or dugong party this close to the sub keeps the other away (m)', type: 'number', min: 0, max: 600, step: 10, value: TUNE.apart, apply: (v) => { TUNE.apart = v; } });
/** is the party member `m` within TUNE.apart (horizontally) of the sub? */
const near = (m, sub) => (m.pos.x - sub.pos.x) ** 2 + (m.pos.z - sub.pos.z) ** 2 < TUNE.apart * TUNE.apart;

// ───────────────────────────── spawn sites ─────────────────────────────
const MEADOW_DENS = 80;
const inWindow = (f, x, z) => { const d = -f.heightAt(x, z); return d >= SP.sMin && d <= SP.sMax; };
/** swimming water of a mangrove flat: inside the flat's footprint with the ground 1.3-6.5 m under the water (the creeks and the deeper rim; the shallow banks are too thin) */
function flatOk(f, x, z) {
  const d = -f.heightAt(x, z);
  return d >= SP.fMin && d <= SP.fMax && !!mangroveAt(f, x, z);
}
/** a site on a dense patch of a meadow, seabed inside the depth window; a stable roll of the site (pure: the plan listing agrees) */
function meadowOk(plan, f, site) {
  const d = f.meadowAt(site.x, site.z);
  if (d < 0.3 || !inWindow(f, site.x, site.z)) return false;
  const r = rngFor(plan.seed, site.sid, 'acc');
  return r() < d * r.R(0.8, 1);
}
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

// photo facts of the individual that fills the frame (the stars of src/stars.js): breathing at the surface, family (a calf or a mate by her side), grazing with the muzzle down; preallocated by bitmask
const INFOS = [null, { breathe: true }, { family: true }, { breathe: true, family: true }, { graze: true }, { breathe: true, graze: true }, { family: true, graze: true }, { breathe: true, family: true, graze: true }];
const SIDE = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, 2.0, -2.0, 3.0];   // heading offsets tried when the way ahead leaves the water it can swim in

// ───────────────────────────── the party ─────────────────────────────
class ManateeParty {
  constructor(group, scene, geo) {
    this.group = group; this.sp = SP; this.id = SP.id;
    this.members = [new Member(scene, SP, geo), new Member(scene, SP, geo)];
    for (const m of this.members) { m.drift = DRIFT; m.sT = 0; m.sY = 0; }
    this.n = 0; this.active = false; this.rng = null; this.sid = ''; this.scan = 1.3; this.game = null;
    this.state = 'graze'; this.t = 0; this.st = 0; this.look = 0; this.air = 0; this.cr = 0; this.wp = null; this.wpT = 0; this.pickT = 0; this.area = { x: 0, z: 0, r: 20 }; this.mode = 'meadow'; this.leaveJit = 0; this.burst = false;
    this.family = false; this.W = [{}, {}];   // the steering orders of the two members, reused every frame (see order())
  }
  /** put a party at (x, z) ({ sid, rng } is the site; scripted spawns pass a debug site) grazing over `area` ({ x, z, r }); mode: 'flat' (a mangrove flat), 'meadow' (seagrass) or 'water' (plain shallows); kind: 'solo' | 'calf' | 'pair' (default: rolled) */
  spawn(site, x, z, area, mode, sub, ctx, kind) {
    const f = ctx.field, rng = this.rng = site.rng, R = rng.R; this.sid = site.sid;
    const u = rng(); kind = kind || (u < 0.55 ? 'solo' : u < 0.8 ? 'calf' : 'pair');
    this.n = kind === 'solo' ? 1 : 2; this.family = this.n > 1;
    this.state = 'graze'; this.t = R(0, 50); this.st = 0; this.look = R(8, 40); this.air = R(60, 250); this.cr = R(20, 70); this.wp = null; this.wpT = 0; this.area = { ...area }; this.mode = mode;
    const yaw = R(0, TAU);
    this.members.forEach((m, i) => {
      if (i >= this.n) { if (m.active) m.deactivate(); return; }
      const calf = i > 0 && kind === 'calf', len = i ? (calf ? R(SP.calf[0], SP.calf[1]) : R(SP.len[0], SP.len[1]) * 0.94) : R(SP.len[0], SP.len[1]);
      m.len = len * sizeMul(SP); m.mesh.scale.setScalar(m.len);
      const px = x + (i ? Math.cos(yaw) * 1.3 * (calf ? 1 : 2.2) : 0), pz = z + (i ? -Math.sin(yaw) * 1.3 * (calf ? 1 : 2.2) : 0), g = f.heightAt(px, pz);
      m.pos.set(px, g + 0.4 * m.len + 0.2, pz);
      m.yaw = yaw + R(-0.2, 0.2); m.pitch = -0.5; m.roll = 0; m.yawRate = 0; m.v = 0.2; m.fs = 0; m.trick = null; m.phi = R(0, TAU); m.sT = 0; m.sY = m.yaw;
      m.off = [(i % 2 ? 1 : -1) * (calf ? 1.3 : 2.6), -0.5 * m.len * 0.5, 0];
      const g0 = GAIN * (calf ? CALF_GAIN : 1); m.mat.color.setRGB(g0 * R(0.94, 1.06), g0 * R(0.94, 1.04), g0 * R(0.92, 1.04));
      m.mat.userData.u.uBend.value.set(0, 0);
      m.activate();
    });
    this.active = true;
  }
  despawn() { this.active = false; for (const m of this.members) if (m.active) m.deactivate(); }
  /** the facts of this member for photos: at the surface with the snout up, a family, the muzzle down */
  info() { const s = this.state; return INFOS[(s === 'surface' ? 1 : 0) | (this.family ? 2 : 0) | (s === 'graze' ? 4 : 0)]; }
  sights(emit) { for (let i = 0; i < this.n; i++) { const m = this.members[i]; if (m.active) emit(SP, 'big', m.len * 1.12, m.pos.x, m.pos.y, m.pos.z, { maxDist: 150, minFrac: 0.012, info: this.info() }); } }
  threat(push, r) { for (let i = 0; i < this.n; i++) { const m = this.members[i]; if (m.active) push({ x: m.pos.x, y: m.pos.y, z: m.pos.z, r }); } }
  collide(pos, vel, hull) { let best = 0; for (let i = 0; i < this.n; i++) best = Math.max(best, this.members[i].hit(pos, vel, hull)); return best; }
  /** centre height at which the nostrils just break the water with the snout raised (pitch 0.25): the nostrils sit 0.022 L under the axis, 0.486 L ahead */
  topAt(m, wl) { return wl + 0.02 - 0.0987 * m.len; }
  /** can the manatee swim here? */
  ok(f, x, z) {
    if (this.mode === 'flat') {
      if (!flatOk(f, x, z)) return false;
      const g = this.game; return !(g && g.terrain && blockedAt(g, x, z, 1.4));   // a root thicket blocks the way
    }
    if (!inWindow(f, x, z)) return false;
    return this.mode === 'meadow' ? f.meadowAt(x, z) >= 0.25 : true;
  }
  /** is the straight way from (x, z) along `yaw` swimmable for `d` metres (three samples)? */
  clear(f, x, z, yaw, d) {
    const sx = Math.sin(yaw), cz = Math.cos(yaw);
    return this.ok(f, x + sx * d * 0.4, z + cz * d * 0.4) && this.ok(f, x + sx * d * 0.7, z + cz * d * 0.7) && this.ok(f, x + sx * d, z + cz * d);
  }
  /** the heading nearest to `yaw` whose way ahead stays in swimmable water (re-checked every 0.35 s; a dead end turns the animal around) */
  steer(m, f, yaw, dt) {
    if ((m.sT -= dt) > 0) return m.sY;
    m.sT = 0.35; const d = 4 + 1.6 * m.len;
    for (let k = 0; k < SIDE.length; k++) { const y = yaw + SIDE[k]; if (this.clear(f, m.pos.x, m.pos.z, y, d)) { m.sY = y; return y; } }
    m.sY = yaw + Math.PI; return m.sY;
  }
  /** the next waypoint: `lo`..`hi` metres ahead (roughly) on good water inside the grazing area, the way there swimmable; falls back to the area's middle */
  pickWp(f, lead, lo = 6, hi = 20) {
    const R = this.rng.R; let best = null, bs = -1e9;
    for (let k = 0; k < 9; k++) {
      const a = lead.yaw + R(-1.6, 1.6), d = R(lo, hi), x = lead.pos.x + Math.sin(a) * d, z = lead.pos.z + Math.cos(a) * d;
      if (Math.hypot(x - this.area.x, z - this.area.z) > this.area.r || !this.ok(f, x, z) || !this.clear(f, lead.pos.x, lead.pos.z, a, d)) continue;
      const s = (this.mode === 'meadow' ? f.meadowAt(x, z) : this.mode === 'flat' ? Math.min(1, -f.heightAt(x, z) / 3) : 0.5) + R(0, 0.5) - Math.abs(a - lead.yaw) * 0.15;
      if (s > bs) { bs = s; best = { x, z }; }
    }
    this.wp = best || { x: this.area.x, z: this.area.z }; this.wpT = R(25, 60); this.pickT = best ? 0 : 0.5;   // no good water in reach: the fallback (the area's middle) is not re-searched every frame
  }
  startLeave(lead, sub, fear) {
    const R = this.rng.R; this.state = 'leave'; this.st = R(10, 18); this.leaveJit = R(-0.45, 0.45); this.burst = fear > 0.65;
    for (let i = 0; i < this.n; i++) { const m = this.members[i]; m.trick = null; m.sT = 0; }
  }
  /** a small ring and splash where the snout breaks the water (out) or goes back under (in) */
  breath(m, dir) {
    const L = m.len, x = m.pos.x + Math.sin(m.yaw) * 0.49 * L, z = m.pos.z + Math.cos(m.yaw) * 0.49 * L;
    bus.emit('splash', { x, y: sea.waterline(x, z), z, power: dir === 'out' ? 0.16 : 0.11, dir, vy: dir === 'out' ? 1.4 : -1.2 });
  }
  update(dt, sub, ctx) {
    const f = ctx.field, mem = this.members, n = this.n, lead = mem[0], R = this.rng.R;
    this.t += dt; this.st -= dt; this.look -= dt; this.wpT -= dt; this.pickT -= dt;
    if (this.state !== 'rise' && this.state !== 'surface') { this.air -= dt; this.cr -= dt; }
    let fear = 0; for (let i = 0; i < n; i++) { const m = mem[i]; m.scare(sub, dt, SP.shy); fear = Math.max(fear, m.fs); }
    const ds = lead.distTo(sub), calm = sub.speed < 1.6, s = this.state;
    if (s !== 'leave' && fear > 0.25) this.startLeave(lead, sub, fear);
    else if (s === 'leave') { if (this.st <= 0) { this.recentre(f, lead, sub); this.state = 'graze'; this.wp = null; } else if (fear > 0.6) this.burst = true; }
    else if ((s === 'graze' || s === 'look' || s === 'cruise') && this.air <= 0) { this.state = 'rise'; this.st = 90; }
    else if (s === 'graze' && this.look <= 0 && ds < 35 && ds > 5 && calm && fear < 0.1) { this.state = 'look'; this.st = R(5, 9); this.look = R(50, 120); }
    else if (s === 'graze' && this.cr <= 0) { this.state = 'cruise'; this.st = R(15, 35); this.cr = R(60, 140); this.pickWp(f, lead, 14, 34); }
    else if (s === 'cruise' && (this.st <= 0 || Math.hypot(this.wp.x - lead.pos.x, this.wp.z - lead.pos.z) < 3)) { this.state = 'graze'; this.wp = null; }
    else if (s === 'look' && (this.st <= 0 || fear > 0.15 || !calm)) this.state = 'graze';
    else if (s === 'rise' && (lead.pos.y >= this.topAt(lead, sea.waterline(lead.pos.x, lead.pos.z)) - 0.35 || this.st <= 0)) { this.state = 'surface'; this.st = R(5, 9); for (let i = 0; i < n; i++) this.breath(mem[i], 'out'); }
    else if (s === 'surface' && this.st <= 0) { this.state = 'descend'; this.st = 90; this.air = R(90, 280); this.wp = null; for (let i = 0; i < n; i++) this.breath(mem[i], 'in'); }
    else if (s === 'descend' && (lead.pos.y - lead.floorY(f, SP.clear) < 2 || this.st <= 0)) this.state = 'graze';
    for (let i = 0; i < n; i++) mem[i].drive(dt, f, this.want(mem[i], i, lead, sub, f, dt));
    if (ds > 195) this.despawn();
  }
  /** after fleeing: graze where the animal ended up if that is good water, else on the best ground within reach */
  recentre(f, lead, sub) {
    if (Math.hypot(lead.pos.x - this.area.x, lead.pos.z - this.area.z) <= this.area.r * 1.1) return;
    const x = lead.pos.x, z = lead.pos.z;
    if (this.ok(f, x, z)) this.area = { x, z, r: Math.min(this.area.r, 30) };
  }
  /** the member's order object, cleared (Member.drive reads yaw, speed, turn, agile, y, pitch, pitchMax, pk, pRate, ease, fl, ceil; undefined = its default) */
  order(i) { const w = this.W[i]; w.yaw = w.speed = w.turn = w.agile = w.y = w.pitch = w.pitchMax = w.pk = w.pRate = w.ease = w.fl = w.ceil = undefined; return w; }
  /** the heading / speed / pitch / height this animal wants right now */
  want(m, i, lead, sub, f, dt) {
    const st = this.state, t = this.t, ph = m.phi, w = this.order(i), floor = m.floorY(f, SP.clear), wl = sea.waterline(m.pos.x, m.pos.z), L = m.len;
    if (st === 'leave') {
      const away = Math.atan2(m.pos.x - sub.pos.x, m.pos.z - sub.pos.z) + this.leaveJit;
      w.yaw = this.mode === 'flat' ? this.steer(m, f, away, dt) : away; w.speed = this.burst ? SP.burst : SP.travel * 1.2; w.turn = SP.turn * 1.5; w.agile = 2.2; w.y = floor + 1.2; w.fl = 0.9; w.pk = 0.25; w.ceil = 0.15 - wl;
    } else if (st === 'rise' || st === 'surface') {
      const y = this.topAt(m, wl);
      w.yaw = m.yaw + 0.2 * Math.sin(t * 0.3 + ph); w.y = y; w.ceil = -(y + 0.12 * L);   // the nostrils are the highest point: the back may break the surface a little
      if (st === 'rise') { w.speed = SP.travel; w.pitchMax = 0.65; w.pk = 0.4; w.fl = 0.8; }
      else { w.speed = 0.15; w.pitch = 0.25; w.ease = 1.5; w.fl = 0.15; w.pRate = 1.0; }
    } else if (st === 'descend') {
      if (!this.wp || this.wpT <= 0) this.pickWp(f, lead);
      w.yaw = Math.atan2(this.wp.x - m.pos.x, this.wp.z - m.pos.z) + 0.15 * Math.sin(t * 0.3 + ph); w.speed = SP.travel * 0.9; w.y = floor + 0.8; w.pitchMax = 0.7; w.pk = 0.4; w.fl = 0.7; w.ceil = 0.15 - wl;
    } else if (st === 'look') {
      w.yaw = Math.atan2(sub.pos.x - m.pos.x, sub.pos.z - m.pos.z); w.speed = 0.04; w.turn = 0.35; w.agile = 1.0; w.pitch = 0.04; w.y = floor + 0.3; w.ease = 0.9; w.fl = 0.2; w.pRate = 1.0; w.ceil = 0.15 - wl;
    } else if (st === 'cruise') {   // on to another patch: a steady, unhurried swim a little above the ground, along the creek
      w.yaw = Math.atan2(this.wp.x - m.pos.x, this.wp.z - m.pos.z) + 0.12 * Math.sin(t * 0.35 + ph); w.turn = 0.5; w.agile = 1.2;
      w.speed = SP.cruise[0] + (SP.cruise[1] - SP.cruise[0]) * (0.5 + 0.5 * Math.sin(t * 0.2 + ph)); w.y = floor + 0.55; w.pk = 0.3; w.fl = 0.5; w.ceil = 0.15 - wl;
    } else {   // graze: nose down, muzzle on the ground, a few bites between the slow steps forward
      if (!this.wp || this.wpT <= 0 || (this.pickT <= 0 && Math.hypot(this.wp.x - lead.pos.x, this.wp.z - lead.pos.z) < 3)) this.pickWp(f, lead);
      const bite = Math.sin(t * 0.9 + ph);
      w.yaw = Math.atan2(this.wp.x - m.pos.x, this.wp.z - m.pos.z) + 0.2 * Math.sin(t * 0.27 + ph); w.turn = 0.4; w.agile = 1.0;
      w.speed = SP.graze[0] + (SP.graze[1] - SP.graze[0]) * (0.5 + 0.5 * bite); w.pitch = -0.5 + 0.07 * bite; w.pRate = 1.2; w.y = floor + 0.02; w.ease = 2.5; w.fl = 0.15; w.ceil = 0.15 - wl;
    }
    if (i > 0) {   // the calf (or the mate) keeps to the mother's flank, a little behind
      const cy = Math.cos(lead.yaw), sy = Math.sin(lead.yaw), tx = lead.pos.x + cy * m.off[0] + sy * m.off[1], tz = lead.pos.z - sy * m.off[0] + cy * m.off[1], d = Math.hypot(tx - m.pos.x, tz - m.pos.z);
      w.yaw = d > 1.6 ? Math.atan2(tx - m.pos.x, tz - m.pos.z) : lead.yaw; w.speed = clamp(lead.v + (d - 0.7) * 0.6, 0.04, SP.burst); w.turn = SP.turn * 1.4; w.agile = 2.0;
    }
    return w;
  }
}

// ───────────────────────────── the group ─────────────────────────────
class ManateeGroup {
  constructor() { this.id = 'manatee'; this.party = null; this.field = null; this.plan = null; this.meadowDef = null; this.flatDef = null; this.game = null; this.flatT = 0; }
  init(game) {
    this.field = game.field; this.game = game; const plan = this.plan = game.fauna.plan;
    this.party = new ManateeParty(this, game.scene, manateeGeometry()); this.party.game = game;
    // meadows: 50-165 m from the sub like the dugong's. flat: one entity site per mangrove island and window (admitted at TUNE.flat x the rate, thinned by the climate at the island)
    this.meadowDef = plan.define('manatee.meadow', { dens: MEADOW_DENS, win: FAST, cap: 3, minD: 50, maxD: 165, test: (site, rng, f) => meadowOk(plan, f, site), species: (site, f) => (meadowOk(plan, f, site) ? SP.id : null), clim: SP });
    this.flatDef = flatDef = plan.define('manatee.flat', { dens: 0, cap: 1, k: TUNE.flat, minD: TUNE.ring[0], maxD: TUNE.ring[1], species: () => SP.id });
    game.fauna.addGroup(this);
  }
  /** a dugong party is up near the sub: one sirenian near the sub at a time (the dugong group waits for the manatee in the same way, via nearSub) */
  dugongNear(sub) { const d = this.game.dugong; return !!d && d.party.active && near(d.party.members[0], sub); }
  /** a manatee party is up within TUNE.apart of the sub */
  nearSub(sub) { return this.party.active && near(this.party.members[0], sub); }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1);
    const p = this.party;
    if (p.active) { p.update(dt, sub, ctx); return; }
    if ((p.scan -= dt) > 0) return;
    p.scan = 0.5;
    if (this.dugongNear(sub)) return;
    const rate = (SP.act[ctx.phase] ?? 1) * SP.weight * spawnMul(SP, 'manatee'), f = ctx.field, plan = this.plan;
    const site = plan.claim(this.meadowDef, sub, rate, f, ctx);
    if (site) { p.spawn(site, site.x, site.z, meadowArea(f, site), 'meadow', sub, ctx); plan.follow(site, p, p.members[0].pos); return; }
    if ((this.flatT -= 0.5) <= 0) { this.flatT = 1.5; this.spawnFlat(sub, ctx, rate); }
  }
  /** mangrove islands within reach of the sub: the island's site of this window, admitted by the rate and the climate, gets a party on a swimmable spot of its flat (a seeded sequence of spots; the first one in the ring, loaded and clear wins) */
  spawnFlat(sub, ctx, rate) {
    const f = ctx.field, plan = this.plan, p = this.party, game = this.game;
    for (const e of f.featuresNear(sub.pos.x, sub.pos.z, TUNE.ring[1] + 120)) {
      if (e.type !== 'mangrove') continue;
      const isl = e.f || e, site = plan.entity(this.flatDef, isl.id | 0, 0);
      if (!plan.admit(site, rate, climateMul(SP, isl.x, isl.z))) continue;
      const r = rngFor(plan.seed, site.sid, 'spot');
      for (let k = 0; k < 40; k++) {
        const a = r.R(0, TAU), d = isl.rf * Math.sqrt(r.R(0.1, 1)), x = isl.x + Math.sin(a) * d, z = isl.z + Math.cos(a) * d;
        const ds = Math.hypot(x - sub.pos.x, z - sub.pos.z);
        if (ds < TUNE.ring[0] || ds > TUNE.ring[1] || !flatOk(f, x, z) || !loaded(game, x, z, 6) || blockedAt(game, x, z, 1.6)) continue;
        plan.use(site); plan.rngOf(site);
        p.spawn(site, x, z, { x, z, r: 38 }, 'flat', sub, ctx); return;
      }
    }
  }
  threats(push) { if (this.party.active) this.party.threat(push, 3); }
  collide(pos, vel, hull) { return this.party.active ? this.party.collide(pos, vel, hull) : 0; }
  sightings(emit) { if (this.party.active) this.party.sights(emit); }
  hideAll() { if (this.party.active) this.party.despawn(); }
  /** Test / debug helper (window.__game.manatee.spawnNear): put a manatee `dist` metres from the sub, `yawOff` radians off its heading, on water it can swim in (a mangrove flat 1.3-6.5 m deep,
   *  else seagrass or plain shallows 2.5-16 m); kind: 'solo' | 'calf' (a mother with a calf) | 'pair'. It grazes where it is. Returns the party, or null if no such water was found. */
  spawnNear(dist = 24, yawOff = 0, sub = this.game.sub, kind = 'solo') {
    const p = this.party, f = this.field; if (p.active) p.despawn();
    const head = Math.atan2(sub.fwd.x, sub.fwd.z), ctx = { field: f, phase: 'day', profile: 'lemon' }, site = this.plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R;
    for (let k = 0; k < 80; k++) {
      const a = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(a) * d, z = sub.pos.z + Math.cos(a) * d;
      const flat = !!mangroveAt(f, x, z), mode = flat ? 'flat' : f.meadowAt(x, z) >= 0.3 ? 'meadow' : 'water';
      if (flat ? !flatOk(f, x, z) : !inWindow(f, x, z)) continue;
      p.spawn(site, x, z, { x, z, r: mode === 'meadow' ? 35 : flat ? 38 : 22 }, mode, sub, ctx, kind); return p;
    }
    return null;
  }
}

// Encyclopedia 3D view: the same model, tinted with the in-sea brightness gain
registerModel(SP.id, { geometry: () => manateeGeometry(), tint: new THREE.Color().setScalar(GAIN), kind: 'single' });

export const manatee = new ManateeGroup();
export default { name: 'manatee', init(game) { manatee.init(game); game.manatee = manatee; } };
