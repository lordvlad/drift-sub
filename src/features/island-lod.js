/**
 * Island far view: islands beyond the 5x5 chunk window (+-160 m) but within 2.5 km are drawn as one low-poly mesh each (docs/break-the-surface.md, section 4).
 *
 * The mesh is a regular grid (3.2 .. 32 m cells, always on the world lattice of the terrain: the grid steps divide the 64 m chunk size) of the SAME height
 * function the terrain uses (`field.heightAt`) and the same vertex colours (`groundShade` of terrain.js, so the land shading agrees), over the island's own
 * footprint only: cells that lie entirely deeper than 4 m are left out (the water hides them), so an island is a few thousand triangles. Sea stacks (islets)
 * and palms (cays) are tiny cones; a smoking volcano gets the same GPU plume as its chunk decor (plumes.js), one Points draw each.
 *
 * Handover to the real terrain: the LOD material is the terrain material plus a discard of every fragment that lies in a chunk that is loaded right now
 * (`uHave`, a 7x7 flag grid of the chunks around the window, refreshed when a chunk is built or dropped). The seams are chunk borders, which are lattice lines,
 * so the LOD and the terrain meet vertex to vertex and nothing is drawn twice: no z-fight, no pop. A new mesh fades in by a dither over 1.2 s.
 *
 * Visible only while the camera is above the water (`game.camAir`, else the camera against `sea.waterline`): the water fog hides islands below. Meshes are
 * built lazily, one island at a time in slices of about 3 ms, kept per island (the key is the island's place; a new place record rebuilds it) and disposed
 * once the camera is far away or more than 8 are alive. The scan walks the island cells with `places.islands.cellIslands` (cached per cell by the generator),
 * in slices, once a second. Setting `surface.islandLod` turns it off. Debug: `__game.islandLod.stats()`.
 */
import * as THREE from 'three';
import { registerSetting } from '../settings.js';
import { sea } from '../sea.js';
import { bus } from '../bus.js';
import { CELL } from '../biomes.js';
import { BIG_K } from '../places-big.js';
import { CS, RADIUS, groundShade } from '../terrain.js';
import { buildPlumes, PLUME } from '../plumes.js';
import { mulberry32 } from '../noise.js';
import { AIR } from '../fogpatch.js';
import { PALM_H } from '../models/landmarks-island.js';
import { TREE_H } from '../models/landmarks-mangrove.js';
import { mangroveSites } from '../landmarks-islands.js';

let ON = true;
registerSetting({ id: 'surface.islandLod', group: 'Surface', label: 'Island far view: low-poly meshes of islands beyond the chunk window (above water)', type: 'bool', value: true, apply: (v) => { ON = v; } });

const RANGE = 2500;          // m: islands this close (their land edge to the camera) are drawn
const STEPS = [3.2, 6.4, 8, 12.8, 16, 32];   // grid cells (m): all divide the 64 m chunk, and are multiples of the terrain's 1.6 m step
const MAX_CELLS = 100;       // across an island (the step is the finest of STEPS that fits)
const CULL = -4;             // a cell with every corner lower than this (m) is left out: under the water
const SLICE = 2;             // ms of work per frame
const MAX_ALIVE = 8;
const BIG_REACH = 720;       // m: the land radius of the biggest island (landRadius), so the scan reaches the cells whose island could still be in range

const FADE = 1.2;            // s
const N = 2 * RADIUS + 3;    // flag grid: the loaded chunks, window and the one-chunk hysteresis ring (terrain drops a chunk at RADIUS + 2)

const TYPES = new Set(['islet', 'volisland', 'cay', 'mangrove']);
const ROCK = [0.46, 0.43, 0.39], BARK = [0.45, 0.38, 0.28], FROND = [0.2, 0.42, 0.13], LEAF = [0.1, 0.27, 0.08];

/** shared by every LOD material: the chunk flags (1 = the terrain chunk is loaded) and the world position of flag (0, 0) */
const U = { have: { value: new Float32Array(N * N) }, org: { value: new THREE.Vector2(1e9, 1e9) } };

