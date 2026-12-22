import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm, swim } from '../fauna.js';
import { registerSpecies, spawnMul, sizeMul } from '../species.js';
import { registerSetting } from '../settings.js';
import { registerSheets } from '../bestiary-data.js';
import { TURTLE_SHEETS } from '../data/turtle-sheets.js';
import { greenTurtleGeometry } from '../models/turtles.js';
import { registerModel } from '../models/registry.js';
import { sea } from '../sea.js';
import { bus } from '../bus.js';
import { hash2 } from '../noise.js';
import { rngFor } from '../rng.js';
import { FAST } from '../spawnplan.js';
import { climateMul } from '../climate.js';
import { drift } from '../drift.js';
import { meshHeight, islandsNear, loaded, blockedAt, shoreSpots } from '../shore.js';
import './birds.js';   // the page of this species comes after the seabirds' (page numbers of the older species never move)

/**
 * Green turtle (Chelonia mydas), one fauna group (fauna.addGroup) with a small pool of single meshes (flap-swimming, 'flap' creature material). A pooled turtle is one of two kinds:
 *   swimmer  cruises 0.5-1 m/s over reef, seagrass meadow and shallows (3-30 m), follows the seabed, comes up for a breath at the waterline now and then (hangs there a few seconds with the nose up),
 *            swims away from a fast or close sub; spawns on a ring 92-150 m around the sub like the other animals (rate: species weight x time of day x spawnMul(sp, 'turtles')), recycled at 200 m
 *   nester   on the beaches of cays (and, rarer, volcanic islands) at NIGHT and DAWN. Whether an island hosts turtles tonight, and how many (cay 1-3, volcanic island 1-2), is a hash of the island's seed and
 *            the night number (local date; the small hours still belong to the night before): some cays have a turtle, some have none. Each nester owns one `shoreSpots(field, island, 'beach')` spot and runs
 *            IN (rises from 2 m down at the end of the spot's water path, splash 'out', swims in) -> UP (crawls up the path, ~0.3 m/s in lurches with a rocking gait, belly on the terrain MESH)
 *            -> DIG (40-60 s: flippers sweep sand, the shell rocks and sinks a little; then hind flippers scoop) -> LAY (30 s, still) -> COVER (30 s) -> TURN -> DOWN (crawls back) -> OUT (splash 'in', swims
 *            off, then simply carries on as a swimmer). A visit is abandoned (TURN -> DOWN at 0.8 m/s, or OUT when still in the water) when the sub is within 6 m, alarm() (sub speed, white lamps) > 0.12,
 *            or the day breaks; a laying turtle is in a trance (half as shy). Nesters exist only while the sub is within 150 m (spawn 40-150 m, never closer: nothing pops in at close range) and the terrain
 *            chunks under the spot and its water path are built; they are recycled at 200 m (the visit then starts afresh, at a random stage, when the sub returns). Nothing nests by day.
 * Ashore turtles report `breaching` / `leaping` false (photo.js), `info` { ashore: true } for any turtle on land and { nest: true, ashore: true } while it digs, lays or covers (the stars, src/stars.js).
 * Test helper: __game.turtles.spawnNear(kind, dist, yawOff, sub, stage): kind 'swim' (default) or 'nest' (the nearest island with a beach, `stage` 'in' | 'up' | 'dig' | 'lay' | 'cover' | 'turn' | 'down' | 'out').
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const sm01 = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

// ───────────────────────────── species ─────────────────────────────
export const TURTLES = [
  { id: 'greenturtle', name: 'Green turtle', cls: 'greenturtle', clade: 'reptiles', min: 0, max: 30, value: 70, weight: 1.2, len: [1.4, 1.95],
    act: { night: 0.5, dawn: 1.1, morning: 1.3, day: 1.4, evening: 1 }, late: true },
];
registerSpecies(TURTLES);
registerSheets(TURTLE_SHEETS);
const SP = TURTLES[0];
const GAIN = 1.4;   // the vertex colours are authored for the model preview; the sea is darker (as the hawksbill)

// Tuning (the debug menu scales host, crawl and shy). host: share of the cays that have a nesting turtle on a given night (volisland: host x volK); range: sub distance (m) a nester is made at; hide: recycle distance;
// crawl: speed on land (m/s); flee: speed of an abandoned visit; dig / lay / cover: seconds; sens: alarm() sensitivity; fright: smoothed alarm that abandons a visit; hard: distance (m) that always does; trance: how much shyer a laying turtle is;
// swim: cruise speed range (m/s); max: swimmers at once; ring: swimmer spawn distance
const TUNE = { host: 0.6, volK: 0.4, range: [40, 150], hide: 200, crawl: 0.3, flee: 0.8, dig: [40, 60], lay: [26, 34], cover: [26, 34], sens: 0.6, fright: 0.12, hard: 6, trance: 0.5,
  swim: [0.5, 1.0], max: 2, ring: [92, 150] };
registerSetting({ id: 'turtles.nest', group: 'Surface', label: 'Green turtles: share of the cays with a nesting turtle at night (0 = none)', type: 'number', min: 0, max: 1, step: 0.05, value: TUNE.host, toggle: true, apply: (v) => { TUNE.host = v; } });
registerSetting({ id: 'turtles.crawl', group: 'Surface', label: 'Green turtles: crawling speed on the beach (m/s)', type: 'number', min: 0.1, max: 1.5, step: 0.05, value: TUNE.crawl, apply: (v) => { TUNE.crawl = v; } });
registerSetting({ id: 'turtles.shy', group: 'Surface', label: 'Green turtles: how far a nesting turtle notices the sub (x)', type: 'number', min: 0.2, max: 4, step: 0.1, value: 1, apply: (v) => { TUNE.sens = 0.6 * v; TUNE.hard = 6 * v; } });

const IN = 0, UP = 1, DIG = 2, LAY = 3, COVER = 4, TURN = 5, DOWN = 6, OUT = 7;
const STAGE = { in: IN, up: UP, dig: DIG, lay: LAY, cover: COVER, turn: TURN, down: DOWN, out: OUT };
const INFO_NEST = { nest: true, ashore: true }, INFO_ASHORE = { ashore: true };
const CHAIN = [[0.08, 0.28], [0.4, 0.06], [-0.28, 0.14]];   // sphere chain of the body: [z, radius] in body lengths
const BELLY = 0.04;   // plastron below the model origin (body lengths)
const AWASH = 0.07;   // a floating turtle's origin sits this far (body lengths) under the waterline: the back just breaks the surface
const splash = (x, z, power, dir, vy) => bus.emit('splash', { x, y: sea.waterline(x, z), z, power, dir, vy });

// ───────────────────────────── beach paths ─────────────────────────────
/** arc lengths of a spot's water path (cached on the spot): cum (per point), ang (heading toward the sea per segment), total, sw (where the mesh crosses the mean waterline) */
function prep(f, spot) {
  if (spot.pd) return spot.pd;
  const p = spot.path, n = p.length / 2, cum = new Float32Array(n), ang = new Float32Array(n);
  for (let k = 1; k < n; k++) { const dx = p[k * 2] - p[k * 2 - 2], dz = p[k * 2 + 1] - p[k * 2 - 1]; cum[k] = cum[k - 1] + Math.hypot(dx, dz); ang[k - 1] = Math.atan2(dx, dz); }
  ang[n - 1] = ang[n - 2];
  let sw = cum[n - 1];
  for (let k = 1; k < n; k++) {
    const h0 = meshHeight(f, p[k * 2 - 2], p[k * 2 - 1]), h1 = meshHeight(f, p[k * 2], p[k * 2 + 1]);
    if (h1 < 0) { sw = cum[k - 1] + (cum[k] - cum[k - 1]) * (h0 <= 0 ? 0 : h0 / (h0 - h1)); break; }
  }
  return (spot.pd = { n, cum, ang, total: cum[n - 1], sw: Math.max(1.5, sw) });
}
const _pp = { x: 0, z: 0, a: 0 };
function pathAt(pd, path, s, o = _pp) {
  s = clamp(s, 0, pd.total); let k = 1; while (k < pd.n - 1 && pd.cum[k] < s) k++;
  const c0 = pd.cum[k - 1], c1 = pd.cum[k], q = c1 > c0 ? (s - c0) / (c1 - c0) : 0;
  o.x = path[k * 2 - 2] + (path[k * 2] - path[k * 2 - 2]) * q; o.z = path[k * 2 - 1] + (path[k * 2 + 1] - path[k * 2 - 1]) * q; o.a = pd.ang[k - 1];
  return o;
}

