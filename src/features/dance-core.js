/**
 * The jelly dance as a pure, turn-based state machine (no DOM, no three.js; tested in tools/dance/). dance.js owns the jellies, the buttons, the
 * tones and the camera and feeds this core `update(dt)` and `press(dir)`.
 *
 * Stages: stage n has a sequence of n moves; the sequence only grows (the first n-1 moves are the ones the player already knows).
 * Stages 1-9 use four moves on the screen's plane (up, down, left, right); from stage 10 the third axis joins (forward, back), and the first
 * move added at stage 10 is one of the two new ones, so the stage that brings the new buttons also uses them.
 * Flow: intro (instructions) > ready ("Ready?") > count (three pulses) > go ("Go!") > stage banner > watch (the sequence is played, one move
 * about every second) > input (the player repeats it at their own pace, `inputTimeout` s per press) > ok > next stage.
 * A wrong press or a timeout is never the end: "again", the same sequence is played once more (`retries` counts them). The game ends when the
 * player leaves, after `maxStage`, or when nothing is pressed for `idleLimit` timeouts in a row. Score = the highest stage cleared.
 * Events (`core.on(type, a, b)`): 'phase' (name), 'pulse' (n), 'step' (dir, index), 'turn', 'accept' (dir, pos), 'reject' (dir, expected), 'timeout',
 * 'cleared' (stage), 'retry', 'end' (reason).
 */
export const DIRS = ['up', 'down', 'left', 'right', 'forward', 'back'];
export const UP = 0, DOWN = 1, LEFT = 2, RIGHT = 3, FORWARD = 4, BACK = 5;
export const AXIS3 = 10;       // the stage that adds forward / back
export const MAX_STAGE = 24;

export const CFG = {
  intro: 10,                   // s the instructions stay (any button press skips them)
  ready: 1.6, pulse: 0.6, go: 0.9,
  banner: 1.2, news: 4.5,      // stage banner; the longer one that announces forward / back
  lead: 0.8, step: 1.0, tail: 1.0,   // watch: pause before the first move, time between moves, pause after the last one before "your turn"
  inputTimeout: 5,             // s the player has for each press
  ok: 1.5, wrong: 1.7,         // pauses after a cleared stage / a mistake
  idleLimit: 3,                // timeouts in a row without a single press end the game quietly
};

export const dirCount = (stage) => (stage >= AXIS3 ? 6 : 4);
/** may `dir` be pressed (and does its button exist) in this stage */
export const available = (dir, stage) => dir >= 0 && dir < dirCount(stage);
export const seqLength = (stage) => stage;

/** keyboard: left / right A D or arrows, up / down R F or arrows, forward / back W S (only from stage 10). -1 = not a game key */
export function keyDir(code) {
  switch (code) {
    case 'ArrowLeft': case 'KeyA': return LEFT;
    case 'ArrowRight': case 'KeyD': return RIGHT;
    case 'ArrowUp': case 'KeyR': return UP;
    case 'ArrowDown': case 'KeyF': return DOWN;
    case 'KeyW': return FORWARD;
    case 'KeyS': return BACK;
    default: return -1;
  }
}

/** small seeded generator (mulberry32): the same seed always gives the same dance */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** the move that stage `stage` adds to `seq`: never three alike in a row; stage 10 starts with a forward or back move while the sequence has none */
export function nextDir(seq, stage, rnd) {
  if (stage === AXIS3 && !seq.some((d) => d >= FORWARD)) return FORWARD + Math.floor(rnd() * 2);
  const n = dirCount(stage), l = seq.length; let d;
  do { d = Math.floor(rnd() * n); } while (l >= 2 && seq[l - 1] === d && seq[l - 2] === d);
  return d;
}
/** the whole sequence of stage `stage` for a seed (what a game with that seed plays) */
export function sequenceFor(seed, stage) {
  const rnd = mulberry32(seed), seq = [];
  for (let s = 1; s <= stage; s++) seq.push(nextDir(seq, s, rnd));
  return seq;
}
export const stepTime = (i, c = CFG) => c.lead + i * c.step;
/** seconds from the start of a watch phase to "your turn" */
export const watchLength = (len, c = CFG) => stepTime(len - 1, c) + c.tail;

export class DanceCore {
  constructor(seed = 1, cfg = CFG) {
    this.cfg = cfg; this.rnd = mulberry32(seed); this.on = null;
    this.seq = []; this.stage = 0; this.cleared = 0; this.retries = 0; this.mistakes = 0;
    this.pos = 0; this.played = 0; this.pulses = 0; this.idle = 0; this.touched = false;
    this.phase = 'intro'; this.tm = 0; this.to = 0; this.ended = false; this.news = false;
  }
  _emit(type, a, b) { if (this.on) this.on(type, a, b); }
  _go(p) { this.phase = p; this.tm = 0; this._emit('phase', p); }
  _startStage() {
    this.stage++; this.seq.push(nextDir(this.seq, this.stage, this.rnd));
    this.news = this.stage === AXIS3;
    this._go('stage');
  }
  _watch() { this.pos = 0; this.played = 0; this._go('watch'); }
  /** any press during the instructions skips them */
  skipIntro() { if (this.phase === 'intro') this._go('ready'); }
  /** a button press / key. Returns true when it was taken as an answer (right or wrong) */
  press(dir) {
    if (this.ended) return false;
    if (this.phase === 'intro') { if (available(dir, 1)) this.skipIntro(); return false; }
    if (this.phase !== 'input' || !available(dir, this.stage)) return false;
    this.touched = true; this.idle = 0;
    if (dir !== this.seq[this.pos]) { this.mistakes++; this._emit('reject', dir, this.seq[this.pos]); this._go('wrong'); return true; }
    this.pos++; this.to = this.cfg.inputTimeout; this._emit('accept', dir, this.pos);
    if (this.pos >= this.seq.length) {
      this.cleared = this.stage; this._emit('cleared', this.stage); this._go('ok');
    }
    return true;
  }
  update(dt) {
    if (this.ended) return;
    const c = this.cfg; this.tm += dt;
    switch (this.phase) {
      case 'intro': if (this.tm >= c.intro) this._go('ready'); break;
      case 'ready': if (this.tm >= c.ready) { this.pulses = 0; this._go('count'); } break;
      case 'count':
        while (this.pulses < 3 && this.tm >= this.pulses * c.pulse) this._emit('pulse', this.pulses++);
        if (this.tm >= 3 * c.pulse) this._go('go');
        break;
      case 'go': if (this.tm >= c.go) this._startStage(); break;
      case 'stage': if (this.tm >= (this.news ? c.news : c.banner)) this._watch(); break;
      case 'watch':
        while (this.played < this.seq.length && this.tm >= stepTime(this.played, c)) { this._emit('step', this.seq[this.played], this.played); this.played++; }
        if (this.tm >= watchLength(this.seq.length, c)) { this.pos = 0; this.to = c.inputTimeout; this.touched = false; this._go('input'); this._emit('turn'); }
        break;
      case 'input':
        if ((this.to -= dt) <= 0) {
          this._emit('timeout'); this.idle = this.pos === 0 && !this.touched ? this.idle + 1 : 0;
          if (this.idle >= c.idleLimit) { this.ended = true; this._emit('end', 'idle'); return; }
          this._go('wrong');
        }
        break;
      case 'ok':
        if (this.tm >= c.ok) {
          if (this.stage >= MAX_STAGE) { this.ended = true; this._emit('end', 'max'); return; }
          this._startStage();
        }
        break;
      case 'wrong': if (this.tm >= c.wrong) { this.retries++; this._emit('retry'); this._watch(); } break;
    }
  }
}
