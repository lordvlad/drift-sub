import * as THREE from 'three';
import { loft, fin, tube, blob, mirrorX, merge, hash, smooth, resample } from './kit.js';

/**
 * Schooling / reef fish (src/fauna.js Swarm, Encyclopedia). One parametric builder, one spec per body shape.
 * Conventions of src/models/kit.js: nose +z, length ~1.13 (nose +0.5, caudal tips -0.63), y up, vertex colours near white
 * (the instance / body tint multiplies them), so only markings, shading and fin margins are painted here.
 *
 *   fishGeometry(shape, { detail })   detail 0: in-game instancing, ~250-320 triangles (flat single-surface fins, no gill / mouth lines)
 *                                     detail 1: Encyclopedia viewer, ~2000-3000 triangles (airfoil fins with ray bands, eyes, gill, mouth)
 *
 * Shapes: disc (yellow tang), perch (lyretail anthias), chromis (blue / blue-green chromis), wrasse (moon wrasse),
 *         snapper (emperor red snapper), basslet (royal gramma), sardine, torpedo (blue mackerel), fusilier, runner (rainbow runner),
 *         jack (golden trevally), sweeper (glassy sweeper). Unknown names fall back to perch.
 */

const C = (hex) => new THREE.Color(hex);
const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;

/** Analytic body surface (same spline as the loft) so eyes, gills and fin roots sit exactly on the skin. */
function surfaceTools(sections) {
  const dense = resample(sections.map((s) => [s[0], s[1], s[2], s[3], s[4] ?? 0, s[5] ?? 2]), 400);
  const rowAt = (z) => { let b = 0, d = 9; for (let i = 0; i < dense.length; i++) { const e = Math.abs(dense[i][0] - z); if (e < d) { d = e; b = i; } } return dense[b]; };
  const surf = (z, a, k = 1) => {
    const [, w, top, bot, yo, p] = rowAt(z), e = 2 / Math.max(0.5, p), co = Math.cos(a), si = Math.sin(a);
    return [Math.sign(co) * Math.pow(Math.abs(co), e) * w * k, Math.sign(si) * Math.pow(Math.abs(si), e) * (si >= 0 ? top : bot) * k + yo, z];
  };
  /** half width of the body at height y */
  const halfAt = (z, y) => {
    const [, w, top, bot, yo, p] = rowAt(z), dy = y - yo, h = dy >= 0 ? top : bot, r = Math.min(1, Math.abs(dy) / Math.max(h, 1e-4));
    return w * Math.pow(Math.max(0, 1 - Math.pow(r, p)), 1 / p);
  };
  return { rowAt, surf, halfAt, top: (z) => { const r = rowAt(z); return r[4] + r[2]; }, bot: (z) => { const r = rowAt(z); return r[4] - r[3]; } };
}

/** piecewise-linear profile through values spread evenly over f in [0, 1] */
const prof = (arr) => (f) => { const u = Math.min(1, Math.max(0, f)) * (arr.length - 1), k = Math.min(arr.length - 2, Math.floor(u)); return lerp(arr[k], arr[k + 1], u - k); };
const tip = (c, v, a, b, col, amt = 1) => c.lerp(col, amt * smooth(a, b, v));
const mul = (c, k) => c.multiplyScalar(k);

/** Lunate / forked caudal centred on y = dy: z0 = root, half = half span, sweep = how far the tips trail behind, c0 / cT = chord at the centre / tips. */
function caudal({ z0, half, sweep, c0, cT, t0 = 0.012, tT = 0.004, n = 9, dy = 0, pow = 1.7 }) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = -1 + (2 * i) / (n - 1), a = Math.abs(s), le = z0 - sweep * Math.pow(a, pow), ch = c0 + (cT - c0) * a;
    out.push({ le: [0, dy + s * half, le], te: [0, dy + s * half, le - ch], t: t0 + (tT - t0) * a });
  }
  return out;
}
/** dorsal / anal fin running along the body: rows [z, base y, tip y, thickness, rake (how far the tip trails behind the base)] */
const strip = (rows) => rows.map(([z, y0, y1, t, rk = 0.004]) => ({ le: [0, y0, z], te: [0, y1, z - rk], t }));
/** ridge fin along the back (dir = +1) or belly (-1) from z0 to z1 with height profile h(f); n stations; the rays slope backwards by `rake` x height */
function ridge(T, dir, z0, z1, n, h, { t = 0.006, rake = 0.65, sink = 0.014 } = {}) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1), z = lerp(z0, z1, f), edge = dir > 0 ? T.top(z) : T.bot(z), hh = h(f);
    rows.push([z, edge - dir * sink, edge + dir * hh, t * (1 - 0.4 * f), 0.004 + rake * hh]);
  }
  return strip(rows);
}
/** pelvic fin (right side): root on the belly at z, hanging down and back */
function pelvic(T, z, len, w = 0.05) {
  const y = T.bot(z) + 0.012, x0 = Math.max(0.004, T.halfAt(z, y) * 0.5);   // root inside the (narrow) keel
  return [{ le: [x0, y, z], te: [x0, y, z - w], t: 0.005 }, { le: [x0 + 0.025, y - len, z - len * 0.5], te: [x0 + 0.025, y - len * 1.02, z - len * 0.5 - w * 0.3], t: 0.003 }];
}
/** pectoral fin (right side): a fan lying on the flank, base on the vertical line at z around height y, spreading backwards */
function pectoral(T, z, y, base, len, n = 4, lift = -0.003) {   // lift < 0: the base sits just inside the flank, the fin angles out from it
  const out = [], cp = (s) => 0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, 0.12 + 0.8 * s));
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1), yb = y + base * (0.5 - s), x = T.halfAt(z, yb) + lift, ch = len * cp(s);
    out.push({ le: [x, yb, z], te: [x + 0.012, yb - len * 0.28 * (s - 0.35), z - ch], t: 0.004 });
  }
  return out;
}
const finlets = (T, dir, z0, z1, teeth, h) => {   // a row of small finlets as one saw-toothed strip
  const rows = [], n = teeth * 2 + 1;
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1), z = lerp(z0, z1, f), edge = dir > 0 ? T.top(z) : T.bot(z), peak = i % 2 === 1;
    rows.push([z, edge - dir * 0.012, edge + dir * (peak ? h : 0.004), 0.004, peak ? 0.012 : 0.003]);
  }
  return strip(rows);
};

