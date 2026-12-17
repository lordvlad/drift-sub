import { WhaleSong } from './whalesong.js';
import { registerSetting } from './settings.js';
import { bus } from './bus.js';

// debug settings (cached gain factors, 1 = unchanged); applied live to the nodes of every started Audio
let masterK = 1, ambK = 1;
const live = new Set();
registerSetting({ id: 'audio.master', group: 'Audio', label: 'Master volume (x)', type: 'number', min: 0, max: 2, step: 0.05, value: 1,
  apply: (v) => { masterK = v; for (const a of live) if (!a.muted) a.master.gain.setTargetAtTime(0.8 * masterK, a.ctx.currentTime, 0.05); } });
registerSetting({ id: 'audio.ambience', group: 'Audio', label: 'Ambience volume (x)', type: 'number', min: 0, max: 3, step: 0.05, value: 1,
  apply: (v) => { ambK = v; for (const a of live) a.amb.gain.setTargetAtTime(ambK, a.ctx.currentTime, 0.05); } });
// the air bus (above the waterline): wind + lapping waves volume, and the gull / tern call rate (0 = none)
let windK = 1, gullK = 1;
registerSetting({ id: 'surface.windVol', group: 'Surface', label: 'Wind and waves volume above water (x)', type: 'number', min: 0, max: 4, step: 0.05, value: 1,
  apply: (v) => { windK = v; for (const a of live) if (a.windBus) a.windBus.gain.setTargetAtTime(windK, a.ctx.currentTime, 0.05); } });
registerSetting({ id: 'surface.gulls', group: 'Surface', label: 'Gull and tern call rate near islands (x)', type: 'number', min: 0, max: 5, step: 0.1, value: 1, apply: (v) => { gullK = v; } });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const BIRD_LAND = new Set(['islet', 'volisland', 'cay']);   // places seabirds gather at

/**
 * Soft generative ambience. Underwater: brown-noise wash, slow pad, engine hum (whale song lives in whalesong.js).
 * Above the waterline (the camera medium `game.camWater`, 1 = under, crossfaded over ~0.15 s): the wash and pad are cut and an air bus fades in
 * (wind band by weather, lapping waves by wave amplitude, gull / tern calls near islands); the engine hum turns airy; splashes sound on every bus 'splash'.
 */
