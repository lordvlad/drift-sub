/**
 * Geometry of the sunken ruins (see ../landmarks-ruins.js for the decor and the city layout, ../biomes.js for the 'ruin' / 'ruincity' places):
 * columns (standing, broken, stump, toppled drums), statues (robed figures, a sea-god with a trident), arches and gates, steps, mosaic floor slabs, wall
 * segments, tower stumps, rubble, altars. Everything is instanced as a template (many copies per city), so each stays between ~100 and ~3000 triangles.
 * Weathered stone in pale grey-green; coral and weed patches are baked into the vertex colours. Template format: see landmarks-kit.js (real colours; place with
 * tint = null). Every template carries `cols` (local collision spheres [x, y, z, r]) and `h` (height above the ground line y = 0; the lowest part is buried).
 */
import { mulberry32 } from '../noise.js';
import { Mesh, sweep, limb, ellipsoid, noiseKit, TAU, smooth, mix, mul } from './landmarks-kit.js';

const STONE = [[0.8, 0.85, 0.77], [0.72, 0.8, 0.75], [0.87, 0.83, 0.7], [0.66, 0.71, 0.67]];   // pale grey-green, marble-ish, warm, dark slate
const ALGAE = [0.3, 0.46, 0.24], CORAL_PINK = [0.8, 0.42, 0.46], CORAL_ORANGE = [0.82, 0.52, 0.24], CORAL_PURPLE = [0.58, 0.4, 0.68], SAND = [0.74, 0.68, 0.52];
const TILES = [[0.8, 0.63, 0.3], [0.68, 0.36, 0.26], [0.86, 0.82, 0.7], [0.26, 0.42, 0.52], [0.16, 0.18, 0.18]];   // ochre, terracotta, cream, slate blue, dark

/** weathered stone colour at a point: stone mix, darker toward the buried foot, patches of coral (pink / orange / purple) and weed (green) mostly low down and on lumps; `grow` scales the cover */
function stoneKit(seed, grow = 1) {
  const nz = noiseKit(seed ^ 0x2b), off = (seed % 97) * 0.7, tone = STONE[seed % 4];
  const attr = (x, y, z, bandY = 0) => {
    let c = mix(tone, STONE[(seed + 1) % 4], 0.5 + 0.5 * nz.n3(x * 0.8 + off, y * 0.5, z * 0.8));
    c = mix(c, SAND, smooth(0.35, 0.8, nz.n3(x * 0.5 - off, y * 0.4, z * 0.5)) * 0.25);
    const ao = 0.6 + 0.4 * smooth(-0.6, 2.2, y);
    const n = nz.fbm3(x * 1.5 + off, y * 1.3, z * 1.5 - off, 2), low = 0.45 + 0.55 * smooth(3.2, 0, y);
    const mask = smooth(0.12, 0.45, n) * low * grow;
    if (mask > 0) {
      const k = nz.n3(x * 0.9 - off, y * 0.9, z * 0.9 + off);
      const gc = k > 0.4 ? CORAL_PINK : k > 0.05 ? ALGAE : k > -0.3 ? CORAL_ORANGE : CORAL_PURPLE;
      c = mix(c, gc, Math.min(0.88, mask * 0.9));
    }
    if (bandY) c = mul(c, 1 - 0.14 * smooth(0.82, 0.96, (y * bandY) % 1));   // courses of masonry
    return mul(c, ao * (0.93 + 0.14 * nz.n3(x * 4, y * 4, z * 4)));
  };
  return { nz, attr };
}

// ---- primitives -------------------------------------------------------------------------------------------------
/** oriented box with noise-displaced faces (every face has its own vertices so the edges stay crisp; the displacement depends on the position only, so touching faces never tear).
 *  c centre, h half sizes, seg [nx, ny, nz] subdivisions, rotZ / rotY rotation about the centre (z first, then y) */
function box(m, kit, c, h, o = {}) {
  const { seg = [2, 2, 2], amp = 0.035, rotZ = 0, rotY = 0, band = 0 } = o, { nz, attr } = kit;
  const cz = Math.cos(rotZ), sz = Math.sin(rotZ), cy = Math.cos(rotY), sy = Math.sin(rotY);
  const put = (lx, ly, lz) => {
    let x = lx * cz - ly * sz, y = lx * sz + ly * cz, z = lz;
    const X = x * cy + z * sy, Z = -x * sy + z * cy; x = X; z = Z;
    x += c[0]; y += c[1]; z += c[2];
    return [x + amp * nz.n3(x * 3.1, y * 3.1, z * 3.1), y + amp * nz.n3(x * 2.7 + 9, y * 2.7, z * 2.7 - 4), z + amp * nz.n3(x * 2.9 - 7, y * 2.9 + 3, z * 2.9)];
  };
  const faces = [
    [(i, j) => [h[0], -h[1] + 2 * h[1] * j, -h[2] + 2 * h[2] * i], seg[2], seg[1]], [(i, j) => [-h[0], -h[1] + 2 * h[1] * j, -h[2] + 2 * h[2] * i], seg[2], seg[1]],
    [(i, j) => [-h[0] + 2 * h[0] * i, h[1], -h[2] + 2 * h[2] * j], seg[0], seg[2]], [(i, j) => [-h[0] + 2 * h[0] * i, -h[1], -h[2] + 2 * h[2] * j], seg[0], seg[2]],
    [(i, j) => [-h[0] + 2 * h[0] * i, -h[1] + 2 * h[1] * j, h[2]], seg[0], seg[1]], [(i, j) => [-h[0] + 2 * h[0] * i, -h[1] + 2 * h[1] * j, -h[2]], seg[0], seg[1]],
  ];
  for (const [f, nu, nv] of faces) m.surface(nu, nv, (i, j) => put(...f(i / nu, j / nv)), (x, y, z) => attr(x, y, z, band), { ref: () => c });
}

