import * as THREE from 'three';
import { sea } from './sea.js';

/**
 * Whale blows: a pool of soft white puffs thrown up from the waterline in a narrow cone, falling back as mist (one Points draw call).
 * `emit(x, z, len, dirX, dirZ)` fires one blow for an animal of `len` metres (a humpback's is ~3 m tall, a blue whale's ~9 m); `update(dt, light)` moves the puffs (light 0..1 dims them at night).
 */
const N = 220, PER = 28;
const _c = new THREE.Color();
export class Spouts {
  constructor(scene) {
    this.i = 0; this.live = 0;
    this.p = new Float32Array(N * 3); this.v = new Float32Array(N * 3); this.age = new Float32Array(N).fill(99); this.life = new Float32Array(N).fill(1);
    this.size = new Float32Array(N); this.alpha = new Float32Array(N); this.base = new Float32Array(N); this.k = new Float32Array(N).fill(1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.uScale = { value: 800 }; this.uCol = { value: new THREE.Color(1, 1, 1) };
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: this.uScale, uCol: this.uCol }, transparent: true, depthWrite: false,
      vertexShader: `attribute float aSize; attribute float aAlpha; uniform float uScale; varying float vA;
        void main(){ vA=aAlpha; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(aSize*uScale/max(-mv.z,0.1),1.,140.); }`,
      fragmentShader: `uniform vec3 uCol; varying float vA;
        void main(){ vec2 c=gl_PointCoord-.5; float r=length(c)*2.; if(r>1.) discard; float a=(1.-r*r)*(1.-r*.4)*vA; gl_FragColor=vec4(uCol,a);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = 4; scene.add(this.points); this.g = g;
  }
  /** one blow at the waterline under (x, z); lean = (dirX, dirZ) a little downwind-ish drift */
  emit(x, z, len, dx = 0, dz = 0) {
    const r = Math.random, h = Math.sqrt(len / 15) * 6.4, y0 = sea.waterline(x, z) + 0.15;   // launch speed: a ~15 m whale blows ~3 m high (v^2 / 2g)
    for (let m = 0; m < PER; m++) {
      const i = this.i, j = i * 3; this.i = (i + 1) % N;
      const a = r() * 6.2832, spread = r() * 0.16 * (0.4 + m / PER), up = h * (0.65 + 0.45 * r());
      this.p[j] = x + Math.cos(a) * 0.05 * len * 0.1; this.p[j + 1] = y0; this.p[j + 2] = z + Math.sin(a) * 0.05 * len * 0.1;
      this.v[j] = Math.cos(a) * spread * up + dx * 0.4; this.v[j + 1] = up; this.v[j + 2] = Math.sin(a) * spread * up + dz * 0.4;
      this.age[i] = -r() * 0.12; this.life[i] = 1.0 + r() * 0.9; this.base[i] = len * (0.026 + r() * 0.02); this.k[i] = 1 + len * 0.02;
    }
  }
  update(dt, light = 1) {
    this.uCol.value.setRGB(0.9, 0.96, 1).multiplyScalar(0.28 + 0.72 * light);
    let live = 0;
    for (let i = 0; i < N; i++) {
      const j = i * 3; this.age[i] += dt;
      const a = this.age[i] / this.life[i];
      if (a >= 1 || this.age[i] < 0) { this.alpha[i] = 0; this.size[i] = 0; if (this.age[i] >= 0) continue; live++; continue; }
      live++;
      this.v[j] *= Math.exp(-dt * 0.9); this.v[j + 2] *= Math.exp(-dt * 0.9); this.v[j + 1] -= 9.81 * dt * 0.8;
      this.p[j] += this.v[j] * dt; this.p[j + 1] += this.v[j + 1] * dt; this.p[j + 2] += this.v[j + 2] * dt;
      this.size[i] = this.base[i] * (1 + a * 2.4) * this.k[i];
      this.alpha[i] = 0.8 * (a < 0.12 ? a / 0.12 : 1 - (a - 0.12) / 0.88) * (1 - a * 0.4);
    }
    this.live = live;
    this.points.visible = live > 0;
    if (live) { this.g.attributes.position.needsUpdate = true; this.g.attributes.aSize.needsUpdate = true; this.g.attributes.aAlpha.needsUpdate = true; }
  }
}
