/**
 * The spawn plan: what stands where is a pure function of (world seed, 128 m cell, time window), the same on every device and on every visit within a window.
 * The world is a torus (world-size.js): cells, cache keys, ids and streams use the canonical cell index `wrapIdx(cx, NCELL)`, so a site at frame cell cx and at cx + NCELL is the same animal (the same state: claimed
 * once for every lap). `claim` hands out sites in the frame of the claiming sub (`site.x`, `site.z` = the canonical place `wx`, `wz` shifted by whole laps to lie around the sub); the animal lives in that frame from then on.
 *
 * Every spawn source (a fish-school pool, one pelagic species, the seal party ...) registers a *definition* `plan.define(key, opts)`. For each (definition, cell, window) the plan
 * rolls a seeded Poisson number of candidate sites with seeded positions in the cell, and a seeded `u` in [0, 1) each. A window is `WINDOW` (10 minutes, scenery and places) or `FAST` (2.5 minutes,
 * animals that swim off) of the wall clock (`Date.now()`, so devices agree) and starts at a per-cell offset, so the sea never changes everywhere at once. A group asks for the next planned site inside a ring around the sub
 * (`claim`): candidates are thinned by the group's current spawn multiplier (time of day, species weight, the sub's places, the debug settings): a site is eligible while
 * `u * cap < rate * clim`, `cap` being the highest multiplier the plan can honour (a debug multiplier above `cap` saturates); `clim` is the climate affinity of what the site would spawn at its place
 * (src/climate.js, data/climates.js; 1 for a definition without `clim`): a pure function of the site's position, so the roll still depends only on seed, cell, window and site. The group's `test(site, rng, a, b)` applies its own filters
 * (depth, biome, habitat, a seeded acceptance roll) once per site and returns true (spawn it), false (this site never spawns in this window) or `DEFER` (not decidable yet: the
 * terrain is not built, ask again). The site's stream (`site.rng`, from `rngFor(seed, site.sid)`) is the animal's own stream from then on: species, size, party size, colours and every
 * later decision are drawn from it, so the same site gives the same animal.
 *
 * Stable id (`obj.sid`, for replication): `${key}:${cellX}:${cellZ}:${window}:${slot}`; key is `${group}.${what}` ('pelagic.yellowfin'). Entity sites (islands, colonies, nests) use
 * `${key}:${k1}:${k2}:${window}:0`.
 *
 * A claimed site stays claimed for the rest of its window: an animal that was spawned, then left the ring, was killed or was recycled is not spawned again, and a living one is never
 * spawned twice. One exception: once the animal has swum away from its site (`follow` / `vacate`) the site may be claimed again by a different animal (generation suffix `:g1` ... on the sid), so a
 * parked sub still meets new ones. Static scenery that is only a view-distance cache (shell banks, crab patches) calls `release(site)` when it is switched off by distance, so a revisit shows the same
 * bank again. Behaviour after the spawn is reactive (the sub, the weather and the frame rate steer it) and not deterministic.
 */
import { rngFor, hashStr, poisson } from './rng.js';
import { hash2 } from './noise.js';
import { WORLD_P, wrapIdx, shortest } from './world-size.js';
import { climateMul, climateEpoch } from './climate.js';

export const CELL = 128, WINDOW = 600, FAST = 150;
/** the highest climate multiplier a table row may hold (data/climates.js): claim() pre-filters with it */
const CLIM_MAX = 1.5;
/** cells around the (periodic) world: every cell index of a site, cache key and sid is the canonical one, wrapIdx(cx, NCELL) */
export const NCELL = WORLD_P / CELL;
const CELL_KM2 = (CELL * CELL) / 1e6;
export const FRESH = 0, USED = 1, REJECTED = 2;
/** test() result: not decidable yet (the terrain is not built): the site stays fresh */
export const DEFER = -1;
const EMPTY = Object.freeze([]);
const ck = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768);

