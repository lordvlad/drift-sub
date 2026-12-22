/**
 * Merge rules for the few synced localStorage values that only ever grow, so a pulled remote value is combined with the local one instead of replacing it
 * (local.js apply, normal pulls only; a restore writes the remote value as it is). Pure: strings in, string out; unreadable input never throws.
 *
 * `drift-circ-<seed>` (round-the-world progress) = JSON { v: 1, nx, nz, ax, az, done }:
 *   ax, az   field-wise max (the travelled distance along each axis only grows)
 *   done     the larger of the two (0 = not yet; a non-zero value is never lost)
 *   nx, nz   the position pair of the document with the larger ax + az (the one that has gone further, ties keep the local one)
 */
const CIRC_RE = /^drift-circ-(-?\d+)$/;
const num = (v) => (Number.isFinite(v) ? v : 0);

function parse(s) {
  try { const j = JSON.parse(s); return j && typeof j === 'object' && !Array.isArray(j) && j.v === 1 ? j : null; } catch { return null; }
}

/** merge two `drift-circ-<seed>` strings; null / unreadable input yields the other side (remote wins when both are unreadable) */
export function mergeCirc(local, remote) {
  const a = parse(local), b = parse(remote);
  if (!a) return remote;
  if (!b) return local;
  const far = num(b.ax) + num(b.az) > num(a.ax) + num(a.az) ? b : a;
  return JSON.stringify({ v: 1, nx: num(far.nx), nz: num(far.nz), ax: Math.max(num(a.ax), num(b.ax)), az: Math.max(num(a.az), num(b.az)), done: Math.max(num(a.done), num(b.done)) });
}

/** the value to write for `key` when `remote` is pulled while `local` (string or null) is there; keys without a rule take the remote value */
export function mergeKv(key, local, remote) {
  if (local == null || local === remote) return remote;
  if (CIRC_RE.test(key)) return mergeCirc(local, remote);
  return remote;
}
