// Climate zones on the round world: the field (bands, ecotones, warp, pole fold, seam, hemisphere, periodicity, allocation), the species table and the spawn plan hook.   bun test tools/world
import { describe, expect, test } from 'bun:test';

const store = new Map([['drift-lang', 'en']]);
globalThis.document ??= { documentElement: {} };
globalThis.navigator ??= { languages: ['en'] };
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };

const { WORLD_P, HALF } = await import('../../src/world-size.js');
const nav = await import('../../src/nav.js');
const C = await import('../../src/climate.js');
const { setSetting } = await import('../../src/settings.js');
const { SpawnPlan, FAST } = await import('../../src/spawnplan.js');
const { ZONES, CLIMATE } = await import('../../src/data/climates.js');

const SEED = 5;
nav.initNav(SEED, false); C.initClimate(SEED);
const o = { w: {} }, o2 = { w: {} };
const at = (x, z) => C.climateAt(x, z, o);

describe('field', () => {
  test('weights are >= 0, sum to 1; warm 0..1; zone is the dominant one; hemisphere follows the latitude sign', () => {
    for (let z = -HALF; z < HALF; z += 337) for (const x of [0, 12345, -30000]) {
      at(x, z); const w = o.w, s = w.polar + w.temperate + w.subtropical + w.tropical;
      expect(Math.abs(s - 1)).toBeLessThan(1e-12);
      for (const k of ZONES) expect(w[k]).toBeGreaterThanOrEqual(0);
      expect(o.warm).toBeGreaterThanOrEqual(0); expect(o.warm).toBeLessThanOrEqual(1);
      expect(w[o.zone]).toBe(Math.max(w.polar, w.temperate, w.subtropical, w.tropical));
      expect(ZONES[o.zi]).toBe(o.zone);
      expect(o.hemi).toBe(nav.toGeo(x, z).lat >= 0 ? 1 : -1);
      expect(o.temp).toBeGreaterThan(-3); expect(o.temp).toBeLessThan(31);
    }
  });
  test('a lap in z crosses every zone, both hemispheres, polar at both poles; temperature falls from the tropics to the pole', () => {
    const seen = new Set(), hemis = new Set(); let tMax = -9, tMin = 99;
    for (let z = -HALF; z < HALF; z += 500) { at(0, z); seen.add(o.zone); hemis.add(o.hemi); tMax = Math.max(tMax, o.temp); tMin = Math.min(tMin, o.temp); }
    expect([...seen].sort()).toEqual([...ZONES].sort()); expect(hemis.size).toBe(2);
    expect(tMax).toBeGreaterThan(27); expect(tMin).toBeLessThan(-0.5);
  });
  test('a lap in x stays in one band except for the wiggle (the latitude is constant along x)', () => {
    for (const z of [-30000, -9000, 0, 9000, 31000]) {
      let lo = 99, hi = -99;
      for (let x = -HALF; x < HALF; x += 400) { at(x, z); lo = Math.min(lo, o.eff); hi = Math.max(hi, o.eff); }
      expect(hi - lo).toBeLessThanOrEqual(2 * C.WARP_DEG + 1e-9);
    }
  });
  test('periodic in WORLD_P (both axes, several laps)', () => {
    for (const [x, z] of [[100, 200], [-39000, 17000], [39900, -39900], [5, -19968], [123, 39936]]) {
      at(x, z); const a = { ...o, w: { ...o.w } };
      for (const [dx, dz] of [[WORLD_P, 0], [0, WORLD_P], [-2 * WORLD_P, WORLD_P], [WORLD_P, -WORLD_P]]) {
        C.climateAt(x + dx, z + dz, o2);
        expect(Math.abs(o2.warm - a.warm)).toBeLessThan(1e-6); expect(Math.abs(o2.temp - a.temp)).toBeLessThan(1e-6);
        expect(Math.abs(o2.w.polar - a.w.polar)).toBeLessThan(1e-6); expect(o2.zone).toBe(a.zone); expect(o2.hemi).toBe(a.hemi);
      }
    }
  });
  test('continuous: no jump above 0.03 in warm / a weight and 0.15 degrees in temp between points 20 m apart (ecotones, both poles, the equator, the seam)', () => {
    let maxW = 0, maxT = 0, maxZ = 0, n = 0;
    const scan = (fx, fz, len, step) => {
      at(fx(0), fz(0)); let pw = o.warm, pt = o.temp, pp = o.w.polar, ptr = o.w.tropical;
      for (let s = step; s <= len; s += step) {
        at(fx(s), fz(s));
        maxW = Math.max(maxW, Math.abs(o.warm - pw)); maxT = Math.max(maxT, Math.abs(o.temp - pt)); maxZ = Math.max(maxZ, Math.abs(o.w.polar - pp), Math.abs(o.w.tropical - ptr));
        pw = o.warm; pt = o.temp; pp = o.w.polar; ptr = o.w.tropical; n++;
      }
    };
    scan(() => 777, (s) => -HALF - 100 + s, WORLD_P + 200, 20);        // a full lap in z: both poles, both equator crossings and the seam
    scan((s) => -HALF - 100 + s, () => -33000, WORLD_P + 200, 20);     // laps in x across the seam
    scan((s) => -HALF - 100 + s, () => 4000, WORLD_P + 200, 20);
    expect(n).toBeGreaterThan(10000);
    expect(maxW).toBeLessThan(0.03); expect(maxT).toBeLessThan(0.15); expect(maxZ).toBeLessThan(0.03);
  });
  test('warm >= 0.75 is the sea of the old game: the tropical and subtropical cores', () => {
    let seen = 0;
    for (let z = -HALF; z < HALF; z += 250) { at(0, z); if (o.zone === 'tropical' || (o.zone === 'subtropical' && o.w.subtropical > 0.99)) { expect(o.warm).toBeGreaterThanOrEqual(0.75); seen++; } }
    expect(seen).toBeGreaterThan(20);
  });
  test('the isotherms are not straight: the same latitude has another effective latitude along x, bounded by +-5 degrees', () => {
    const z = -12000, vals = new Set(); let lo = 99, hi = -99;
    for (let x = -HALF; x < HALF; x += 1000) { at(x, z); const d = o.eff - Math.abs(o.lat); vals.add(d.toFixed(2)); lo = Math.min(lo, d); hi = Math.max(hi, d); expect(Math.abs(d)).toBeLessThanOrEqual(C.WARP_DEG + 1e-9); }
    expect(vals.size).toBeGreaterThan(20); expect(hi - lo).toBeGreaterThan(2);
  });
  test('the debug setting forces a zone everywhere, the hemisphere stays real, auto restores the field', () => {
    at(3000, -9000); const auto = { ...o, w: { ...o.w } };
    for (const z of ZONES) {
      setSetting('world.climate', z);
      for (const [x, zz] of [[0, 0], [3000, -9000], [-20000, 30000]]) { at(x, zz); expect(o.zone).toBe(z); expect(o.w[z]).toBe(1); expect(o.hemi).toBe(nav.toGeo(x, zz).lat >= 0 ? 1 : -1); }
    }
    at(0, 0); expect(o.warm).toBe(1);   // (the last one forced: tropical)
    setSetting('world.climate', 'auto'); at(3000, -9000);
    expect(o.warm).toBe(auto.warm); expect(o.temp).toBe(auto.temp); expect(o.zone).toBe(auto.zone);
  });
  test('a different seed has different isotherms', () => {
    at(2000, -15000); const a = o.eff; C.initClimate(SEED + 1); at(2000, -15000); const b = o.eff; C.initClimate(SEED);
    expect(Math.abs(a - b)).toBeGreaterThan(1e-6);
  });
  test('allocation free: 600k calls do not grow the heap', () => {
    for (let i = 0; i < 20000; i++) C.climateAt(i * 7.3, -i * 11.1, o);   // warm up
    Bun.gc(true); const h0 = process.memoryUsage().heapUsed;
    for (let i = 0; i < 200000; i++) { C.climateAt(i * 5.7 - 500000, i * 3.1 - 200000, o); C.climateMul('walrus', i * 2.1, i * 0.7); C.climateMul('tang', i * 0.3, -i * 1.9); }
    Bun.gc(true); const dh = process.memoryUsage().heapUsed - h0;
    expect(dh).toBeLessThan(1.5 * 1024 * 1024);
  });
});

