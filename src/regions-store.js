/**
 * Persists the region table (regions.js: which submarine kind made which 256 m cell of the world) per seed in localStorage
 * ('drift-regions-<seed>'), so ground that was generated or seen keeps its character after a reload. Row-run-length encoded, a few hundred
 * bytes for an ordinary dive. Call before anything looks at the field.
 */
const SAVE_DELAY = 2500;   // ms: coalesces the burst of cells a chunk build decides

export function persistRegions(field, seed) {
  const R = field.regions, key = 'drift-regions-' + seed;
  try { R.import(JSON.parse(localStorage.getItem(key) || 'null')); } catch {}
  let timer = 0, saved = R.version;
  const save = () => {
    clearTimeout(timer); timer = 0;
    if (R.version === saved) return;
    saved = R.version;
    try { localStorage.setItem(key, JSON.stringify(R.export())); } catch {}
  };
  R.onDirty = () => { if (!timer) timer = setTimeout(save, SAVE_DELAY); };
  addEventListener('pagehide', save);
  addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  return save;
}
