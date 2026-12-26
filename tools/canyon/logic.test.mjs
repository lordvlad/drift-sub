// The pure rules of the canyon run (src/features/canyon-logic.js): which end a run starts at, progress along the line, when a run ends, the per-canyon records and their merge.
import { describe, expect, test } from 'bun:test';
import { RULES, makeCanyon, project, newProj, crossedIn, progress, dirOf, newRun, stepRun, insideCorridor, rimAt, floorAt, endU, better, addRun, sortEntries, cleanEntry, parseStore, serializeStore, mergeStores, fmtClock } from '../../src/features/canyon-logic.js';
import { edgeA, edgeB, CT_WALL } from '../../src/crevice.js';
import { mergeKv } from '../../src/sync/merge.js';

/** a crevice along +x with a gentle bend: vertices every 20 m from (0, 0), 520 m long, 24 m deep, 10 m half width at half depth */
function line(n = 26, bend = 0.0) {
  const pts = [0, 0], len = []; let x = 0, z = 0, a = 0;
  for (let i = 0; i < n; i++) { a += bend; x += Math.cos(a) * 20; z += Math.sin(a) * 20; pts.push(x, z); len.push(20); }
  return { pts, len, total: n * 20, dep: pts.filter((_, i) => i % 2 === 0).map(() => 24) };
}
const C = () => makeCanyon(line(), 10);

describe('cross-section', () => {
  test('the walls take CT_WALL m of depth per metre, the width at half depth is 2 hwm', () => {
    for (const dep of [12, 24, 44]) for (const hwm of [7.5, 10, 12]) {
      const a = edgeA(dep, hwm), b = edgeB(dep, hwm);
      expect(a).toBeGreaterThanOrEqual(2.2); expect(b - a).toBeCloseTo(dep / CT_WALL, 6);
      if (hwm - dep / CT_WALL / 2 >= 2.2) expect((a + b) / 2).toBeCloseTo(hwm, 6);
    }
    // the average wall angle is atan(CT_WALL) = 66.5 degrees
    expect(Math.atan(CT_WALL) * 180 / Math.PI).toBeGreaterThan(60); expect(Math.atan(CT_WALL * 1.5) * 180 / Math.PI).toBeLessThan(80);
  });
});

describe('canyon geometry', () => {
  const c = C();
  test('two ends: the first and the last point, heading into the canyon', () => {
    expect(c.total).toBe(520);
    const [a, b] = c.ends;
    expect([a.x, a.z, a.dx, a.dz]).toEqual([0, 0, 1, 0]);
    expect(b.x).toBeCloseTo(520, 6); expect(b.dx).toBeCloseTo(-1, 6); expect(b.dz).toBeCloseTo(0, 6);
    expect(endU(c, 0, 10, 0)).toBeGreaterThan(0); expect(endU(c, 0, -10, 0)).toBeLessThan(0);
    expect(endU(c, 1, 510, 0)).toBeGreaterThan(0); expect(endU(c, 1, 530, 0)).toBeLessThan(0);
  });
  test('project: along the line, beyond the ends the line continues straight', () => {
    const p = newProj();
    project(c, 100, 5, -1e9, 1e9, p); expect(p.s).toBeCloseTo(100, 6); expect(p.d).toBeCloseTo(5, 6);
    project(c, -30, 4, -1e9, 1e9, p); expect(p.s).toBeCloseTo(-30, 6); expect(p.d).toBeCloseTo(4, 6);
    project(c, 560, -3, -1e9, 1e9, p); expect(p.s).toBeCloseTo(560, 6); expect(p.d).toBeCloseTo(3, 6);
    project(c, 300, 0, 280, 330, p); expect(p.s).toBeCloseTo(300, 6);   // a window
  });
  test('project on a bent line stays monotonic along a flight down its middle', () => {
    const b = makeCanyon(line(30, 0.03), 10), p = newProj(); let prev = -1;
    for (let i = 0; i < b.pts.length / 2 - 1; i++) for (let u = 0; u < 20; u += 4) {
      const x = b.pts[i * 2] + (b.pts[i * 2 + 2] - b.pts[i * 2]) * u / 20, z = b.pts[i * 2 + 1] + (b.pts[i * 2 + 3] - b.pts[i * 2 + 1]) * u / 20;
      project(b, x, z, -1e9, 1e9, p); expect(p.s).toBeGreaterThanOrEqual(prev - 1e-6); expect(p.d).toBeLessThan(1e-6); prev = p.s;
    }
  });
  test('depth, rim and floor width follow line.dep', () => {
    const ln = line(); ln.dep = ln.dep.map((_, i) => 14 + i);
    const d = makeCanyon(ln, 10);
    expect(rimAt(d, 0)).toBeCloseTo(edgeB(14, 10), 6); expect(rimAt(d, d.total)).toBeCloseTo(edgeB(14 + 26, 10), 6);
    expect(floorAt(d, 100)).toBeCloseTo(edgeA(14 + 5, 10), 6);
  });
});

