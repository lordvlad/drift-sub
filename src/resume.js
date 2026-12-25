/**
 * Resume where you left off: the position of the player's sub is kept per seed and the next session starts there (CONTRIBUTING.md, "Resume"). Pure: no DOM, no three.js
 * (the unit script is tools/resume/resume.test.mjs); main.js wires it (createResume, restore before the first frame) and features/resume.js ticks it.
 *
 * Keys (both hold the same JSON `{ v: 1, t, x, z, y, yaw, pitch }`, x and z CANONICAL (world-size.js wrap), t = Date.now()):
 *   drift-pos-<seed>      device local, written about every 5 s while the sub moved more than 5 m (one small string)
 *   drift-resume-<seed>   on the device sync allow list (sync/allowlist.js), so it is written COARSELY: when the page is hidden or goes away, after a sub swap, at the autopilot's
 *                         start / stop / arrival, and otherwise at most once a minute; a second device that restores or pulls continues from there
 * Boot takes the record with the larger `t` of the two (a single device always has the fresh local one, a device that pulled a newer game has the synced one) and copies a newer local
 * record to the synced key once. Nothing is stored when the world is not kept (random seed). Speed and thrust are not stored: the sub starts at rest.
 * No write while a hidden mini game holds the sub (`pinned`, `calm`: the last position from before the game stays), while the mini sub is out, or while the sub is airborne.
 */
import { wrap, WORLD_P } from './world-size.js';

export const POS_KEY = (seed) => 'drift-pos-' + seed;
export const SYNC_KEY = (seed) => 'drift-resume-' + seed;
/** every: local write period (ms); move: metres the sub must have moved since the last local write; syncEvery: ms between synced writes outside the calm moments; syncMove: metres since the last synced write */
export const CFG = { every: 5000, move: 5, syncEvery: 60000, syncMove: 1 };

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const r1 = (v) => Math.round(v * 10) / 10, r3 = (v) => Math.round(v * 1000) / 1000;

/** the record of a sub state { x, z, y, yaw, pitch } (x, z in any frame) */
export function makeRecord(s, t) {
  return { v: 1, t, x: r1(wrap(s.x)), z: r1(wrap(s.z)), y: r1(s.y), yaw: r3(s.yaw), pitch: r3(s.pitch || 0) };
}
/** text -> record, or null for anything that is not a usable record (unreadable, other version, missing or non-finite numbers) */
export function parseRecord(text) {
  if (typeof text !== 'string' || !text) return null;
  let j; try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j !== 'object' || j.v !== 1 || !fin(j.t) || !fin(j.x) || !fin(j.z) || !fin(j.y) || !fin(j.yaw)) return null;
  if (Math.abs(j.x) > WORLD_P || Math.abs(j.z) > WORLD_P) return null;
  return { v: 1, t: j.t, x: wrap(j.x), z: wrap(j.z), y: Math.min(j.y, 5), yaw: j.yaw, pitch: fin(j.pitch) ? Math.max(-1.2, Math.min(1.2, j.pitch)) : 0 };
}
/** the record with the larger t (a tie keeps `a`) */
export const newest = (a, b) => (!a ? b : !b ? a : b.t > a.t ? b : a);

/**
 * Where to put a sub that was saved at `rec`, safely. `w` = { heightAt(x, z), radius (hull.max), maxDepth (m, the sub's own limit), start: [x, z, y] fallback }.
 * - the ground may have changed since (a generator fix): the sub is never inside it, y is at least ground + radius + 2
 * - water that is too shallow for the hull (land, flats) moves the sub to the nearest spot with room (rings of 16 m out to 3 km), else the start
 * - a saved y at the waterline (floating) stays floating (y is capped at 0.2: the water carries it), the depth limit of the sub is respected
 * returns { x, z, y, yaw, pitch, how } with how = '' (as saved), 'lifted', 'moved' or 'start'
 */