/** prism from a height field: base y = yb, top y = top(x, z) over [x0, x1] x [z0, z1]; sx x sz top cells, side walls 2 cells tall */
function hbox(m, kit, x0, x1, z0, z1, yb, top, sx, sz, o = {}) {
  const { nz, attr } = kit, amp = o.amp ?? 0.03, band = o.band || 0;
  const disp = (x, y, z) => [x + amp * nz.n3(x * 3.1, y * 3.1, z * 3.1), y + amp * nz.n3(x * 2.7 + 9, y * 2.7, z * 2.7 - 4), z + amp * nz.n3(x * 2.9 - 7, y * 2.9 + 3, z * 2.9)];
  const col = (x, y, z) => (o.colour ? o.colour(x, y, z) : attr(x, y, z, band));
  const ref = [(x0 + x1) / 2, yb + 0.25, (z0 + z1) / 2];
  if (!o.noTop) m.surface(sx, sz, (i, j) => { const x = x0 + (x1 - x0) * i / sx, z = z0 + (z1 - z0) * j / sz; return disp(x, top(x, z), z); }, col, { ref: () => ref });
  const sideX = (xx) => m.surface(sz, 2, (i, j) => { const z = z0 + (z1 - z0) * i / sz, t = top(xx, z); return disp(xx, yb + (t - yb) * j / 2, z); }, col, { ref: () => ref });
  const sideZ = (zz) => m.surface(sx, 2, (i, j) => { const x = x0 + (x1 - x0) * i / sx, t = top(x, zz); return disp(x, yb + (t - yb) * j / 2, zz); }, col, { ref: () => ref });
  sideX(x0); sideX(x1); sideZ(z0); sideZ(z1);
}

/** fluted shaft: x, z axis, y0 base, h height, r radius; jag > 0 breaks the top; lean [dx, dz] shifts the top */
function shaft(m, kit, { x = 0, z = 0, y0, h, r, flutes = 12, sides = 36, jag = 0, lean = [0, 0], taper = 0.12 }) {
  const { nz, attr } = kit;
  return sweep(m, {
    path: (t) => [x + lean[0] * t * t, y0 + h * t, z + lean[1] * t * t], rings: Math.max(3, Math.round(h / 0.75)), sides, u0: [1, 0, 0], capH: jag ? 0.2 : 0.04,
    radius: (t, a, cx, cy, cz) => r * (1 - taper * t + 0.03 * Math.sin(t * 3.1)) * (1 - 0.05 * (0.5 + 0.5 * Math.cos(a * flutes))) * (1 + 0.06 * nz.n3(cx * 1.5 + Math.cos(a) * 1.2, cy * 1.2, cz * 1.5 + Math.sin(a) * 1.2)),
    lift: jag ? (t, a) => jag * smooth(0.9, 1, t) * (0.5 + 0.5 * nz.n3(Math.cos(a) * 2 + 3, 1.7, Math.sin(a) * 2)) : null,
    attr: (px, py, pz) => attr(px, py, pz, 2.2),
  });
}

/** column foot (plinth + torus) and head (echinus + abacus, optionally with volutes) */
function columnFoot(m, kit, x, z, y0, r) {
  box(m, kit, [x, y0 + 0.1, z], [1.3 * r, 0.22, 1.3 * r], { seg: [2, 1, 2] });
  sweep(m, { path: (t) => [x, y0 + 0.32 + 0.22 * t, z], rings: 2, sides: 30, u0: [1, 0, 0], capEnd: false, radius: (t) => r * (1.28 - 0.26 * t), attr: (px, py, pz) => kit.attr(px, py, pz) });
}
function columnHead(m, kit, x, z, y1, r, ionic) {
  sweep(m, { path: (t) => [x, y1 + 0.34 * t, z], rings: 3, sides: 30, u0: [1, 0, 0], capEnd: false, capStart: true, capH: 0.02, radius: (t) => r * (0.92 + 0.5 * Math.pow(t, 0.7)), attr: (px, py, pz) => kit.attr(px, py, pz) });
  box(m, kit, [x, y1 + 0.34 + 0.13, z], [1.52 * r, 0.13, 1.52 * r], { seg: [2, 1, 2] });
  if (ionic) for (const s of [-1, 1]) ellipsoid(m, [x + s * 1.35 * r, y1 + 0.3, z], [0.34 * r, 0.3 * r, 1.1 * r], 10, 6, { attr: (px, py, pz) => kit.attr(px, py, pz) });
}

const finish = (m, cols, h, facet = 0.3) => { const t = m.template({ facet }); t.cols = cols; t.h = h; return t; };
const lerpTable = (tab, t) => { for (let i = 1; i < tab.length; i++) if (t <= tab[i][0]) { const u = (t - tab[i - 1][0]) / (tab[i][0] - tab[i - 1][0]); return tab[i - 1][1] + (tab[i][1] - tab[i - 1][1]) * u; } return tab[tab.length - 1][1]; };