describe('which end a run starts at', () => {
  const c = C();
  test('crossing the first line inward starts a forward run, the last line a backward run', () => {
    expect(crossedIn(c, 0, -3, 2, 2, 2)).toBe(true);
    expect(crossedIn(c, 1, 523, -2, 518, -2)).toBe(true);
    expect(dirOf(0)).toBe(1); expect(dirOf(1)).toBe(-1);
  });
  test('not from inside, not out of the canyon, not outside the corridor, not a jump', () => {
    expect(crossedIn(c, 0, 5, 0, -5, 0)).toBe(false);          // leaving
    expect(crossedIn(c, 0, 5, 0, 9, 0)).toBe(false);           // already inside
    expect(crossedIn(c, 0, -3, 60, 2, 60)).toBe(false);        // 60 m to the side
    expect(crossedIn(c, 0, -3, edgeB(24, 10) + RULES.side - 0.5, 2, edgeB(24, 10) + RULES.side - 0.5)).toBe(true);
    expect(crossedIn(c, 0, -300, 0, 20, 0)).toBe(false);       // 300 m in one step: a teleport
    expect(crossedIn(c, 1, 300, 0, 310, 0)).toBe(false);       // mid-canyon is no line
  });
  test('the crossing point counts, not the end point of the step', () => {
    expect(crossedIn(c, 0, -10, 90, 10, 30)).toBe(false);      // meets the line at z = 60, far outside the corridor
    expect(crossedIn(c, 0, -10, 30, 10, -30)).toBe(true);      // meets the line at z = 0, in the middle
    expect(crossedIn(c, 0, -20, 3, 25, 3)).toBe(true);
  });
  test('progress counts from the start end', () => {
    expect(progress(1, 120, 520)).toBe(120); expect(progress(-1, 120, 520)).toBe(400); expect(progress(-1, 540, 520)).toBe(-20); expect(progress(1, 540, 520)).toBe(540);
  });
});

