import * as THREE from 'three';

export const TIMES = ['morning', 'day', 'evening', 'night'];
const HOUR = { dawn: 6.2, morning: 7.5, day: 12, evening: 18.5, night: 23.5 };   // dawn is only reachable through the debug menu (TIMES, the button cycle, has no dawn)

// hour, shallow water, deep water, sun/moon, sun intensity, sky (hemi) colour, hemi intensity, shaft strength, shaft lean, surface tint,
// sky zenith, sky horizon, sun disc (the dome seen from above the water: src/sky.js)
const K = [
  [0,    0x0a2a44, 0x010812, 0x7f9bff, 0.14, 0x4a6aa8, 0.38, 0,    -0.3, 0x2a4c80, 0x040a1c, 0x101c3c, 0xbcc8ff],
  [4.5,  0x0a2a44, 0x010812, 0x7f9bff, 0.14, 0x4a6aa8, 0.38, 0,    -0.3, 0x2a4c80, 0x040a1c, 0x101c3c, 0xbcc8ff],
  [5.5,  0x3a5f86, 0x07101f, 0xff9a6a, 0.5,  0x9a8fbf, 0.6,  0.4,  0.9,  0x8a86b0, 0x2c4278, 0xf2a58a, 0xffb277],
  [7.5,  0x3fb0b8, 0x06222e, 0xffd9a0, 1.1,  0xb8e6e0, 0.95, 0.3,  0.6,  0x70c8c0, 0x3a7ec6, 0xc4dcea, 0xfff0cc],
  [12,   0x1d9fc0, 0x041a2e, 0xfff4d8, 1.5,  0xa8ecff, 1.1,  0.22, 0.2,  0x59ccf2, 0x2b72c4, 0xa9cfee, 0xfffae6],
  [16.5, 0x2a9fb0, 0x05202c, 0xffe2b0, 1.3,  0xb0e4e0, 1.0,  0.26, -0.4, 0x60c0d0, 0x3676c0, 0xb4d2ea, 0xfff0d2],
  [18.5, 0x4a6a9a, 0x0a0f24, 0xff7a3a, 0.8,  0xd09aa8, 0.7,  0.5,  -0.9, 0xe09a80, 0x2e4a88, 0xf29a68, 0xff9a4a],
  [20.5, 0x1c3a64, 0x030a18, 0x8a6aff, 0.25, 0x6a6aa8, 0.45, 0,    -0.6, 0x3a4a80, 0x121a44, 0x5b4f84, 0xff6a3c],
  [21.5, 0x0a2a44, 0x010812, 0x7f9bff, 0.14, 0x4a6aa8, 0.38, 0,    -0.3, 0x2a4c80, 0x040a1c, 0x101c3c, 0xbcc8ff],
  [24,   0x0a2a44, 0x010812, 0x7f9bff, 0.14, 0x4a6aa8, 0.38, 0,    -0.3, 0x2a4c80, 0x040a1c, 0x101c3c, 0xbcc8ff],
];
const C = (h) => new THREE.Color(h);
const KF = K.map((k) => ({ h: k[0], shallow: C(k[1]), deep: C(k[2]), sun: C(k[3]), sunI: k[4], sky: C(k[5]), hemiI: k[6], shaft: k[7], lean: k[8], surf: C(k[9]), zenith: C(k[10]), horizon: C(k[11]), disc: C(k[12]) }));

const COLS = ['shallow', 'deep', 'sun', 'sky', 'surf', 'zenith', 'horizon', 'disc'];
function sample(h, out) {
  let i = 0; while (i < KF.length - 2 && h >= KF[i + 1].h) i++;
  const a = KF[i], b = KF[i + 1], t = THREE.MathUtils.smoothstep((h - a.h) / (b.h - a.h), 0, 1);
  for (const c of COLS) out[c].copy(a[c]).lerp(b[c], t);
  for (const n of ['sunI', 'hemiI', 'shaft', 'lean']) out[n] = a[n] + (b[n] - a[n]) * t;
  return out;
}
const blank = () => ({ shallow: new THREE.Color(), deep: new THREE.Color(), sun: new THREE.Color(), sky: new THREE.Color(), surf: new THREE.Color(), zenith: new THREE.Color(), horizon: new THREE.Color(), disc: new THREE.Color(), sunI: 0, hemiI: 0, shaft: 0, lean: 0 });

export function phaseName(h) { return h < 5 || h >= 21 ? 'night' : h < 7 ? 'dawn' : h < 10.5 ? 'morning' : h < 16.5 ? 'day' : 'evening'; }

