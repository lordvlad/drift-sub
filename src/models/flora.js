/**
 * Decor templates of the reef organisms that have no model of their own in templates.js: one look per Encyclopedia Flora kind
 * (templates.js FLORA) instead of one shared shape told apart only by tint, several habits per kind. Templates are luminance-only
 * (tinted per instance); the 5th attribute is the sway amplitude in metres at unit scale (soft organisms wave, growing smoothly from
 * 0 at the root to the free tips; stony corals stay 0). Every variant is fitted to FLORA_SIZE (templates.js) at unit scale.
 */
import { buildTemplates, FK, FLORA_SIZE } from '../templates.js';
import { mulberry32 } from '../noise.js';
import { Mesh, sweep, limb, ellipsoid, noiseKit, TAU, clamp, smooth, norm3, add3, sub3, scale3, cross3, dot3 } from './landmarks-kit.js';

const L = (v, s = 0) => [v, v, v, 0, s];
const between = (rng, a, b) => a + rng() * (b - a);
const sizeOf = (id) => FLORA_SIZE[FK[id]];

/** a unit vector perpendicular to d (stable for any d) */
const perp = (d) => norm3(cross3(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
/** d rotated away by `theta` towards the direction at angle `phi` around it */
function splay(d, theta, phi) {
  const u = perp(d), v = cross3(d, u), c = Math.cos(phi), s = Math.sin(phi);
  return norm3(add3(scale3(d, Math.cos(theta)), scale3(add3(scale3(u, c), scale3(v, s)), Math.sin(theta))));
}

/**
 * Scale the finished mesh uniformly so its largest extent (or its height with by = 'h') is `size`, seat its lowest point at -sink
 * and centre it over the origin. Sway amplitudes scale with it.
 */
function fit(m, size, { by = 'max', sink = 0.05, center = true } = {}) {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < m.nv; i++) {
    const x = m.P[i * 3], y = m.P[i * 3 + 1], z = m.P[i * 3 + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const k = size / (by === 'h' ? y1 - y0 : Math.max(x1 - x0, y1 - y0, z1 - z0)), cx = center ? (x0 + x1) / 2 : 0, cz = center ? (z0 + z1) / 2 : 0;
  m.map(0, (p) => [(p[0] - cx) * k, (p[1] - y0) * k - sink, (p[2] - cz) * k]);
  for (let i = 0; i < m.S.length; i++) m.S[i] *= k;
  return m;
}

// ---- staghorn (Acropora cervicornis): round, tapering antlers with lateral branches, pale growing tips -----------------
// habit: stems, lean (horizontal lean of the stems), len (stem length), side (lateral branch chance per node), th (lateral angle
// range), up (tropism), bend (wobble), child (child/parent length), r (stem radius), maxL (branch levels - 1), seg (segment length)
const STAG = [
  { stems: 3, lean: 0.95, len: [0.6, 0.75], side: 1, th: [0.7, 1.15], up: 0.3, bend: 0.35, child: [0.5, 0.7], r: 0.052, maxL: 3, seg: 0.13 },   // spreading thicket
  { stems: 2, lean: 0.22, len: [0.95, 1.15], side: 1, th: [0.6, 1.0], up: 0.3, bend: 0.22, child: [0.34, 0.5], r: 0.05, maxL: 3, seg: 0.14 },    // upright
  { stems: 4, lean: 1.8, len: [0.5, 0.62], side: 1, th: [0.75, 1.2], up: 0.1, bend: 0.5, child: [0.5, 0.68], r: 0.046, maxL: 3, seg: 0.12 },    // low tangled mat
  { stems: 3, lean: 0.55, len: [0.7, 0.9], side: 1, th: [0.65, 1.05], up: 0.28, bend: 0.3, child: [0.42, 0.62], r: 0.05, maxL: 3, seg: 0.13 },   // open bush
  { stems: 1, lean: 0.12, len: [1.25, 1.4], side: 1, th: [0.8, 1.2], up: 0.36, bend: 0.28, child: [0.3, 0.45], r: 0.055, maxL: 3, seg: 0.16 },    // single tall tree
  { stems: 5, lean: 1.2, len: [0.42, 0.55], side: 0.95, th: [0.7, 1.1], up: 0.2, bend: 0.4, child: [0.55, 0.75], r: 0.044, maxL: 3, seg: 0.1 },     // dense short thicket
];
function staghorn(seed, vi) {
  const H = STAG[vi % STAG.length], rng = mulberry32(seed), nz = noiseKit(seed ^ 0xa5), m = new Mesh();
  const BUDGET = 672;
  let used = 0;
  const queue = [];
  for (let i = 0; i < H.stems; i++) {
    const a = (i / H.stems) * TAU + rng() * 0.9, spread = H.stems > 1 ? 0.12 : 0;
    queue.push({ p: [Math.cos(a) * spread, 0, Math.sin(a) * spread], d: norm3([Math.cos(a) * H.lean * between(rng, 0.7, 1.2), 1, Math.sin(a) * H.lean * between(rng, 0.7, 1.2)]), len: between(rng, H.len[0], H.len[1]), r: H.r * 0.7, level: 0 });
  }
  for (let qi = 0; qi < queue.length; qi++) {
    const b = queue[qi], SIDES = b.level < 1 ? 5 : b.level < 2 ? 4 : 3, n = b.level === 0 ? Math.max(2, Math.round(b.len / H.seg)) : Math.max(1, Math.round(b.len / (H.seg * 1.1))), cost = n * SIDES * 2 + SIDES;
    if (used + cost > BUDGET) continue;
    used += cost;
    const pts = [b.p], dirs = [];
    let d = b.d, p = b.p;
    for (let k = 0; k < n; k++) {
      d = norm3([d[0] + (rng() - 0.5) * H.bend, d[1] + H.up * 0.5, d[2] + (rng() - 0.5) * H.bend]);
      p = add3(p, scale3(d, b.len / n)); pts.push(p); dirs.push(d);
    }
    const nodeBulge = Array.from({ length: n + 1 }, () => 1 + (rng() - 0.3) * 0.16);
    const rad = (t, a) => { const k = Math.round(t * n); return b.r * (1 - 0.58 * t) * (k > 0 && k < n ? nodeBulge[k] : 1) * (1 + 0.05 * Math.sin(a * 2.7 + k)); };
    sweep(m, {
      path: (t) => pts[Math.round(t * n)], rings: n, sides: SIDES, radius: rad, capH: 1.1,
      attr: (x, y, z, t) => L(clamp(0.45 + 0.1 * t + 0.78 * smooth(0.5, 0.92, t) + 0.07 * nz.n3(x * 40, y * 40, z * 40) - 0.04 * Math.sin(t * n * 3.1), 0.35, 1.28)),
    });
    if (b.level >= H.maxL) continue;
    for (let k = 1; k <= n; k++) {   // laterals along the branch, and a fork at its tip on the finer levels
      if (rng() > H.side * (1 - 0.18 * b.level) * (k === n ? (b.level ? 0.8 : 0) : 1)) continue;
      const dk = norm3(add3(dirs[k - 1], dirs[Math.min(k, n - 1)]));
      const child = splay(dk, between(rng, H.th[0], H.th[1]), k * 2.4 + rng() * 1.2);
      queue.push({ p: pts[k], d: norm3([child[0], child[1] + H.up * 0.6, child[2]]), len: b.len * between(rng, H.child[0], H.child[1]) * (1 - 0.1 * b.level), r: Math.max(0.012, rad(k / n, 0) * 0.76), level: b.level + 1 });
    }
  }
  return fit(m, sizeOf('staghorn') * between(rng, 0.95, 1.05)).template({ facet: 0.1 });
}

// ---- blue coral (Heliopora): clump of thick flattened blades with rounded tops, some forked (palmate) ---------------
const BLUE = [
  { n: [9, 11], h: [0.7, 1.25], w: [0.1, 0.15], fork: 0.4, mound: 0.34, flat: 0.5 },     // upright clump
  { n: [5, 6], h: [0.9, 1.4], w: [0.12, 0.17], fork: 0.8, mound: 0.28, flat: 0.4 },     // few tall palmate plates
  { n: [11, 13], h: [0.35, 0.7], w: [0.09, 0.13], fork: 0.2, mound: 0.5, flat: 0.55 },     // low crowded blades
  { n: [7, 9], h: [0.55, 1.1], w: [0.09, 0.19], fork: 0.5, mound: 0.36, flat: 0.42 },       // mixed thin and broad
];
function blueCoral(seed, vi) {
  const P = BLUE[vi % BLUE.length], rng = mulberry32(seed), nz = noiseKit(seed ^ 0x3b), m = new Mesh();
  const n = Math.floor(between(rng, P.n[0], P.n[1] + 1));
  ellipsoid(m, [0, 0, 0], [P.mound, 0.16, P.mound], 8, 3, { yMin: -0.05, disp: (dx, dy, dz) => 1 + 0.18 * nz.n3(dx * 3, dy * 3, dz * 3), attr: (x, y) => L(0.45 + 0.4 * y) });
  let used = 0;
  const blade = (p0, dir, len, w, yaw, ph) => {
    const wob = between(rng, 0.03, 0.09), side = [Math.cos(yaw), 0, Math.sin(yaw)], rings = 2;
    used += rings * 16 + 8;
    sweep(m, {
      path: (t) => add3(add3(p0, scale3(dir, len * t)), scale3(side, wob * Math.sin(t * 3 + ph))), rings, sides: 8,
      radius: (t) => w * (1 + 0.12 * Math.sin(t * 4 + ph)) * (1 - 0.22 * smooth(0.5, 1, t)), scale: () => [1, P.flat], u0: side, capH: 0.28,
      attr: (x, y, z, t, a) => L(0.55 + 0.3 * clamp(y / 1.2) + 0.1 * Math.sin(y * 17 + ph) + 0.07 * nz.n3(x * 20, y * 20, z * 20) + 0.07 * t * t + 0.07 * Math.cos(a * 4)),
    });
  };
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, d = between(rng, 0.05, P.mound * 0.8), h = between(rng, P.h[0], P.h[1]), yaw = rng() * TAU, w = between(rng, P.w[0], P.w[1]);
    const base = [Math.cos(a) * d, 0.05, Math.sin(a) * d], lean = norm3([Math.cos(a) * 0.25 * d * 2, 1, Math.sin(a) * 0.25 * d * 2]);
    if (used + 40 > 385) break;
    if (rng() < P.fork && used + 150 <= 385) {
      const mid = add3(base, scale3(lean, h * 0.55));
      blade(base, lean, h * 0.55, w, yaw, i);
      const fan = rng() < 0.4 ? 3 : 2;
      for (let s = 0; s < fan; s++) { const o = fan === 3 ? s - 1 : s - 0.5; blade(mid, norm3([lean[0] + o * Math.cos(yaw) * 0.55, 1, lean[2] + o * Math.sin(yaw) * 0.55]), h * between(rng, 0.38, 0.5), w * 0.78, yaw, i + s); }
    } else blade(base, lean, h, w, yaw, i);
  }
  return fit(m, sizeOf('blue-coral') * between(rng, 0.95, 1.05)).template({ facet: 0.1 });
}

// ---- brain coral (Diploria, Platygyra): dome ploughed by deep meandering valleys with sharp ridges ---------------------
const BRAIN = [
  { rx: 1, rz: 1, h: 0.66, f: 2.1, depth: 0.24, lump: 0.03 },     // classic dome
  { rx: 1, rz: 0.78, h: 0.5, f: 2.4, depth: 0.22, lump: 0.04 },  // low oval
  { rx: 1, rz: 0.95, h: 0.88, f: 1.9, depth: 0.26, lump: 0.05 }, // tall coarse dome
  { rx: 1, rz: 0.86, h: 0.6, f: 2.6, depth: 0.22, lump: 0.07 },  // fine, lumpy
];
function brainCoral(seed, vi) {
  const P = BRAIN[vi % BRAIN.length], rng = mulberry32(seed), nz = noiseKit(seed), off = seed % 97, NG = 17, m = new Mesh();
  // a square grid warped onto the disc (no pole where all the quads bunch up), so the valleys keep an even resolution everywhere
  const xz = (i, j) => { const u = (i / NG) * 2 - 1, v = (j / NG) * 2 - 1; return [u * Math.sqrt(1 - v * v / 2), v * Math.sqrt(1 - u * u / 2)]; };
  const th = rng() * TAU, cs = Math.cos(th), sn = Math.sin(th);
  const groove = (x, z) => {   // 1 in a valley: parallel furrows bent and warped by noise, the way brain-coral valleys wander and fork
    const ph = P.f * (x * cs + z * sn) + 0.75 * nz.n3(x * 1.3 + off, 0.6, z * 1.3) + 0.12 * nz.n3(x * 3.1, 2.2, z * 3.1 + off);
    return smooth(0.5, 0.92, 0.5 + 0.5 * Math.cos(ph * TAU));
  };
  const height = (x, z) => {
    const hh = P.h * Math.max(0, 1 - x * x - z * z) ** 0.55, k = smooth(0.12, 0.6, hh / P.h);
    return hh - P.depth * P.h * groove(x, z) * k + P.lump * k * nz.n3(x * 1.3, off, z * 1.3);
  };
  m.surface(NG, NG, (i, j) => { const [x, z] = xz(i, j); return [x * P.rx, Math.max(-0.12, height(x, z)), z * P.rz]; },
    (px, py, pz, i, j) => { const [x, z] = xz(i, j); return L((0.62 + 0.38 * smooth(-0.1, 0.6, py)) * (1 - 0.65 * groove(x, z))); },
    { ref: () => [0, -0.4, 0] });
  return fit(m, sizeOf('brain-coral') * between(rng, 0.95, 1.05)).template({ facet: 0 });
}

// ---- star coral (Orbicella): lumpy boulder of a few lobes, every one dotted with raised-rim polyp cups ---------------
// lobes: [x, y, z, radius, height] relative to the colony; cups: how many polyp cups are tried
const STAR = [
  { lobes: [[0, 0.05, 0, 0.85, 0.55], [0.5, 0.2, 0.2, 0.42, 0.32], [-0.4, 0.2, -0.35, 0.4, 0.34]], cups: 24, cr: 0.06 },   // dome with knobs
  { lobes: [[0, 0.0, 0, 0.95, 0.34], [0.35, 0.12, -0.3, 0.45, 0.24]], cups: 24, cr: 0.062 },                                  // wide low plate
  { lobes: [[0, 0.1, 0, 0.55, 0.7], [0.45, 0.1, 0.1, 0.4, 0.5], [-0.38, 0.05, 0.2, 0.38, 0.42]], cups: 24, cr: 0.058 },       // columns
  { lobes: [[0, 0.05, 0, 0.6, 0.45], [0.55, 0.1, 0.15, 0.36, 0.3], [-0.5, 0.1, 0.2, 0.34, 0.28], [0.1, 0.1, -0.55, 0.36, 0.3]], cups: 22, cr: 0.056 },   // cluster of knobs
];
function starCoral(seed, vi) {
  const P = STAR[vi % STAR.length], rng = mulberry32(seed), nz = noiseKit(seed ^ 0x51), m = new Mesh();
  const lumpAt = (lc, dx, dy, dz) => 1 + 0.08 * nz.n3(dx * 2 + lc[0] * 5, dy * 2, dz * 2);
  const inside = (q, skip) => P.lobes.some((l, i) => i !== skip && ((q[0] - l[0]) / (l[3] * 1.04)) ** 2 + ((q[1] - l[1]) / (l[4] * 1.04)) ** 2 + ((q[2] - l[2]) / (l[3] * 1.04)) ** 2 < 1);
  const spans = [];
  P.lobes.forEach((lc, li) => {
    const [cx, cy, cz, r, h] = lc, big = li === 0, t0 = m.T.length;
    ellipsoid(m, [cx, cy, cz], [r, h, r], big ? 12 : 8, big ? 6 : 4, {
      yMin: -0.1, disp: (dx, dy, dz) => lumpAt(lc, dx, dy, dz),
      attr: (x, y, z, dx, dy) => L((0.55 + 0.4 * smooth(-0.3, 0.8, dy)) * (1 + 0.05 * nz.n3(x * 9, y * 9, z * 9))),
    });
    spans.push([t0, m.T.length]);
  });
  // polyp cups: a raised pentagonal rim around a dimple, each seated on the centre of a lobe facet (so it never floats off the
  // surface), kept apart and away from the places where lobes overlap
  const R = P.cr, cand = [];
  spans.forEach(([t0, t1], li) => {
    const lc = P.lobes[li];
    for (let k = t0; k < t1; k += 4) {
      const a = m.pt(m.T[k]), b = m.pt(m.T[k + 1]), c = m.pt(m.T[k + 2]), n = cross3(sub3(b, a), sub3(c, a)), area = Math.hypot(n[0], n[1], n[2]) / 2;
      if (area < R * R * 5.5) continue;
      const ctr = scale3(add3(add3(a, b), c), 1 / 3);
      let nrm = norm3(n);
      if (dot3(nrm, sub3(ctr, [lc[0], lc[1], lc[2]])) < 0) nrm = scale3(nrm, -1);
      if (ctr[1] > 0.04 && !inside(ctr, li)) cand.push({ c: ctr, n: nrm, li, key: rng() });
    }
  });
  cand.sort((p, q) => p.key - q.key);
  const placed = [];
  for (const { c, n: nrm, li } of cand) {
    if (placed.length >= P.cups) break;
    if (placed.some((q) => Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]) < R * 2.8)) continue;
    placed.push(c);
    const lc = P.lobes[li], u = perp(nrm), v = cross3(nrm, u), ref = [lc[0], lc[1], lc[2]], ph0 = rng() * TAU, base = 0.55 + 0.4 * smooth(-0.3, 0.8, nrm[1]);
    const outer = [], rim = [];
    for (let q = 0; q < 5; q++) {
      const a = ph0 + (q / 5) * TAU, o = add3(scale3(u, Math.cos(a)), scale3(v, Math.sin(a)));
      const po = add3(add3(c, scale3(o, R * 1.35)), scale3(nrm, 0.004)), pr = add3(add3(c, scale3(o, R * 0.82)), scale3(nrm, R * 0.62));
      outer.push(m.v(po[0], po[1], po[2], L(base * 0.9), ref)); rim.push(m.v(pr[0], pr[1], pr[2], L(base + 0.28), ref));
    }
    const ct = sub3(c, scale3(nrm, R * 0.12)), centre = m.v(ct[0], ct[1], ct[2], L(base * 0.3), ref);
    for (let q = 0; q < 5; q++) { const q1 = (q + 1) % 5; m.quad(outer[q], outer[q1], rim[q1], rim[q]); m.tri(rim[q], rim[q1], centre); }
  }
  return fit(m, sizeOf('star-coral') * between(rng, 0.95, 1.05)).template({ facet: 0.1 });
}