// ---- columns ---------------------------------------------------------------------------------------------------
/** kind 0: Doric-style full column with capital, 1: Ionic-style, 2: broken at about 60 %, 3: stump */
function column(seed, kind) {
  const kit = stoneKit(seed), m = new Mesh(), r = [0.55, 0.5, 0.55, 0.58][kind], h = [5.0, 4.5, 3.0, 1.0][kind], y0 = 0.58;
  columnFoot(m, kit, 0, 0, -0.5, r);
  shaft(m, kit, { y0: 0.05, h: h + 0.5, r, jag: kind >= 2 ? (kind === 2 ? 0.35 : 0.22) : 0, lean: kind === 2 ? [0.12, 0.05] : [0, 0] });
  if (kind < 2) columnHead(m, kit, 0, 0, y0 + h, r, kind === 1);
  const cols = [[0, 0.3, 0, r * 1.2]];
  for (let y = 1.1; y < h + 0.6; y += 1.3) cols.push([0, y, 0, r * 1.05]);
  if (kind < 2) cols.push([0, y0 + h + 0.35, 0, r * 1.4]);
  return finish(m, cols, kind < 2 ? y0 + h + 0.6 : h + 0.6);
}

/** a toppled column: 3-4 drums in a broken line, a capital rolled off to one side; lies along +x, resting on the ground (y = 0) */
function fallen(seed, kind) {
  const rng = mulberry32(seed), kit = stoneKit(seed, 1.2), { nz } = kit, m = new Mesh(), r = [0.55, 0.5, 0.58][kind], cols = [];
  let x = -3.4 + rng() * 0.4;
  const n = 3 + (kind === 1 ? 1 : 0);
  for (let i = 0; i < n; i++) {
    const L = 1.25 + rng() * 0.5, zs = (rng() - 0.5) * 0.7, yaw = (rng() - 0.5) * 0.3, tilt = (rng() - 0.5) * 0.1, rr = r * (1.04 - 0.03 * i);
    const cyw = Math.cos(yaw), syw = Math.sin(yaw);
    const sw = sweep(m, {
      path: (t) => [x + L * t * cyw, rr * 0.9 + 0.22 * Math.sin(tilt * 6) * t, zs + L * t * syw], rings: 3, sides: 24, u0: [0, 1, 0], capEnd: true, capStart: true, capH: 0.04,
      radius: (t, a, cx, cy, cz) => rr * (1 - 0.05 * (0.5 + 0.5 * Math.cos(a * 8))) * (1 + 0.07 * nz.n3(cx * 1.4, cy * 1.4 + Math.cos(a), cz * 1.4 + Math.sin(a))),
      attr: (px, py, pz) => kit.attr(px, py - 0.4, pz, 2.2),
    });
    cols.push([x + L * 0.5 * cyw, rr * 0.9, zs + L * 0.5 * syw, rr * 1.0]);
    x += L + 0.15 + rng() * 0.45;
  }
  // the capital, lying on its side at the end
  const from = m.nv;
  columnHead(m, kit, 0, 0, 0, r, kind === 1);
  const a = Math.PI / 2 + (rng() - 0.5) * 0.5, ca = Math.cos(a), sa = Math.sin(a), ox = x + 0.7, oz = (rng() - 0.5) * 0.9, yaw = rng() * 1.2;
  m.map(from, (p) => { const px = p[0], py = p[1] - 0.3, pz = p[2]; const qx = px, qy = py * ca - pz * sa, qz = py * sa + pz * ca; return [ox + qx * Math.cos(yaw) + qz * Math.sin(yaw), Math.max(-0.2, qy + r * 1.35), oz - qx * Math.sin(yaw) + qz * Math.cos(yaw)]; });
  cols.push([ox, r * 1.3, oz, r * 1.4]);
  // the foot it fell from, a short stump with its plinth, at the other end
  const sx0 = -3.4 - 1.4;
  columnFoot(m, kit, sx0, 0.4, -0.5, r);
  shaft(m, kit, { x: sx0, z: 0.4, y0: 0.05, h: 0.9 + rng() * 0.5, r, jag: 0.25 });
  cols.push([sx0, 0.5, 0.4, r * 1.2]);
  return finish(m, cols, 1.4);
}

/** a loose drum (lying) */
function drum(seed, k) {
  const kit = stoneKit(seed, 1.3), { nz } = kit, m = new Mesh(), r = [0.55, 0.5][k], L = [1.3, 0.9][k], tilt = k * 0.25;
  sweep(m, {
    path: (t) => [-L / 2 + L * t, r * 0.8 + tilt * (t - 0.5), 0], rings: 3, sides: 22, u0: [0, 1, 0], capEnd: true, capStart: true, capH: 0.04,
    radius: (t, a, cx, cy, cz) => r * (1 - 0.05 * (0.5 + 0.5 * Math.cos(a * 8))) * (1 + 0.08 * nz.n3(cx * 1.4, cy * 1.4 + Math.cos(a), cz * 1.4 + Math.sin(a))),
    attr: (px, py, pz) => kit.attr(px, py - 0.4, pz, 2.2),
  });
  return finish(m, [[0, r * 0.8, 0, r]], r * 1.7);
}