function lodMaterial(base) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true }), fade = { value: 0 };
  mat.userData.fade = fade;
  mat.onBeforeCompile = (shader) => {
    base.onBeforeCompile(shader);   // the terrain patch: the clock, vWPos, the land band, lava glow
    shader.uniforms.uHave = U.have; shader.uniforms.uOrg = U.org; shader.uniforms.uFade = fade;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uHave[${N * N}]; uniform vec2 uOrg; uniform float uFade;`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
{ vec2 q = floor((vWPos.xz - uOrg) / ${CS}.0);
  if (q.x >= 0.0 && q.y >= 0.0 && q.x < ${N}.0 && q.y < ${N}.0 && uHave[int(q.y) * ${N} + int(q.x)] > 0.5) discard;   // the real terrain is there
  if (uFade < 0.999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > uFade) discard; }`);
  };
  mat.customProgramCacheKey = () => 'islandlod';
  return mat;
}

/** half-extent of the part of an island that can be above or just under the water (m): the grid covers this */
function landRadius(f) {
  switch (f.type) {
    case 'islet': return Math.min(f.R, Math.max(f.rho, f.r) + f.wob * 1.1 + 3 / f.slope + 8);
    case 'volisland': return Math.min(f.R, f.rho + f.wob * 1.1 + 45);
    case 'mangrove': return Math.min(f.R, f.rf + f.wob + 10);
    default: return Math.min(f.R, f.ring ? f.Rr + f.wd * 1.8 + 14 : f.rf + 10);
  }
}

const _c = new THREE.Color();
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

// ---------------------------------------------------------------------------------------------- decor of the LOD mesh (flat low-poly)
/** append a triangle (outward = a direction the face must look to) */
function tri(o, ax, ay, az, bx, by, bz, cx, cy, cz, col, ox, oy, oz) {
  let ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * ox + ny * oy + nz * oz < 0) { [bx, cx] = [cx, bx]; [by, cy] = [cy, by]; [bz, cz] = [cz, bz]; nx = -nx; ny = -ny; nz = -nz; }
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  o.p.push(ax, ay, az, bx, by, bz, cx, cy, cz); o.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz); o.c.push(...col, ...col, ...col);
}
/** a sea stack: a six sided cone frustum from y0 to y1 (m), base radius r */
function stack(o, x, z, y0, y1, r, shade) {
  const col = [ROCK[0] * shade, ROCK[1] * shade, ROCK[2] * shade], A = [];
  for (let i = 0; i < 6; i++) A.push(i * Math.PI / 3 + 0.3);
  for (let i = 0; i < 6; i++) {
    const a = A[i], b = A[(i + 1) % 6], ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), t = 0.45, am = (a + b) / 2, mx = Math.cos(am), mz = Math.sin(am);
    tri(o, x + ca * r, y0, z + sa * r, x + cb * r, y0, z + sb * r, x + cb * r * t, y1, z + sb * r * t, col, mx, 0.2, mz);
    tri(o, x + ca * r, y0, z + sa * r, x + cb * r * t, y1, z + sb * r * t, x + ca * r * t, y1, z + sa * r * t, col, mx, 0.2, mz);
    tri(o, x, y1, z, x + ca * r * t, y1, z + sa * r * t, x + cb * r * t, y1, z + sb * r * t, [col[0] * 1.15, col[1] * 1.2, col[2] * 1.05], 0, 1, 0);
  }
}
/** a palm: a thin three sided trunk and a flat six pointed crown (seen from both sides) */
function palm(o, x, y, z, h, yaw) {
  const rb = 0.22 * h / 5.2, rt = 0.12 * h / 5.2;
  for (let i = 0; i < 3; i++) {
    const a = yaw + i * 2.0944, b = yaw + (i + 1) * 2.0944, am = (a + b) / 2;
    tri(o, x + Math.cos(a) * rb, y, z + Math.sin(a) * rb, x + Math.cos(b) * rb, y, z + Math.sin(b) * rb, x + Math.cos(b) * rt, y + h, z + Math.sin(b) * rt, BARK, Math.cos(am), 0, Math.sin(am));
    tri(o, x + Math.cos(a) * rb, y, z + Math.sin(a) * rb, x + Math.cos(b) * rt, y + h, z + Math.sin(b) * rt, x + Math.cos(a) * rt, y + h, z + Math.sin(a) * rt, BARK, Math.cos(am), 0, Math.sin(am));
  }
  const cr = h * 0.42;
  for (let i = 0; i < 6; i++) {
    const a = yaw + i * 1.0472, b = a + 0.9;
    tri(o, x, y + h + 0.15 * h / 5.2, z, x + Math.cos(a) * cr, y + h - 0.25 * h / 5.2, z + Math.sin(a) * cr, x + Math.cos(b) * cr * 0.5, y + h - 0.1 * h / 5.2, z + Math.sin(b) * cr * 0.5, FROND, 0, 1, 0);
    tri(o, x, y + h + 0.15 * h / 5.2, z, x + Math.cos(a) * cr, y + h - 0.25 * h / 5.2, z + Math.sin(a) * cr, x + Math.cos(b) * cr * 0.5, y + h - 0.1 * h / 5.2, z + Math.sin(b) * cr * 0.5, FROND, 0, -1, 0);
  }
}
/** a mangrove crown seen from afar: a flat six sided dome (18 triangles) of leaves on a short dark trunk's worth of shadow */
function crown(o, x, y, z, r, h, shade) {
  const col = [LEAF[0] * shade, LEAF[1] * shade, LEAF[2] * shade], top = [col[0] * 1.5, col[1] * 1.45, col[2] * 1.3], yb = y + h * 0.55, yt = y + h;
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3 + 0.4, b = a + Math.PI / 3, am = (a + b) / 2, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    tri(o, x + ca * r, yb, z + sa * r, x + cb * r, yb, z + sb * r, x + cb * r * 0.55, yt, z + sb * r * 0.55, col, Math.cos(am), 0.3, Math.sin(am));
    tri(o, x + ca * r, yb, z + sa * r, x + cb * r * 0.55, yt, z + sb * r * 0.55, x + ca * r * 0.55, yt, z + sa * r * 0.55, col, Math.cos(am), 0.3, Math.sin(am));
    tri(o, x, yt, z, x + ca * r * 0.55, yt, z + sa * r * 0.55, x + cb * r * 0.55, yt, z + sb * r * 0.55, top, 0, 1, 0);
  }
}

