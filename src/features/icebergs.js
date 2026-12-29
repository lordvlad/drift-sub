/**
 * Icebergs at runtime (places: src/biomes-ice.js, geometry: src/models/iceberg.js). One `Berg` per iceberg record within reach of the camera:
 *   - FAR mesh (surface nets at ~2.6x the near cell) from 2.5 km out (`min(2500, AIR.far)`, camera above the water; under water only the ones within 420 m are drawn), NEAR mesh
 *     (the real cell size) within 380 m; both are built one berg at a time in 2 ms slices, far first, and kept until the berg is 1.4x the range away;
 *   - motion, a pure function of the wall clock (so every device sees the same berg at the same place): it sways along the local current (or a seeded bearing) by 4-12 m over
 *     15-30 minutes (never faster than ~0.05 m/s), bobs a few cm with the two longest swells and rolls under 1 degree (low-pass filtered, a little slow roll on top). The record's x, z
 *     stay the HOME of the berg: the cell it belongs to, the map and the places never move; `berg.x/y/z/yaw/pitch/roll/m` is the pose right now;
 *   - colliders: the sub (a sphere) is pushed out of the signed field `bergF` itself (normal from the gradient, so tunnels and arches are open and the walls are where the mesh is) and
 *     bumps like against rock (`fauna.collide`, hardness 0.7); bergy bits and growlers (loose pieces, 3-12 per berg, 0.7-3.5 m) are instanced, bob on the waves and are spheres;
 *   - `game.ice` is the API of everything that lives on or by the ice (penguins, seals, puffins): `near`, `spots`, `toWorld`, `topY`, `floesNear` (features/seaice.js).
 * Debug: `__game.ice.stats()`, `.flush()` (build every mesh now), setting `surface.icebergs` (rarity x, 0 = none) and `surface.iceLod`.
 */
import * as THREE from 'three';
import { registerSetting } from '../settings.js';
import { sea } from '../sea.js';
import { bus } from '../bus.js';
import { hash2 } from '../noise.js';
import { CELL } from '../biomes.js';
import { AIR } from '../fogpatch.js';
import { bergF, bergTop, bergSpots, bergBox } from '../biomes-ice.js';
import { bump } from '../hull.js';
import { makeJob, iceMaterial, iceU, bitGeometry } from '../models/iceberg.js';

let ON = true;
registerSetting({ id: 'surface.iceLod', group: 'Surface', label: 'Icebergs: draw them (meshes, bergy bits)', type: 'bool', value: true, apply: (v) => { ON = v; } });

const RANGE_WATER = 420, NEAR_R = 380, MAX_ALIVE = 14, SLICE = 4, MAX_BITS = 192, TAU = 6.283185307179586, CAP_N = 100, CAP_F = 48;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

const recs = new Map();   // key -> Berg
let live = [];            // recs as an array (rebuilt by relist(): the per-frame loops allocate nothing)
let G = null, ICE = null, lastScan = -9, clock = 0, mat = null;
const relist = () => { live = [...recs.values()]; };
const SL = { x: 0, z: 0 }, _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _s = new THREE.Vector3(1, 1, 1), _mi = new THREE.Matrix4(), _l = new THREE.Vector3(), _n = new THREE.Vector3(), _fl = { x: 0, z: 0, speed: 0 };

function makeBerg(f) {
  const h = hash2(f.id | 0, 77, f.s | 0), u = (k) => (hash2(h, k, 3) >>> 8) / 16777216;
  return {
    f, id: f.id, key: f.id + ':' + f.sx + ':' + f.sz, x: f.x, y: 0, z: f.z, yaw: f.yaw, pitch: 0, roll: 0, top: f.h, d: 1e9,
    m: new THREE.Matrix4(),
    A: 4 + 8 * u(1), T: 900 + 900 * u(2), ph: u(3) * TAU, A2: 0.25 * (4 + 8 * u(1)), ph2: u(4) * TAU, ang: u(5) * TAU, flow: false, ux: 0, uz: 0, T2: 14 + 18 * u(6), ph3: u(7) * TAU,
    bob: 0, tx: 0, tz: 0, bobT: 0,
    near: null, far: null, jobN: null, jobF: null, tris: 0,
  };
}

