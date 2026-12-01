/** Soft generative underwater ambience: brown-noise wash, slow pad, engine hum, distant whale song. */
export class Audio {
  constructor() { this.ctx = null; this.muted = (() => { try { return localStorage.getItem('drift-sound') === 'off'; } catch { return false; } })();   // sound on/off is remembered across visits
    this.whaleT = 0; this.noise = 1; }   // noise: the active sub's noise factor (quiet propeller 0.8 / 0.6, set by the equipment feature)
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC();
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.8; this.master.connect(c.destination);
    // brown noise wash
    const len = c.sampleRate * 4, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2; }
    const ns = c.createBufferSource(); ns.buffer = buf; ns.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    const ng = c.createGain(); ng.gain.value = 0.35; ns.connect(lp); lp.connect(ng); ng.connect(this.master); ns.start();
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 140; lfo.connect(lg); lg.connect(lp.frequency); lfo.start();
    // pad: pentatonic drones with slow tremolo
    for (const f of [110, 164.8, 220, 277.2, 329.6]) {
      const o = c.createOscillator(), g = c.createGain(), l = c.createOscillator(), lgn = c.createGain();
      o.type = 'sine'; o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.004);
      g.gain.value = 0.012; l.frequency.value = 0.03 + Math.random() * 0.07; lgn.gain.value = 0.011;
      l.connect(lgn); lgn.connect(g.gain); o.connect(g); g.connect(this.master); o.start(); l.start();
    }
    // engine
    this.eng = c.createOscillator(); this.eng.type = 'sawtooth'; this.eng.frequency.value = 50;
    this.engF = c.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.frequency.value = 160;
    this.engG = c.createGain(); this.engG.gain.value = 0; this.eng.connect(this.engF); this.engF.connect(this.engG); this.engG.connect(this.master); this.eng.start();
  }
  setMuted(m) { this.muted = m; try { localStorage.setItem('drift-sound', m ? 'off' : 'on'); } catch {} if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.1); }
  update(dt, sub, whaleLevel) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, w = Math.abs(sub.omega);
    const quiet = Math.pow(this.noise, 2.5);   // a quiet propeller hums softer and duller
    const mo = sub.motor, strain = mo ? Math.min(1, Math.max(0, mo.heat - 0.5) * 2) : 0;   // a hot motor drops in pitch and rattles faintly
    this.eng.frequency.setTargetAtTime((38 + w * 1.6) * (1 - 0.22 * strain) + (strain > 0.5 ? (Math.random() - 0.5) * 5 * strain : 0), t, 0.2);
    this.engF.frequency.setTargetAtTime((120 + w * 6) * (0.6 + 0.4 * this.noise), t, 0.2);
    this.engG.gain.setTargetAtTime(Math.min(0.05, w * 0.0022) * quiet, t, 0.2);
    this.whaleT -= dt;
    if (whaleLevel > 0.03 && this.whaleT <= 0) { this.whaleCall(whaleLevel); this.whaleT = 9 + Math.random() * 10; }
  }
  /** soft low ping panned by bearing (pan -1 left .. 1 right): the hydrophone's cue and the sonar's ping */
  ping(pan = 0, level = 0.06, freq = 130, dur = 0.5) {
    if (!this.ctx || this.muted) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(freq * 1.5, t); o.frequency.exponentialRampToValueAtTime(freq, t + dur * 0.35);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); p.connect(this.master); } else g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }
  /** hull impact: soft low thump, harder with severity (0..1) */
  thud(sev) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
    o.type = 'triangle'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.35);
    f.type = 'lowpass'; f.frequency.value = 260;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.1 + 0.3 * sev, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(f); f.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.55);
  }
  whaleCall(level) {
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
    const base = 90 + Math.random() * 60, dur = 4 + Math.random() * 3;
    o.type = 'sine'; f.type = 'lowpass'; f.frequency.value = 500;
    o.frequency.setValueAtTime(base, t); o.frequency.exponentialRampToValueAtTime(base * 2.2, t + dur * 0.4); o.frequency.exponentialRampToValueAtTime(base * 0.8, t + dur);
    const v = c.createOscillator(), vg = c.createGain(); v.frequency.value = 5; vg.gain.value = 4; v.connect(vg); vg.connect(o.frequency);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18 * level, t + dur * 0.3); g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(f); f.connect(g); g.connect(this.master); o.start(t); v.start(t); o.stop(t + dur + 0.1); v.stop(t + dur + 0.1);
  }
}
