/**
 * The world is round: finite and periodic, a torus of WORLD_P x WORLD_P metres (about 80 km a side, a lap of about 5.5 hours at cruise speed). Positions the player and the animals move in
 * stay in a continuous, unbounded frame (the camera never jumps); everything that is *looked up by place* (terrain, places, regions, the discovered map, currents, climate) uses the canonical
 * coordinate `wrap(x)` in [-WORLD_P / 2, WORLD_P / 2), so the terrain and everything on it repeats after one lap and the area around the origin keeps the world the game always had.
 * WORLD_P is a multiple of every grid in the game (64 m chunks and map tiles, 128 m spawn cells, 256 m region and place cells). Navigation: 360 degrees of longitude = WORLD_P, 90 degrees from
 * the equator to a pole = WORLD_P / 4 (1 degree = 222 m, see nav.js).
 *
 * Frames. A *frame* coordinate is what the sub, the camera and the animals have: unbounded, continuous. A *canonical* coordinate is `wrap(frame)`. Lookups by place take frame coordinates and
 * wrap them themselves where they hash or index (cells and tiles wrap their integer indices); results that carry positions come back in the caller's frame (features are made in the frame cell
 * they are asked in). Stored positions (beacons, discovered tiles, regions) are canonical; show them with `frameShift(c, near)` added.
 *
 * All helpers are allocation free (numbers only) and exact on [-HALF, HALF): wrap(v) === v there, so everything inside the old world is bit-identical.
 */
export const WORLD_P = 79872;   // 312 x 256
export const HALF = WORLD_P / 2;
/** 256 m cells around the world (places, regions) */
export const CELLS = WORLD_P / 256;
/** half width of the seam blend band (m): fields cross-fade over the last BLEND metres before +-HALF; inside |x| < HALF - BLEND nothing is touched. Places made in the band (their sites are chosen on the
 *  cross-faded ground) and the places they push aside can differ from the endless world up to ~0.9 km inside it (a chain of clash tests), so the world stays bit-identical inside |x|, |z| < HALF - 1.5 km (checked by hash against the old generator) */
export const BLEND = 500;

let ON = true;
/** debug setting `world.wrap` (features/debug.js): false = the old endless world (no wrapping anywhere), for comparisons */
export function setWrapOn(v) { ON = !!v; }
export const wrapOn = () => ON;

/** canonical coordinate in [-HALF, HALF) */
export const wrap = (v) => (ON ? v - WORLD_P * Math.floor((v + HALF) / WORLD_P) : v);
/** the multiple of WORLD_P to add to a canonical coordinate `c` to get the copy nearest to `near` (the frame the player moves in) */
export const frameShift = (c, near) => (ON ? WORLD_P * Math.round((near - c) / WORLD_P) : 0);
/** shortest signed displacement for a raw difference d = b - a: d wrapped into [-HALF, HALF] */
export const shortest = (d) => (ON ? d - WORLD_P * Math.round(d / WORLD_P) : d);
/** shortest signed displacement from a to b along one axis (the short way round the world) */
export const delta = (a, b) => shortest(b - a);
/** distance between two frame points the short way round */
export const dist = (ax, az, bx, bz) => Math.hypot(shortest(bx - ax), shortest(bz - az));
/** integer index wrapped into [-n/2, n/2) (n cells / chunks / tiles around the world; the grids all divide WORLD_P) */
export const wrapIdx = (i, n) => (ON ? i - n * Math.floor((i + n / 2) / n) : i);
/** a 256 m place / region cell index wrapped into [-156, 156) */
export const wrapCell = (i) => (ON ? i - CELLS * Math.floor((i + CELLS / 2) / CELLS) : i);
/** the multiple of WORLD_P that turns the frame coordinate v into its canonical one (v - wrap(v)); 0 inside the old world */
export const lapOf = (v) => (ON ? WORLD_P * Math.floor((v + HALF) / WORLD_P) : 0);
/** cross-fade weight 0..0.5 of the partner copy at canonical coordinate c in [-HALF, HALF): 0 up to HALF - BLEND, 0.5 at the seam (smoothstep) */
export function seamW(c) {
  const d = (c < 0 ? -c : c) - (HALF - BLEND);
  if (d <= 0) return 0;
  const t = d >= BLEND ? 1 : d / BLEND;
  return 0.5 * t * t * (3 - 2 * t);
}
/**
 * Make a field f(x, z, a, b, c) of the endless plane periodic with the world: inside |x|, |z| < HALF - BLEND it is f at the canonical point (bit-identical to the endless field), in the band
 * along +-HALF a cross-fade with f one lap away (per axis weight `seamW`, tensor product at the corners), so the result is continuous and smooth across the seam and has period WORLD_P.
 * a, b, c are passed on untouched (no closure per call). x, z are frame coordinates; f only ever sees canonical coordinates or their partners one lap away.
 */
export function blend2(f, x, z, a, b, c) {
  if (!ON) return f(x, z, a, b, c);
  const cx = x - WORLD_P * Math.floor((x + HALF) / WORLD_P), cz = z - WORLD_P * Math.floor((z + HALF) / WORLD_P);
  const wx = seamW(cx), wz = seamW(cz);
  if (wx === 0 && wz === 0) return f(cx, cz, a, b, c);
  const px = cx > 0 ? cx - WORLD_P : cx + WORLD_P, pz = cz > 0 ? cz - WORLD_P : cz + WORLD_P;
  let g = (1 - wx) * (1 - wz) * f(cx, cz, a, b, c);
  if (wx !== 0) g += wx * (1 - wz) * f(px, cz, a, b, c);
  if (wz !== 0) g += (1 - wx) * wz * f(cx, pz, a, b, c);
  if (wx !== 0 && wz !== 0) g += wx * wz * f(px, pz, a, b, c);
  return g;
}