// ------------------------------------------------------------------------------------------------ shapes
// sections: [z, halfWidth, top, bottom, yOffset, squareness], nose first. The caudal root is at z = -0.40 (the body ends at -0.42).
const X = [1, 0, 0], PX = [1, 0.12, 0];
const dark = C(0x24262c), black = C(0x08090b);
const edge = (col, a, b, amt = 0.8) => (c, { u }) => tip(c, u, a, b, col, amt);

const SHAPES = {
  // ---- yellow tang: tall disc, pointed snout, long dorsal / anal fins, scalpel spine
  disc: {
    sec: [[0.5, 0.004, 0.004, 0.004, -0.02], [0.475, 0.011, 0.02, 0.016, -0.02], [0.43, 0.026, 0.07, 0.058, -0.012], [0.34, 0.044, 0.152, 0.132, 0],
      [0.2, 0.054, 0.2, 0.185, 0.004], [0.02, 0.054, 0.205, 0.19, 0.004], [-0.12, 0.046, 0.18, 0.168, 0.004], [-0.24, 0.036, 0.13, 0.12, 0.004],
      [-0.33, 0.026, 0.075, 0.07, 0.003], [-0.38, 0.02, 0.048, 0.045, 0.003], [-0.42, 0.015, 0.032, 0.03, 0.003]],
    back: 0xd6d6d6, belly: 0xffffff,
    paint: (c, { z, s }) => { mul(c, 0.97 + 0.05 * hash(z * 37, s * 9)); if (z > 0.3 && z < 0.4 && s < 0.5) mul(c, 0.93); },
    eye: { z: 0.365, a: 0.28, r: 0.024, iris: 0xe8e0c8 },
    mouth: [[0.45, -0.34], [0.48, -0.26], [0.495, -0.2]], gill: { z: 0.3, bend: 0.02 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.3, -0.36, q(5, 12), prof([0.04, 0.06, 0.072, 0.08, 0.08, 0.068, 0.036])), side: X, color: 0xe6e6e6, rays: true, colorFn: edge(C(0xc8c8c8), 0.82, 1, 0.5) });
      fins.push({ st: ridge(T, -1, 0.14, -0.36, q(4, 10), prof([0.035, 0.06, 0.075, 0.075, 0.06, 0.035])), side: X, color: 0xe6e6e6, rays: true, colorFn: edge(C(0xc8c8c8), 0.82, 1, 0.5) });
      fins.push({ st: caudal({ z0: -0.4, half: 0.115, sweep: 0.07, c0: 0.16, cT: 0.16, n: q(5, 9), pow: 2 }), side: X, color: 0xe2e2e2, rays: true, colorFn: edge(C(0xc2c2c2), 0.8, 1, 0.6) });
      fins.push({ st: pectoral(T, 0.27, -0.02, 0.07, 0.17, q(3, 5)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.12, 0.07), side: PX, color: 0xe8e8e8, mirror: true, median: false });
      // scalpel spine: a small hard blade on the caudal peduncle, folded forward
      fins.push({ st: [{ le: [0, 0.006, -0.285], te: [0, 0.004, -0.255], t: 0.004 }, { le: [0, 0.03, -0.3], te: [0, 0.012, -0.265], t: 0.002 }], side: X, color: 0xf6f6f6, spine: true, median: false, colorFn: (c, { u }) => c.lerp(black, 0.35 * u) });
      return fins;
    },
  },

  // ---- lyretail anthias: slender perch, big eye, lyre tail with trailing lobes, tall front dorsal with a filament
  perch: {
    sec: [[0.5, 0.004, 0.004, 0.004, -0.012], [0.48, 0.014, 0.017, 0.015, -0.012], [0.44, 0.03, 0.046, 0.04, -0.01], [0.36, 0.047, 0.086, 0.08, 0],
      [0.22, 0.056, 0.124, 0.112, 0.002], [0.05, 0.056, 0.13, 0.114, 0.002], [-0.12, 0.046, 0.105, 0.09, 0.002], [-0.27, 0.033, 0.07, 0.06, 0.002],
      [-0.37, 0.021, 0.04, 0.036, 0.002], [-0.42, 0.015, 0.03, 0.028, 0.002]],
    back: 0xcfcfcf, belly: 0xffffff,
    paint: (c, { z, s, detail }) => {
      mul(c, 0.97 + 0.05 * hash(z * 37, s * 9));
      if (detail) { const sp = hash(Math.floor((z + 0.5) * 26), Math.floor((s + 1) * 4.5)); if (sp > 0.62 && s > -0.5 && s < 0.5 && z < 0.3) mul(c, 0.8); }
      mul(c, 1 - 0.18 * smooth(0.55, 0.95, s));
    },
    eye: { z: 0.375, a: 0.25, r: 0.027, iris: 0xe9d9a0 },
    mouth: [[0.455, -0.2], [0.485, -0.15], [0.497, -0.1]], gill: { z: 0.3, bend: 0.02 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.3, -0.34, q(6, 14), prof([0.06, 0.085, 0.125, 0.095, 0.08, 0.075, 0.07, 0.05, 0.025])), side: X, color: 0xdedede, rays: true, colorFn: edge(C(0xb0b0b0), 0.75, 1, 0.5) });
      fins.push({ st: ridge(T, -1, 0.0, -0.34, q(4, 9), prof([0.07, 0.08, 0.07, 0.045, 0.025])), side: X, color: 0xdedede, rays: true });
      fins.push({ st: caudal({ z0: -0.4, half: 0.17, sweep: 0.1, c0: 0.07, cT: 0.13, n: q(5, 11), pow: 1.5 }), side: X, color: 0xe0e0e0, rays: true, colorFn: (c, { u }) => { tip(c, u, 0.8, 1, C(0xa0a0a0), 0.5); } });
      fins.push({ st: pectoral(T, 0.27, -0.015, 0.06, 0.15, q(3, 5)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.14, 0.085), side: PX, color: 0xe8e8e8, mirror: true, median: false });
      return fins;
    },
  },

  // ---- blue / blue-green chromis: compact oval damselfish, small mouth, big eye, deeply forked tail with dark margins
  chromis: {
    sec: [[0.5, 0.004, 0.01, 0.01, 0], [0.47, 0.022, 0.04, 0.036, 0], [0.41, 0.04, 0.09, 0.085, 0], [0.3, 0.055, 0.14, 0.13, 0],
      [0.15, 0.06, 0.165, 0.15, 0.004], [0.0, 0.056, 0.16, 0.145, 0.004], [-0.15, 0.046, 0.125, 0.11, 0.002], [-0.28, 0.034, 0.078, 0.07, 0.002],
      [-0.37, 0.024, 0.044, 0.042, 0.002], [-0.42, 0.016, 0.032, 0.032, 0.002]],
    back: 0xc4c4c4, belly: 0xf0f0f0,
    paint: (c, { z, s }) => {
      mul(c, 0.97 + 0.05 * hash(z * 37, s * 9));
      mul(c, 1 - 0.2 * smooth(0.3, 0.9, s));
      if (z > 0.15 && z < 0.24 && s > -0.1 && s < 0.4) mul(c, 0.7);   // dark spot at the pectoral axil
    },
    eye: { z: 0.395, a: 0.12, r: 0.03, iris: 0xe9e3d0 },
    mouth: [[0.465, -0.15], [0.487, -0.12], [0.498, -0.08]], gill: { z: 0.33, bend: 0.02 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.3, -0.36, q(5, 12), prof([0.06, 0.085, 0.09, 0.085, 0.08, 0.085, 0.1, 0.06])), side: X, color: 0xdcdcdc, rays: true, colorFn: edge(dark, 0.82, 1, 0.8) });
      fins.push({ st: ridge(T, -1, 0.12, -0.36, q(4, 9), prof([0.06, 0.09, 0.09, 0.08, 0.06])), side: X, color: 0xdcdcdc, rays: true, colorFn: edge(dark, 0.82, 1, 0.6) });
      fins.push({ st: caudal({ z0: -0.4, half: 0.2, sweep: 0.1, c0: 0.08, cT: 0.13, n: q(5, 11), pow: 1.4 }), side: X, color: 0xe2e2e2, rays: true, colorFn: (c, { u, p }) => { tip(c, u, 0.78, 1, dark, 0.85); if (Math.abs(p.y) > 0.13) mul(c, 0.8); } });
      fins.push({ st: pectoral(T, 0.25, -0.01, 0.065, 0.15, q(3, 5)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.1, 0.07), side: PX, color: 0xdcdcdc, mirror: true, median: false });
      return fins;
    },
  },

  // ---- moon wrasse: elongate cigar, pointed head with banded cheeks, crescent tail, long low dorsal, big pectorals
  wrasse: {
    sec: [[0.5, 0.004, 0.004, 0.004, -0.006], [0.47, 0.015, 0.03, 0.025, -0.006], [0.42, 0.03, 0.058, 0.05, -0.005], [0.34, 0.042, 0.08, 0.075, 0],
      [0.2, 0.05, 0.098, 0.09, 0], [0.0, 0.05, 0.1, 0.09, 0], [-0.15, 0.042, 0.085, 0.075, 0], [-0.28, 0.03, 0.062, 0.055, 0],
      [-0.37, 0.022, 0.046, 0.042, 0], [-0.42, 0.016, 0.035, 0.032, 0]],
    back: 0xd4d4d4, belly: 0xffffff,
    paint: (c, { z, s, co }) => {
      mul(c, 0.97 + 0.05 * hash(z * 37, s * 9));
      if (z > 0.3) {   // head: two dark bands sweeping back from the eye, pale throat
        const b1 = 1 - smooth(0.02, 0.06, Math.abs(s - (0.1 + (0.42 - z) * -1.5))), b2 = 1 - smooth(0.02, 0.06, Math.abs(s + 0.3 + (0.42 - z) * 1.2));
        mul(c, 1 - 0.38 * Math.max(b1, b2) * smooth(0.28, 0.34, z));
      }
      const bar = (1 - smooth(0.03, 0.07, Math.abs(z - 0.12))) * smooth(-0.3, 0.2, s);   // pale vertical bar behind the pectoral
      mul(c, 1 + 0.12 * bar);
    },
    eye: { z: 0.385, a: 0.3, r: 0.02, iris: 0xe7a77a },
    mouth: [[0.45, -0.28], [0.48, -0.22], [0.495, -0.16]], gill: { z: 0.31, bend: 0.018 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.3, -0.34, q(4, 11), prof([0.045, 0.055, 0.06, 0.065, 0.068, 0.06, 0.04])), side: X, color: 0xe0e0e0, rays: true, colorFn: edge(C(0xa8a8a8), 0.7, 1, 0.55) });
      fins.push({ st: ridge(T, -1, 0.06, -0.34, q(4, 9), prof([0.04, 0.055, 0.06, 0.055, 0.04])), side: X, color: 0xe0e0e0, rays: true, colorFn: edge(C(0xa8a8a8), 0.7, 1, 0.55) });
      fins.push({ st: caudal({ z0: -0.4, half: 0.17, sweep: 0.11, c0: 0.1, cT: 0.12, n: q(5, 11), pow: 1.3 }), side: X, color: 0xe6e6e6, rays: true, colorFn: (c, { u, p }) => { tip(c, u, 0.55, 0.8, C(0xfafafa), 0.5); tip(c, u, 0.85, 1, dark, 0.45); if (Math.abs(p.y) > 0.15) mul(c, 0.78); } });
      fins.push({ st: pectoral(T, 0.25, -0.005, 0.06, 0.2, q(3, 5)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.14, 0.06), side: PX, color: 0xe4e4e4, mirror: true, median: false });
      return fins;
    },
  },

  // ---- emperor red snapper: stocky, steep forehead, heavy jaw, tall spiny dorsal, dark bars
  snapper: {
    sec: [[0.5, 0.005, 0.01, 0.012, -0.022], [0.48, 0.02, 0.04, 0.036, -0.02], [0.44, 0.04, 0.09, 0.062, -0.01], [0.36, 0.055, 0.14, 0.1, 0],
      [0.22, 0.066, 0.175, 0.13, 0], [0.05, 0.068, 0.18, 0.135, 0], [-0.12, 0.055, 0.145, 0.115, 0], [-0.27, 0.04, 0.095, 0.08, 0],
      [-0.37, 0.026, 0.055, 0.05, 0], [-0.42, 0.018, 0.036, 0.034, 0]],
    back: 0xc8c8c8, belly: 0xffffff,
    paint: (c, { z, s }) => {
      mul(c, 0.97 + 0.05 * hash(z * 37, s * 9));
      for (const zb of [0.27, 0.06, -0.16]) mul(c, 1 - 0.5 * (1 - smooth(0.035, 0.075, Math.abs(z - zb - 0.09 * s))) * smooth(-0.5, 0.2, s));
      mul(c, 1 - 0.16 * smooth(0.6, 0.95, s));
      if (z > 0.3 && z < 0.4 && Math.abs(s - 0.1) < 0.2) mul(c, 0.85);
    },
    eye: { z: 0.375, a: 0.28, r: 0.025, iris: 0xe0a070 },
    mouth: [[0.43, -0.3], [0.465, -0.26], [0.492, -0.2]], gill: { z: 0.3, bend: 0.024 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.3, -0.34, q(6, 14), prof([0.06, 0.1, 0.105, 0.095, 0.07, 0.065, 0.075, 0.065, 0.045])), side: X, color: 0xdcdcdc, rays: true, colorFn: edge(dark, 0.85, 1, 0.45) });
      fins.push({ st: ridge(T, -1, -0.02, -0.34, q(4, 9), prof([0.07, 0.1, 0.09, 0.07, 0.05])), side: X, color: 0xdcdcdc, rays: true, colorFn: edge(dark, 0.85, 1, 0.35) });
      fins.push({ st: caudal({ z0: -0.4, half: 0.17, sweep: 0.08, c0: 0.15, cT: 0.15, n: q(5, 11), pow: 1.8 }), side: X, color: 0xdcdcdc, rays: true, colorFn: edge(dark, 0.82, 1, 0.5) });
      fins.push({ st: pectoral(T, 0.25, -0.03, 0.07, 0.17, q(3, 5)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.14, 0.1, 0.06), side: PX, color: 0xdcdcdc, mirror: true, median: false });
      return fins;
    },
  },

  // ---- royal gramma: small stocky oval, rounded tail, tall dorsal and anal, dark eye stripe, two-tone body
  basslet: {
    sec: [[0.5, 0.004, 0.01, 0.01, -0.006], [0.475, 0.02, 0.036, 0.032, -0.006], [0.42, 0.038, 0.08, 0.072, -0.004], [0.32, 0.054, 0.12, 0.11, 0],
      [0.16, 0.062, 0.14, 0.126, 0.002], [0.0, 0.058, 0.138, 0.124, 0.002], [-0.14, 0.048, 0.112, 0.1, 0.002], [-0.27, 0.036, 0.076, 0.068, 0.002],
      [-0.36, 0.026, 0.046, 0.044, 0.002], [-0.42, 0.018, 0.034, 0.034, 0.002]],
    back: 0xd0d0d0, belly: 0xffffff,
    paint: (c, { z, s }) => {
      mul(c, 0.97 + 0.05 * hash(z * 37, s * 9));
      const rear = smooth(0.12, -0.12, z);   // purple head, warm rear half
      c.multiply(new THREE.Color().setRGB(1, lerp(1, 0.97, rear), lerp(1, 0.34, rear)));
      const band = (1 - smooth(0.035, 0.075, Math.abs(s - 0.18))) * smooth(0.28, 0.36, z);   // dark stripe through the eye
      mul(c, 1 - 0.55 * band);
    },
    eye: { z: 0.39, a: 0.18, r: 0.028, iris: 0xe9d9a8 },
    mouth: [[0.45, -0.25], [0.48, -0.2], [0.495, -0.14]], gill: { z: 0.31, bend: 0.02 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.3, -0.38, q(5, 13), prof([0.05, 0.06, 0.065, 0.07, 0.08, 0.095, 0.085, 0.05])), side: X, color: 0xe2e2e2, rays: true, colorFn: (c) => c });
      fins.push({ st: ridge(T, -1, 0.04, -0.38, q(4, 10), prof([0.04, 0.065, 0.08, 0.07, 0.04])), side: X, color: 0xe2e2e2, rays: true });
      fins.push({ st: caudal({ z0: -0.4, half: 0.11, sweep: 0.06, c0: 0.23, cT: 0.1, n: q(5, 9), pow: 2 }), side: X, color: 0xe6e6e6, rays: true });
      fins.push({ st: pectoral(T, 0.25, -0.01, 0.06, 0.15, q(3, 5)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.12, 0.13, 0.04), side: PX, color: 0xececec, mirror: true, median: false, colorFn: (c, { u }) => mul(c, 1 - 0.15 * u) });
      return fins;
    },
  },

  // ---- sardine: slim silvery herring, dark back, flank spots, single mid-back dorsal, forked tail
  sardine: {
    sec: [[0.5, 0.004, 0.004, 0.004, -0.006], [0.48, 0.012, 0.018, 0.016, -0.006], [0.44, 0.022, 0.04, 0.034, -0.004], [0.36, 0.034, 0.063, 0.057, 0],
      [0.2, 0.04, 0.077, 0.07, 0], [0.0, 0.04, 0.078, 0.07, 0], [-0.15, 0.034, 0.066, 0.06, 0], [-0.28, 0.026, 0.048, 0.043, 0],
      [-0.37, 0.018, 0.031, 0.029, 0], [-0.42, 0.012, 0.023, 0.021, 0]],
    back: 0xa0a8b0, belly: 0xffffff,
    paint: (c, { z, s }) => {
      mul(c, 0.97 + 0.05 * hash(z * 37, s * 9));
      c.lerp(C(0x5d6f7a), 0.7 * smooth(0.25, 0.6, s));   // dark back, sharply separated from the silver flank
      c.lerp(C(0xffffff), 0.6 * smooth(0.2, -0.3, s));
      for (let i = 0; i < 5; i++) { const zs = 0.27 - i * 0.07, d = Math.hypot((z - zs) * 8, (s - 0.12) * 1.1); mul(c, 1 - 0.3 * (1 - smooth(0.16, 0.34, d))); }
    },
    eye: { z: 0.4, a: 0.16, r: 0.022, iris: 0xf0f0e0 },
    mouth: [[0.465, -0.2], [0.486, -0.16], [0.497, -0.1]], gill: { z: 0.335, bend: 0.02 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.06, -0.06, q(3, 5), prof([0.09, 0.075, 0.03]), { t: 0.005 }), side: X, color: 0xcfd3d6, rays: true, colorFn: edge(C(0x6e7b84), 0.5, 1, 0.55) });
      fins.push({ st: ridge(T, -1, -0.12, -0.3, q(3, 6), prof([0.035, 0.04, 0.02]), { t: 0.004 }), side: X, color: 0xdfe3e6, rays: true });
      fins.push({ st: caudal({ z0: -0.4, half: 0.155, sweep: 0.09, c0: 0.08, cT: 0.14, n: q(5, 11), pow: 1.2 }), side: X, color: 0xd5d8da, rays: true, colorFn: (c, { u }) => tip(c, u, 0.8, 1, C(0x3d464e), 0.8) });
      fins.push({ st: pectoral(T, 0.3, -0.03, 0.04, 0.09, q(2, 4)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.05, 0.04, 0.03), side: PX, color: 0xe4e4e4, mirror: true, median: false });
      return fins;
    },
  },

  // ---- blue mackerel: fusiform, two dorsals and finlets, wavy back bars, narrow peduncle, deep fork
  torpedo: {
    sec: [[0.5, 0.004, 0.004, 0.004, -0.004], [0.485, 0.014, 0.018, 0.017, -0.004], [0.45, 0.028, 0.038, 0.034, -0.003], [0.38, 0.04, 0.058, 0.054, 0],
      [0.25, 0.048, 0.074, 0.068, 0], [0.08, 0.05, 0.078, 0.071, 0], [-0.08, 0.045, 0.07, 0.063, 0], [-0.22, 0.034, 0.052, 0.047, 0],
      [-0.33, 0.022, 0.033, 0.03, 0], [-0.42, 0.012, 0.02, 0.019, 0, 2.5]],
    back: 0xa8b2ba, belly: 0xffffff,
    paint: (c, { z, s }) => {
      mul(c, 0.97 + 0.05 * hash(z * 37, s * 9));
      c.lerp(C(0x4d6f8a), 0.6 * smooth(0.15, 0.65, s));
      const wav = 0.5 + 0.5 * Math.sin(z * 62 + Math.sin(s * 5) * 1.4);   // wavy dark bars on the back
      mul(c, 1 - 0.38 * smooth(0.5, 0.85, wav) * smooth(0.1, 0.5, s) * smooth(0.38, 0.28, z));
      c.lerp(C(0xffffff), 0.4 * smooth(-0.1, -0.5, s));
    },
    eye: { z: 0.405, a: 0.12, r: 0.02, iris: 0xe8e0b0 },
    mouth: [[0.465, -0.2], [0.488, -0.17], [0.499, -0.1]], gill: { z: 0.34, bend: 0.02 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.22, 0.08, q(3, 5), prof([0.075, 0.095, 0.03]), { t: 0.006 }), side: X, color: 0xc4cdd2, rays: true, colorFn: edge(C(0x3d5469), 0.4, 1, 0.5) });
      fins.push({ st: ridge(T, 1, -0.08, -0.22, q(3, 5), prof([0.05, 0.04, 0.02]), { t: 0.005 }), side: X, color: 0xc4cdd2, rays: true, colorFn: edge(C(0x3d5469), 0.4, 1, 0.5) });
      fins.push({ st: ridge(T, -1, -0.1, -0.22, q(3, 5), prof([0.045, 0.04, 0.02]), { t: 0.005 }), side: X, color: 0xdde2e5, rays: true });
      fins.push({ st: finlets(T, 1, -0.24, -0.34, q(2, 5), 0.028), side: X, color: 0xc4cdd2 });
      fins.push({ st: finlets(T, -1, -0.24, -0.34, q(2, 5), 0.026), side: X, color: 0xdde2e5 });
      fins.push({ st: caudal({ z0: -0.4, half: 0.165, sweep: 0.1, c0: 0.08, cT: 0.13, n: q(5, 11), pow: 1.25 }), side: X, color: 0xb8c0c6, rays: true, colorFn: edge(C(0x2f4357), 0.6, 1, 0.65) });
      fins.push({ st: pectoral(T, 0.3, -0.03, 0.04, 0.1, q(2, 4)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.14, 0.04, 0.03), side: PX, color: 0xe4e4e4, mirror: true, median: false });
      return fins;
    },
  },

  // ---- yellowtail fusilier: slim, long single dorsal, bright forked tail with dark lobe edges
  fusilier: {
    sec: [[0.5, 0.004, 0.004, 0.004, -0.004], [0.48, 0.013, 0.02, 0.018, -0.004], [0.44, 0.026, 0.044, 0.038, -0.003], [0.36, 0.038, 0.068, 0.062, 0],
      [0.22, 0.047, 0.085, 0.079, 0], [0.04, 0.048, 0.088, 0.08, 0], [-0.12, 0.04, 0.075, 0.068, 0], [-0.26, 0.03, 0.054, 0.049, 0],
      [-0.35, 0.02, 0.036, 0.033, 0], [-0.42, 0.013, 0.024, 0.023, 0]],
    back: 0xbababa, belly: 0xffffff,
    paint: (c, { z, s }) => {
      mul(c, 0.97 + 0.05 * hash(z * 37, s * 9));
      mul(c, 1 - 0.22 * smooth(0.25, 0.7, s));
      mul(c, 1 - 0.18 * (1 - smooth(0.06, 0.14, Math.abs(s - 0.32))) * smooth(0.4, 0.25, z));   // darker stripe along the upper flank
      if (z < -0.22) mul(c, 1 + 0.1 * smooth(-0.22, -0.34, z));
    },
    eye: { z: 0.4, a: 0.15, r: 0.022, iris: 0xe0d090 },
    mouth: [[0.465, -0.2], [0.487, -0.16], [0.498, -0.1]], gill: { z: 0.33, bend: 0.02 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.25, -0.32, q(5, 12), prof([0.04, 0.05, 0.058, 0.055, 0.048, 0.04, 0.03])), side: X, color: 0xe0e0e0, rays: true, colorFn: edge(C(0x9a9a9a), 0.75, 1, 0.5) });
      fins.push({ st: ridge(T, -1, 0.0, -0.32, q(4, 9), prof([0.04, 0.045, 0.04, 0.03])), side: X, color: 0xe6e6e6, rays: true });
      fins.push({ st: caudal({ z0: -0.4, half: 0.18, sweep: 0.09, c0: 0.09, cT: 0.14, n: q(5, 11), pow: 1.3 }), side: X, color: 0xf4f4f4, rays: true, colorFn: (c, { u, p }) => { tip(c, u, 0.85, 1, dark, 0.55 * smooth(0.12, 0.17, Math.abs(p.y))); } });
      fins.push({ st: pectoral(T, 0.28, -0.03, 0.05, 0.12, q(3, 4)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.1, 0.05, 0.04), side: PX, color: 0xe8e8e8, mirror: true, median: false });
      return fins;
    },
  },

  // ---- rainbow runner: slim jack, tiny first dorsal, long falcate second dorsal and anal, two flank stripes, deep fork
  runner: {
    sec: [[0.5, 0.004, 0.005, 0.005, -0.004], [0.485, 0.014, 0.02, 0.018, -0.004], [0.45, 0.027, 0.042, 0.038, -0.003], [0.38, 0.039, 0.064, 0.059, 0],
      [0.24, 0.047, 0.08, 0.074, 0], [0.06, 0.049, 0.084, 0.077, 0], [-0.1, 0.043, 0.074, 0.068, 0], [-0.24, 0.032, 0.054, 0.05, 0],
      [-0.34, 0.02, 0.034, 0.031, 0], [-0.42, 0.012, 0.022, 0.02, 0, 2.5]],
    back: 0xc0c8d0, belly: 0xffffff,
    paint: (c, { z, s }) => {
      mul(c, 0.97 + 0.05 * hash(z * 37, s * 9));
      mul(c, 1 - 0.22 * smooth(0.5, 0.95, s));
      const st1 = 1 - smooth(0.06, 0.14, Math.abs(s - 0.4)), st2 = 1 - smooth(0.05, 0.12, Math.abs(s + 0.2));   // dark upper stripe, soft lower stripe
      mul(c, 1 - 0.28 * st1 * smooth(0.36, 0.3, z) - 0.14 * st2 * smooth(0.36, 0.3, z));
      mul(c, 1 - 0.3 * (1 - smooth(0.03, 0.07, Math.abs(z - 0.405))) * smooth(-0.4, 0.4, s));
    },
    eye: { z: 0.41, a: 0.12, r: 0.02, iris: 0xd9c47a },
    mouth: [[0.465, -0.2], [0.487, -0.17], [0.498, -0.1]], gill: { z: 0.345, bend: 0.02 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.16, 0.08, q(2, 4), prof([0.045, 0.02]), { t: 0.005 }), side: X, color: 0xdde2e6, rays: true });
      fins.push({ st: ridge(T, 1, 0.0, -0.3, q(4, 10), prof([0.12, 0.085, 0.05, 0.035])), side: X, color: 0xdde2e6, rays: true, colorFn: edge(C(0x7f8d98), 0.7, 1, 0.5) });
      fins.push({ st: ridge(T, -1, -0.04, -0.3, q(4, 9), prof([0.1, 0.075, 0.05, 0.03])), side: X, color: 0xe6eaed, rays: true });
      fins.push({ st: caudal({ z0: -0.4, half: 0.17, sweep: 0.105, c0: 0.08, cT: 0.125, n: q(5, 11), pow: 1.2 }), side: X, color: 0xd5dade, rays: true, colorFn: edge(C(0x5f6d78), 0.7, 1, 0.55) });
      fins.push({ st: pectoral(T, 0.29, -0.03, 0.045, 0.1, q(3, 4)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.1, 0.045, 0.035), side: PX, color: 0xe8e8e8, mirror: true, median: false });
      return fins;
    },
  },

  // ---- golden trevally: deep jack, high forehead, steep blunt snout, bars, falcate second dorsal / anal, strongly forked tail
  jack: {
    sec: [[0.5, 0.005, 0.01, 0.01, -0.03], [0.48, 0.02, 0.04, 0.03, -0.03], [0.43, 0.04, 0.1, 0.06, -0.02], [0.36, 0.055, 0.15, 0.09, -0.005],
      [0.22, 0.065, 0.172, 0.128, 0], [0.05, 0.066, 0.17, 0.14, 0], [-0.12, 0.056, 0.14, 0.115, 0], [-0.27, 0.038, 0.085, 0.072, 0],
      [-0.36, 0.024, 0.048, 0.043, 0], [-0.42, 0.016, 0.032, 0.03, 0, 2.5]],
    back: 0xcdcdcd, belly: 0xffffff,
    paint: (c, { z, s }) => {
      mul(c, 0.97 + 0.05 * hash(z * 37, s * 9));
      for (const zb of [0.27, 0.11, -0.05, -0.2]) mul(c, 1 - 0.2 * (1 - smooth(0.025, 0.06, Math.abs(z - zb - 0.05 * s))) * smooth(-0.6, 0.1, s));
      mul(c, 1 - 0.14 * smooth(0.55, 0.95, s));
      if (z > 0.3 && z < 0.34 && s > -0.5) mul(c, 0.85);
    },
    eye: { z: 0.375, a: 0.2, r: 0.026, iris: 0xe6d890 },
    mouth: [[0.435, -0.3], [0.468, -0.27], [0.493, -0.22]], gill: { z: 0.3, bend: 0.024 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.12, 0.02, q(3, 6), prof([0.05, 0.075, 0.04]), { t: 0.006 }), side: X, color: 0xdcdcdc, rays: true });
      fins.push({ st: ridge(T, 1, -0.04, -0.33, q(5, 11), prof([0.11, 0.1, 0.07, 0.045, 0.03])), side: X, color: 0xdcdcdc, rays: true, colorFn: edge(C(0x808080), 0.8, 1, 0.5) });
      fins.push({ st: ridge(T, -1, -0.04, -0.33, q(5, 10), prof([0.09, 0.085, 0.06, 0.04, 0.03])), side: X, color: 0xe6e6e6, rays: true });
      fins.push({ st: caudal({ z0: -0.4, half: 0.2, sweep: 0.11, c0: 0.08, cT: 0.12, n: q(5, 11), pow: 1.25 }), side: X, color: 0xdadada, rays: true, colorFn: (c, { u }) => tip(c, u, 0.84, 1, dark, 0.55) });
      fins.push({ st: pectoral(T, 0.28, -0.02, 0.06, 0.2, q(3, 5)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.1, 0.07, 0.04), side: PX, color: 0xe8e8e8, mirror: true, median: false });
      return fins;
    },
  },

  // ---- glassy sweeper: small, flat back and deep belly tapering to a narrow tail, huge eye, long anal fin
  sweeper: {
    sec: [[0.5, 0.004, 0.006, 0.006, -0.012], [0.47, 0.02, 0.035, 0.03, -0.012], [0.42, 0.04, 0.065, 0.07, -0.015], [0.34, 0.05, 0.088, 0.115, -0.02],
      [0.2, 0.054, 0.1, 0.145, -0.03], [0.05, 0.05, 0.095, 0.138, -0.03], [-0.1, 0.04, 0.076, 0.1, -0.02], [-0.25, 0.028, 0.055, 0.06, -0.01],
      [-0.35, 0.019, 0.04, 0.04, -0.004], [-0.42, 0.013, 0.03, 0.03, 0]],
    back: 0xd0d0d0, belly: 0xffffff,
    paint: (c, { z, s }) => {
      mul(c, 0.97 + 0.04 * hash(z * 37, s * 9));
      c.lerp(C(0xffffff), 0.35 * smooth(0.5, -0.2, s));   // glassy, pale flank
      mul(c, 1 - 0.28 * smooth(0.55, 0.95, s));
      mul(c, 1 - 0.12 * (1 - smooth(0.1, 0.22, Math.abs(s + 0.05))) * smooth(0.3, 0.2, z) * smooth(-0.3, -0.1, z));   // faint silver-dark mid-flank line
    },
    eye: { z: 0.375, a: 0.12, r: 0.04, iris: 0xe8d8a0 },
    mouth: [[0.435, -0.2], [0.465, -0.17], [0.494, -0.13]], gill: { z: 0.28, bend: 0.024 },
    fins(T, q) {
      const fins = [];
      fins.push({ st: ridge(T, 1, 0.0, -0.2, q(4, 8), prof([0.08, 0.075, 0.05, 0.03])), side: X, color: 0xececec, rays: true, colorFn: edge(C(0xb4b4b4), 0.7, 1, 0.4) });
      fins.push({ st: ridge(T, -1, 0.08, -0.34, q(5, 12), prof([0.04, 0.08, 0.085, 0.07, 0.05, 0.035])), side: X, color: 0xececec, rays: true, colorFn: edge(C(0xb4b4b4), 0.7, 1, 0.4) });
      fins.push({ st: caudal({ z0: -0.4, half: 0.14, sweep: 0.07, c0: 0.08, cT: 0.16, n: q(5, 9), pow: 1.5 }), side: X, color: 0xf0f0f0, rays: true, colorFn: edge(C(0xb4b4b4), 0.8, 1, 0.5) });
      fins.push({ st: pectoral(T, 0.27, -0.04, 0.05, 0.13, q(3, 5)), side: X, color: 0xe4e4e4, rays: true, median: false, mirror: true, colorFn: edge(dark, 0.55, 1, 0.5) });
      fins.push({ st: pelvic(T, 0.17, 0.05, 0.035), side: PX, color: 0xececec, mirror: true, median: false });
      return fins;
    },
  },
};
SHAPES.generic = SHAPES.perch;
export const FISH_SHAPES = Object.keys(SHAPES).filter((k) => k !== 'generic');