// ---- organ-pipe coral (Tubipora): bundle of parallel pipes with flared rims, tied by horizontal platforms ---------------
const ORGAN = [
  { R: 0.55, H: 1.25, n: 21, pr: 0.05 },    // round tall colony
  { R: 0.8, H: 0.9, n: 20, pr: 0.07 },      // wide low mound
  { R: 0.45, H: 1.5, n: 18, pr: 0.046 },    // narrow tower
  { R: 0.65, H: 1.1, n: 22, pr: 0.055 },    // medium, uneven
];
function organPipe(seed, vi) {
  const P = ORGAN[vi % ORGAN.length], rng = mulberry32(seed), nz = noiseKit(seed ^ 0x77), m = new Mesh(), { R, H } = P;
  const dome = (x, z) => 0.45 * H * 0.9 + (H - 0.45 * H * 0.9) * (1 - Math.min(1, Math.hypot(x, z) / R) ** 2);
  const decks = [H * (0.24 + rng() * 0.08), H * (0.58 + rng() * 0.08)];
  for (const y of decks) ellipsoid(m, [0, y, 0], [R * (0.85 + 0.1 * rng()), 0.035, R * (0.85 + 0.1 * rng())], 12, 2, { attr: () => L(0.72) });
  const spots = [], gap = Math.sqrt((Math.PI * R * R) / P.n) * 0.82;
  for (let tries = 0; spots.length < P.n && tries < 600; tries++) {
    const a = rng() * TAU, d = Math.sqrt(rng()) * R, x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (spots.every((q) => Math.hypot(q[0] - x, q[1] - z) > gap * (tries > 300 ? 0.7 : 1))) spots.push([x, z]);
  }
  for (const [x, z] of spots) {
    const h = dome(x, z) * (0.82 + rng() * 0.3), r = P.pr * (0.85 + rng() * 0.3), lx = x * 0.07, lz = z * 0.07;
    const res = sweep(m, {
      path: (t) => [x + lx * t, -0.05 + (h + 0.05) * t, z + lz * t], rings: 2, sides: 5, capEnd: false,
      radius: (t) => r * (t > 0.9 ? 1.42 : t > 0.45 ? 0.95 : 1),
      attr: (px, py, pz, t) => L(0.6 + 0.35 * clamp(py / H) + (t > 0.9 ? 0.12 : 0) + 0.06 * nz.n3(px * 14, py * 14, pz * 14)),
    });
    // dark bore inside the rim
    const rp = res.ringPts[2], c = res.pts[2], ring = rp.map((q) => add3(c, scale3(sub3(q, c), 0.62)));
    m.cap(ring.map((q) => add3(q, [0, -0.015, 0])), add3(c, [0, -0.05, 0]), (px, py, pz, centre) => L(centre ? 0.14 : 0.24), add3(c, [0, -0.3, 0]), -1);
  }
  return fit(m, sizeOf('organ-pipe') * between(rng, 0.95, 1.05)).template({ facet: 0.1 });
}

