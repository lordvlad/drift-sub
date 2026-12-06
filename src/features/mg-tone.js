/**
 * The soft sine "tick" / chime of the mini games' start and end sequences (a fundamental plus a quiet octave; same voice as the jelly dance).
 * audio = game.audio (AudioContext in `ctx`, `master` gain node, `muted`).
 */
export function tone(audio, freq, when = 0, dur = 0.55, gain = 0.06, glide = 0) {
  const a = audio; if (!a || !a.ctx || a.muted || !a.master) return;
  const c = a.ctx, t0 = c.currentTime + when, o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain(), g2 = c.createGain();
  o.type = 'sine'; o2.type = 'sine'; o.frequency.setValueAtTime(freq, t0); o2.frequency.setValueAtTime(freq * 2, t0); g2.gain.value = 0.2;
  if (glide) { o.frequency.exponentialRampToValueAtTime(freq * glide, t0 + dur); o2.frequency.exponentialRampToValueAtTime(freq * 2 * glide, t0 + dur); }
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); o2.connect(g2); g2.connect(g); g.connect(a.master);
  o.start(t0); o2.start(t0); o.stop(t0 + dur + 0.05); o2.stop(t0 + dur + 0.05);
}
