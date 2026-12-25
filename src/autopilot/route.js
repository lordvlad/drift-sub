/**
 * The autopilot's route planner (pure: it gets `world = { heightAt(x, z), featuresNear(x, z, r) }`; tools/autopilot/route.test.mjs). Everything works in the FRAME the sub moves in
 * (unbounded, world-size.js): the caller passes the start and the target as frame coordinates (the target as the copy nearest to the sub: `x + frameShift(x, sx)`, which is also the shortest
 * way round the round world), and the route comes back as frame coordinates; `toCanonical` / `unwrap` convert between the stored route and a frame.
 *
 * Grid: square cells (48 m, 64 m for routes over 20 km) around the start. A cell is BLOCKED when the seabed at its centre or its four inner corners is shallower than `minDepth`
 * (16 m: islands, flats, reefs, atolls, mangrove flats: the sub cruises 6 m under the waves and needs room under it), when a solid place (island, reef, rock formation, wreck, ruin, cave, arch, iceberg, volcano,
 * lava rift, vent) lies within its footprint + a margin, or when it lies in one of the `avoid` circles `[x, z, r, rin?]` (what the controller reported as impassable: cell centres within r are closed, and no leg of the route may pass within rin (default r) of the centre, even when it starts inside, as a sub that just touched a column does). Canyons, trenches, drop-offs
 * and sea mounts are plain terrain (the controller follows the ground). Cells near the start (120 m) are free: the sub is physically there.
 * Search: weighted A* (8 neighbours, octile cost, weight 1.25, a mild extra cost for shallow water) over an open-addressing table of typed arrays (allocated once per Planner),
 * bounded by `maxExp` expansions, advanced by `step(ms)` in time slices so that a frame never stalls; then string pulling (greedy farthest visible point with a galloping search).
 * A target in a blocked cell (land, shallows) ends at the nearest free cell within 2.4 km (`shortStop` metres short of the target); none: 'fail'.
 * Result in `plan`: `pts` (Float64Array x, z, ... in the frame of the start), `len` (m), `straight`, `shortStop`, `expansions`, `touched`, `ms` (CPU), `status`.
 */
import { WORLD_P, wrap, frameShift } from '../world-size.js';

export const PLAN = { cell: 48, bigCell: 64, bigFrom: 20000, minDepth: 16, margin: 20, relax: 120, maxExp: 110000, weight: 1.25, goalRings: 50, sample: 16 };
const SOLID = new Set(['bigreef', 'volcano', 'magma', 'cave', 'arch', 'wreck', 'garden', 'ruin', 'ruincity', 'iceberg', 'islet', 'volisland', 'cay', 'stacks', 'bridge', 'basalt', 'mushroom', 'terrace', 'mangrove', 'vent']);
const CAP = 1 << 19, MASK = CAP - 1, HEAP = 1 << 19;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const SQ2 = Math.SQRT2;
const DI = [1, -1, 0, 0, 1, 1, -1, -1], DJ = [0, 0, 1, -1, 1, -1, 1, -1];

/** frame route (Float64Array) -> canonical flat array (plain numbers, 0.1 m) for the record */
export function toCanonical(pts, n = pts.length) {
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.round(wrap(pts[i]) * 10) / 10;
  return out;
}
/**
 * canonical flat route -> frame coordinates written into `out` (a Float64Array of the same length, or allocated): consecutive points are joined the short way round, and the whole
 * polyline sits on the copy where vertex `anchor` is nearest to (nearX, nearZ)
 */
