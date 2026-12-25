// The resume record on the device sync (src/resume.js, docs/sync-design.md): allow list, merge, summaries and a two device round trip.   bun test tools/sync
import { describe, expect, test } from 'bun:test';
import { classifyKey, seededKeys, KV_KEYS } from '../../src/sync/allowlist.js';
import { mergeKv, mergeNewest } from '../../src/sync/merge.js';
import { emptyState, pruneSeeds, summarize } from '../../src/sync/state.js';
import { MemoryDriver } from '../../src/sync/driver.js';
import { device } from './helpers.mjs';
import { makeRecord, createResume, SYNC_KEY, POS_KEY } from '../../src/resume.js';

const rec = (x, z, t) => JSON.stringify(makeRecord({ x, z, y: -20, yaw: 1, pitch: 0 }, t));

describe('allow list', () => {
  test('drift-resume-<seed> travels for the kept seed only; the frequent drift-pos-<seed> never does', () => {
    expect(classifyKey('drift-resume-5', '5')).toBe('kv'); expect(classifyKey('drift-resume--7', '-7')).toBe('kv');
    expect(classifyKey('drift-resume-6', '5')).toBe(null); expect(classifyKey('drift-resume-5', null)).toBe(null);
    expect(classifyKey('drift-pos-5', '5')).toBe(null); expect(KV_KEYS.has('drift-pos-5')).toBe(false);
    expect(seededKeys(5)).toContain('drift-resume-5');
    const s = emptyState(); s.kv['drift-resume-5'] = 'a'; s.kv['drift-resume-6'] = 'b';
    expect(pruneSeeds(s, 5)).toBe(true); expect(Object.keys(s.kv)).toEqual(['drift-resume-5']);
  });
});

describe('drift-autopilot (the underway / arrived record, coarse writes) on the sync', () => {
  const ap = (wall) => JSON.stringify({ v: 1, seed: 777, wall, mode: 'underway' });
  test('allow listed as a plain key (the record carries its seed); its 5 s twin stays local', () => {
    expect(KV_KEYS.has('drift-autopilot')).toBe(true); expect(classifyKey('drift-autopilot', '777')).toBe('kv'); expect(classifyKey('drift-autopilot-live', '777')).toBe(null);
  });
  test('a pull keeps the record with the larger wall time; a deleted key (autopilot stopped on the other device) is a deletion', async () => {
    expect(mergeKv('drift-autopilot', ap(100), ap(200))).toBe(ap(200)); expect(mergeKv('drift-autopilot', ap(300), ap(200))).toBe(ap(300)); expect(mergeKv('drift-autopilot', null, ap(5))).toBe(ap(5));
    const folder = new MemoryDriver();
    const A = device(folder, 'aaaaaa03'); A.ls.setItem('drift-seed', '777'); A.ls.setItem('drift-autopilot', ap(500));
    await A.engine.load(); await A.engine.publishLocal('first');
    const B = device(folder, 'bbbbbb03'); B.ls.setItem('drift-seed', '777');
    await B.engine.load(); await B.engine.adopt((await B.engine.peers()).peers[0]);
    expect(B.ls.getItem('drift-autopilot')).toBe(ap(500));   // the other device carries on from the record (its wall clock catch-up is device independent)
  });
});

describe('merge', () => {
  test('the record with the larger t wins, whichever side it is on', () => {
    const a = rec(1, 1, 100), b = rec(2, 2, 200);
    expect(mergeKv('drift-resume-5', a, b)).toBe(b); expect(mergeKv('drift-resume-5', b, a)).toBe(b);
    expect(mergeKv('drift-resume-5', null, a)).toBe(a); expect(mergeKv('drift-resume-5', a, a)).toBe(a);
  });
  test('unreadable sides never throw', () => {
    const a = rec(1, 1, 100);
    expect(mergeNewest('junk', a)).toBe(a); expect(mergeNewest(a, 'junk')).toBe(a); expect(mergeNewest('x', 'y')).toBe('y');
  });
});

describe('summary', () => {
  test('the folder summary carries the place of the sub of that seed', () => {
    const s = emptyState(); s.kv['drift-seed'] = '5'; s.kv['drift-resume-5'] = rec(12, -34, 9); s.kv['drift-resume-6'] = rec(99, 99, 9);
    expect(summarize(s).pos).toEqual({ x: 12, z: -34 });
    s.kv['drift-resume-5'] = 'junk'; expect(summarize(s).pos).toBe(null);
  });
});

describe('two devices', () => {
  test('a restore carries the resume record (and not the device-local twin)', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, 'aaaaaa01'); A.ls.setItem('drift-seed', '777');
    const ra = createResume({ ls: A.ls, seed: 777, kept: true }); ra.load();
    ra.flush({ x: 300, z: -400, y: -25, yaw: 2, pitch: 0, hold: false }, 'hidden');
    expect(A.ls.getItem(POS_KEY(777))).not.toBe(null);
    await A.engine.load(); await A.engine.publishLocal('first');
    const B = device(folder, 'bbbbbb01'); B.ls.setItem('drift-seed', '777');
    await B.engine.load(); await B.engine.adopt((await B.engine.peers()).peers[0], { wipe: true });
    expect(B.ls.getItem(SYNC_KEY(777))).toBe(A.ls.getItem(SYNC_KEY(777)));
    expect(B.ls.getItem(POS_KEY(777))).toBe(null);
    const rb = createResume({ ls: B.ls, seed: 777, kept: true }), r = rb.load();
    expect([r.x, r.z, r.y]).toEqual([300, -400, -25]);
  });
  test('a normal pull keeps the newer of the two positions', async () => {
    const folder = new MemoryDriver();
    const A = device(folder, 'aaaaaa02'); A.ls.setItem('drift-seed', '777'); A.ls.setItem(SYNC_KEY(777), rec(10, 10, 500));
    await A.engine.load(); await A.engine.publishLocal('first');
    const B = device(folder, 'bbbbbb02'); B.ls.setItem('drift-seed', '777'); B.ls.setItem(SYNC_KEY(777), rec(70, 70, 900));
    await B.engine.load(); await B.engine.adopt((await B.engine.peers()).peers[0]);
    expect(JSON.parse(B.ls.getItem(SYNC_KEY(777))).x).toBe(70);   // this device played later
  });
});