export class Audio {
  constructor() { this.ctx = null; this.muted = (() => { try { return localStorage.getItem('drift-sound') === 'off'; } catch { return false; } })();   // sound on/off is remembered across visits
    this.song = null; this.hydro = false; this.noise = 1;   // noise: the active sub's noise factor (quiet propeller 0.8 / 0.6), hydro: a hydrophone is fitted (both set by the equipment feature)
    this.forceGulls = false;   // debug: gulls and terns call even with no island near
    this.m = 1; this.cam = null; this.game = null; this.gullT = 3; this.islandT = 0; this.islandNear = 0;
    this.nSplash = 0; this.nGull = 0; this.live = 0; }   // counters (see `stats`)
  /** debug: splash sounds made, bird calls made, voice nodes alive, medium (1 under .. 0 above), island closeness (0..1) */
  get stats() { return { splashes: this.nSplash, gulls: this.nGull, live: this.live, medium: this.m, islandNear: this.islandNear }; }
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC();
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.8 * masterK; this.master.connect(c.destination);
    this.uw = c.createGain(); this.uw.gain.value = 1; this.uw.connect(this.master);   // underwater medium: 1 under, 0 above the waterline (wash + pad)
    this.amb = c.createGain(); this.amb.gain.value = ambK; this.amb.connect(this.uw); live.add(this);   // brown noise + pad bus (the ambience volume setting)
    this.song = new WhaleSong(c, this.master);
    // brown noise wash
    const len = c.sampleRate * 4, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2; }
    const ns = c.createBufferSource(); ns.buffer = buf; ns.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    const ng = c.createGain(); ng.gain.value = 0.35; ns.connect(lp); lp.connect(ng); ng.connect(this.amb); ns.start();
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 140; lfo.connect(lg); lg.connect(lp.frequency); lfo.start();
    // pad: pentatonic drones with slow tremolo
    for (const f of [110, 164.8, 220, 277.2, 329.6]) {
      const o = c.createOscillator(), g = c.createGain(), l = c.createOscillator(), lgn = c.createGain();
      o.type = 'sine'; o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.004);
      g.gain.value = 0.012; l.frequency.value = 0.03 + Math.random() * 0.07; lgn.gain.value = 0.011;
      l.connect(lgn); lgn.connect(g.gain); o.connect(g); g.connect(this.amb); o.start(); l.start();
    }
    // engine
    this.eng = c.createOscillator(); this.eng.type = 'sawtooth'; this.eng.frequency.value = 50;
    this.engF = c.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.frequency.value = 160;
    this.engG = c.createGain(); this.engG.gain.value = 0; this.eng.connect(this.engF); this.engF.connect(this.engG); this.engG.connect(this.master); this.eng.start();
    // air bus (silent underwater): wind band, lapping waves, bird calls; splashes go straight to the master
    this.air = c.createGain(); this.air.gain.value = 0; this.air.connect(this.master);
    this.windBus = c.createGain(); this.windBus.gain.value = windK; this.windBus.connect(this.air);   // wind + waves (the surface.windVol setting)
    const wlen = c.sampleRate * 3, wb = this.white = c.createBuffer(1, wlen, c.sampleRate), wd = wb.getChannelData(0);
    for (let i = 0; i < wlen; i++) wd[i] = Math.random() * 2 - 1;
    const wsrc = c.createBufferSource(); wsrc.buffer = wb; wsrc.loop = true;
    this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 450; this.windF.Q.value = 0.6;
    this.windG = c.createGain(); this.windG.gain.value = 0; wsrc.connect(this.windF); this.windF.connect(this.windG); this.windG.connect(this.windBus); wsrc.start();
    const gl = c.createOscillator(), gd = c.createGain(), gd2 = c.createGain();   // slow gusts: swell the band and move its centre
    gl.frequency.value = 0.11; gd.gain.value = 0; gd2.gain.value = 120; gl.connect(gd); gd.connect(this.windG.gain); gl.connect(gd2); gd2.connect(this.windF.frequency); gl.start(); this.windGust = gd;
    const lsrc = c.createBufferSource(); lsrc.buffer = wb; lsrc.loop = true; lsrc.loopStart = 0.7; lsrc.loopEnd = 2.9;   // waves lapping: filtered noise, swells from two slow lfos
    const lf = c.createBiquadFilter(); lf.type = 'bandpass'; lf.frequency.value = 600; lf.Q.value = 0.35;
    this.lapG = c.createGain(); this.lapG.gain.value = 0; lsrc.connect(lf); lf.connect(this.lapG); this.lapG.connect(this.windBus); lsrc.start(0, 0.7);
    this.lapD = [0.21, 0.34].map((f) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = f; g.gain.value = 0; o.connect(g); g.connect(this.lapG.gain); o.start(); return g; });
    bus.on('splash', (e) => this._splash(e));
  }
  setMuted(m) { this.muted = m; try { localStorage.setItem('drift-sound', m ? 'off' : 'on'); } catch {} if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.8 * masterK, this.ctx.currentTime, 0.1); }
  update(dt, sub, camera, voices, game) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, w = Math.abs(sub.omega);
    this.cam = camera; this.game = game || this.game;
    const m = this.m = this._medium(camera, this.game), air = 1 - m;   // m: 1 camera under water .. 0 above
    const phi = sub.phi ?? 1;   // submerged fraction of the hull (the propeller is quieter out of the water)
    const quiet = Math.pow(this.noise, 2.5);   // a quiet propeller hums softer and duller
    const mo = sub.motor, strain = mo ? Math.min(1, Math.max(0, mo.heat - 0.5) * 2) : 0;   // a hot motor drops in pitch and rattles faintly
    this.eng.frequency.setTargetAtTime((38 + w * 1.6) * (1 - 0.22 * strain) + (strain > 0.5 ? (Math.random() - 0.5) * 5 * strain : 0), t, 0.2);
    this.engF.frequency.setTargetAtTime((120 + w * 6) * (0.6 + 0.4 * this.noise) * (1 + 4 * air), t, 0.2 - 0.15 * Math.min(1, air * 4));   // airy above water: the lowpass opens
    this.engG.gain.setTargetAtTime(Math.min(0.05, w * 0.0022) * quiet * (1 - 0.3 * air) * (0.3 + 0.7 * phi), t, 0.2);
    this.uw.gain.setTargetAtTime(m, t, 0.05);
    this.air.gain.setTargetAtTime(air, t, 0.05);
    if (air > 0.01) this._air(dt, sub, t, air);
    this.song.air = air;   // whale song is muffled above water
    this.song.update(dt, sub, camera, voices, !this.muted, this.hydro);
  }
  /** camera medium 0..1 (1 = fully under): `game.camWater` from the main loop, else the camera against the local waterline */
  _medium(camera, game) {
    if (game && game.camWater !== undefined) return game.camWater;
    if (!game || !game.sea) return 1;
    const p = camera.position; return clamp(0.5 - (p.y - game.sea.waterline(p.x, p.z)) * 2, 0, 1);
  }
  /** above the waterline: wind and lapping levels by weather, nearby islands, bird call scheduling */
  _air(dt, sub, t, air) {
    const g = this.game, W = g && g.weather ? g.weather.cur : null, amp = W ? W.amp : 0.3, gust = W ? W.gust : 0;
    const wl = clamp(0.12 + 0.55 * (amp / 2.2) + 0.3 * gust, 0, 1);   // wind strength 0..1 (still .12, calm .2, gusty .6, stormy .8)
    this.windG.gain.setTargetAtTime(0.9 * wl, t, 0.3);
    this.windF.frequency.setTargetAtTime(300 + 700 * wl, t, 0.3);
    this.windGust.gain.setTargetAtTime(0.6 * wl * (0.3 + gust), t, 0.3);
    const ll = 0.05 + 0.45 * Math.pow(clamp(amp / 2.2, 0, 1), 0.7);   // lapping: a little at calm, loud in a storm
    this.lapG.gain.setTargetAtTime(ll * 0.55, t, 0.3);
    for (const d of this.lapD) d.gain.setTargetAtTime(ll * 0.22, t, 0.3);
    // seabirds: only near islands (nearest islet / volcanic island / cay within 600 m), or when forced
    this.islandT -= dt;
    if (this.islandT <= 0) {
      this.islandT = 1.5; let near = 0;
      const f = g && g.field;
      if (f && f.featuresNear) for (const ft of f.featuresNear(sub.pos.x, sub.pos.z, 600) || []) {
        if (!BIRD_LAND.has(ft.type)) continue;
        near = Math.max(near, clamp(1 - (Math.hypot(ft.x - sub.pos.x, ft.z - sub.pos.z) - (ft.r || 0)) / 600, 0, 1));
      }
      this.islandNear = near;
    }
    this.gullT -= dt;
    if (this.gullT <= 0) {
      const near = this.forceGulls ? Math.max(this.islandNear, 0.6) : this.islandNear;
      if (gullK > 0 && near > 0 && air > 0.5 && !this.muted && !document.hidden && this.live < 12) this._bird(near);
      this.gullT = rnd(3, 9) / (Math.max(0.05, gullK) * (0.4 + 0.6 * near));
    }
  }
  /** a voice's nodes are all disconnected when its first source ends */
  _free(srcs, nodes) {
    this.live += nodes.length; srcs[0].onended = () => { for (const n of nodes) { try { n.disconnect(); } catch { /* already disconnected */ } } this.live -= nodes.length; };
  }
  _pan(c, pan) { if (!c.createStereoPanner) return null; const p = c.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); return p; }
  /** one bird call group, routed through the air bus: a gull's gliding "kee-yow" series or a tern's quick chirps */
  _bird(near) {
    const c = this.ctx, t0 = c.currentTime + 0.02, tern = Math.random() < 0.35, pan = rnd(-0.9, 0.9), lvl = (tern ? 0.07 : 0.09) * (0.3 + 0.7 * near);
    const out = c.createGain(), p = this._pan(c, pan); out.gain.value = lvl; out.connect(p || this.air); if (p) p.connect(this.air);
    const srcs = [], nodes = [out]; if (p) nodes.push(p);
    const n = tern ? 3 + Math.floor(Math.random() * 4) : 2 + Math.floor(Math.random() * 3);
    let at = t0;
    for (let i = 0; i < n; i++) {
      const o = c.createOscillator(), f = c.createBiquadFilter(), e = c.createGain();
      let dur, f0, f1, f2;
      if (tern) { dur = rnd(0.07, 0.11); f0 = rnd(3300, 3700); f1 = f0 * 1.15; f2 = f0 * 0.82; o.type = 'triangle'; f.type = 'highpass'; f.frequency.value = 1800; }
      else { dur = rnd(0.25, 0.42) * (i === n - 1 ? 1.5 : 1); f0 = rnd(1300, 1700); f1 = rnd(2100, 2600); f2 = rnd(850, 1150); o.type = 'sawtooth'; f.type = 'bandpass'; f.frequency.value = 2100; f.Q.value = 1.4; }
      o.frequency.setValueAtTime(f0, at); o.frequency.linearRampToValueAtTime(f1, at + dur * 0.3); o.frequency.linearRampToValueAtTime(f2, at + dur);
      e.gain.setValueAtTime(0.0001, at); e.gain.exponentialRampToValueAtTime(1, at + Math.min(0.03, dur * 0.2)); e.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      o.connect(f); f.connect(e); e.connect(out); o.start(at); o.stop(at + dur + 0.03);
      srcs.push(o); nodes.push(o, f, e); at += dur + (tern ? rnd(0.05, 0.09) : rnd(0.08, 0.2));
    }
    this._free(srcs.length ? [srcs[srcs.length - 1]] : [], nodes);
    this.nGull++;
  }
  /** splash at a water crossing (bus 'splash' { x, y, z, power 0..1, dir: 'in' | 'out' }): a noise burst, bright above water, muffled with a low thump below */
  _splash(e) {
    const c = this.ctx; if (!c || this.muted || c.state !== 'running' || this.live > 24) return;
    const t = c.currentTime, p = clamp(e.power ?? 0.5, 0, 1), under = this.m > 0.5, inn = e.dir !== 'out', cam = this.cam;
    let att = 1, pan = 0;
    if (cam) {
      const m = cam.matrixWorld.elements, dx = e.x - cam.position.x, dy = (e.y ?? 0) - cam.position.y, dz = e.z - cam.position.z, d = Math.hypot(dx, dy, dz);
      att = 1 / (1 + d / 18); pan = d > 0.5 ? (dx * m[0] + dy * m[1] + dz * m[2]) / d : 0;
    }
    if (att < 0.03) return;
    const dur = (under ? 0.55 + 1.0 * p : 0.3 + 0.95 * p) * (inn ? 1 : 0.65);
    const peak = (0.05 + 0.32 * Math.pow(p, 1.1)) * (inn ? 1 : 0.7) * (under ? 1.8 : 1) * att;
    const src = c.createBufferSource(); src.buffer = this.white; src.loop = true;
    const lp = c.createBiquadFilter(), env = c.createGain(), nodes = [src, lp, env], pn = this._pan(c, pan * 0.9);
    lp.type = 'lowpass'; lp.Q.value = 0.4; lp.frequency.setValueAtTime(under ? 1400 : 6500, t); lp.frequency.exponentialRampToValueAtTime(under ? 200 : 1400, t + dur);
    let tail = lp; src.connect(lp);
    if (!under) { const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350; lp.connect(hp); tail = hp; nodes.push(hp); }
    tail.connect(env); env.gain.setValueAtTime(0.0001, t); env.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + (under ? 0.03 : 0.012)); env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (pn) { env.connect(pn); pn.connect(this.master); nodes.push(pn); } else env.connect(this.master);
    src.start(t, rnd(0, 2)); src.stop(t + dur + 0.05);
    if (inn && (under || p > 0.4)) {   // the heavy "bloop" of the hull going in
      const o = c.createOscillator(), og = c.createGain(); o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.4);
      og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * (under ? 0.7 : 0.35)), t + 0.02); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(og); og.connect(pn || this.master); if (pn) { /* pn already connected to master */ }
      o.start(t); o.stop(t + 0.55); this._free([o], [o, og]);
    }
    this._free([src], nodes); this.nSplash++;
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
}
