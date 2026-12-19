import * as THREE from 'three';
import { makeCreatureMaterial } from '../materials.js';
import { alarm } from '../fauna.js';
import { sizeMul } from '../species.js';
import { sea } from '../sea.js';
import { bus } from '../bus.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const TAU = Math.PI * 2;

const _fm = new THREE.Matrix4(), _fq = new THREE.Quaternion(), _fe = new THREE.Euler(0, 0, 0, 'YXZ'), _fv = new THREE.Vector3(), _fs = new THREE.Vector3();
/**
 * Atlantic flying fish: a school (4-20) cruises just under the waves. When a moving sub comes near it bursts: every fish leaves the water after its own short delay, glides 20-50 m
 * just above the crests with the pectoral wings spread (height follows the waves), and drops back in with a small splash (bus 'splash'). `leaping` is true while one is in the air.
 * Per fish ST: 0 swimming in the cluster, 1 gliding, 2 landed and fleeing on; DL: seconds until its launch while the burst is on (-1 = none).
 */
export class FlyingSchool {
  constructor(scene, sp, geo, slot) {
    this.sp = sp; this.slot = slot; this.cap = sp.count[1];
    this.mat = makeCreatureMaterial({ ...sp.mat });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, this.cap); this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.setColorAt(0, new THREE.Color(1, 1, 1)); scene.add(this.mesh);
    const n = this.cap;
    this.P = new Float32Array(n * 3); this.O = new Float32Array(n * 3); this.YAW = new Float32Array(n); this.PIT = new Float32Array(n); this.SZ = new Float32Array(n); this.PH = new Float32Array(n);
    this.ST = new Uint8Array(n); this.TT = new Float32Array(n); this.TD = new Float32Array(n); this.DL = new Float32Array(n); this.HG = new Float32Array(n); this.VG = new Float32Array(n); this.Y0 = new Float32Array(n);
    this.c = new THREE.Vector3(); this.yaw = 0; this.cruise = 3.5; this.n = 0; this.t = 0; this.fs = 0; this.fear = 0; this.burst = false; this.cool = 0;
    this.active = false; this.leaping = false; this.breaching = false; this.nAir = 0;
    this.rng = null; this.sid = ''; this.def = null; this.mate = null; this.scanT = 0;   // the planned site's stream and stable id, set at spawn (see spawn); scanT paces the claim in pelagic.js
  }
  spawn(site, sub, ctx) {
    const spot = site.spot, rng = this.rng = site.rng, R = rng.R, sp = this.sp, n = this.n = rng.int(sp.count[0], sp.count[1]), wl = sea.waterline(spot.x, spot.z); this.sid = site.sid;
    this.size = R(sp.len[0], sp.len[1]) * sizeMul(sp); this.cruise = R(3, 4.2); this.c.set(spot.x, wl, spot.z); this.fs = 0; this.fear = 0; this.burst = false; this.cool = R(0, 2); this.t = R(0, 100);
    this.yaw = Math.atan2(sub.pos.x - spot.x + R(-35, 35), sub.pos.z - spot.z + R(-35, 35));
    const col = this.mesh.instanceColor, c = new THREE.Color(), r = Math.min(7, 2 + Math.sqrt(n) * 1.1);
    for (let i = 0; i < n; i++) {
      const j = i * 3, a = R(0, TAU), d = Math.sqrt(rng()) * r;
      this.O[j] = Math.cos(a) * d; this.O[j + 1] = R(0.5, 1.7); this.O[j + 2] = Math.sin(a) * d * 1.4;   // across, depth under the waves, along
      this.SZ[i] = this.size * R(0.88, 1.12); this.PH[i] = R(0, TAU); this.ST[i] = 0; this.DL[i] = -1; this.YAW[i] = this.yaw; this.PIT[i] = 0;
      c.setScalar(R(0.92, 1.1) * (this.sp.gain ?? 1)); col.setXYZ(i, c.r, c.g, c.b);
      const ca = Math.cos(this.yaw), sa = Math.sin(this.yaw), px = this.c.x + this.O[j] * ca + this.O[j + 2] * sa, pz = this.c.z - this.O[j] * sa + this.O[j + 2] * ca;
      this.P[j] = px; this.P[j + 2] = pz; this.P[j + 1] = sea.waterline(px, pz) - this.O[j + 1];
    }
    col.needsUpdate = true; this.mesh.count = n; this.active = true; this.nAir = 0; this.leaping = false;
  }
  update(dt, sub, ctx) {
    const sp = this.sp, n = this.n; this.t += dt; this.cool -= dt;
    const f = alarm(sub, this.c.x, this.c.y, this.c.z, 1.25) * (sub.speed > 2.2 ? 1 : 0);   // only a moving sub bursts them
    this.fs += (f - this.fs) * (1 - Math.exp(-dt * (f > this.fs ? 5 : 0.8)));
    if (!this.burst && this.cool <= 0 && this.fs > 0.12) this.startBurst(sub);
    // the cluster cruises on (also while it bursts: the fish that have not launched yet stay in it); its motion carries the members along
    const cx0 = this.c.x, cz0 = this.c.z;
    this.yaw += (0.07 * Math.sin(this.t * 0.17) + 0.05 * Math.sin(this.t * 0.43 + 1)) * dt;
    this.c.x += Math.sin(this.yaw) * this.cruise * dt; this.c.z += Math.cos(this.yaw) * this.cruise * dt;
    const dcx = this.c.x - cx0, dcz = this.c.z - cz0;
    const ca = Math.cos(this.yaw), sa = Math.sin(this.yaw), arr = this.mesh.instanceMatrix.array, k = 1 - Math.exp(-dt * 1.6);
    let nAir = 0, nBusy = 0;
    for (let i = 0; i < n; i++) {
      const j = i * 3; let st = this.ST[i], roll = 0;
      const px = this.P[j], py = this.P[j + 1], pz = this.P[j + 2];
      if (this.DL[i] >= 0) { this.DL[i] -= dt; if (this.DL[i] < 0) this.launch(i, sub); }
      st = this.ST[i];
      if (st === 1) {   // the glide: height over the waves rises in ~0.4 s, stays, and sinks to the water again at the end
        const tt = this.TT[i] += dt, p = Math.min(1, tt / this.TD[i]), v = this.VG[i] * Math.exp(-0.04 * tt);
        const x = px + Math.sin(this.YAW[i]) * v * dt, z = pz + Math.cos(this.YAW[i]) * v * dt, wl = sea.waterline(x, z);
        const up = smooth(0, 0.12, p), down = 1 - smooth(0.78, 1, p), h = this.HG[i] * up * down + 0.06 * Math.sin(tt * 3 + this.PH[i]) * up * down;
        const y = wl + h + (this.Y0[i] - wl) * (1 - smooth(0, 0.1, p));
        this.P[j] = x; this.P[j + 2] = z; this.P[j + 1] = y;
        this.PIT[i] += (clamp(Math.atan2((y - py) / Math.max(dt, 1e-3), v), -0.5, 0.5) - this.PIT[i]) * (1 - Math.exp(-dt * 8));
        roll = 0.12 * Math.sin(tt * 2.2 + this.PH[i]);
        if (p >= 1) { this.ST[i] = 2; this.TT[i] = 0; this.P[j + 1] = wl; splash(x, wl, z, 0.14 + 0.1 * Math.random(), 'in', -2); }   // cosmetic, unseeded on purpose (splash power)
        nAir++; nBusy++;
      } else if (st === 2) {   // landed: swims on along its heading until the whole burst is over (then the school re-forms where the fish are)
        const tt = this.TT[i] += dt;
        this.P[j] += Math.sin(this.YAW[i]) * 3.5 * dt; this.P[j + 2] += Math.cos(this.YAW[i]) * 3.5 * dt;
        this.P[j + 1] += (sea.waterline(this.P[j], this.P[j + 2]) - this.O[j + 1] - py) * (1 - Math.exp(-dt * 2));
        this.PIT[i] += (0 - this.PIT[i]) * (1 - Math.exp(-dt * 3));
        if (tt < 2.2) nBusy++;
      } else {   // swimming in the cluster, just under the waves (a fish still waiting for its launch keeps the burst going)
        if (this.DL[i] >= 0) nBusy++;
        const tx = this.c.x + this.O[j] * ca + this.O[j + 2] * sa, tz = this.c.z - this.O[j] * sa + this.O[j + 2] * ca;
        const ty = sea.waterline(tx, tz) - this.O[j + 1] + 0.12 * Math.sin(this.t * 1.7 + this.PH[i]);
        this.P[j] += dcx + (tx - px) * k; this.P[j + 2] += dcz + (tz - pz) * k; this.P[j + 1] += (ty - py) * k;
        const vx = this.P[j] - px, vz = this.P[j + 2] - pz;
        if (vx * vx + vz * vz > 1e-8) this.YAW[i] += angDiff(this.YAW[i], Math.atan2(vx, vz)) * (1 - Math.exp(-dt * 4)); else this.YAW[i] += angDiff(this.YAW[i], this.yaw) * (1 - Math.exp(-dt * 2));
        this.PIT[i] += (0 - this.PIT[i]) * (1 - Math.exp(-dt * 3));
      }
      _fq.setFromEuler(_fe.set(-this.PIT[i], this.YAW[i], roll)); _fm.compose(_fv.set(this.P[j], this.P[j + 1], this.P[j + 2]), _fq, _fs.setScalar(this.SZ[i])); _fm.toArray(arr, i * 16);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.nAir = nAir; this.leaping = nAir > 0;
    const u = this.mat.userData.u; u.uAmp.value += ((nAir > n * 0.4 ? 0.02 : sp.mat.amp) - u.uAmp.value) * (1 - Math.exp(-dt * 6));
    if (this.burst && nBusy === 0) {   // everyone is down: the school re-forms where the fish landed
      this.burst = false; this.cool = this.rng.R(2.5, 6);
      let mx = 0, mz = 0; for (let i = 0; i < n; i++) { mx += this.P[i * 3]; mz += this.P[i * 3 + 2]; } mx /= n; mz /= n;
      this.c.set(mx, sea.waterline(mx, mz), mz);
      for (let i = 0; i < n; i++) { const j = i * 3, dx = this.P[j] - mx, dz = this.P[j + 2] - mz, ca2 = Math.cos(this.yaw), sa2 = Math.sin(this.yaw); this.O[j] = clamp(dx * ca2 - dz * sa2, -7, 7); this.O[j + 2] = clamp(dx * sa2 + dz * ca2, -9, 9); this.ST[i] = 0; this.DL[i] = -1; }
    }
    if (Math.hypot(this.c.x - sub.pos.x, this.c.z - sub.pos.z) > 160 || (sub.pos.y < -30 && nAir === 0)) this.despawn();
  }
  /** the burst: each fish launches after its own delay (0-0.8 s), away from the sub with a spread */
  startBurst(sub) {
    this.burst = true; const away = Math.atan2(this.c.x - sub.pos.x, this.c.z - sub.pos.z), R = this.rng.R;
    for (let i = 0; i < this.n; i++) { if (this.ST[i] !== 0) continue; this.DL[i] = R(0, 0.8); this.TT[i] = away + R(-0.55, 0.55); }   // TT holds the launch heading until launch() resets it to a timer
  }
  launch(i, sub) {
    const j = i * 3, x = this.P[j], z = this.P[j + 2], wl = sea.waterline(x, z), R = this.rng.R, L = R(20, 50), v = R(9, 12);
    this.YAW[i] = this.TT[i]; this.ST[i] = 1; this.TT[i] = 0; this.VG[i] = v; this.TD[i] = L / v; this.HG[i] = R(0.4, 1.2); this.Y0[i] = this.P[j + 1]; this.DL[i] = -1;
    splash(x, wl, z, 0.12 + 0.1 * Math.random(), 'out', 3);   // cosmetic, unseeded on purpose (splash power)
  }
  despawn() { this.active = false; this.mesh.count = 0; this.leaping = false; this.nAir = 0; this.burst = false; }
  threat() {}
  sights(emit) {
    if (emit.occluded(this.c.x, this.c.y, this.c.z)) return;
    for (let i = 0; i < this.n; i++) emit(this.sp, 'fish', 1.1 * this.SZ[i], this.P[i * 3], this.P[i * 3 + 1], this.P[i * 3 + 2], { checked: true, maxDist: 110, minFrac: 0.005, flag: this });
  }
}
/** bus 'splash' { x, y (waterline), z, power 0..1, dir: 'in' | 'out', vy }: every water crossing of a body (the effects draw it, the audio plays it) */
const splash = (x, y, z, power, dir, vy) => bus.emit('splash', { x, y, z, power, dir, vy });