// ---- tube sponge: a few flaring vases, open at the top with a dark lining and a rounded, scalloped lip ----------------
const TUBE = [
  { n: [3, 4], h: [0.8, 1.5], r: [0.12, 0.19], flare: 0.7, lean: [0.08, 0.23] },     // cluster of vases
  { n: [2, 3], h: [1.0, 1.5], r: [0.19, 0.27], flare: 0.55, lean: [0.05, 0.14] },    // few fat barrels
  { n: [4, 4], h: [0.9, 1.6], r: [0.09, 0.14], flare: 0.45, lean: [0.1, 0.25] },     // slender organ-like tubes
  { n: [3, 4], h: [0.5, 1.2], r: [0.14, 0.22], flare: 1.0, lean: [0.04, 0.2] },      // wide goblets
];
function tubeSponge(seed, vi) {
  const P = TUBE[vi % TUBE.length], rng = mulberry32(seed), nz = noiseKit(seed ^ 0x2d), m = new Mesh(), n = Math.floor(between(rng, P.n[0], P.n[1] + 1)), SIDES = 8;
  const tubes = [];
  for (let i = 0; i < n; i++) {
    const h = between(rng, P.h[0], P.h[1]) * (i ? 0.85 : 1), r = between(rng, P.r[0], P.r[1]) * (i ? 0.85 : 1), lean = between(rng, P.lean[0], P.lean[1]), rim = r * (0.72 + P.flare);
    let side = rng() * TAU, d = 0;
    if (i) {   // set beside the earlier tubes, rims not overlapping
      for (let tries = 0; tries < 30; tries++) {
        side = rng() * TAU; d = rim * between(rng, 1.0, 1.4) + (0.12 * tries) / 30;
        if (tubes.every((q) => Math.hypot(q[0] - Math.cos(side) * d, q[1] - Math.sin(side) * d) > (q[2] + rim) * 0.78)) break;
      }
    }
    const a = side + (rng() - 0.5) * 0.9, ox = Math.cos(side) * d, oz = Math.sin(side) * d;
    tubes.push([ox, oz, rim]);
    const path = (t) => [ox + Math.cos(a) * lean * t * t, -0.1 + t * h, oz + Math.sin(a) * lean * t * t];
    const rad = (t, an) => r * (0.72 + P.flare * t * t) * (1 + 0.04 * nz.n3(Math.cos(an) * 2 + i, t * 3, Math.sin(an) * 2));
    const outer = sweep(m, { path, rings: 3, sides: SIDES, radius: rad, attr: (x, y, z, t) => L(0.5 + 0.45 * t + 0.08 * Math.sin(y * 30) + 0.06 * nz.n3(x * 12, y * 12, z * 12)), capEnd: false });
    const top = outer.pts[3], [fu, fv] = outer.frames[3], rt = r * (0.72 + P.flare);
    const ringAt = (i2, k, dy) => { const an = (i2 / SIDES) * TAU, rr = rt * k * (1 + 0.04 * nz.n3(Math.cos(an) * 2 + i, 3, Math.sin(an) * 2)); return [top[0] + (Math.cos(an) * fu[0] + Math.sin(an) * fv[0]) * rr, top[1] + (Math.cos(an) * fu[1] + Math.sin(an) * fv[1]) * rr + dy * (1 + 0.5 * nz.n3(i2 * 1.7, i, 5)), top[2] + (Math.cos(an) * fu[2] + Math.sin(an) * fv[2]) * rr]; };
    // rounded lip: outer edge -> crest -> inner edge (wall cross-section ring)
    const lip = 0.04 + 0.01 * rng();
    const rows = [[1.0, 0, 0.78], [0.97, lip, 0.95], [0.86, lip, 1.02], [0.82, 0, 0.7]];
    m.surface(SIDES, 3, (i2, j) => ringAt(i2, rows[j][0], rows[j][1]), (x, y, z, i2, j) => L(rows[j][2]), { wrapU: true, ref: (i2) => { const q = ringAt(i2, 0.91, -0.04); return q; } });
    // inner wall: darker lining seen down the bore (double-sided material lights its back faces)
    const inner = (t) => path(0.25 + t * 0.75);
    sweep(m, { path: inner, rings: 2, sides: SIDES, radius: (t, an) => rad(0.25 + t * 0.75, an) * 0.82, attr: (x, y, z, t) => L(0.15 + 0.3 * t * t), capEnd: false });
  }
  return fit(m, sizeOf('tube-sponge') * between(rng, 0.95, 1.05)).template({ facet: 0.05 });
}