export function placeSafely(rec, w) {
  const R = w.radius, room = R + 4, low = (x, z) => w.heightAt(x, z) + R + 2, ok = (x, z) => w.heightAt(x, z) <= -room;
  let x = rec.x, z = rec.z, how = '';
  if (!ok(x, z)) {
    how = 'start'; let found = false;
    for (let r = 16; r <= 3200 && !found; r += 16) {
      const n = Math.max(8, Math.ceil(r * 0.3926990817));   // 2 pi r / 16 m
      const a0 = (rec.t % 97) * 0.07;   // a fixed start angle per record: the same answer every time
      for (let i = 0; i < n; i++) { const a = a0 + (i / n) * 6.283185307179586, px = rec.x + Math.cos(a) * r, pz = rec.z + Math.sin(a) * r; if (ok(px, pz)) { x = px; z = pz; how = 'moved'; found = true; break; } }
    }
    if (!found) { x = w.start[0]; z = w.start[1]; }
  }
  const floor = low(x, z), wall = -(w.maxDepth - 8);
  let y = Math.min(rec.y, 0.2);
  if (how === 'start') y = Math.max(y, w.start[2] ?? floor);
  if (y < wall) y = wall;
  if (y < floor) { y = floor; if (!how) how = 'lifted'; }
  return { x, z, y, yaw: rec.yaw, pitch: how === '' || how === 'lifted' ? rec.pitch : 0, how };
}

/**
 * The writer / reader on a storage (`ls`: getItem / setItem). `kept`: the world is kept (false = nothing is read or written). `now` is the clock (injectable).
 * tick(state) every frame is cheap (two number compares); state = { x, z, y, yaw, pitch, hold } (hold: pinned, calm, mini sub out, airborne).
 */
export function createResume({ ls, seed, kept, now = Date.now, cfg = CFG }) {
  const pk = POS_KEY(seed), sk = SYNC_KEY(seed);
  const st = { localWrites: 0, syncWrites: 0, reads: 0 };
  let lastT = 0, lastX = NaN, lastZ = NaN, syncT = 0, syncX = NaN, syncZ = NaN, text = '';
  const put = (k, v) => { try { ls.setItem(k, v); return true; } catch { return false; } };
  const get = (k) => { try { return ls.getItem(k); } catch { return null; } };
  const far = (x, z, px, pz, m) => !(px === px) || Math.hypot(wrap(x - px), wrap(z - pz)) > m;   // NaN = nothing written yet
  const api = {
    enabled: kept, stats: st, cfg,
    /** the record to resume from, or null; a newer local record is copied to the synced key once */
    load() {
      if (!kept) return null;
      st.reads++;
      const pos = parseRecord(get(pk)), syn = parseRecord(get(sk)), rec = newest(pos, syn);
      if (!rec) return null;
      lastX = syncX = rec.x; lastZ = syncZ = rec.z; lastT = syncT = now();
      if (rec === pos && pos && (!syn || pos.t > syn.t)) { put(sk, JSON.stringify(pos)); st.syncWrites++; }
      return rec;
    },
    /** every frame; writes the local key about every 5 s once the sub has moved, and the synced key at most once a minute */
    tick(s) {
      if (!kept || s.hold) return false;
      const t = now();
      if (lastX !== lastX) { lastX = wrap(s.x); lastZ = wrap(s.z); lastT = t; return false; }   // a first session: the spot the game started on is the reference, nothing to write yet
      if (t - lastT < cfg.every) return false;
      if (!far(s.x, s.z, lastX, lastZ, cfg.move)) { lastT = t - cfg.every + 1000; return false; }   // not moved: look again in a second
      text = JSON.stringify(makeRecord(s, t)); put(pk, text); st.localWrites++;
      lastT = t; lastX = wrap(s.x); lastZ = wrap(s.z);
      if (t - syncT >= cfg.syncEvery) writeSync(t);
      return true;
    },
    /** write a position now, both keys, whatever the sub did before (the autopilot's catch-up moves the sub far away in one step) */
    set(s) {
      if (!kept) return false;
      const t = now(); text = JSON.stringify(makeRecord(s, t)); put(pk, text); st.localWrites++; lastT = t; lastX = wrap(s.x); lastZ = wrap(s.z); writeSync(t);
      return true;
    },
    /** a calm moment (hidden, pagehide, swap, autopilot start / stop / arrival): both keys at once, when the sub moved since the last synced write */
    flush(s, why) {
      if (!kept || s.hold) return false;
      const t = now();
      if (!far(s.x, s.z, syncX, syncZ, cfg.syncMove)) return false;
      text = JSON.stringify(makeRecord(s, t)); put(pk, text); st.localWrites++; lastT = t; lastX = wrap(s.x); lastZ = wrap(s.z);
      writeSync(t); st.why = why;
      return true;
    },
  };
  function writeSync(t) {
    put(sk, text); st.syncWrites++; syncT = t;
    const j = JSON.parse(text); syncX = j.x; syncZ = j.z;
  }
  return api;
}