// ───────────────────────────── one turtle ─────────────────────────────
let STAG = 0;   // probe stagger (spreads the seabed probes over 3 frames)
const DRIFT = 0.25;   // share of the local water flow (drift.js) that carries a swimming turtle (nesting turtles on a beach: 0)
class Turtle {
  constructor(scene, geo, group) {
    this.group = group; this.sp = SP; this.mat = makeCreatureMaterial({ mode: 'flap', amp: 0.12, freq: 3, wave: 2 }); this.u = this.mat.userData.u;
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.rotation.order = 'YXZ'; scene.add(this.mesh);
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.fs = 0; this.fear = 0; this.len = 1; this.t = 0; this.active = false;
    this.breaching = false; this.leaping = false;   // shared tracking flags read by photo.js: a turtle never breaches or leaps
    this.mode = 'swim'; this.key = -1; this.stag = STAG++ % 3; this.sid = null; this.rng = null; this.v = undefined; this.pd = null; this.spot = null; this.gA = -20; this.gF = 0;
    this.phase = IN; this.tp = 0; this.tdur = 0; this.s = 0; this.sv = 0; this.stroke = 0; this.rise = 0; this.popped = false; this.tOut = 0; this.abort = false; this.hurry = false; this.ashore = false; this.nesting = false;
    this.chk = 0; this.rP = 0; this.rR = 0; this.leaving = false; this.leaveT = 0; this.cruise = 0.7; this.alt = 2; this.air = 60; this.breath = 0;
  }
  place() { this.mesh.position.copy(this.pos); this.mesh.rotation.set(-this.pitch, this.yaw, this.roll); }
  common(L) {
    const R = this.rng.R;
    this.len = L; this.mesh.scale.setScalar(L); this.mat.color.setScalar(GAIN * R(0.93, 1.07));
    this.t = R(0, 50); this.fs = this.fear = 0; this.v = undefined; this.yawRate = 0; this.roll = 0; this.pitch = 0;
    this.active = true; this.gOk = false; this.abort = false; this.hurry = false; this.ashore = false; this.nesting = false; this.chk = 0.6;
  }
  scare(sub, dt, sens) {
    const f = alarm(sub, this.pos.x, this.pos.y, this.pos.z, sens);
    this.fs += (f - this.fs) * (1 - Math.exp(-dt * (f > this.fs ? 3 : 0.4))); this.fear = this.fs;
    return Math.atan2(this.pos.x - sub.pos.x, this.pos.z - sub.pos.z);
  }
  despawn(cool = 0) {
    if (this.mode === 'nest' && this.key >= 0 && cool > 0) this.group.cool.set(this.key, this.group.clock + cool);
    this.active = false; this.mesh.visible = false; this.key = -1; this.mode = 'swim'; this.ashore = this.nesting = false; this.v = undefined; this.fs = this.fear = 0; this.spot = null; this.pd = null;
  }

