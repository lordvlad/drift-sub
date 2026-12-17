/**
 * The medium the camera is in. `game.camAir` / `game.camWater` are set every frame by main.js; until they exist (or in a tool that has no
 * game loop) the same answer is computed from the camera and the waves here, so effects never depend on the order they were built in.
 * camWater: 1 fully under, 0 fully in the air, smooth within +-BAND m of the local waterline (no pop when the lens crosses it).
 */
import { sea } from './sea.js';

export const BAND = 0.25;

/** metres of the camera above the local waterline (negative = under) */
export function camHeight(game) { const p = game.camera.position; return p.y - sea.waterline(p.x, p.z); }

/** is the camera above the water? */
export function inAir(game) { return typeof game.camAir === 'boolean' ? game.camAir : camHeight(game) > 0; }

/** 0..1: how far under the water the camera is (1 = fully, smooth across the waterline) */
export function camWater(game) {
  if (typeof game.camWater === 'number') return game.camWater;
  const k = 0.5 - camHeight(game) / (2 * BAND); return k < 0 ? 0 : k > 1 ? 1 : k;
}
