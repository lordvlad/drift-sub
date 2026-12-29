// Icebergs and sea ice floes: placement (pure function of seed and cell, polar only), the shape field, the ledge spots and the floe plates.   bun test tools/world
import { describe, expect, test } from 'bun:test';

const store = new Map([['drift-lang', 'en']]);
globalThis.document ??= { documentElement: {} };
globalThis.navigator ??= { languages: ['en'] };
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };

const nav = await import('../../src/nav.js');
const C = await import('../../src/climate.js');
const { createField } = await import('../../src/world.js');
const { bergF, bergTop, bergSpots, bergRadial } = await import('../../src/biomes-ice.js');
const { floeCell, FLOE_CELL, FLOE_N } = await import('../../src/seaice.js');
const { setSetting } = await import('../../src/settings.js');
const { WORLD_P } = await import('../../src/world-size.js');

const SEED = 5;
nav.initNav(SEED, false); C.initClimate(SEED);
const field = createField(SEED);
const polar = C.zoneSpot('polar', -1, 0, 0), polarN = C.zoneSpot('polar', 1, 0, 0), warm = C.zoneSpot('tropical', 0, 0, 0), sub = C.zoneSpot('subtropical', 0, 0, 0);
const bergs = (x, z, r = 2500) => field.featuresNear(x, z, r).filter((f) => f.type === 'iceberg');
const sig = (l) => JSON.stringify(l.map((b) => [b.id, Math.round(b.x), Math.round(b.z), +b.f.L.toFixed(3), +b.f.D.toFixed(3), b.f.tun.length]).sort());

describe('places', () => {
  const T = 120000;
  test('there are icebergs in the polar sea of both hemispheres and none in the warm zones', () => {
    expect(bergs(polar.x, polar.z).length).toBeGreaterThan(8);
    expect(bergs(polarN.x, polarN.z).length).toBeGreaterThan(8);
    expect(bergs(warm.x, warm.z).length).toBe(0);
    expect(bergs(sub.x, sub.z).length).toBe(0);
  }, T);
  test('a pure function of the seed and the cell: the same list after the caches are dropped and in a fresh field', () => {
    const a = sig(bergs(polar.x, polar.z));
    field.places.resetCells();
    expect(sig(bergs(polar.x, polar.z))).toBe(a);
    const f2 = createField(SEED);
    expect(sig(f2.featuresNear(polar.x, polar.z, 2500).filter((f) => f.type === 'iceberg'))).toBe(a);
  }, T);
  test('a berg one lap away is the same berg (id and shape), the record keeps its frame offset', () => {
    const l = bergs(polar.x, polar.z, 800);
    expect(l.length).toBeGreaterThan(0);
    const b = l[0], far = field.featuresNear(b.x + WORLD_P, b.z, 5).filter((f) => f.type === 'iceberg' && f.id === b.id);
    expect(far.length).toBe(1);
    expect(far[0].f.L).toBe(b.f.L); expect(far[0].f.D).toBe(b.f.D); expect(far[0].f.sx - b.f.sx).toBe(WORLD_P);
  }, T);
  test('the rarity setting 0 removes them all and back again', () => {
    const n = bergs(polar.x, polar.z).length;
    setSetting('surface.icebergs', 0);
    expect(bergs(polar.x, polar.z).length).toBe(0);
    setSetting('surface.icebergs', 1);
    expect(bergs(polar.x, polar.z).length).toBe(n);
  }, T);
  test('size, draft and clearance: 15-120 m (big ones up to 620 m), a keel at least 12 m over the seabed, no overlap, not on an island', () => {
    const l = bergs(polar.x, polar.z);
    for (const b of l) {
      const f = b.f;
      expect(f.L).toBeGreaterThanOrEqual(14.9); expect(f.L).toBeLessThanOrEqual(f.big ? 621 : 121);   // (the big ones: places-big.js)
      expect(f.D).toBeGreaterThanOrEqual(9); expect(f.h).toBeGreaterThanOrEqual(1.6);
      expect(f.D).toBeLessThanOrEqual(-field.heightAt(f.x, f.z) - 11);
      expect(field.places.islandAt(f.x, f.z)).toBe(null);
    }
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) expect(Math.hypot(l[i].x - l[j].x, l[i].z - l[j].z)).toBeGreaterThan((l[i].r + l[j].r) * 0.99);
  }, T);
  test('the terrain does not know them: no R, so the seabed heights are what they were', () => {
    for (const b of bergs(polar.x, polar.z, 1500)) expect(b.f.R).toBe(0);
  });
});