describe('a run', () => {
  /** fly down the middle at `v` m/s: returns { kind, r, t } */
  function fly(c, dir, v, dt = 0.05, from = 0, opts = {}) {
    const r = newRun(dir, c.total, from), p = newProj(); let kind = null, t = 0;
    for (; t < 600 && !kind; t += dt) {
      const prog = from + v * t, s = dir > 0 ? prog : c.total - prog;
      const x = s, z = opts.z ?? 0;
      project(c, x, z, -1e9, 1e9, p);
      const inside = insideCorridor(c, p.s, p.d, opts.y ?? -20, -5, -30);
      kind = stepRun(r, dt, progress(dir, p.s, c.total), inside);
    }
    return { kind, r, t };
  }
  const c = C();
  test('flying the whole line either way round finishes, the time is the length over the speed', () => {
    for (const dir of [1, -1]) { const { kind, r, t } = fly(c, dir, 20); expect(kind).toBe('done'); expect(r.far).toBe(c.total); expect(r.tau).toBeCloseTo(c.total / 20, 0); expect(t).toBeLessThan(30); }
  });
  test('the far line ends the run, not the last vertex 12 m before it', () => {
    const r = newRun(1, c.total), p = newProj();
    for (const x of [400, 500, 515, 519.9]) { project(c, x, 0, -1e9, 1e9, p); expect(stepRun(r, 0.05, progress(1, p.s, c.total), true)).toBe(null); }
    project(c, 521, 0, -1e9, 1e9, p); expect(stepRun(r, 0.05, progress(1, p.s, c.total), true)).toBe('done');
  });
  test('leaving the corridor for more than outTime ends it with the distance reached', () => {
    const r = newRun(1, c.total); let k = null;
    k = stepRun(r, 0.1, 100, true); expect(k).toBe(null);
    for (let i = 0; i < 25; i++) k = stepRun(r, 0.1, 100, false);
    expect(k).toBe('left'); expect(r.far).toBe(100);
  });
  test('a short excursion is forgiven', () => {
    const r = newRun(1, c.total); stepRun(r, 0.1, 100, true);
    for (let i = 0; i < 15; i++) expect(stepRun(r, 0.1, 100, false)).toBe(null);
    expect(stepRun(r, 0.1, 101, true)).toBe(null); expect(r.out).toBe(0);
  });
  test('turning round ends it, the best progress is kept', () => {
    const r = newRun(1, c.total); stepRun(r, 0.1, 300, true);
    expect(stepRun(r, 0.1, 250, true)).toBe(null);
    expect(stepRun(r, 0.1, 300 - RULES.backTrack - 1, true)).toBe('left'); expect(r.far).toBe(300);
  });
  test('no progress for stallTime ends it', () => {
    const r = newRun(1, c.total); let k = null;
    for (let i = 0; i < RULES.stallTime * 10 + 5 && !k; i++) k = stepRun(r, 0.1, 50, true);
    expect(k).toBe('stalled');
  });
  test('slow steady progress is no stall (steps below the step size add up)', () => {
    const r = newRun(1, 5000); let k = null;
    for (let i = 0; i < 20000 && !k; i++) k = stepRun(r, 0.05, i * 0.1, true);   // 2 m/s in 0.1 m steps for 1000 s
    expect(k).toBe(null); expect(r.far).toBeGreaterThan(1900);
  });
  test('progress never goes down and only counts inside the corridor', () => {
    const r = newRun(1, c.total); stepRun(r, 0.1, 40, true); stepRun(r, 0.1, 80, false); expect(r.far).toBe(40);
    stepRun(r, 0.1, 30, true); expect(r.far).toBe(40);
  });
  test('the corridor: its width, the rim and the open ends', () => {
    const rim = rimAt(c, 200), p = (d, y, s = 200) => insideCorridor(c, s, d, y, -10, -30);
    expect(p(rim, -12)).toBe(true); expect(p(rim + RULES.side + 0.5, -12)).toBe(false);
    expect(p(0, -10 + RULES.rimAbove - 0.1)).toBe(true); expect(p(0, -10 + RULES.rimAbove + 2)).toBe(false);   // high over the crevice
    expect(insideCorridor(c, 20, 0, -30 + 25, -30, -30)).toBe(true);    // on the ramps there is no height limit (a sub may fly out over the lip) ...
    expect(insideCorridor(c, 20, rim + RULES.side + 1, -30 + 2, -30, -30)).toBe(false);   // ... but the width counts there too
    expect(insideCorridor(c, c.total - 20, 0, -30 + 25, -30, -30)).toBe(true);
    expect(insideCorridor(c, 200, 0, -30 + 25, -30, -30)).toBe(false);  // in the middle 25 m above a floor that is 20 m under the rim is high over the crevice
  });
});