// ------------------------------------------------------------------------------------------------ builders
/** single-surface fin for the instanced models (the creature material is double-sided) */
function flatFin(stations, { chord = 2, color = 0x777777, colorFn } = {}) {
  const pos = [], col = [], idx = [], base = new THREE.Color(color), c = new THREE.Color(), p = new THREE.Vector3(), R = stations.length, W = chord + 1;
  stations.forEach((s, j) => {
    for (let i = 0; i <= chord; i++) {
      const u = i / chord;
      p.set(lerp(s.le[0], s.te[0], u), lerp(s.le[1], s.te[1], u), lerp(s.le[2], s.te[2], u));
      pos.push(p.x, p.y, p.z);
      c.copy(base); if (colorFn) colorFn(c, { u, v: j / Math.max(1, R - 1), up: true, p });
      col.push(c.r, c.g, c.b);
    }
  });
  for (let j = 0; j < R - 1; j++) for (let i = 0; i < chord; i++) { const a = j * W + i, b = a + 1, d = a + W, e = d + 1; idx.push(a, b, d, b, e, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function addFin(parts, f, detail) {
  let g;
  if (!detail) g = flatFin(f.st, { chord: f.spine ? 1 : 2, color: f.color, colorFn: f.colorFn });
  else {
    const small = f.st.length <= 2, span = small ? 4 : Math.min(18, Math.max(f.st.length * 2 - 1, 9)), chord = small ? 3 : f.chord || 3;
    const cf = (c, info) => {
      if (f.colorFn) f.colorFn(c, info);
      if (f.rays) mul(c, 1 - 0.13 * (Math.round(info.v * (span - 1)) & 1) * smooth(0.0, 0.25, info.u));   // fin rays as alternating colour bands, membrane pale at the root
    };
    g = fin(f.st, { side: f.side, span, chord, color: f.color, colorFn: cf });
  }
  if (f.median === false) g.userData.median = false;
  parts.push(g);
  if (f.mirror) parts.push(mirrorX(g));
}

function eyes(parts, T, e, detail) {
  for (const sx of [1, -1]) {
    const [ex, ey, ez] = T.surf(e.z, sx > 0 ? e.a : Math.PI - e.a, 0.97), out = sx * e.r * 0.3;
    if (!detail) { parts.push(blob([ex + out * 0.9, ey, ez], [e.r * 0.5, e.r, e.r], 0x0c0d0f, { w: 5, h: 3 })); continue; }
    parts.push(blob([ex + out * 0.5, ey, ez], [e.r * 0.5, e.r * 1.05, e.r * 1.05], e.iris, { w: 9, h: 6 }));
    parts.push(blob([ex + out * 1.15, ey, ez], [e.r * 0.4, e.r * 0.62, e.r * 0.62], 0x050607, { w: 8, h: 5 }));
  }
}
/** thin dark line along the skin: points [z, angle] on the +x side, mirrored to -x (joined across the front if `across`) */
function skinLine(parts, T, pts, r, color, k = 0.996, across = false) {
  const R = pts.map(([z, a]) => { const p = T.surf(z, a, k); return [p[0], p[1], p[2], r]; });
  const Lf = pts.map(([z, a]) => { const p = T.surf(z, Math.PI - a, k); return [p[0], p[1], p[2], r]; });
  if (across) parts.push(tube([...Lf, ...R.slice().reverse()], { segs: pts.length * 2 - 1, sides: 4, color }));
  else parts.push(tube(R, { segs: pts.length, sides: 4, color }), tube(Lf, { segs: pts.length, sides: 4, color }));
}
function gillCover(parts, T, z, bend, color = 0x56595e) {
  const pts = [], n = 6;
  for (let j = 0; j <= n; j++) { const u = j / n; pts.push([z - bend * Math.sin(u * Math.PI) * 0.5 - 0.006 * u, 1.05 + (-0.95 - 1.05) * u]); }
  skinLine(parts, T, pts, 0.0018, color);
}

export function fishGeometry(shape = 'generic', { detail = 0 } = {}) {
  const S = SHAPES[shape] || SHAPES.perch, T = surfaceTools(S.sec), q = (lo, hi) => (detail ? hi : lo);
  const rings = detail ? 26 : 9, sides = detail ? 16 : 8;
  const body = loft(S.sec, {
    rings, sides, back: S.back, belly: S.belly,
    colorFn: (c, info) => {
      S.paint(c, { ...info, detail });
      if (detail) {   // faint scale rows: a diamond checker over the flanks (one vertex per scale), fading out on the head
        const row = Math.round(info.t * (rings - 1)), col = Math.round((Math.atan2(info.s, info.co) / TAU + 1) * sides);
        mul(c, 1 - 0.035 * ((row + col) & 1) * smooth(0.42, 0.34, info.z));
      }
    },
  });
  const parts = [body];
  eyes(parts, T, S.eye, detail);
  if (detail) {
    skinLine(parts, T, S.mouth, 0.0022, 0x3a2a2a, 0.997, true);
    gillCover(parts, T, S.gill.z, S.gill.bend);
    skinLine(parts, T, [[S.gill.z - 0.04, 0.5], [S.gill.z - 0.2, 0.46], [-0.1, 0.42], [-0.28, 0.3], [-0.38, 0.12]], 0.0011, 0x9a9a9a, 0.998);   // lateral line
  }
  for (const f of S.fins(T, q)) addFin(parts, f, detail);
  const g = merge(parts); g.computeBoundingBox();
  return g;
}