describe('species table', () => {
  const at4 = (zone, hemi, sp) => { const s = C.zoneSpot(zone, hemi, 0, 0); return C.climateMul(sp, s.x, s.z); };
  test('every zone has a stretch in both hemispheres; zoneSpot lands in it', () => {
    for (const z of ZONES) for (const h of [1, -1]) {
      const s = C.zoneSpot(z, h, 1234, -2345); at(s.x, s.z);
      expect(o.zone).toBe(z); expect(o.hemi).toBe(h);
    }
  });
  test('rows are 4 numbers in 0..1.5 (+ an optional hemisphere)', () => {
    for (const r of Object.values(CLIMATE)) {
      expect(r.length === 4 || r.length === 5).toBe(true);
      for (let i = 0; i < 4; i++) { expect(r[i]).toBeGreaterThanOrEqual(0); expect(r[i]).toBeLessThanOrEqual(1.5); }
      if (r.length === 5) expect(['n', 's']).toContain(r[4]);
    }
  });
  test('cold animals live only in the cold, warm ones only in the warm, polar ones in their hemisphere', () => {
    expect(at4('polar', 1, 'walrus')).toBeCloseTo(1, 1); expect(at4('polar', -1, 'walrus')).toBeLessThan(0.02);
    for (const id of ['narwhal', 'beluga', 'walrus', 'puffin']) { expect(at4('tropical', 1, id)).toBe(0); expect(at4('subtropical', 1, id)).toBe(0); expect(at4('polar', -1, id)).toBeLessThan(0.02); }
    for (const id of ['tang', 'anthias', 'whaleshark', 'manta', 'greenturtle', 'giantclam']) { expect(at4('polar', 1, id)).toBe(0); expect(at4('polar', -1, id)).toBe(0); expect(at4('tropical', 1, id)).toBeCloseTo(1, 6); }
    for (const id of ['sunflowerstar', 'californiacucumber', 'europeanlobster', 'giantbarnacle', 'seahare']) { expect(at4('tropical', 1, id)).toBe(0); expect(at4('tropical', -1, id)).toBe(0); expect(at4('temperate', 1, id)).toBeGreaterThan(0.9); }
    for (const id of ['lantern', 'giantsquid', 'angler', 'spermwhale']) for (const z of ZONES) expect(at4(z, 1, id)).toBeGreaterThan(0.79);
  });
  test('an ecotone sweep of one species is smooth (no step above 0.03 per 20 m)', () => {
    const s = C.zoneSpot('polar', 1, 0, 0); let prev = -1, maxStep = 0, lo = 9, hi = -9;
    for (let d = -4000; d <= 4000; d += 20) { const m = C.climateMul('walrus', s.x, s.z + d); if (prev >= 0) maxStep = Math.max(maxStep, Math.abs(m - prev)); prev = m; lo = Math.min(lo, m); hi = Math.max(hi, m); }
    expect(maxStep).toBeLessThan(0.03); expect(lo).toBe(0); expect(hi).toBeGreaterThan(0.99);
  });
  test('every bestiary species has a row', async () => {
    const mods = ['birds', 'cephalopods', 'crabs', 'crustaceans', 'cuttlefish', 'deep', 'dugong', 'echinoderms', 'gastropods', 'jellies', 'manatee', 'mangrove-fish', 'mangrove-shore', 'pelagic', 'penguins', 'pinnipeds', 'shellfish', 'sunfish', 'turtles', 'whaleshark'];
    for (const m of mods) await import('../../src/groups/' + m + '.js');
    const { BESTIARY } = await import('../../src/species.js');
    const missing = BESTIARY.filter((s) => !CLIMATE[s.id]).map((s) => s.id);
    expect(missing).toEqual([]);
    expect(BESTIARY.length).toBeGreaterThan(90);
    for (const id of Object.keys(CLIMATE)) expect(BESTIARY.some((s) => s.id === id)).toBe(true);   // no row for a species that does not exist
  });
});