describe('records', () => {
  const run = (done, time, dist, t = 1) => ({ done, time, dist, t });
  test('a finished run beats an unfinished one, faster beats slower, further beats shorter', () => {
    expect(better(run(true, 200, 520), run(false, 50, 500))).toBe(true);
    expect(better(run(false, 50, 500), run(true, 200, 520))).toBe(false);
    expect(better(run(true, 80, 520), run(true, 90, 520))).toBe(true); expect(better(run(true, 90, 520), run(true, 80, 520))).toBe(false);
    expect(better(run(false, 60, 300), run(false, 40, 200))).toBe(true); expect(better(run(false, 40, 200), run(false, 60, 300))).toBe(false);
    expect(better(run(false, 40, 300), run(false, 60, 300))).toBe(true);   // the same distance: the faster
    expect(better(run(true, 80, 520), run(true, 80, 520))).toBe(false);
    expect(better(run(false, 1, 1), null)).toBe(true);
  });
  const meta = { id: 77, x: 1200, z: -300, total: 540 };
  test('addRun keeps the best and the last result per canyon', () => {
    let e = null, r;
    r = addRun(e, run(false, 30, 200, 1), meta); e = r.entry; expect(r.isBest).toBe(true); expect(e.best.dist).toBe(200); expect(e.id).toBe('77'); expect(e.n).toBe(1);
    r = addRun(e, run(false, 20, 150, 2), meta); e = r.entry; expect(r.isBest).toBe(false); expect(e.best.dist).toBe(200); expect(e.last.dist).toBe(150); expect(e.n).toBe(2);
    r = addRun(e, run(true, 95, 540, 3), meta); e = r.entry; expect(r.isBest).toBe(true); expect(e.best.done).toBe(true);
    r = addRun(e, run(false, 10, 500, 4), meta); e = r.entry; expect(r.isBest).toBe(false); expect(e.best.time).toBe(95); expect(e.last.dist).toBe(500);
    r = addRun(e, run(true, 80, 540, 5), meta); e = r.entry; expect(r.isBest).toBe(true); expect(e.best.time).toBe(80); expect(e.n).toBe(5);
  });
  test('addRun does not touch the entry it was given', () => {
    const a = addRun(null, run(true, 90, 540, 1), meta).entry, snap = JSON.stringify(a);
    addRun(a, run(true, 50, 540, 2), meta); expect(JSON.stringify(a)).toBe(snap);
  });
  test('sorting: most recent first, or best first', () => {
    const mk = (id, r) => addRun(null, r, { id, x: 0, z: 0, total: 500 }).entry;
    const a = mk(1, run(false, 30, 100, 10)), b = mk(2, run(true, 120, 500, 20)), c = mk(3, run(true, 90, 500, 5)), d = mk(4, run(false, 10, 400, 30));
    expect(sortEntries([a, b, c, d]).map((e) => e.id)).toEqual(['4', '2', '1', '3']);
    expect(sortEntries([a, b, c, d], 'best').map((e) => e.id)).toEqual(['3', '2', '4', '1']);
  });
  test('storage: round trip, the old format and junk give nothing, bad entries are dropped', () => {
    const m = new Map(); const e = addRun(null, run(true, 91.2, 540, 5), meta).entry; m.set(e.id, e);
    const back = parseStore(serializeStore(m)); expect([...back.keys()]).toEqual(['77']); expect(back.get('77').best.time).toBe(91.2);
    expect(parseStore(JSON.stringify([{ id: 'x', t: 1, dist: 100, time: 20, done: false, total: 400 }])).size).toBe(0);   // the old list of five runs
    for (const junk of [null, '', 'not json', '{}', '{"v":2}', '{"v":1,"canyons":{}}', '[]', '7']) expect(parseStore(junk).size).toBe(0);
    expect(parseStore(JSON.stringify({ v: 2, canyons: { a: { id: 'a', x: 1, z: 1, total: 400, best: { done: false, time: NaN, dist: 3, t: 1 }, last: {} } } })).size).toBe(0);
    expect(cleanEntry({ ...e, x: 'a' })).toBe(null);
  });
  test('merging two devices keeps every canyon and the better result of each', () => {
    const e1 = addRun(null, run(false, 30, 300, 10), meta).entry, f1 = addRun(null, run(true, 100, 540, 8), meta).entry;
    const other = addRun(null, run(false, 5, 90, 3), { id: 9, x: 1, z: 2, total: 450 }).entry;
    const a = new Map([['77', e1]]), b = new Map([['77', f1], ['9', other]]);
    const m = parseStore(mergeStores(serializeStore(a), serializeStore(b)));
    expect(m.size).toBe(2); expect(m.get('77').best.done).toBe(true); expect(m.get('77').last.t).toBe(10); expect(m.get('9').best.dist).toBe(90);
    const m2 = parseStore(mergeStores(serializeStore(b), serializeStore(a)));
    expect(m2.get('77').best.time).toBe(100); expect(m2.get('77').last.t).toBe(10);
    expect(parseStore(mergeStores('[]', serializeStore(a))).size).toBe(1);   // an old-format local value gives way
    expect(mergeStores(serializeStore(a), 'garbage')).toBe(serializeStore(a));
    expect(mergeKv('drift-canyon', serializeStore(a), serializeStore(b))).toBe(mergeStores(serializeStore(a), serializeStore(b)));   // the sync pull uses it
    expect(mergeKv('drift-canyon', null, serializeStore(b))).toBe(serializeStore(b));
  });
  test('the clock: m:ss.s with the language separator', () => {
    expect(fmtClock(0)).toBe('00:00.0'); expect(fmtClock(83.4)).toBe('01:23.4'); expect(fmtClock(83.4, ',')).toBe('01:23,4'); expect(fmtClock(600.04)).toBe('10:00.0'); expect(fmtClock(-3)).toBe('00:00.0');
    expect(fmtClock(59.96)).toBe('00:59.9');
  });
});
