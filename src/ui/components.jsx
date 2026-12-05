import { useLayoutEffect, useRef } from 'preact/hooks';
import { t } from '../i18n.js';
import { svg } from '../icons.js';
import { addStyle } from '../ui.js';

addStyle(`.ctabs{display:flex;gap:8px;margin:6px 0 4px}
.ctabs .ctab{position:relative;flex:none;display:inline-flex;align-items:center;min-height:40px;padding:0 20px;font-size:15px;white-space:nowrap}
.ctabs .ctab.on{background:#ffd21f;color:#06222f;border-color:#ffd21f}
body.kbhint .fpanel .ctabs [data-key]::after{top:auto;bottom:1px;transform:translate(-50%,0);font-size:10px;line-height:1.2;padding:0 5px}`);
/**
 * Tab bar (the pill tabs of the Commissions panel). `tabs`: [{ id, label }] (labels are English keys, translated here);
 * `value` = active id, `onChange(id)`. Keys while mounted (the panel is open): 1-9 and PageUp / PageDown switch tabs, as in the
 * encyclopedia; Alt shows the digit on each tab (data-key + the shared `body.kbhint` badge CSS). `keys={false}` turns the keys off.
 */
export function Tabs({ tabs, value, onChange, label, keys = true }) {
  const cur = useRef(); cur.current = { tabs, value, onChange };
  useLayoutEffect(() => {
    if (!keys) return;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement ? document.activeElement.tagName : '')) return;
      const { tabs: tl, value: v, onChange: set } = cur.current, i = tl.findIndex((x) => x.id === v), m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      const n = e.code === 'PageDown' || e.code === 'PageUp' ? (i + (e.code === 'PageUp' ? -1 : 1) + tl.length) % tl.length : m && +m[1] <= tl.length ? +m[1] - 1 : -1;
      if (n < 0) return;
      e.preventDefault(); e.stopPropagation(); if (n !== i) set(tl[n].id);
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [keys]);
  return (
    <div class="ctabs" role="tablist" aria-label={label && t(label)}>
      {tabs.map((x, i) => (
        <button key={x.id} class={'ctab' + (x.id === value ? ' on' : '')} role="tab" aria-selected={x.id === value} data-key={keys && i < 9 ? String(i + 1) : undefined} onClick={() => x.id !== value && onChange(x.id)}>{t(x.label)}</button>
      ))}
    </div>
  );
}

/**
 * Round icon button, same markup as ib(): `icon` is a name from icons.js (registerIcons for new ones), `label` the English tooltip /
 * aria-label key (translated here), `keyHint` the key shown as a badge while Alt is held (e.g. 'Esc'; omit when no key does the same).
 * Extra props (id, class, disabled, ...) go to the <button>; `primary` gives the yellow variant.
 */
export function IconButton({ icon, label, keyHint, onClick, primary, class: cls, ...rest }) {
  const title = t(label);
  return <button {...rest} class={'ib' + (primary ? ' primary' : '') + (cls ? ' ' + cls : '')} title={title} aria-label={title} data-key={keyHint} onClick={onClick} dangerouslySetInnerHTML={{ __html: svg(icon) }} />;
}

/** Heading (the panel's <h3>) followed by a wrapper div; `class` styles the wrapper. */
export function Section({ title, class: cls, children }) {
  return <><h3>{title}</h3><div class={cls}>{children}</div></>;
}
