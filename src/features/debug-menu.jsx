/**
 * Hidden debug menu (Preact panel, opened by tapping a lamp button ten times quickly, see debug.js). Developer feature: the text is English on purpose (not translated).
 * Renders every setting of src/settings.js in groups with a search box: number (input + slider, optional on/off box), bool, select and action rows, a reset
 * button per row, "Reset all" and "Copy settings as JSON". All values apply live and persist in localStorage 'drift-debug'.
 */
import { useLayoutEffect, useState } from 'preact/hooks';
import { addStyle } from '../ui.js';
import { useBus, usePanel } from '../ui/index.js';
import { listGroups, setSetting, resetSetting, resetAll, changedSettings, settingsJSON } from '../settings.js';

addStyle(`.dbg-note{font-size:12px;color:#ffd21f;border:1px solid #ffd21f66;border-radius:99px;padding:2px 10px;white-space:nowrap}
.dbg-tools{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 0;background:#031420f2}
.dbg-tools input[type=search]{flex:1 1 200px;min-width:0;font:inherit;color:#dff6ff;background:#ffffff14;border:1px solid #9fe3ff33;border-radius:999px;padding:7px 14px}
.dbg-g>button.dbg-gh{display:flex;width:100%;justify-content:space-between;align-items:center;margin:10px 0 2px;border-radius:12px;font-size:16px;text-align:left}
.dbg-row{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:8px 12px;align-items:center;padding:5px 4px;border-bottom:1px solid #ffffff10}
.dbg-row.chg .dbg-l{color:#ffd21f}.dbg-l{font-size:13px;line-height:1.3;overflow-wrap:anywhere}.dbg-l small{display:block;opacity:.5;font-size:11px}
.dbg-c{display:flex;align-items:center;gap:8px;justify-content:flex-end}
.dbg-c input[type=number]{width:84px;font:inherit;color:#dff6ff;background:#ffffff14;border:1px solid #9fe3ff33;border-radius:8px;padding:4px 6px}
.dbg-c input[type=range]{width:140px;accent-color:#ffd21f}.dbg-c select{font:inherit;color:#dff6ff;background:#06222f;border:1px solid #9fe3ff33;border-radius:8px;padding:5px 6px;max-width:200px}
.dbg-c input[type=checkbox]{width:20px;height:20px;accent-color:#ffd21f}
.dbg-row button{padding:4px 10px;font-size:12px}
@media (max-width:640px){.dbg-row{grid-template-columns:minmax(0,1fr) auto}.dbg-c{grid-column:1/-1;justify-content:flex-start}.dbg-c input[type=range]{flex:1;min-width:0;width:auto}.dbg-row>.dbg-r{grid-column:2;grid-row:1}}`);

const optV = (o) => (o !== null && typeof o === 'object' ? o.value : o);
const optL = (o) => (o !== null && typeof o === 'object' ? o.label ?? o.value : o);
const fmtDef = (d) => (d.type === 'number' ? String(d.default) : String(d.default));

function Control({ d }) {
  if (d.type === 'action') return <button class="primary" onClick={() => d.run && d.run()}>{d.button || 'Run'}</button>;
  if (d.type === 'bool') return <input type="checkbox" checked={d.value} aria-label={d.label} onChange={(e) => setSetting(d.id, e.currentTarget.checked)} />;
  if (d.type === 'select') {
    return <select value={d.value} aria-label={d.label} onChange={(e) => setSetting(d.id, e.currentTarget.value)}>{(d.options || []).map((o) => <option key={optV(o)} value={optV(o)}>{optL(o)}</option>)}</select>;
  }
  return (
    <>
      {d.toggle && <input type="checkbox" checked={d.value > 0} title="on / off" aria-label={d.label + ' on'} onChange={(e) => setSetting(d.id, e.currentTarget.checked ? (d.default > 0 ? d.default : 1) : 0)} />}
      <input type="range" min={d.min} max={d.max} step={d.step} value={d.value} aria-label={d.label + ' slider'} onInput={(e) => setSetting(d.id, e.currentTarget.value)} />
      <input type="number" key={d.value} min={d.min} max={d.max} step={d.step} defaultValue={d.value} aria-label={d.label} onChange={(e) => { const v = setSetting(d.id, e.currentTarget.value); if (v === undefined) e.currentTarget.value = d.value; }} />
    </>
  );
}

function Row({ d }) {
  const chg = d.type !== 'action' && !d.transient && d.value !== d.default;
  return (
    <div class={'dbg-row' + (chg ? ' chg' : '')}>
      <div class="dbg-l">{d.label}<small>{d.id}{d.type !== 'action' && !d.transient ? ' \u00b7 default ' + fmtDef(d) : ''}</small></div>
      <div class="dbg-c"><Control d={d} /></div>
      <div class="dbg-r">{d.type !== 'action' && !d.transient && <button disabled={!chg} onClick={() => resetSetting(d.id)} aria-label={'Reset ' + d.label}>reset</button>}</div>
    </div>
  );
}

export function DebugMenu() {
  const panel = usePanel();
  const [q, setQ] = useState(''), [closed, setClosed] = useState({ Species: true }), [copied, setCopied] = useState(false);
  useBus('setting');
  const n = changedSettings().length;
  // the "debug settings active" note lives in the panel header (outside the body), next to the title
  useLayoutEffect(() => {
    const el = document.createElement('span'); el.className = 'dbg-note'; panel.bar.insertBefore(el, panel.bar.querySelector('.sp'));
    panel.dbgNote = el; return () => { el.remove(); panel.dbgNote = null; };
  }, []);
  useLayoutEffect(() => { const el = panel.dbgNote; if (el) { el.hidden = n === 0; el.textContent = 'debug settings active (' + n + ')'; } }, [n]);
  const query = q.trim().toLowerCase();
  const copy = async () => {
    const text = JSON.stringify(settingsJSON(), null, 2);
    try { await navigator.clipboard.writeText(text); } catch { window.prompt('Settings JSON', text); }
    setCopied(true); setTimeout(() => setCopied(false), 1500);
  };
  const groups = listGroups().map(([g, defs]) => [g, query ? defs.filter((d) => (d.label + ' ' + d.id + ' ' + g).toLowerCase().includes(query)) : defs]).filter(([, defs]) => defs.length);
  return (
    <>
      <div class="dbg-tools">
        <input type="search" placeholder="Search settings" aria-label="Search settings" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        <button onClick={() => resetAll()} disabled={n === 0}>Reset all</button>
        <button onClick={copy}>{copied ? 'Copied' : 'Copy settings as JSON'}</button>
      </div>
      <p class="muted">Developer settings. Values apply live and are kept on this device; the defaults are the normal game. Place and terrain settings rebuild the seabed around you.</p>
      {groups.length === 0 && <p class="muted">No setting matches.</p>}
      {groups.map(([g, defs]) => {
        const shut = !query && closed[g];
        return (
          <div class="dbg-g" key={g}>
            <button class="dbg-gh" aria-expanded={!shut} onClick={() => setClosed({ ...closed, [g]: !closed[g] })}><span>{g} <span class="muted">({defs.length})</span></span><span>{shut ? '+' : '\u2212'}</span></button>
            {!shut && defs.map((d) => <Row key={d.id} d={d} />)}
          </div>
        );
      })}
    </>
  );
}
