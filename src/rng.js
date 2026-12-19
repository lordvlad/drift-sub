/**
 * Seeded random streams for the fauna (and anything else that must repeat): a stream is a function `() => [0, 1)` (mulberry32) with helpers hung on it,
 * so `rng()` replaces `Math.random()` one to one and `rng.R(a, b)` replaces the usual `R = (a, b) => a + Math.random() * (b - a)`.
 *
 * Streams are made at spawn (never per frame): `rngFor(worldSeed, ...keys)` hashes the keys (numbers or strings) into the stream's start, so the same keys always give the
 * same numbers, in the same order. An animal / pod / school keeps its stream in `obj.rng` and draws every later decision from it.
 * Math.random stays only where the result is meant to be different on every device (cosmetic particles, audio, ui jitter).
 */
import { mulberry32 } from './noise.js';

const hashStr = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; };
/** fold one 32-bit value into a hash (murmur3 finalizer) */
const mix = (h, v) => { h = Math.imul(h ^ v, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 0; };
const keyBits = (k) => (typeof k === 'string' ? hashStr(k) : Number.isInteger(k) ? k | 0 : Math.round(k * 1024) | 0);

/** a 32-bit start value for a stream from the world seed and any number of keys (numbers, strings) */
export function seedOf(seed, ...keys) {
  let h = mix(0x9e3779b9, seed | 0);
  for (let i = 0; i < keys.length; i++) h = mix(h, keyBits(keys[i]));
  return h;
}
export { hashStr };

/** a stream from a start value: r() in [0, 1) plus r.R(a, b), r.int(a, b) (inclusive), r.chance(p), r.sign() (+-1), r.pick(array), r.gauss(), r.seed */
export function makeRng(start) {
  const r = mulberry32(start);
  r.seed = start >>> 0;
  r.R = (a, b) => a + r() * (b - a);
  r.int = (a, b) => a + Math.floor(r() * (b - a + 1));
  r.chance = (p) => r() < p;
  r.sign = () => (r() < 0.5 ? -1 : 1);
  r.pick = (list) => list[Math.floor(r() * list.length)];
  r.gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(6.283185307179586 * r());
  return r;
}
/** the stream of (world seed, keys...): same keys, same numbers */
export const rngFor = (seed, ...keys) => makeRng(seedOf(seed, ...keys));

/** a Poisson count with the given mean (Knuth below 12, a rounded normal above) */
export function poisson(r, mean) {
  if (mean <= 0) return 0;
  if (mean < 12) { const L = Math.exp(-mean); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; }
  return Math.max(0, Math.round(mean + Math.sqrt(mean) * r.gauss()));
}
