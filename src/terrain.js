import * as THREE from 'three';
import { mulberry32, hash2 } from './noise.js';
import { buildPlumes } from './plumes.js';
import { decorLandmarks } from './landmarks.js';
import { FLORA_SIZE, coralKind, weedKind, fitCollider } from './templates.js';
import { registerSetting } from './settings.js';
import { bump } from './hull.js';
import { wrapIdx, WORLD_P } from './world-size.js';
import { climateAt } from './climate.js';
import { coralK, coldK, coralKeep, coldTint } from './climate-decor.js';

/** debug setting 'world.flora': multiplier of the background coral / seaweed patch sizes (x1 = unchanged; features/debug.js rebuilds the chunks) */
let FLORA_K = 1;
registerSetting({ id: 'world.flora', group: 'World', label: 'Flora density: coral and seaweed patches (x)', type: 'number', min: 0, max: 3, step: 0.1, value: 1, apply: (v) => { FLORA_K = v; } });

export const CS = 64;           // chunk size (world units)
const RES = 40;                  // cells per side
const STEP = CS / RES;
export const RADIUS = 2;                // chunks loaded around the sub (5x5)
const WCH = WORLD_P / CS;      // chunks around the world (1248)

const _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _sc = new THREE.Vector3(), _n = new THREE.Vector3(), _yq = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

export const CORAL_TINTS = [
  [0xff5d8f, 0xff9ab8], [0xff8a3d, 0xffc46b], [0xb06bff, 0xe0a8ff], [0xffd23f, 0xfff0a0],
  [0x2fd6c9, 0x9ff5ee], [0xe8403a, 0xff8f7a], [0xf2ecdf, 0xffffff], [0x5b7bff, 0xa7b8ff],
];
export const WEED_TINTS = [0x3f8f3a, 0x6fae3c, 0x88a63a, 0x2f7d55, 0xa8803a, 0x8e3a4a, 0x6a4a9a];
export const KELP_TINTS = [0x9a8a2a, 0x7c8f30, 0xb09030, 0x6e7a2a];

