import * as THREE from 'three';
import { loft, tube, blob, merge, hash, smooth } from './kit.js';

/**
 * Cephalopod models (see src/groups/cephalopods.js, src/groups/pelagic.js, src/cephalopod-skin.js). Conventions of src/models/kit.js: head / arm tips +z, y up, x = left/right, vertex colours.
 * Two extra vertex attributes drive the skin shader (src/cephalopod-skin.js), written by tagCephalopod():
 *   aC   vec3  centre line of the arm / tentacle at this vertex (the vertex itself on every other part), so a whole ring of an arm moves as one and keeps its thickness
 *   aOc  vec4  x = how far out on an arm (0 root .. 1 tip, 0 off arms), y = per-arm phase (rad), z = 1 on skin that takes colour (0 on eyes, shell), w = 1 on the mantle / funnel that squeezes when jetting
 * blueRingedGeometry ~2100 triangles, nautilusGeometry ~2800.
 */

const C = (hex) => new THREE.Color(hex);
const TAU = Math.PI * 2;

/**
 * Merge `parts` and write aC / aOc. meta[i] = { skin = 1, mant = 0, arm?: { rows, sides, phase } } for parts[i]; an arm part is a kit tube with rows * sides + 1 vertices.
 */
export function tagCephalopod(parts, meta) {
  const counts = parts.map((g) => g.attributes.position.count), out = merge(parts), n = out.attributes.position.count, P = out.attributes.position.array;
  const aC = new Float32Array(n * 3), aO = new Float32Array(n * 4);
  let o = 0;
  parts.forEach((g, k) => {
    const m = meta[k] || {}, cnt = counts[k], skin = m.skin ?? 1, mant = m.mant ?? 0, arm = m.arm;
    for (let i = 0; i < cnt; i++) {
      const q = o + i; aC[q * 3] = P[q * 3]; aC[q * 3 + 1] = P[q * 3 + 1]; aC[q * 3 + 2] = P[q * 3 + 2];
      aO[q * 4 + 2] = skin; aO[q * 4 + 3] = mant;
    }
    if (arm) {
      const { rows, sides, phase } = arm;
      for (let j = 0; j < rows; j++) {
        let cx = 0, cy = 0, cz = 0;
        for (let s = 0; s < sides; s++) { const q = o + j * sides + s; cx += P[q * 3]; cy += P[q * 3 + 1]; cz += P[q * 3 + 2]; }
        cx /= sides; cy /= sides; cz /= sides;
        for (let s = 0; s < sides; s++) { const q = o + j * sides + s; aC[q * 3] = cx; aC[q * 3 + 1] = cy; aC[q * 3 + 2] = cz; aO[q * 4] = j / (rows - 1); aO[q * 4 + 1] = phase; }
      }
      const q = o + rows * sides; aO[q * 4] = 1; aO[q * 4 + 1] = phase;   // the closing cap vertex sits at the tip
    }
    o += cnt;
  });
  out.setAttribute('aC', new THREE.BufferAttribute(aC, 3)); out.setAttribute('aOc', new THREE.BufferAttribute(aO, 4));
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}

/** Ring-average centre of every row of a kit tube (rows * sides + 1 vertices): [[x, y, z] ...] */
const ringCentres = (g, rows, sides) => {
  const p = g.attributes.position, out = [];
  for (let j = 0; j < rows; j++) { let x = 0, y = 0, z = 0; for (let s = 0; s < sides; s++) { const i = j * sides + s; x += p.getX(i); y += p.getY(i); z += p.getZ(i); } out.push([x / sides, y / sides, z / sides]); }
  return out;
};