// ---------------------------------------------------------------------------------------------- one island, built in slices
/** the mesh of island record `rec` (rec.f = the place record); returns true when done. `field` = the world */
function step(rec, field, until, scene, mat) {
  let j = rec.job;
  if (!j) {
    const f = rec.f, L = landRadius(f);
    let s = STEPS[STEPS.length - 1]; for (const c of STEPS) if (2 * L / c <= MAX_CELLS) { s = c; break; }
    const ix0 = Math.floor((f.x - L) / s), iz0 = Math.floor((f.z - L) / s), nx = Math.ceil((f.x + L) / s) - ix0, nz = Math.ceil((f.z + L) / s) - iz0;
    j = rec.job = { s, ix0, iz0, nx, nz, Wx: nx + 3, H: new Float32Array((nx + 3) * (nz + 3)), row: 0, phase: 0, ox: Math.round(f.x / CS) * CS, oz: Math.round(f.z / CS) * CS };
  }
  const { s, ix0, iz0, nx, nz, Wx, H } = j;
  if (j.phase === 0) {   // the height function at every lattice point (plus a ring around, for the normals)
    for (; j.row < nz + 3; j.row++) {
      const z = (iz0 + j.row - 1) * s;
      for (let i = 0; i < Wx; i++) H[j.row * Wx + i] = field.heightAt((ix0 + i - 1) * s, z);
      if (performance.now() > until) { j.row++; return false; }
    }
    // cells with a corner above the cull height stay; vertices are numbered by first use
    const V = (nx + 1) * (nz + 1), map = new Int32Array(V).fill(-1), idx = [], used = [];
    const vid = (i, jj) => { const k = jj * (nx + 1) + i; if (map[k] < 0) { map[k] = used.length; used.push(k); } return map[k]; };
    for (let cj = 0; cj < nz; cj++) for (let ci = 0; ci < nx; ci++) {
      const h00 = H[(cj + 1) * Wx + ci + 1], h10 = H[(cj + 1) * Wx + ci + 2], h01 = H[(cj + 2) * Wx + ci + 1], h11 = H[(cj + 2) * Wx + ci + 2];
      if (Math.max(h00, h10, h01, h11) <= CULL) continue;
      const a = vid(ci, cj), b = vid(ci + 1, cj), c = vid(ci, cj + 1), d = vid(ci + 1, cj + 1);
      idx.push(a, c, b, b, c, d);
    }
    j.idx = idx; j.used = used; j.vi = 0; j.phase = 1;
    const n = used.length;
    j.pos = new Float32Array(n * 3); j.nor = new Float32Array(n * 3); j.col = new Float32Array(n * 3); j.glow = new Float32Array(n);
  }
  if (j.phase === 1) {   // position, normal and colour of the used vertices
    const { used, pos, nor, col, glow, ox, oz } = j, W1 = nx + 1;
    for (; j.vi < used.length; j.vi++) {
      const k = used[j.vi], i = k % W1, jj = (k - i) / W1, hi = (jj + 1) * Wx + i + 1, h = H[hi], x = (ix0 + i) * s, z = (iz0 + jj) * s;
      const dx = H[hi + 1] - H[hi - 1], dz = H[hi + Wx] - H[hi - Wx], l = Math.hypot(dx, 2 * s, dz), ny = 2 * s / l, v = j.vi * 3;
      pos[v] = x - ox; pos[v + 1] = h; pos[v + 2] = z - oz; nor[v] = -dx / l; nor[v + 1] = ny; nor[v + 2] = -dz / l;
      glow[j.vi] = groundShade(_c, field, x, z, h, ny);
      col[v] = _c.r; col[v + 1] = _c.g; col[v + 2] = _c.b;
      if ((j.vi & 31) === 31 && performance.now() > until) { j.vi++; return false; }
    }
    j.phase = 2;
  }
  // phase 2: decor, geometry, mesh (one slice)
  const f = rec.f, o = { p: [], n: [], c: [] }, { ox, oz } = j;
  if (f.type === 'islet') {
    for (let i = 0; i < f.sp.length; i += 6) { const x = f.sp[i], z = f.sp[i + 1], top = f.sp[i + 2], sh = 0.9 + 0.2 * field.noise(x * 0.2, z * 0.2); stack(o, x - ox, z - oz, -2, top, f.sp[i + 3] * 1.1, sh); }
  } else if (f.type === 'cay') {
    for (let i = 0; i < f.pal.length; i += 5) {
      const x = f.pal[i], z = f.pal[i + 1], y = field.heightAt(x, z);
      if (y < 0.5) continue;
      const s2 = f.pal[i + 2], k = f.pal[i + 4];
      palm(o, x - ox, y - 0.1, z - oz, PALM_H[k] * s2, f.pal[i + 3]);
    }
  } else if (f.type === 'mangrove') {   // one dome per tree (the same lattice as the chunk decor), every second tree's worth of leaves bigger so the crowns touch
    const L = landRadius(f);
    mangroveSites(f, field, f.x - L, f.z - L, f.x + L, f.z + L, (kind, x, y, z, a, b) => {
      if (kind !== 0) return;
      const k = Math.min(2, Math.floor(a * 3)), s = 0.85 + 0.65 * b;
      crown(o, x - ox, y, z - oz, 2.9 * s, TREE_H[k] * s * 1.12, 0.9 + 0.2 * field.noise(x * 0.3, z * 0.3));
    }, 0);
  }
  const nt = j.used.length, nd = o.p.length / 3, nv = nt + nd;
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), glow = new Float32Array(nv);
  pos.set(j.pos); nor.set(j.nor); col.set(j.col); glow.set(j.glow);
  pos.set(o.p, nt * 3); nor.set(o.n, nt * 3); col.set(o.c, nt * 3);
  const index = new Uint16Array(j.idx.length + nd); index.set(j.idx);
  for (let i = 0; i < nd; i++) index[j.idx.length + i] = nt + i;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingSphere();
  rec.tris = index.length / 3;
  const m = new THREE.Mesh(g, rec.mat = lodMaterial(mat));
  m.position.set(ox, 0, oz); m.visible = false; scene.add(m); rec.mesh = m;
  if (f.type === 'volisland') {   // the crater's smoke: black, white and ash, like the chunk decor (landmarks-islands.js)
    const em = [], y = f.H - f.crater + 0.6;
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4 + f.o, d = f.craterR * 0.4 * ((i % 3) / 2), x = f.x + Math.cos(a) * d - ox, z = f.z + Math.sin(a) * d - oz;
      em.push(x, y, z, i % 3 === 0 ? PLUME.BLACK : i % 3 === 1 ? PLUME.WHITE : PLUME.ASH, 2.6, 1.0);
    }
    const pm = buildPlumes(em, mulberry32(f.seed | 0));
    if (pm) { pm.position.set(ox, 0, oz); pm.visible = false; scene.add(pm); rec.plume = pm; }
  }
  rec.job = null; rec.ready = true; rec.a = 0;
  return true;
}