/** Growable triangle-soup accumulator for a chunk's decor: position, normal, colour, sway amplitude, glow. */
export class Out {
  constructor(cap = 1 << 13) { this.n = 0; this.cap = 0; this.maxY = Infinity; this.far = false; this._alloc(cap); }   // maxY: decor above it is not placed (reef flora must stay out of islands' dry land)
  /** empty it for the next chunk; the buffers (grown to the biggest chunk so far) are kept */
  reset(far) { this.n = 0; this.maxY = Infinity; this.far = far; return this; }
  _alloc(cap) {
    const keep = this.n, o = this;
    const f = (old, k) => { const a = new Float32Array(cap * k); if (old) a.set(old.subarray(0, keep * k)); return a; };
    this.pos = f(o.pos, 3); this.nor = f(o.nor, 3); this.col = f(o.col, 3); this.sway = f(o.sway, 1); this.glow = f(o.glow, 1); this.cap = cap;
  }
  reserve(extra) { if (this.n + extra > this.cap) this._alloc(Math.max(this.cap * 2, this.n + extra)); }
  /** one vertex (triangle soup: call three times per triangle) */
  v(x, y, z, nx, ny, nz, r, g, b, sw = 0, gl = 0) {
    this.reserve(1);
    const i = this.n++, i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.nor[i3] = nx; this.nor[i3 + 1] = ny; this.nor[i3 + 2] = nz;
    this.col[i3] = r; this.col[i3 + 1] = g; this.col[i3 + 2] = b; this.sway[i] = sw; this.glow[i] = gl;
  }
  _emit(tpl, e, tr, tg, tb, swayK) {
    const N = tpl.count; this.reserve(N);
    // the hottest loop of a chunk build (hundreds of thousands of vertices): everything in locals, one sqrt per normal (Math.hypot is several times slower)
    const tp = tpl.pos, tn = tpl.nor, tc = tpl.col, ts = tpl.sway, gl = tpl.glow, P = this.pos, Q = this.nor, C = this.col, S = this.sway, G = this.glow, base = this.n;
    const e0 = e[0], e1 = e[1], e2 = e[2], e4 = e[4], e5 = e[5], e6 = e[6], e8 = e[8], e9 = e[9], e10 = e[10], e12 = e[12], e13 = e[13], e14 = e[14];
    for (let i = 0, i3 = 0, o = base * 3; i < N; i++, i3 += 3, o += 3) {
      const px = tp[i3], py = tp[i3 + 1], pz = tp[i3 + 2];
      P[o] = e0 * px + e4 * py + e8 * pz + e12; P[o + 1] = e1 * px + e5 * py + e9 * pz + e13; P[o + 2] = e2 * px + e6 * py + e10 * pz + e14;
      const nx = tn[i3], ny = tn[i3 + 1], nz = tn[i3 + 2];
      const ax = e0 * nx + e4 * ny + e8 * nz, ay = e1 * nx + e5 * ny + e9 * nz, az = e2 * nx + e6 * ny + e10 * nz;
      const l = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
      Q[o] = ax / l; Q[o + 1] = ay / l; Q[o + 2] = az / l;
      C[o] = tc[i3] * tr; C[o + 1] = tc[i3 + 1] * tg; C[o + 2] = tc[i3 + 2] * tb;
      S[base + i] = ts[i] * swayK; G[base + i] = gl ? gl[i] : 0;
    }
    this.n = base + N;
  }
  place(tpl, x, y, z, yaw, sx, sy, sz, nrm, tilt, tint, swayScale = 1, shade = 1) {
    if (y > this.maxY || (this.far && tpl.small)) return;   // far chunks (deep in the fog) skip the small reef flora; placement, colliders and flora records are unchanged
    _n.set(nrm[0], nrm[1], nrm[2]);
    _q.setFromUnitVectors(UP, _n.lerp(UP, 1 - tilt).normalize());
    _yq.setFromAxisAngle(UP, yaw);
    _q.multiply(_yq);
    _m.compose(_p.set(x, y, z), _q, _sc.set(sx, sy, sz));
    this._emit(tpl, _m.elements, (tint ? tint.r : 1) * shade, (tint ? tint.g : 1) * shade, (tint ? tint.b : 1) * shade, swayScale * sy);
  }
  /** place with an arbitrary matrix (assemblies: wrecks, arches, caves) */
  placeM(tpl, m, tint, shade = 1, swayScale = 1) {
    this._emit(tpl, m.elements, (tint ? tint.r : 1) * shade, (tint ? tint.g : 1) * shade, (tint ? tint.b : 1) * shade, swayScale);
  }
  /** a geometry holding copies of the first n vertices (the accumulator is reused), in coordinates relative to (ox, oz): the mesh is placed at that origin (its matrix is double precision), so far from the world origin (after many laps) float32 vertex positions stay small and the seabed does not shimmer; its bounding sphere is grown by `pad` (m) */
  geometry(ox = 0, oz = 0, pad = 0) {
    const g = new THREE.BufferGeometry(), n = this.n, p = this.pos.slice(0, n * 3);
    if (ox !== 0 || oz !== 0) for (let i = 0; i < n * 3; i += 3) { p[i] -= ox; p[i + 2] -= oz; }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, n * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, n * 3), 3));
    g.setAttribute('aSway', new THREE.BufferAttribute(this.sway.slice(0, n), 1));
    g.setAttribute('aGlow', new THREE.BufferAttribute(this.glow.slice(0, n), 1));
    g.boundingSphere = sphereOf(p, n, pad);
    return g;
  }
}

