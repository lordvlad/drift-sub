/**
 * Decor templates of the reef organisms that have no model of their own in templates.js: one look per Encyclopedia Flora kind
 * (templates.js FLORA) instead of one shared shape told apart only by tint. Templates are luminance-only (tinted per instance);
 * the 5th attribute is the sway amplitude (soft organisms wave, stony corals do not). Sizes match FLORA_SIZE at unit scale.
 */
import { buildTemplates, FK } from '../templates.js';
import { mulberry32 } from '../noise.js';
import { Mesh, sweep, limb, ellipsoid, noiseKit, TAU, clamp, smooth, norm3, add3, scale3, cross3 } from './landmarks-kit.js';

const L = (v, s = 0) => [v, v, v, 0, s];
const turn = (d, rng, spread, up) => norm3([d[0] + (rng() - 0.5) * spread, d[1] + up, d[2] + (rng() - 0.5) * spread]);

// ---- staghorn: cylindrical antlers, pale growing tips ---------------------------------------------------------
function staghorn(seed) {
  const rng = mulberry32(seed), m = new Mesh();
  const grow = (a, d, len, r, depth) => {
    const b = add3(a, scale3(d, len)), tip = depth === 0, y0 = a[1];
    limb(m, a, b, r, r * (tip ? 0.7 : 0.8), 4, 1, (x, y) => L(0.5 + 0.18 * y + (tip ? 0.45 * smooth(y0, y0 + len * 0.9, y) : 0)), { capEnd: tip, capH: 0.9 });
    if (tip) return;
    for (let k = 0; k < 2; k++) grow(b, turn(d, rng, 1.1, 0.45), len * (0.72 + rng() * 0.18), r * 0.78, depth - 1);
  };
  const trunks = 3;
  for (let i = 0; i < trunks; i++) {
    const a = (i / trunks) * TAU + rng(), lean = 0.2 + rng() * 0.3;
    grow([Math.cos(a) * 0.1, -0.1, Math.sin(a) * 0.1], norm3([Math.cos(a) * lean, 1, Math.sin(a) * lean]), 0.34 + rng() * 0.1, 0.08, 3);
  }
  return m.template({ facet: 0.15 });
}

// ---- blue coral (Heliopora): clump of flattened, upright blades, some forked at the top ----------------------------
function blueCoral(seed) {
  const rng = mulberry32(seed), m = new Mesh(), n = 6 + Math.floor(rng() * 4);
  ellipsoid(m, [0, 0, 0], [0.55, 0.22, 0.55], 10, 4, { yMin: -0.05, attr: (x, y) => L(0.45 + 0.4 * y) });
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, d = 0.1 + rng() * 0.35, h = 0.65 + rng() * 0.6, yaw = rng() * TAU, w = 0.11 + rng() * 0.06;
    const base = [Math.cos(a) * d, 0.05, Math.sin(a) * d], lean = [Math.cos(a) * 0.25, 1, Math.sin(a) * 0.25];
    const blade = (p0, dir, len, r) => limb(m, p0, add3(p0, scale3(norm3(dir), len)), r, r * 0.85, 6, 1,
      (x, y) => L(0.55 + 0.35 * clamp(y / 1.2) + 0.12 * Math.sin(y * 17 + a)), { capH: 0.7, scale: () => [1, 0.38], u0: [Math.cos(yaw), 0, Math.sin(yaw)] });
    if (rng() < 0.45) {   // fork: a stem and two shorter lobes
      const mid = add3(base, scale3(norm3(lean), h * 0.55));
      blade(base, lean, h * 0.55, w);
      for (const s of [-1, 1]) blade(mid, [lean[0] + s * Math.cos(yaw) * 0.5, 1, lean[2] + s * Math.sin(yaw) * 0.5], h * 0.45, w * 0.8);
    } else blade(base, lean, h, w);
  }
  return m.template({ facet: 0.1 });
}

