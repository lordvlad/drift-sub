// Resume where you left off (src/resume.js): the record, the safe placement, the write scheme and the choice at boot.   bun test tools/resume
import { describe, expect, test } from 'bun:test';
import { makeRecord, parseRecord, newest, placeSafely, createResume, CFG, POS_KEY, SYNC_KEY } from '../../src/resume.js';
import { WORLD_P, HALF } from '../../src/world-size.js';

const store = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } }; };
const S = (x, z, o = {}) => ({ x, z, y: -20, yaw: 1.5, pitch: 0.1, hold: false, ...o });

describe('record', () => {
  test('canonical position, rounded, round trip', () => {
    const r = makeRecord({ x: WORLD_P + 12.34, z: -WORLD_P * 2 + 5, y: -20.04, yaw: 1.23456, pitch: 0 }, 1000);
    expect(r).toEqual({ v: 1, t: 1000, x: 12.3, z: 5, y: -20, yaw: 1.235, pitch: 0 });
    expect(parseRecord(JSON.stringify(r))).toEqual(r);
  });
  test('anything unusable is null', () => {
    for (const bad of [null, '', 'x', '{}', JSON.stringify({ v: 2, t: 1, x: 0, z: 0, y: 0, yaw: 0 }), JSON.stringify({ v: 1, t: 1, x: 'a', z: 0, y: 0, yaw: 0 }),
      JSON.stringify({ v: 1, t: 1, x: 0, z: 0, y: null, yaw: 0 }), JSON.stringify({ v: 1, t: 1, x: 9 * WORLD_P, z: 0, y: 0, yaw: 0 })]) expect(parseRecord(bad)).toBe(null);
    expect(parseRecord(JSON.stringify({ v: 1, t: 1, x: 1, z: 2, y: 3, yaw: 0 })).pitch).toBe(0);   // pitch is optional
    expect(parseRecord(JSON.stringify({ v: 1, t: 1, x: 1, z: 2, y: 30, yaw: 0 })).y).toBe(5);       // never far above the waterline
  });
  test('newest takes the larger t, a tie keeps the first', () => {
    const a = { t: 5 }, b = { t: 9 };
    expect(newest(a, b)).toBe(b); expect(newest(b, a)).toBe(b); expect(newest(a, { t: 5 })).toBe(a); expect(newest(null, a)).toBe(a); expect(newest(a, null)).toBe(a);
  });
});

describe('safe placement', () => {
  const rec = { x: 100, z: 200, y: -30, yaw: 2, pitch: 0.2, t: 1 };
  const W = (heightAt, extra = {}) => ({ heightAt, radius: 1.5, maxDepth: 60, start: [0, 0, -15], ...extra });
  test('an unchanged world: exactly as saved', () => {
    const p = placeSafely(rec, W(() => -70));
    expect(p).toEqual({ x: 100, z: 200, y: -30, yaw: 2, pitch: 0.2, how: '' });
  });
  test('the ground rose into the hull: lifted to ground + radius + 2', () => {
    const p = placeSafely(rec, W(() => -29));
    expect(p.how).toBe('lifted'); expect(p.y).toBeCloseTo(-29 + 1.5 + 2, 9); expect(p.x).toBe(100);
  });
  test('land or flats: the nearest water with room, deterministic, the hull never in the ground', () => {
    const island = (x, z) => (Math.hypot(x - 100, z - 200) < 300 ? 8 : -60);   // an island of 300 m around the saved spot
    const p = placeSafely(rec, W(island));
    expect(p.how).toBe('moved'); expect(island(p.x, p.z)).toBeLessThanOrEqual(-5.5);
    const d = Math.hypot(p.x - 100, p.z - 200); expect(d).toBeGreaterThan(299); expect(d).toBeLessThan(330);   // the nearest ring that is water
    expect(p.y).toBeGreaterThanOrEqual(-60 + 3.5 - 1e-9); expect(p).toEqual(placeSafely(rec, W(island)));
  });
  test('floating stays floating; a saved spot above the waterline is capped to it', () => {
    expect(placeSafely({ ...rec, y: 0.1 }, W(() => -40)).y).toBeCloseTo(0.1, 9);
    expect(placeSafely({ ...rec, y: 4 }, W(() => -40)).y).toBeCloseTo(0.2, 9);
  });
  test('the depth limit of the sub (another sub may be active now) is respected', () => {
    expect(placeSafely({ ...rec, y: -90 }, W(() => -200, { maxDepth: 45 })).y).toBeCloseTo(-37, 9);
  });
  test('no water within 3 km: the start of the world', () => {
    const p = placeSafely(rec, W(() => 5, { start: [40, 50, -12] }));
    expect(p.how).toBe('start'); expect([p.x, p.z]).toEqual([40, 50]); expect(p.pitch).toBe(0);
  });
});

