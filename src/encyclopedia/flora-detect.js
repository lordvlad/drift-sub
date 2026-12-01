import * as THREE from 'three';
import { FLORA } from '../templates.js';
import { CS } from '../terrain.js';
import { FLORA_SHEETS } from '../data/flora-sheets.js';

const p = new THREE.Vector3();
const r2 = (x) => Math.round(x * 100) / 100;
const MAX_DIST = 45, MAX_TESTED = 140, MAX_ENTRIES = 8;
const SOLID = new Set(['brain-coral', 'star-coral', 'table-coral', 'sea-fan', 'pillar-coral', 'porites'].map((id) => FLORA.indexOf(id)));   // big opaque-ish kinds that hide what is behind them

/**
 * Price base of each kind (pearls; same scale as a species' `value`, see photo.js): meadow grasses next to nothing, showy reef builders a little more,
 * the slow-growing or out-of-the-way ones (organ-pipe, pillar coral, giant kelp) more again, vent life the most.
 */
export const FLORA_VALUE = {
  staghorn: 2, 'blue-coral': 2.5, 'brain-coral': 2.5, 'star-coral': 2, 'table-coral': 3, 'organ-pipe': 4, 'tube-sponge': 2.5, 'sea-fan': 3, anemone: 3,
  'pillar-coral': 5, porites: 2.5, 'soft-coral': 2.5, 'sea-whip': 2.5, seagrass: 1, eelgrass: 1, sargassum: 1.5, 'red-algae': 1.5, 'giant-kelp': 3,
  'tube-worm': 7, 'microbial-mat': 4,
};

/** recognisable in a picture: one clearly in frame (>= 6 % of the frame height), or a patch of 5+ with the nearest at >= 3 % */
export const floraSeen = (f) => (f.count >= 1 && f.frac >= 0.06) || (f.count >= 5 && f.frac >= 0.03);

/**
 * Flora visible in the current camera frame, from the chunks' `flora` arrays (x, y, z, size, kind; see terrain.js / templates.js FLORA).
 * Returns [{ id, name, count, x, y, frac, near }] sorted by frac, at most 8: `count` = unoccluded plants whose centre is inside the frame within 45 m,
 * `frac` = apparent size (extent / frame height) of the most prominent one, (x, y) its NDC position, `near` = distance to the closest (m), `name` English.
 * `occluded(field, camPos, point)` is the seabed line-of-sight test from photo.js.
 */
export function detectFlora(camera, terrain, field, tanH, occluded) {
  const cp = camera.position, ccx = Math.floor(cp.x / CS), ccz = Math.floor(cp.z / CS), cand = [];
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const ch = terrain.chunks.get(terrain.key(ccx + dx, ccz + dz)); if (!ch || !ch.flora) continue;
    const a = ch.flora;
    for (let i = 0; i < a.length; i += 5) {
      const size = a[i + 3], cy = a[i + 1] + size * 0.5, ox = a[i] - cp.x, oy = cy - cp.y, oz = a[i + 2] - cp.z;
      const d = Math.sqrt(ox * ox + oy * oy + oz * oz);
      if (d > MAX_DIST || d < 0.6) continue;
      const frac = size / d / tanH;
      if (frac < 0.012) continue;
      p.set(a[i], cy, a[i + 2]).project(camera);
      if (!(p.z > -1 && p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1)) continue;
      cand.push({ k: a[i + 4], x: p.x, y: p.y, frac, d, wx: a[i], wy: a[i + 1] + size * 0.8, wz: a[i + 2] });
    }
  }
  if (!cand.length) return [];
  cand.sort((u, v) => v.frac - u.frac);
  const blockers = cand.filter((c) => c.frac >= 0.45 && SOLID.has(c.k)), asp = camera.aspect || 1;
  const hidden = (c) => blockers.some((b) => b !== c && b.d < c.d * 0.8 && b.frac > c.frac && Math.hypot((b.x - c.x) * asp, b.y - c.y) < 0.8 * b.frac);   // behind a big foreground coral
  const by = new Map();
  for (let i = 0; i < cand.length && i < MAX_TESTED; i++) {
    const c = cand[i];
    if (hidden(c) || occluded(field, cp, p.set(c.wx, c.wy, c.wz))) continue;
    let e = by.get(c.k);
    if (!e) by.set(c.k, e = { k: c.k, count: 0, score: -1, x: 0, y: 0, frac: 0, near: 1e9 });
    e.count++; if (c.d < e.near) e.near = c.d;
    const s = c.frac * (1 - 0.35 * Math.hypot(c.x * 0.85, c.y) / 1.3);   // prominent and not at the frame edge
    if (s > e.score) { e.score = s; e.x = c.x; e.y = c.y; e.frac = c.frac; }
  }
  return [...by.values()].sort((u, v) => v.frac - u.frac).slice(0, MAX_ENTRIES)
    .map((e) => ({ id: FLORA[e.k], name: FLORA_SHEETS[FLORA[e.k]].name, count: e.count, x: r2(e.x), y: r2(e.y), frac: Math.round(e.frac * 1000) / 1000, near: Math.round(e.near) }));
}