// ---- brain coral: low hemisphere ploughed by meandering valleys ---------------------------------------------------
function brainCoral(seed) {
  const nz = noiseKit(seed), off = seed % 97, NU = 26, NV = 9, R = 1, H = 0.66;
  const valley = (dx, dy, dz) => 1 - smooth(0.06, 0.3, Math.abs(nz.n3(dx * 2 + off, dy * 2, dz * 2)));   // 1 in a groove
  const m = new Mesh();
  const dir = (i, j) => { const th = (j / NV) * (Math.PI / 2 + 0.2), ph = (i / NU) * TAU; return [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)]; };
  m.surface(NU, NV, (i, j) => {
    const [dx, dy, dz] = dir(i, j), d = 1 - 0.12 * valley(dx, dy, dz) + 0.03 * nz.n3(dx * 1.3, dy * 1.3 + off, dz * 1.3);
    return [dx * R * d, Math.max(-0.12, dy * H * d), dz * R * d];
  }, (x, y, z, i, j) => { const [dx, dy, dz] = dir(i, j); return L((0.62 + 0.38 * smooth(-0.1, 0.6, y)) * (1 - 0.55 * valley(dx, dy, dz))); },
  { wrapU: true, ref: () => [0, -0.3, 0] });
  return m.template({ facet: 0 });
}

// ---- star coral (Orbicella): lumpy boulder of a few lobes, speckled with polyp cups --------------------------------
function starCoral(seed) {
  const rng = mulberry32(seed), nz = noiseKit(seed ^ 0x51), m = new Mesh();
  const cups = (x, y, z) => smooth(0.35, 0.75, Math.abs(nz.n3(x * 13, y * 13, z * 13)));   // polyp pits
  const lobes = [[0, 0.05, 0, 0.85, 0.55]];
  for (let i = 0, n = 2 + Math.floor(rng() * 3); i < n; i++) { const a = rng() * TAU, d = 0.35 + rng() * 0.25; lobes.push([Math.cos(a) * d, 0.2 + rng() * 0.2, Math.sin(a) * d, 0.4 + rng() * 0.2, 0.32 + rng() * 0.15]); }
  for (const [cx, cy, cz, r, h] of lobes) {
    ellipsoid(m, [cx, cy, cz], [r, h, r], 10, 5, {
      yMin: -0.1,
      disp: (dx, dy, dz) => 1 + 0.06 * nz.n3(dx * 2 + cx * 5, dy * 2, dz * 2),
      attr: (x, y, z, dx, dy) => L((0.55 + 0.4 * smooth(-0.3, 0.8, dy)) * (1 - 0.35 * cups(x, y, z))),
    });
  }
  return m.template({ facet: 0.1 });
}

// ---- organ-pipe coral (Tubipora): bundle of parallel thin pipes tied by horizontal platforms -----------------------
function organPipe(seed) {
  const rng = mulberry32(seed), m = new Mesh(), R = 0.55, H = 1.25;
  const dome = (x, z) => 0.45 + (H - 0.45) * (1 - Math.min(1, Math.hypot(x, z) / R) ** 2);
  const decks = [0.3 + rng() * 0.1, 0.7 + rng() * 0.1];
  for (const y of decks) ellipsoid(m, [0, y, 0], [R + 0.04, 0.035, R + 0.04], 14, 3, { attr: () => L(0.75) });
  for (let gx = -R; gx <= R; gx += 0.17) for (let gz = -R; gz <= R; gz += 0.17) {
    const x = gx + (rng() - 0.5) * 0.07, z = gz + (rng() - 0.5) * 0.07;
    if (Math.hypot(x, z) > R) continue;
    const h = dome(x, z) * (0.85 + rng() * 0.25);
    limb(m, [x, -0.05, z], [x, h, z], 0.045, 0.04, 5, 1, (px, py) => L(0.6 + 0.4 * clamp(py / H)), { capEnd: false });
  }
  return m.template({ facet: 0.1 });
}

