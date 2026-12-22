/**
 * Round the world: the travel of the active sub in the unbounded frame (world-size.js) and the two calm messages that come with it.
 *  - `update(x, z, dt)` is called once a frame (features/map.js, next to the track) with the sub's frame position. It adds the displacement since the last frame to a signed net distance
 *    (nx, nz) and keeps the furthest the sub ever got along each axis (ax = max |nx|, az = max |nz|). A jump (debug goto, a respawn: more than TELEPORT metres plus the speed allowance
 *    in one frame) is not travel: it only restarts the measurement, and so does `skip()` for scripted teleports.
 *  - Once ax and az have both reached one lap (WORLD_P) the sub has crossed the whole world along each axis: 'You sailed around the world' (once, stored in `done`, and one entry in the
 *    logbook of the sub in use).
 *  - Going over a pole (the latitude fold of nav.js) says 'You crossed the pole' once per crossing; POLE_HYST metres of hysteresis keep a sub that wobbles around the pole line quiet.
 * Stored per fixed seed in localStorage 'drift-circ-<seed>' as { v: 1, nx, nz, ax, az, done } (done = Date.now() of the message, 0 = not yet); a random seed keeps it in memory only.
 * Merge rule (sync, src/sync/merge.js): ax, az field-wise max; done the larger non-zero; nx, nz from the document with the larger ax + az. Nothing here allocates per frame.
 */
import { WORLD_P } from './world-size.js';
import { poleQ, navSeed, navFixed } from './nav.js';

const KEY = 'drift-circ-', SAVE_S = 5, TELEPORT = 150, SPEED = 120, POLE_HYST = 40 / (WORLD_P / 2);   // q is in half laps: 40 m of hysteresis
let seed = NaN, fixed = false, nx = 0, nz = 0, ax = 0, az = 0, done = 0;
let px = 0, pz = 0, have = false, cell = 0, dirty = false, saveT = 0, game = null, hooked = false;
const num = (v) => (Number.isFinite(v) ? v : 0);

function load() {
  seed = navSeed(); fixed = navFixed(); nx = nz = ax = az = done = 0; have = false; dirty = false;
  if (fixed) try { const j = JSON.parse(localStorage.getItem(KEY + seed) || 'null'); if (j && j.v === 1) { nx = num(j.nx); nz = num(j.nz); ax = num(j.ax); az = num(j.az); done = num(j.done); } } catch {}
}
function save() {
  dirty = false; saveT = 0;
  if (fixed) try { localStorage.setItem(KEY + seed, JSON.stringify({ v: 1, nx: Math.round(nx * 10) / 10, nz: Math.round(nz * 10) / 10, ax: Math.round(ax * 10) / 10, az: Math.round(az * 10) / 10, done })); } catch {}
}
/** merge a stored document (written by a sync pull) into the running one by the sync rule */
export function reload() {
  if (!fixed || seed !== navSeed()) return;
  try {
    const j = JSON.parse(localStorage.getItem(KEY + seed) || 'null'); if (!j || j.v !== 1) return;
    if (num(j.ax) + num(j.az) > ax + az) { nx = num(j.nx); nz = num(j.nz); }
    ax = Math.max(ax, num(j.ax)); az = Math.max(az, num(j.az)); done = Math.max(done, num(j.done));
  } catch {}
}

/** tell the module how to speak: `g.say(text, ms)` and `g.logbook.around(subId)`; hooks the saves on leaving the page */
export function bind(g) {
  game = g;
  if (hooked || typeof addEventListener !== 'function') return; hooked = true;
  addEventListener('pagehide', () => { if (dirty) save(); });
  addEventListener('visibilitychange', () => { if (document.hidden) { if (dirty) save(); } else reload(); });
}
/** the next `update` only restarts the measurement: call it after a scripted teleport (the sub's frame position is about to jump) */
export function skip() { have = false; }

/** once a frame, with the active sub's frame position */
export function update(x, z, dt) {
  if (seed !== navSeed()) load();
  const q = poleQ(z);
  if (!have) { have = true; px = x; pz = z; cell = Math.floor(q); return; }
  const dx = x - px, dz = z - pz, lim = TELEPORT + SPEED * dt; px = x; pz = z;
  if (dx * dx + dz * dz > lim * lim) { cell = Math.floor(q); return; }
  if (dx !== 0 || dz !== 0) {
    nx += dx; nz += dz; dirty = true;
    const a = nx < 0 ? -nx : nx, b = nz < 0 ? -nz : nz; if (a > ax) ax = a; if (b > az) az = b;
  }
  if (q >= cell + 1 + POLE_HYST || q < cell - POLE_HYST) {   // over a pole line (and clear of the hysteresis band)
    cell = Math.floor(q); if (game) game.say('You crossed the pole', 5000);
  }
  if (!done && ax >= WORLD_P && az >= WORLD_P) {
    done = Date.now(); save();
    if (game) { game.say('You sailed around the world', 9000); if (game.logbook && game.logbook.around) game.logbook.around(game.fleet.active); }
  }
  if (dirty && (saveT += dt) >= SAVE_S) save();
}
/** the stored document as it is now (debug and tests) */
export const state = () => ({ v: 1, nx, nz, ax, az, done });

export const circ = { update, skip, bind, reload, get state() { return state(); } };
