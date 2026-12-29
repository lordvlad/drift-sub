// Headlight Mk II (item lamp2, src/lamps.js, setLampWide in src/subs.js): catalogue entry, stat flag, rig numbers, lit patch on a flat floor, every sub's lights.   bun test tools/lamps
import { describe, expect, test } from 'bun:test';

const store = new Map();
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
globalThis.addEventListener ??= () => {}; globalThis.document ??= { addEventListener() {}, documentElement: {} };
const { Fleet, ITEM, ITEMS } = await import('../../src/fleet.js');
const { LAMP_MK1, LAMP_MK2, lampRig, beamHalfAngle, floorLight } = await import('../../src/lamps.js');
const { createSubModel, createMiniModel, SUB_TYPES } = await import('../../src/subs.js');

const wallet = (n) => ({ n, spend(v) { this.n -= v; } });

describe('catalogue', () => {
  test('Headlight Mk II: Lights & lenses, needs the headlights, about 8,000 pearls', () => {
    const it = ITEM.lamp2;
    expect(it.name).toBe('Headlight Mk II'); expect(it.group).toBe('Lights & lenses'); expect(it.requires).toBe('lamp'); expect(it.price).toBe(8000);
    expect(it.shared).toBeFalsy(); expect(it.consumable).toBeFalsy();
    expect(it.effect).toBe('Wider light cones: the lamps light up a much broader area ahead, at the cost of a slightly shorter reach.');
    expect(ITEMS.indexOf(it)).toBeGreaterThan(ITEMS.indexOf(ITEM.lamp));
  });
  test('buy flow: blocked without headlights, then bought per sub; stats().lamp2 follows the active sub', () => {
    store.clear(); const f = new Fleet(), w = wallet(1e6);
    expect(f.itemBlock('lamp2', w)).toBe('needs Headlights'); expect(f.stats().lamp2).toBe(false);
    expect(f.buyItem('lamp', w).ok).toBe(true);
    expect(f.itemBlock('lamp2', w)).toBe('');
    expect(f.itemBlock('lamp2', wallet(7999))).toBe('pearls');
    expect(f.buyItem('lamp2', w)).toMatchObject({ ok: true, price: 8000 });
    expect(f.stats().lamp2).toBe(true); expect(f.stats().hasLamp).toBe(true);
    expect(f.itemBlock('lamp2', w)).toBe('owned');
  });
  test('prices: sub factor, and half price once it is fitted to another sub', () => {
    store.clear(); const f = new Fleet();
    f.owned.push('manta', 'squid'); f.items.manta = ['lamp']; f.items.squid = ['lamp'];
    expect(f.priceOf('lamp2', 'lemon')).toBe(8000); expect(f.priceOf('lamp2', 'manta')).toBe(9200); expect(f.priceOf('lamp2', 'squid')).toBe(12000);
    f.items.lemon.push('lamp', 'lamp2');
    expect(f.fittedElsewhere('lamp2', 'manta')).toBe('lemon');
    expect(f.priceOf('lamp2', 'manta')).toBe(4600); expect(f.priceOf('lamp2', 'squid')).toBe(6000);
    expect(f.stats('manta').lamp2).toBe(false); expect(f.stats('lemon').lamp2).toBe(true);
  });
});

describe('rig numbers', () => {
  test('Mk II: 1.6-1.8x the spot angle, softer edge, 15-20% shorter reach, a slightly lower peak', () => {
    expect(lampRig(false)).toBe(LAMP_MK1); expect(lampRig(true)).toBe(LAMP_MK2);
    expect(LAMP_MK2.angle / LAMP_MK1.angle).toBeGreaterThanOrEqual(1.6); expect(LAMP_MK2.angle / LAMP_MK1.angle).toBeLessThanOrEqual(1.8);
    expect(LAMP_MK2.penumbra).toBeGreaterThan(LAMP_MK1.penumbra); expect(LAMP_MK2.penumbra).toBeLessThan(1);
    const reach = 1 - LAMP_MK2.distance / LAMP_MK1.distance; expect(reach).toBeGreaterThanOrEqual(0.15); expect(reach).toBeLessThanOrEqual(0.2);
    const peak = LAMP_MK2.intensity / LAMP_MK1.intensity; expect(peak).toBeLessThan(1); expect(peak).toBeGreaterThan(0.75);
  });
  test('the visible beam cone widens as much as the light, and its length follows the reach', () => {
    const k = beamHalfAngle(LAMP_MK2) / beamHalfAngle(LAMP_MK1);
    expect(k).toBeGreaterThanOrEqual(1.6); expect(k).toBeLessThanOrEqual(1.8);
    expect(LAMP_MK2.beamL / LAMP_MK1.beamL).toBeCloseTo(LAMP_MK2.distance / LAMP_MK1.distance, 1);
  });
  test('glare ramp: Mk I is the old 0.3..0.8, Mk II reaches further off the nose, never behind the sub', () => {
    expect(LAMP_MK1.glare).toEqual([0.3, 0.5]);
    const ramp = (r, c) => Math.min(1, Math.max(0, (c - r.glare[0]) / r.glare[1]));
    for (const c of [0.1, 0.3, 0.5, 0.7]) expect(ramp(LAMP_MK2, c)).toBeGreaterThan(ramp(LAMP_MK1, c));
    expect(ramp(LAMP_MK2, -0.01)).toBe(0); expect(ramp(LAMP_MK2, 1)).toBe(1); expect(ramp(LAMP_MK1, 0.8)).toBe(1);
  });
});

