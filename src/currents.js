/**
 * Ocean currents: a water velocity field w(x, y, z) that is a pure function of (world seed, x, z, y and the seabed depth), never stored, identical on every device.
 *
 * Construction. A stream function psi(x, z) is the sum of a few octaves of seeded value noise, every octave on its own integer lattice map (u, v) = M (x, z) / WORLD_P with
 * integer M, so each octave (and with it psi) is periodic with the period of the round world (world-size.js) and the field has no seam. The lattice maps are stretched and turned
 * (the first octaves run mostly north to south, the others add diagonals and east-west reaches), so level lines of psi are gently meandering lines with radii of curvature of
 * hundreds of metres to a few kilometres. A current is a RIBBON along a selected level line psi = k * LEVEL (selected by a hash of k: present or not, direction, centre speed).
 * The distance to the line is approximated by d = |psi - c| / |grad psi|, the flow is tangent to the line (perpendicular to grad psi). Across the ribbon the speed falls off as
 * (1 - t^2)^3 with t = d / halfwidth (a gaussian-like bell that is exactly zero for t >= 1, with zero first AND second derivative at the edge and in the middle), so there is no visible
 * edge and nothing jerks the sub. The centre speed varies slowly along the line (a second slow noise) and the half-width follows the centre speed (stronger currents are wider).
 * Where two selected lines run close together the half-width is cut (smooth minimum) so that the profile is zero at the half way line and the field stays continuous when the nearest
 * line changes; where the gradient is small (extrema, saddles: the lines are far apart or turn on themselves) the ribbon fades out. A depth mask multiplies the flow: none over water
 * shallower than `minDepth` (shelves, reefs), full below `fullDepth`. `at()` adds the vertical profile (full in the upper 50 m, none below 110 m, weaker within ~2 m of the seabed).
 *
 * Public frame: every function takes the unbounded frame coordinates the player moves in; lookups use `wrap()` (canonical coordinates), returned positions are shifted back with
 * `frameShift()` so they sit next to the query point. Nothing allocates per call: results are written into the caller's `out`.
 *
 *   const cu = createCurrents(seed, field);
 *   cu.at(x, y, z, out, seabedHeight?)  -> out.x / out.y(0) / out.z (m/s), out.speed, out.k (ribbon level or NaN), out.t (0 at the centreline .. 1 at the edge), out.mask, out.depth
 *   cu.flow(x, z, out)                  -> the same horizontal field without the vertical profile (what maps use)
 *   cu.centre(x, z, out, k?)            -> foot point on the centreline of the ribbon the point belongs to: out.cx, out.cz, out.dx, out.dz (unit flow direction), out.V (centre speed), out.hw, out.k, out.ok
 *   cu.nearest(x, z, maxR)              -> { x, z, speed, dx, dz, k } of the strongest flowing centreline within maxR (search on a ring grid), or null
 */
import { hash2 } from './noise.js';
import { registerSetting } from './settings.js';
import { WORLD_P, wrap, frameShift } from './world-size.js';

/** debug settings (group 'Currents'); the defaults are the designed behaviour */
export const CU = { strength: 1, width: 1, minDepth: 30, fullDepth: 60, hw0: 70, hw1: 260, v0: 0.5, v1: 3.5, topFull: 50, topNone: 110 };
const reg = (id, label, min, max, step, value, key) => registerSetting({ id: 'currents.' + id, group: 'Currents', label, type: 'number', min, max, step, value, apply: (v) => { CU[key] = v; } });
reg('strength', 'Current strength (x, 0 = no currents)', 0, 4, 0.05, 1, 'strength');
reg('width', 'Ribbon width (x)', 0.2, 4, 0.05, 1, 'width');
reg('minDepth', 'Shallowest water that has a current (m, none above)', 5, 120, 1, 30, 'minDepth');
reg('fullDepth', 'Depth of full current strength (m)', 10, 200, 1, 60, 'fullDepth');
reg('hw0', 'Half-width at the slow end of the mapping (m)', 20, 400, 5, 70, 'hw0');
reg('hw1', 'Half-width at the fast end of the mapping (m)', 40, 800, 5, 260, 'hw1');
reg('v0', 'Centre speed of the slow end (m/s)', 0.1, 3, 0.1, 0.5, 'v0');
reg('v1', 'Centre speed of the fast end (m/s)', 1, 6, 0.1, 3.5, 'v1');

