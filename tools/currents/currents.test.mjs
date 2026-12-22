import { describe, expect, test } from 'bun:test';
import { createCurrents, CU, DESIGN } from '../../src/currents.js';
import { CurrentStore, MAX_CHUNKS } from '../../src/currents-store.js';
import { WORLD_P, HALF } from '../../src/world-size.js';

const deep = { heightAt: () => -200 }, shallow = { heightAt: () => -12 };
const lcg = (s) => () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;

describe('currents field', () => {
  const cu = createCurrents(5, deep), o = {}, o2 = {};
  test('periodic with the round world and continuous across the seam', () => {
    const r = lcg(1);
    for (let i = 0; i < 3000; i++) {
      const x = (r() - 0.5) * 2 * WORLD_P, z = (r() - 0.5) * 2 * WORLD_P; cu.flow(x, z, o); const a = [o.x, o.z];
      cu.flow(x + WORLD_P, z - 2 * WORLD_P, o2); expect(Math.abs(o2.x - a[0]) + Math.abs(o2.z - a[1])).toBeLessThan(1e-9);
    }
    let prev = null, maxStep = 0;   // one metre steps across x = HALF: no jump at the seam (a value step of 1 m is at most ~0.1 m/s anywhere)
    for (let x = HALF - 400; x <= HALF + 400; x += 1) { cu.flow(x, 4000, o); if (prev) maxStep = Math.max(maxStep, Math.hypot(o.x - prev[0], o.z - prev[1])); prev = [o.x, o.z]; }
    expect(maxStep).toBeLessThan(0.1);
  });
  test('smooth profile: zero at the edge, no jumps in value or slope along a transect', () => {
    const r = lcg(7); let checked = 0;
    for (let tr = 0; tr < 40 && checked < 3; tr++) {
      const x0 = (r() - 0.5) * 30000, z0 = (r() - 0.5) * 30000, a = r() * 6.28, dx = Math.cos(a), dz = Math.sin(a);
      let peak = 0; const w = [];
      for (let i = 0; i < 1500; i++) { cu.flow(x0 + dx * i * 2, z0 + dz * i * 2, o); w.push([o.x, o.z]); peak = Math.max(peak, o.speed); }
      if (peak < 0.5) continue; checked++;
      let maxStep = 0, maxSlopeStep = 0, prev = null;
      for (let i = 1; i < w.length; i++) { const s = Math.hypot(w[i][0] - w[i - 1][0], w[i][1] - w[i - 1][1]); maxStep = Math.max(maxStep, s); const sl = [(w[i][0] - w[i - 1][0]) / 2, (w[i][1] - w[i - 1][1]) / 2]; if (prev) maxSlopeStep = Math.max(maxSlopeStep, Math.hypot(sl[0] - prev[0], sl[1] - prev[1])); prev = sl; }
      expect(maxStep).toBeLessThan(0.12);        // per 2 m
      expect(maxSlopeStep).toBeLessThan(0.02);   // slope change per 2 m (m/s per m)
    }
    expect(checked).toBeGreaterThan(0);
  });
  test('centre(): the foot lies on the level line of its ribbon and the flow is tangent to it', () => {
    const r = lcg(3); let n = 0;
    for (let i = 0; i < 4000 && n < 20; i++) {
      const x = (r() - 0.5) * 40000, z = (r() - 0.5) * 40000; cu.flow(x, z, o); if (o.speed < 0.6) continue;
      const c = {}; cu.centre(x, z, c); expect(c.ok).toBe(true); n++;
      expect(Math.abs(cu.psi(c.cx, c.cz) - c.k * DESIGN.level)).toBeLessThan(1e-7);
      const e = 0.5, gx = (cu.psi(c.cx + e, c.cz) - cu.psi(c.cx - e, c.cz)) / (2 * e), gz = (cu.psi(c.cx, c.cz + e) - cu.psi(c.cx, c.cz - e)) / (2 * e);
      expect(Math.abs(gx * c.dx + gz * c.dz) / Math.hypot(gx, gz)).toBeLessThan(1e-4);
      expect(Math.hypot(c.dx, c.dz)).toBeCloseTo(1, 6);
    }
    expect(n).toBeGreaterThan(5);
  });
  test('width follows the centre speed and the setting', () => {
    const r = lcg(11); const rows = [];
    for (let i = 0; i < 6000 && rows.length < 60; i++) { const x = (r() - 0.5) * 60000, z = (r() - 0.5) * 60000; cu.flow(x, z, o); if (o.speed < 0.3) continue; const c = {}; cu.centre(x, z, c); if (c.ok && c.V > 0.3) rows.push([c.V, c.hw]); }
    const slow = rows.filter((q) => q[0] < 1.2).map((q) => q[1]), fast = rows.filter((q) => q[0] > 1.8).map((q) => q[1]);
    expect(Math.min(...slow)).toBeGreaterThan(30); expect(Math.max(...fast)).toBeLessThan(300);
    expect(fast.reduce((a, b) => a + b, 0) / fast.length).toBeGreaterThan(slow.reduce((a, b) => a + b, 0) / slow.length);
  });
  test('strength 0 is no current; shallow water has none', () => {
    const sh = createCurrents(5, shallow), r = lcg(5);
    for (let i = 0; i < 2000; i++) { sh.flow((r() - 0.5) * 40000, (r() - 0.5) * 40000, o); expect(o.speed).toBe(0); }
    const old = CU.strength; CU.strength = 0;
    for (let i = 0; i < 500; i++) { cu.flow((r() - 0.5) * 40000, (r() - 0.5) * 40000, o); expect(o.speed).toBe(0); }
    CU.strength = old;
  });
  test('vertical profile: full to 50 m, zero from 110 m, weaker at the seabed', () => {
    const r = lcg(9);
    for (let i = 0; i < 5000; i++) {
      const x = (r() - 0.5) * 40000, z = (r() - 0.5) * 40000; cu.flow(x, z, o); if (o.speed < 0.8) continue;
      const full = o.speed; cu.at(x, -40, z, o2, -300); expect(o2.speed).toBeCloseTo(full, 9);
      cu.at(x, -111, z, o2, -300); expect(o2.speed).toBe(0);
      cu.at(x, -80, z, o2, -300); expect(o2.speed).toBeLessThan(full); expect(o2.speed).toBeGreaterThan(0);
      cu.at(x, -299.5, z, o2, -300); expect(o2.speed).toBeLessThan(full * 0.5); return;
    }
    throw new Error('no strong ribbon found');
  });
});