export class SpawnPlan {
  constructor(seed, clock = null) {
    this.seed = seed | 0;
    /** world clock in seconds; tests may replace it (or stub Date.now) */
    this.clock = clock || (() => Date.now() / 1000);
    this.defs = new Map();
    this.list = [];
    this.stats = { claimed: 0, rejected: 0, cells: 0, vacated: 0 };
    this._sweepAt = 0; this._dbg = 0;
    this._fs = []; this._fo = []; this._fp = []; this._fi = []; this._fl = []; this._ft = 0;   // followed animals (see follow): site, object, position, sid at spawn, leave distance squared
  }
  /**
   * Register a spawn source. opts: group (default: the part of `key` before the dot), dens (candidate sites per km2 in force at any moment, at multiplier 1: the density of the old timer system; a window renews them, so a
   * cruising sub meets `dens` per km2 whatever the window), win (seconds of one window: `WINDOW` for scenery and places, `FAST` for animals that swim off: a sub that stays
   * put is visited by new animals every window, so it meets them 4 times as often with `FAST`), cap (highest multiplier honoured, default 3), k (entity definitions: the share of entities admitted at rate 1, a calibration factor, default 1), minD / maxD (the spawn ring around the sub, m), test(site, rng, a, b) -> true | false | DEFER, species(site, field) -> id | null (for spawnPlan()), clim (the climate hook: a species or species id, or a function (site, a, b) -> multiplier 0..1.5 of the species the site would spawn, read at site.x, site.z; cached per site until the climate changes).
   */
  define(key, opts) {
    const d = { key, group: opts.group || key.split('.')[0], hash: hashStr(key), dens: opts.dens, win: opts.win ?? WINDOW, cap: opts.cap ?? 3, k: opts.k ?? 1, minD: opts.minD ?? 90, maxD: opts.maxD ?? 140, test: opts.test || null, species: opts.species || null, clim: opts.clim || null, cells: new Map(), ents: new Map(), n: 0, nCand: 0 };
    this.defs.set(key, d); this.list.push(d);
    return d;
  }
  /** drop every cached cell (after changing a `dens`): sites are regenerated, claimed state is forgotten */
  reset() { for (const d of this.list) { d.cells.clear(); d.ents.clear(); } }
  /** a site for scripted / debug spawns (spawnNear, force*, test poses): same shape as a claimed site, with its own stream; the same call order gives the same animals */
  debugSite(x = 0, z = 0) {
    const sid = `debug:${this._dbg++}`;
    return { sid, def: null, x, z, u: 0, st: USED, rng: rngFor(this.seed, sid), win: 0, slot: 0, cx: 0, cz: 0 };
  }
  /** claimed sites per definition key (calibration, tests) */
  counts() { const o = {}; for (const d of this.list) o[d.key] = d.n; return o; }

  /** cells are keyed by the canonical index (cx, cz in [-NCELL / 2, NCELL / 2)); `sites` carry the canonical place in wx, wz and x, z in the frame of their last claim attempt (claim / sitesNear shift them) */
  _cell(d, cx, cz, t) {
    const k = ck(cx, cz); let e = d.cells.get(k);
    if (!e) { e = { win: -1, sites: EMPTY, off: hash2(cx, cz, this.seed ^ 0x51ed) % d.win }; d.cells.set(k, e); this.stats.cells++; }
    const win = Math.floor((t + e.off) / d.win);
    if (win !== e.win) { e.win = win; e.sites = this._gen(d, cx, cz, win); }
    return e.sites;
  }
  _gen(d, cx, cz, win) {
    const r = rngFor(this.seed, d.hash, cx, cz, win), n = poisson(r, d.dens * d.cap * CELL_KM2);
    if (!n) return EMPTY;
    const out = new Array(n);
    for (let i = 0; i < n; i++) { const x = (cx + r()) * CELL, z = (cz + r()) * CELL; out[i] = { sid: `${d.key}:${cx}:${cz}:${win}:${i}`, def: d, x, z, wx: x, wz: z, u: r(), st: FRESH, rng: null, win, slot: i, cx, cz }; }
    d.nCand += n;
    return out;
  }
  /** the climate multiplier of a site (0..1.5) at its current x, z: cached on the site until the climate field changes (a new seed or the forced-zone setting) */
  climOf(d, s, a, b) {
    const e = climateEpoch();
    if (s.ce !== e) { s.ce = e; s.cm = typeof d.clim === 'function' ? d.clim(s, a, b) : climateMul(d.clim, s.x, s.z); }
    return s.cm;
  }
  /** the stream of a site (made on first use): the animal keeps drawing from it */
  rngOf(site) { return site.rng || (site.rng = rngFor(this.seed, site.sid)); }