export function unwrap(flat, nearX, nearZ, anchor = 0, out = new Float64Array(flat.length)) {
  const n = flat.length >> 1; if (!n) return out;
  const a = Math.min(Math.max(anchor, 0), n - 1);
  out[2 * a] = flat[2 * a] + frameShift(flat[2 * a], nearX); out[2 * a + 1] = flat[2 * a + 1] + frameShift(flat[2 * a + 1], nearZ);
  for (let i = a + 1; i < n; i++) {
    out[2 * i] = out[2 * i - 2] + sh(flat[2 * i] - flat[2 * i - 2]); out[2 * i + 1] = out[2 * i - 1] + sh(flat[2 * i + 1] - flat[2 * i - 1]);
  }
  for (let i = a - 1; i >= 0; i--) {
    out[2 * i] = out[2 * i + 2] + sh(flat[2 * i] - flat[2 * i + 2]); out[2 * i + 1] = out[2 * i + 3] + sh(flat[2 * i + 1] - flat[2 * i + 3]);
  }
  return out;
}
const sh = (d) => d - WORLD_P * Math.round(d / WORLD_P);
/** no segment longer than `max` m (the stored route joins neighbours the short way round the world: a segment must stay well under half a lap) */
export function splitLong(flat, max) {
  const out = [flat[0], flat[1]];
  for (let i = 2; i < flat.length; i += 2) {
    const ax = flat[i - 2], az = flat[i - 1], bx = flat[i], bz = flat[i + 1], k = Math.ceil(Math.hypot(bx - ax, bz - az) / max);
    for (let j = 1; j < k; j++) out.push(ax + (bx - ax) * j / k, az + (bz - az) * j / k);
    out.push(bx, bz);
  }
  return Float64Array.from(out);
}
/** length of a polyline (Float64Array / array of x, z) */
export function routeLength(pts, n = pts.length >> 1) { let s = 0; for (let i = 1; i < n; i++) s += Math.hypot(pts[2 * i] - pts[2 * i - 2], pts[2 * i + 1] - pts[2 * i - 1]); return s; }

export class Planner {
  constructor(world, cfg = {}) {
    this.w = world; this.cfg = { ...PLAN, ...cfg };
    this.kI = null; this.kJ = null; this.g = null; this.par = null; this.fl = null; this.hc = null;   // the table, allocated on the first plan
    this.heap = null; this.heapN = 0; this.heapF = null;
    this.plan = { status: 'idle', pts: new Float64Array(0), len: 0, straight: 0, shortStop: 0, expansions: 0, touched: 0, ms: 0, reason: '' };
    this.phase = 'idle'; this.avoid = []; this.avoidN = 0;
  }
  _alloc() {
    if (this.kI) return;
    this.kI = new Int32Array(CAP); this.kJ = new Int32Array(CAP); this.g = new Float32Array(CAP); this.par = new Int32Array(CAP); this.fl = new Uint8Array(CAP); this.hc = new Float32Array(CAP);
    this.heap = new Int32Array(HEAP); this.heapF = new Float32Array(HEAP);
  }
  /**
   * Start a plan from frame point (sx, sz) to (tx, tz) (frame; the copy of the target nearest to the start). `avoid`: [[x, z, r], ...] in the same frame.
   * The planner does nothing until `step(ms)`.
   */
  begin(sx, sz, tx, tz, avoid = []) {
    this._alloc();
    const c = this.cfg, L = Math.hypot(tx - sx, tz - sz);
    this.C = L > c.bigFrom ? c.bigCell : c.cell;
    this.sx = sx; this.sz = sz; this.tx = tx; this.tz = tz; this.avoid = avoid; this.avoidN = avoid.length;
    this.kI.fill(0x7fffffff); this.fl.fill(0); this.heapN = 0; this.used = 0; this.exp = 0;
    const p = this.plan; p.status = 'running'; p.reason = ''; p.expansions = 0; p.touched = 0; p.ms = 0; p.len = 0; p.shortStop = 0; p.straight = L; p.pts = new Float64Array(0);
    this.gi = Math.round((tx - sx) / this.C); this.gj = Math.round((tz - sz) / this.C);
    this.phase = 'goal'; this.ring = 0; this.ringK = 0; this.goalFound = false;
    this.t0 = now(); this.full = false; this.goalMoved = false;
    return this;
  }
  get running() { return this.phase === 'goal' || this.phase === 'search' || this.phase === 'smooth'; }