// ---- tube sponge: a few flaring vases, open at the top with a dark lining ----------------------------------------
function tubeSponge(seed) {
  const rng = mulberry32(seed), m = new Mesh(), n = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, d = i ? 0.15 + rng() * 0.25 : 0, h = 0.7 + rng() * 0.8, r = 0.12 + rng() * 0.07, lean = 0.08 + rng() * 0.15;
    const path = (t) => [Math.cos(a) * (d + lean * t * t), -0.1 + t * h, Math.sin(a) * (d + lean * t * t)];
    const rad = (t) => r * (0.75 + 0.7 * t * t);
    sweep(m, { path, rings: 3, sides: 8, radius: rad, attr: (x, y, z, t) => L(0.5 + 0.45 * t + 0.08 * Math.sin(y * 30)), capEnd: false });
    // inner wall: darker lining seen down the bore (double-sided material lights its back faces)
    sweep(m, { path: (t) => path(0.25 + t * 0.75), rings: 2, sides: 8, radius: (t) => rad(0.25 + t * 0.75) * 0.82, attr: (x, y, z, t) => L(0.15 + 0.3 * t * t), capEnd: false });
  }
  return m.template({ facet: 0.05 });
}

// ---- soft coral (Dendronephthya): fleshy trunk, a few branches, each ending in a puffy polyp cluster ----------------
function softCoral(seed) {
  const rng = mulberry32(seed), nz = noiseKit(seed ^ 0x5c), m = new Mesh();
  const sway = (y) => 0.05 * y * y;
  const top = [0, 0.4 + rng() * 0.15, 0];
  limb(m, [0, -0.05, 0], top, 0.13, 0.09, 6, 2, (x, y) => L(0.75 + 0.2 * y, sway(y)), { capEnd: false });
  const n = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rng() * 0.8, out = 0.2 + rng() * 0.2, len = 0.3 + rng() * 0.3;
    const end = [Math.cos(a) * out, top[1] + len, Math.sin(a) * out];
    limb(m, top, end, 0.07, 0.05, 5, 1, (x, y) => L(0.8 + 0.15 * y, sway(y)), { capEnd: false });
    const r = 0.17 + rng() * 0.08, c = [end[0], end[1] + r * 0.5, end[2]];
    ellipsoid(m, c, [r, r * 0.8, r], 7, 4, {
      disp: (dx, dy, dz) => 1 + 0.18 * nz.n3(dx * 3 + i, dy * 3, dz * 3),
      attr: (x, y, z, dx, dy) => L(0.85 + 0.25 * dy + 0.1 * nz.n3(x * 20, y * 20, z * 20), sway(y)),
    });
  }
  return m.template({ facet: 0.05 });
}

// ---- sea whip: a sheaf of long, thin, unbranched rods that bend with the swell -----------------------------------
function seaWhip(seed) {
  const rng = mulberry32(seed), m = new Mesh(), n = 4 + Math.floor(rng() * 4);
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, d = rng() * 0.15, h = 1.9 + rng() * 1.3, bend = 0.25 + rng() * 0.45, ph = rng() * TAU;
    const path = (t) => [Math.cos(a) * (d + bend * t * t * h * 0.3) + 0.05 * Math.sin(t * 5 + ph), -0.05 + t * h, Math.sin(a) * (d + bend * t * t * h * 0.3)];
    sweep(m, { path, rings: 5, sides: 3, radius: (t) => 0.045 * (1 - 0.5 * t), attr: (x, y, z, t) => L(0.6 + 0.45 * t, 0.02 * y * y), capH: 1 });
  }
  return m.template({ facet: 0.2 });
}

/** flat strip leaf from p along dir, width w (two triangles, double-sided material) */
function leaf(m, p, dir, side, len, w, attr) {
  const t = add3(p, scale3(dir, len)), mid = add3(p, scale3(dir, len * 0.45));
  const a = add3(mid, scale3(side, w)), b = add3(mid, scale3(side, -w));
  const ids = [p, a, t, b].map((q) => m.v(q[0], q[1], q[2], attr(q[1])));
  m.tri(ids[0], ids[1], ids[2], 0); m.tri(ids[0], ids[2], ids[3], 0);
}