  // ─── swimmer ───
  spawnSwim(x, z, g, sub, site) {
    this.rng = site.rng; this.sid = site.sid; const R = this.rng.R;
    this.common(R(SP.len[0], SP.len[1]) * sizeMul(SP)); this.mode = 'swim'; this.leaving = false;
    this.cruise = R(TUNE.swim[0], TUNE.swim[1]); this.alt = R(1.5, 4.5); this.air = R(40, 100); this.breath = 0;
    const wl = sea.waterline(x, z), top = wl - 0.6 - this.len * 0.35;
    this.pos.set(x, Math.min(top, Math.max(wl - 14, g + this.alt, g + this.len * 0.4 + 0.5)), z);
    this.yaw = Math.atan2(sub.pos.x - x, sub.pos.z - z) + R(-1.2, 1.2); this.mesh.visible = true; this.place();
  }
  /** a nester that has swum out becomes an ordinary swimmer (carrying on along its heading) */
  becomeSwimmer() {
    const R = this.rng.R; this.group.cool.set(this.key, this.group.clock + R(500, 900));
    this.mode = 'swim'; this.key = -1; this.leaving = true; this.ashore = this.nesting = false; this.spot = null; this.pd = null; this.v = undefined;
    this.cruise = R(TUNE.swim[0], TUNE.swim[1]); this.alt = R(1.5, 4.5); this.air = R(60, 130); this.breath = 0; this.gOk = false; this.leaveT = 25;
  }
  updateSwim(dt, sub, ctx, f) {
    this.t += dt; const t = this.t, L = this.len, u = this.u, R = this.rng.R;
    const away = this.scare(sub, dt, 0.7);
    if (this.leaving) { this.leaveT -= dt; if (this.leaveT <= 0) this.leaving = false; }
    if (this.breath > 0) this.breath -= dt; else { this.air -= dt; if (this.air <= 0) { this.breath = Math.max(0, sea.waterline(this.pos.x, this.pos.z) - AWASH * L - this.pos.y) / 0.4 + R(14, 20); this.air = R(60, 130); } }   // the rise takes as long as the depth needs
    const up = this.breath > 6;   // rising for the first part of a breath, hanging at the top, then drifting down again
    let want = this.yaw + (0.14 * Math.sin(t * 0.11) + 0.1 * Math.sin(t * 0.27 + 2)) * 3;
    const ax = Math.sin(this.yaw), az = Math.cos(this.yaw), px = this.pos.x, pz = this.pos.z;
    if (!this.gOk || (this.group.frame + this.stag) % 3 === 0) {   // seabed under and ahead (cached for 3 frames)
      let m = Math.max(f.heightAt(px, pz), f.heightAt(px + ax * L, pz + az * L), f.heightAt(px + ax * L * 2, pz + az * L * 2), f.heightAt(px + ax * L * 4, pz + az * L * 4), f.heightAt(px + ax * 12, pz + az * 12));
      this.gA = m; this.gOk = true;
    }
    const gA = this.gA, shallow = gA > -(2.4 + L * 0.2);
    if (shallow && !this.leaving) {   // land or a shoal ahead: veer toward the deeper side
      const gl = f.heightAt(px + Math.sin(this.yaw + 0.9) * 12, pz + Math.cos(this.yaw + 0.9) * 12), gr = f.heightAt(px + Math.sin(this.yaw - 0.9) * 12, pz + Math.cos(this.yaw - 0.9) * 12);
      want = this.yaw + (gl < gr ? 1.2 : -1.2);
    } else if (this.fs > 0.08) want = away;
    const spd = swim(this, dt, this.cruise, 3.0, 2);
    this.yawRate += (clamp(angDiff(this.yaw, want), -1, 1) * (0.3 + this.fs + (shallow ? 0.9 : 0)) - this.yawRate) * (1 - Math.exp(-dt * 1.0));
    this.yaw += this.yawRate * dt;
    const wl = sea.waterline(px, pz), top = wl - AWASH * L, g0 = f.heightAt(px, pz), floor = g0 + BELLY * L + 0.35;
    const cruiseTop = wl - 0.6 - 0.35 * L, cruiseY = Math.max(wl - 14, Math.min(cruiseTop, Math.max(gA + this.alt + 1.2 * Math.sin(t * 0.07), gA + L * 0.3 + 0.9, this.leaving ? wl - 2.2 : -1e9)));   // never cruises deeper than 14 m
    const wantY = this.breath > 0 && up ? top : cruiseY;
    const atTop = this.pos.y > top - 0.3;
    this.pitch += (clamp((wantY - this.pos.y) * 0.22 / Math.max(0.5, spd), -0.5, 0.6) + (atTop && this.breath > 0 ? 0.16 : 0) - this.pitch) * (1 - Math.exp(-dt * 1.4));
    const cp = Math.cos(this.pitch);
    this.pos.x += Math.sin(this.yaw) * cp * spd * dt; this.pos.z += Math.cos(this.yaw) * cp * spd * dt; this.pos.y += Math.sin(this.pitch) * spd * dt;
    drift.carry(this.pos, DRIFT, dt);
    this.pos.y = Math.max(Math.min(this.pos.y, top), Math.min(floor, top));
    this.roll += (-this.yawRate * 1.4 - this.roll) * (1 - Math.exp(-dt * 2));
    u.uFreq.value = clamp(1.8 + spd * 1.6, 1.8, 5.5); u.uAmp.value = 0.1 + 0.05 * clamp(spd, 0, 2);
    this.place();
    if (this.group.dsub > TUNE.hide + 5) this.despawn();
  }

