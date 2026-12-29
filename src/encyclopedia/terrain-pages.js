/**
 * Encyclopedia "Terrain" tab: landforms, volcanic features, caves & arches, reefs, open-water areas, the sunken ruins, the islands and the polar sea (37 pages).
 * Page content: src/data/terrain-sheets.js (each entry documents its unlock `criterion`); the rules are below and
 * mirror those strings. Everything is read from the photo-shot descriptor (shot.landmarks / biomes / depth / coral / weed)
 * plus, for reef variants and camera height, the field around the sub at the moment of the snapshot.
 */
import { registerSection, enc } from './api.js';
import { bus } from '../bus.js';
import { TERRAIN_ENTRIES } from '../data/terrain-sheets.js';

registerSection({
  id: 'terrain',
  title: 'Terrain',
  unlockText: 'Photograph this kind of place, with the landform or the surroundings clearly in frame, to unlock the page.',
  entries: TERRAIN_ENTRIES.map((e) => ({ id: e.id, name: e.name, hint: e.hint, depth: e.depth, facts: e.facts.filter(([k]) => k !== 'Depth'), group: e.group, sheet: e.sheet })),   // the page itself already shows a Depth chip
});

const WHOLE = { x: 0, y: 0, frac: 1 };

/** nearest-biggest landmark of `type` within maxD metres filling at least minF of the frame: { x, y, frac } or null */
function lm(shot, type, maxD, minF = 0) {
  let best = null;
  for (const l of shot.landmarks || []) if (l.type === type && l.dist <= maxD && l.frac >= minF && (!best || l.frac > best.frac)) best = l;
  return best && { x: best.x, y: best.y, frac: Math.min(1, Math.max(0.15, best.frac)) };
}

/** a ruin subject (shot.landmarks entry of type 'ruin') of one of `kinds` within maxD metres filling at least minF of the frame: { x, y, frac } or null */
function ruin(shot, kinds, maxD, minF) {
  let best = null;
  for (const l of shot.landmarks || []) if (l.type === 'ruin' && kinds.includes(l.kind) && l.dist <= maxD && l.frac >= minF && (!best || l.frac > best.frac)) best = l;
  return best && { x: best.x, y: best.y, frac: Math.min(1, Math.max(0.15, best.frac)) };
}
/** the camera is inside a sunken city and at least two of its sights are in frame */
function cityView(shot, c) {
  const f = c.game.field.findFeature('ruincity', c.pos.x, c.pos.z, 200);
  if (!f || Math.hypot(f.x - c.pos.x, f.z - c.pos.z) > f.r) return null;
  const sights = (shot.landmarks || []).filter((l) => l.city && l.frac >= 0.12).sort((a, b) => b.frac - a.frac);
  return sights.length >= 2 ? { x: sights[0].x, y: sights[0].y, frac: Math.min(1, Math.max(0.15, sights[0].frac)) } : null;
}

/** a big reef the camera is inside of, or null (needs the raw feature for the lagoon / maze flags); p = where the picture was taken */
function reefAround(game, p) {
  for (const f of game.field.featuresNear(p.x, p.z, 0)) if (f.type === 'bigreef' && Math.hypot(f.x - p.x, f.z - p.z) < f.r) return f;
  return null;
}

/** at least six sea ice floes within 60 m inside the camera's view, the camera within 8 m of the waterline: { x, y, frac } (NDC centre of the field) or null */
const _fl = [];
function floeView(c) {
  const g = c.game, ice = g.ice, cam = g.camera;
  if (!ice || !ice.floesNear || Math.abs(cam.position.y - g.sea.waterline(cam.position.x, cam.position.z)) > 8) return null;
  ice.floesNear(cam.position.x, cam.position.z, 60, _fl);
  const T = g.THREE, fr = new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)), v = new T.Vector3();
  let n = 0, sx = 0, sy = 0;
  for (let i = 0; i < _fl.length; i += 8) {   // FLOE_STRIDE of src/seaice.js: x, z, radius, yaw, offset, three outline phases
    v.set(_fl[i], g.sea.waterline(_fl[i], _fl[i + 1]), _fl[i + 1]);
    if (!fr.containsPoint(v)) continue;
    v.project(cam); sx += v.x; sy += v.y; n++;
  }
  return n >= 6 ? { x: sx / n, y: sy / n, frac: 0.4 } : null;
}

/**
 * id -> (shot, bio, ctx) => { x, y, frac } | null.   ctx = { game, pos (where the picture was taken), depth (m), up (camera height above the seabed, m) }
 * Keep in step with `criterion` in src/data/terrain-sheets.js.
 */
