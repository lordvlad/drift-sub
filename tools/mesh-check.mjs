// Mesh check (bun run meshcheck [gap] [id,id...]; exit 1 if any part floats, exit 2 if a model or an import threw: a half-edited file is not "detached parts"): split each model into connected parts (vertices welded at 1e-5), body = largest part; report every other part whose
// nearest point lies more than GAP away from the body surface (point-to-triangle distance), i.e. a floating fin / detached piece.
globalThis.window = globalThis; globalThis.document = { createElement: () => ({ getContext: () => null, style: {} }) }; globalThis.localStorage = { getItem: () => null, setItem() {} };
process.on('uncaughtException', (e) => { console.error('meshcheck crashed:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', (e) => { console.error('meshcheck crashed:', e && e.stack || e); process.exit(2); });
const R = new URL('../src/', import.meta.url).href;
const reg = await import(R + 'models/registry.js');
await import(R + 'models/registry-core.js');
for (const f of ['deep', 'jellies', 'pelagic', 'pinnipeds', 'dugong', 'manatee', 'cuttlefish', 'whaleshark', 'sunfish', 'shellfish', 'crabs', 'cephalopods', 'birds', 'turtles', 'echinoderms', 'gastropods', 'crustaceans', 'mangrove-shore', 'mangrove-fish', 'penguins']) await import(R + `groups/${f}.js`);
const { fishGeometry } = await import(R + 'models/fish.js');
const { FISH } = await import(R + 'species.js');
const THREE = await import('three');   // same instance as the models
const GAP = +(process.argv[2] || 0.004);
const only = process.argv[3] ? process.argv[3].split(',') : null;

function parts(g) {
  const p = g.attributes.position.array, n = p.length / 3, idx = g.index ? g.index.array : Uint32Array.from({ length: n }, (_, i) => i);
  const key = (i) => `${Math.round(p[i * 3] * 1e5)},${Math.round(p[i * 3 + 1] * 1e5)},${Math.round(p[i * 3 + 2] * 1e5)}`;
  const weld = new Map(), rep = new Int32Array(n); for (let i = 0; i < n; i++) { const k = key(i); if (!weld.has(k)) weld.set(k, i); rep[i] = weld.get(k); }
  const par = Int32Array.from({ length: n }, (_, i) => i), find = (x) => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; }, uni = (a, b) => { a = find(a); b = find(b); if (a !== b) par[a] = b; };
  for (let t = 0; t < idx.length; t += 3) { uni(rep[idx[t]], rep[idx[t + 1]]); uni(rep[idx[t]], rep[idx[t + 2]]); }
  const comp = new Map(); for (let t = 0; t < idx.length; t += 3) { const r = find(rep[idx[t]]); if (!comp.has(r)) comp.set(r, []); comp.get(r).push(idx[t], idx[t + 1], idx[t + 2]); }
  return { p, comps: [...comp.values()] };
}
function ptTri(px, py, pz, a, b, c) {   // squared distance point -> triangle
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], ap = [px - a[0], py - a[1], pz - a[2]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const d1 = dot(ab, ap), d2 = dot(ac, ap); if (d1 <= 0 && d2 <= 0) return dot(ap, ap);
  const bp = [px - b[0], py - b[1], pz - b[2]], d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return dot(bp, bp);
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3), q = [ap[0] - v * ab[0], ap[1] - v * ab[1], ap[2] - v * ab[2]]; return dot(q, q); }
  const cp = [px - c[0], py - c[1], pz - c[2]], d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return dot(cp, cp);
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6), q = [ap[0] - w * ac[0], ap[1] - w * ac[1], ap[2] - w * ac[2]]; return dot(q, q); }
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)), q = [bp[0] - w * (c[0] - b[0]), bp[1] - w * (c[1] - b[1]), bp[2] - w * (c[2] - b[2])]; return dot(q, q); }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den, q = [ap[0] - ab[0] * v - ac[0] * w, ap[1] - ab[1] * v - ac[1] * w, ap[2] - ab[2] * v - ac[2] * w]; return dot(q, q);
}
function closest(px, py, pz, a, b, c) { // returns closest point on triangle (via barycentric search through ptTri-like logic, brute 3 edges + interior)
  const T = new THREE.Triangle(new THREE.Vector3(...a), new THREE.Vector3(...b), new THREE.Vector3(...c)), q = new THREE.Vector3(); T.closestPointToPoint(new THREE.Vector3(px, py, pz), q); const n = new THREE.Vector3(); T.getNormal(n); return [q, n];
}
function check(name, g) {
  const { p, comps } = parts(g); comps.sort((a, b) => b.length - a.length);
  const V = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  // "attached set" grows from the body: a part counts as attached if it touches the body or any already attached part
  const attached = [comps[0]], pending = comps.slice(1), bad = [];
  // body winding: signed volume
  const B = comps[0], OUTS = new Map();
  const outOf = (tris) => { if (!OUTS.has(tris)) { let vol = 0; for (let t = 0; t < tris.length; t += 3) { const [a, b, c] = [V(tris[t]), V(tris[t + 1]), V(tris[t + 2])]; vol += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]); } OUTS.set(tris, vol >= 0 ? 1 : -1); } return OUTS.get(tris); };
  /** signed distance to a triangle set (negative = inside, using the nearest triangle's face normal) */
  const sdist = (x, y, z, tris) => { let best = 1e9, bt = 0; for (let t = 0; t < tris.length; t += 3) { const d = ptTri(x, y, z, V(tris[t]), V(tris[t + 1]), V(tris[t + 2])); if (d < best) { best = d; bt = t; } }
    const [q, n] = closest(x, y, z, V(tris[bt]), V(tris[bt + 1]), V(tris[bt + 2])); const s = ((x - q.x) * n.x + (y - q.y) * n.y + (z - q.z) * n.z) * outOf(tris); return (s < 0 ? -1 : 1) * Math.sqrt(best); };
  const gapTo = (c, tris) => { let best = 1e9; const vs = [...new Set(c)]; for (const i of vs) { const [x, y, z] = V(i); const d = sdist(x, y, z, tris); /* inside another part (an eye on a hammer, a highlight on an eye) counts as attached */ if (d < best) best = d; } return best; };
  let changed = true; const gaps = new Map();
  while (changed) { changed = false; for (let k = pending.length - 1; k >= 0; k--) { const c = pending[k]; let best = 1e9; for (const a of attached) best = Math.min(best, gapTo(c, a)); gaps.set(c, best); if (best <= GAP) { attached.push(c); pending.splice(k, 1); changed = true; } } }
  // root coverage: a part that touches only at one corner still floats. Its "root" = the 12% of its vertices nearest the attached set;
  // every root vertex must lie within ROOT of the surface, else the fin hangs off with a visible gap along most of its base.
  const ROOT = +(process.env.ROOT || 0.008);
  for (const c of attached.slice(1)) { if (c.length / 3 < 6) continue; const vs = [...new Set(c)], ds = vs.map((i) => { const [x, y, z] = V(i); return sdist(x, y, z, B); }).sort((a, b) => a - b);
    const k = Math.max(2, Math.ceil(ds.length * 0.12)), worst = ds[k - 1];
    if (worst > ROOT && ds[0] < GAP && ds[0] > -0.002) { /* a part that sinks into the body (caudal fins, limbs) is attached even if its root is narrow */ const ctr = [0, 1, 2].map((q) => vs.reduce((s, i) => s + V(i)[q], 0) / vs.length); bad.push({ tris: c.length / 3, rootGap: +worst.toFixed(4), at: ctr.map((x) => +x.toFixed(3)) }); } }
  for (const c of pending) { const vs = [...new Set(c)].map(V), ctr = [0, 1, 2].map((k) => vs.reduce((s, v) => s + v[k], 0) / vs.length); bad.push({ tris: c.length / 3, gap: +gaps.get(c).toFixed(4), at: ctr.map((x) => +x.toFixed(3)) }); }
  return { name, parts: comps.length, bad };
}
const list = [];
for (const id of reg.modelIds()) list.push([id, () => reg.getModel(id).geometry()]);
for (const sp of FISH) list.push([sp.id + '@game', () => fishGeometry(sp.shape)]);
let fails = 0;
for (const [name, mk] of list) {
  if (only && !only.some((o) => name.startsWith(o))) continue;
  const r = check(name, mk()), gaps = r.bad.filter((b) => b.gap !== undefined), narrow = r.bad.filter((b) => b.rootGap !== undefined);
  if (gaps.length) { fails++; console.log('DETACHED', name, `(${r.parts} parts)`, JSON.stringify(gaps)); }
  if (narrow.length) console.log('narrow root (touches along a line, e.g. a caudal fin on a thin tail stock; look at it)', name, JSON.stringify(narrow));
}
console.log(fails ? `${fails} model(s) with detached parts (gap > ${GAP})` : `all clear (gap <= ${GAP})`);
process.exit(fails ? 1 : 0);
