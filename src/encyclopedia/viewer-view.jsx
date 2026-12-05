/**
 * The 3D model view of an encyclopedia page (Preact): the box with the canvas, the model's name, the reset / close buttons and the hint.
 * The scene itself is src/encyclopedia/viewer.js (startViewer). It is created when the component mounts and disposed (renderer, geometry,
 * materials, WebGL context) when it unmounts, so closing the view, turning the page, switching tabs or closing the panel all free it.
 * `onClose()` is called by its X button (and when the model is unknown).
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { IconButton } from '../ui/index.js';
import { startViewer } from './viewer.js';

export function Viewer3D({ id, name, onClose }) {
  const box = useRef(), canvas = useRef(), engine = useRef(), close = useRef();
  const [broken, setBroken] = useState(false);
  close.current = onClose;
  useEffect(() => {
    const v = startViewer(box.current, canvas.current, id, { onUnavailable: () => setBroken(true) });
    if (!v) { close.current(); return; }
    engine.current = v;
    return () => v.dispose();
  }, [id]);
  return (
    <div class="b3d" ref={box}>
      <canvas ref={canvas} />
      <div class="b3name">{name}</div>
      <div class="b3bar" onPointerDown={(e) => e.stopPropagation()}>
        <IconButton icon="rotate" label="Reset view" onClick={() => engine.current && engine.current.reset()} />
        <IconButton icon="close" label="Close 3D view" keyHint="Esc" onClick={() => close.current()} />
      </div>
      <div class="b3hint">{broken ? t('3D view is not available on this device') : t('Drag to turn · pinch or scroll to zoom · double-tap to reset')}</div>
    </div>
  );
}