// ---- soft coral (Dendronephthya): fleshy trunk, a few branches, each ending in a bristling cluster of spiky polyps ------
const SOFT = [
  { nb: [4, 4], polyps: 16, trunk: [0.3, 0.4], len: [0.4, 0.7], core: 0.14 },    // bushy
  { nb: [3, 3], polyps: 20, trunk: [0.35, 0.45], len: [0.45, 0.7], core: 0.17 },   // fewer, fuller puffs
  { nb: [5, 5], polyps: 10, trunk: [0.25, 0.32], len: [0.35, 0.6], core: 0.1 },   // many small puffs
  { nb: [3, 3], polyps: 18, trunk: [0.22, 0.3], len: [0.5, 0.75], core: 0.15 },    // three heavy heads
  { nb: [4, 4], polyps: 14, trunk: [0.4, 0.5], len: [0.3, 0.55], core: 0.13 },    // tall stalk, compact heads
];
function softCoral(seed, vi) {
  const P = SOFT[vi % SOFT.length], rng = mulberry32(seed), nz = noiseKit(seed ^ 0x5c), m = new Mesh();
  const sway = (y) => 0.09 * y * y;
  const top = [0, between(rng, P.trunk[0], P.trunk[1]), 0];
  limb(m, [0, -0.05, 0], top, 0.09, 0.065, 5, 2, (x, y, z) => L(0.75 + 0.2 * y + 0.05 * nz.n3(x * 20, y * 20, z * 20), sway(y)), { capEnd: false });
  const cluster = (c, r, np) => {
    ellipsoid(m, c, [r * 0.55, r * 0.5, r * 0.55], 5, 3, { attr: (x, y, z, dx, dy) => L(0.62 + 0.15 * dy, sway(y)) });
    const ga = 2.399963;
    for (let k = 0; k < np; k++) {   // polyps on a golden-angle spiral over the sphere: stubby fingers with pale, translucent-looking tips
      const yy = 1 - ((k + 0.5) / np) * 1.7, rr = Math.sqrt(Math.max(0, 1 - yy * yy)), a = k * ga + rng() * 0.3;
      const dir = norm3([rr * Math.cos(a) + (rng() - 0.5) * 0.25, yy, rr * Math.sin(a) + (rng() - 0.5) * 0.25]), len = r * between(rng, 0.5, 0.8);
      const b0 = add3(c, scale3(dir, r * 0.35)), b1 = add3(c, scale3(dir, r * 0.35 + len));
      limb(m, b0, b1, r * 0.27, 0, 3, 1, (x, y, z, t) => L(0.62 + 0.68 * t * t + 0.06 * nz.n3(x * 25, y * 25, z * 25), sway(y)), { capEnd: false });
    }
  };
  const n = Math.floor(between(rng, P.nb[0], P.nb[1] + 1));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rng() * 0.8, out = between(rng, 0.18, 0.4), len = between(rng, P.len[0], P.len[1]);
    const end = [Math.cos(a) * out, top[1] + len, Math.sin(a) * out];
    limb(m, top, end, 0.045, 0.03, 4, 1, (x, y) => L(0.8 + 0.15 * y, sway(y)), { capEnd: false });
    const r = P.core * between(rng, 1.4, 2.0);
    cluster([end[0], end[1] + r * 0.4, end[2]], r, P.polyps);
  }
  return fit(m, sizeOf('soft-coral') * between(rng, 0.95, 1.05), { by: 'h' }).template({ facet: 0.05 });
}