export const RULES = {
  // landforms
  seamount: (s) => lm(s, 'seamount', 160, 0.3),
  dropoff: (s) => lm(s, 'dropoff', 110, 0.3),
  canyon: (s) => lm(s, 'canyon', 90, 0.25),
  trench: (s) => lm(s, 'trench', 130, 0.3),
  stacks: (s) => lm(s, 'stacks', 70, 0.2),
  bluehole: (s) => lm(s, 'bluehole', 90, 0.2),
  terrace: (s) => lm(s, 'terrace', 60, 0.2),
  garden: (s) => lm(s, 'garden', 60, 0.2),
  mushroom: (s) => lm(s, 'mushroom', 45, 0.15),
  // volcanic
  volcano: (s) => lm(s, 'volcano', 120, 0.15),
  caldera: (s) => lm(s, 'volcano', 45),
  magma: (s) => lm(s, 'magma', 100, 0.12),
  pillow: (s, b) => lm(s, 'magma', 35) || lm(s, 'volcano', 35) || (b.magma >= 0.5 ? WHOLE : null),
  basalt: (s) => lm(s, 'basalt', 60, 0.2),
  blacksmoker: (s, b, c) => (c.depth > 50 ? lm(s, 'vent', 70) : null),
  shallowvent: (s, b, c) => (c.depth < 50 ? lm(s, 'vent', 60) : null),
  // caves and arches
  arch: (s) => lm(s, 'arch', 60, 0.1),
  bridge: (s) => lm(s, 'bridge', 70, 0.15),
  cave: (s) => lm(s, 'cave', 50, 0.1),
  // reefs
  bigreef: (s) => lm(s, 'bigreef', 160, 0.3),
  lagoon: (s, b, c) => { const f = reefAround(c.game, c.pos); return f && f.f.lagoon && Math.hypot(f.x - c.pos.x, f.z - c.pos.z) < f.r * 0.9 ? WHOLE : null; },
  maze: (s, b, c) => { const f = reefAround(c.game, c.pos); return f && f.f.maze ? WHOLE : null; },
  // areas
  open: (s, b, c) => (b.open >= 0.55 && c.up >= 14 && c.depth > 12 ? WHOLE : null),
  sandplain: (s, b, c) => (b.open >= 0.45 && b.meadow < 0.3 && c.up <= 9 && c.depth > 10 && (s.coral || 0) < 6 ? WHOLE : null),
  reefflat: (s, b) => (b.reef >= 0.45 && b.bigreef < 0.3 && (s.coral || 0) >= 6 ? WHOLE : null),
  meadow: (s, b, c) => (c.up <= 15 && c.game.field.meadowAt(c.pos.x, c.pos.z) >= 0.3 ? WHOLE : lm(s, 'meadow', 70, 0.25) && WHOLE),
  deepdark: (s, b) => (b.deep >= 0.6 && s.depth >= 40 ? WHOLE : null),
  trenchfloor: (s, b) => (b.trench >= 0.5 && s.depth >= 40 ? lm(s, 'trench', 60) && WHOLE : null),
  // ruins
  ruinstatue: (s) => ruin(s, ['statue', 'colossus'], 70, 0.2),
  ruincolumns: (s) => ruin(s, ['column', 'toppled', 'columns'], 60, 0.2),
  ruincity: (s, b, c) => cityView(s, c),
  // islands (biomes-islands.js): shot.landmarks holds an island within 800 m of the camera (photo.js), seen from above the waves or from under them
  islet: (s) => lm(s, 'islet', 400, 0.08),
  volisland: (s) => lm(s, 'volisland', 850, 0.12),
  cay: (s) => lm(s, 'cay', 600, 0.08),
  mangrove: (s) => lm(s, 'mangrove', 400, 0.06),
  // polar sea (biomes-ice.js, seaice.js): an iceberg within 700 m (shot.landmarks, like the islands), a field of floes in the camera's view
  iceberg: (s) => lm(s, 'iceberg', 700, 0.08),
  seaice: (s, b, c) => floeView(c),
};

/** every terrain page this shot qualifies for: [[id, { x, y, frac }], ...] */
export function terrainHits(shot, game) {
  const bio = new Proxy(shot.biomes || {}, { get: (o, k) => o[k] || 0 });
  const e = shot.eye, p = e ? { x: e[0], y: e[1], z: e[2] } : game.active.pos, ctx = { game, pos: p, depth: shot.depth, up: p.y - game.field.heightAt(p.x, p.z) };   // shot.eye: the camera's own position (the mini sub may be home again by the time the picture is stored)
  const hits = [];
  for (const id in RULES) { const at = RULES[id](shot, bio, ctx); if (at) hits.push([id, at]); }
  return hits;
}

export default {
  name: 'terrain',
  init(game) {
    game.terrainHits = (shot) => terrainHits(shot, game).map(([id]) => id);   // debug: pages a shot descriptor qualifies for (call right after staging the view)
    bus.on('snapshot', ({ rec, shot }) => {
      const sh = shot || (rec && rec.shot);
      if (!sh) return;
      for (const [id, at] of terrainHits(sh, game)) Promise.resolve(enc.unlock('terrain', id, rec, at)).catch((e) => console.warn('terrain unlock failed', e));
    });
  },
};
