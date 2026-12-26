// What starts the barracuda pursuit (src/features/pursuit-follow.js): the interest meter, the pacing rule, and the whole thing on the real great barracuda School + real Sub.
// The old rule (legacy-follower.mjs: 5 s of continuous following of a fish that swims faster than 1.5 m/s) is shown to miss a sub that keeps company with a calm family.
import { describe, expect, test } from 'bun:test';
import { pace } from './harness.mjs';
import { LegacyFollower } from './legacy-follower.mjs';

const { Follower, FOLLOW, Interest, keepsPace } = await import('../../src/features/pursuit-follow.js');

const CUR = (x, z, o) => { o.x = 0.8; o.z = 0.3; };
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** run a scripted pilot for up to maxT s; returns the time the follower fired (-1: never) and the first time it counted pacing */
function run(F, seed, opts) {
  const f = new F(); let hit = -1, first = -1, maxFs = 0;
  pace(seed, { maxT: 150, ...opts, onStep: (T, c) => {
    const h = f.update(0.05, c.sub, [c.school]); if (f.pacing && first < 0) first = T; maxFs = Math.max(maxFs, c.school.fs);
    if (h && hit < 0) { hit = T; return true; }
  } });
  return { hit, first, paced: hit < 0 || first < 0 ? -1 : hit - first, maxFs };
}
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

describe('interest meter', () => {
  const c = { ...FOLLOW, time: 30, decay: 0.5 };
  test('rises one per second of pacing and fires at the threshold', () => {
    const m = new Interest(c); let t = 0, fired = -1;
    for (; t < 60 && fired < 0; t += 0.05) if (m.step(0.05, true)) fired = t;
    expect(fired).toBeGreaterThan(29.8); expect(fired).toBeLessThan(30.3);
  });
  test('falls slowly when the sub lets up and never below zero', () => {
    const m = new Interest(c);
    for (let i = 0; i < 400; i++) m.step(0.05, true);   // 20 s
    expect(m.v).toBeCloseTo(20, 1);
    for (let i = 0; i < 100; i++) m.step(0.05, false);  // 5 s off
    expect(m.v).toBeCloseTo(17.5, 1);
    for (let i = 0; i < 2000; i++) m.step(0.05, false);
    expect(m.v).toBe(0);
  });
  test('lapses do not restart the count: 40 s of pacing in 20 s on / 5 s off beats the threshold', () => {
    const m = new Interest(c); let fired = false;
    for (let cycle = 0; cycle < 6 && !fired; cycle++) { for (let i = 0; i < 400 && !fired; i++) fired = m.step(0.05, true); for (let i = 0; i < 100 && !fired; i++) m.step(0.05, false); }
    expect(fired).toBe(true);
  });
  test('a sub that paces a third of the time never gets there', () => {
    const m = new Interest(c); let fired = false;
    for (let i = 0; i < 20 * 600 && !fired; i++) fired = m.step(0.05, (i % 60) < 20);   // 1 s on, 2 s off
    expect(fired).toBe(false);
  });
});

describe('keeping pace', () => {
  const k = (sv, fv) => keepsPace(FOLLOW, sv[0], 0, sv[1], fv[0], 0, fv[1]);
  test('a calm school (0.3 m/s) and a sub creeping along with it', () => { expect(k([0, 0.4], [0, 0.3])).toBe(true); expect(k([0.2, 0.3], [0, 0.3])).toBe(true); });
  test('a startled school (6 m/s) and a sub that keeps up within about a third', () => { expect(k([0, 5], [0, 6])).toBe(true); expect(k([0, 8], [0, 6])).toBe(true); });
  test('fast pass: 5 m/s past a calm school is not pacing', () => { expect(k([0, 5], [0, 0.3])).toBe(false); expect(k([0, 1.5], [0, 0.3])).toBe(false); });
  test('across or against the school is not pacing', () => { expect(k([5, 0], [0, 5])).toBe(false); expect(k([0, -4], [0, 4])).toBe(false); expect(k([0, -0.6], [0, 0.3])).toBe(false); });
});