// ---- sea whip (Ellisella): sheaf of long, thin, unbranched rods with faint nodes, bending with the swell -----------
const WHIP = [
  { n: [4, 5], h: [2.4, 3.3], bend: 0.35, wig: 0.06, hook: 0, aim: 0 },        // straight-ish sheaf
  { n: [3, 4], h: [2.8, 3.4], bend: 0.2, wig: 0.14, hook: 0, aim: 0 },         // tall S-curved rods
  { n: [4, 5], h: [2.2, 3.2], bend: 0.3, wig: 0.05, hook: 0.3, aim: 0 },      // hooked tips
  { n: [5, 5], h: [1.9, 3.3], bend: 0.7, wig: 0.04, hook: 0.1, aim: 1 },       // all leaning one way as if in a current
  { n: [3, 3], h: [2.0, 3.3], bend: 0.45, wig: 0.1, hook: 0.2, aim: 0.5 },    // few, uneven
];
function seaWhip(seed, vi) {
  const P = WHIP[vi % WHIP.length], rng = mulberry32(seed), nz = noiseKit(seed ^ 0x9e), m = new Mesh(), n = Math.floor(between(rng, P.n[0], P.n[1] + 1));
  const lean0 = rng() * TAU;
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, d = 0.04 + rng() * 0.18, h = i === 0 ? P.h[1] : between(rng, P.h[0], P.h[1]), ph = rng() * TAU, fr = between(rng, 3, 6);
    const la = P.aim > 0 ? lean0 + (rng() - 0.5) * (1 - P.aim) * 2 : a, bend = P.bend * between(rng, 0.7, 1.2), hk = P.hook * between(rng, 0.6, 1.3), ha = a + (rng() - 0.5) * 2;
    const path = (t) => {
      const w = P.wig * Math.sin(t * fr + ph), k = bend * t * t * h * 0.3, hh = hk * smooth(0.7, 1, t) ** 2;
      return [Math.cos(a) * (d + 0.3 * t) + Math.cos(la) * k + Math.cos(la + 1.57) * w + Math.cos(ha) * hh, -0.05 + t * h * (1 - 0.05 * hk * t), Math.sin(a) * (d + 0.3 * t) + Math.sin(la) * k + Math.sin(la + 1.57) * w + Math.sin(ha) * hh];
    };
    const K = 10;
    sweep(m, {
      path, rings: K, sides: 3, capH: 1, radius: (t) => 0.045 * (1 - 0.5 * t) * (Math.round(t * K) % 2 === 0 ? 1.4 : 0.88),
      attr: (x, y, z, t) => L(0.58 + 0.45 * t + 0.05 * nz.n3(x * 9, y * 9, z * 9), 0.3 * (h / 3.3) * t * t),
    });
  }
  return fit(m, sizeOf('sea-whip') * between(rng, 0.95, 1.05), { by: 'h', center: false }).template({ facet: 0.2 });
}

