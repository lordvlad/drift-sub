/**
 * Iceberg geometry: the mesh of a berg is the zero set of `bergF` (src/biomes-ice.js) turned into triangles by naive surface nets (one vertex per cell the surface passes
 * through, at the mean of its edge crossings; a quad per grid edge with a sign change), built in time slices (`makeJob(...).step(until)`), plus the small floating
 * pieces (bergy bits, growlers) and the sea-ice floe plate.
 * Colours are baked per vertex (white ice with blue crevices above the waterline, turquoise to deep blue ice under it); the glow of the ice under water is added by the
 * material (`iceMaterial`: object-space height `vLY`, the resting waterline is 0).
 */
import * as THREE from 'three';
import { bergF, bergBox, vn3 } from '../biomes-ice.js';

const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };
const mix = (a, b, t) => a + (b - a) * t;

/** vertex colour of the berg at a berg-local point with outward normal (nx, ny, nz): writes o[0..2] (linear-ish, the material's vertex colours) */
export function iceColor(f, x, y, z, nx, ny, nz, o) {
  const rid = 1 - Math.abs(vn3(x * 0.085 + f.o, y * 0.11, z * 0.085, f.s + 23)), rid2 = 1 - Math.abs(vn3(x * 0.21, y * 0.25 + f.o, z * 0.21, f.s + 29));
  const v = 0.93 + 0.07 * vn3(x * 0.3, y * 0.3, z * 0.3, f.s + 31);
  let r, g, b;
  if (y > -0.35) {
    // above the waterline: white, blue crevices (thin ridged lines of the noise), a turquoise wet foot, steep walls a little bluer
    r = 0.93 * v; g = 0.965 * v; b = 1.0 * v;
    const crev = Math.max(sstep(0.8, 0.96, rid), 0.7 * sstep(0.88, 0.985, rid2)) * (0.45 + 0.55 * (1 - Math.max(0, ny)));
    r = mix(r, 0.36, crev); g = mix(g, 0.62, crev); b = mix(b, 0.9, crev);
    const wall = 1 - Math.max(0, Math.min(1, ny * 2.2)); r = mix(r, r * 0.9, wall * 0.5); g = mix(g, g * 0.95, wall * 0.5);
    const foot = 1 - sstep(0, 2.2, y); r = mix(r, 0.52, foot * 0.55); g = mix(g, 0.84, foot * 0.55); b = mix(b, 0.9, foot * 0.55);
  } else {
    const d = Math.min(1, -y / Math.max(30, f.D * 0.8));
    r = mix(0.36, 0.1, d) * v; g = mix(0.76, 0.42, d) * v; b = mix(0.84, 0.74, d) * v;
    const lite = sstep(0.74, 0.97, rid) * 0.35 + 0.15 * (nx * 0 + Math.max(0, -ny));   // brighter veins, brighter ceilings of the tunnels
    r += lite * 0.5; g += lite * 0.8; b += lite * 0.8;
  }
  o[0] = r; o[1] = g; o[2] = b;
}

