import * as THREE from 'three';

/** uSwayK: weather sway strength (still 0.35 .. stormy 3); uGust: gust modulation 0..1; uSwell: swell speed (weather preset speed) */
export const shared = { uTime: { value: 0 }, uSwayK: { value: 1 }, uGust: { value: 0 }, uSwell: { value: 0.8 } };

const CAUSTIC = /* glsl */`
float causticPat(vec2 uv, float t){
  vec2 p = mod(uv*6.28318, 6.28318) - 250.0;
  vec2 i = p; float c = 1.0; float inten = 0.005;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
  }
  c /= 4.0; c = 1.17 - pow(c, 1.4);
  return pow(abs(c), 8.0);
}`;

function patch(mat, { sway, caustics, glow, land }) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime; shader.uniforms.uSwayK = shared.uSwayK; shader.uniforms.uGust = shared.uGust; shader.uniforms.uSwell = shared.uSwell;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime, uSwayK, uGust, uSwell;\nvarying vec3 vWPos;\n${sway ? 'attribute float aSway;' : ''}${glow ? '\nattribute float aGlow;\nvarying float vGlow;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${glow ? '\nvGlow = aGlow;' : ''}
${sway ? `{
  vec3 wp = (modelMatrix * vec4(transformed, 1.0)).xyz;
  // the swell rocks plants back and forth (faster in rough seas); gusts roll across the meadow as travelling pulses; a steady
  // current lean grows with the weather, so a stormy meadow leans and thrashes while a still one barely breathes
  float ph = wp.x * 0.21 + wp.z * 0.13, sp = 0.6 + 0.5 * uSwell;
  float gust = 1.0 + uGust * 1.4 * pow(max(0.0, sin(uTime * 0.35 - wp.x * 0.05 - wp.z * 0.03)), 6.0);
  float a = aSway * uSwayK * gust, lean = aSway * max(0.0, uSwayK - 0.6) * 0.35;
  transformed.x += a * (sin(uTime * 0.9 * sp + ph) * 0.8 + sin(uTime * 1.9 * sp + wp.z * 0.4) * 0.25) + lean;
  transformed.z += a * (cos(uTime * 0.7 * sp + wp.z * 0.19 + wp.x * 0.11) * 0.7) + lean * 0.4;
  transformed.y -= (abs(a) * 0.12 + lean * 0.2);   // bending sways the tip down a little instead of stretching the blade
}` : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying vec3 vWPos;\n${glow ? 'varying float vGlow;\n' : ''}${CAUSTIC}`)
      .replace('#include <opaque_fragment>', `
${caustics ? `{
  float cp = causticPat(vWPos.xz * 0.045, uTime * 0.5 + 23.0);
  float fade = exp(vWPos.y * 0.045) * (1.0 - smoothstep(-0.4, 0.1, vWPos.y));   // no caustics above the water
  outgoingLight += outgoingLight * cp * 2.2 * fade + vec3(0.5,0.8,1.0) * cp * 0.25 * fade;
}` : ''}
${land ? `if (vWPos.y > -0.1) {
  // land (islands): the colour of dry sand, grass, ash and rock comes from the vertex colours (terrain.js landShade); here the spray zone: a dark wet band
  // up to 0.6 m above the waterline, and a fine grain so a 1.6 m grid does not read as flat paint
  float wet = (1.0 - smoothstep(0.0, 0.6, vWPos.y)) * smoothstep(-0.1, 0.05, vWPos.y);
  vec2 gp = floor(vWPos.xz * 2.6);
  float grain = fract(sin(dot(gp, vec2(12.9898, 78.233))) * 43758.5453);
  outgoingLight *= (1.0 - 0.42 * wet) * (0.93 + 0.14 * grain);
}` : ''}
${glow ? `if (vGlow > 0.003) {
  // lava / hot rock: warm emission that survives darkness, slowly pulsing
  float pulse = 0.84 + 0.16 * sin(uTime * 1.3 + vWPos.x * 0.35 + vWPos.z * 0.27) + 0.07 * sin(uTime * 3.1 + vWPos.z * 0.8 - vWPos.x * 0.5);
  float g = clamp(vGlow, 0.0, 1.4) * pulse;
  vec3 hot = mix(vec3(0.9, 0.16, 0.02), vec3(1.0, 0.56, 0.12), clamp(g * g, 0.0, 1.0));
  outgoingLight += hot * g * 1.25;
}` : ''}
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `m${sway ? 's' : ''}${caustics ? 'c' : ''}${glow ? 'g' : ''}${land ? 'l' : ''}`;
  return mat;
}

export const makeTerrainMaterial = () => patch(new THREE.MeshLambertMaterial({ vertexColors: true }), { caustics: true, glow: true, land: true });
export const makeDecorMaterial = () => patch(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { sway: true, caustics: true, glow: true });

/**
 * Make `u.uFreq` phase-continuous. The creature shaders beat with sin(uTime * uFreq + uOff + ...); uTime grows without bound, so a bare
 * `uTime * uFreq` swings by uTime * dFreq whenever the frequency eases (a hundred+ rad/s of flicker while an animal accelerates).
 * Every uFreq change therefore moves uOff by uTime * (old - new), which keeps the beat phase unchanged and only alters its rate.
 */
export function lockPhase(u) {
  let f = u.uFreq.value;
  u.uOff = { value: 0 };
  Object.defineProperty(u.uFreq, 'value', {
    get: () => f,
    set: (n) => { if (n === f) return; u.uOff.value = (u.uOff.value + shared.uTime.value * (f - n)) % (Math.PI * 2); f = n; },
    enumerable: true, configurable: true,
  });
  return u;
}

/** Creature material: tail sway along z. axis (1,0,0) = side-to-side, (0,1,0) = up-down. */
/** mode 'tail' (default): travelling body wave from the front to the tail, starting at z = from (0.25: fish and sharks swing most of the body; cetaceans and seals ~0: stiff chest, tail stock and flukes do the work); 'flap': wings beat up/down, growing toward the tips (manta). */
/** bend: true adds uBend (x, y): the body curves onto the arc of its path, displaced by uBend * z^2 (set by arcBend in bend.js from the turn / climb rate and speed) */
/** head: { pivot, from, to } (instanced meshes with a per-instance vec2 attribute `aHead` = head yaw, pitch in radians, see enableHead in bend.js): the front of the body turns about z = pivot,
 *  with the turn fading in between z = from and z = to (the neck), so the head can look toward something while the body keeps its course. Normals turn with it. */
export function makeCreatureMaterial({ amp, freq, axis = [1, 0, 0], wave = 4, mode = 'tail', bend = false, head = null, from = 0.25 }) {
  const u = lockPhase({ uFreq: { value: freq }, uAmp: { value: amp }, uAxis: { value: new THREE.Vector3(...axis) }, uWave: { value: wave }, uBend: { value: new THREE.Vector2() } });
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.userData.u = u;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u, { uTime: shared.uTime });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime, uFreq, uOff, uAmp, uWave;\nuniform vec3 uAxis;\nuniform vec2 uBend;\n#if defined(BEND) && defined(USE_INSTANCING)\nattribute vec2 aBend;\n#endif' + (head ? `
#if defined(HEAD) && defined(USE_INSTANCING)
attribute vec2 aHead;
vec3 headRot(vec3 v, float z) {
  vec2 hd = aHead * smoothstep(HEAD_FROM, HEAD_TO, z);
  float cy = cos(hd.x), sy = sin(hd.x);
  v = vec3(v.x * cy + v.z * sy, v.y, -v.x * sy + v.z * cy);
  float cp = cos(hd.y), sp = sin(hd.y);
  return vec3(v.x, v.y * cp + v.z * sp, -v.y * sp + v.z * cp);
}
#endif` : ''))
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
{
  // normals follow the swimming wave and the turn bend: displacement D(z) (or D(x) for wings) shears the body, so n' = n - e_z * (dD/dz . n)
  #ifdef USE_INSTANCING
  float ph = float(gl_InstanceID) * 1.7;
  #else
  float ph = 0.0;
  #endif
  #ifdef FLAP
  float ax = abs(position.x), fa = uTime * uFreq + uOff + ph - ax * uWave;
  float dy = uAmp * 4.0 * (2.0 * ax * sin(fa) - ax * ax * uWave * cos(fa)) * sign(position.x);
  objectNormal.x -= dy * objectNormal.y;
  #else
  float s = clamp((TAIL_FROM - position.z) / (TAIL_FROM + 0.5), 0.0, 1.0), wa = uTime * uFreq + uOff + ph + position.z * uWave;
  float ds = (position.z < TAIL_FROM && position.z > -0.5) ? -1.0 / (TAIL_FROM + 0.5) : 0.0;
  vec3 dD = uAxis * uAmp * (2.0 * s * ds * sin(wa) + s * s * uWave * cos(wa));
  #ifdef BEND
  #ifdef USE_INSTANCING
  vec2 nbd = uBend + aBend;
  #else
  vec2 nbd = uBend;
  #endif
  dD.xy += nbd * (2.0 * position.z);
  #endif
  objectNormal.z -= dot(dD.xy, objectNormal.xy);
  #endif
}
#if defined(HEAD) && defined(USE_INSTANCING)
objectNormal = headRot(objectNormal, position.z);
#endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  #ifdef USE_INSTANCING
  float ph = float(gl_InstanceID) * 1.7;
  #else
  float ph = 0.0;
  #endif
  #ifdef FLAP
  float ax = abs(position.x);
  transformed.y += sin(uTime * uFreq + uOff + ph - ax * uWave) * uAmp * ax * ax * 4.0;
  #else
  // the body wave travels from the front to the tail (nose is +z): phase grows with z, so a crest moves toward -z and the fluke trails the tail stock
  float w = clamp((TAIL_FROM - position.z) / (TAIL_FROM + 0.5), 0.0, 1.0); w *= w;
  transformed += uAxis * sin(uTime * uFreq + uOff + ph + position.z * uWave) * uAmp * w;
  #endif
  #ifdef BEND
  float bt = position.z * position.z;   // the body lies on the arc of its path (bend.js arcBend): both ends toward the turn, the middle on the path
  #ifdef USE_INSTANCING
  vec2 bd = uBend + aBend;
  #else
  vec2 bd = uBend;
  #endif
  transformed.x += bd.x * bt; transformed.y += bd.y * bt;
  #endif
  #if defined(HEAD) && defined(USE_INSTANCING)
  transformed = vec3(0.0, 0.0, HEAD_PIVOT) + headRot(transformed - vec3(0.0, 0.0, HEAD_PIVOT), position.z);
  #endif
}`);
  };
  mat.defines = { TAIL_FROM: from.toFixed(3) }; if (mode === 'flap') mat.defines.FLAP = ''; if (bend) mat.defines.BEND = '';
  if (head) { const f = (x) => x.toFixed(4); Object.assign(mat.defines, { HEAD: '', HEAD_PIVOT: f(head.pivot), HEAD_FROM: f(head.from), HEAD_TO: f(head.to) }); }
  mat.customProgramCacheKey = () => 'creature-' + mode + '-f' + from + (bend ? '-bend' : '') + (head ? `-head${head.pivot}-${head.from}-${head.to}` : '');
  return mat;
}
