import * as THREE from 'three';
import { registerSpecies, sizeMul } from '../species.js';
import { registerSheets } from '../bestiary-data.js';
import { JELLY_SHEETS } from '../data/jelly-sheets.js';
import * as M from '../models/jellies.js';
import { registerModel } from '../models/registry.js';
import { Cluster, setInst, current, defineCell, clipTravel } from './deep.js';
import { drift } from '../drift.js';

/**
 * Shallow-water jellyfish: blooms of 5-25 moon jellies / compass jellies drifting with the current between 6 and 42 m.
 * One fauna group (fauna.addGroup) with a fixed pool of instanced blooms (memory fixed at construction). A bloom spawns on a ring around
 * the sub where the biome and the seabed allow it (open water and reefs preferred, the Manta sees twice as many), pulses, drifts, rises and
 * sinks a little, keeps inside its depth band and above the seabed. A slow sub is ignored; a fast sub pushes a bloom away.
 * The Manta's hidden dance game (features/dance.js) borrows the members of a bloom (`frozen`, P, SZ, mesh).
 */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const DRIFT = 1;   // share of the local water flow (drift.js) that carries a bloom: jellyfish drift with the water

export const JELLIES = [
  { id: 'moonjelly', name: 'Moon jelly', min: 6, max: 40, value: 14, weight: 3, len: [0.55, 0.95], hang: 0.55,
    aff: { open: 0.9, reef: 0.7, bigreef: 0.7, wreck: 0.5, cave: 0.4, deep: 0.35 }, profile: { manta: 2, other: 1 }, act: { night: 1.5, dawn: 1.2, morning: 1, day: 1, evening: 1.2 } },
  { id: 'compassjelly', name: 'Compass jelly', min: 8, max: 42, value: 34, rare: true, weight: 1, len: [0.7, 1.2], hang: 1.5,
    aff: { open: 0.8, deep: 0.5, reef: 0.45, bigreef: 0.6, wreck: 0.4, cave: 0.3 }, profile: { manta: 2, other: 0.8 }, act: { night: 1.4, dawn: 1.2, morning: 1, day: 0.9, evening: 1.2 } },
];
const BY_ID = Object.fromEntries(JELLIES.map((s) => [s.id, s]));
/** candidate sites per km2 and 10-minute window at spawn multiplier 1 (spawnplan.js), calibrated by simulation against the timer system this replaced (spawn counts per species, see CONTRIBUTING.md) */
const DENS = { moonjelly: 18.9, compassjelly: 16.1 };
registerSpecies(JELLIES);
registerSheets(JELLY_SHEETS);

const CAP = 25;
const GEO = {};
const geo = (id) => (GEO[id] ||= M.MODELS[id]());
const _cur = { x: 0, z: 0 };
const _col = new THREE.Color();
const TINT = {   // (colour, R): R is the bloom's own stream
  moonjelly: (c, R) => c.setHSL(R(0.5, 0.62), R(0.1, 0.4), R(0.82, 0.95)).multiplyScalar(R(1.0, 1.15)),
  compassjelly: (c, R) => c.setHSL(R(0.08, 0.12), R(0.3, 0.6), R(0.78, 0.92)).multiplyScalar(R(1.0, 1.1)),
};