// ---- sargassum: wiry stems hung with serrated lance leaves, and round air bladders on short stalks ------------------
/**
 * Serrated lance-shaped leaf (6 triangles) from p along dir (width axis `side`): a base and a tip point and three pairs of edge
 * points between them, the teeth staggered between the two sides; the edges curl up out of the base-tip line so the blade is cupped.
 * sw(y, t) gives the sway amplitude.
 */
const LEAF_T = [0.28, 0.55, 0.8], LEAF_WL = [0.95, 0.5, 0.8], LEAF_WR = [0.55, 0.95, 0.46];
function serratedLeaf(m, p, dir, side, len, w, lum, sw) {
  const nrm = cross3(side, dir), vtx = (q, l, t) => m.v(q[0], q[1], q[2], [l, l, l, 0, sw(q[1], t)]);
  const droop = (t) => scale3(nrm, -0.14 * len * t * t);
  const base = vtx(p, lum - 0.18, 0), tip = vtx(add3(add3(p, scale3(dir, len)), droop(1)), lum + 0.12, 1);
  const rows = LEAF_T.map((t, j) => {
    const c = add3(add3(p, scale3(dir, len * t)), droop(t)), up = scale3(nrm, w * 0.32), tooth = (j === 1 ? LEAF_WR[j] : LEAF_WL[j]) > 0.7 ? 0.1 : 0;
    return [vtx(add3(add3(c, scale3(side, w * LEAF_WL[j])), up), lum + 0.1 + tooth, t), vtx(add3(add3(c, scale3(side, -w * LEAF_WR[j])), up), lum + 0.1 + tooth, t)];
  });
  m.tri(base, rows[0][0], rows[0][1], 0);
  for (let j = 0; j < 2; j++) m.quad(rows[j][0], rows[j + 1][0], rows[j + 1][1], rows[j][1], 0);
  m.tri(rows[2][0], tip, rows[2][1], 0);
}
const SARG = [
  { stems: 2, h: [3.0, 3.4], branch: 2, leaves: 9, bleaves: 4, lean: [0.25, 0.5], bl: [0.7, 0.9], bladders: 7 },   // two long fronds
  { stems: 3, h: [2.4, 3.2], branch: 1, leaves: 7, bleaves: 4, lean: [0.3, 0.6], bl: [0.5, 0.8], bladders: 7 },    // bushy
  { stems: 1, h: [3.1, 3.5], branch: 4, leaves: 14, bleaves: 5, lean: [0.2, 0.4], bl: [0.7, 1.0], bladders: 9 },   // one big plume
  { stems: 3, h: [2.8, 3.4], branch: 1, leaves: 8, bleaves: 4, lean: [0.5, 0.9], bl: [0.5, 0.7], bladders: 7 },    // arching strands
  { stems: 2, h: [2.5, 3.0], branch: 1, leaves: 12, bleaves: 4, lean: [0.1, 0.3], bl: [0.5, 0.75], bladders: 7 },  // upright, leafy
];
function sargassum(seed, vi) {
  const P = SARG[vi % SARG.length], rng = mulberry32(seed), m = new Mesh(), H0 = P.h[1];
  const A = 0.34, sw = (y, t = 0) => A * clamp(y / H0, 0, 1.1) ** 2 + 0.04 * t;
  const leavesAlong = (path, t0, t1, count, lenK, ph) => {
    for (let k = 0; k < count; k++) {
      const t = t0 + (k + 0.5) / count * (t1 - t0), p = path(t), q = path(Math.min(1, t + 0.03)), tan = norm3(sub3(q, p));
      const ang = k * 2.4 + ph, out = norm3([Math.cos(ang), 0.55, Math.sin(ang)]), dir = norm3(add3(out, scale3(tan, 0.7)));
      const side = norm3(cross3(dir, tan)), len = between(rng, 0.32, 0.46) * lenK;
      serratedLeaf(m, p, dir, Math.abs(side[0]) + Math.abs(side[1]) + Math.abs(side[2]) < 1e-6 ? perp(dir) : side, len, between(rng, 0.07, 0.1) * lenK, between(rng, 0.7, 0.85), sw);
    }
  };
  const bladders = [];
  for (let i = 0; i < P.stems; i++) {
    const a = rng() * TAU, h = between(rng, P.h[0], P.h[1]), lean = between(rng, P.lean[0], P.lean[1]), ph = rng() * TAU;
    const path = (t) => [Math.cos(a) * (0.08 + lean * t * t) + 0.12 * Math.sin(t * 6 + ph), -0.05 + t * h, Math.sin(a) * (0.08 + lean * t * t) + 0.1 * Math.cos(t * 5 + ph)];
    sweep(m, { path, rings: 6, sides: 3, radius: (t) => 0.024 * (1 - 0.55 * t), attr: (x, y) => L(0.42 + 0.1 * y / h, sw(y)), capH: 1 });
    leavesAlong(path, 0.3, 0.95, P.leaves, 1, ph);
    for (let b = 0; b < P.branch; b++) {   // side branches carrying their own leaves
      const t0 = 0.2 + (b + rng() * 0.5) / P.branch * 0.55, p0 = path(t0), ba = a + (b % 2 ? 1 : -1) * between(rng, 1.0, 2.4), bl = between(rng, P.bl[0], P.bl[1]);
      const bp = (t) => [p0[0] + Math.cos(ba) * bl * 0.55 * t, p0[1] + bl * t * (1 - 0.25 * t), p0[2] + Math.sin(ba) * bl * 0.55 * t];
      sweep(m, { path: bp, rings: 3, sides: 3, radius: (t) => 0.014 * (1 - 0.5 * t), attr: (x, y) => L(0.45 + 0.1 * y / h, sw(y)), capH: 1 });
      leavesAlong(bp, 0.3, 1, P.bleaves, 0.85, ph + b);
      bladders.push([bp(0.55), ba]);
    }
    bladders.push([path(0.55), a + 1.5], [path(0.75), a - 1.3], [path(0.35), a + 3]);
  }
  for (let k = 0; k < Math.min(P.bladders, bladders.length); k++) {   // round air bladders on short stalks
    const [p, a] = bladders[k], out = norm3([Math.cos(a), 0.4, Math.sin(a)]), e = add3(p, scale3(out, 0.075));
    limb(m, p, e, 0.006, 0.004, 3, 1, (x, y) => L(0.6, sw(y)), { capEnd: false });
    ellipsoid(m, add3(e, [0, 0.03, 0]), [0.065, 0.07, 0.065], 5, 3, { attr: (x, y) => L(1.1, sw(y)) });
  }
  return fit(m, sizeOf('sargassum') * between(rng, 0.95, 1.05), { by: 'h', center: false }).template({ facet: 0.3 });
}