describe('lit patch on a flat floor', () => {
  // a floor point is lit when the lamp's irradiance there passes `thr`; the lamp hangs h m up and points `pitch` rad down
  const lit = (r, h, pitch, thr, dx = 0.25) => {
    let a = 0, flux = 0;
    for (let x = 0; x < 80; x += dx) for (let z = -50; z < 50; z += dx) { const e = floorLight(r, h, pitch, x, z); if (e > thr) a += dx * dx; flux += e * dx * dx; }
    return { a, flux };
  };
  for (const [h, pitch] of [[5, 0.35], [10, 0.35], [5, 0.05], [10, 0.05]]) {
    test(`${h} m above the floor, nose ${(pitch * 57.3).toFixed(0)}° down: the Mk II lights up clearly more floor, for no more than 2.5x the light`, () => {
      const a = lit(LAMP_MK1, h, pitch, 0.1), b = lit(LAMP_MK2, h, pitch, 0.1);
      expect(b.a).toBeGreaterThan(a.a * 1.3); expect(b.flux).toBeLessThan(a.flux * 2.5);
    });
  }
});

describe('models', () => {
  const spotsOf = (m) => { const s = []; m.group.traverse((o) => { if (o.isSpotLight) s.push(o); }); return s; };
  const beamsOf = (m) => { const s = []; m.group.traverse((o) => { if (o.isMesh && o.material && o.material.vertexColors && o.material.transparent) s.push(o); }); return s; };
  for (const type of SUB_TYPES) {
    test(`${type}: two lamps, the same lights are re-tuned (no extra lights), both ways, with the paint tint kept`, () => {
      const m = createSubModel(type), n = spotsOf(m).length, nb = beamsOf(m).length;
      expect(n).toBe(2); expect(nb).toBe(2);
      m.setPaint({ lamp: 0xff8800 }); m.setLamps(1);
      const spots = spotsOf(m), col = spots[0].color.getHex();
      expect(spots[0].angle).toBe(LAMP_MK1.angle); expect(spots[0].intensity).toBe(LAMP_MK1.intensity);
      m.setLampWide(true);
      expect(spotsOf(m).length).toBe(n); expect(beamsOf(m).length).toBe(nb);
      for (const s of spotsOf(m)) { expect(s.angle).toBe(LAMP_MK2.angle); expect(s.penumbra).toBe(LAMP_MK2.penumbra); expect(s.distance).toBe(LAMP_MK2.distance); expect(s.intensity).toBe(LAMP_MK2.intensity); expect(s.color.getHex()).toBe(col); }
      for (const b of beamsOf(m)) { expect(b.scale.x).toBe(LAMP_MK2.beamR); expect(b.scale.z).toBe(LAMP_MK2.beamL); }
      m.setLamps(0.5); expect(spotsOf(m)[0].intensity).toBeCloseTo(LAMP_MK2.intensity * 0.5, 6);
      m.setLampWide(false);
      for (const s of spotsOf(m)) { expect(s.angle).toBe(LAMP_MK1.angle); expect(s.distance).toBe(LAMP_MK1.distance); }
      for (const b of beamsOf(m)) expect(b.scale.x).toBe(1);
    });
  }
  test('the mini sub keeps its own small lamps (it is never widened)', () => {
    const m = createMiniModel(), s = spotsOf(m);
    expect(s[0].angle).toBe(0.6); expect(s[0].distance).toBe(28);
  });
});
