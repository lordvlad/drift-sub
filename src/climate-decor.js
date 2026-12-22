/**
 * What the climate zone does to the seabed decor (terrain.js, landmarks*.js, biomes.js). Pure functions of the position; the shape of the ground never depends on them.
 *  - coral: reefs only thrive warm. `coralOf(warm)` = 1 for warm >= 0.75 (subtropical and tropical: exactly 1, so nothing changes there), 0 for warm <= 0.25, between them
 *    smoothstep(0.25, 0.75, warm) ^ 1.3 (0.136 at the temperate core warm 0.4: a few hardy corals). A coral item is kept when `coralKeep` (a position hash, uniform 0..1) is
 *    below that factor: the item is still DRAWN from the rng stream, only not placed (no mesh, collider, flora record or coral point), so neighbouring decor never shifts.
 *  - cold: weed turns brown-green kelp tones: `coldOf(warm)` = 0 for warm >= 0.75, 1 - smoothstep(0.3, 0.75, warm) below it (0.87 temperate core, 1 polar).
 *  - rocks: up to 30% more boulders in cold water (terrain.js: threshold x (1 + 0.3 cold)).
 * `field.reefAt` / `reefBase` / `biomeAt` stay unscaled (they shape the terrain, the places and the species affinity); only the decor reads these.
 */
import * as THREE from 'three';
import { climateAt } from './climate.js';
import { hash2 } from './noise.js';
import { wrap } from './world-size.js';

const sstep = (a, b, x) => { const q = x < a ? 0 : x > b ? 1 : (x - a) / (b - a); return q * q * (3 - 2 * q); };
/** coral growth factor 0..1 of a sea of warmth `warm` */
export const coralOf = (warm) => (warm >= 0.75 ? 1 : warm <= 0.25 ? 0 : Math.pow(sstep(0.25, 0.75, warm), 1.3));
/** cold-water factor 0..1 (weed colour, boulders) */
export const coldOf = (warm) => (warm >= 0.75 ? 0 : 1 - sstep(0.3, 0.75, warm));

const _c = { w: {} };
/** coral factor at a frame position (one climateAt) */
export const coralK = (x, z) => coralOf(climateAt(x, z, _c).warm);
/** cold factor at a frame position (one climateAt) */
export const coldK = (x, z) => coldOf(climateAt(x, z, _c).warm);
/** warmth 0..1 at a frame position */
export const warmAt = (x, z) => climateAt(x, z, _c).warm;

/** true when the coral item at (x, z) survives the factor k (always for k >= 1; the hash is of the canonical position, so a lap away decides alike) */
export const coralKeep = (k, x, z) => k >= 1 || hash2(Math.floor(wrap(x) * 8), Math.floor(wrap(z) * 8), 0x5c0a1) / 4294967296 < k;

const KELP = new THREE.Color(0x6f6a2a);
/** pulls a weed colour toward kelp brown-green by the cold factor (returns the colour; untouched for k = 0) */
export const coldTint = (col, k) => (k > 0 ? col.lerp(KELP, k * 0.7) : col);