/** the pose of the berg at wall-clock time `tw` (s) */
function pose(b, dt, tw) {
  const f = b.f;
  if (!b.flow && G.field.currents) {   // the sway runs along the current of the water the berg floats in (once)
    b.flow = true;
    const c = G.field.currents.flow(f.x, f.z, _fl);
    if (c && _fl.speed > 0.05) { const l = Math.hypot(_fl.x, _fl.z) || 1; b.ux = _fl.x / l; b.uz = _fl.z / l; } else { b.ux = Math.cos(b.ang); b.uz = Math.sin(b.ang); }
  }
  const s1 = Math.sin(TAU * tw / b.T + b.ph), s2 = Math.sin(TAU * tw / (b.T * 1.7) + b.ph2);
  b.x = f.x + b.ux * b.A * s1 - b.uz * b.A2 * s2; b.z = f.z + b.uz * b.A * s1 + b.ux * b.A2 * s2;
  const hgt = sea.waveSlope(b.x, b.z, SL, 2), cy = Math.cos(f.yaw), sy = Math.sin(f.yaw);   // the two longest swells; the slope in the berg's own axes
  const glx = SL.x * cy - SL.z * sy, glz = SL.x * sy + SL.z * cy, k = 1 - Math.exp(-dt * 1.2), tk = f.big ? (100 / f.L) * (100 / f.L) : 1;   // a big berg hardly tilts with the swell (its ends would heave metres)
  b.bob += (hgt * 0.12 - b.bob) * k; b.tx += (glx * 0.14 * tk - b.tx) * k; b.tz += (glz * 0.14 * tk - b.tz) * k;
  const slow = 0.0035 * tk * Math.sin(TAU * tw / b.T2 + b.ph3);   // a slow roll on top (~0.2 degrees)
  b.y = b.bob; b.pitch = -b.tz; b.roll = b.tx + slow; b.yaw = f.yaw;
  _p.set(b.x, b.y, b.z); _q.setFromEuler(_e.set(b.pitch, b.yaw, b.roll));
  b.m.compose(_p, _q, _s);
}

function freeMesh(b, k) {
  const m = b[k]; if (!m) return;
  G.scene.remove(m); m.geometry.dispose(); b[k] = null;
}
function free(b) { freeMesh(b, 'near'); freeMesh(b, 'far'); b.jobN = b.jobF = null; }

// ---------------------------------------------------------------------------------------------- bergy bits
let bits = null, bx = null, nBits = 0;   // the InstancedMesh and x, y, z, r of the live pieces (for the collider)
function bitsUpdate(cam, tw) {
  let n = 0;
  const arr = bits.instanceMatrix.array;
  for (let i = 0; i < live.length && n < MAX_BITS; i++) {
    const b = live[i];
    if (b.d > 480) continue;
    const B = b.f.bits, ox = b.x - b.f.x, oz = b.z - b.f.z;
    for (let j = 0; j < B.length && n < MAX_BITS; j += 5) {
      const ph = B[j + 4], a = B[j] + 0.03 * Math.sin(tw * 0.0063 + ph), d = B[j + 1] + 2.5 * Math.sin(tw * 0.0049 + ph * 1.7), s = B[j + 2];
      const x = b.f.x + ox + Math.cos(a) * d, z = b.f.z + oz + Math.sin(a) * d, wl = sea.waveSlope(x, z, SL, 3), tx = SL.x * 0.5, tz = SL.z * 0.5;   // a little tilt with the swell
      const yaw = ph * 3 + tw * 0.01 * (j % 2 ? 1 : -1), c = Math.cos(yaw), sn = Math.sin(yaw), sx = s * (1 + 0.25 * Math.sin(ph * 7)), sz = s * (1 - 0.2 * Math.sin(ph * 5)), sy = s * (0.85 + 0.3 * Math.sin(ph * 3)), y = wl - 0.25 * s, o = n * 16;
      arr[o] = sx * c; arr[o + 1] = 0; arr[o + 2] = -sx * sn; arr[o + 3] = 0;
      arr[o + 4] = sy * tx; arr[o + 5] = sy; arr[o + 6] = sy * tz; arr[o + 7] = 0;
      arr[o + 8] = sz * sn; arr[o + 9] = 0; arr[o + 10] = sz * c; arr[o + 11] = 0;
      arr[o + 12] = x; arr[o + 13] = y; arr[o + 14] = z; arr[o + 15] = 1;
      const k = n * 4; bx[k] = x; bx[k + 1] = wl; bx[k + 2] = z; bx[k + 3] = s * 0.62;
      n++;
    }
  }
  nBits = n; bits.count = n; bits.instanceMatrix.needsUpdate = true; bits.visible = n > 0;
}