/** the bounding sphere three.js computes (centre of the box, radius to the farthest vertex), in two flat passes over the array instead of its per-vertex Vector3 calls */
function sphereOf(pos, n, pad) {
  if (!n) return new THREE.Sphere(new THREE.Vector3(), pad);
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0, k = 0; i < n; i++, k += 3) {
    const x = pos[k], y = pos[k + 1], z = pos[k + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2; let r2 = 0;
  for (let k = 0; k < n * 3; k += 3) { const dx = pos[k] - cx, dy = pos[k + 1] - cy, dz = pos[k + 2] - cz, d = dx * dx + dy * dy + dz * dz; if (d > r2) r2 = d; }
  return new THREE.Sphere(new THREE.Vector3(cx, cy, cz), Math.sqrt(r2) + pad);
}

/** the one decor accumulator: chunks are built one at a time, so its buffers are reused instead of growing a fresh set (and the garbage) per chunk */
const OUT = new Out(1 << 18);

const tint = (hex, j = 0) => new THREE.Color(hex).multiplyScalar(1 + j); // jittered Color; reuse not possible because jitter is random

function buildDecor(cx, cz, field, T, seed, far = false) {
  const wcx = wrapIdx(cx, WCH), wcz = wrapIdx(cz, WCH);   // the world is periodic: a chunk one lap away is made from the same numbers
  const rng = mulberry32(hash2(wcx, wcz, seed));
  const out = OUT.reset(far); const colliders = [], corals = [], weeds = [], emitters = [], heat = [], flora = [];
  /** record a plant for the Encyclopedia: kind index (templates.js FLORA), position, instance scale */
  const addFlora = (k, x, y, z, s) => flora.push(x, y, z, FLORA_SIZE[k] * s, k);
  const x0 = cx * CS, z0 = cz * CS;
  const nrm = [0, 1, 0];
  const R = (a, b) => a + rng() * (b - a);
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const ground = (x, z) => { field.normalAt(x, z, nrm); return field.heightAt(x, z); };

  // --- rocks ---
  const rockTint = new THREE.Color();
  for (let i = 0; i < 70; i++) {
    const x = x0 + rng() * CS, z = z0 + rng() * CS;
    const rm = field.rockAt(x, z);
    if (rng() > (0.03 + rm * 0.45) * (1 + 0.3 * coldK(x, z)) || field.clearAt(x, z)) continue;   // up to 30% more boulders in cold water
    let s = 0.7 + rng() * rng() * 3.2 + (rng() < 0.05 + rm * 0.12 ? R(3, 9) : 0);
    const y = ground(x, z);
    if (y > -1.5) { const it = field.places.islandAt(x, z)?.type; if (it === 'cay' || it === 'mangrove') continue; }   // a cay is sand and palms, a mangrove coast mud and roots: not boulders
    const jit = R(-0.12, 0.12);
    rockTint.setRGB(1 + jit, 1 + jit * 0.6, 1 + jit * 0.2);
    const tpl = pick(T.rocks), yaw = rng() * 6.28, sy = s * R(0.8, 1.2), sz = s * R(0.8, 1.2);   // (the random stream in its old order)
    out.place(tpl, x, y - s * 0.22, z, yaw, s, sy, sz, nrm, 0.3, rockTint);
    if (s >= 1.2) fitCollider(colliders, 1, tpl, x, y - s * 0.22, z, y, s, sy, sz);
    const pn = s > 2 ? 2 + Math.floor(rng() * 4) : Math.floor(rng() * 3);
    for (let k = 0; k < pn; k++) {
      const a = rng() * 6.28, d = s * R(0.9, 1.8), ps = s * R(0.15, 0.4) + 0.2;
      const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, py = ground(px, pz);
      out.place(pick(T.pebbles), px, py - ps * 0.2, pz, rng() * 6.28, ps, ps * 0.8, ps, nrm, 0.5, rockTint);
    }
  }

  // islands: flora and reef decor grows under the waterline only (records of what was skipped are dropped at the end)
  const isles = field.places.near(x0 + CS * 0.5, z0 + CS * 0.5).isles.length > 0;
  if (isles) out.maxY = -0.6;
  // --- coral patches ---
  let coralCount = 0, weedCount = 0;
  for (let k = 0; k < 6; k++) {
    const px = x0 + rng() * CS, pz = z0 + rng() * CS;
    const reef = field.reefBase(px, pz);   // big reefs bring their own, denser coral (landmarks.js)
    if (reef < 0.2 || rng() > reef + 0.1 || field.clearAt(px, pz) || field.meadowAt(px, pz) > 0.2 || field.places.islandAt(px, pz)?.type === 'mangrove') continue;   // a seagrass meadow is sand and blades: no coral (nor on a mangrove flat: mud and roots)
    const pr = R(3, 8), n = Math.min(Math.floor(R(8, 22) * pr / 6 * FLORA_K), Math.max(0, 70 * FLORA_K - coralCount)); coralCount += n;
    const pal = [pick(CORAL_TINTS), pick(CORAL_TINTS)], ck = coralK(px, pz);   // corals thrive warm only (climate-decor.js): a dropped coral is drawn, not placed
    const weights = [R(0, 3), R(0, 2), R(0, 1.2), R(0, 1.5), R(0, 2), R(0, 1.2)];
    const wsum = weights.reduce((a, b) => a + b, 0.0001);
    for (let i = 0; i < n; i++) {
      const a = rng() * 6.28, d = pr * Math.sqrt(rng());
      const x = px + Math.cos(a) * d, z = pz + Math.sin(a) * d, live = coralKeep(ck, x, z);
      let r = rng() * wsum, ki = 0; while (ki < 5 && r > weights[ki]) { r -= weights[ki]; ki++; }
      const tp = pick(pal), k = coralKind(ki, CORAL_TINTS.indexOf(tp));
      const col = tint(rng() < 0.75 ? tp[0] : tp[1], R(-0.1, 0.1));
      const y = live ? ground(x, z) : 0;
      const s = R(0.7, 1.9) * (ki === 5 ? 0.8 : 1);
      const tpl = pick(T.flora[k]), yaw = rng() * 6.28, sy = s * R(0.8, 1.3);
      if (!live) continue;
      out.place(tpl, x, y, z, yaw, s, sy, s, nrm, 0.35, col);
      corals.push(x, y + s * 0.5, z); addFlora(k, x, y, z, s);
      if (ki === 1) { if (y <= out.maxY) fitCollider(colliders, 0.6, tpl, x, y, z, y, s, sy, s); } else if (ki === 2 && s > 1.4) colliders.push(x, y + s * 0.7, z, s * 1.2, 0.6);   // (a brain / star coral dome is fitted; a table plate keeps its sphere: it hangs at the height of a hull, the dome above it is the price of reaching its rim)
    }
  }

  // --- seaweed patches ---
  for (let k = 0; k < 5; k++) {
    const px = x0 + rng() * CS, pz = z0 + rng() * CS;
    const weed = field.weedAt(px, pz);
    if (weed < 0.2 || rng() > weed + 0.1 || field.clearAt(px, pz) || field.meadowAt(px, pz) > 0.2 || field.places.islandAt(px, pz)?.type === 'mangrove') continue;   // a meadow grows its own lawn (landmarks.js meadow), a mangrove flat its own seagrass
    const gy = field.heightAt(px, pz);
    const kind = gy < -38 && rng() < 0.55 ? 'kelp' : (rng() < 0.65 ? 'grass' : 'tall');
    const pr = R(2.5, 5.5), n = Math.min(Math.floor(R(10, 30) * pr / 4 * FLORA_K), Math.max(0, 110 * FLORA_K - weedCount)); weedCount += n;
    const baseTint = kind === 'kelp' ? pick(KELP_TINTS) : pick(WEED_TINTS), fk = weedKind(kind, WEED_TINTS.indexOf(baseTint)), cold = coldK(px, pz);   // cold water: kelp-brown weed
    for (let i = 0; i < n; i++) {
      const a = rng() * 6.28, d = pr * Math.sqrt(rng());
      const x = px + Math.cos(a) * d, z = pz + Math.sin(a) * d;
      const y = ground(x, z);
      const col = coldTint(tint(baseTint, R(-0.15, 0.15)), cold);
      const tpl = pick(T.flora[fk]);
      const s = R(0.75, 1.3);
      out.place(tpl, x, y - 0.05, z, rng() * 6.28, s, s * R(0.8, 1.2), s, nrm, 0.1, col);
      weeds.push(x, y, z, (kind === 'kelp' ? 10 : kind === 'tall' ? 4 : 2) * s); addFlora(fk, x, y, z, s);
    }
  }
  out.maxY = Infinity;

  // --- landmarks: big reefs, vents, lava, volcanoes, caves, arches, wrecks, gardens ---
  decorLandmarks({ cx: wcx, cz: wcz, x0, z0, CS, field, T, seed, out, colliders, corals, weeds, flora, addFlora, emitters, heat, ground, nrm, tint, CORAL_TINTS, WEED_TINTS, KELP_TINTS });

  if (isles) {
    const keep = (a, k, test) => { const r = []; for (let i = 0; i < a.length; i += k) if (test(a, i)) for (let j = 0; j < k; j++) r.push(a[j + i]); return r; };
    const wet = (a, i) => !(a[i + 1] > -0.6);
    corals.splice(0, corals.length, ...keep(corals, 3, wet)); weeds.splice(0, weeds.length, ...keep(weeds, 4, wet)); flora.splice(0, flora.length, ...keep(flora, 5, wet));
    colliders.splice(0, colliders.length, ...keep(colliders, 5, (a, i) => !(a[i + 4] === 0.6 && a[i + 1] > -0.2)));
  }

  const g = out.geometry(x0, z0, 6);   // bounding sphere + 6 m: sway + patch spill
  return { geometry: g, colliders, corals: new Float32Array(corals), weeds: new Float32Array(weeds), flora: new Float32Array(flora), emitters, heat: new Float32Array(heat), plumeRng: rng };
}

const SAND = new THREE.Color(0xe3cf9a), DEEP = new THREE.Color(0x6b7378), ROCK = new THREE.Color(0x7d7872), REEFSAND = new THREE.Color(0xcdc196), PALE = new THREE.Color(0xd3cdbf);   // PALE: the grey-beige sand and gravel of the cold seas
const _c = new THREE.Color();
const _s = { k: 0, r: 0, g: 0, b: 0, glow: 0, isl: 0 };

// ---- land (islands, see biomes-islands.js): dry sand, grass, ash and rock above the waterline; the wet band and the grain are in the material (materials.js) ----
const L_ROCK = [0.47, 0.43, 0.38], L_ROCK_D = [0.3, 0.28, 0.26], L_GRASS = [0.3, 0.46, 0.17], L_LIME = [0.82, 0.8, 0.72], L_SHINGLE = [0.6, 0.56, 0.48];
const L_BLACK = [0.1, 0.095, 0.1], L_ASH = [0.27, 0.245, 0.22], L_ASH2 = [0.37, 0.32, 0.27], L_LAVA = [0.17, 0.155, 0.15], L_GREEN = [0.28, 0.4, 0.15];
const L_SCORIA = [0.36, 0.2, 0.14];
const L_SAND = [0.94, 0.88, 0.7], L_SAND2 = [0.84, 0.78, 0.6], L_SCRUB = [0.4, 0.52, 0.22];
const L_MUD = [0.27, 0.22, 0.15], L_MUD_DRY = [0.42, 0.36, 0.26], L_ALGAE = [0.3, 0.38, 0.17], L_LEAF = [0.2, 0.2, 0.1];   // mangrove banks: wet silt, dried crust, green algal mat, leaf litter
const sst = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lmix = (c, a, t) => { c.r += (a[0] - c.r) * t; c.g += (a[1] - c.g) * t; c.b += (a[2] - c.b) * t; };
/** colour of the ground of island kind `isl` (1 islet, 2 volcanic island, 3 cay) at height h above the waterline and surface normal y `ny`, blended in over the first 0.6 m above the water */
function landShade(c, isl, h, ny, x, z, field) {
  const nn = field.grain(x, z, 0.11, 5, 0), n2 = field.grain(x, z, 0.5, -3, 8), ls = sst(-0.5, 0.25, h), lc = _lc.copy(c);
  if (isl === 1) {
    lmix(lc, nn > 0 ? L_ROCK : L_ROCK_D, 1); lc.multiplyScalar(0.9 + 0.2 * n2);
    lmix(lc, L_SHINGLE, (1 - sst(0.5, 1.2, h)) * sst(0.8, 0.92, ny) * 0.8);
    lmix(lc, L_GRASS, sst(0.8, 1.6, h) * sst(0.8, 0.93, ny) * (0.55 + 0.45 * sst(-0.3, 0.3, nn)));
    lmix(lc, L_LIME, sst(0.55, 0.8, n2) * sst(1.5, 4, h) * 0.55);   // seabird lime on the tops
  } else if (isl === 2) {
    lmix(lc, L_ASH, 1); lmix(lc, L_ASH2, sst(-0.35, 0.45, nn)); lmix(lc, L_SCORIA, sst(0.1, 0.7, n2) * sst(25, 60, h) * 0.55); lc.multiplyScalar(0.82 + 0.36 * n2);
    lmix(lc, L_LAVA, sst(0.9, 0.78, ny));
    lmix(lc, L_BLACK, (1 - sst(1.2, 2.8, h)) * sst(0.8, 0.95, ny));   // black sand beach
    lmix(lc, L_GREEN, sst(3, 8, h) * (1 - sst(30, 60, h)) * sst(0.84, 0.92, ny) * sst(0.05, 0.4, nn) * 0.7);
  } else if (isl === 4) {
    lmix(lc, L_MUD, 1); lc.multiplyScalar(0.88 + 0.24 * n2);
    lmix(lc, L_MUD_DRY, sst(0.15, 0.7, h) * sst(-0.2, 0.4, nn) * 0.8);
    lmix(lc, L_ALGAE, (1 - sst(0.1, 0.5, h)) * sst(0.1, 0.5, n2) * 0.55);
    lmix(lc, L_LEAF, sst(0.35, 0.9, h) * 0.6);
  } else {
    lmix(lc, nn > 0.1 ? L_SAND2 : L_SAND, 1); lc.multiplyScalar(0.94 + 0.12 * n2);
    lmix(lc, L_SCRUB, sst(0.55, 1.2, h) * (0.35 + 0.65 * sst(-0.1, 0.35, nn)) * sst(0.85, 0.95, ny));
  }
  c.lerp(lc, ls);
}
const _lc = new THREE.Color();

/**
 * vertex colour of the seabed / land at (x, z): height h, surface normal y `ny`. Writes the colour into `c` (a THREE.Color) and returns the glow (lava). The terrain chunks and the island LOD meshes (features/island-lod.js) both shade through this, so their colours agree.
 * `warm` = the climate warmth at (x, z) (climate.js): the sand pales toward grey-beige in cold seas, 0.6 x (1 - smoothstep(0, 0.5, warm)) (nothing from warm 0.5 up, 0.06 at the temperate core, 0.6 polar). The chunk builder passes warmth interpolated
 * from 3 x 3 samples; without it (the island LOD meshes) the climate is asked here.
 */
export function groundShade(c, field, x, z, h, ny, warm = climateAt(x, z, _cw).warm) {
  const rm = field.rockAt(x, z), reef = field.reefAt(x, z);
  const dep = Math.min(1, Math.max(0, (-h - 18) / 55));
  c.copy(SAND).lerp(REEFSAND, reef * 0.6);
  if (warm < 0.5) c.lerp(PALE, 0.6 * (1 - sst(0, 0.5, warm)));
  c.lerp(DEEP, dep * 0.75);
  const steep = Math.min(1, Math.max(0, (0.93 - ny) / 0.12));
  const rock = Math.max(steep, rm * 0.55 * Math.min(1, Math.max(0, (0.985 - ny) / 0.05)));
  c.lerp(ROCK, rock);
  field.surfaceAt(x, z, _s);
  if (_s.k > 0) { c.r += (_s.r - c.r) * _s.k; c.g += (_s.g - c.g) * _s.k; c.b += (_s.b - c.b) * _s.k; }
  if (_s.isl && h > -0.5) landShade(c, _s.isl, h, ny, x, z, field);
  const vn = (field.grain(x, z, 0.35, 0, 0) * 0.5 + field.grain(x, z, 1.3, 0, 0) * 0.5) * 0.07;
  c.r *= 1 + vn; c.g *= 1 + vn; c.b *= 1 + vn;
  return _s.glow;
}

const _cw = { w: {} }, _wg = new Float32Array(9);
function buildTerrain(cx, cz, field, indexAttr) {
  const x0 = cx * CS, z0 = cz * CS, W = RES + 3;
  const H = new Float32Array(W * W);
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) H[j * W + i] = field.heightAt(x0 + (i - 1) * STEP, z0 + (j - 1) * STEP);
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) _wg[j * 3 + i] = climateAt(x0 + i * CS / 2, z0 + j * CS / 2, _cw).warm;   // warmth on a 3 x 3 grid (chunk edges are shared with the neighbours: no seam), interpolated per vertex
  const V = (RES + 1) * (RES + 1);
  const pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), col = new Float32Array(V * 3), glow = new Float32Array(V);
  for (let j = 0; j <= RES; j++) {
    const gj = Math.min(1, Math.floor(j * 2 / RES)), fj = j * 2 / RES - gj;
    for (let i = 0; i <= RES; i++) {
      const v = j * (RES + 1) + i, hi = (j + 1) * W + (i + 1);
      const x = x0 + i * STEP, z = z0 + j * STEP, h = H[hi];
      pos[v * 3] = i * STEP; pos[v * 3 + 1] = h; pos[v * 3 + 2] = j * STEP;   // local to the chunk origin (the mesh sits at x0, z0)
      const dx = H[hi + 1] - H[hi - 1], dz = H[hi + W] - H[hi - W];
      const l = Math.hypot(dx, 2 * STEP, dz);
      const nx = -dx / l, ny = 2 * STEP / l, nz = -dz / l;
      nor[v * 3] = nx; nor[v * 3 + 1] = ny; nor[v * 3 + 2] = nz;
      const gi = Math.min(1, Math.floor(i * 2 / RES)), fi = i * 2 / RES - gi, w0 = gj * 3 + gi;
      const warm = (_wg[w0] * (1 - fi) + _wg[w0 + 1] * fi) * (1 - fj) + (_wg[w0 + 3] * (1 - fi) + _wg[w0 + 4] * fi) * fj;
      glow[v] = groundShade(_c, field, x, z, h, ny, warm);
      col[v * 3] = _c.r; col[v * 3 + 1] = _c.g; col[v * 3 + 2] = _c.b;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  g.setIndex(indexAttr);
  g.boundingSphere = sphereOf(pos, V, 0);
  return g;
}

function makeIndex() {
  const idx = new Uint16Array(RES * RES * 6); let k = 0;
  for (let j = 0; j < RES; j++) for (let i = 0; i < RES; i++) {
    const a = j * (RES + 1) + i, b = a + 1, c = a + RES + 1, d = c + 1;
    idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  return new THREE.BufferAttribute(idx, 1);
}

/** Streams a (2R+1)^2 window of chunks. Chunks are pure functions of (seed, profile, cx, cz); evicted ones are simply dropped. */
export class Terrain {
  constructor(scene, field, templates, seed, terrainMat, decorMat) {
    this.scene = scene; this.field = field; this.T = templates; this.seed = seed;
    this.terrainMat = terrainMat; this.decorMat = decorMat;
    this.chunks = new Map(); this.index = makeIndex(); this.cx = 1e9; this.cz = 1e9;
    this.buildMs = 0; this.worstMs = 0; this.builtCount = 0;   // stats of the last / slowest chunk build
  }
  key(cx, cz) { return cx * 100003 + cz; }
  /** decor level of detail: the outer ring of the window (64-190 m away, mostly fog) leaves out small flora (Out.place, tpl.small) */
  _far(cx, cz) { return Math.max(Math.abs(cx - this.cx), Math.abs(cz - this.cz)) >= RADIUS; }
  /** a far chunk that came close again gets its full decor (decor only; terrain, colliders and records stay) */
  _refine(ch) {
    const d = buildDecor(ch.cx, ch.cz, this.field, this.T, this.seed, false);
    this.scene.remove(ch.dm); ch.dm.geometry.dispose();
    ch.dm = new THREE.Mesh(d.geometry, this.decorMat); ch.dm.position.set(ch.cx * CS, 0, ch.cz * CS); this.scene.add(ch.dm); ch.far = false;
  }
  _build(cx, cz) {
    const t0 = performance.now();
    const tg = buildTerrain(cx, cz, this.field, this.index);
    const tm = new THREE.Mesh(tg, this.terrainMat); tm.position.set(cx * CS, 0, cz * CS); this.scene.add(tm);
    const far = this._far(cx, cz), d = buildDecor(cx, cz, this.field, this.T, this.seed, far);
    const dm = new THREE.Mesh(d.geometry, this.decorMat); dm.position.set(cx * CS, 0, cz * CS); this.scene.add(dm);
    const pm = d.emitters.length ? buildPlumes(d.emitters, d.plumeRng) : null;
    if (pm) this.scene.add(pm);
    this.chunks.set(this.key(cx, cz), { cx, cz, far, tm, dm, pm, colliders: d.colliders, corals: d.corals, weeds: d.weeds, flora: d.flora, emitters: d.emitters, heat: d.heat });
    this.buildMs = performance.now() - t0; if (this.buildMs > this.worstMs) this.worstMs = this.buildMs; this.builtCount++;
  }
  _drop(ch) {
    this.scene.remove(ch.tm); this.scene.remove(ch.dm);
    ch.tm.geometry.dispose(); ch.dm.geometry.dispose();
    if (ch.pm) { this.scene.remove(ch.pm); ch.pm.geometry.dispose(); }
    this.chunks.delete(this.key(ch.cx, ch.cz));
  }
  /** drop every chunk (the world changed under us: new profile); the next update() rebuilds the window */
  reset() { for (const ch of [...this.chunks.values()]) this._drop(ch); this.cx = 1e9; this.cz = 1e9; }
  /** budget = max chunks built this call */
  update(px, pz, budget = 1) {
    const cx = Math.floor(px / CS), cz = Math.floor(pz / CS);
    this.cx = cx; this.cz = cz;
    for (const ch of [...this.chunks.values()]) if (Math.abs(ch.cx - cx) > RADIUS + 1 || Math.abs(ch.cz - cz) > RADIUS + 1) this._drop(ch);
    const need = [];
    for (let dz = -RADIUS; dz <= RADIUS; dz++) for (let dx = -RADIUS; dx <= RADIUS; dx++) {
      if (!this.chunks.has(this.key(cx + dx, cz + dz))) need.push([cx + dx, cz + dz, dx * dx + dz * dz]);
    }
    for (const ch of this.chunks.values()) if (ch.far && !this._far(ch.cx, ch.cz)) need.push([ch.cx, ch.cz, (ch.cx - cx) ** 2 + (ch.cz - cz) ** 2, ch]);
    need.sort((a, b) => a[2] - b[2]);
    for (let i = 0; i < Math.min(budget, need.length); i++) { const n = need[i]; if (n[3]) this._refine(n[3]); else this._build(n[0], n[1]); }
    return need.length - Math.min(budget, need.length);
  }
  /** Pushes a hull (hull.js Hull or Ball; `pos` = its centre) out of the rock/coral colliders. Returns the strongest impact speed (0 = none); this.impactK = its hardness (1 rock, 0.6 coral). */
  collide(pos, vel, hull) {
    const cx = Math.floor(pos.x / CS), cz = Math.floor(pos.z / CS);
    let best = 0; this.impactK = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const ch = this.chunks.get(this.key(cx + dx, cz + dz)); if (!ch) continue;
      const c = ch.colliders;
      for (let i = 0; i < c.length; i += 5) {
        const ox = c[i] - pos.x, oy = c[i + 1] - pos.y, oz = c[i + 2] - pos.z, far = c[i + 3] + hull.max;
        if (ox * ox + oy * oy + oz * oz >= far * far) continue;
        const v = bump(hull, pos, vel, c[i], c[i + 1], c[i + 2], c[i + 3]);
        if (v > best) { best = v; this.impactK = c[i + 4]; }
      }
    }
    return best;
  }
  /** 0..1 heat of live lava around `pos` (spheres [x, y, z, r] per chunk); 0 almost everywhere */
  heatAt(pos) {
    const cx = Math.floor(pos.x / CS), cz = Math.floor(pos.z / CS); let k = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const ch = this.chunks.get(this.key(cx + dx, cz + dz)); if (!ch || !ch.heat.length) continue;
      const h = ch.heat;
      for (let i = 0; i < h.length; i += 4) {
        const ox = pos.x - h[i], oy = pos.y - h[i + 1], oz = pos.z - h[i + 2], d2 = ox * ox + oy * oy + oz * oz, r = h[i + 3];
        if (d2 < r * r) k = Math.max(k, 1 - Math.sqrt(d2) / r);
      }
    }
    return k;
  }
  /** number of seaweed plants the hull (hull.js; `pos` = its centre) is currently pushing through */
  weedContact(pos, hull) {
    const cx = Math.floor(pos.x / CS), cz = Math.floor(pos.z / CS), far = hull.max + 0.35; let n = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const ch = this.chunks.get(this.key(cx + dx, cz + dz)); if (!ch) continue;
      const w = ch.weeds;
      for (let i = 0; i < w.length; i += 4) {
        const ox = w[i] - pos.x, oz = w[i + 2] - pos.z, d2 = ox * ox + oz * oz;
        if (d2 >= far * far || pos.y <= w[i + 1] - 0.4 || pos.y >= w[i + 1] + w[i + 3]) continue;
        const r = hull.reach(ox, 0, oz) + 0.35;
        if (d2 < r * r) n++;
      }
    }
    return n;
  }
}
