/**
 * <SubPreview type="lemon" sig={key} apply={(api) => ...} /> mounts the live 3D sub preview (sub-preview.js) into a div and disposes its WebGL
 * context on unmount (or when `type` changes). `apply(api)` pushes paint / decals / lamps into the model; it runs once after creation and
 * again whenever `sig` (any string that changes with what is shown) changes, so unchanged renders do not repaint the model.
 */
import { useEffect, useRef } from 'preact/hooks';
import { createSubPreview } from './sub-preview.js';

export function SubPreview({ type, sig, apply, class: cls }) {
  const host = useRef(), api = useRef(), fn = useRef(), done = useRef(); fn.current = apply;
  useEffect(() => {
    const p = createSubPreview(type); api.current = p; host.current.appendChild(p.el);
    done.current = sig; if (fn.current) fn.current(p);
    return () => { api.current = null; p.dispose(); };
  }, [type]);
  useEffect(() => { if (api.current && fn.current && done.current !== sig) { done.current = sig; fn.current(api.current); } }, [sig]);
  return <div class={cls} ref={host} />;
}