// ---------------------------------------------------------------------------------------------- scan, meshes
function scan(cam) {
  const range = G.camAir ? Math.min(2500, AIR.far) : RANGE_WATER, n = Math.ceil((range + 400) / CELL), cx = Math.floor(cam.x / CELL), cz = Math.floor(cam.z / CELL), seen = new Set();
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
    for (const f of ICE.cellBergs(cx + i, cz + j)) {
      const key = f.id + ':' + f.sx + ':' + f.sz;
      let b = recs.get(key);
      if (!b) { b = makeBerg(f); recs.set(key, b); } else b.f = f;
      seen.add(key);
    }
  }
  for (const [key, b] of recs) {
    if (seen.has(key)) continue;
    if (Math.hypot(b.f.x - cam.x, b.f.z - cam.z) - b.f.r > 3600) { free(b); recs.delete(key); }
  }
  relist();
}

function stepJobs(air, maxD = 1e9) {
  const until = performance.now() + SLICE, range = Math.min(maxD, air ? Math.min(2500, AIR.far) : RANGE_WATER);
  let busy = null, needF = null, needN = null, built = 0, fd = -1;
  for (let i = 0; i < live.length; i++) { const b = live[i]; if (b.far || b.near) { built++; if (b.d > fd) fd = b.d; } }   // at the cap a new mesh is only worth building when it is nearer than the farthest built one (update() frees that one): no endless build / free churn
  for (let i = 0; i < live.length; i++) {
    const b = live[i];
    if (b.d > range) continue;
    if (b.jobF || b.jobN) { busy = b; break; }
    if (!b.far) { if ((built < MAX_ALIVE || (fd > RANGE_WATER && b.d < fd)) && (!needF || b.d < needF.d)) needF = b; } else if (!b.near && b.d < NEAR_R && (!needN || b.d < needN.d)) needN = b;
  }
  const b = busy || needF || needN;
  if (!b) return;
  const f = b.f, gn = clamp(Math.max(f.a, f.b) * 2 / 46, 0.8, 2.2);
  // a big berg: the lattice is capped at CAP_N cells across (near) and CAP_F (far), so the field array stays a few MB and the build a fraction of a second of slices
  const wide = f.big ? bergBox(f)[0] * 2 : 0, gNear = f.big ? Math.max(gn, wide / CAP_N) : gn, gFar = f.big ? Math.max(gn * 2.6, wide / CAP_F) : Math.max(gn * 2.6, 2.4);
  if (!b.far) {
    if (!b.jobF) b.jobF = makeJob(f, gFar);
    if (b.jobF.step(until)) { b.far = mkMesh(b.jobF.geometry, 'far'); b.tris = b.jobF.tris; b.jobF = null; }
  } else {
    if (!b.jobN) b.jobN = makeJob(f, gNear);
    if (b.jobN.step(until)) { b.near = mkMesh(b.jobN.geometry, 'near'); b.tris = b.jobN.tris; b.jobN = null; }
  }
}
function mkMesh(geo, tag) {
  const m = new THREE.Mesh(geo, mat); m.matrixAutoUpdate = false; m.visible = false; m.userData.lod = tag; G.scene.add(m);
  return m;
}

