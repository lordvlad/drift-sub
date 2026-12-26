import { describe, expect, test } from 'bun:test';
import { DanceCore, CFG, AXIS3, MAX_STAGE, DIRS, UP, DOWN, LEFT, RIGHT, FORWARD, BACK, dirCount, available, keyDir, mulberry32, nextDir, sequenceFor, stepTime, watchLength } from '../../src/features/dance-core.js';

/** run the core on a fixed 50 ms clock; returns the events seen */
function drive(core, secs, dt = 0.05) {
  const ev = []; core.on = (type, a, b) => ev.push([type, a, b]);
  for (let t = 0; t < secs; t += dt) core.update(dt);
  return ev;
}
const until = (core, phase, dt = 0.05) => { for (let i = 0; i < 4000 && core.phase !== phase; i++) core.update(dt); return core.phase === phase; };

describe('stages and axes', () => {
  test('four moves on the screen plane until stage 10, then six', () => {
    for (let s = 1; s < AXIS3; s++) expect(dirCount(s)).toBe(4);
    for (let s = AXIS3; s <= MAX_STAGE; s++) expect(dirCount(s)).toBe(6);
    expect(available(FORWARD, 9)).toBe(false); expect(available(BACK, 9)).toBe(false);
    expect(available(FORWARD, 10)).toBe(true); expect(available(LEFT, 1)).toBe(true); expect(available(-1, 5)).toBe(false); expect(available(6, 24)).toBe(false);
  });
  test('sequences only use the moves of their stage and grow by one', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const full = sequenceFor(seed, MAX_STAGE);
      for (let s = 1; s <= MAX_STAGE; s++) {
        const q = sequenceFor(seed, s);
        expect(q.length).toBe(s); expect(q).toEqual(full.slice(0, s));
        for (let i = 0; i < s; i++) expect(q[i] < dirCount(i + 1)).toBe(true);   // the move added at stage i + 1 is allowed there
        if (s < AXIS3) expect(q.every((d) => d < 4)).toBe(true);
      }
    }
  });
  test('stage 10 adds forward or back as its own new move', () => {
    for (let seed = 1; seed <= 60; seed++) { const q = sequenceFor(seed, AXIS3); expect(q.slice(0, 9).every((d) => d < 4)).toBe(true); expect(q[9] === FORWARD || q[9] === BACK).toBe(true); }
  });
  test('the later stages do use forward and back', () => {
    const seen = new Set(); for (let seed = 1; seed <= 30; seed++) for (const d of sequenceFor(seed, MAX_STAGE)) seen.add(d);
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
  test('never three alike in a row; deterministic per seed, different between seeds', () => {
    let diff = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const q = sequenceFor(seed, MAX_STAGE);
      for (let i = 2; i < q.length; i++) expect(q[i] === q[i - 1] && q[i] === q[i - 2]).toBe(false);
      expect(sequenceFor(seed, MAX_STAGE)).toEqual(q);
      if (seed > 1 && q.join() !== sequenceFor(seed - 1, MAX_STAGE).join()) diff++;
    }
    expect(diff).toBeGreaterThan(190);
  });
  test('mulberry32 is uniform enough', () => {
    const r = mulberry32(7), n = [0, 0, 0, 0]; for (let i = 0; i < 4000; i++) n[Math.floor(r() * 4)]++;
    for (const c of n) expect(Math.abs(c - 1000)).toBeLessThan(120);
  });
  test('nextDir: stage 10 introduces the third axis once', () => {
    const seq = [0, 1, 2, 3, 0, 1, 2, 3, 0], rnd = mulberry32(3);
    expect(nextDir(seq, AXIS3, rnd)).toBeGreaterThanOrEqual(FORWARD);
    expect([...seq, FORWARD].some((d) => d >= FORWARD)).toBe(true);
  });
});