/** A bloom of drifting jellies carried by the current, pulsing, rising and sinking a little; see-through material. */
export class JellyBloom extends Cluster {
  constructor(scene, def) {
    super(scene, def, geo(def.id), CAP, { mode: 'pulse', freq: 1.3, amp: 0.22, wave: 4, axis: [0, 1, 0], pulse: 0.3 }); this.grp = 'jellies';
    this.mat.transparent = true; this.mat.opacity = 0.72; this.mat.depthWrite = false;
    this.sink = new Float32Array(CAP); this.y0 = 0;
    this.cG = { ok: false, f: 0, x: 0, z: 0, g: 0, gx: 0, gz: 0, m: 1 };   // cached seabed probe under the centre (and the slope there while it is shallow)
  }
  // members keep their cached floor in this.FL (probed at this.FX / this.FZ, see Cluster)
  /** lowest y a member may take at (x, z): the tentacles hang below the bell and must stay above the seabed */
  floor(field, x, z, size) { return field.heightAt(x, z) + this.def.hang * size + 0.6; }
  spawn(field, sub, ctx, ps, at) {
    const def = this.def, rng = this.rng = ps.rng, R = rng.R; this.sid = ps.sid; this.ps = ps;
    const px = ps.x, pz = ps.z, pg = field.heightAt(px, pz);
    this.n = at && at.n ? Math.min(CAP, at.n) : Math.floor(R(5, 26)); this.radius = R(3.5, 5) + this.n * 0.22; this.t = R(0, 100); this.fear = 0;
    this.c.set(px, Math.max(at ? at.y : clamp(sub.pos.y + R(-8, 8), -def.max, -def.min), pg + def.hang * def.len[1] * sizeMul(def) + 1.5), pz); this.y0 = this.c.y;
    const tint = TINT[def.id], szK = sizeMul(def);
    for (let i = 0; i < this.n; i++) {
      const j = i * 3; this.O[j] = R(-1, 1); this.O[j + 1] = R(-0.5, 0.5); this.O[j + 2] = R(-1, 1); this.PH[i] = R(0, 6.28); this.SZ[i] = R(def.len[0], def.len[1]) * szK; this.YAW[i] = R(0, 6.28);
      this.sink[i] = R(-0.05, 0.05);
      this.P[j] = this.c.x + this.O[j] * this.radius; this.P[j + 2] = this.c.z + this.O[j + 2] * this.radius;
      this.FL[i] = this.floor(field, this.P[j], this.P[j + 2], this.SZ[i]); this.FX[i] = this.P[j]; this.FZ[i] = this.P[j + 2];
      this.P[j + 1] = Math.max(this.c.y + this.O[j + 1] * this.radius * 0.5, this.FL[i]);
      this.tint(i, tint(_col, R));
    }
    this.mesh.instanceColor.needsUpdate = true; this.mesh.count = this.n; this.active = true; this.cG.ok = false;
    return true;
  }
  update(dt, frame, field, sub, ctx) {
    this.t += dt; const t = this.t, def = this.def; void ctx;
    // shy only of speed: a slow sub is ignored, a fast one pushes the bloom away
    const dx = this.c.x - sub.pos.x, dz = this.c.z - sub.pos.z, d = Math.hypot(dx, dz) + 0.1, reach = this.radius + 14;
    const target = clamp((sub.speed - 2) / 3, 0, 1) * clamp(1 - Math.hypot(dx, this.c.y - sub.pos.y, dz) / reach, 0, 1);
    this.fear += (target - this.fear) * (1 - Math.exp(-dt * (target > this.fear ? 3 : 0.5)));
    const f = this.fear;
    if (!this.frozen) {
      current(this.c.x, this.c.z, t, _cur);
      this.c.x += _cur.x * dt; this.c.z += _cur.z * dt;
      drift.carry(this.c, DRIFT, dt);   // the real current (currents.js) on top of the gentle ambient drift above; the members follow the centre
      if (f > 0.02) { this.c.x += dx / d * f * 1.4 * dt; this.c.z += dz / d * f * 1.4 * dt; }
      // drifting into shallows: steer toward deeper water
      // the centre's seabed (and, in the shallows, the slope) is probed every 6 frames, at once after the drift that could eat its clearance
      const cg = this.cG, cx = this.c.x - cg.x, cz = this.c.z - cg.z;
      if (!cg.ok || (frame + this.stag) % 6 === 0 || cx * cx + cz * cz > clipTravel(this.c.y - cg.g)) {
        cg.ok = true; cg.x = this.c.x; cg.z = this.c.z; cg.g = field.heightAt(cg.x, cg.z); cg.gx = cg.gz = 0; cg.m = 1;
        if (-cg.g < def.min + 9) { const e = 8; cg.gx = field.heightAt(cg.x + e, cg.z) - field.heightAt(cg.x - e, cg.z); cg.gz = field.heightAt(cg.x, cg.z + e) - field.heightAt(cg.x, cg.z - e); cg.m = Math.hypot(cg.gx, cg.gz) + 1e-3; }
      }
      const gC = cg.g;
      if (-gC < def.min + 9) { this.c.x -= cg.gx / cg.m * 0.8 * dt; this.c.z -= cg.gz / cg.m * 0.8 * dt; }
      const wantY = Math.max(clamp(this.y0 + 4 * Math.sin(t * 0.03), -def.max, -def.min), gC + def.hang * def.len[1] * sizeMul(def) + 1.5);
      this.c.y += (wantY - this.c.y) * (1 - Math.exp(-dt * 0.4));
    }
    this.mat.userData.u.uFreq.value = 1.2 + f * 2.2;
    const kf = 1 - Math.exp(-dt * 0.5);
    for (let i = 0; i < this.n; i++) {
      const j = i * 3, a = t * 0.05 + this.PH[i];
      const tx = this.c.x + this.O[j] * this.radius + Math.sin(a) * 1.2, tz = this.c.z + this.O[j + 2] * this.radius + Math.cos(a * 0.8) * 1.2;
      const ty = this.c.y + this.O[j + 1] * this.radius * 0.5 + Math.sin(t * 0.21 + this.PH[i]) * 0.7 + this.sink[i] * Math.sin(t * 0.07) * 20;
      this.P[j] += (tx - this.P[j]) * kf; this.P[j + 1] += (ty - this.P[j + 1]) * kf; this.P[j + 2] += (tz - this.P[j + 2]) * kf;
      // the member's floor is re-probed every 6 frames (staggered), at once after the travel that could eat its clearance (see clipTravel)
      const fx = this.P[j] - this.FX[i], fz = this.P[j + 2] - this.FZ[i], mv = fx * fx + fz * fz;
      if ((i + frame) % 6 === 0 || mv > clipTravel(this.P[j + 1] - this.FL[i])) { this.FL[i] = this.floor(field, this.P[j], this.P[j + 2], this.SZ[i]); this.FX[i] = this.P[j]; this.FZ[i] = this.P[j + 2]; }
      this.P[j + 1] = Math.max(this.FL[i], Math.min(this.P[j + 1], -def.min));   // inside the depth band, the seabed wins
      this.YAW[i] += dt * 0.08 * Math.sin(this.PH[i]);
      setInst(this.mesh, i, this.P[j], this.P[j + 1], this.P[j + 2], this.YAW[i], 0.05 * Math.sin(t * 0.3 + this.PH[i]), 0.05 * Math.cos(t * 0.27 + this.PH[i]), this.SZ[i]);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

class JellyGroup {
  constructor(game) {
    this.id = 'jellies'; this.game = game; const scene = game.scene, plan = this.plan = game.fauna.plan;
    this.blooms = [new JellyBloom(scene, BY_ID.moonjelly), new JellyBloom(scene, BY_ID.moonjelly), new JellyBloom(scene, BY_ID.compassjelly)];
    const cell = {}; for (const id in DENS) cell[id] = defineCell(game, `jellies.${id}`, BY_ID[id], { dens: DENS[id] });   // the two moon jelly blooms share one source
    for (const g of this.blooms) { g.plan = plan; g.pdef = cell[g.def.id]; }
    this.frame = 0;
  }
  update(dt, sub, ctx) {
    this.frame++; const { field } = ctx;
    for (const g of this.blooms) {
      if (g.active) {
        if (Math.hypot(g.c.x - sub.pos.x, g.c.z - sub.pos.z) > 175 && !g.frozen) { g.hide(); continue; }   // (its site stays used for the rest of the window)
        g.update(dt, this.frame, field, sub, ctx);
      } else g.scan(dt, field, sub, ctx);
    }
  }
  hideAll() { for (const g of this.blooms) { g.hide(); g.scanT = 15; } }
  sightings(emit) {
    for (const g of this.blooms) {
      if (!g.active || g.mesh.count === 0 || emit.occluded(g.c.x, g.c.y, g.c.z)) continue;
      for (let i = 0; i < g.n; i++) { const j = i * 3; emit(g.def, 'fish', g.SZ[i], g.P[j], g.P[j + 1], g.P[j + 2], { maxDist: 70, minFrac: 0.005, checked: true }); }
    }
  }
  /** test / debug (window.__game.jellies): put a frozen bloom of `species` right in front of the sub */
  pose(id = 'moonjelly', { dist = 6, dy = 0, count = 12 } = {}) {
    const sub = this.game.sub, field = this.game.field, ctx = { field, phase: 'day', profile: 'manta', biome: () => null, threats: [], frame: 0, sub };
    for (const g of this.blooms) if (g.frozen || g.def.id === id) { g.hide(); g.frozen = false; }
    const g = this.blooms.find((b) => b.def.id === id);
    const x = sub.pos.x + Math.sin(sub.yaw) * dist, z = sub.pos.z + Math.cos(sub.yaw) * dist;
    g.spawn(field, sub, ctx, this.plan.debugSite(x, z), { x, z, y: sub.pos.y + dy, n: count });   // a debug site: never one of the plan's cell sites
    g.radius = g.n > 1 ? 2.2 : 0.5; g.frozen = true;
    for (let i = 0; i < g.n; i++) {   // a tight group: re-seat the members inside the smaller radius
      const j = i * 3; g.P[j] = g.c.x + g.O[j] * g.radius; g.P[j + 2] = g.c.z + g.O[j + 2] * g.radius;
      g.FL[i] = g.floor(field, g.P[j], g.P[j + 2], g.SZ[i]); g.FX[i] = g.P[j]; g.FZ[i] = g.P[j + 2];
      g.P[j + 1] = Math.max(g.c.y + g.O[j + 1] * g.radius * 0.5, g.FL[i]);
    }
    return g;
  }
}

for (const def of JELLIES) {
  registerModel(def.id, { geometry: M.MODELS[def.id], tint: def.id === 'moonjelly' ? new THREE.Color().setHSL(0.56, 0.25, 0.88) : new THREE.Color().setHSL(0.1, 0.45, 0.85), kind: 'single' });
}

export default {
  name: 'jellies',
  init(game) { game.jellies = game.fauna.addGroup(new JellyGroup(game)); },
};
export { JellyGroup };
