/**
 * Wet hull. Every lit material of a submarine model (hull skins, trim, glass, props, decals) gets the same small patch (`wetPatch`): above the local waterline
 * (`uWetY`, written per frame by features/wake.js) the fragment is darker, glossier and a little brighter at grazing angles, scaled by `uWet` 0..1 (1 = just
 * out of the sea, dries to 0 over ~7 s above water, wetted again by overwash and slaps). Below the waterline, and whenever `uWet` is 0, the shader takes the
 * original path, so a submerged sub looks exactly as it did before. The two uniforms are per model (`model.wetU`), so the main sub and the mini sub dry on their own.
 */
import { registerSetting } from './settings.js';

/** strength of the wet look (x of the default; 0 = hulls stay dry): read by features/wake.js, which writes it into the uniforms */
export const wetCfg = { k: 1 };
registerSetting({ id: 'surface.wet', group: 'Surface', label: 'Wet hull after the sea (x of the default; 0 = always dry)', type: 'number', min: 0, max: 2, step: 0.1, value: 1, apply: (v) => { wetCfg.k = v; } });

/** per-model uniform objects: { uWet, uWetY } */
export const makeWetU = () => ({ uWet: { value: 0 }, uWetY: { value: 0 } });

/** patch one MeshStandardMaterial so it follows `U` (see makeWetU); safe to call once per material */
export function wetPatch(mat, U) {
  if (!mat || !mat.isMeshStandardMaterial || mat.userData.wet) return mat;
  mat.userData.wet = true;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, r) => {
    if (prev) prev.call(mat, shader, r);
    shader.uniforms.uWet = U.uWet; shader.uniforms.uWetY = U.uWetY;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vWetY;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWetY = (modelMatrix * vec4(transformed, 1.0)).y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uWet, uWetY;\nvarying float vWetY;')
      .replace('#include <color_fragment>', `#include <color_fragment>
float wetK = 0.0;
if (uWet > 0.002) { wetK = uWet * smoothstep(uWetY - 0.1, uWetY + 0.06, vWetY); diffuseColor.rgb *= 1.0 - 0.3 * wetK; }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.1, 0.75 * wetK);')
      .replace('#include <opaque_fragment>', `if (wetK > 0.0) { float wf = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 3.0); outgoingLight += outgoingLight * wetK * (0.12 + 0.5 * wf); }
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + 'wet';
  mat.needsUpdate = true;
  return mat;
}

/** patch every lit material under `root` (skips the additive beams and the unlit lamp / beacon materials: they are not MeshStandardMaterial) */
export function wetPatchAll(root, U) {
  root.traverse((o) => { if (o.isMesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) wetPatch(m, U); });
}
