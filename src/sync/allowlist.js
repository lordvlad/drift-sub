/**
 * The sync allow list (docs/sync-design.md): the ONLY persisted state that travels between devices. Everything else (language, sound, camera and
 * minimap preferences, one-time UI hints, debug menu values, Wikipedia caches, the driver's own bookkeeping `drift-sync`) is device local and is never
 * read or written by the sync. Pure: no DOM, imported by the unit scripts.
 *
 * localStorage
 *   kv     small values synced as they are (the raw string): wallet, sold compositions, fleet + gear, wardrobe, logbook, commissions, gallery pins,
 *          encyclopedia hints bought, the kept world seed, "has surfaced", the three hidden games' record lists, the seen-once tutorial flags,
 *          and the per-seed keys of the KEPT seed only: `drift-beacons-<seed>` (buoys), `drift-regions-<seed>` (which sub made which cell: up to a whole world of 97,344 cells, run-length rows), `drift-currents-<seed>` (discovered ocean currents: a run-length bitmap of 64 m cells, bounded), `drift-circ-<seed>` (round-the-world progress, JSON `{ v: 1, nx, nz, ax, az, done }`; a pulled remote value is merged field-wise, see merge.js), `drift-resume-<seed>` (where the sub was left, JSON `{ v: 1, t, x, z, y, yaw, pitch }`, written coarsely by src/resume.js; the record with the larger `t` wins a pull). Its frequent device-local twin `drift-pos-<seed>` is NOT synced. `drift-autopilot` (an underway / arrived autopilot record with its route, JSON `{ v: 1, seed, wall, ... }`, written coarsely by features/autopilot.js; the record with the larger `wall` wins a pull; a record of another seed is ignored) travels the same way, its 5 s twin `drift-autopilot-live` does not
 *   enc    entry maps whose entries carry an inline JPEG data URL: `drift-bestiary` and `drift-enc-<section>`; the adapter splits every entry into
 *          its small progress record (log) and its picture (content-addressed chunk), see state.js
 *   a value above BIG_KV bytes becomes a chunk too (`big`), so a log line stays small
 * IndexedDB (records may contain Blobs: those become chunks)
 *   album   drift-album / shots     (snapshots: metadata + full image + thumbnail)
 *   gallery drift-gallery / frames  (pinned copies: full image + thumbnail)
 *   pursuit drift-pursuit / best    (hidden game: record pictures)
 *   canyon  drift-canyon / best     (hidden game: the picture of each canyon's best run, keyed by the run's `pic` id)
 *   tiles   drift-seamap / tiles    (discovered map, per seed, KEPT seed only; ~40 B each, folded into 8 x 8 tile bundles; the keys are canonical tile indices in [-624, 624), see state.js)
 */
export const KV_KEYS = new Set([
  'drift-pearls', 'drift-sold', 'drift-fleet', 'drift-wardrobe', 'drift-logbook', 'drift-commissions', 'drift-gallery', 'drift-enc-hints',
  'drift-seed', 'drift-surfaced', 'drift-pursuit', 'drift-canyon', 'drift-dance', 'drift-autopilot',
  'drift-vf-hint', 'drift-mini-hint', 'drift-dmg-hint', 'drift-bow-hint', 'drift-hint-mangrove',
]);
export const SEED_KEY = 'drift-seed';
/** a localStorage value above this many characters is stored as a chunk instead of inline in the log */
export const BIG_KV = 24 * 1024;

/** IndexedDB domains: id -> { db, store, key (keyPath) } */
export const IDB_DOMAINS = {
  album: { db: 'drift-album', store: 'shots', key: 'id', auto: true },
  gallery: { db: 'drift-gallery', store: 'frames', key: 'pid' },
  pursuit: { db: 'drift-pursuit', store: 'best', key: 'id' },
  canyon: { db: 'drift-canyon', store: 'best', key: 'id' },
};
export const SEAMAP = { db: 'drift-seamap', store: 'tiles', key: 'key' };
/** database name -> domain id ('tiles' for the map) */
export const DB_DOMAIN = Object.fromEntries([...Object.entries(IDB_DOMAINS).map(([id, d]) => [d.db, id]), [SEAMAP.db, 'tiles']]);

const ENC_RE = /^drift-enc-(?!hints$)[a-z0-9_-]+$/;
export const SEEDED_RE = /^drift-(?:beacons|regions|currents|circ|resume)-(-?\d+)$/;

/**
 * 'kv' | 'enc' | null for a localStorage key. `seed` = the kept seed (the value of `drift-seed`, a string): the per-seed keys of any other seed
 * (a ?seed= world, an earlier world) are not synced.
 */
export function classifyKey(key, seed) {
  if (KV_KEYS.has(key)) return 'kv';
  if (key === 'drift-bestiary' || ENC_RE.test(key)) return 'enc';
  const m = SEEDED_RE.exec(key);
  if (m && seed != null && String(seed) !== '' && String(Number(seed) | 0) === m[1]) return 'kv';
  return null;
}
export const seededKeys = (seed) => ['drift-beacons-' + seed, 'drift-regions-' + seed, 'drift-currents-' + seed, 'drift-circ-' + seed, 'drift-resume-' + seed];
