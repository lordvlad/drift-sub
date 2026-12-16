/**
 * The water surface as one model shared by the CPU (sub, mini sub, animals, splashes, photo scoring) and the GPU (effects.js Surface and anything
 * else that needs the waterline): `WAVES_GLSL` is generated from the same octave table `WV` that `waveHeight` uses, so they cannot drift apart.
 * Weather values come from `weather.cur` ({ amp, freq, speed, gust }); `sea.update(t, W)` is called once per frame with shared.uTime.value.
 * `waterline(x, z)` is the surface height in metres (0 = calm sea level, positive = a crest).
 */
/** octaves: [dirX, dirZ, wavenumber, amplitude] */
export const WV = [[.92, .39, .30, .42], [-.5, .87, .55, .28], [.2, -.98, .80, .18], [-.9, -.43, 1.25, .10], [.6, .8, 2.1, .05], [-.3, -.95, 3.4, .03]];
export const OCTAVES = WV.length;
const f = (n) => (Number.isInteger(n) ? n + '.' : String(n));

/** GLSL: uniforms uTime, uAmp, uFreq, uSpeed, uGust and `float waves(vec2 p, int n, out vec2 grad)` (n octaves, grad = d height / d xz) */
export const WAVES_GLSL = `
uniform float uTime, uAmp, uFreq, uSpeed, uGust;
const vec4 WV[${OCTAVES}] = vec4[${OCTAVES}](${WV.map((w) => `vec4(${w.map(f).join(',')})`).join(', ')});
float waves(vec2 p, int n, out vec2 grad){
  float gm = 1. + uGust * (.5 * sin(p.x * .021 + uTime * .23) + .5 * sin(p.y * .017 - uTime * .31));
  float h = 0.; grad = vec2(0.);
  for (int i = 0; i < ${OCTAVES}; i++) { if (i >= n) break;
    vec4 w = WV[i]; float k = w.z * uFreq, ph = dot(w.xy, p) * k + uTime * uSpeed * sqrt(k) * 1.6 + float(i) * 1.7;
    float a = w.w * uAmp * gm; h += a * sin(ph); grad += a * k * cos(ph) * w.xy; }
  return h;
}`;

const S = { t: 0, amp: 0.3, freq: 1, speed: 1, gust: 0 };
const G = { x: 0, z: 0 };

export const sea = {
  /** call once per frame: t = shared.uTime.value, W = weather.cur */
  update(t, W) { S.t = t; if (W) { S.amp = W.amp; S.freq = W.freq; S.speed = W.speed; S.gust = W.gust; } },
  get state() { return S; },
  /** surface height at (x, z); n = octaves (the shader's vertex stage uses 4, the fragment stage 6) */
  waveHeight(x, z, n = OCTAVES) { return waveCore(x, z, n, null); },
  /** the same, plus the slope: out = { x: d h / d x, z: d h / d z }; returns the height */
  waveSlope(x, z, out, n = OCTAVES) { return waveCore(x, z, n, out); },
  /** surface height at (x, z): all octaves, the value the camera medium test, hull buoyancy and splashes use */
  waterline(x, z) { return waveCore(x, z, OCTAVES, null); },
  /** unit surface normal into out = { x, y, z } */
  waveNormal(x, z, out) { waveCore(x, z, OCTAVES, G); const l = Math.hypot(G.x, 1, G.z); out.x = -G.x / l; out.y = 1 / l; out.z = -G.z / l; return out; },
};

function waveCore(x, z, n, grad) {
  const gm = 1 + S.gust * (0.5 * Math.sin(x * 0.021 + S.t * 0.23) + 0.5 * Math.sin(z * 0.017 - S.t * 0.31));
  let h = 0, gx = 0, gz = 0;
  for (let i = 0; i < n; i++) {
    const w = WV[i], k = w[2] * S.freq, ph = (w[0] * x + w[1] * z) * k + S.t * S.speed * Math.sqrt(k) * 1.6 + i * 1.7, a = w[3] * S.amp * gm;
    h += a * Math.sin(ph);
    if (grad) { const c = a * k * Math.cos(ph); gx += c * w[0]; gz += c * w[1]; }
  }
  if (grad) { grad.x = gx; grad.z = gz; }
  return h;
}