function free(rec, scene) {
  if (rec.mesh) { scene.remove(rec.mesh); rec.mesh.geometry.dispose(); rec.mat.dispose(); }
  if (rec.plume) { scene.remove(rec.plume); rec.plume.geometry.dispose(); }
}

// ---------------------------------------------------------------------------------------------- the feature
const recs = new Map();   // island key -> { f, key, L, want, a (fade 0..1), ready, covered, mesh, plume, mat, job, tris }
let live = [];            // recs as an array (rebuilt by relist(): the per-frame loops allocate nothing)
let G = null, sweep = null, cands = [], lastSweep = -9, clock = 0, uw = 0;
let sCx = NaN, sCz = NaN, sSize = -1, sBuilt = -1, sRecs = -1;   // what the chunk flags were last made from
const relist = () => { live = [...recs.values()]; sRecs = -1; };
const clearAll = () => { for (const r of live) free(r, G.scene); recs.clear(); relist(); cands = []; sweep = null; lastSweep = -9; };
const keyOf = (f) => f.type + ':' + Math.round(f.x) + ':' + Math.round(f.z);

/** refresh the loaded-chunk flags (when the terrain built or dropped a chunk) and each island's "every chunk over it is loaded" flag */
function maskUpdate(game) {
  const T = game.terrain;
  if (T.cx === sCx && T.cz === sCz && T.chunks.size === sSize && T.builtCount === sBuilt && recs.size === sRecs) return;
  sCx = T.cx; sCz = T.cz; sSize = T.chunks.size; sBuilt = T.builtCount; sRecs = recs.size;
  const hv = U.have.value;
  if (T.cx > 1e8) { hv.fill(0); U.org.value.set(1e9, 1e9); return; }
  const c0 = T.cx - RADIUS - 1, d0 = T.cz - RADIUS - 1;
  U.org.value.set(c0 * CS, d0 * CS);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) hv[j * N + i] = T.chunks.has(T.key(c0 + i, d0 + j)) ? 1 : 0;
  for (let k = 0; k < live.length; k++) {
    const r = live[k];
    const i0 = Math.floor((r.f.x - r.L) / CS), i1 = Math.floor((r.f.x + r.L) / CS), j0 = Math.floor((r.f.z - r.L) / CS), j1 = Math.floor((r.f.z + r.L) / CS);
    let all = true;
    for (let jj = j0; jj <= j1 && all; jj++) for (let ii = i0; ii <= i1; ii++) if (!T.chunks.has(T.key(ii, jj))) { all = false; break; }
    r.covered = all;
    if (r.plume) { const cc = T.chunks.has(T.key(Math.floor(r.f.x / CS), Math.floor(r.f.z / CS))); r.plumeOn = !cc; }
  }
}

