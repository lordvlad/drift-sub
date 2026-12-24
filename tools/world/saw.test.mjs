// Sawtooth guard: no knife-edged fins or rows of teeth in the seabed on the 1.6 m terrain grid.   bun test tools/world
// The artifact: the wave-cut platform of islets (biomes-islands.js `surfaceY`) left a -4 m shelf that outlived the ledge on every bearing with a partial `arc`;
// once the dome's flank fell below that, each edge of the arc was a radial cliff of 10-30 m that the grid turned into rows of tall triangular teeth.
import { describe, expect, test } from 'bun:test';

const store = new Map([['drift-lang', 'en']]);
globalThis.document ??= { documentElement: {} };
globalThis.navigator ??= { languages: ['en'] };
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };

const nav = await import('../../src/nav.js');
const C = await import('../../src/climate.js');
const { createField } = await import('../../src/world.js');

const STEP = 64 / 40;   // the terrain grid (terrain.js CS / RES)
const T = 120000;

/** the saw runs of a transect: stretches of >= minLen samples whose second differences alternate in sign, each over `thr` metres; returns the largest amplitude (0 = none) */
export function sawAmp(h, thr = 1.5, minLen = 6) {
  let run = 0, prev = 0, amp = 0, worst = 0;
  for (let i = 1; i < h.length - 1; i++) {
    const d = h[i - 1] - 2 * h[i] + h[i + 1], s = Math.abs(d) > thr ? Math.sign(d) : 0;
    if (s !== 0 && (run === 0 || s === -prev)) { run++; amp = Math.max(amp, Math.abs(d)); prev = s; }
    else { if (run >= minLen) worst = Math.max(worst, amp); run = s !== 0 ? 1 : 0; amp = s !== 0 ? Math.abs(d) : 0; prev = s; }
  }
  if (run >= minLen) worst = Math.max(worst, amp);
  return worst;
}

function setup(seed, profile) {
  nav.initNav(seed, false); C.initClimate(seed);
  const field = createField(seed); field.setProfile(profile);
  const spots = [C.zoneSpot('polar', -1, 0, 0), C.zoneSpot('temperate', 1, 0, 0), C.zoneSpot('subtropical', 1, 0, 0), C.zoneSpot('tropical', 0, 0, 0)];
  const seen = new Set(), islets = [];
  for (const s of spots) for (const f of field.featuresNear(s.x, s.z, 2500)) {
    if (f.type !== 'islet' || seen.has(f.id)) continue;
    seen.add(f.id); islets.push(f);
  }
  return { field, islets: islets.slice(0, 14) };
}

/** worst height a vertex of the 1.6 m grid sticks out of (or sinks into) all four of its neighbours, over the islet's footprint */
function worstSpike(field, f) {
  const R = f.f.R + 3, n = Math.ceil((2 * R) / STEP) + 1, x0 = Math.round((f.x - R) / STEP) * STEP, z0 = Math.round((f.z - R) / STEP) * STEP;
  const H = new Float64Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) H[j * n + i] = field.heightAt(x0 + i * STEP, z0 + j * STEP);
  let worst = 0;
  for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
    const h = H[j * n + i], a = H[j * n + i - 1], b = H[j * n + i + 1], c = H[(j - 1) * n + i], d = H[(j + 1) * n + i];
    worst = Math.max(worst, h - Math.max(a, b, c, d), Math.min(a, b, c, d) - h);
  }
  return worst;
}

/** worst height step between neighbouring samples (one grid step apart) on rings round the islet, and the worst saw on its transects */
function ringAndTransects(field, f) {
  const rho = f.f.rho; let step = 0, saw = 0;
  for (const d of [rho + 8, rho + 14, rho + 22, rho + 32]) {
    const n = Math.max(8, Math.floor((2 * Math.PI * d) / STEP)), h = new Float64Array(n + 1);
    for (let k = 0; k <= n; k++) { const a = (k / n) * 2 * Math.PI; h[k] = field.heightAt(f.x + Math.cos(a) * d, f.z + Math.sin(a) * d); }
    for (let k = 0; k < n; k++) step = Math.max(step, Math.abs(h[k + 1] - h[k]));
  }
  const R = f.f.R, n = Math.ceil((2 * R) / STEP) + 1;
  for (const off of [-0.5, -0.25, 0, 0.25, 0.5]) {
    const hx = new Float64Array(n), hz = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      hx[k] = field.heightAt(Math.round((f.x - R) / STEP) * STEP + k * STEP, Math.round((f.z + off * R) / STEP) * STEP);
      hz[k] = field.heightAt(Math.round((f.x + off * R) / STEP) * STEP, Math.round((f.z - R) / STEP) * STEP + k * STEP);
    }
    saw = Math.max(saw, sawAmp(hx, 3, 6), sawAmp(hz, 3, 6));
  }
  return { step, saw };
}

describe('islets: no knife fins or saw teeth', () => {
  for (const profile of ['lemon', 'manta', 'barracuda', 'squid']) {
    test(`seed 5, ${profile}`, () => {
      const { field, islets } = setup(5, profile);
      expect(islets.length).toBeGreaterThan(3);
      let spike = 0, step = 0, saw = 0;
      for (const f of islets) {
        spike = Math.max(spike, worstSpike(field, f));
        const r = ringAndTransects(field, f); step = Math.max(step, r.step); saw = Math.max(saw, r.saw);
      }
      if (process.env.SAW_DEBUG) console.log(profile, { spike, step, saw });
      expect(spike).toBeLessThan(8);   // was 30-43 m
      expect(step).toBeLessThan(12);   // was 18-38 m between two neighbouring ring samples (what is left is the ledge's own 8-9 m edge)
      expect(saw).toBeLessThan(6);     // was 12-24 m of alternating second difference (now none)
    }, T);
  }
});

describe('sawAmp', () => {
  test('flags a row of teeth and ignores a smooth wall or a single step', () => {
    const teeth = Float64Array.from({ length: 30 }, (_, i) => (i % 2 ? 4 : 0));
    expect(sawAmp(teeth)).toBeGreaterThan(6);
    expect(sawAmp(Float64Array.from({ length: 30 }, (_, i) => i * 3))).toBe(0);
    expect(sawAmp(Float64Array.from({ length: 30 }, (_, i) => (i < 15 ? 0 : 20)))).toBe(0);
  });
});