  // ─── nester ───
  /** a visit at `spot` of island `isl`, starting in phase `ph` (default: at random along the visit); the visit's stream and id come from `site` */
  spawnNest(isl, spot, key, ph, f, site) {
    this.rng = site.rng; this.sid = site.sid; const R = this.rng.R;
    const pd = prep(f, spot), L = R(SP.len[0], SP.len[1]) * sizeMul(SP); this.common(L);
    this.mode = 'nest'; this.key = key; this.spot = spot; this.pd = pd; this.leaving = false;
    if (ph === null || ph === undefined) { const r = this.rng(); ph = r < 0.28 ? IN : r < 0.46 ? UP : r < 0.72 ? DIG : r < 0.86 ? LAY : COVER; }
    this.phase = ph; this.tp = 0; this.tdur = 0; this.stroke = R(0, TAU); this.rise = 0; this.popped = false; this.tOut = 0; this.sv = 0.5; this.leaveT = 0;
    this.s = ph === IN ? pd.total : ph === UP || ph === DOWN ? R(0.15, 0.85) * pd.sw : ph === OUT ? pd.sw + 1 : 0;
    if (ph === OUT) this.sv = 0.6;
    this.enter(ph); if (ph === DIG || ph === LAY || ph === COVER) this.tp = R(0, this.tdur * 0.8);
    const o = pathAt(pd, spot.path, this.s); this.pos.set(o.x, 0, o.z);
    this.yaw = ph === TURN || ph === DOWN || ph === OUT ? o.a : o.a + Math.PI; this.pitch = this.roll = 0;
    this.pos.y = this.ashoreNow() ? meshHeight(f, o.x, o.z) + BELLY * L : Math.max(sea.waterline(o.x, o.z) - AWASH * L - (ph === IN ? 1.4 : 0), f.heightAt(o.x, o.z) + BELLY * L + 0.05);
    this.mesh.visible = true; this.place();
  }
  ashoreNow() { const p = this.phase; return p >= UP && p <= DOWN; }
  /** set up phase ph (timers); DIG / LAY / COVER get their duration */
  enter(ph) {
    const R = this.rng.R; this.phase = ph; this.tp = 0;
    this.tdur = ph === DIG ? R(TUNE.dig[0], TUNE.dig[1]) : ph === LAY ? R(TUNE.lay[0], TUNE.lay[1]) : ph === COVER ? R(TUNE.cover[0], TUNE.cover[1]) : 0;
    this.nesting = ph === DIG || ph === LAY || ph === COVER; this.ashore = ph >= UP && ph <= DOWN;
  }
  /** leave the visit: still in the water: swim out; ashore: turn and crawl down (hurrying) */
  giveUp(cool, hurry = true) {
    if (this.abort) return; this.abort = true; this.group.cool.set(this.key, this.group.clock + cool);
    if (this.phase === IN) { this.enter(OUT); this.sv = 0.6; this.tOut = 0; } else if (this.phase <= COVER) { this.enter(TURN); this.hurry = hurry; }
  }
  updateNest(dt, sub, ctx, f) {
    this.t += dt; this.tp += dt; const L = this.len, pd = this.pd, path = this.spot.path, u = this.u;
    // disturbance: the sub close, fast or with its lamps near (alarm), or the day breaking
    const dx = sub.pos.x - this.pos.x, dy = sub.pos.y - this.pos.y, dz = sub.pos.z - this.pos.z, d = Math.hypot(dx, dy, dz);
    const al = alarm(sub, this.pos.x, this.pos.y + L * 0.1, this.pos.z, TUNE.sens);
    this.fs += (al - this.fs) * (1 - Math.exp(-dt * (al > this.fs ? 3 : 0.4))); this.fear = this.fs;
    if (!this.abort && this.phase !== DOWN && this.phase !== OUT) {
      const tr = this.phase === LAY ? TUNE.trance : 1;
      if (this.fs > TUNE.fright / tr || d < TUNE.hard * tr) this.giveUp(240);
      else if (ctx.phase !== 'night' && ctx.phase !== 'dawn') this.giveUp(0, false);
    }
    const crawl = TUNE.crawl;
    let ty = this.yaw, rate = 1.5, rockP = 0, rockR = 0, sink = 0, amp = 0, fq = 2.5, wet = false;
    const o = pathAt(pd, path, this.s), a = o.a;
    switch (this.phase) {
      case IN:
        wet = true; this.rise = Math.min(1, this.rise + dt / 5); this.s -= 0.7 * dt; ty = a + Math.PI; amp = 0.13; fq = 3.4;
        if (!this.popped && this.rise > 0.82) { this.popped = true; splash(o.x, o.z, 0.14, 'out', 1); }
        if (this.s <= pd.sw) { this.s = pd.sw; this.enter(UP); }
        break;
      case UP: case DOWN: {
        const down = this.phase === DOWN; this.stroke += dt * 3.5; const q = 0.5 + 0.5 * Math.sin(this.stroke), lurch = (0.3 + 1.4 * q * q) / 0.825;
        const v = (down && this.hurry ? TUNE.flee : crawl) * lurch;
        this.s += (down ? v : -v) * dt; ty = down ? a : a + Math.PI; amp = 0.07; fq = 3.5; rockR = 0.07 * Math.sin(this.stroke); rockP = 0.02 * Math.sin(this.stroke * 2); rate = 1.2;
        if (down && this.s >= pd.sw) { this.s = pd.sw; const e = pathAt(pd, path, pd.sw, o); splash(e.x, e.z, 0.15, 'in', -1.2); this.enter(OUT); this.sv = 0.5; this.tOut = 0; this.hurry = false; }
        else if (!down && this.s <= 0) { this.s = 0; this.enter(DIG); }
        break;
      }
      case DIG: {   // first a body pit (the front flippers sweep, the shell rocks and sinks), then the egg chamber (the hind flippers scoop in turn: small shakes)
        const k = this.tp / this.tdur; this.stroke += dt * (k < 0.55 ? 2.6 : 5.5); ty = a + Math.PI + 0.05 * Math.sin(this.t * 0.3); sink = 0.045 * sm01(k * 3);
        if (k < 0.55) { amp = 0.1; fq = 2.6; rockR = 0.05 * Math.sin(this.stroke * 0.5); rockP = 0.03 * Math.sin(this.stroke); } else { amp = 0.012; fq = 5.5; rockR = 0.035 * Math.sin(this.stroke); rockP = 0.015 * Math.sin(this.stroke * 0.5 + 1); }
        if (this.tp >= this.tdur) this.enter(LAY);
        break;
      }
      case LAY: {   // still; every few seconds a small shudder as the eggs drop
        this.stroke += dt; ty = a + Math.PI; sink = 0.045; const j = Math.max(0, Math.sin(this.t * 1.4)); rockP = 0.012 * Math.pow(j, 8); amp = 0; fq = 1;
        if (this.tp >= this.tdur) this.enter(COVER);
        break;
      }
      case COVER: {   // the front flippers throw sand over the nest, the shell rocks, the pit fills
        const k = this.tp / this.tdur; this.stroke += dt * 2.8; ty = a + Math.PI + 0.25 * Math.sin(this.t * 0.4); sink = 0.045 * (1 - sm01(k * 1.4 - 0.2)); amp = 0.11; fq = 2.8; rockR = 0.06 * Math.sin(this.stroke * 0.5); rockP = 0.03 * Math.sin(this.stroke);
        if (this.tp >= this.tdur) this.enter(TURN);
        break;
      }
      case TURN:   // turns on the spot by pushing with the flippers, then heads down the beach
        this.stroke += dt * 3; ty = a; rate = this.hurry ? 1.3 : 0.5; amp = 0.07; fq = 3; rockR = 0.06 * Math.sin(this.stroke); rockP = 0.02 * Math.sin(this.stroke * 2);
        if (Math.abs(angDiff(this.yaw, a)) < 0.2) this.enter(DOWN);
        break;
      case OUT:
        wet = true; this.tOut += dt; this.sv = Math.min(0.9, this.sv + 0.25 * dt); this.s += this.sv * dt; ty = a; amp = 0.14; fq = 3.2;
        if (this.s >= pd.total - 0.3) { this.becomeSwimmer(f); return; }
        break;
    }
    if (this.phase === DIG || this.phase === LAY || this.phase === COVER) this.s = 0;   // (the turtle stands on the spot)
    const e = pathAt(pd, path, this.s), x = e.x, z = e.z;
    this.yaw += clamp(angDiff(this.yaw, ty), -rate * dt, rate * dt);
    u.uAmp.value += (amp - u.uAmp.value) * (1 - Math.exp(-dt * 4)); u.uFreq.value = fq;
    this.pos.x = x; this.pos.z = z;
    if (this.phase >= UP && this.phase <= DOWN) {   // ashore: belly on the terrain MESH (the 1.6 m grid of field.heightAt), tilted to it
      const sa = Math.sin(this.yaw), ca = Math.cos(this.yaw), A = 0.33 * L, B = 0.26 * L;
      const h0 = meshHeight(f, x, z), hf = meshHeight(f, x + sa * A, z + ca * A), hb = meshHeight(f, x - sa * A, z - ca * A), hr = meshHeight(f, x + ca * B, z - sa * B), hl = meshHeight(f, x - ca * B, z + sa * B);
      const yT = Math.max(h0, (hf + hb) * 0.5, (hr + hl) * 0.5) + BELLY * L - sink * L, k = 1 - Math.exp(-dt * 8);
      this.pos.y += (yT - this.pos.y) * k;
      this.pitch += (clamp(Math.atan2(hf - hb, 2 * A), -0.5, 0.5) - this.pitch) * k; this.roll += (clamp(Math.atan2(hr - hl, 2 * B), -0.5, 0.5) - this.roll) * k;
      this.rP = rockP; this.rR = rockR;
    } else if (wet) {   // swimming in on / out of the shallows
      const wl = sea.waterline(x, z), g = f.heightAt(x, z), top = wl - AWASH * L, extra = this.phase === IN ? 1.4 * (1 - sm01(this.rise)) : 1.7 * sm01(this.tOut / 6);
      const yT = Math.min(top, Math.max(top - extra, g + BELLY * L + 0.05)), vy = (yT - this.pos.y) / Math.max(dt, 1e-3);
      this.pos.y += (yT - this.pos.y) * (1 - Math.exp(-dt * 6));
      this.pitch += (clamp(vy / 0.9, -0.5, 0.5) - this.pitch) * (1 - Math.exp(-dt * 2)); this.roll += (0 - this.roll) * (1 - Math.exp(-dt * 2)); this.rP = this.rR = 0;
    }
    this.mesh.position.copy(this.pos); this.mesh.rotation.set(-(this.pitch + this.rP), this.yaw, this.roll + this.rR);
    // the terrain under an ashore turtle must be built (chunks stream out beyond ~160 m)
    if (this.ashore && (this.chk -= dt) <= 0) { this.chk = 0.7; if (!loaded(this.group.game, x, z, 6)) this.despawn(); }
    if (this.group.dsub > TUNE.hide) this.despawn();
  }