// ===================================================== BLUE-RINGED OCTOPUS (arm span ~1) =====================================================
/** Shader frame of the blue-ringed octopus: arm root centre (z), body height, arm length */
export const BLUERING_FRAME = { rc: [0, -0.01], y0: 0.05, armL: 0.42, sq: 0.07 };
const BLUE = [[0.1, 0.03, 0.03, 0.025, 0.06], [0.06, 0.06, 0.06, 0.045, 0.065], [0.0, 0.085, 0.085, 0.06, 0.07], [-0.07, 0.095, 0.1, 0.065, 0.075], [-0.14, 0.075, 0.085, 0.055, 0.075], [-0.2, 0.03, 0.04, 0.03, 0.07], [-0.225, 0.006, 0.008, 0.008, 0.068]];

/** Greater blue-ringed octopus (Hapalochlaena lunulata): small rounded sand-yellow mantle, big eyes, short stout arms. The blue rings are painted by the skin shader (they flash). */
export function blueRingedGeometry({ rings = 22, sides = 18 } = {}) {
  const sand = C(0xd0b06a), band = C(0x8a6a38), pale = C(0xeadbb0);
  const mantle = loft(BLUE, {
    rings, sides, back: 0xd0b06a, belly: 0xe6d6a8,
    colorFn: (c, { z, s, co }) => {
      const m = hash(Math.floor(z * 38), Math.floor((s + 1) * 5 + co * 3)), m2 = hash(Math.floor(z * 90) + 3, Math.floor((s + 1) * 9 + co * 5));
      c.lerp(band, 0.55 * smooth(0.55, 0.9, m) * smooth(-0.2, 0.4, s)); c.lerp(pale, 0.4 * smooth(0.8, 0.95, m2));
    },
  });
  const parts = [mantle], meta = [{ mant: 1 }];
  for (const sx of [1, -1]) {   // bulging eyes with golden iris and a horizontal slit pupil
    const e = [sx * 0.078, 0.117, 0.05];
    parts.push(blob(e, [0.034, 0.038, 0.038], 0xb08e4e, { w: 10, h: 7 })); meta.push({ skin: 0 });
    parts.push(blob([e[0] + sx * 0.014, e[1] + 0.003, e[2] + 0.014], [0.022, 0.026, 0.026], 0xd8b24a, { w: 8, h: 6 })); meta.push({ skin: 0 });
    parts.push(blob([e[0] + sx * 0.024, e[1] + 0.003, e[2] + 0.026], [0.006, 0.004, 0.016], 0x090604, { w: 6, h: 4 })); meta.push({ skin: 0 });
  }
  parts.push(tube([[0.02, 0.035, 0.07, 0.012], [0.026, 0.03, 0.095, 0.009], [0.03, 0.026, 0.11, 0.006]], { segs: 3, sides: 6, color: 0xc4a468 })); meta.push({ mant: 1 });   // siphon
  const th = [0.3, -0.3, 0.8, -0.8, 1.5, -1.5, 2.35, -2.35], ROWS = 11, SIDES = 6;
  th.forEach((a, i) => {
    const L = [0.42, 0.42, 0.44, 0.44, 0.42, 0.42, 0.38, 0.38][i], dx = Math.sin(a), dz = Math.cos(a), px = dz, pz = -dx, pts = [];
    const sw = (i % 2 ? -1 : 1) * (0.03 + 0.02 * hash(i, 5)), curl = (i % 2 ? -1 : 1) * 0.07;
    for (let k = 0; k <= 7; k++) {
      const t = k / 7, d = 0.045 + L * t, lat = sw * Math.sin(t * 3.4 + i) + curl * t * t * t;
      const r = 0.036 * Math.pow(1 - t, 0.8) + 0.003, y = r + 0.004 + 0.035 * Math.max(0, 1 - t * 4) + (t > 0.8 ? 0.06 * (t - 0.8) * (t - 0.8) * 14 : 0);
      pts.push([dx * d + px * lat, y, dz * d + pz * lat - 0.01, r]);
    }
    parts.push(tube(pts, { segs: ROWS, sides: SIDES, color: 0xd0b06a, colorFn: (c, { v, s }) => {
      const m = hash(Math.floor(v * 12) + i * 5, Math.floor((s + 1) * 2.5));
      c.lerp(band, 0.4 * smooth(0.55, 0.9, m) * smooth(-0.2, 0.8, s)); c.lerp(pale, 0.5 * smooth(0.3, -0.8, s));
    } }));
    meta.push({ arm: { rows: ROWS, sides: SIDES, phase: i * 2.4 + (i % 2) * 3.14 } });
  });
  return tagCephalopod(parts, meta);
}