// ---- statues -----------------------------------------------------------------------------------------------------
/** figure sweep along a slightly swaying axis from the plinth top y0: prof = [[t, radius], ...] up to the neck; folds add drapery */
function figure(m, kit, y0, H, prof, o = {}) {
  const { nz, attr } = kit, { folds = 0.1, sc = 0.72, jag = 0 } = o;
  return sweep(m, {
    path: (t) => [0.04 * Math.sin(t * 3), y0 + H * t, 0], rings: 15, sides: 24, u0: [1, 0, 0], capH: 0.3,
    radius: (t, a, cx, cy, cz) => lerpTable(prof, t) * (1 + folds * Math.sin(a * 6 + t * 4) * (1 - t) + 0.05 * Math.sin(a * 11 - t * 7)) * (1 + 0.07 * nz.n3(cx * 1.6 + Math.cos(a) * 1.5, cy * 1.4, cz * 1.6 + Math.sin(a) * 1.5)),
    scale: () => [1, sc], lift: jag ? (t, a) => jag * smooth(0.93, 1, t) * nz.n3(Math.cos(a) * 3, 8, Math.sin(a) * 3) : null,
    attr: (px, py, pz) => attr(px, py, pz, 0),
  });
}
function plinth(m, kit, w, h) {
  box(m, kit, [0, -0.1, 0], [w * 1.3, 0.45, w * 1.3], { seg: [3, 1, 3], amp: 0.045 });
  box(m, kit, [0, 0.35 + h / 2, 0], [w, h / 2, w], { seg: [3, 3, 3], amp: 0.04, band: 1.6 });
  box(m, kit, [0, 0.35 + h + 0.1, 0], [w * 1.12, 0.1, w * 1.12], { seg: [3, 1, 3] });
}
const head = (m, kit, x, y, z, s) => {
  const at = (px, py, pz) => kit.attr(px, py, pz);
  ellipsoid(m, [x, y, z], [0.17 * s, 0.22 * s, 0.19 * s], 14, 9, { attr: at, disp: (dx, dy, dz) => 1 + 0.05 * kit.nz.n3(dx * 3 + x, dy * 3, dz * 3) });
  ellipsoid(m, [x, y + 0.1 * s, z - 0.02 * s], [0.19 * s, 0.14 * s, 0.2 * s], 12, 7, { attr: at, disp: (dx, dy, dz) => 1 + 0.07 * kit.nz.n3(dx * 4, dy * 4 + x, dz * 4) });
  ellipsoid(m, [x, y - 0.02 * s, z + 0.19 * s], [0.04 * s, 0.07 * s, 0.05 * s], 6, 4, { attr: at });
};

/** robed figure on a plinth with a vase on one arm: 0 headless with one arm gone, 1 head and a raised arm broken at the elbow, 2 leaning, both arms, heavy growth */
function statueRobed(seed, kind) {
  const kit = stoneKit(seed, [0.9, 1, 1.5][kind]), m = new Mesh(), at = (x, y, z) => kit.attr(x, y, z), Y = 1.1, H = 2.4;
  plinth(m, kit, 0.78, 0.7);
  const from = m.nv;
  figure(m, kit, Y, H, [[0, 0.62], [0.12, 0.58], [0.35, 0.44], [0.52, 0.3], [0.62, 0.34], [0.74, 0.4], [0.86, 0.3], [0.95, 0.14], [1, 0.12]], { folds: 0.11, jag: kind === 0 ? 0.12 : 0 });
  if (kind !== 0) head(m, kit, 0.04, Y + H + 0.2, 0.02, 1);
  limb(m, [0.34, Y + 1.95, 0.03], [0.52, Y + 1.5, 0.22], 0.1, 0.08, 8, 3, at); limb(m, [0.52, Y + 1.5, 0.22], [0.42, Y + 1.32, 0.5], 0.08, 0.07, 8, 3, at);
  ellipsoid(m, [0.42, Y + 1.15, 0.52], [0.15, 0.2, 0.15], 10, 6, { attr: at });
  if (kind === 1) { limb(m, [-0.34, Y + 2.0, 0], [-0.52, Y + 2.35, 0.18], 0.1, 0.08, 8, 3, at, { capEnd: false }); }
  else if (kind === 2) { limb(m, [-0.34, Y + 2.0, 0], [-0.5, Y + 2.4, 0.2], 0.1, 0.08, 8, 3, at); limb(m, [-0.5, Y + 2.4, 0.2], [-0.42, Y + 2.85, 0.36], 0.08, 0.06, 8, 3, at); }
  const lean = [0.05, -0.04, 0.13][kind];
  m.map(from, (p) => [p[0] + Math.max(0, p[1] - Y) * lean, p[1], p[2]]);
  const cols = [[0, 0.5, 0, 1.0], [0, Y + 0.45, 0, 0.58], [lean * 1.4, Y + 1.35, 0, 0.5], [lean * 2.2, Y + 2.1, 0, 0.42]];
  if (kind !== 0) cols.push([lean * 2.6 + 0.04, Y + H + 0.2, 0, 0.26]);
  return finish(m, cols, kind === 0 ? Y + H + 0.1 : Y + H + 0.5 + (kind === 2 ? 0.4 : 0));
}