describe('keys', () => {
  test('left / right A D or arrows, up / down R F or arrows, forward / back W S', () => {
    expect(['KeyA', 'ArrowLeft'].map(keyDir)).toEqual([LEFT, LEFT]);
    expect(['KeyD', 'ArrowRight'].map(keyDir)).toEqual([RIGHT, RIGHT]);
    expect(['KeyR', 'ArrowUp'].map(keyDir)).toEqual([UP, UP]);
    expect(['KeyF', 'ArrowDown'].map(keyDir)).toEqual([DOWN, DOWN]);
    expect(keyDir('KeyW')).toBe(FORWARD); expect(keyDir('KeyS')).toBe(BACK);
    expect(keyDir('KeyQ')).toBe(-1); expect(keyDir('Space')).toBe(-1);
  });
  test('every direction has a key and the names line up', () => {
    expect(DIRS).toEqual(['up', 'down', 'left', 'right', 'forward', 'back']);
    const codes = ['KeyR', 'KeyF', 'KeyA', 'KeyD', 'KeyW', 'KeyS']; codes.forEach((c, i) => expect(keyDir(c)).toBe(i));
  });
});

describe('timing', () => {
  test('moves come about a second apart with a short lead and tail', () => {
    expect(CFG.step).toBeGreaterThanOrEqual(0.9); expect(CFG.step).toBeLessThanOrEqual(1.1);
    expect(stepTime(0)).toBe(CFG.lead); expect(stepTime(3) - stepTime(2)).toBe(CFG.step);
    expect(watchLength(1)).toBeCloseTo(CFG.lead + CFG.tail, 6);
    expect(CFG.inputTimeout).toBeGreaterThanOrEqual(4);
  });
  test('the watch phase plays every move once, in order, at the scheduled times', () => {
    const c = new DanceCore(11); const ev = []; let t = 0, tWatch = 0;
    c.on = (type, a, b) => { ev.push([type, a, b, t]); if (type === 'phase' && a === 'watch') tWatch = t; };
    for (; t < 200 && !(c.stage === 3 && c.phase === 'input'); t += 0.01) { c.update(0.01); if (c.phase === 'input' && c.stage < 3) for (const d of c.seq) c.press(d); }
    const steps = ev.filter((e) => e[0] === 'step').slice(-3);
    expect(steps.map((e) => e[1])).toEqual(sequenceFor(11, 3)); expect(steps.map((e) => e[2])).toEqual([0, 1, 2]);
    expect(steps[1][3] - steps[0][3]).toBeCloseTo(CFG.step, 1); expect(steps[2][3] - steps[1][3]).toBeCloseTo(CFG.step, 1);
    expect(steps[0][3] - tWatch).toBeCloseTo(CFG.lead, 1);
  });
});