// ===================================================== CHAMBERED NAUTILUS (shell + tentacles ~1) =====================================================
// The shell coils counter-clockwise in the y-z plane (z forward): from the tiny apex outward, over the back, to the aperture at the lower front. Model centred on the body.
const N_TURNS = 1.9, N_RE = 0.22, N_RHO = 0.118, N_GROW = 3;   // turns of the coil, centre-line radius and tube radius at the aperture, growth per turn
const N_AEND = 0.1 * Math.PI, N_CY = 0.2, N_CZ = -0.05;        // aperture angle (from the bottom), spiral centre
const NY = -0.16, NZ = -0.06;                                   // model offset so that the origin sits near the middle of the animal
const AP_Y = N_CY - N_RE * Math.cos(N_AEND) + NY, AP_Z = N_CZ + N_RE * Math.sin(N_AEND) + NZ;   // aperture centre
/** Shader frame of the nautilus: tentacle root (x, z), height of the tentacle roots, tentacle length, funnel height */
export const NAUTILUS_FRAME = { rc: [0, AP_Z + 0.163], y0: AP_Y - 0.027, armL: 0.32, sq: AP_Y - 0.09 };

export function nautilusGeometry({ segs = 44, sides = 12 } = {}) {
  const a0 = N_AEND - N_TURNS * TAU, pts = [], cen = [];
  for (let i = 0; i < segs; i++) {
    const k = i / (segs - 1), al = a0 + (N_AEND - a0) * k, g = Math.pow(N_GROW, (al - N_AEND) / TAU), R = N_RE * g, rho = Math.max(0.006, N_RHO * g);
    const y = N_CY - R * Math.cos(al), z = N_CZ + R * Math.sin(al); cen.push([y, z, R, al]);
    pts.push([0, y + NY, z + NZ, rho]);
  }
  const shell = tube(pts, { segs, sides, color: 0xf0e4cc });
  // nacre-white shell with brown flame stripes over the back (counter-shading): recoloured by the outward position of every vertex
  const col = shell.attributes.color, pos = shell.attributes.position, rc = ringCentres(shell, segs, sides), cr = C(0xf1e6cf), br = C(0xb4531f), dk = C(0x6e2c12), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const j = Math.min(segs - 1, Math.floor(i / sides)), [y, z, R, al] = cen[j], Rho = pts[j][3], ctr = rc[j];
    const ox = pos.getX(i) - ctr[0], oy = pos.getY(i) - ctr[1], oz = pos.getZ(i) - ctr[2];
    const ry = -Math.cos(al), rz = Math.sin(al), out = (oy * ry + oz * rz) / Math.max(1e-4, Rho), side = Math.abs(ox) / Math.max(1e-4, Rho);
    const u = (al - a0) / TAU * 15 + 0.6 * hash(Math.floor((al - a0) * 5), 2.2);   // stripes follow the growth lines
    const wave = Math.abs(((u % 1) + 1) % 1 - 0.5) * 2;                              // 0 .. 1 sawtooth across a stripe
    const stripe = smooth(0.3, 0.6, wave + 0.25 * (1 - side)) * smooth(-0.95, 0.25, out) * (1 - 0.35 * smooth(0.6, 1, side));
    c.copy(cr).lerp(br, 0.85 * stripe).lerp(dk, 0.3 * stripe * smooth(0.5, 0.95, out));
    if (j > segs - 4) c.lerp(cr, 0.7 * smooth(segs - 4, segs - 1, i / sides));   // pale lip of the aperture
    c.multiplyScalar(0.92 + 0.12 * hash(Math.floor(i / sides) * 3, i % sides));
    col.setXYZ(i, c.r, c.g, c.b);
  }
  shell.scale(0.86, 1, 1); shell.computeVertexNormals();
  const ay = AP_Y, az = AP_Z;   // aperture centre (the closing cap sits ahead of it)
  const parts = [shell], meta = [{ skin: 0 }];
  const hy = ay - 0.015, hz = az + 0.085;                              // head
  parts.push(blob([0, hy, hz], [0.105, 0.082, 0.1], 0xe8c9a8, { w: 12, h: 8 })); meta.push({ skin: 0 });
  parts.push(blob([0, hy + 0.062, hz + 0.01], [0.1, 0.05, 0.09], 0x9c3d26, { w: 12, h: 7 })); meta.push({ skin: 0 });   // the hood: dark red-brown, mottled
  for (const [px, py, pz, r] of [[0.04, 0.095, 0.02, 0.016], [-0.05, 0.09, 0.0, 0.014], [0.0, 0.1, -0.03, 0.012], [0.06, 0.082, -0.03, 0.011]]) { parts.push(blob([px, hy + py, hz + pz], [r, r * 0.5, r], 0xd9a878, { w: 6, h: 4 })); meta.push({ skin: 0 }); }
  for (const sx of [1, -1]) {                                           // simple pinhole eyes on the sides of the head
    parts.push(blob([sx * 0.1, hy + 0.012, hz + 0.0], [0.032, 0.036, 0.036], 0xead8c0, { w: 9, h: 6 })); meta.push({ skin: 0 });
    parts.push(blob([sx * 0.128, hy + 0.012, hz + 0.004], [0.012, 0.018, 0.018], 0x0a0807, { w: 7, h: 5 })); meta.push({ skin: 0 });
  }
  parts.push(tube([[0, hy - 0.06, hz - 0.02, 0.026], [0, hy - 0.085, hz - 0.045, 0.02], [0, hy - 0.098, hz - 0.075, 0.012]], { segs: 3, sides: 6, color: 0xd9b794 })); meta.push({ skin: 0, mant: 1 });   // funnel
  // ~36 tentacles (cirri) in two rings around the mouth: no suckers, pale with a hint of orange; they trail forward and a little down
  const T = 36, TS = 4, TR = 5;
  for (let i = 0; i < T; i++) {
    const ring = i < 22 ? 0 : 1, n = ring ? 14 : 22, k = ring ? i - 22 : i, a = (k / n) * TAU + ring * 0.2 + 0.25 * hash(i, 4);
    const rr = ring ? 0.045 : 0.085, ca = Math.cos(a), sa = Math.sin(a), x0 = ca * rr * 1.1, y0 = hy - 0.012 + sa * rr * 0.75, z0 = hz + 0.1 * Math.sqrt(Math.max(0.02, 1 - (x0 / 0.105) ** 2 - ((y0 - hy) / 0.082) ** 2)) - 0.025;
    const L = (ring ? 0.27 : 0.32) * (0.85 + 0.3 * hash(i, 9)), spread = ring ? 0.3 : 0.55, droop = 0.1 + 0.12 * (1 - sa) * 0.5, p = [];
    for (let q = 0; q < TR; q++) {
      const t = q / (TR - 1), r = 0.0125 * (1 - 0.7 * t);
      p.push([x0 + ca * spread * L * t * t * 0.9 + 0.012 * Math.sin(t * 4 + i), y0 + sa * spread * L * t * t * 0.7 - droop * L * t * t + 0.008 * Math.sin(t * 5 + i * 2), z0 + L * t * (1 - 0.15 * t), r]);
    }
    parts.push(tube(p, { segs: TR, sides: TS, color: 0xf0dcc2, colorFn: (c2, { v }) => { c2.lerp(C(0xe2a070), 0.4 * smooth(0.55, 1, v) * hash(i, 1)); } }));
    meta.push({ skin: 0, arm: { rows: TR, sides: TS, phase: a * 2 + i * 0.7 } });
  }
  const g = tagCephalopod(parts, meta);
  return g;
}