// ---- red algae (Gelidium): dense bush of flat blades that fork three or four times, frilled along the edges -----------
/** flat blade from p along d (width axis `side`): five rows of left/right edge points, alternate lobes and ruffles; sw(s) = sway at path length s */
const BLADE_T = [0, 0.3, 0.55, 0.8, 1], BLADE_WL = [0.1, 0.95, 0.62, 0.9, 0], BLADE_WR = [0.1, 0.62, 0.95, 0.6, 0];
function blade(m, p, d, side, len, w, s0, sw, lum) {
  const nrm = cross3(side, d), rows = BLADE_T.map((t, j) => {
    const c = add3(p, scale3(d, len * t)), s = sw(s0 + len * t), l = lum(s0 + len * t);
    const e = (sgn, W) => { const q = add3(add3(c, scale3(side, sgn * w * W)), scale3(nrm, (j % 2 ? 1 : -1) * w * 0.28 * (W > 0.4 ? 1 : 0))); return m.v(q[0], q[1], q[2], [l + (W > 0.8 ? 0.08 : 0), l + (W > 0.8 ? 0.08 : 0), l + (W > 0.8 ? 0.08 : 0), 0, s]); };
    return [e(1, BLADE_WL[j]), e(-1, BLADE_WR[j])];
  });
  for (let j = 0; j < 4; j++) m.quad(rows[j][0], rows[j + 1][0], rows[j + 1][1], rows[j][1], 0);
}
const RED = [
  { bases: [4, 5], len: [0.34, 0.42], lean: [0.3, 0.8], depth: 3, w: 0.1, fork: [0.4, 0.75] },    // dense bush
  { bases: [3, 4], len: [0.3, 0.38], lean: [0.2, 0.6], depth: 4, w: 0.07, fork: [0.35, 0.65] },   // finely divided
  { bases: [5, 6], len: [0.25, 0.3], lean: [0.7, 1.3], depth: 3, w: 0.09, fork: [0.5, 0.9] },     // low spreading tuft
  { bases: [3, 4], len: [0.42, 0.5], lean: [0.1, 0.4], depth: 3, w: 0.11, fork: [0.4, 0.7] },     // tall, broad lobes
  { bases: [4, 4], len: [0.34, 0.4], lean: [0.4, 0.9], depth: 3, w: 0.13, fork: [0.5, 0.85] },    // ruffled, wide
];
function redAlgae(seed, vi) {
  const P = RED[vi % RED.length], rng = mulberry32(seed), m = new Mesh();
  const SMAX = 1.0, sw = (s) => 0.14 * clamp(s / SMAX) ** 1.5, lum = (s) => 0.5 + 0.42 * clamp(s / SMAX);
  const n = Math.floor(between(rng, P.bases[0], P.bases[1] + 1)), queue = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rng(), lean = between(rng, P.lean[0], P.lean[1]), d = norm3([Math.cos(a) * lean, 1, Math.sin(a) * lean]);
    queue.push({ p: [Math.cos(a) * 0.05, -0.03, Math.sin(a) * 0.05], d, side: splay(d, 1.57, rng() * TAU), len: between(rng, P.len[0], P.len[1]), w: P.w, s0: 0, depth: P.depth });
  }
  // breadth first, so a capped blade count thins out the finest forks only
  for (let qi = 0; qi < queue.length && qi < 56; qi++) {
    const { p, d, side, len, w, s0, depth } = queue[qi], sd = norm3(sub3(side, scale3(d, dot3(side, d))));
    blade(m, p, d, sd, len, w, s0, sw, lum);
    if (depth === 0) continue;
    const e = add3(p, scale3(d, len)), k = between(rng, P.fork[0], P.fork[1]);
    for (const s of [-1, 1]) {
      const nd = norm3(add3(d, scale3(sd, s * k * between(rng, 0.8, 1.2))));
      queue.push({ p: e, d: norm3([nd[0], nd[1] + 0.12, nd[2]]), side: splay(sd, 0.5, rng() * TAU), len: len * between(rng, 0.72, 0.86), w: w * 0.82, s0: s0 + len, depth: depth - 1 });
    }
  }
  return fit(m, sizeOf('red-algae') * between(rng, 0.95, 1.05), { sink: 0.03 }).template({ facet: 0.4 });
}

