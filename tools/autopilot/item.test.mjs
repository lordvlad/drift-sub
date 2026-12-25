// The Autopilot shop item (src/fleet.js): shared, needs the Full map, about 20,000 pearls, one flag in stats().   bun test tools/autopilot
import { describe, expect, test } from 'bun:test';

const store = new Map();
globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
globalThis.addEventListener ??= () => {}; globalThis.document ??= { addEventListener() {}, documentElement: {} };
const { Fleet, ITEM } = await import('../../src/fleet.js');

describe('autopilot item', () => {
  test('in the Instruments group, shared by all subs, needs the Full map, about 20,000 pearls', () => {
    const it = ITEM.autopilot;
    expect(it.group).toBe('Instruments'); expect(it.shared).toBe(true); expect(it.requires).toBe('map'); expect(it.price).toBe(20000); expect(it.name).toBe('Autopilot');
  });
  test('cannot be bought without the Full map; once bought every sub has it, and the price is the same on every sub', () => {
    store.clear(); const f = new Fleet(), w = { n: 1e6, spend(v) { this.n -= v; } };
    expect(f.itemBlock('autopilot', w)).toBe('needs Full map');
    expect(f.stats().autopilot).toBe(false);
    f.shared.push('nav', 'map');
    expect(f.itemBlock('autopilot', w)).toBe('');
    expect(f.priceOf('autopilot')).toBe(20000); expect(f.priceOf('autopilot', 'squid')).toBe(20000);
    expect(f.buyItem('autopilot', w)).toMatchObject({ ok: true, price: 20000 });
    expect(f.stats().autopilot).toBe(true); expect(f.has('autopilot', 'manta')).toBe(true);
    expect(f.itemBlock('autopilot', w)).toBe('owned');
    expect(f.itemBlock('autopilot', { n: 5 }, 'lemon')).toBe('owned');
  });
  test('needs the pearls', () => {
    store.clear(); const f = new Fleet(); f.shared.push('nav', 'map');
    expect(f.itemBlock('autopilot', { n: 19999 })).toBe('pearls');
  });
});