/** 0 (new moon) .. 0.5 (full) .. 1: the age of the moon in the 29.53 day cycle, from the real date (reference new moon 2000-01-06 18:14 UTC) */
export function moonPhase(ms = Date.now()) { const p = ((ms / 86400000 - 10962.7597) / 29.530588853) % 1; return p < 0 ? p + 1 : p; }

/** Time of day from the user's clock (or manual override). Parameters ease so switching never pops. */
export class Daylight {
  constructor(onChange) {
    this.mode = 'auto'; this.onChange = onChange; this.cur = sample(12, blank()); this.tgt = blank(); this.snap = true;
    const c = this.cur;
    /** the sky above the water (src/sky.js, audio): colours are live (eased) objects, directions are unit vectors (y up) that ease with the light.
     *  sunUp / moonUp 0..1 (0 below the horizon), moonPhase 0..1 (0 new, 0.5 full, from the real date), stars 0..1, lightDir: where the daylight comes from */
    this.sky = { zenith: c.zenith, horizon: c.horizon, sunDisc: c.disc, sunDir: new THREE.Vector3(0.6, 0.7, 0.4).normalize(), moonDir: new THREE.Vector3(-0.4, 0.5, 0.7).normalize(),
      lightDir: new THREE.Vector3(0.3, 1, 0.2).normalize(), sunUp: 1, moonUp: 0, moonPhase: moonPhase(), stars: 0 };
    this._sd = new THREE.Vector3(); this._md = new THREE.Vector3(); this._ld = new THREE.Vector3();
  }
  get hour() { if (this.mode !== 'auto') return HOUR[this.mode]; const d = new Date(); return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600; }
  get phase() { return phaseName(this.hour); }
  cycle() { const all = ['auto', ...TIMES]; this.mode = all[(all.indexOf(this.mode) + 1) % all.length]; this.onChange(); }
  setMode(m) { this.mode = m; this.onChange(); }
  /** 0 (bright day) .. 1 (night) */
  get darkness() { return THREE.MathUtils.clamp(1 - this.cur.sunI / 1.2, 0, 1); }
  update(dt) {
    sample(this.hour, this.tgt);
    const k = this.snap ? 1 : 1 - Math.exp(-dt * 0.7); this.snap = false;
    const c = this.cur, t = this.tgt;
    for (const n of COLS) c[n].lerp(t[n], k);
    for (const n of ['sunI', 'hemiI', 'lean']) c[n] += (t[n] - c[n]) * k;
    c.shaft += (t.shaft - c.shaft) * (k === 1 ? 1 : 1 - Math.exp(-dt * 2.5)); if (t.shaft === 0 && c.shaft < 0.004) c.shaft = 0;
    // sun and moon on their arcs (sun up 5.5 .. 19.5, moon up 19 .. 6); the light follows the sun by day and the moon at night
    const h = this.hour, S = this.sky, D = Math.PI / 180, sm = THREE.MathUtils.smoothstep;
    const se = (h >= 5.5 && h <= 19.5 ? 62 * Math.sin(Math.PI * (h - 5.5) / 14) : -14 * Math.sin(Math.PI * (((h - 19.5 + 24) % 24)) / 10)) * D;
    const mh = (h - 19 + 24) % 24, me = (mh <= 11 ? 52 * Math.sin(Math.PI * mh / 11) : -16 * Math.sin(Math.PI * (mh - 11) / 13)) * D;
    this._sd.set(0.83 * Math.cos(se), Math.sin(se), 0.55 * Math.cos(se)); this._md.set(-0.6 * Math.cos(me), Math.sin(me), 0.8 * Math.cos(me));
    const nm = h < 12 ? 1 - sm(h, 4.5, 6.5) : sm(h, 18.5, 20.5);
    this._ld.copy(this._sd).multiplyScalar(1 - nm).addScaledVector(this._md, nm); if (this._ld.y < 0.08) this._ld.y = 0.08; this._ld.normalize();
    S.sunDir.lerp(this._sd, k).normalize(); S.moonDir.lerp(this._md, k).normalize(); S.lightDir.lerp(this._ld, k).normalize();
    S.sunUp = sm(S.sunDir.y, -0.06, 0.1); S.moonUp = sm(S.moonDir.y, -0.06, 0.1);
    S.stars = sm(this.darkness, 0.6, 0.85);
    if (this._mp !== (this._mp = Math.floor(Date.now() / 600000))) S.moonPhase = moonPhase();   // the moon moves slowly: every ten minutes is plenty
  }
}
