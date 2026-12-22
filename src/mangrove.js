/**
 * The mangrove coast (place type `mangrove` of biomes-islands.js): helpers for everything that lives in or looks at it. Pure functions of the field, nothing here runs per frame
 * except `fogAt` (called a few times a second by features/mangrove.js).
 *
 *   mangroveAt(field, x, z)      the mangrove record whose flat holds (x, z) (distance to the centre below `rf` plus the ragged edge), else null
 *   flatDepth(field, x, z)       metres of water over the ground (0 on dry land)
 *   inFlat(field, isl, x, z)     inside the flat of `isl` with the ground 0.05 m under .. 3.2 m under the water (wading and swimming ground)
 *   isMud(field, x, z)           dry mud of a mangrove coast: ground 0.03-0.9 m above the mean waterline
 *   fogAt(field, x, z)           0..1 murk of the water inside the flat (1 over the flat, fading out in the 14 m beyond its rim): features/mangrove.js eases `mgFog.k`, main.js `updateWater` thickens and greens the fog by it
 */
const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };

/** the eased murk of the water at the camera (0 outside a mangrove flat), written by features/mangrove.js, read by main.js `updateWater` */
export const mgFog = { k: 0 };

/** the mangrove record whose flat holds (x, z) or null */
export function mangroveAt(field, x, z) {
  const I = field.places.near(x, z).isles;
  for (let i = 0; i < I.length; i++) { const f = I[i]; if (f.type === 'mangrove' && Math.hypot(x - f.x, z - f.z) < f.rf + f.wob) return f; }
  return null;
}

export const flatDepth = (field, x, z) => Math.max(0, -field.heightAt(x, z));

export function inFlat(field, isl, x, z) {
  if (Math.hypot(x - isl.x, z - isl.z) >= isl.rf + isl.wob) return false;
  const h = field.heightAt(x, z);
  return h <= -0.05 && h >= -3.2;
}

export function isMud(field, x, z) {
  const h = field.heightAt(x, z);
  return h > 0.03 && h < 0.9 && !!mangroveAt(field, x, z);
}

export function fogAt(field, x, z) {
  const I = field.places.near(x, z).isles; let k = 0;
  for (let i = 0; i < I.length; i++) {
    const f = I[i]; if (f.type !== 'mangrove') continue;
    const w = 1 - sstep(f.rf * 0.9, f.rf + 14, Math.hypot(x - f.x, z - f.z));
    if (w > k) k = w;
  }
  return k;
}
