// The periscope's pure parts (src/periscope.js): mast easing, the eye's offset with the ground clearance, the over-under band.   bun test tools/periscope
import { describe, expect, test } from 'bun:test';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { PERI, periEase, periStep, periOffset, inOverBand, periAvailable, labelRel } = await import('../../src/periscope.js');
const { settings } = await import('../../src/settings.js');

describe('mast stroke', () => {
  test('smoothstep: 0 and 1 at the ends, 0.5 in the middle, flat at both ends', () => {
    expect(periEase(0)).toBe(0); expect(periEase(1)).toBe(1); expect(periEase(0.5)).toBe(0.5);
    expect(periEase(0.05)).toBeLessThan(0.01); expect(periEase(0.95)).toBeGreaterThan(0.99);
  });
  test('0.4 s from in to out, and back; never leaves 0..1; no jump per frame', () => {
    let k = 0, n = 0, maxStep = 0, prev = 0;
    while (k < 1 && n < 1000) { k = periStep(k, true, 1 / 60); maxStep = Math.max(maxStep, periEase(k) - prev); prev = periEase(k); n++; }
    expect(n).toBeGreaterThanOrEqual(24); expect(n).toBeLessThanOrEqual(25); expect(k).toBe(1);
    expect(maxStep).toBeLessThan(0.07);   // at most 7% of the lift in one 60 Hz frame
    for (n = 0; k > 0 && n < 1000; n++) k = periStep(k, false, 1 / 60);
    expect(n).toBeGreaterThanOrEqual(24); expect(n).toBeLessThanOrEqual(25); expect(k).toBe(0);
    expect(periStep(1, true, 5)).toBe(1); expect(periStep(0, false, 5)).toBe(0);
  });
  test('a long frame still ends exactly at the target', () => {
    expect(periStep(0.1, true, 0.1)).toBeCloseTo(0.35, 6); expect(periStep(0.9, true, 0.1)).toBe(1);
  });
});

describe('the eye offset', () => {
  test('0 while retracted, the full lift when out, the eased part in between', () => {
    expect(periOffset(0, 1.5, 0, -50)).toBe(0);
    expect(periOffset(1, 1.5, 0, -50)).toBe(1.5);
    expect(periOffset(0.5, 1.5, 0, -50)).toBeCloseTo(0.75, 9);
    expect(periOffset(2, 1.5, 0, -50)).toBe(1.5);
  });
  test('monotone and continuous in k', () => {
    let prev = 0;
    for (let i = 1; i <= 100; i++) { const o = periOffset(i / 100, 1.5, -20, -22); expect(o).toBeGreaterThanOrEqual(prev); expect(o - prev).toBeLessThan(0.06); prev = o; }
  });
  test('an eye that would sit inside the ground is lifted clear of it (0.3 m), scaled by the stroke so there is still no jump', () => {
    expect(periOffset(1, 1.5, -10, -8)).toBeCloseTo(2.3, 9);   // ground 2 m above the eye: the head clears it by 0.3 m
    expect(periOffset(0.5, 1.5, -10, -8)).toBeCloseTo(1.15, 9);
    expect(periOffset(0, 1.5, -10, -8)).toBe(0);
    expect(periOffset(1, 1.5, -10, -9.9)).toBe(1.5);   // ground just under the eye: the setting is already enough
  });
  test('ground far below: the lift is exactly the setting', () => {
    for (const lift of [0.5, 1.5, 3]) expect(periOffset(1, lift, -5, -40)).toBe(lift);
  });
});

describe('over-under band', () => {
  test('without the periscope: only the lens at the waterline, as before', () => {
    for (const rel of [-0.6, -0.3, 0, 0.3, 0.6]) expect(inOverBand(rel, 0, 0.6)).toBe(true);
    for (const rel of [-0.7, 0.61, 1.1, 1.5, 2]) expect(inOverBand(rel, 0, 0.6)).toBe(false);
  });
  test('periscope out: the hull at the surface counts, the head may stand up to 2.5 m above the waves', () => {
    expect(inOverBand(1.1, 1.5, 0.6)).toBe(true);    // floating sub, hull eye at -0.4
    expect(inOverBand(1.5, 1.5, 0.6)).toBe(true);    // hull eye at the waterline
    expect(inOverBand(2.0, 1.5, 0.6)).toBe(true);    // hull eye 0.5 above
    expect(inOverBand(2.3, 1.5, 0.6)).toBe(false);   // hull eye 0.8 above the waterline
    expect(inOverBand(3.0, 3, 0.6)).toBe(false);     // head above the 2.5 m limit
    expect(inOverBand(-1.5, 1.5, 0.6)).toBe(false);  // sub 3 m down: the lens is 1.5 m under water
    expect(inOverBand(0.2, 1.5, 0.6)).toBe(true);    // head at the waterline (sub 1.3 m down)
  });
});

describe('availability', () => {
  test('only the owned item, the main sub, free of mini games', () => {
    expect(periAvailable(true, false, false, false)).toBe(true);
    expect(periAvailable(false, false, false, false)).toBe(false);
    expect(periAvailable(true, true, false, false)).toBe(false);
    expect(periAvailable(true, false, true, false)).toBe(false);
    expect(periAvailable(true, false, false, true)).toBe(false);
  });
});

describe('debug setting', () => {
  test('camera.periscope: default 1.5 m, 0.5 to 3, writes PERI.lift', () => {
    const d = settings.Sub['camera.periscope'];
    expect(d.default).toBe(1.5); expect(d.min).toBe(0.5); expect(d.max).toBe(3); expect(PERI.lift).toBe(1.5);
    d.apply(2.2); expect(PERI.lift).toBe(2.2); d.apply(1.5);
  });
});

describe('album text height', () => {
  test('without the mast it is the eye height, unchanged', () => {
    for (const r of [-12, -0.4, 0, 0.3, 2.4]) expect(labelRel(r, 0)).toBe(r);
  });
  test('with the mast it is the hull height; a head out of the water reads at the surface while the hull is just under it', () => {
    expect(labelRel(1.13, 1.5)).toBeCloseTo(-0.3, 9);    // floating Lemon, hull eye 0.37 under: "at the surface"
    expect(labelRel(1.5, 1.5)).toBeCloseTo(0, 9);
    expect(labelRel(3.5, 1.5)).toBeCloseTo(2, 9);        // a leaping sub: 2 m above the waves
    expect(labelRel(-1.5, 1.5)).toBeCloseTo(-3, 9);      // hull 3 m down, the head under water too: "3 m deep"
    expect(labelRel(0.5, 1.5)).toBeCloseTo(-0.3, 9);     // head just above the waves, hull 1 m under: still the surface
  });
});