  /**
   * The next planned site of `d` that lies in the ring [d.minD, d.maxD] around `sub`, is still fresh, is not thinned away by `rate` and passes d.test. Marks it claimed and
   * returns it (read `site.x`, `site.z`, `site.sid`, `site.rng`), or null. `a` and `b` are handed to test (field, ctx: no closures per call). `minD` / `maxD` override the
   * definition's ring (the first view at the start of a game looks closer).
   */
  claim(d, sub, rate, a, b, minD = d.minD, maxD = d.maxD) {
    if (!(rate > 0)) return null;
    const t = this.clock(), sx = sub.pos.x, sz = sub.pos.z, lo = minD * minD, hi = maxD * maxD, cap = d.cap, clim = d.clim, lim = clim ? rate * CLIM_MAX : rate;
    const x0 = Math.floor((sx - maxD) / CELL), x1 = Math.floor((sx + maxD) / CELL), z0 = Math.floor((sz - maxD) / CELL), z1 = Math.floor((sz + maxD) / CELL);
    if (t >= this._sweepAt) this._sweep(t);
    for (let cz = z0; cz <= z1; cz++) {
      const ccz = wrapIdx(cz, NCELL), oz = (cz - ccz) * CELL;
      for (let cx = x0; cx <= x1; cx++) {
        const ccx = wrapIdx(cx, NCELL), ox = (cx - ccx) * CELL, sites = this._cell(d, ccx, ccz, t);
        for (let i = 0; i < sites.length; i++) {
          const s = sites[i];
          if (s.st !== FRESH || s.u * cap >= lim) continue;
          const px = s.wx + ox, pz = s.wz + oz, dx = px - sx, dz = pz - sz, q = dx * dx + dz * dz;
          if (q < lo || q > hi) continue;
          s.x = px; s.z = pz;   // the site as the claiming sub sees it (frame of the sub); the state is shared by every frame copy
          if (clim && s.u * cap >= rate * this.climOf(d, s, a, b)) continue;   // the climate thins the site (a species out of its zone): it stays fresh, the ecotone moves nothing
          if (d.test) {
            const r = d.test(s, this.rngOf(s), a, b);
            if (r === DEFER) continue;
            if (!r) { s.st = REJECTED; this.stats.rejected++; continue; }
          }
          s.st = USED; d.n++; this.stats.claimed++;
          return s;
        }
      }
    }
    return null;
  }
  /**
   * Register the animal / school / pod / party `obj` just spawned from the claimed cell site `site`: once it has left the site (a horizontal distance of max(35 m, 2.5 x its radius or length)) the site is
   * vacated (`vacate`), so a sub that stays put is visited by a new, different animal instead of finding the place empty for the rest of the window. `pos` is any object with x and z that the animal moves in place
   * (default `obj.pos`; a party passes its lead's). Debug and entity sites are ignored. An animal that despawns, is recycled (its `sid` changes) or whose site was released simply drops out: its site stays consumed.
   * Cheap: parallel arrays, no allocation after the first few animals; `sweep(dt)` (Fauna.update) checks them once a second.
   */
  follow(site, obj, pos = obj.pos) {
    if (!site || !site.def || site.x !== site.x || !pos) return;
    const L = 2.5 * (obj.radius || obj.len || 0), r = L > 35 ? L : 35;
    this._fs.push(site); this._fo.push(obj); this._fp.push(pos); this._fi.push(site.sid); this._fl.push(r * r);
  }
  /** the animal has left its site: the site may be claimed again in this window, by a different animal (generation `gen`, sid `<base>:g<gen>`, a new stream, so species, size and count are rolled afresh) */
  vacate(site) {
    if (!site || !site.def || site.st !== USED) return;
    if (!site.base) site.base = site.sid;
    site.gen = (site.gen || 0) + 1; site.sid = site.base + ':g' + site.gen; site.rng = null; site.st = FRESH; site.ce = -1;   // (a new sid: a pool site may now be a different species, so its climate multiplier is read again)
    this.stats.claimed--; this.stats.vacated++; site.def.n--;
  }
  /** once a second: vacate the sites of followed animals that have left them, drop the ones that despawned or were recycled */
  sweep(dt) {
    if ((this._ft += dt) < 1) return;
    this._ft = 0;
    const S = this._fs, O = this._fo, P = this._fp, I = this._fi, L = this._fl;
    for (let i = S.length - 1; i >= 0; i--) {
      const o = O[i], s = S[i], sid = I[i], on = o.active !== undefined ? o.active : o.nAlive > 0;
      let drop = !on || o.sid !== sid || s.st !== USED || s.sid !== sid;
      if (!drop) { const p = P[i], dx = shortest(p.x - s.x), dz = shortest(p.z - s.z); if (dx * dx + dz * dz > L[i]) { this.vacate(s); drop = true; } }   // shortest: an animal that is a lap (or a seam) away from the frame of its site is still at the site
      if (drop) { const n = S.length - 1; S[i] = S[n]; O[i] = O[n]; P[i] = P[n]; I[i] = I[n]; L[i] = L[n]; S.pop(); O.pop(); P.pop(); I.pop(); L.pop(); }
    }
  }
  /** a view-distance cache (shell bank, crab patch) is switched off by distance: its site may be claimed again in this window */
  release(site) { if (site && site.def && site.st === USED) { site.st = FRESH; site.rng = null; this.stats.claimed--; site.def.n--; } }