describe('writing', () => {
  const make = (o = {}) => { const ls = store(), clock = { t: 1e6 }, r = createResume({ ls, seed: 5, kept: true, now: () => clock.t, ...o }); return { ls, clock, r }; };
  const run = (c, sec, pos) => { for (let i = 0; i < sec * 10; i++) { c.clock.t += 100; c.r.tick(pos(i / 10)); } };
  test('a sub that does not move writes nothing, however long the game runs', () => {
    const c = make(); c.r.load(); run(c, 120, () => S(10, 10));
    expect(c.r.stats.localWrites).toBe(0); expect(c.r.stats.syncWrites).toBe(0);
  });
  test('the first record: a local write about 5 s after the first move, the synced key once', () => {
    const c = make(); expect(c.r.load()).toBe(null);
    run(c, 4, (t) => S(t * 3, 0)); expect(c.r.stats.localWrites).toBe(0);
    run(c, 2, (t) => S(12 + t * 3, 0)); expect(c.r.stats.localWrites).toBe(1);
    expect(parseRecord(c.ls.getItem(POS_KEY(5))).x).toBeGreaterThan(10);
    expect(c.r.stats.syncWrites).toBe(1);
  });
  test('while moving: local writes every 5 s, the synced key once a minute (no per-5-second lines)', () => {
    const c = make(); c.r.load();
    run(c, 300, (t) => S(t * 4, 0));   // 5 minutes
    expect(c.r.stats.localWrites).toBeGreaterThanOrEqual(59); expect(c.r.stats.localWrites).toBeLessThanOrEqual(61);
    expect(c.r.stats.syncWrites).toBeGreaterThanOrEqual(5); expect(c.r.stats.syncWrites).toBeLessThanOrEqual(6);
  });
  test('moves under 5 m do not write', () => {
    const c = make(); c.r.load(); run(c, 1, () => S(0, 0)); run(c, 60, (t) => S(Math.sin(t) * 2, 0));
    expect(c.r.stats.localWrites).toBe(0);
  });
  test('pinned / calm / mini out / airborne (hold): nothing is written, the last record stays', () => {
    const c = make(); c.r.load();
    run(c, 20, (t) => S(t * 4, 0)); const before = c.ls.getItem(POS_KEY(5)), sb = c.ls.getItem(SYNC_KEY(5));
    run(c, 60, (t) => S(500 + t * 4, 0, { hold: true }));
    expect(c.r.flush(S(900, 0, { hold: true }), 'hidden')).toBe(false);
    expect(c.ls.getItem(POS_KEY(5))).toBe(before); expect(c.ls.getItem(SYNC_KEY(5))).toBe(sb);
  });
  test('flush at a calm moment writes both keys when the sub moved, and only then', () => {
    const c = make(); c.r.load();
    expect(c.r.flush(S(50, 60), 'hidden')).toBe(true);
    expect(parseRecord(c.ls.getItem(SYNC_KEY(5))).x).toBe(50); expect(parseRecord(c.ls.getItem(POS_KEY(5))).z).toBe(60);
    const n = c.r.stats.syncWrites; c.clock.t += 5000;
    expect(c.r.flush(S(50.2, 60), 'pagehide')).toBe(false); expect(c.r.stats.syncWrites).toBe(n);   // unchanged: no sync line
    expect(c.r.flush(S(53, 60), 'swap')).toBe(true); expect(c.r.stats.syncWrites).toBe(n + 1);
  });
  test('a world that is not kept never reads or writes', () => {
    const c = make({ kept: false }); c.ls.setItem(POS_KEY(5), JSON.stringify(makeRecord(S(1, 2), 5)));
    expect(c.r.load()).toBe(null); run(c, 30, (t) => S(t * 5, 0)); expect(c.r.flush(S(900, 0), 'hidden')).toBe(false);
    expect([...c.ls.m.keys()]).toEqual([POS_KEY(5)]);
  });
  test('seeds are separate keys', () => {
    const ls = store(), a = createResume({ ls, seed: 5, kept: true }), b = createResume({ ls, seed: 6, kept: true });
    a.flush(S(10, 10), 'hidden');
    expect(b.load()).toBe(null); expect(a.load().x).toBe(10); expect(ls.m.has('drift-pos--1')).toBe(false);
  });
  test('the position near the seam is written canonical and moves across it count as movement', () => {
    const c = make(); c.r.load(); c.r.flush(S(HALF - 2, 0), 'hidden');
    expect(c.r.flush(S(HALF + 3, 0), 'hidden')).toBe(true);   // 5 m on, one frame coordinate beyond the seam
    expect(parseRecord(c.ls.getItem(SYNC_KEY(5))).x).toBeCloseTo(-HALF + 3, 1);
  });
});

describe('boot', () => {
  test('the larger t of the local and the synced record, a newer local one is copied to the synced key once', () => {
    const ls = store(), a = makeRecord(S(1, 1), 100), b = makeRecord(S(2, 2), 200);
    ls.setItem(SYNC_KEY(5), JSON.stringify(a)); ls.setItem(POS_KEY(5), JSON.stringify(b));
    const r = createResume({ ls, seed: 5, kept: true }); expect(r.load().x).toBe(2);
    expect(parseRecord(ls.getItem(SYNC_KEY(5))).x).toBe(2); expect(r.stats.syncWrites).toBe(1);
  });
  test('a synced record from another device that is newer wins and is not written back', () => {
    const ls = store(), a = makeRecord(S(1, 1), 300), b = makeRecord(S(2, 2), 200);
    ls.setItem(SYNC_KEY(5), JSON.stringify(a)); ls.setItem(POS_KEY(5), JSON.stringify(b));
    const r = createResume({ ls, seed: 5, kept: true }); expect(r.load().x).toBe(1); expect(r.stats.syncWrites).toBe(0);
  });
  test('garbage in one key falls back to the other, garbage in both to a fresh start', () => {
    const ls = store(); ls.setItem(POS_KEY(5), '{bad'); ls.setItem(SYNC_KEY(5), JSON.stringify(makeRecord(S(7, 7), 5)));
    expect(createResume({ ls, seed: 5, kept: true }).load().x).toBe(7);
    ls.setItem(SYNC_KEY(5), 'nope'); expect(createResume({ ls, seed: 5, kept: true }).load()).toBe(null);
  });
  test('a storage that throws never breaks the game', () => {
    const ls = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
    const r = createResume({ ls, seed: 5, kept: true }); expect(r.load()).toBe(null); expect(() => r.flush(S(5, 5), 'hidden')).not.toThrow();
  });
  test('config defaults of the scheme', () => { expect(CFG).toEqual({ every: 5000, move: 5, syncEvery: 60000, syncMove: 1 }); });
});