/** sea-god: bare chest above a draped skirt, beard and crown, a trident in the raised right hand: 0 whole trident, 1 shaft snapped (the head lies on the plinth), 2 headless, arm and trident gone */
function statueGod(seed, kind) {
  const kit = stoneKit(seed, [1.1, 1, 1.4][kind]), m = new Mesh(), at = (x, y, z) => kit.attr(x, y, z), Y = 1.1, H = 2.55;
  plinth(m, kit, 0.85, 0.7);
  const from = m.nv;
  figure(m, kit, Y, H, [[0, 0.6], [0.14, 0.52], [0.38, 0.4], [0.5, 0.34], [0.62, 0.46], [0.76, 0.56], [0.86, 0.34], [0.95, 0.16], [1, 0.14]], { folds: 0.07, sc: 0.8, jag: kind === 2 ? 0.14 : 0 });
  if (kind !== 2) {
    head(m, kit, 0.04, Y + H + 0.24, 0.03, 1.12);
    limb(m, [0.04, Y + H + 0.02, 0.2], [0.05, Y + H - 0.35, 0.3], 0.13, 0.02, 7, 3, at);   // beard
    for (let i = 0; i < 5; i++) { const a = -0.9 + i * 0.45; limb(m, [0.04 + Math.sin(a) * 0.2, Y + H + 0.42, 0.03 + Math.cos(a) * 0.1 - 0.08], [0.04 + Math.sin(a) * 0.3, Y + H + 0.7, 0.03 + Math.cos(a) * 0.12 - 0.08], 0.035, 0.0, 5, 1, at); }   // crown
  }
  limb(m, [-0.55, Y + 2.05, 0.05], [-0.62, Y + 1.5, 0.2], 0.13, 0.1, 8, 3, at); limb(m, [-0.62, Y + 1.5, 0.2], [-0.5, Y + 1.15, 0.38], 0.1, 0.09, 8, 3, at);   // left arm down
  ellipsoid(m, [-0.38, Y + 1.0, 0.26], [0.34, 0.45, 0.2], 10, 6, { attr: at, disp: (dx, dy, dz) => 1 + 0.12 * kit.nz.n3(dx * 3, dy * 3, dz * 3) });   // cloth over the arm
  const lean = [0.04, -0.06, 0.09][kind];
  if (kind !== 2) {
    limb(m, [0.55, Y + 2.1, 0], [0.74, Y + 2.55, 0.15], 0.13, 0.1, 8, 3, at);
    const top = kind === 0 ? Y + 4.7 : Y + 3.4, sx = 0.78, sz = 0.2;
    limb(m, [sx, Y + 0.7, sz], [sx, top, sz], 0.05, 0.045, 7, 7, at, { capEnd: kind === 0 });
    if (kind === 0) {
      limb(m, [sx, top, sz], [sx, top + 0.62, sz], 0.045, 0.0, 6, 2, at);
      for (const s of [-1, 1]) { limb(m, [sx, top - 0.12, sz], [sx + s * 0.2, top - 0.05, sz], 0.035, 0.03, 5, 1, at, { capEnd: false }); limb(m, [sx + s * 0.2, top - 0.05, sz], [sx + s * 0.22, top + 0.5, sz], 0.035, 0.0, 6, 2, at); }
    } else {
      const a0 = m.nv, tx = 0.95, tz = 1.05;   // the trident head, fallen onto the plinth rim
      limb(m, [-0.6, 0, 0], [0.6, 0, 0], 0.04, 0.04, 6, 4, at); limb(m, [-0.5, 0, 0], [-0.5, 0, 0.55], 0.035, 0.0, 5, 2, at);
      limb(m, [0.6, 0, 0], [0.6, 0, 0.55], 0.035, 0.0, 5, 2, at); limb(m, [0.05, 0, 0], [0.05, 0, 0.7], 0.04, 0.0, 6, 2, at);
      m.map(a0, (p) => [p[0] * 0.8 + tx, p[1] + 0.1 + Y - 0.2, p[2] + tz]);
    }
  }
  m.map(from, (p) => (p[1] > Y - 0.2 && p[0] < 1.4 ? [p[0] + Math.max(0, p[1] - Y) * lean, p[1], p[2]] : p));
  const cols = [[0, 0.5, 0, 1.1], [0, Y + 0.5, 0, 0.6], [lean * 1.4, Y + 1.4, 0, 0.55], [lean * 2.2, Y + 2.1, 0, 0.5]];
  if (kind !== 2) { cols.push([lean * 2.6, Y + H + 0.25, 0, 0.3]); const top = kind === 0 ? Y + 4.7 : Y + 3.4; for (let y = Y + 1.2; y < top; y += 0.9) cols.push([0.78, y, 0.2, 0.12]); }
  return finish(m, cols, kind === 0 ? Y + 5.4 : kind === 1 ? Y + 4.1 : Y + H);
}