/** a surface nets job for the berg record `f` at cell size `g` (m); `step(until)` returns true when `geometry` is ready */
export function makeJob(f, g, withColors = true) {
  const box = bergBox(f), ox = Math.floor(-box[0] / g) * g, oy = Math.floor(box[1] / g) * g, oz = Math.floor(-box[3] / g) * g;
  const nx = Math.ceil((box[0] - ox) / g) + 1, ny = Math.ceil((box[2] - oy) / g) + 1, nz = Math.ceil((box[3] - oz) / g) + 1;
  const sx = nx + 1, sy = ny + 1, F = new Float32Array(sx * sy * (nz + 1));
  const job = { f, g, ox, oy, oz, nx, ny, nz, F, phase: 0, k: 0, j: 0, geometry: null, verts: 0, tris: 0 };
  let cellV = null, pos = null, nor = null, col = null, idx = null, ci = 0, cj = 0, ck = 0, nv = 0, ni = 0, ei = 0, ej = 0, ek = 0, qi = null;
  const c = [0, 0, 0], e = g * 0.5;
  const CX = [0, 1, 0, 1, 0, 1, 0, 1], CY = [0, 0, 1, 1, 0, 0, 1, 1], CZ = [0, 0, 0, 0, 1, 1, 1, 1];
  const EDG = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];   // 12 edges as corner pairs
  const at = (i, j, k) => i + sx * (j + sy * k);
  const val = new Float32Array(8);
  job.step = function step(until) {
    if (job.phase === 0) {   // the field at every lattice point, one row at a time
      for (; job.k <= nz; job.k++) {
        for (; job.j <= ny; job.j++) {
          const y = oy + job.j * g, z = oz + job.k * g, base = at(0, job.j, job.k);
          for (let i = 0; i <= nx; i++) F[base + i] = bergF(f, ox + i * g, y, z);
          if (performance.now() > until) { job.j++; return false; }
        }
        job.j = 0;
      }
      job.phase = 1; job.k = 0; job.j = 0;
      cellV = new Int32Array(nx * ny * nz).fill(-1);
      pos = []; nor = []; col = []; idx = [];
    }
    if (job.phase === 1) {   // one vertex in every cell the surface crosses
      for (; ck < nz; ck++) {
        for (; cj < ny; cj++) {
          for (; ci < nx; ci++) {
            let m = 0;
            for (let q = 0; q < 8; q++) { const v = F[at(ci + CX[q], cj + CY[q], ck + CZ[q])]; val[q] = v; if (v < 0) m |= 1 << q; }
            if (m === 0 || m === 255) continue;
            let sxp = 0, syp = 0, szp = 0, n = 0;
            for (let q = 0; q < 24; q += 2) {
              const a = EDG[q], b = EDG[q + 1], va = val[a], vb = val[b];
              if ((va < 0) === (vb < 0)) continue;
              const t = va / (va - vb);
              sxp += CX[a] + (CX[b] - CX[a]) * t; syp += CY[a] + (CY[b] - CY[a]) * t; szp += CZ[a] + (CZ[b] - CZ[a]) * t; n++;
            }
            const x = ox + (ci + sxp / n) * g, y = oy + (cj + syp / n) * g, z = oz + (ck + szp / n) * g;
            // normal: the gradient of the field at the vertex (central differences over half a cell)
            let gx = bergF(f, x + e, y, z) - bergF(f, x - e, y, z), gy = bergF(f, x, y + e, z) - bergF(f, x, y - e, z), gz = bergF(f, x, y, z + e) - bergF(f, x, y, z - e);
            const l = Math.hypot(gx, gy, gz) || 1; gx /= l; gy /= l; gz /= l;
            cellV[ci + nx * (cj + ny * ck)] = nv++;
            pos.push(x, y, z); nor.push(gx, gy, gz);
            if (withColors) { iceColor(f, x, y, z, gx, gy, gz, c); col.push(c[0], c[1], c[2]); }
          }
          ci = 0;
          if (performance.now() > until) { cj++; return false; }
        }
        cj = 0;
      }
      job.phase = 2; ei = 0; ej = 0; ek = 0;
    }
    // faces: a quad for every lattice edge with a sign change (the four cells around the edge)
    const V = (i, j, k) => cellV[i + nx * (j + ny * k)];
    const quad = (a, b, c2, d, flip) => {
      if (a < 0 || b < 0 || c2 < 0 || d < 0) return;
      if (flip) idx.push(a, c2, b, a, d, c2); else idx.push(a, b, c2, a, c2, d);
    };
    for (; ek <= nz; ek++) {
      for (; ej <= ny; ej++) {
        for (; ei <= nx; ei++) {
          const v0 = F[at(ei, ej, ek)] < 0;
          // edge along x (ei -> ei + 1)
          if (ei < nx && ej > 0 && ek > 0 && ej < ny && ek < nz && v0 !== (F[at(ei + 1, ej, ek)] < 0)) quad(V(ei, ej - 1, ek - 1), V(ei, ej, ek - 1), V(ei, ej, ek), V(ei, ej - 1, ek), v0);
          // edge along y
          if (ej < ny && ei > 0 && ek > 0 && ei < nx && ek < nz && v0 !== (F[at(ei, ej + 1, ek)] < 0)) quad(V(ei - 1, ej, ek - 1), V(ei - 1, ej, ek), V(ei, ej, ek), V(ei, ej, ek - 1), v0);
          // edge along z
          if (ek < nz && ei > 0 && ej > 0 && ei < nx && ej < ny && v0 !== (F[at(ei, ej, ek + 1)] < 0)) quad(V(ei - 1, ej - 1, ek), V(ei, ej - 1, ek), V(ei, ej, ek), V(ei - 1, ej, ek), v0);
        }
        ei = 0;
        if (performance.now() > until) { ej++; return false; }
      }
      ej = 0;
    }
    // the winding follows the gradient: flip any triangle that looks inward
    const P = pos, N = nor, I = idx;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, d = I[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2];
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      if (fx * (N[a] + N[b] + N[d]) + fy * (N[a + 1] + N[b + 1] + N[d + 1]) + fz * (N[a + 2] + N[b + 2] + N[d + 2]) < 0) { const q = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = q; }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N), 3));
    if (withColors) geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    geo.setIndex(new THREE.BufferAttribute(nv > 65535 ? new Uint32Array(I) : new Uint16Array(I), 1));
    geo.computeBoundingSphere();
    job.geometry = geo; job.verts = nv; job.tris = I.length / 3; job.phase = 3;
    pos = nor = col = idx = cellV = null; job.F = null;
    return true;
  };
  return job;
}