describe('discovered currents store', () => {
  test('mark / has use the canonical cell (a lap later is the same cell)', () => {
    const s = new CurrentStore(); expect(s.mark(100, -200)).toBe(true); expect(s.mark(110, -199)).toBe(false);
    expect(s.has(100 + WORLD_P, -200 - 3 * WORLD_P)).toBe(true); expect(s.has(100 + 70, -200)).toBe(false); expect(s.cells).toBe(1);
  });
  test('encode / decode round trip, small, and a bad string leaves an empty set', () => {
    const s = new CurrentStore(), r = lcg(2); const pts = [];
    for (let i = 0; i < 400; i++) { const x = (r() - 0.5) * 30000, z = (r() - 0.5) * 30000; pts.push([x, z]); s.mark(x, z); }
    const str = s.encode(); expect(str.startsWith('v1:')).toBe(true);
    const t = new CurrentStore(); expect(t.decode(str)).toBe(true); expect(t.cells).toBe(s.cells);
    for (const [x, z] of pts) expect(t.has(x, z)).toBe(true);
    expect(t.has(777777, 1)).toBe(t.has(777777 - WORLD_P * 10, 1));
    expect(t.encode()).toBe(str);
    const u = new CurrentStore(); u.mark(1, 1); expect(u.decode('garbage')).toBe(false); expect(u.cells).toBe(0); expect(u.decode('v1:AAAA')).toBe(true);
  });
  test('bounded: chunks beyond the cap are ignored', () => {
    const s = new CurrentStore(); let n = 0;
    for (let cj = 0; cj < 78 && n <= MAX_CHUNKS + 10; cj++) for (let ci = 0; ci < 78; ci++) { s.mark(-HALF + ci * 1024 + 5, -HALF + cj * 1024 + 5); n++; }
    expect(s.size).toBeLessThanOrEqual(MAX_CHUNKS); expect(s.encode().length).toBeLessThan(MAX_CHUNKS * 60);
  });
});