// ---- arches, steps, mosaics -----------------------------------------------------------------------------------------
/** kind 0: arch of voussoirs between two piers (one side broken), 1: gate with a cracked lintel; half buried; the opening runs along x, spans 4.6 m */
function arch(seed, kind) {
  const rng = mulberry32(seed), kit = stoneKit(seed, 1.1), m = new Mesh(), span = 4.6, a = span / 2, cols = [];
  for (const s of [-1, 1]) {
    box(m, kit, [s * a, 1.9, 0], [0.62, 2.9, 0.65], { seg: [3, 7, 3], band: 1.6, amp: 0.04 });
    box(m, kit, [s * a, 4.95, 0], [0.76, 0.16, 0.78], { seg: [2, 1, 2] });
    cols.push([s * a, 0.2, 0, 0.9], [s * a, 1.5, 0, 0.9], [s * a, 2.8, 0, 0.85]);
  }
  if (kind === 0) {
    const n = 9, cy = 5.1;
    for (let i = 0; i < n; i++) {
      const th = Math.PI * (1 - (i + 0.5) / n), missing = (i === 1 || i === 2) && rng() < 0.9, drop = i === 4 ? 0.22 : 0;
      if (missing) continue;
      box(m, kit, [a * Math.cos(th), cy + a * 0.82 * Math.sin(th) - drop, 0], [0.42, 0.42, 0.62], { seg: [1, 2, 2], rotZ: th - Math.PI / 2, band: 0 });
      if (i % 2 === 0) cols.push([a * Math.cos(th), cy + a * 0.82 * Math.sin(th) - drop, 0, 0.6]);
    }
    box(m, kit, [-a - 1.9, 0.1, 1.4], [0.8, 0.45, 0.5], { seg: [2, 1, 1], rotY: 0.5, rotZ: 0.2 });   // fallen voussoirs at the foot
    box(m, kit, [a + 1.5, 0.05, -1.2], [0.6, 0.4, 0.45], { seg: [1, 1, 1], rotY: -0.4, rotZ: -0.3 });
  } else {
    box(m, kit, [-a * 0.45, 5.5, 0], [a * 0.55 + 0.7, 0.42, 0.7], { seg: [4, 1, 2], rotZ: 0.03 });
    box(m, kit, [a * 0.75, 5.62, 0.1], [a * 0.28 + 0.2, 0.4, 0.68], { seg: [2, 1, 2], rotZ: -0.18, rotY: 0.1 });
    box(m, kit, [a * 0.5, 0.3, 1.6], [1.0, 0.45, 0.6], { seg: [2, 1, 1], rotY: 0.6, rotZ: 0.1 });
    for (const x of [-a * 0.7, 0, a * 0.7]) cols.push([x, 5.5, 0, 0.62]);
  }
  return finish(m, cols, 7.5);
}

/** a broad flight of steps, half sunk into the sand (rises along +z); kind 1 is the longer, more broken one */
function steps(seed, kind) {
  const rng = mulberry32(seed), kit = stoneKit(seed, 1.2), m = new Mesh(), n = kind === 0 ? 5 : 7, w = kind === 0 ? 3.4 : 4.4, cols = [];
  for (let i = 0; i < n; i++) {
    const x0 = -w + i * 0.12 + (i > 3 && rng() < 0.5 ? rng() * 1.2 : 0), x1 = w - i * 0.12 - (i > 2 && rng() < 0.5 ? rng() * 1.6 : 0), z0 = i * 0.95, z1 = z0 + 1.0, hy = -0.5 + (i + 1) * 0.3 - (kind === 1 ? i * 0.025 : 0);
    hbox(m, kit, x0, x1, z0, z1, -0.9, (x, z) => hy + 0.05 * kit.nz.n3(x * 1.4, 1, z * 1.4), 6, 2, { amp: 0.05, band: 1.0 });
    cols.push([(x0 + x1) / 2, hy - 0.2, (z0 + z1) / 2, Math.min((x1 - x0) * 0.3, 1.0) + 0.3]);
    if (x1 - x0 > 4) { cols.push([x0 + (x1 - x0) * 0.2, hy - 0.2, (z0 + z1) / 2, 0.8], [x0 + (x1 - x0) * 0.8, hy - 0.2, (z0 + z1) / 2, 0.8]); }
  }
  const z0 = n * 0.95;
  hbox(m, kit, -w + 0.4, w - 0.7, z0, z0 + 2.6, -0.9, (x, z) => -0.5 + n * 0.3 + 0.05 * kit.nz.n3(x * 1.4, 2, z * 1.4), 6, 3, { amp: 0.05 });
  cols.push([-w * 0.5, -0.2 + n * 0.3 - 0.3, z0 + 1.3, 1.1], [w * 0.4, -0.2 + n * 0.3 - 0.3, z0 + 1.3, 1.1]);
  box(m, kit, [w * 0.9, 0.15, -1.1], [0.9, 0.5, 0.6], { seg: [2, 1, 1], rotY: 0.4, rotZ: 0.15 });   // a fallen block
  return finish(m, cols, n * 0.3 + 0.1);
}

/** floor mosaic slab: a tiled field in ochre, terracotta, cream, slate blue and black with a border and a motif (0 rings, 1 fish, 2 waves); sand has crept over part of it */
function mosaic(seed, kind) {
  const rng = mulberry32(seed), kit = stoneKit(seed, 0.8), { nz } = kit, m = new Mesh(), W = 1.75, N = 18, off = rng() * 30;
  const tile = (u, v) => {   // u, v in [-1, 1]
    const r = Math.hypot(u, v), edge = Math.max(Math.abs(u), Math.abs(v));
    if (edge > 0.9) return Math.floor((u + v) * 5) % 2 ? 4 : 2;                        // border: black and cream chequer
    if (edge > 0.8) return 0;                                                            // ochre band
    if (kind === 0) { const k = Math.floor(r * 4.2); return [2, 3, 1, 4, 3][k % 5]; }
    if (kind === 1) {
      const fx = u * 1.25, fy = v * 1.9, body = fx * fx / 0.55 + fy * fy / 0.16 < 1, tail = fx > 0.55 && Math.abs(fy) < (fx - 0.45) * 0.9 && fx < 0.95, eye = Math.hypot(fx + 0.5, fy - 0.1) < 0.09;
      return eye ? 4 : body ? ((Math.floor(u * 5) + Math.floor(v * 5)) % 2 ? 0 : 1) : tail ? 1 : 3;
    }
    return [3, 2, 3, 0][Math.floor(((v * 3 + Math.sin(u * 5.5) * 0.5) * 2.2 + 8) % 4)];
  };
  const sand = (x, z) => smooth(0.15, 0.55, nz.n3(x * 0.9 + off, 0.3, z * 0.9 - off) + 0.25 * (Math.abs(x) + Math.abs(z)) / W);
  const T = (x, z) => 0.16 - 0.12 * sand(x, z) + 0.02 * nz.n3(x * 7, 1.2, z * 7);
  const col = (x, y, z) => {
    const t = TILES[tile(x / W, z / W)], k = sand(x, z), w = 0.9 + 0.2 * nz.n3(x * 11, 2, z * 11);
    let c = mul(mix(t, [t[0] * 0.8 + 0.1, t[1] * 0.8 + 0.1, t[2] * 0.8 + 0.1], 0.5), w * 0.8);
    c = mix(c, SAND, k * 0.85);
    return mix(c, ALGAE, smooth(0.3, 0.7, nz.n3(x * 1.1 - off, 3, z * 1.1)) * 0.3);
  };
  hbox(m, kit, -W, W, -W, W, -0.4, T, N, N, { amp: 0.01, colour: col, noTop: true });
  // the tiles: every cell is its own quad with one flat colour (the colour of its centre), so the pattern stays crisp
  const ref = [0, -0.2, 0];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const xa = -W + 2 * W * i / N, xb = -W + 2 * W * (i + 1) / N, za = -W + 2 * W * j / N, zb = -W + 2 * W * (j + 1) / N, c = col((xa + xb) / 2, 0, (za + zb) / 2);
    const v = (x, z) => m.v(x, T(x, z), z, c, ref);
    m.quad(v(xa, za), v(xa, zb), v(xb, zb), v(xb, za));
  }
  return finish(m, [[0, 0.1, 0, 0.4]], 0.3, 0.1);
}