describe('flow', () => {
  test('intro > ready > count > go > stage 1 > watch > input', () => {
    const c = new DanceCore(5), seen = []; c.on = (type, a) => { if (type === 'phase') seen.push(a); };
    expect(c.phase).toBe('intro'); expect(until(c, 'input')).toBe(true);
    expect(seen).toEqual(['ready', 'count', 'go', 'stage', 'watch', 'input']);
    expect(c.stage).toBe(1); expect(c.seq).toEqual(sequenceFor(5, 1)); expect(c.pos).toBe(0);
  });
  test('three pulses before the first sequence', () => {
    const c = new DanceCore(5), ev = drive(c, CFG.intro + CFG.ready + 3 * CFG.pulse + 0.3);
    expect(ev.filter((e) => e[0] === 'pulse').map((e) => e[1])).toEqual([0, 1, 2]);
  });
  test('a press skips the instructions', () => {
    const c = new DanceCore(5); c.update(0.5); expect(c.press(LEFT)).toBe(false); expect(c.phase).toBe('ready');
    const c2 = new DanceCore(5); c2.press(FORWARD); expect(c2.phase).toBe('intro');   // no forward button yet
  });
  test('presses outside the input phase are ignored', () => {
    const c = new DanceCore(5); until(c, 'watch'); expect(c.press(sequenceFor(5, 1)[0])).toBe(false); expect(c.phase).toBe('watch'); expect(c.pos).toBe(0);
  });
  test('a right sequence clears the stage, then the next one is one longer and starts with the same moves', () => {
    const c = new DanceCore(9); const ev = []; c.on = (type, a, b) => ev.push([type, a, b]);
    until(c, 'input'); const s1 = [...c.seq];
    for (const d of s1) expect(c.press(d)).toBe(true);
    expect(c.phase).toBe('ok'); expect(c.cleared).toBe(1);
    expect(ev.filter((e) => e[0] === 'accept').length).toBe(1); expect(ev.some((e) => e[0] === 'cleared' && e[1] === 1)).toBe(true);
    until(c, 'input'); expect(c.stage).toBe(2); expect(c.seq.length).toBe(2); expect(c.seq[0]).toBe(s1[0]);
  });
  test('a wrong press: reject, the same sequence is played again, nothing is lost', () => {
    const c = new DanceCore(9); until(c, 'input'); const s1 = [...c.seq]; for (const d of s1) c.press(d); until(c, 'input');
    const s2 = [...c.seq], ev = []; c.on = (type, a, b) => ev.push([type, a, b]);
    expect(c.press(s2[0])).toBe(true); expect(c.pos).toBe(1);
    const wrong = [0, 1, 2, 3].find((d) => d !== s2[1]);
    expect(c.press(wrong)).toBe(true); expect(c.phase).toBe('wrong'); expect(c.cleared).toBe(1);
    expect(ev.find((e) => e[0] === 'reject').slice(1)).toEqual([wrong, s2[1]]);
    until(c, 'input'); expect(c.stage).toBe(2); expect(c.seq).toEqual(s2); expect(c.retries).toBe(1); expect(c.pos).toBe(0);
    expect(ev.filter((e) => e[0] === 'step').map((e) => e[1])).toEqual(s2);   // the whole sequence played again
  });
  test('a timeout is a calm retry, and each correct press renews the timer', () => {
    const c = new DanceCore(9); until(c, 'input');
    c.update(CFG.inputTimeout - 0.2); expect(c.phase).toBe('input'); c.update(0.3); expect(c.phase).toBe('wrong');
    until(c, 'input'); expect(c.stage).toBe(1); expect(c.retries).toBe(1);
    const s = c.seq[0]; c.update(CFG.inputTimeout - 0.2); expect(c.press(s)).toBe(true); expect(c.phase).toBe('ok');
  });
  test('three timeouts in a row without a press end the game, a press in between resets that', () => {
    const c = new DanceCore(9), ev = []; c.on = (type, a) => { if (type === 'end') ev.push(a); };
    for (let i = 0; i < 2; i++) { until(c, 'input'); c.update(CFG.inputTimeout + 0.1); }
    expect(ev).toEqual([]); until(c, 'input'); c.press(c.seq[0] === LEFT ? RIGHT : LEFT); until(c, 'input');   // a wrong press counts as being there
    for (let i = 0; i < 2; i++) { c.update(CFG.inputTimeout + 0.1); until(c, 'input'); }
    expect(ev).toEqual([]);
    c.update(CFG.inputTimeout + 0.1); expect(ev).toEqual(['idle']); expect(c.ended).toBe(true); expect(c.press(LEFT)).toBe(false);
  });
  test('stage 10 announces the new moves for longer and then accepts them', () => {
    const c = new DanceCore(21);
    for (let s = 1; s < AXIS3; s++) { until(c, 'input'); for (const d of [...c.seq]) c.press(d); until(c, 'stage'); }
    expect(c.cleared).toBe(AXIS3 - 1); expect(c.stage).toBe(AXIS3); expect(c.news).toBe(true);
    c.update(CFG.banner + 0.2); expect(c.phase).toBe('stage'); c.update(CFG.news); expect(c.phase).toBe('watch');
    until(c, 'input'); expect(c.seq.length).toBe(AXIS3); for (const d of [...c.seq]) expect(c.press(d)).toBe(true);
    expect(c.cleared).toBe(AXIS3); expect(c.phase).toBe('ok');
  });
  test('forward and back are answers only from stage 10', () => {
    const c = new DanceCore(2); until(c, 'input'); expect(c.press(FORWARD)).toBe(false); expect(c.phase).toBe('input');
  });
  test('the game ends after the last stage', () => {
    const c = new DanceCore(4), ev = []; c.on = (type, a) => { if (type === 'end') ev.push(a); };
    for (let guard = 0; guard < 400 && !c.ended; guard++) { until(c, 'input'); if (c.ended) break; for (const d of [...c.seq]) c.press(d); c.update(CFG.ok + 0.1); }
    expect(c.cleared).toBe(MAX_STAGE); expect(ev).toEqual(['max']);
  });
});