describe('shape', () => {
  const list = () => bergs(polar.x, polar.z).sort((a, b) => b.f.L - a.f.L).slice(0, 6);
  test('solid inside, water outside, a keel and a flat top', () => {
    for (const { f } of list()) {
      expect(bergF(f, 0, -0.5, 0)).toBeLessThan(0);
      expect(bergF(f, 0, f.h * 3 + 20, 0)).toBeGreaterThan(0);
      expect(bergF(f, f.a * 1.6 + 8, -2, 0)).toBeGreaterThan(0);
      expect(bergF(f, 0, -f.D - 6, 0)).toBeGreaterThan(0);
      expect(bergTop(f, 0, 0)).toBeGreaterThan(f.h * 0.3);
      expect(bergTop(f, f.a * 2, 0)).toBe(-Infinity);
    }
  });
  test('a tunnel is open water inside the body', () => {
    let n = 0;
    for (const { f } of list()) for (let i = 0; i < f.tun.length; i += 7) {
      const mx = (f.tun[i] + f.tun[i + 3]) / 2, my = (f.tun[i + 1] + f.tun[i + 4]) / 2, mz = (f.tun[i + 2] + f.tun[i + 5]) / 2;
      if (bergRadial(f, mx, my, mz) < 0.7) { expect(bergF(f, mx, my, mz)).toBeGreaterThan(0); n++; }
      expect(f.tun[i + 1] + f.tun[i + 6]).toBeLessThan(-1);   // the crown stays under the waterline
    }
    expect(n).toBeGreaterThan(0);
  });
  test('ledge spots: low, flat, on the ice, with a way down to the water; cached and shuffled by the berg', () => {
    let total = 0;
    for (const { f } of list()) {
      const s = bergSpots(f, 2);
      expect(bergSpots(f, 2)).toBe(s);
      for (const p of s) {
        total++;
        expect(p.y).toBeGreaterThanOrEqual(0.35); expect(p.y).toBeLessThanOrEqual(1.35);
        expect(Math.abs(bergTop(f, p.x, p.z) - p.y)).toBeLessThan(1e-6);
        expect(p.slope).toBeLessThan(0.12);
        const n = p.path.length / 2; expect(n).toBeGreaterThanOrEqual(3);
        expect(bergTop(f, p.path[2 * n - 2], p.path[2 * n - 1])).toBe(-Infinity);
        expect(p.pathY.length).toBe(n);
      }
      for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) expect(Math.hypot(s[i].x - s[j].x, s[i].z - s[j].z)).toBeGreaterThanOrEqual(2 - 1e-9);
      expect(bergSpots(f, 4).length).toBeLessThanOrEqual(s.length);
    }
    expect(total).toBeGreaterThan(20);
  });
});

describe('floes', () => {
  const out = [0, 0, 0, 0, 0];
  const count = (x, z, n) => { let c = 0; const ix = Math.floor(x / FLOE_CELL), iz = Math.floor(z / FLOE_CELL); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (floeCell(SEED, ix + i, iz + j, out)) c++; return c; };
  test('a pure function of the cell, only in the polar sea, none in the warm zones', () => {
    expect(count(polar.x, polar.z, 60)).toBeGreaterThan(300);
    expect(count(warm.x, warm.z, 60)).toBe(0);
    expect(count(sub.x, sub.z, 60)).toBe(0);
    const ix = Math.floor(polar.x / FLOE_CELL), iz = Math.floor(polar.z / FLOE_CELL);
    for (let k = 0; k < 400; k++) {
      const a = [0, 0, 0, 0, 0], b = [0, 0, 0, 0, 0], ka = floeCell(SEED, ix + k, iz, a), kb = floeCell(SEED, ix + k + FLOE_N, iz, b);
      expect(ka).toBe(kb);   // one lap away
      if (ka) { expect(a[2]).toBeGreaterThanOrEqual(1.6); expect(a[2]).toBeLessThanOrEqual(5.2); expect(a[0] + WORLD_P).toBeCloseTo(b[0], 6); expect(a[4]).toBeLessThan(0.04001); }
    }
  });
  test('the plate mesh is a closed solid with outward faces (every edge shared by two triangles, no scrambled indices)', async () => {
    const { floeGeometry } = await import('../../src/models/iceberg.js');
    const g = floeGeometry(), P = g.attributes.position.array, I = g.index.array, key = (i) => `${P[i * 3].toFixed(5)},${P[i * 3 + 1].toFixed(5)},${P[i * 3 + 2].toFixed(5)}`, edges = new Map();
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2], ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, N = g.attributes.normal.array;
      expect(nx * (N[a * 3] + N[b * 3] + N[c * 3]) + ny * (N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1]) + nz * (N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2])).toBeGreaterThan(0);   // the face looks the way its vertex normals do
      expect(Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz))).toBeLessThan(1.3);   // no triangle reaches across the plate
      for (const [p, q] of [[a, b], [b, c], [c, a]]) { const k = [key(p), key(q)].sort().join('|'); edges.set(k, (edges.get(k) || 0) + 1); }
    }
    for (const n of edges.values()) expect(n).toBe(2);
  });
  test('the plate stays in its own cell (a quarter in from the edges)', () => {
    const ix = Math.floor(polar.x / FLOE_CELL), iz = Math.floor(polar.z / FLOE_CELL);
    for (let k = 0; k < 600; k++) if (floeCell(SEED, ix + (k % 30), iz + Math.floor(k / 30), out)) {
      const cx = ix + (k % 30), cz = iz + Math.floor(k / 30);
      expect(out[0]).toBeGreaterThanOrEqual((cx + 0.25) * FLOE_CELL - 1e-9); expect(out[0]).toBeLessThanOrEqual((cx + 0.75) * FLOE_CELL + 1e-9);
      expect(out[1]).toBeGreaterThanOrEqual((cz + 0.25) * FLOE_CELL - 1e-9); expect(out[1]).toBeLessThanOrEqual((cz + 0.75) * FLOE_CELL + 1e-9);
    }
  });
});