// ---- walls, towers, rubble, altar ----------------------------------------------------------------------------------
/** wall segment, 4 m long (x from -2 to 2), 0.7 m thick, broken skyline; kind 0 low, 1 medium with a gap, 2 tall; scale x for longer runs */
function wall(seed, kind) {
  const rng = mulberry32(seed), kit = stoneKit(seed, 1), { nz } = kit, off = rng() * 20;
  const base = [1.0, 2.0, 3.0][kind], m = new Mesh();
  const top = (x) => {
    let h = base * (0.75 + 0.35 * nz.n2(x * 0.7 + off, 1.3)) + 0.35 * Math.max(0, nz.n2(x * 2.2 + off, 4)) - 0.25;
    if (kind === 1) h *= 0.35 + 0.65 * smooth(0.2, 0.9, Math.abs(x - 0.3));      // a gap, like a collapsed doorway
    return Math.max(0.55, h);
  };
  hbox(m, kit, -2, 2, -0.35, 0.35, -0.5, (x) => top(x), 10, 1, { amp: 0.05, band: 2.2 });
  return finish(m, [], base + 0.3);
}

/** round tower stump: kind 0 low (4 m), 1 tall (8 m), 2 squat and wide (3 m); jagged top, courses of stone, a few dark arrow slits */
function tower(seed, kind) {
  const rng = mulberry32(seed), kit = stoneKit(seed, 1.1), { nz } = kit, m = new Mesh(), H = [4.2, 8, 3][kind], R = [2.3, 2.5, 3.1][kind], cols = [];
  const slits = [rng() * 6.28, rng() * 6.28 + 2, rng() * 6.28 + 4];
  sweep(m, {
    path: (t) => [0, -0.6 + (H + 0.6) * t, 0], rings: Math.round(H * 1.4), sides: 26, u0: [1, 0, 0], capH: 0.2,
    radius: (t, a, cx, cy, cz) => R * (1.12 - 0.16 * t + 0.1 * Math.exp(-t * 14)) * (1 + 0.05 * nz.n3(cx * 0.9 + Math.cos(a) * 1.3, cy * 0.8, cz * 0.9 + Math.sin(a) * 1.3)),
    lift: (t, a) => smooth(0.9, 1, t) * 0.7 * nz.n3(Math.cos(a) * 1.8 + 5, 6, Math.sin(a) * 1.8),
    attr: (x, y, z, t, a) => {
      let c = kit.attr(x, y, z, 2.0);
      for (const s of slits) if (Math.abs(((a - s + Math.PI) % TAU + TAU) % TAU - Math.PI) < 0.07 && y > 1.5 && y < H - 0.8 && (y * 2) % 1 < 0.7) c = mul(c, 0.22);
      return c;
    },
  });
  for (let y = 0.3; y < H; y += 1.6) cols.push([0, y, 0, R * 0.95]);
  cols.push([0, H - 0.2, 0, R * 0.9]);
  return finish(m, cols, H + 0.3);
}

/** a heap of fallen blocks */
function rubble(seed, kind) {
  const rng = mulberry32(seed), kit = stoneKit(seed, 1.3), m = new Mesh(), n = [5, 7, 4][kind], cols = [];
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, d = rng() * (0.5 + kind * 0.35), s = 0.22 + rng() * 0.3, x = Math.cos(a) * d, z = Math.sin(a) * d, y = s * 0.45 + (i > n * 0.6 ? 0.25 : 0);
    box(m, kit, [x, y, z], [s * (0.8 + rng() * 0.8), s * 0.7, s * (0.7 + rng() * 0.8)], { seg: [1, 1, 1], rotY: rng() * 3, rotZ: (rng() - 0.5) * 0.7, amp: 0.03 });
    if (s > 0.35) cols.push([x, y, z, s * 1.0]);
  }
  return finish(m, cols, 0.9);
}

