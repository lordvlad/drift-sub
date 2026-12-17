/**
 * The colour legend of the Equipment tab: the pop-out opened by the (i) button of the Sonar and Hydrophone items. Its rows come from KIND_COLOR
 * (features/equipment-hud.js), the table the sonar dots and the hydrophone arc are drawn with, so the legend cannot drift from the drawing.
 * Closes with the (x) at the top right, a click on the backdrop and Esc (panel.back, see ui.js addPanel); focus starts on the (x) and stays inside.
 */
import { useLayoutEffect, useRef } from 'preact/hooks';
import { t } from '../i18n.js';
import { addStyle } from '../ui.js';
import { IconButton } from '../ui/index.js';
import { KIND_COLOR } from './equipment-hud.js';

addStyle(`.lg-back{position:fixed;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;background:#02101a99}
.lg{position:relative;width:min(440px,100%);max-height:100%;overflow-y:auto;box-sizing:border-box;padding:18px 18px 16px;border-radius:16px;background:#062234;border:1px solid #9fe3ff44;box-shadow:0 10px 40px #000a;line-height:1.45}
.lg h3{margin:0 52px 10px 0!important;font-size:17px!important;font-weight:600!important}
.lg .lg-x{position:absolute;top:10px;right:10px}
.lg ul{list-style:none;margin:0;padding:0}.lg li{display:flex;align-items:center;gap:12px;padding:6px 0;font-size:14px}
.lg-dot,.lg-dia,.lg-ring{flex:none;box-sizing:border-box;width:14px;height:14px;display:inline-block;margin:0 1px}
.lg-dot{border-radius:50%;box-shadow:0 0 8px currentColor}
.lg-dia{width:10px;height:10px;margin:0 3px;transform:rotate(45deg);border:2px solid currentColor}
.lg-ring{border-radius:50%;border:2px solid #8fe6ffcc}
.lg p{margin:8px 0 0;font-size:12.5px;opacity:.7}`);

/** [KIND_COLOR key, English text, shape] */
const ROWS = [
  ['whale', 'Whales', 'dot'],
  ['pod', 'Pods of dolphins and orcas', 'dot'],
  ['giantsquid', 'Giant squid', 'dot'],
  ['other', 'Other large animals', 'dot'],
  ['school', 'Fish schools (sonar only)', 'dot'],
  ['landmark', 'Places like wrecks, caves and volcanoes (sonar only)', 'dia'],
];

export function Legend({ onClose }) {
  const box = useRef();
  useLayoutEffect(() => { box.current.querySelector('button').focus(); }, []);
  const keep = (e) => { if (e.key === 'Tab') { e.preventDefault(); box.current.querySelector('button').focus(); } };   // the (x) is the only control: Tab stays on it
  return (
    <div class="lg-back" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="lg" role="dialog" aria-modal="true" aria-labelledby="lgTitle" ref={box} onKeyDown={keep}>
        <IconButton class="lg-x" icon="close" label="Close" keyHint="Esc" onClick={onClose} />
        <h3 id="lgTitle">{t('What the colours mean')}</h3>
        <ul>
          {ROWS.map(([kind, text, shape]) => (
            <li key={kind}><i class={'lg-' + shape} style={{ color: KIND_COLOR[kind], background: shape === 'dot' ? KIND_COLOR[kind] : 'transparent' }} />{t(text)}</li>
          ))}
          <li><i class="lg-ring" />{t('The ring is the ping itself. The dim arc on the minimap rim fills up until the next ping.')}</li>
        </ul>
        <p>{t('On the sonar a bigger dot means a bigger animal. On the arc a bigger, brighter dot means closer, and the number is the distance.')}</p>
      </div>
    </div>
  );
}