  // ---- cells ----
  _slot(i, j) {
    let h = (Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) & MASK;
    for (;;) {
      if (this.kI[h] === 0x7fffffff) { this.kI[h] = i; this.kJ[h] = j; this.fl[h] = 0; this.g[h] = 1e30; this.par[h] = -1; this.used++; return h; }
      if (this.kI[h] === i && this.kJ[h] === j) return h;
      h = (h + 1) & MASK;
    }
  }
  /** is the cell centre (x, z) too shallow, in a solid place or in an avoid circle? Sets this._h to the seabed at the centre */
  _blockedAt(x, z) {
    const c = this.cfg, w = this.w, D = -c.minDepth, q = this.C * 0.45;
    for (let k = 0; k < this.avoidN; k++) { const a = this.avoid[k]; if (Math.hypot(x - a[0], z - a[1]) < a[2]) return true; }
    const h = w.heightAt(x, z); this._h = h;
    if (h > D) return true;
    if (w.heightAt(x + q, z + q) > D || w.heightAt(x - q, z - q) > D || w.heightAt(x + q, z - q) > D || w.heightAt(x - q, z + q) > D) return true;
    const R = this.C * 0.6 + c.margin, fs = w.featuresNear(x, z, R);
    for (let i = 0; i < fs.length; i++) if (SOLID.has(fs[i].type)) return true;
    return false;
  }
  /** 1 free, 2 blocked (cached); cells within `relax` of the start are free */
  _flag(i, j) {
    const s = this._slot(i, j);
    if (this.fl[s] === 0) {
      const x = this.sx + i * this.C, z = this.sz + j * this.C;
      if (Math.hypot(i * this.C, j * this.C) < this.cfg.relax) { this.fl[s] = 1; this.hc[s] = this.w.heightAt(x, z); }
      else { const b = this._blockedAt(x, z); this.fl[s] = b ? 2 : 1; this.hc[s] = this._h; }
    }
    return this.fl[s] & 3;
  }
  _free(i, j) { return this._flag(i, j) === 1; }
  /** is the point (x, z) in a free cell */
  _freePt(x, z) { return this._free(Math.round((x - this.sx) / this.C), Math.round((z - this.sz) / this.C)); }
  /** does the leg a -> b pass within the inner radius of an avoid circle? */
  _legHits(ax, az, bx, bz) {
    for (let k = 0; k < this.avoidN; k++) {
      const c = this.avoid[k], rin = c[3] ?? c[2], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
      const t = L2 > 0 ? Math.min(1, Math.max(0, ((c[0] - ax) * dx + (c[1] - az) * dz) / L2)) : 0;
      if (t === 0) continue;   // a leg that only moves away from the centre (the sub stands inside the circle) is the way out
      if (Math.hypot(ax + dx * t - c[0], az + dz * t - c[1]) < rin) return true;
    }
    return false;
  }
  _segFree(ax, az, bx, bz) {
    if (this.avoidN && this._legHits(ax, az, bx, bz)) return false;
    const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / this.cfg.sample));
    for (let k = 1; k < n; k++) { const t = k / n; if (!this._freePt(ax + (bx - ax) * t, az + (bz - az) * t)) return false; }
    return this._freePt(bx, bz);
  }

  // ---- heap (min on f; lazy deletion) ----
  _push(s, f) {
    if (this.heapN >= HEAP - 1) { this.full = true; return; }
    let i = this.heapN++; const H = this.heap, F = this.heapF;
    while (i > 0) { const p = (i - 1) >> 1; if (F[p] <= f) break; H[i] = H[p]; F[i] = F[p]; i = p; }
    H[i] = s; F[i] = f;
  }
  _pop() {
    const H = this.heap, F = this.heapF, top = H[0], n = --this.heapN;
    if (n > 0) {
      const s = H[n], f = F[n]; let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && F[c + 1] < F[c]) c++; if (F[c] >= f) break; H[i] = H[c]; F[i] = F[c]; i = c; }
      H[i] = s; F[i] = f;
    }
    return top;
  }
  _hEst(i, j) { const dx = Math.abs(i - this.gi), dz = Math.abs(j - this.gj); return this.cfg.weight * this.C * (dx + dz + (SQ2 - 2) * Math.min(dx, dz)); }

  /** advance the plan for about `ms` milliseconds; returns the status: 'running' | 'done' | 'fail' | 'idle' */
  step(ms) {
    if (!this.running) return this.plan.status;
    const t0 = now(), end = t0 + ms, p = this.plan;
    if (this.phase === 'goal') this._goal(end);
    if (this.phase === 'search') this._search(end);
    if (this.phase === 'smooth') this._smooth(end);
    p.ms += now() - t0; p.touched = this.used;
    return p.status;
  }
  _fail(reason) { this.phase = 'idle'; this.plan.status = 'fail'; this.plan.reason = reason; }

  /** the goal cell: the target's own when free, else the nearest free one on growing rings (kept in a loop with time checks) */
  _goal(end) {
    const gi = this.gi, gj = this.gj;
    if (this.ring === 0) {
      if (this._free(gi, gj)) { this.goalCell = [gi, gj]; this.phase = 'search'; this._seed(); return; }
      this.ring = 1; this.ringK = 0; this.ringBest = 1e30; this.ringHit = null; this.goalMoved = true;
    }
    for (; this.ring <= this.cfg.goalRings; this.ring++, this.ringK = 0) {
      const r = this.ring, n = 8 * r;
      for (; this.ringK < n; this.ringK++) {
        if (now() > end) return;
        // walk the square ring of radius r
        const k = this.ringK, side = Math.floor(k / (2 * r)), o = k % (2 * r);
        let di, dj;
        if (side === 0) { di = -r + o; dj = -r; } else if (side === 1) { di = r; dj = -r + o; } else if (side === 2) { di = r - o; dj = r; } else { di = -r; dj = r - o; }
        if (this._free(gi + di, gj + dj)) { const d = Math.hypot(di, dj); if (d < this.ringBest) { this.ringBest = d; this.ringHit = [gi + di, gj + dj]; } }
      }
      if (this.ringHit) { this.goalCell = this.ringHit; this.phase = 'search'; this._seed(); return; }   // the first ring with a free cell: the best of that ring (within sqrt 2 of the nearest)
    }
    this._fail('goal');
  }
  _seed() {
    const s = this._slot(0, 0); this._flag(0, 0); this.fl[s] = 1; this.g[s] = 0; this.par[s] = -1;
    this.gi = this.goalCell[0]; this.gj = this.goalCell[1];
    this._push(s, this._hEst(0, 0));
    this.found = -1;
  }
  _search(end) {
    const c = this.cfg, C = this.C, p = this.plan;
    let it = 0;
    while (this.heapN > 0) {
      if (++it > 1 && now() > end) return;
      if (this.full || this.used > CAP * 0.8) { p.expansions = this.exp; this._fail('full'); return; }
      const s = this._pop();
      if (this.fl[s] & 4) continue;   // already closed
      const i = this.kI[s], j = this.kJ[s];
      this.fl[s] |= 4;
      if (i === this.gi && j === this.gj) { this.found = s; this._extract(); return; }
      if (++this.exp > c.maxExp) { p.expansions = this.exp; this._fail('expansions'); return; }
      const g0 = this.g[s];
      for (let d = 0; d < 8; d++) {
        const ni = i + DI[d], nj = j + DJ[d];
        if (now() > end && this.fl[this._slot(ni, nj)] === 0) { this.fl[s] &= 3; this.exp--; this._push(s, g0 + this._hEst(i, j)); return; }   // out of time before a cold cell: this expansion starts again in the next slice
        if (!this._free(ni, nj)) continue;
        if (d >= 4 && !(this._free(i + DI[d], j) && this._free(i, j + DJ[d]))) continue;   // no corner cutting
        if (this.avoidN && this._legHits(this.sx + i * C, this.sz + j * C, this.sx + ni * C, this.sz + nj * C)) continue;
        const t = this._slot(ni, nj);
        if (this.fl[t] & 4) continue;
        const sh = this.hc[t], pen = sh > -40 ? 0.6 * Math.min(1, (sh + 40) / 24) : 0;   // a little extra cost for water shallower than 40 m
        const ng = g0 + (d < 4 ? C : C * SQ2) * (1 + pen);
        if (ng < this.g[t]) { this.g[t] = ng; this.par[t] = s; this._push(t, ng + this._hEst(ni, nj)); }
      }
    }
    p.expansions = this.exp; this._fail('blocked');
  }
  _extract() {
    const p = this.plan; p.expansions = this.exp;
    const cells = []; for (let s = this.found; s >= 0; s = this.par[s]) cells.push(s);
    cells.reverse();
    const n = cells.length, pts = new Float64Array(2 * n);
    for (let k = 0; k < n; k++) { pts[2 * k] = this.sx + this.kI[cells[k]] * this.C; pts[2 * k + 1] = this.sz + this.kJ[cells[k]] * this.C; }
    pts[0] = this.sx; pts[1] = this.sz;
    const short = this.goalMoved;
    if (!short) { pts[2 * n - 2] = this.tx; pts[2 * n - 1] = this.tz; p.shortStop = 0; }
    else p.shortStop = Math.hypot(pts[2 * n - 2] - this.tx, pts[2 * n - 1] - this.tz);
    this.raw = pts; this.rawN = n; this.sm = { a: 0, lo: 0, hi: 0, step: 1, phase: 'gallop' };
    this.outPts = [pts[0], pts[1]];
    this.phase = 'smooth';
  }
  /** string pulling: from the anchor, gallop to the first point that is not visible, then bisect; the farthest visible raw point becomes the next vertex */
  _smooth(end) {
    const P = this.raw, n = this.rawN, S = this.sm;
    for (let guard = 0; guard < 1e6; guard++) {
      if (S.a >= n - 1) break;
      if (now() > end) return;
      const a = S.a, vis = (j) => this._segFree(P[2 * a], P[2 * a + 1], P[2 * j], P[2 * j + 1]);
      if (S.phase === 'gallop') {
        const j = Math.min(n - 1, a + S.step);
        if (vis(j)) { S.lo = j; if (j === n - 1) S.phase = 'take'; else S.step *= 2; }
        else { S.hi = j; S.phase = 'bisect'; if (S.lo < a) S.lo = a; }
      } else if (S.phase === 'bisect') {
        if (S.hi - S.lo <= 1) S.phase = 'take';
        else { const m = (S.lo + S.hi) >> 1; if (vis(m)) S.lo = m; else S.hi = m; }
      } else {
        const j = Math.max(S.lo, a + 1); this.outPts.push(P[2 * j], P[2 * j + 1]); S.a = j; S.lo = j; S.step = 1; S.phase = 'gallop';
      }
    }
    if (S.a >= n - 1) { const p = this.plan, pts = splitLong(this.outPts, 16000); p.pts = pts; p.len = routeLength(pts); p.status = 'done'; this.phase = 'idle'; }
  }
  /** drop the big tables (a finished plan keeps only its route) */
  release() { this.kI = this.kJ = this.g = this.par = this.fl = this.hc = this.heap = this.heapF = null; }
  /** run a plan to the end (tests, tools); returns the plan */
  run(sx, sz, tx, tz, avoid) { this.begin(sx, sz, tx, tz, avoid); while (this.step(1e9) === 'running'); return this.plan; }
}
