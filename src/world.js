import { createNoise } from './noise.js';
import { createBiomes, PROFILES, PROFILE_IDS, CELL } from './biomes.js';
import { createRegions } from './regions.js';
import { registerSetting } from './settings.js';
import { blend2 } from './world-size.js';

/** debug setting 'places.depthbias' (m, added to every profile's mean depth; negative = deeper; the id prefix makes biomes.js drop its caches, features/debug.js rebuilds the terrain) */
let DEPTH_BIAS = 0;
registerSetting({ id: 'places.depthbias', group: 'World', label: 'Terrain depth bias (m, negative = deeper seabed)', type: 'number', min: -40, max: 40, step: 1, value: 0, apply: (v) => { DEPTH_BIAS = v; } });

const BY_ID = []; for (const p of Object.values(PROFILES)) BY_ID[p.id] = p;

const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Pure, deterministic seabed field: everything is a function of (seed, the profile of each region, x, z). The only stored state is the small table
 * of regions (regions.js): the active submarine kind (profile) steers the terrain character and which places (landmarks) occur in ground generated
 * from now on, while ground that was already generated keeps its profile; see biomes.js.
 */
export function createField(seed) {
  const n1 = createNoise(seed), n2 = createNoise(seed + 101), n3 = createNoise(seed + 202), n4 = createNoise(seed + 303), n5 = createNoise(seed + 404);
  const fbm = (n, x, y, oct) => {
    let a = 1, f = 1, s = 0, m = 0;
    for (let i = 0; i < oct; i++) { s += n(x * f, y * f) * a; m += a; a *= 0.5; f *= 2.03; }
    return s / m;
  };
  // The base fields are functions of position on the infinite plane (noise is not periodic); `blend2` (world-size.js) makes each one periodic with the world: inside |x|, |z| < HALF - BLEND it is
  // the raw field, in the band along +-HALF it cross-fades with the raw field one lap away, so the seam has neither a step nor a kink and the area around the origin is bit-identical to the endless world.
  const wobbleRaw = (x, z) => n5(x * 0.0061 + 13, z * 0.0061 - 5);
  const R = createRegions(BY_ID, (x, z) => blend2(wobbleRaw, x, z));   // which profile made each 256 m cell (regions.js)
  const reefRawP = (P, x, z) => sstep(0.3 - P.reef, 0.6 - P.reef, n4(x * 0.003 + 700, z * 0.003 - 200));
  const rockRawP = (P, x, z) => sstep(0.3 - P.rock, 0.7 - P.rock, n3(x * 0.0045 - 300, z * 0.0045 + 120));
  /** a per-cell quantity of the base seabed: the profile's own value, or the weighted mix over a profile border (R.at fills R.ids / R.ws) */
  const mix = (raw, x, z) => {
    const P = R.at(x, z);
    if (P) return raw(P, x, z);
    let v = 0; for (let i = 0; i < R.n; i++) v += R.ws[i] * raw(BY_ID[R.ids[i]], x, z);
    return v;
  };
  // heightAt / rockAt / reefAt / biomeAt at the same point (terrain vertices, biomeAt) share one noise evaluation each: one-entry memos
  let rkX = NaN, rkZ = NaN, rkV = 0, rfX = NaN, rfZ = NaN, rfV = 0;
  const rockRaw = (x, z) => { if (x === rkX && z === rkZ) return rkV; const v = mix(rockRawP, x, z); rkX = x; rkZ = z; rkV = v; return v; };
  const reefRaw = (x, z) => { if (x === rfX && z === rfZ) return rfV; const v = mix(reefRawP, x, z); rfX = x; rfZ = z; rfV = v; return v; };
  const weedRaw = (x, z) => sstep(0.1, 0.5, n2(x * 0.0065 + 31, z * 0.0065 + 8));
  const rockBase = (x, z) => blend2(rockRaw, x, z);
  const reefBase = (x, z) => blend2(reefRaw, x, z);
  const weedAt = (x, z) => blend2(weedRaw, x, z);
  const grainRaw = (x, z, k, ox, oz) => n1(x * k + ox, z * k + oz);
  /** the ground-colour grain noise n1(x * k + ox, z * k + oz) made periodic with the world (a frame coordinate x, z in; `field.noise` is the raw noise on the plane) */
  const grain = (x, z, k, ox, oz) => blend2(grainRaw, x, z, k, ox, oz);
  /** seabed of one profile without any landmark shaping; rm / reef are that profile's own rock and reef weights at (x, z) */
  function heightP(P, x, z, rm, reef) {
    let h = -64 + P.bias + DEPTH_BIAS + fbm(n1, x * 0.0021, z * 0.0021, 3) * 44 * P.amp;
    if (P.shelf) h += P.shelf * 11 * Math.tanh(n5(x * 0.0017 + 40, z * 0.0017 - 90) * 3);   // long gentle shelves
    h += fbm(n2, x * 0.011, z * 0.011, 3) * 5 * P.detail;
    if (rm !== 0) {   // (a zero factor adds exactly 0: the ridge noise is not needed)
      const ridge = 1 - Math.abs(n3(x * 0.0105 + 9, z * 0.0105 - 4));
      h += rm * (ridge * ridge * ridge * 18 * (0.4 + 0.6 * P.detail) - 3);
    }
    if (reef !== 0) h += reef * 0.7 * (-23 + fbm(n4, x * 0.03, z * 0.03, 2) * 3 - h);
    h += n1(x * 0.09, z * 0.07) * 0.22 * (1 - rm * 0.7);
    return Math.min(h, -6);
  }
  /** seabed without any landmark shaping: the cell's profile, or the weighted mix of the profiles within the border band */
  function heightRaw(x, z) {
    const P = R.at(x, z);
    if (P) return heightP(P, x, z, rockRaw(x, z), reefRaw(x, z));
    let h = 0;
    for (let i = 0; i < R.n; i++) { const Q = BY_ID[R.ids[i]]; h += R.ws[i] * heightP(Q, x, z, rockRawP(Q, x, z), reefRawP(Q, x, z)); }   // (no R.at inside: the weights stay valid)
    return h;
  }
  const heightBase = (x, z) => blend2(heightRaw, x, z);
  const B = createBiomes(seed, { height: heightBase, rock: rockBase, reef: reefBase, n: { n1, n2, n3, n4, n5 }, regions: R });
  const heightAt = (x, z) => B.height(x, z, heightBase(x, z));   // biomes.js caps the seabed at -6 m except inside an island
  const rockAt = (x, z) => B.rock(x, z, rockBase(x, z));
  const reefAt = (x, z) => B.reef(x, z, reefBase(x, z));
  function normalAt(x, z, out) {
    const e = 0.7;
    const dx = heightAt(x + e, z) - heightAt(x - e, z);
    const dz = heightAt(x, z + e) - heightAt(x, z - e);
    const l = Math.hypot(dx, 2 * e, dz);
    out[0] = -dx / l; out[1] = (2 * e) / l; out[2] = -dz / l;
    return out;
  }

  const smoothstep = sstep;
  /** biome weights 0..1: { reef, bigreef, open, deep, vent, magma, cave, trench, wreck } */
  function biomeAt(x, z, out) {
    const w = out || {};
    w.bigreef = 0; w.vent = 0; w.magma = 0; w.cave = 0; w.trench = 0; w.wreck = 0; w.meadow = 0; w.mangrove = 0;
    const L = B.near(x, z);   // one lookup for weights, height, reef and rock
    B.weightsL(L, x, z, w);
    const h = B.heightL(L, x, z, heightBase(x, z));
    w.reef = B.reefL(L, x, z, reefBase(x, z));
    w.deep = smoothstep(52, 95, -h);
    w.open = Math.max(0, 1 - Math.max(w.reef * 0.9, w.bigreef, w.vent, w.magma, w.cave, w.trench, w.wreck, B.rockL(L, x, z, rockBase(x, z)) * 0.6));
    return w;
  }

  const field = {
    heightAt, normalAt, reefAt, rockAt, weedAt, reefBase, clearAt: (x, z) => B.clear(x, z), noise: n1, grain, biomeAt, seed,
    /** seagrass meadow density 0..1 at (x, z) (0 outside every 'meadow' place; patchy inside) */
    meadowAt: (x, z) => B.meadowAt(x, z),
    /** the profile new ground is made with (the active submarine kind) */
    get profile() { return R.active.name; },
    /** name of the profile that shaped the ground at (x, z) (the strongest one inside a border band) */
    profileAt(x, z) {
      const P = R.at(x, z);
      if (P) return P.name;
      let k = 0; for (let i = 1; i < R.n; i++) if (R.ws[i] > R.ws[k]) k = i;
      return BY_ID[R.ids[k]].name;
    },
    /**
     * Switch the profile used for ground nobody has looked at yet; returns true if it changed. Ground already generated or seen keeps the profile
     * that made it (regions.js), so nothing around the player changes. With (px, pz): first settle everything the loaded chunk window around that
     * point needs (landmark lists of its cells, their neighbours and blend bands) under the outgoing profile.
     */
    setProfile(kind, px, pz) {
      const np = PROFILES[kind] || PROFILES.lemon;
      if (np === R.active) return false;
      if (px !== undefined) {
        const cx = Math.floor(px / CELL), cz = Math.floor(pz / CELL);
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) B.near((cx + dx + 0.5) * CELL, (cz + dz + 0.5) * CELL);
      }
      R.active = np;
      return true;
    },
    /** which submarine kind made which 256 m cell (persisted per seed by regions-store.js) */
    regions: R,
    profiles: PROFILE_IDS,
    /** deterministic landmarks whose disc (radius r) intersects the disc around (x,z): [{ type, id, x, y, z, r, f }] */
    featuresNear(x, z, radius) { return B.featuresNear(x, z, radius, field); },
    /** nearest landmark of a type (string or array of strings) within maxR, or null */
    findFeature(type, x, z, maxR = 2000) { return B.findFeature(type, x, z, maxR, field); },
    /** internals for terrain.js / landmarks.js */
    places: B,
    /** colour/glow info of the ground at (x,z): out = { k (tint strength), r, g, b, glow } */
    surfaceAt(x, z, out) { out.r = 0; out.g = 0; out.b = 0; return B.surface(x, z, out); },
  };

  /** pleasant start: reefy, not too deep, near origin, clear of hazards */
  field.findStart = function findStart() {
    let best = [0, 0], bs = -1e9;
    const w = {};
    for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) {
      const x = i * 40, z = j * 40, h = heightAt(x, z);
      biomeAt(x, z, w);
      const dep = -h;
      const s = reefAt(x, z) * 2 + weedAt(x, z) - rockAt(x, z) * 3 - Math.hypot(x, z) / 500 - Math.max(0, dep - 40) * 0.05 - Math.max(0, 22 - dep) * 0.4
        - (w.vent + w.magma + w.trench) * 6 - w.cave * 1.5 + w.bigreef * 0.6;
      if (s > bs) { bs = s; best = [x, z]; }
    }
    return best;
  };
  return field;
}