export default {
  name: 'icebergs',
  init(game) {
    G = game; ICE = game.field.places.ice; mat = iceMaterial();
    bits = new THREE.InstancedMesh(bitGeometry(), mat, MAX_BITS); bits.frustumCulled = false; bits.instanceMatrix.setUsage(THREE.DynamicDrawUsage); bits.visible = false; bits.count = 0; game.scene.add(bits);
    bx = new Float32Array(MAX_BITS * 4);
    bus.on('setting', (id) => { if (id === 'surface.icebergs' || id === 'places.big' || id === 'world.climate') { for (const b of recs.values()) free(b); recs.clear(); relist(); lastScan = -9; } });
    game.ice = {
      get bergs() { return live; }, recs,
      /** fills `out` (cleared first) with the Berg objects whose footprint disc reaches within r of (x, z) (home positions; the pose moves by a few metres) */
      near(x, z, r, out) {
        out.length = 0;
        for (let i = 0; i < live.length; i++) { const b = live[i]; if (Math.hypot(b.x - x, b.z - z) < r + b.f.r) out.push(b); }
        return out;
      },
      /** flat ledge spots of the berg, in BERG-LOCAL metres (see biomes-ice.js bergSpots); gap 2 m (penguins, puffins), 4 m (seals, walrus) */
      spots(b, gap = 2, max = 60) { return bergSpots(b.f, gap, max); },
      /** berg-local (lx, ly above the resting waterline, lz) -> world, into out */
      toWorld(b, lx, ly, lz, out) { return out.set(lx, ly, lz).applyMatrix4(b.m); },
      /** world -> berg-local, into out */
      toLocal(b, x, y, z, out) { _mi.copy(b.m).invert(); return out.set(x, y, z).applyMatrix4(_mi); },
      /** the top surface (m above the resting waterline) at a berg-local (lx, lz); -Infinity off the ice */
      topY(b, lx, lz) { return bergTop(b.f, lx, lz); },
      /** { bergs (records), visible, tris, building } */
      stats() { let v = 0, t = 0, bd = 0; for (const b of recs.values()) { if ((b.near && b.near.visible) || (b.far && b.far.visible)) { v++; t += (b.near && b.near.visible) ? b.near.geometry.index.count / 3 : b.far ? b.far.geometry.index.count / 3 : 0; } if (b.jobF || b.jobN) bd++; } return { bergs: recs.size, visible: v, tris: t, building: bd, bits: nBits }; },
      /** run the scan and the builds of every berg within R m to the end now (test hook) */
      flush(R = 500) { const cam = game.camera.position; lastScan = -9; scan(cam); for (const b of live) { b.d = Math.hypot(b.f.x - cam.x, b.f.z - cam.z) - b.f.r; if (b.d > R) continue; for (let n = 0; n < 4000 && (!b.far || (!b.near && b.d < NEAR_R)); n++) stepJobs(true, R); } },
    };
    // the sub bumps into the ice like into rock: the signed field of every berg (and the loose pieces) pushes the hull (hull.js) out
    game.fauna.addGroup({
      id: 'icebergs', update() {},
      collide(pos, vel, hull) {
        let best = 0; const hm = hull.max;
        for (let i = 0; i < live.length; i++) {
          const b = live[i], f = b.f, R = f.r + hm + 14;
          if (Math.abs(pos.x - b.x) > R || Math.abs(pos.z - b.z) > R || pos.y > f.h * 1.9 + 8 + hm || pos.y < -f.D - hm - 6) continue;
          _mi.copy(b.m).invert();
          for (let it = 0; it < 2; it++) {
            let touched = false;
            for (let k = 0; k < hull.ns; k++) {   // the hull as spheres (hull.js): each one is tested against the signed field
              const radius = hull.sr[k];
              _l.set(pos.x + hull.sph[k * 3], pos.y + hull.sph[k * 3 + 1], pos.z + hull.sph[k * 3 + 2]).applyMatrix4(_mi);
              const lx = _l.x, ly = _l.y, lz = _l.z, F = bergF(f, lx, ly, lz), e = 0.6;
              if (F > radius + 3) continue;
              const gx = bergF(f, lx + e, ly, lz) - bergF(f, lx - e, ly, lz), gy = bergF(f, lx, ly + e, lz) - bergF(f, lx, ly - e, lz), gz = bergF(f, lx, ly, lz + e) - bergF(f, lx, ly, lz - e);
              const gl = Math.hypot(gx, gy, gz) / (2 * e) || 1, dist = F / gl;
              if (dist >= radius) continue;
              _n.set(gx, gy, gz).transformDirection(b.m);
              const push = radius - dist + 0.02;
              pos.x += _n.x * push; pos.y += _n.y * push; pos.z += _n.z * push; touched = true;
              const vn = vel.x * _n.x + vel.y * _n.y + vel.z * _n.z;
              if (vn < 0) { vel.x -= _n.x * vn * 1.15; vel.y -= _n.y * vn * 1.15; vel.z -= _n.z * vn * 1.15; if (-vn > best) best = -vn; }
            }
            if (!touched) break;
          }
        }
        for (let i = 0; i < nBits; i++) {   // bergy bits and growlers: spheres on the waterline
          const k = i * 4, r = bx[k + 3] + hm;
          if (Math.abs(pos.x - bx[k]) > r || Math.abs(pos.z - bx[k + 2]) > r || Math.abs(pos.y - bx[k + 1]) > r) continue;
          best = Math.max(best, bump(hull, pos, vel, bx[k], bx[k + 1], bx[k + 2], bx[k + 3], 0, 0, 0, 1.1));
        }
        return best;
      },
    });
  },
  update(dt, game) {
    clock += dt;
    if (!ON) { for (const b of live) { if (b.near) b.near.visible = false; if (b.far) b.far.visible = false; } bits.visible = false; return; }
    const cam = game.camera.position, air = typeof game.camAir === 'boolean' ? game.camAir : cam.y > sea.waterline(cam.x, cam.z), tw = Date.now() * 0.001;
    if (clock - lastScan > 0.8) { lastScan = clock; scan(cam); }
    // light under the ice: strong by day, a faint glow at night
    iceU.uGlow.value = 0.18 + 0.82 * (1 - game.daylight.darkness);
    const range = air ? Math.min(2500, AIR.far) : RANGE_WATER;
    for (let i = 0; i < live.length; i++) {
      const b = live[i];
      b.d = Math.hypot(b.f.x - cam.x, b.f.z - cam.z) - b.f.r;
      if (b.d > range + 400 && !b.far && !b.near) continue;   // far away and not built: no pose needed (near() callers ask for bergs within a few hundred metres)
      pose(b, dt, tw);
      const near = b.near && b.d < NEAR_R * (b.far ? 1 : 1.3), vis = b.d < range;
      if (b.near) { b.near.visible = vis && !!near; if (b.near.visible) { b.near.matrix.copy(b.m); b.near.matrixWorldNeedsUpdate = true; } }
      if (b.far) { const on = vis && !(b.near && b.near.visible) && (air || b.d < RANGE_WATER); b.far.visible = on; if (on) { b.far.matrix.copy(b.m); b.far.matrixWorldNeedsUpdate = true; } }
    }
    stepJobs(air);
    // free the meshes of bergs that are far away; keep at most MAX_ALIVE built
    let built = 0; for (let i = 0; i < live.length; i++) if (live[i].far || live[i].near) built++;
    if (built > MAX_ALIVE) {
      let far = null; for (let i = 0; i < live.length; i++) { const b = live[i]; if ((b.far || b.near) && (!far || b.d > far.d)) far = b; }
      if (far && far.d > RANGE_WATER) free(far);
    }
    bitsUpdate(cam, tw);
  },
};