/** walk the island cells around the camera in slices; when the sweep is complete, `cands` holds every island record in range */
function scan(game, until, cam) {
  const IS = game.field.places.islands;
  if (!sweep) {
    if (clock - lastSweep < 1) return;
    const cx = Math.floor(cam.x / CELL), cz = Math.floor(cam.z / CELL), n = Math.ceil((RANGE + 300 + (BIG_K > 0 ? BIG_REACH : 0)) / CELL);   // a big island's centre can lie its own land radius farther out
    sweep = { cx, cz, n, i: -n, j: -n, list: [] };
    lastSweep = clock;
  }
  const w = sweep;
  for (; w.j <= w.n; w.j++, w.i = -w.n) {
    for (; w.i <= w.n; w.i++) {
      for (const f of IS.cellIslands(w.cx + w.i, w.cz + w.j)) w.list.push(f);
      if (performance.now() > until) { w.i++; return; }
    }
  }
  cands = w.list; sweep = null; select(game, cam);
}

/** which islands to show: in range of the camera, not entirely covered by loaded chunks */
function select(game, cam) {
  const range = Math.min(RANGE, AIR.far), seen = new Set();
  for (const f of cands) {
    const key = keyOf(f), L = landRadius(f), d = Math.hypot(f.x - cam.x, f.z - cam.z) - L;
    let r = recs.get(key);
    if (r && r.f !== f) { free(r, G.scene); recs.delete(key); r = null; }   // the place was made again (settings, another sub's profile): build the mesh again
    if (d >= range) { if (r) r.want = false; continue; }
    if (!r) { r = { f, key, L, want: true, a: 0, ready: false, covered: false, mesh: null, plume: null, plumeOn: true, mat: null, job: null, tris: 0 }; recs.set(key, r); }
    r.want = true; r.d = d; seen.add(key);
  }
  for (const [key, r] of recs) {
    if (seen.has(key)) continue;
    r.want = false;
    if (Math.hypot(r.f.x - cam.x, r.f.z - cam.z) - r.L > RANGE * 1.4) { free(r, G.scene); recs.delete(key); }
  }
  if (recs.size > MAX_ALIVE) {   // keep the nearest
    const all = [...recs.values()].sort((p, q) => Math.hypot(q.f.x - cam.x, q.f.z - cam.z) - Math.hypot(p.f.x - cam.x, p.f.z - cam.z));
    for (const r of all) { if (recs.size <= MAX_ALIVE) break; if (!r.want || r.a <= 0) { free(r, G.scene); recs.delete(r.key); } }
  }
  relist();
}