describe('Follower on stub schools', () => {
  const school = (o = {}) => {
    const n = 4, P = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { P[i * 3] = 6 + i; P[i * 3 + 1] = -12; P[i * 3 + 2] = i; }
    return { active: true, sp: { id: 'gbarracuda' }, n, hid: -1, P, c: { x: 8, y: -12, z: 2 }, vc: { x: 0, y: 0, z: 0.4 }, drift: 0.6, ease: 0, member: () => ({}), ...o };
  };
  const sub = (o = {}) => ({ pos: { x: 0, y: -12, z: 0 }, gvel: { x: 0, y: 0, z: 0.5, length() { return 0.5; } }, speed: 0.5, ...o });
  test('pacing sub: fires after the threshold, picks the nearest fish, school eases', () => {
    const f = new Follower(), s = school(), b = sub(); let t = 0, hit = null;
    for (; t < 60 && !hit; t += 0.05) hit = f.update(0.05, b, [s]);
    expect(hit && hit.school).toBe(s); expect(hit.i).toBe(0);
    expect(t).toBeGreaterThan(FOLLOW.time - 0.5); expect(t).toBeLessThan(FOLLOW.time + 1);
    expect(s.ease).toBeGreaterThan(0.9);
  });
  test('a sub that sits still (or is only carried by the current) does not count', () => {
    const f = new Follower(), s = school(), b = sub({ speed: 0.1 });
    for (let t = 0; t < 120; t += 0.05) expect(f.update(0.05, b, [s])).toBeNull();
    expect(f.interest).toBe(0); expect(s.ease).toBe(0);
  });
  test('too far away does not count; leaving lets the school go and its ease goes to zero', () => {
    const f = new Follower(), s = school(), b = sub();
    for (let t = 0; t < 10; t += 0.05) f.update(0.05, b, [s]);
    expect(s.ease).toBeGreaterThan(0.5);
    b.pos.x = -40;
    for (let t = 0; t < 30; t += 0.05) f.update(0.05, b, [s]);
    expect(f.school).toBeNull(); expect(s.ease).toBe(0);
  });
  test('the taken member (the fish of a running chase) is never picked', () => {
    const f = new Follower(), s = school({ hid: 0 }), b = sub(); let hit = null;
    for (let t = 0; t < 60 && !hit; t += 0.05) hit = f.update(0.05, b, [s]);
    expect(hit.i).toBe(1);
  });
  test('other species and inactive schools are ignored', () => {
    const f = new Follower(), b = sub();
    for (let t = 0; t < 60; t += 0.05) expect(f.update(0.05, b, [school({ sp: { id: 'mahi' } }), school({ active: false })])).toBeNull();
  });
});

describe('on the real school and sub', () => {
  test('a calm approach and 1-2 minutes of company: the old rule misses it every time, the new one fires (10 seeds x watch / pace, no current)', () => {
    for (const mode of ['watch', 'pace']) {
      expect(SEEDS.filter((s) => run(LegacyFollower, s, { mode, maxT: 150 }).hit >= 0).length).toBe(0);
      const hits = SEEDS.map((s) => run(Follower, s, { mode, maxT: 150 })).filter((r) => r.hit >= 0);
      expect(hits.length).toBeGreaterThanOrEqual(9);
      expect(Math.max(...hits.map((r) => r.hit))).toBeLessThan(150);
    }
  });
  test('a good pilot: 30-60 s of pacing, no current and with one (0.85 m/s)', () => {
    for (const flow of [undefined, CUR]) {
      const hits = SEEDS.map((s) => run(Follower, s, { mode: 'ideal', flow })).filter((r) => r.hit >= 0);
      expect(hits.length).toBeGreaterThanOrEqual(9);
      expect(median(hits.map((r) => r.paced))).toBeGreaterThanOrEqual(FOLLOW.time - 0.5);
      expect(median(hits.map((r) => r.paced))).toBeLessThan(60);
    }
  });
  test('a sub that rushes up (the school bolts), then keeps up, triggers as well', () => {
    const r = SEEDS.map((s) => run(Follower, s, { mode: 'rush' })).filter((x) => x.hit >= 0);
    expect(r.length).toBeGreaterThanOrEqual(9);
  });
  test('sitting still next to the family never triggers (0 of 20: no current / current)', () => {
    for (const flow of [undefined, CUR]) for (const s of SEEDS) expect(run(Follower, s, { mode: 'still', dist: 8, maxT: 240, flow }).hit).toBe(-1);
  });
  test('passing the school fast never triggers (0 of 60: 1.5 / 3 / 6 m/s, 4 / 9 m abeam)', () => {
    for (const speed of [1.5, 3, 6]) for (const lateral of [4, 9]) for (const s of SEEDS) expect(run(Follower, s, { mode: 'pass', speed, lateral, maxT: 70 }).hit).toBe(-1);
  });
  test('circling the family at 3 m/s does not trigger it', () => {
    for (const s of SEEDS) expect(run(Follower, s, { mode: 'circle', speed: 3, maxT: 120 }).hit).toBe(-1);
  });
  test('a school that is used to its companion hardly minds it: ease cuts the alarm of the same approach', () => {
    const fear = (ease) => { let m = 0; pace(3, { mode: 'pace', maxT: 40, apr: 1.5, onStep: (T, c) => { c.school.ease = ease; m = Math.max(m, c.school.fs); } }); return m; };
    expect(fear(0)).toBeGreaterThan(0.2);
    expect(fear(1)).toBeLessThan(fear(0) * 0.5);
  });
});