/** the ice material (Lambert + vertex colours): under the waterline (object y < 0) a green-blue glow that fades with depth and a rim light, strength `uGlow` (shared, set by the feature from the daylight) */
export const iceU = { uGlow: { value: 1 } };
/** patch a Lambert shader with the under-water ice glow (`vLY` = the object-space height) */
export function patchIce(shader) {
  shader.uniforms.uGlow = iceU.uGlow;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vLY; varying vec3 vOP;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLY = position.y; vOP = position;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vLY; varying vec3 vOP; uniform float uGlow;')
    .replace('#include <color_fragment>', `#include <color_fragment>
{ // above the waterline: thin curving blue crevices at pixel scale, faint layering of the firn, a brighter white
  float ab = smoothstep(-0.2, 0.5, vLY);
  vec3 q = vOP;
  float n1 = sin(q.x * 0.9 + sin(q.z * 0.7 + q.y * 0.5) * 1.7) + sin(q.z * 1.1 + sin(q.x * 0.6 - q.y * 0.8) * 1.9) + sin(q.y * 1.3 + sin(q.x * 0.5 + q.z * 0.4) * 2.0);
  float ln = 1.0 - smoothstep(0.0, 0.1, abs(n1));
  float lay = 0.5 + 0.5 * sin(q.y * 4.2 + sin(q.x * 0.3 + q.z * 0.25) * 2.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.68, 0.96), ln * 0.55 * ab);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.95, 0.96), ln * 0.3 * (1.0 - ab) * (0.4 + 0.6 * lay));   // under the water: bright veins
  diffuseColor.rgb *= 1.0 + ab * (0.14 - 0.05 * lay);
}`)
    .replace('#include <opaque_fragment>', `{
  float under = 1.0 - smoothstep(-0.3, 0.4, vLY);
  float deep = exp(min(vLY, 0.0) * 0.03);
  vec3 gl = mix(vec3(0.02, 0.15, 0.30), vec3(0.04, 0.34, 0.38), deep);
  vec3 vd = normalize(vViewPosition);
  float fr = pow(1.0 - clamp(abs(dot(normalize(vNormal), vd)), 0.0, 1.0), 2.2);
  outgoingLight += gl * uGlow * under * (0.55 + 0.9 * fr);
}
#include <opaque_fragment>`);
}
export function iceMaterial() {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = patchIce;
  mat.customProgramCacheKey = () => 'iceberg';
  return mat;
}

/** a lumpy bergy bit: a squashed, dented icosahedron (white above the waterline, pale blue under), unit size, the resting waterline at y = 0 */
export function bitGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position, n = p.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + 0.22 * vn3(x * 1.9, y * 1.9, z * 1.9, 77) + 0.1 * vn3(x * 4.1, y * 4.1, z * 4.1, 79);
    const yy = y * k * 0.62 - 0.1;
    p.setXYZ(i, x * k, yy, z * k);
    if (yy > -0.05) { col[i * 3] = 0.94; col[i * 3 + 1] = 0.97; col[i * 3 + 2] = 1; } else { col[i * 3] = 0.5; col[i * 3 + 1] = 0.82; col[i * 3 + 2] = 0.9; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * One floe plate: a flat N-gon disc of radius 1 (16 vertices for the small plates, 32 for the big ones), top at y = +0.3, underside at -0.7 (the instance scales y by the thickness in metres, so 30 %
 * of a plate is above the waterline), the vertices on the unit circle: the vertex shader (features/seaice.js) pushes each one out to the plate's own outline `rimR` and turns it by the yaw.
 * Attributes: position (x, y, z; x, z in units of the radius), normal, color (white top, pale blue sides and underside).
 */
export function floeGeometry(N = 16) {
  const P = [], C = [], I = [], NR = [];
  P.push(0, 0.3, 0); NR.push(0, 1, 0); C.push(0.97, 0.985, 1);
  P.push(0, -0.7, 0); NR.push(0, -1, 0); C.push(0.55, 0.82, 0.92);
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2, x = Math.cos(a), z = Math.sin(a);
    P.push(x * 0.94, 0.3, z * 0.94); NR.push(0, 1, 0); C.push(0.93, 0.96, 1);   // top rim (2 + 4i), inset: a rounded edge
    P.push(x, 0.22, z); NR.push(x, 0.3, z); C.push(0.78, 0.9, 0.97);   // side top (3 + 4i)
    P.push(x * 0.93, -0.7, z * 0.93); NR.push(x, 0, z); C.push(0.5, 0.78, 0.9);   // side bottom (4 + 4i)
    P.push(x * 0.93, -0.7, z * 0.93); NR.push(0, -1, 0); C.push(0.5, 0.8, 0.9);   // bottom rim (5 + 4i)
  }
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N, tr = (k) => 2 + 4 * k, st = (k) => 3 + 4 * k, sb = (k) => 4 + 4 * k, br = (k) => 5 + 4 * k;   // the rim vertices are pushed four per step: top, side top, side bottom, bottom
    I.push(0, tr(j), tr(i));
    I.push(tr(i), tr(j), st(j), tr(i), st(j), st(i));
    I.push(st(i), st(j), sb(j), st(i), sb(j), sb(i));
    I.push(1, br(i), br(j));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(NR, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  return g;
}