const MAKERS = {
  staghorn: [staghorn, 6], 'blue-coral': [blueCoral, 4], 'brain-coral': [brainCoral, 4], 'star-coral': [starCoral, 4], 'organ-pipe': [organPipe, 4],
  'tube-sponge': [tubeSponge, 4], 'soft-coral': [softCoral, 5], 'sea-whip': [seaWhip, 5], sargassum: [sargassum, 5], 'red-algae': [redAlgae, 5],
};

/**
 * All chunk decor templates (templates.js buildTemplates) plus `flora`: template variants per Flora kind index (FK), so a placed
 * organism always looks like the kind it is recorded as. Kinds built from landmark assemblies (pillar coral, porites, tube worms,
 * microbial mats) have no entry.
 */
export function buildDecorTemplates(seed = 4242) {
  const T = buildTemplates(seed);
  for (const [id, [make, n]] of Object.entries(MAKERS)) T.flora[FK[id]] = Array.from({ length: n }, (_, i) => make(seed * 31 + FK[id] * 101 + i * 7, i));
  // small organisms (nominal size < 3 m) are left out of far chunks (terrain.js Out.place): they vanish in the fog there anyway
  T.flora.forEach((list, k) => { if (list && FLORA_SIZE[k] < 3) for (const t of list) t.small = true; });
  return T;
}
