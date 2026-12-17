/**
 * Whale song: synthesized, no samples. The nearest singing whale inside hearing range is voiced by one small shared chain
 *   phrase nodes -> in -> lowpass (opens as the whale comes closer) -> stereo pan (bearing against the camera) -> out gain (distance, depth, fades)
 *                                                       \-> feedback delay + lowpass (cheap underwater reverb) -> wet -> out
 * humpback: a theme of 3-5 long gliding phrases (80-600 Hz, harmonics, slow vibrato) that repeats with small variations;
 * blue whale: very low pulsing moans (20-40 Hz fundamental, strong 2nd and 3rd harmonic); sperm whale: trains of 6-20 clicks.
 * Phrases are scheduled just ahead of time (one at a time), every node frees itself when it ends, and the whole chain is
 * disconnected a few seconds after the last whale leaves earshot, the sound is muted or the page is hidden: silence costs nothing.
 */
import { registerSetting } from './settings.js';
let whaleK = 1;   // debug: whale song volume factor (cached; the out gain is re-targeted every frame so it is live)
registerSetting({ id: 'audio.whale', group: 'Audio', label: 'Whale song volume (x)', type: 'number', min: 0, max: 3, step: 0.05, value: 1, apply: (v) => { whaleK = v; } });
const RANGE = 250;                                           // hearing range (m)
const KIND = { humpback: 'hump', blue: 'blue', spermwhale: 'sperm' };
const LEVEL = { hump: 0.07, blue: 0.075, sperm: 0.2 };      // out gain at point blank: ~10 dB under the ambience (less at any distance); clicks are brief so they get more
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (u) => u * u * (3 - 2 * u);
const CURVE_HZ = 30;                                         // sample rate of the pitch / envelope curves