/** a stone slab (paving / threshold), 3 m square */
function flag(seed, kind) {
  const kit = stoneKit(seed, 1.4), m = new Mesh(), t = kind === 0 ? 0.05 : 0.15;
  hbox(m, kit, -1.5, 1.5, -1.5, 1.5, -0.4, (x, z) => 0.16 + t * kit.nz.n3(x * 1.2, 5, z * 1.2) - 0.08 * Math.max(Math.abs(x), Math.abs(z)) / 1.5, 6, 6, { amp: 0.03, band: 0 });
  return finish(m, [], 0.3);
}

/** altar block on two steps with a bowl (0), a small broken statue (1) or nothing but a cracked top (2) */
function altar(seed, kind) {
  const rng = mulberry32(seed), kit = stoneKit(seed, 1.2), m = new Mesh(), at = (x, y, z) => kit.attr(x, y, z), cols = [[0, 0.3, 0, 1.6], [0, 1.2, 0, 1.0]];
  hbox(m, kit, -2.4, 2.4, -2.4, 2.4, -0.7, (x, z) => 0.35 + 0.04 * kit.nz.n3(x, 1, z), 6, 6, { band: 2.0 });
  hbox(m, kit, -1.6, 1.6, -1.6, 1.6, -0.7, (x, z) => 0.8 + 0.04 * kit.nz.n3(x, 2, z), 4, 4, { band: 2.0 });
  box(m, kit, [0, 1.35, 0], [0.8, 0.55, 0.62], { seg: [3, 2, 2], band: 1.5, amp: 0.04, rotY: 0.05 });
  box(m, kit, [0, 1.95, 0], [0.9, 0.08, 0.7], { seg: [2, 1, 2] });
  if (kind === 0) ellipsoid(m, [0, 2.25, 0], [0.4, 0.28, 0.4], 14, 7, { attr: at, yMin: 2.05 });
  else if (kind === 1) { sweep(m, { path: (t) => [0, 2.0 + 0.8 * t, 0], rings: 6, sides: 14, u0: [1, 0, 0], radius: (t) => 0.2 * (1 - 0.3 * t) + 0.05 * Math.sin(t * 9), attr: (x, y, z) => at(x, y, z), lift: (t, a) => smooth(0.8, 1, t) * 0.08 * Math.sin(a * 3) }); }
  for (const [x, z] of [[-2.9, -2.9], [2.9, 2.9]]) { shaft(m, kit, { x, z, y0: -0.4, h: 1.2 + rng() * 0.8, r: 0.38, jag: 0.15, sides: 18, flutes: 6 }); cols.push([x, 0.5, z, 0.45]); }
  return finish(m, cols, 2.3);
}

/** the plinth of a colossus: three tiers, 6 x 6 m */
function bigPlinth(seed) {
  const kit = stoneKit(seed, 0.9), m = new Mesh();
  hbox(m, kit, -3.2, 3.2, -3.2, 3.2, -0.8, (x, z) => 0.35 + 0.04 * kit.nz.n3(x * 0.7, 1, z * 0.7), 8, 8, { band: 2.0 });
  hbox(m, kit, -2.5, 2.5, -2.5, 2.5, 0.1, (x, z) => 0.8 + 0.04 * kit.nz.n3(x * 0.7, 2, z * 0.7), 6, 6, { band: 2.0 });
  box(m, kit, [0, 1.65, 0], [1.95, 0.85, 1.95], { seg: [4, 3, 4], band: 1.6, amp: 0.05 });
  return finish(m, [[0, 0.2, 0, 3.2], [-2.2, 0.3, -2.2, 1.3], [2.2, 0.3, 2.2, 1.3], [2.2, 0.3, -2.2, 1.3], [-2.2, 0.3, 2.2, 1.3], [0, 1.4, 0, 2.4]], 2.5);
}

/** template builders by group (each returns an array of templates); built lazily and cached by landmarks-ruins.js */
export const RUIN_BUILDERS = {
  col: (seed) => [0, 1, 2, 3].map((k) => column(seed * 31 + 17 + k * 7, k)),
  fallen: (seed) => [0, 1, 2].map((k) => fallen(seed * 31 + 34 + k * 7, k)),
  drum: (seed) => [0, 1].map((k) => drum(seed * 31 + 51 + k * 7, k)),
  statue: (seed) => [statueRobed(seed * 31 + 68, 0), statueRobed(seed * 31 + 75, 1), statueRobed(seed * 31 + 82, 2), statueGod(seed * 31 + 85, 0), statueGod(seed * 31 + 92, 1), statueGod(seed * 31 + 99, 2)],
  arch: (seed) => [0, 1].map((k) => arch(seed * 31 + 102 + k * 7, k)),
  steps: (seed) => [0, 1].map((k) => steps(seed * 31 + 119 + k * 7, k)),
  mosaic: (seed) => [0, 1, 2].map((k) => mosaic(seed * 31 + 136 + k * 7, k)),
  wall: (seed) => [0, 1, 2].map((k) => wall(seed * 31 + 153 + k * 7, k)),
  tower: (seed) => [0, 1, 2].map((k) => tower(seed * 31 + 170 + k * 7, k)),
  rubble: (seed) => [0, 1, 2].map((k) => rubble(seed * 31 + 187 + k * 7, k)),
  flag: (seed) => [0, 1].map((k) => flag(seed * 31 + 204 + k * 7, k)),
  altar: (seed) => [0, 1, 2].map((k) => altar(seed * 31 + 221 + k * 7, k)),
  plinth: (seed) => [bigPlinth(seed * 31 + 238)],
};
