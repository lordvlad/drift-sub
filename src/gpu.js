/**
 * GPU work without frame hitches.
 *
 * - screenTarget: an offscreen target that renders exactly like the screen, with the screen's shader programs.
 * - shaderGate: a mesh whose shader program is not linked yet waits (hidden) until the driver has linked it in the background.
 */
import * as THREE from 'three';

/**
 * A render target drawn exactly like the canvas: the same shader programs (sRGB output, the renderer's tone mapping) and plain RGBA8 storage that
 * holds the sRGB bytes the screen would show. A plain three.js render target gets linear output instead, which is a second program for every
 * material: the first snapshot recompiled the whole scene (3.9 s measured on a laptop GPU) and every new species in a picture compiled again.
 * three.js renders a target in the texture's colour space on its WebXR path (`isXRRenderTarget`); the storage is made first, while the colour
 * space still says "no conversion" (RGBA8, not SRGB8_ALPHA8, so the bytes are not encoded twice). Read it back as sRGB bytes; sampled in a
 * shader it gives sRGB values (decode them for linear maths).
 */
export function screenTarget(renderer, w, h, opts = {}) {
  const rt = new THREE.WebGLRenderTarget(w, h, { ...opts, colorSpace: THREE.NoColorSpace });
  renderer.initRenderTarget(rt);
  rt.texture.colorSpace = THREE.SRGBColorSpace; rt.isXRRenderTarget = true;
  return rt;
}

/**
 * Shader programs are compiled the first time a material is drawn with a geometry layout it has not had before (a new species, a new shape),
 * and the frame waits for the link (90-170 ms measured). Called right before each render, the gate finds visible meshes whose material has
 * not been drawn with that geometry yet, starts their programs (KHR_parallel_shader_compile links them in the background) and keeps them out
 * of the camera's layer until the link is done, one or a few frames later. Without the extension the programs report ready at once and
 * nothing is held back (the old behaviour). `flush()` releases everything held (a snapshot must show every animal it prices).
 */
export function shaderGate(renderer, scene, camera) {
  const HOLD = 31, drawn = new WeakMap(), held = new Map();   // material -> WeakSet of geometries; held: object -> its layer mask
  const knows = (m, g) => { const s = drawn.get(m); return !!s && s.has(g); };
  const learn = (m, g) => { let s = drawn.get(m); if (!s) drawn.set(m, s = new WeakSet()); s.add(g); };
  const mats = (o) => (Array.isArray(o.material) ? o.material : [o.material]);
  const ready = (o) => mats(o).every((m) => { const p = m && renderer.properties.get(m).currentProgram; return !p || p.isReady(); });
  const release = (o) => { o.layers.mask = held.get(o); held.delete(o); for (const m of mats(o)) if (m) learn(m, o.geometry); };
  const fresh = [];
  const visit = (o) => {
    if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite) || held.has(o)) return;
    for (const m of mats(o)) if (m && !knows(m, o.geometry)) { fresh.push(o); return; }
  };
  function gate() {
    for (const o of held.keys()) if (ready(o)) release(o);
    scene.traverseVisible(visit);
    for (const o of fresh) {
      renderer.compile(o, camera, scene);   // programs from the cache, or new ones that start compiling now
      if (ready(o)) { for (const m of mats(o)) if (m) learn(m, o.geometry); continue; }
      held.set(o, o.layers.mask); o.layers.set(HOLD);
    }
    fresh.length = 0;
  }
  gate.flush = () => { for (const o of [...held.keys()]) release(o); };
  return gate;
}