// ---- sargassum: wiry stems hung with narrow toothed leaves and round air bladders ----------------------------------
function sargassum(seed) {
  const rng = mulberry32(seed), m = new Mesh(), n = 2 + Math.floor(rng() * 2);
  const sw = (y) => 0.035 * y * y;
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, h = 2.2 + rng() * 1.1, lean = 0.2 + rng() * 0.4, ph = rng() * TAU;
    const path = (t) => [Math.cos(a) * (0.08 + lean * t * t) + 0.12 * Math.sin(t * 6 + ph), -0.05 + t * h, Math.sin(a) * (0.08 + lean * t * t) + 0.1 * Math.cos(t * 5 + ph)];
    sweep(m, { path, rings: 6, sides: 3, radius: (t) => 0.025 * (1 - 0.5 * t), attr: (x, y) => L(0.45 + 0.1 * y, sw(y)), capH: 1 });
    for (let k = 0; k < 10; k++) {
      const t = 0.12 + (k / 10) * 0.85, p = path(t), q = path(Math.min(1, t + 0.02)), tan = norm3([q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
      const ang = k * 2.4 + ph, out = norm3([Math.cos(ang), 0.6, Math.sin(ang)]);
      leaf(m, p, norm3(add3(out, scale3(tan, 0.6))), norm3(cross3(out, tan)), 0.3 + rng() * 0.12, 0.06, (y) => L(0.75 + 0.1 * y, sw(y)));
      if (k % 3 === 1) {   // air bladder on a short stalk
        const c = add3(p, scale3(norm3([-out[0], 0.3, -out[2]]), 0.07));
        ellipsoid(m, c, [0.065, 0.065, 0.065], 5, 3, { attr: (x, y) => L(1.0, sw(y)) });
      }
    }
  }
  return m.template({ facet: 0.3 });
}

// ---- red algae: low bush of flat blades that fork again and again --------------------------------------------------
function redAlgae(seed) {
  const rng = mulberry32(seed), m = new Mesh();
  const sw = (y) => 0.12 * y * y;
  const fork = (p, d, len, w, depth) => {
    const c = cross3(d, [0, 1, 0]), side = Math.hypot(c[0], c[2]) > 1e-3 ? norm3(c) : [1, 0, 0];
    leaf(m, p, d, side, len, w, (y) => L(0.5 + 0.45 * clamp(y / 1.1), sw(y)));
    if (depth === 0) return;
    const e = add3(p, scale3(d, len * 0.85));
    for (const s of [-1, 1]) fork(e, norm3(add3(d, scale3(side, s * (0.45 + rng() * 0.3)))), len * (0.72 + rng() * 0.15), w * 0.8, depth - 1);
  };
  const n = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, lean = 0.3 + rng() * 0.5;
    fork([Math.cos(a) * 0.06, -0.03, Math.sin(a) * 0.06], norm3([Math.cos(a) * lean, 1, Math.sin(a) * lean]), 0.32 + rng() * 0.1, 0.09, 3);
  }
  return m.template({ facet: 0.4 });
}

const MAKERS = {
  staghorn: [staghorn, 4], 'blue-coral': [blueCoral, 3], 'brain-coral': [brainCoral, 3], 'star-coral': [starCoral, 3], 'organ-pipe': [organPipe, 3],
  'tube-sponge': [tubeSponge, 3], 'soft-coral': [softCoral, 4], 'sea-whip': [seaWhip, 3], sargassum: [sargassum, 3], 'red-algae': [redAlgae, 3],
};

/**
 * All chunk decor templates (templates.js buildTemplates) plus `flora`: template variants per Flora kind index (FK), so a placed
 * organism always looks like the kind it is recorded as. Kinds built from landmark assemblies (pillar coral, porites, tube worms,
 * microbial mats) have no entry.
 */
export function buildDecorTemplates(seed = 4242) {
  const T = buildTemplates(seed);
  for (const [id, [make, n]] of Object.entries(MAKERS)) T.flora[FK[id]] = Array.from({ length: n }, (_, i) => make(seed * 31 + FK[id] * 101 + i * 7));
  return T;
}