function hideAll() { for (let k = 0; k < live.length; k++) { const r = live[k]; if (r.mesh) r.mesh.visible = false; if (r.plume) r.plume.visible = false; } }

export default {
  name: 'islandLod',
  init(game) {
    G = game;
    bus.on('setting', (id) => { if (id === 'surface.islands' || id === 'places.mangrove' || id === 'places.big') clearAll(); });
    game.islandLod = {
      recs, mask: U.have.value,   // mask: the loaded-chunk flags the LOD discards under (zero them to see the LOD alone)
      /** { alive, visible, draws (meshes + plumes drawn), tris } */
      stats() { let v = 0, d = 0, t = 0; for (const r of recs.values()) { if (r.mesh && r.mesh.visible) { v++; d++; t += r.tris; } if (r.plume && r.plume.visible) d++; } return { alive: recs.size, visible: v, draws: d, tris: t }; },
      /** run the scan and the builds to the end now (test hook) */
      flush() { const cam = game.camera.position; lastSweep = -9; sweep = null; for (let n = 0; n < 4000; n++) { scan(game, 1e12, cam); if (cands.length || !sweep) break; } for (const r of recs.values()) if (r.want && !r.ready) while (!step(r, game.field, 1e12, game.scene, game.terrain.terrainMat)); },
    };
  },
  update(dt, game) {
    clock += dt;
    const cam = game.camera.position;
    const air = typeof game.camAir === 'boolean' ? game.camAir : cam.y > sea.waterline(cam.x, cam.z);
    if (!ON) { hideAll(); if (recs.size) clearAll(); return; }
    if (!air) { hideAll(); uw += dt; if (uw > 30 && recs.size) clearAll(); return; }   // a long time under water: let go of the meshes
    uw = 0;
    const t0 = performance.now(), until = t0 + SLICE;
    maskUpdate(game);
    scan(game, until, cam);
    // build the nearest wanted island that has no mesh yet
    let job = null;
    for (let k = 0; k < live.length; k++) { const r = live[k]; if (r.want && !r.ready && !r.covered && (r.job || !job || r.d < job.d)) { if (r.job) { job = r; break; } job = r; } }
    if (job && performance.now() < until) step(job, game.field, until, game.scene, game.terrain.terrainMat);
    for (let k = 0; k < live.length; k++) {
      const r = live[k];
      if (!r.ready) continue;
      const on = r.want && !r.covered;
      r.a = clamp(r.a + (on ? dt : -dt) / FADE, 0, 1);
      r.mat.userData.fade.value = r.a;
      r.mesh.visible = r.a > 0;
      if (r.plume) r.plume.visible = r.a > 0 && r.plumeOn;
    }
  },
};