const TAU = Math.PI * 2;
/** psi spacing of the ribbon levels, the share of levels that carry a ribbon, and the gradient below which a ribbon fades (psi units per metre) */
export const DESIGN = { level: 0.25, present: 0.5, env: 0.5, edge: 0.12, gradFade0: 0.00016, gradFade1: 0.00036, cell: 16 };
/** octaves: integer lattice map [a b c d] (u = (a x + b z) / P, v = (c x + d z) / P: the noise lattice has period gcd(a, b) in u and gcd(c, d) in v) and amplitude */
const OCT = [
  [24, 0, 0, 8, 1], [0, 12, 16, 0, 0.5], [36, 12, -6, 18, 0.5], [72, -24, 12, 36, 0.27], [144, 48, -24, 72, 0.12],
];
/** the slow noise that modulates the centre speed along a ribbon */
const MOD = [[10, 0, 0, 10, 0.65], [26, 6, -6, 26, 0.35]];
/** the slow noise that lets a ribbon come and go along its length (it starts and ends: no line is a current from end to end) */
const ENV = [[8, 0, 0, 8, 0.7], [20, 4, -4, 20, 0.3]];
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) { [a, b] = [b, a % b]; } return a; };
const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };

export function createCurrents(seed, field) {
  const S = seed | 0;
  const prep = (list, salt) => list.map(([a, b, c, d, amp], i) => ({ a: a / WORLD_P, b: b / WORLD_P, c: c / WORLD_P, d: d / WORLD_P, nu: gcd(a, b) || 1, nv: gcd(c, d) || 1, amp, s: (S * 7919 + salt + i * 104729) | 0 }));
  const oct = prep(OCT, 11), mod = prep(MOD, 523), env = prep(ENV, 977);
  const gx0 = { v: 0, dx: 0, dz: 0 };
  /** the value noise of one octave at the canonical point, and its gradient in x and z, accumulated into g */
  const lat = (o, iu, iv) => (hash2(((iu % o.nu) + o.nu) % o.nu, ((iv % o.nv) + o.nv) % o.nv, o.s) >>> 8) / 8388608 - 1;
  function acc(list, x, z, g) {
    let v = 0, dx = 0, dz = 0;
    for (let i = 0; i < list.length; i++) {
      const o = list[i], u = o.a * x + o.b * z, w = o.c * x + o.d * z, iu = Math.floor(u), iv = Math.floor(w), fu = u - iu, fv = w - iv;
      const su = fu * fu * fu * (fu * (fu * 6 - 15) + 10), sv = fv * fv * fv * (fv * (fv * 6 - 15) + 10);
      const du = 30 * fu * fu * (fu - 1) * (fu - 1), dv = 30 * fv * fv * (fv - 1) * (fv - 1);
      const n00 = lat(o, iu, iv), n10 = lat(o, iu + 1, iv), n01 = lat(o, iu, iv + 1), n11 = lat(o, iu + 1, iv + 1);
      const k1 = n10 - n00, k2 = n01 - n00, k3 = n00 - n10 - n01 + n11;
      const val = n00 + k1 * su + k2 * sv + k3 * su * sv;
      const gu = (k1 + k3 * sv) * du, gv = (k2 + k3 * su) * dv;
      v += o.amp * val; dx += o.amp * (gu * o.a + gv * o.c); dz += o.amp * (gu * o.b + gv * o.d);
    }
    g.v = v; g.dx = dx; g.dz = dz;
  }
  /** per-level ribbon identity: [present, sign, base centre speed] in a reusable record */
  const lv = { on: false, sign: 1, base: 0, h: 0 };
  function level(k) {
    const h1 = hash2(k, 17, S) / 4294967296, h2 = hash2(k, 29, S) / 4294967296, h3 = hash2(k, 43, S) / 4294967296, h4 = hash2(k, 61, S) / 4294967296;
    lv.h = h1; lv.on = h1 < DESIGN.present + 0.5; lv.sign = h2 < 0.5 ? -1 : 1;
    lv.base = h4 > 0.92 ? 2.8 + 1.2 * h3 : 0.75 + 1.75 * Math.pow(h3, 1.3);
  }
  const hwOf = (V) => {   // half-width (m) from the unscaled centre speed: linear between (v0, hw0) and (v1, hw1), clamped
    const t = (V - CU.v0) / Math.max(0.01, CU.v1 - CU.v0), hw = CU.hw0 + (CU.hw1 - CU.hw0) * t;
    return Math.max(30, Math.min(Math.max(CU.hw1 * 1.3, 60), hw)) * CU.width;
  };

  // ---- the seabed / depth mask on a 16 m lattice: heightAt at the nodes, smoothly blended in between (a one-sample cost of 4 table lookups) ----
  const NT = 8192, kx = new Int32Array(NT).fill(0x7fffffff), kz = new Int32Array(NT), kh = new Float32Array(NT), CELL = DESIGN.cell;
  function node(ix, iz) {
    const i = (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) >>> 0 & (NT - 1);
    if (kx[i] !== ix || kz[i] !== iz) { kx[i] = ix; kz[i] = iz; kh[i] = field.heightAt(ix * CELL, iz * CELL); }
    return kh[i];
  }
  /** seabed height (m, negative) interpolated on the lattice (frame coordinates) */
  function seabed(x, z) {
    const gx = x / CELL, gz = z / CELL, ix = Math.floor(gx), iz = Math.floor(gz);
    let fx = gx - ix, fz = gz - iz; fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);   // smoothstep weights: the interpolant is C1 at the lattice lines (no kink where the mask or the near-seabed factor crosses one)
    const a = node(ix, iz), b = node(ix + 1, iz), c = node(ix, iz + 1), d = node(ix + 1, iz + 1);
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  }
  const maskOf = (h) => sstep(CU.minDepth, Math.max(CU.minDepth + 1, CU.fullDepth), -h);

  // ---- the ribbon at a canonical point ----
  const P = { psi: 0, gx: 0, gz: 0 }, M = { v: 0, dx: 0, dz: 0 };
  const R = { k: 0, nu: 0, d: 0, V: 0, hw: 0, t: 1, gf: 0, pr: 0, sx: 0, sz: 0, raw: 0, on: false };
  /** fills R for the canonical point (cx, cz); R.raw = flow speed before the depth mask and the strength setting (0 outside every ribbon) */
  function ribbon(cx, cz, kFixed) {
    acc(oct, cx, cz, M); P.psi = M.v; P.gx = M.dx; P.gz = M.dz;
    const nu = Math.hypot(P.gx, P.gz) + 1e-12, s = P.psi / DESIGN.level, k = kFixed === undefined ? Math.round(s) : kFixed;
    R.k = k; R.nu = nu; R.raw = 0; R.t = 1; R.on = false; R.sx = 0; R.sz = 0; R.pr = 0; R.gf = 0;
    level(k);
    if (!lv.on) return R;
    const gf = sstep(DESIGN.gradFade0, DESIGN.gradFade1, nu);
    if (gf <= 0) return R;
    acc(env, cx, cz, M);
    const pr = sstep(-DESIGN.edge, DESIGN.edge, DESIGN.present - lv.h + DESIGN.env * M.v);   // does this line carry a current here?
    if (pr <= 0) return R;
    acc(mod, cx, cz, M);
    const m = 0.5 + 0.5 * Math.max(-1, Math.min(1, M.v)), V = Math.min(4.2, lv.base * (0.6 + 0.55 * m));
    const d = Math.abs(P.psi - k * DESIGN.level) / nu, hw0 = hwOf(V), mid = 0.9 * 0.5 * DESIGN.level / nu;
    const e = 0.12 * (hw0 + mid), hw = 0.5 * (hw0 + mid - Math.sqrt((hw0 - mid) * (hw0 - mid) + e * e));   // smooth minimum
    const t = d / hw;
    R.V = V; R.hw = hw; R.d = d; R.gf = gf; R.pr = pr; R.on = true;
    if (t >= 1) return R;
    const q = 1 - t * t, prof = q * q * q;
    R.t = t; R.raw = V * prof * gf * pr; R.pr = pr;
    const sg = lv.sign / nu; R.sx = P.gz * sg; R.sz = -P.gx * sg;   // unit flow direction (tangent to the level line)
    return R;
  }

  /** horizontal flow at (x, z) in the unbounded frame: out.x, out.z, out.speed, plus ribbon info */
  function flow(x, z, out) {
    out.x = 0; out.z = 0; out.speed = 0; out.k = NaN; out.t = 1; out.mask = 0; out.V = 0; out.hw = 0;
    if (CU.strength <= 0) return out;
    const r = ribbon(wrap(x), wrap(z));
    if (r.raw * CU.strength < 0.004) { out.k = r.on ? r.k : NaN; return out; }
    const mk = maskOf(seabed(x, z));
    out.k = r.k; out.t = r.t; out.mask = mk; out.V = r.V; out.hw = r.hw;
    if (mk <= 0) return out;
    const sp = r.raw * mk * CU.strength;
    out.x = r.sx * sp; out.z = r.sz * sp; out.speed = sp;
    return out;
  }
  const FO = { x: 0, z: 0, speed: 0 };
  /** the water velocity at (x, y, z) (y: height above the waterline, negative in the water; h: the seabed height there if the caller has it), out.x / out.y / out.z in m/s */
  function at(x, y, z, out, h) {
    flow(x, z, out); out.y = 0; out.depth = 0;
    if (out.speed <= 0) return out;
    let f = 1;
    if (y < -CU.topFull) f = 1 - sstep(CU.topFull, Math.max(CU.topFull + 1, CU.topNone), -y);
    const hb = h === undefined ? seabed(x, z) : h, up = y - hb;
    f *= 0.35 + 0.65 * sstep(0.8, 3.2, up);
    out.x *= f; out.z *= f; out.speed *= f; out.depth = -hb;
    return out;
  }
  const CO = { x: 0, z: 0, speed: 0, k: 0, mask: 0 };
  /**
   * The ribbon the point belongs to (its level line), as a foot point on the centreline: out.cx, out.cz (frame coordinates), out.dx, out.dz (unit flow direction), out.V (centre speed, strength applied),
   * out.hw (half-width m), out.mask (depth mask at the foot), out.speed (V * mask: 0 where the current does not flow), out.k, out.ok (false: no ribbon here or the point is too far from a line).
   * `k` keeps the projection on one level line (tracing along a ribbon).
   */
  function centre(x, z, out, k) {
    out.ok = false; out.speed = 0; out.V = 0; out.mask = 0;
    let cx = wrap(x), cz = wrap(z);
    const x0 = cx, z0 = cz;
    let r = ribbon(cx, cz, k);
    if (!r.on) return out;
    const lk = r.k, c = lk * DESIGN.level;
    for (let i = 0; i < 4; i++) {   // Newton steps onto psi = c
      acc(oct, cx, cz, M);
      const g2 = M.dx * M.dx + M.dz * M.dz + 1e-18, e = (M.v - c) / g2;
      cx -= e * M.dx; cz -= e * M.dz;
    }
    if (Math.hypot(cx - x0, cz - z0) > 1500) return out;
    r = ribbon(cx, cz, lk);
    if (!r.on || r.gf <= 0) return out;
    out.ok = true; out.k = lk; out.dx = r.sx || 0; out.dz = r.sz || 0;
    if (r.t >= 1) { // (the foot sits on the line: t is 0 up to the rounding; the direction is needed even where the speed rounds to 0)
      acc(oct, cx, cz, M); level(lk); const sg = lv.sign / (Math.hypot(M.dx, M.dz) + 1e-12); out.dx = M.dz * sg; out.dz = -M.dx * sg;
    }
    out.cx = x + (cx - x0); out.cz = z + (cz - z0);   // the foot in the caller's frame (the same shift as the query point)
    const mk = maskOf(seabed(out.cx, out.cz));
    out.hw = r.hw; out.mask = mk; out.V = r.V * CU.strength; out.speed = r.V * r.gf * r.pr * mk * CU.strength;
    return out;
  }
  const NR = { x: 0, z: 0, speed: 0, dx: 0, dz: 0, k: 0 }, CT = { cx: 0, cz: 0, dx: 0, dz: 0, V: 0, hw: 0, mask: 0, speed: 0, k: 0, ok: false };
  /** the strongest flowing centreline within maxR metres of (x, z): a { x, z, speed, dx, dz, k } record (reused), or null. Searches rings of probes (step 48 m) and projects the best onto its centreline. */
  function nearest(x, z, maxR = 3000) {
    if (CU.strength <= 0) return null;
    let bx = 0, bz = 0, bs = 0.12;
    const step = 48, f = {};
    for (let r = 0; r <= maxR; r += step) {
      const n = r === 0 ? 1 : Math.max(8, Math.ceil(TAU * r / step));
      for (let i = 0; i < n; i++) {
        const a = i / n * TAU, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
        flow(px, pz, f);
        if (f.speed > bs) { bs = f.speed; bx = px; bz = pz; }
      }
    }
    if (bs <= 0.12) return null;
    centre(bx, bz, CT);
    if (!CT.ok) return null;
    NR.x = CT.cx; NR.z = CT.cz; NR.speed = CT.speed; NR.dx = CT.dx; NR.dz = CT.dz; NR.k = CT.k;
    return NR;
  }
  return { flow, at, centre, nearest, seabed, mask: (x, z) => maskOf(seabed(x, z)), psi: (x, z) => { const cx = wrap(x), cz = wrap(z); acc(oct, cx, cz, M); return M.v; }, CU, DESIGN, wrap, frameShift };
}