  update(dt, sub, ctx, f) { if (this.mode === 'nest') this.updateNest(dt, sub, ctx, f); else this.updateSwim(dt, sub, ctx, f); }

  /** sphere-chain body: pushes (pos) out and cancels the inward velocity; returns the impact speed */
  collide(pos, vel, radius) {
    if (!this.active) return 0;
    const L = this.len, cp = Math.cos(this.pitch), fx = Math.sin(this.yaw) * cp, fy = Math.sin(this.pitch), fz = Math.cos(this.yaw) * cp, speed = this.mode === 'nest' ? 0.3 : this.v ?? this.cruise;
    if (Math.abs(pos.x - this.pos.x) > L || Math.abs(pos.z - this.pos.z) > L || Math.abs(pos.y - this.pos.y) > L) return 0;
    let best = 0;
    for (const [z, r0] of CHAIN) {
      const r = r0 * L + radius, sx = this.pos.x + fx * z * L, sy = this.pos.y + fy * z * L, sz = this.pos.z + fz * z * L;
      const ox = pos.x - sx, oy = pos.y - sy, oz = pos.z - sz, d2 = ox * ox + oy * oy + oz * oz;
      if (d2 >= r * r) continue;
      const d = Math.sqrt(d2) || 1e-4, nx = ox / d, ny = oy / d, nz = oz / d;
      pos.x = sx + nx * r; pos.y = sy + ny * r; pos.z = sz + nz * r;
      const vn = (vel.x - fx * speed) * nx + (vel.y - fy * speed) * ny + (vel.z - fz * speed) * nz;
      if (vn < 0) { vel.x -= nx * vn * 1.15; vel.y -= ny * vn * 1.15; vel.z -= nz * vn * 1.15; best = Math.max(best, -vn); }
    }
    return best;
  }
  sights(emit) {
    const L = this.len, ash = this.ashore;
    emit(SP, 'big', L * 1.12, this.pos.x, this.pos.y + (ash ? 0.06 * L : 0), this.pos.z, { maxDist: ash ? 110 : 160, minFrac: 0.01, info: this.nesting ? INFO_NEST : ash ? INFO_ASHORE : null, flag: this });
  }
}