describe('spawn plan hook', () => {
  const T = 1.7e9;
  const sub = (x, z) => ({ pos: { x, z } });
  const drainAll = (plan, d, x, z) => { const s = sub(x, z), out = []; for (let k; (k = plan.claim(d, s, 3));) out.push(k.sid); return out; };
  const make = (clim) => { const plan = new SpawnPlan(7, () => T); return { plan, d: plan.define('t.x', { dens: 900, cap: 3, minD: 0, maxD: 400, win: FAST, clim }) }; };
  test('clim thins sites by the species affinity at the site; the same seed and window give the same plan', () => {
    for (const [zone, hemi] of [['polar', 1], ['polar', -1], ['tropical', 1], ['temperate', 1]]) {
      const s = C.zoneSpot(zone, hemi, 0, 0), n = (id) => { const { plan, d } = make(id); return drainAll(plan, d, s.x, s.z).length; };
      const base = (() => { const { plan, d } = make(undefined); return drainAll(plan, d, s.x, s.z).length; })();
      expect(base).toBeGreaterThan(100);
      if (zone === 'polar' && hemi === 1) { expect(n('walrus')).toBeGreaterThan(base * 0.9); expect(n('tang')).toBe(0); }
      if (zone === 'polar' && hemi === -1) { expect(n('walrus')).toBeLessThan(base * 0.05); expect(n('tang')).toBe(0); }
      if (zone === 'tropical') { expect(n('walrus')).toBe(0); expect(n('tang')).toBe(base); }
      if (zone === 'temperate') { expect(n('sunflowerstar')).toBeGreaterThan(base * 0.9); expect(n('tang')).toBeLessThan(base * 0.2); }
    }
    const a = make('seal'), b = make('seal'), s = C.zoneSpot('temperate', 1, 0, 0);
    expect(drainAll(a.plan, a.d, s.x, s.z)).toEqual(drainAll(b.plan, b.d, s.x, s.z));
  });
  test('a function clim gets the site, and spawnPlan lists clim and the need', () => {
    const s = C.zoneSpot('tropical', 1, 0, 0), { plan, d } = make((site) => (site.u < 0.5 ? 0 : 1));
    const list = plan.sitesNear(s.x, s.z, 300);
    expect(list.length).toBeGreaterThan(50);
    for (const e of list) expect(e.clim === 0 || e.clim === 1).toBe(true);
    expect(drainAll(plan, d, s.x, s.z).length).toBeLessThan(list.length);
  });
  test('admit takes a multiplier', () => {
    const plan = new SpawnPlan(7, () => T), d = plan.define('t.e', { dens: 0, cap: 1 });
    let a = 0, b = 0, c = 0; for (let k = 0; k < 500; k++) { const e = plan.entity(d, k, 0); if (plan.admit(e, 1)) a++; if (plan.admit(e, 1, 0.5)) b++; if (plan.admit(e, 1, 0)) c++; }
    expect(a).toBe(500); expect(b).toBeGreaterThan(200); expect(b).toBeLessThan(300); expect(c).toBe(0);
  });
});
