/**
 * Small live 3D preview of a submarine model (own WebGL canvas, own model instance from createSubModel; the in-game sub is untouched).
 * createSubPreview(type) -> { el, setPaint(cfg), setDecals(cfg), setLamps(level), setLampWide(bool), dispose() }. Drag to turn, slow auto-rotate. dispose() frees the GL context.
 * The render loop only runs while the canvas is on screen (IntersectionObserver) and the page is visible; see sub-preview-view.jsx for the component.
 */
import * as THREE from 'three';
import { createSubModel } from '../subs.js';
import { addStyle } from '../ui.js';
import { t } from '../i18n.js';

addStyle(`.sp-prev{position:relative;border-radius:14px;overflow:hidden;height:220px;width:100%;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;border:1px solid #9fe3ff33;background:#14628a}
.sp-prev:active{cursor:grabbing}.sp-prev canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.sp-prev .sp-hint{position:absolute;left:12px;right:12px;bottom:6px;font-size:11px;opacity:.7;text-shadow:0 1px 4px #000;pointer-events:none}
@media (max-width:700px){.sp-prev{height:170px}}`);

const FOV = 34;

export function createSubPreview(type) {
  const el = document.createElement('div'); el.className = 'sp-prev';
  const canvas = document.createElement('canvas'); el.appendChild(canvas);
  let renderer, bg;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' }); }
  catch { el.textContent = t('3D view is not available on this device'); return { el, setPaint() {}, setDecals() {}, setLamps() {}, setLampWide() {}, dispose() { el.remove(); } }; }
  const hint = document.createElement('div'); hint.className = 'sp-hint'; hint.textContent = t('Drag to turn'); el.appendChild(hint);

  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(FOV, 1.6, 0.05, 200);
  { // opaque water gradient as the background (the additive lamp beams need something to add to; a transparent canvas would show them black)
    const c = document.createElement('canvas'); c.width = 4; c.height = 128; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, '#2f8db3'); gr.addColorStop(0.45, '#14628a'); gr.addColorStop(1, '#04233b'); g.fillStyle = gr; g.fillRect(0, 0, 4, 128);
    bg = new THREE.CanvasTexture(c); bg.colorSpace = THREE.SRGBColorSpace; scene.background = bg;
  }
  scene.add(new THREE.HemisphereLight(0xcdf1ff, 0x0b3550, 1.35));
  const sun = new THREE.DirectionalLight(0xffffff, 1.9); sun.position.set(2, 4, 3); scene.add(sun);
  const rim = new THREE.DirectionalLight(0x7fd0ff, 0.7); rim.position.set(-3, -1, -2); scene.add(rim);

  const model = createSubModel(type); scene.add(model.group);
  const fit = (model.radius || 1.4) / Math.sin(FOV * Math.PI / 360) * 1.25;
  let yaw = 0.9, pitch = 0.18, W = 0, H = 0, raf = 0, disposed = false, userT = -1e9, last = performance.now(), onScreen = true;

  const size = () => {
    const w = el.clientWidth, h = el.clientHeight; if (!w || !h || (w === W && h === H)) return;
    W = w; H = h; renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
  };
  const frame = (now) => {
    raf = 0; if (disposed || !onScreen || document.hidden) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (now - userT > 2000) yaw += dt * 0.3;
    size(); if (!W) return;
    const cp = Math.cos(pitch);
    cam.position.set(Math.sin(yaw) * cp * fit, Math.sin(pitch) * fit, Math.cos(yaw) * cp * fit); cam.lookAt(0, 0, 0);
    renderer.render(scene, cam);
  };
  /** (re)start or stop the loop according to visibility */
  const sync = () => {
    if (disposed) return;
    if (onScreen && !document.hidden) { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
    else if (raf) { cancelAnimationFrame(raf); raf = 0; }
  };
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; sync(); }) : null;
  if (io) io.observe(el);
  document.addEventListener('visibilitychange', sync);

  const ptrs = new Map();
  el.addEventListener('pointerdown', (e) => { try { el.setPointerCapture(e.pointerId); } catch {} ptrs.set(e.pointerId, [e.clientX, e.clientY]); userT = performance.now(); });
  el.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    yaw -= (e.clientX - p[0]) * 0.011; pitch = Math.min(1.2, Math.max(-0.8, pitch + (e.clientY - p[1]) * 0.008)); p[0] = e.clientX; p[1] = e.clientY; userT = performance.now();
  });
  const up = (e) => { ptrs.delete(e.pointerId); userT = performance.now(); };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);

  sync();
  return {
    el,
    setPaint: (cfg) => model.setPaint(cfg),
    setDecals: (cfg) => model.setDecals(cfg),
    setLamps: (level) => model.setLamps(level),
    setLampWide: (wide) => model.setLampWide(wide),
    dispose() {
      if (disposed) return; disposed = true; cancelAnimationFrame(raf); if (io) io.disconnect(); document.removeEventListener('visibilitychange', sync);
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); const m = o.material; if (m) for (const x of Array.isArray(m) ? m : [m]) x.dispose(); });
      bg.dispose(); renderer.dispose(); renderer.forceContextLoss(); el.remove();
    },
  };
}