// ───────────────────────────── the group ─────────────────────────────
const SLOTS = 5, NEST_MAX = 3;
const NESTY = (p) => p === 'night' || p === 'dawn';
const ISL_TYPES = ['cay', 'volisland'];
// swimmers per km2 and 10-minute window at multiplier 1 in good habitat (reef, meadow, shallows), calibrated by simulation against the timer system this replaced (spawn counts of a cruising sub, see CONTRIBUTING.md)
const SWIM_DENS = 45;
/** can a swimmer live at this site: depth 3.5-30 m on reef, seagrass meadow or shallows; the old "best of 9 spots" roll (score x R(0.8, 1) >= 0.3) is a stable roll of the site (a pure function: the plan listing agrees) */
function swimOk(plan, f, site) {
  const g = f.heightAt(site.x, site.z);
  if (-g < SP.min + 3.5 || -g > SP.max) return false;
  const s = Math.max(f.reefAt ? f.reefAt(site.x, site.z) : 0, f.meadowAt ? f.meadowAt(site.x, site.z) : 0, -g < 14 ? 0.4 : 0);
  if (s >= 0.375) return true;
  return s >= 0.3 && s * rngFor(plan.seed, site.sid, 'acc').R(0.8, 1) >= 0.3;
}

class TurtleGroup {
  constructor() { this.id = 'turtles'; this.slots = []; this.game = null; this.plan = null; this.frame = 0; this.clock = 0; this.scanT = 0.7; this.nestT = 1; this.dsub = 0; this.cool = new Map(); this.night = 0; this.nightT = 0; this.swimDef = null; this.nestDef = null; }
  init(game) {
    this.game = game; const geo = greenTurtleGeometry(), plan = this.plan = game.fauna.plan;
    for (let i = 0; i < SLOTS; i++) this.slots.push(new Turtle(game.scene, geo, this));
    this.swimDef = plan.define('turtles.swim', { dens: SWIM_DENS, win: FAST, cap: 3, minD: TUNE.ring[0], maxD: TUNE.ring[1], test: (site, rng, f) => swimOk(plan, f, site), species: (site, f) => (swimOk(plan, f, site) ? SP.id : null), clim: SP });
    // nesters: one stable site per island beach spot and window; whether the island hosts turtles tonight stays the hash of hosts() (cap 1: every fresh site is admitted at rate 1)
    this.nestDef = plan.define('turtles.nest', { dens: 0, cap: 1, minD: TUNE.range[0], maxD: TUNE.range[1], species: () => SP.id });
    game.fauna.addGroup(this);
  }
  /** the night number of the local date; the small hours still belong to the night before */
  nightKey() {
    if (this.clock - this.nightT < 20 && this.night) return this.night;
    this.nightT = this.clock; const d = new Date(), h = this.game.daylight ? this.game.daylight.hour : d.getHours();
    this.night = Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000) - (h < 12 ? 1 : 0);
    return this.night;
  }
  /** how many turtles nest on island `isl` tonight (deterministic: a hash of the island's seed and the night number) */
  hosts(isl) {
    const cay = isl.type === 'cay', share = (cay ? TUNE.host : TUNE.host * TUNE.volK) * Math.min(1, spawnMul(SP, 'turtles'));
    const night = this.nightKey(), u = hash2(isl.seed | 0, night, 0x7571) / 4294967296;
    if (u >= share) return 0;
    const v = hash2(isl.seed | 0, night, 0x91) / 4294967296;
    return cay ? 1 + Math.floor(v * 3) : 1 + Math.floor(v * 2);
  }
  swimmers() { let n = 0; for (const a of this.slots) if (a.active && a.mode === 'swim') n++; return n; }
  nesters() { let n = 0; for (const a of this.slots) if (a.active && a.mode === 'nest') n++; return n; }
  free() { for (const a of this.slots) if (!a.active) return a; return null; }
  update(dt, sub, ctx) {
    dt = Math.min(dt, 0.1); this.frame++; this.clock += dt;
    const f = ctx.field;
    for (const a of this.slots) if (a.active) { this.dsub = Math.hypot(a.pos.x - sub.pos.x, a.pos.z - sub.pos.z); a.update(dt, sub, ctx, f); }
    // swimmers: planned sites on a ring around the sub (92-150 m), claimed only while a slot is free
    if ((this.scanT -= dt) <= 0) {
      this.scanT = 0.5;
      const a = this.swimmers() < TUNE.max ? this.free() : null;
      if (a) {
        const site = this.plan.claim(this.swimDef, sub, (SP.act[ctx.phase] ?? 1) * (SP.weight / 2) * spawnMul(SP, 'turtles'), f, ctx);
        if (site) { a.spawnSwim(site.x, site.z, f.heightAt(site.x, site.z), sub, site); this.plan.follow(site, a); }
      }
    }
    // nesters: islands near the sub, at night and dawn
    this.nestT -= dt;
    if (this.nestT <= 0) { this.nestT = 2; if (NESTY(ctx.phase) && this.nesters() < NEST_MAX) this.scheduleNests(f, sub, ctx); if (this.cool.size > 60) this.cool.clear(); }
  }
  scheduleNests(f, sub, ctx) {
    const isls = islandsNear(f, sub.pos.x, sub.pos.z, 230, ISL_TYPES), game = this.game, plan = this.plan;
    for (const isl of isls) {
      const n = this.hosts(isl); if (!n) continue;
      const spots = shoreSpots(f, isl, 'beach'), m = Math.min(n, spots.length);
      for (let k = 0; k < m; k++) {
        const spot = spots[k], key = isl.id * 16 + k;
        if ((this.cool.get(key) ?? 0) > this.clock || this.liveKey(key)) continue;
        const site = plan.entity(this.nestDef, isl.id | 0, k); if (!plan.admit(site, 1, climateMul(SP, spot.x, spot.z))) continue;   // this spot's visit of the window was already made
        const d = Math.hypot(spot.x - sub.pos.x, spot.z - sub.pos.z); if (d < TUNE.range[0] || d > TUNE.range[1]) continue;
        const pd = prep(f, spot), e = pd.n * 2;
        if (!loaded(game, spot.x, spot.z, 10) || !loaded(game, spot.path[e - 2], spot.path[e - 1], 6)) continue;
        if (this.blocked(spot, pd)) { this.cool.set(key, this.clock + 600); continue; }
        const a = this.free(); if (!a) return;
        plan.use(site); plan.rngOf(site);
        a.spawnNest(isl, spot, key, null, f, site); if (this.nesters() >= NEST_MAX) return;
      }
    }
  }
  liveKey(key) { for (const a of this.slots) if (a.active && a.mode === 'nest' && a.key === key) return true; return false; }
  /** a rock collider of the built chunks on the spot or along its beach path */
  blocked(spot, pd) {
    const p = spot.path; for (let k = 0; k < pd.n; k += 2) if (pd.cum[k] < pd.sw + 1 && blockedAt(this.game, p[k * 2], p[k * 2 + 1], 1.4)) return true;
    return false;
  }
  threats() {}
  collide(pos, vel, radius) { let best = 0; for (const a of this.slots) if (a.active) best = Math.max(best, a.collide(pos, vel, radius)); return best; }
  sightings(emit) { for (const a of this.slots) if (a.active && a.mesh.visible) a.sights(emit); }
  hideAll() { for (const a of this.slots) if (a.active) a.despawn(); }
  /**
   * Test / debug helper (window.__game.turtles.spawnNear): kind 'swim' puts a swimmer `dist` metres from the sub, `yawOff` radians off its heading, over water 3.5-30 m deep; kind 'nest' puts a nesting
   * turtle on a beach spot of the nearest cay or volcanic island that has one (the spot nearest to the sub), in phase `stage` ('in' | 'up' | 'dig' | 'lay' | 'cover' | 'turn' | 'down' | 'out'; default 'dig'),
   * whatever the time of day. Returns the turtle, or null.
   */
  spawnNear(kind = 'swim', dist = 12, yawOff = 0, sub = this.game.active || this.game.sub, stage = 'dig') {
    const f = this.game.field, plan = this.plan; let a = this.slots.find((s) => !s.active) || this.slots[0]; if (a.active) a.despawn();
    if (kind === 'nest') {
      let best = null, bd = 1e9;
      for (const isl of islandsNear(f, sub.pos.x, sub.pos.z, 500, ISL_TYPES)) {
        const spots = shoreSpots(f, isl, 'beach');
        spots.forEach((s, k) => { const d = Math.hypot(s.x - sub.pos.x, s.z - sub.pos.z); if (d < bd && loaded(this.game, s.x, s.z, 10)) { bd = d; best = { isl, s, k }; } });
      }
      if (!best) return null;
      a.spawnNest(best.isl, best.s, best.isl.id * 16 + best.k, STAGE[stage] ?? DIG, f, plan.debugSite(best.s.x, best.s.z)); this.cool.delete(best.isl.id * 16 + best.k); return a;
    }
    const head = Math.atan2(sub.fwd.x, sub.fwd.z), site = plan.debugSite(sub.pos.x, sub.pos.z), R = site.rng.R;
    for (let k = 0; k < 40; k++) {
      const ang = head + yawOff + (k ? R(-2.5, 2.5) : 0), d = dist + k * 0.5, x = sub.pos.x + Math.sin(ang) * d, z = sub.pos.z + Math.cos(ang) * d, g = f.heightAt(x, z);
      if (-g >= SP.min + 3.5 && -g <= SP.max) { a.spawnSwim(x, z, g, sub, site); return a; }
    }
    return null;
  }
}

registerModel(SP.id, { geometry: () => greenTurtleGeometry(), tint: new THREE.Color().setScalar(GAIN), kind: 'single' });

export const turtles = new TurtleGroup();
export default { name: 'turtles', init(game) { turtles.init(game); game.turtles = turtles; } };