  /** the site of an entity (an island, a colony, a nest: k1, k2 integers) in its current window; same fields as a cell site, x and z are NaN (the entity has the place) */
  entity(d, k1, k2 = 0) {
    const t = this.clock(); let m = d.ents.get(k1); if (!m) d.ents.set(k1, m = new Map());
    let e = m.get(k2); if (!e) { e = { win: -1, site: null, off: hash2(k1, k2, this.seed ^ 0x77ab) % d.win }; m.set(k2, e); }
    const win = Math.floor((t + e.off) / d.win);
    if (win !== e.win) {
      e.win = win; const r = rngFor(this.seed, d.hash, k1, k2, win, 'e');
      e.site = { sid: `${d.key}:${k1}:${k2}:${win}:0`, def: d, x: NaN, z: NaN, u: r(), st: FRESH, rng: null, win, slot: 0, cx: k1, cz: k2 };
    }
    return e.site;
  }
  /** is a fresh site eligible at multiplier `rate` (the thinning of claim())? */
  admit(site, rate, mul = 1) { return site.st === FRESH && site.u * site.def.cap < rate * site.def.k * mul; }
  use(site) { if (site.st === FRESH) { site.st = USED; site.def.n++; this.stats.claimed++; } return site; }

  _sweep(t) {
    this._sweepAt = t + 60;
    for (const d of this.list) {
      for (const [k, e] of d.cells) if (Math.floor((t + e.off) / d.win) !== e.win) d.cells.delete(k);
      for (const m of d.ents.values()) for (const [k, e] of m) if (Math.floor((t + e.off) / d.win) !== e.win) m.delete(k);
    }
  }

  /** debug / tests: every planned cell site of every definition within `radius` of (x, z) (a frame position) in the current windows: { id, group, key, species, x, z (in the frame of the query), state, clim (the climate multiplier of what it would spawn), need (the multiplier at which it appears, climate included) } */
  sitesNear(x, z, radius, field = null) {
    const t = this.clock(), out = [], r2 = radius * radius;
    const x0 = Math.floor((x - radius) / CELL), x1 = Math.floor((x + radius) / CELL), z0 = Math.floor((z - radius) / CELL), z1 = Math.floor((z + radius) / CELL);
    for (const d of this.list) for (let cz = z0; cz <= z1; cz++) {
      const ccz = wrapIdx(cz, NCELL), oz = (cz - ccz) * CELL;
      for (let cx = x0; cx <= x1; cx++) {
        const ccx = wrapIdx(cx, NCELL), ox = (cx - ccx) * CELL;
        for (const s of this._cell(d, ccx, ccz, t)) {
          const px = s.wx + ox, pz = s.wz + oz, dx = px - x, dz = pz - z; if (dx * dx + dz * dz > r2) continue;
          if (s.st !== USED) { s.x = px; s.z = pz; }
          const cm = d.clim ? this.climOf(d, s, field, null) : 1;
          out.push({ id: s.sid, group: d.group, key: d.key, species: d.species ? d.species(s, field) : null, x: px, z: pz, state: s.st === FRESH ? (s.gen ? 'vacated' : 'fresh') : s.st === USED ? 'used' : 'rejected', gen: s.gen || 0, clim: cm, need: cm > 0 ? s.u * d.cap / cm : Infinity });
        }
      }
    }
    out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return out;
  }
}