export class WhaleSong {
  constructor(ctx, dest) {
    this.ctx = ctx; this.dest = dest; this.chain = null; this.groups = new Set(); this.waves = {};
    this.created = 0; this.freed = 0; this.key = null; this.kind = null; this.fading = false; this.freeAt = 0; this.nextT = 0; this.air = 0;
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.chain) { this._release(this.ctx.currentTime, 0.03); setTimeout(() => { if (this.fading) this._free(); }, 300); } });
  }
  /** debug: nodes alive now / created / freed, current singer */
  get stats() { return { live: this.created - this.freed, created: this.created, freed: this.freed, singing: !!this.chain && !this.fading, kind: this.kind }; }

  /** `voices`: pool { n, list: [{ key, id, x, y, z }] } of whales; `cam`: the camera (world matrix gives the bearing); `on`: sound enabled; `hydro`: hydrophone fitted */
  update(dt, sub, cam, voices, on, hydro) {
    const c = this.ctx, t = c.currentTime;
    if (this.chain && this.fading && t > this.freeAt) this._free();
    let best = null, bd = 1e9, bk = null;
    if (on && !document.hidden) {
      const p = sub.pos;
      for (let i = 0; i < voices.n; i++) {
        const v = voices.list[i], k = KIND[v.id]; if (!k) continue;
        const d = Math.hypot(v.x - p.x, v.y - p.y, v.z - p.z), r = v.key === this.key ? d * 0.7 : d;   // the current singer is kept while another is about as far
        if (d < RANGE && r < bd) { best = v; bd = r; bk = d; }
      }
    }
    if (!best) { if (this.chain && !this.fading) this._release(t, on ? 0.5 : 0.15); return; }
    if (!this.chain) this._build(t);
    this.fading = false;
    if (best.key !== this.key || this.kind !== KIND[best.id]) this._song(KIND[best.id], best.key, t);
    const ch = this.chain, near = 1 - bk / RANGE, kind = this.kind;
    // bearing against the camera: right = column 0, forward = -column 2 of its world matrix
    const e = cam.matrixWorld.elements, dx = best.x - cam.position.x, dy = best.y - cam.position.y, dz = best.z - cam.position.z, il = 1 / (Math.hypot(dx, dy, dz) || 1);
    const side = (dx * e[0] + dy * e[1] + dz * e[2]) * il, front = -(dx * e[8] + dy * e[9] + dz * e[10]) * il;
    const depthK = clamp(0.75 + (-sub.pos.y) / 100 * 0.4, 0.75, 1.15);   // sound carries better in deeper water
    const air = this.air || 0;   // 0 camera under water .. 1 above: heard muffled (about -18 dB, duller) from the air
    const gain = LEVEL[kind] * Math.pow(near, 1.4) * depthK * (hydro ? 1.6 : 1) * whaleK * Math.pow(10, -0.9 * air);
    const cut = (300 + 2900 * Math.pow(near, 1.2)) * (hydro ? 1.5 : 1) * (kind === 'sperm' ? 1.6 : 1) * (0.8 + 0.1 * (front + 1)) * (1 - 0.4 * air);
    ch.out.gain.setTargetAtTime(gain, t, 0.3);
    ch.lp.frequency.setTargetAtTime(cut, t, 0.3);
    if (ch.pan) ch.pan.pan.setTargetAtTime(clamp(side * 1.1, -1, 1), t, 0.2);
    ch.wet.gain.setTargetAtTime(hydro ? 0.22 : 0.32, t, 0.5);
    const ahead = t + (kind === 'sperm' ? 0.5 : 1.2);
    for (let guard = 6; this.nextT < ahead && guard > 0; guard--) this._next(t);
  }

  _n(node) { this.created++; return node; }
  _build(t) {
    const c = this.ctx, n = (x) => this._n(x), nodes = [];
    const inp = n(c.createGain()), lp = n(c.createBiquadFilter()), out = n(c.createGain());
    const delay = n(c.createDelay(1)), fbLp = n(c.createBiquadFilter()), fb = n(c.createGain()), wet = n(c.createGain());
    const pan = c.createStereoPanner ? n(c.createStereoPanner()) : null;
    lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.value = 400;
    delay.delayTime.value = 0.37; fbLp.type = 'lowpass'; fbLp.frequency.value = 900; fb.gain.value = 0.48; wet.gain.value = 0.32;
    out.gain.value = 0;                                          // fades in from silence as the first level target arrives
    inp.connect(lp);
    let tail = lp; if (pan) { lp.connect(pan); tail = pan; }
    tail.connect(out); tail.connect(delay); delay.connect(fbLp); fbLp.connect(fb); fb.connect(delay); fbLp.connect(wet); wet.connect(out); out.connect(this.dest);
    nodes.push(inp, lp, out, delay, fbLp, fb, wet); if (pan) nodes.push(pan);
    this.chain = { inp, lp, out, pan, wet, nodes }; this.fading = false;
  }
  _release(t, tc) {
    if (!this.chain) return;
    this.chain.out.gain.cancelScheduledValues(t); this.chain.out.gain.setTargetAtTime(0, t, tc);
    this.fading = true; this.freeAt = t + tc * 8;
  }
  _free() {
    for (const g of [...this.groups]) { for (const s of g.srcs) { try { s.stop(); } catch { /* already ended */ } } this._kill(g); }
    const ch = this.chain; if (!ch) return;
    for (const nd of ch.nodes) { try { nd.disconnect(); } catch { /* already disconnected */ } this.freed++; }
    this.chain = null; this.fading = false; this.key = null; this.kind = null; this.click = null; this.waves = {};
  }
  _kill(g) {
    if (g.dead) return; g.dead = true; this.groups.delete(g);
    for (const nd of g.nodes) { try { nd.disconnect(); } catch { /* already disconnected */ } this.freed++; }
  }
  /** a phrase / click: `nodes` are all freed when the first source ends */
  _voice(nodes, srcs) {
    const g = { nodes, srcs, dead: false }; this.groups.add(g); this.created += nodes.length;
    srcs[0].onended = () => this._kill(g);
    return g;
  }
  _wave(name, imag) {
    return this.waves[name] || (this.waves[name] = this.ctx.createPeriodicWave(new Float32Array(imag.length), Float32Array.from(imag)));
  }

  // ---- songs ----
  _song(kind, key, t) {
    this.kind = kind; this.key = key; this.nextT = t + rnd(1.5, 4); this.pi = 0; this.train = 0;
    if (kind === 'hump') {
      // a theme of 3-5 phrases, each 2-4 glides; pitches wander between 80 and 600 Hz
      this.theme = Array.from({ length: 3 + Math.floor(Math.random() * 3) }, () => {
        let f = Math.exp(rnd(Math.log(110), Math.log(420)));
        return Array.from({ length: 2 + Math.floor(Math.random() * 3) }, () => {
          const f0 = f, f1 = clamp(f * Math.exp(rnd(-0.9, 0.9)), 80, 600);
          f = f1 * Math.exp(rnd(-0.2, 0.2));
          return { f0, f1, d: rnd(1.6, 3.6), gap: rnd(0.2, 0.5) };
        });
      });
    }
  }
  _next(t) {
    const start = Math.max(this.nextT, t + 0.05);
    if (this.kind === 'hump') {
      const dur = this._hump(this.theme[this.pi], start);
      this.pi = (this.pi + 1) % this.theme.length;
      this.nextT = start + dur + (this.pi === 0 ? rnd(6, 11) : rnd(0.8, 2));
    } else if (this.kind === 'blue') {
      const dur = this._blue(start);
      this.nextT = start + dur + (Math.random() < 0.3 ? rnd(2, 4) : rnd(8, 16));
    } else {
      if (!this.train) { this.train = 6 + Math.floor(Math.random() * 15); this.iv = rnd(0.45, 0.9); this.ci = 0; this.cph = rnd(0, 6); }
      this._click(start, 0.55 + 0.35 * Math.sin(this.ci * 0.35 + this.cph) * 0.5 + 0.2 * Math.random());
      this.ci++; this.train--;
      const creak = this.train < 3 ? 0.6 ** (3 - this.train) : 1;   // the train ends in a quickening creak
      this.nextT = start + this.iv * creak * rnd(0.97, 1.03) + (this.train ? 0 : rnd(5, 12));
    }
  }
  /** one oscillator with the given pitch / envelope curves (Float32Array at CURVE_HZ), freed when it ends */
  _tone(wave, fr, ev, t0, vibHz, vibCents) {
    const c = this.ctx, D = (fr.length - 1) / CURVE_HZ;
    const o = c.createOscillator(), g = c.createGain(), l = c.createOscillator(), lg = c.createGain();
    o.setPeriodicWave(wave); o.frequency.value = fr[0]; o.frequency.setValueCurveAtTime(fr, t0, D);
    g.gain.value = 0; g.gain.setValueCurveAtTime(ev, t0, D);
    l.frequency.value = vibHz; lg.gain.value = vibCents; l.connect(lg); lg.connect(o.detune);
    o.connect(g); g.connect(this.chain.inp);
    this._voice([o, g, l, lg], [o, l]);
    o.start(t0); l.start(t0); o.stop(t0 + D + 0.1); l.stop(t0 + D + 0.1);
    return D;
  }
  _hump(notes, t0) {
    const vary = rnd(0.97, 1.03), dur = rnd(0.92, 1.1), seq = notes.map((nt) => ({ f0: nt.f0 * vary, f1: nt.f1 * vary, d: nt.d * dur, gap: nt.gap }));
    let D = 0; for (const nt of seq) { nt.t = D; D += nt.d + nt.gap; } D -= seq[seq.length - 1].gap;
    const n = Math.ceil(D * CURVE_HZ) + 1, fr = new Float32Array(n), ev = new Float32Array(n), vol = rnd(0.75, 1);
    let k = 0;
    for (let i = 0; i < n; i++) {
      const ts = i / CURVE_HZ;
      while (k < seq.length - 1 && ts >= seq[k + 1].t) k++;
      const nt = seq[k], u = (ts - nt.t) / nt.d;
      if (u <= 1) { fr[i] = nt.f0 * Math.pow(nt.f1 / nt.f0, smooth(clamp(u, 0, 1))); ev[i] = vol * smooth(clamp(u / 0.3, 0, 1)) * smooth(clamp((1 - u) / 0.4, 0, 1)); }
      else { const nx = seq[k + 1] || nt, w = (ts - nt.t - nt.d) / nt.gap; fr[i] = nt.f1 * Math.pow(nx.f0 / nt.f1, clamp(w, 0, 1)); ev[i] = 0; }   // glide silently between two units
    }
    ev[0] = ev[n - 1] = 0;
    return this._tone(this._wave('hump', [0, 1, 0.55, 0.3, 0.17, 0.09, 0.05]), fr, ev, t0, rnd(2.6, 3.6), 16);
  }
  _blue(t0) {
    const D = rnd(9, 15), n = Math.ceil(D * CURVE_HZ) + 1, fr = new Float32Array(n), ev = new Float32Array(n);
    const f0 = rnd(30, 40), f1 = f0 * rnd(0.68, 0.8), rate = rnd(0.45, 0.7), ph = rnd(0, 6.28);
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1), ts = i / CURVE_HZ, pulse = Math.pow(0.5 + 0.5 * Math.cos(6.2832 * rate * ts + ph), 1.5);
      fr[i] = f0 * Math.pow(f1 / f0, smooth(u));
      ev[i] = smooth(clamp(u / 0.25, 0, 1)) * smooth(clamp((1 - u) / 0.35, 0, 1)) * (0.3 + 0.7 * pulse);
    }
    ev[0] = ev[n - 1] = 0;
    return this._tone(this._wave('blue', [0, 1, 0.85, 0.55, 0.15]), fr, ev, t0, 0.3, 10);
  }
  /** one echolocation click: a damped two-tone ping with a quieter second pulse (the click bounces inside the head), through the shared chain */
  _click(t0, amp) {
    const c = this.ctx;
    if (!this.click) {
      const sr = c.sampleRate, len = Math.floor(sr * 0.06), b = c.createBuffer(1, len, sr), d = b.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const s = i / sr, p = (a, f, tau) => (s < a ? 0 : Math.exp(-(s - a) / tau) * Math.sin(6.2832 * f * (s - a)));
        d[i] = p(0, 1100, 0.004) * 0.8 + p(0, 2300, 0.003) * 0.4 + 0.5 * p(0.004, 1100, 0.004) * 0.8 + (Math.random() * 2 - 1) * Math.exp(-s / 0.0015) * 0.25;
      }
      let pk = 0; for (let i = 0; i < len; i++) pk = Math.max(pk, Math.abs(d[i])); for (let i = 0; i < len; i++) d[i] = d[i] / pk * 0.9;
      this.click = b;
    }
    const s = c.createBufferSource(), g = c.createGain();
    s.buffer = this.click; s.playbackRate.value = rnd(0.92, 1.08); g.gain.value = clamp(amp, 0.2, 1);
    s.connect(g); g.connect(this.chain.inp); this._voice([s, g], [s]); s.start(t0);
  }
}
