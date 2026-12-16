import * as THREE from 'three';

/**
 * Shared by the cuttlefish (src/groups/cuttlefish.js), the common octopus (src/groups/pelagic.js) and the blue-ringed octopus (src/groups/cephalopods.js):
 * the colour of the seabed their skin blends toward, and the ink clouds they release.
 */

const R = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

// ───────────────────────────── seabed colour (what the skin blends toward) ─────────────────────────────
const SAND = new THREE.Color(0xe3cf9a), DEEP = new THREE.Color(0x6b7378), ROCK = new THREE.Color(0x7d7872), REEFSAND = new THREE.Color(0xcdc196);
const _s = { k: 0, r: 0, g: 0, b: 0, glow: 0 };
/** The terrain's own albedo at (x, z) (same recipe as buildTerrain in src/terrain.js, without the fine noise). */
export function seabedTone(f, x, z, out) {
  const h = f.heightAt(x, z), dx = f.heightAt(x + 1.6, z) - f.heightAt(x - 1.6, z), dz = f.heightAt(x, z + 1.6) - f.heightAt(x, z - 1.6), ny = 3.2 / Math.hypot(dx, 3.2, dz);
  const rm = f.rockAt(x, z), reef = f.reefAt(x, z), dep = clamp((-h - 18) / 55, 0, 1);
  out.copy(SAND).lerp(REEFSAND, reef * 0.6).lerp(DEEP, dep * 0.75);
  out.lerp(ROCK, Math.max(clamp((0.93 - ny) / 0.12, 0, 1), rm * 0.55 * clamp((0.985 - ny) / 0.05, 0, 1)));
  if (f.surfaceAt) { _s.k = 0; f.surfaceAt(x, z, _s); if (_s.k > 0) { out.r += (_s.r - out.r) * _s.k; out.g += (_s.g - out.g) * _s.k; out.b += (_s.b - out.b) * _s.k; } }
  return out;
}

// ───────────────────────────── ink ─────────────────────────────
/** A pool of soft dark sprites; a release is a handful of them billowing apart, drifting up a little and fading out in about six seconds. */
function puffTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  for (const [x, y, r, a] of [[32, 32, 30, 0.8], [24, 28, 18, 0.5], [40, 36, 17, 0.5], [34, 22, 14, 0.4], [28, 42, 15, 0.4]]) {   // a lumpy blob with a soft rim
    const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(0.55, `rgba(255,255,255,${a * 0.55})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; return tex;
}
export class Ink {
  constructor(scene, n = 40) {
    const tex = puffTexture();
    this.p = Array.from({ length: n }, () => {
      const mesh = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0x2b1e14, transparent: true, opacity: 0, depthWrite: false }));
      mesh.frustumCulled = false; mesh.visible = false; scene.add(mesh);
      return { mesh, age: 9, life: 1, r0: 0.1, r1: 0.5, vel: new THREE.Vector3(), sq: 1, alive: false };
    });
    this.next = 0;
  }
  /** release a cloud at (x, y, z): `n` puffs of about `size` metres */
  emit(x, y, z, size, n = 9) {
    for (let i = 0; i < n; i++) {
      const q = this.p[this.next++ % this.p.length], m = q.mesh;
      q.age = 0; q.life = R(4.5, 6.5); q.r0 = size * R(0.15, 0.25); q.r1 = size * R(0.55, 0.95); q.alive = true;
      m.position.set(x + R(-0.5, 0.5) * size * 0.4, y + R(-0.3, 0.3) * size * 0.3, z + R(-0.5, 0.5) * size * 0.4);
      q.vel.set(R(-1, 1), R(-0.2, 0.6), R(-1, 1)).multiplyScalar(size * 0.9 * R(0.3, 1));
      q.sq = R(0.75, 1); m.material.rotation = R(0, TAU); m.visible = true;
    }
  }
  update(dt) {
    for (const q of this.p) {
      if (!q.alive) continue;
      q.age += dt; const k = q.age / q.life, m = q.mesh;
      if (k >= 1) { q.alive = false; m.visible = false; m.material.opacity = 0; continue; }
      m.position.addScaledVector(q.vel, dt); q.vel.multiplyScalar(Math.exp(-dt * 1.7)); m.position.y += dt * 0.07;
      const r = q.r0 + (q.r1 - q.r0) * (1 - (1 - k) * (1 - k));
      m.scale.set(r * 2, r * 2 * q.sq, 1);
      m.material.opacity = 0.34 * smooth(0, 0.07, k) * (1 - smooth(0.4, 1, k));
    }
  }
  clear() { for (const q of this.p) { q.alive = false; q.mesh.visible = false; } }
}
