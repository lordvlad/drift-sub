/**
 * Map panel (Preact): the DOM around the canvas of map-render.js: target list with the coordinate field, zoom slider, readout chip, the round buttons of
 * the bottom row, empty state. The drawing and all map data live in MapView; the beacons and the target live in nav.js (bus 'nav'), so this file only
 * calls their setters and re-renders on the event. `ctl` holds what outlives one opening (layer, track switch, the list fold) and the live view.
 * Layers (pills Terrain / Depth / Places / Climate; the L key cycles them) and the readout of the pointed place (latitude / longitude, bearing, distance, depth, sea temperature and climate zone) live here.
 * Keys while open (map.js routes keydown here first): arrows pan, + / - zoom, C centre on the sub, B beacon at the cursor (map centre on touch), T track, L layers.
 */
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { t, locale } from '../i18n.js';
import { addStyle, registerIcons } from '../ui.js';
import { bus } from '../bus.js';
import { IconButton, Tabs, useBus } from '../ui/index.js';
import { bearing, dist, fmtBearing, fmtDepthDiff, fmtDist, fmtPos, getBeacons, getTarget, setTarget, clearTarget, addBeacon, renameBeacon, removeBeacon, beaconName, parseCoords, beaconCap, MAX } from '../nav.js';
import { MapView, LAYERS, BAND_LABELS, bandColor, ZONE_COLOR } from './map-render.js';
import { flowAt } from './currents.js';
import { climateAt } from '../climate.js';
import { ZONES } from '../data/climates.js';
import { zoneLabel, fmtTemp } from './climate.js';

registerIcons({
  mapFold: 'M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5z M9 4v13.5 M15 6.5V20',
  mpLocate: 'M12 8.5a3.5 3.5 0 1 0 .01 0z M12 2.5v3 M12 18.5v3 M2.5 12h3 M18.5 12h3',
  mpBeacon: 'M12 3l7 9-7 9-7-9z M12 9.5v5 M9.5 12h5',
  mpTrack: 'M4 18h.01 M7 15.5h.01 M10.5 14h.01 M14 14.5h.01 M17 12h.01 M20 8h.01 M4 21h16',
  mpLayers: 'M12 3l9 5-9 5-9-5z M3 12.5l9 5 9-5 M3 17l9 5 9-5',
  mpPlus: 'M12 5v14 M5 12h14',
  mpMinus: 'M5 12h14',
  mpEdit: 'M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4',
  mpUp: 'M6 15l6-6 6 6',
  mpDown: 'M6 9l6 6 6-6',
  mpCurrent: 'M3 8c2.5-2.5 4.5 2.5 7 0s4.5 2.5 7 0 M3 14c2.5-2.5 4.5 2.5 7 0s4.5 2.5 7 0 M17.5 4.5L21 8l-3.5 3.5 M3 20c2.5-2.5 4.5 2.5 7 0s4.5 2.5 7 0',
});

const FO = { x: 0, z: 0, speed: 0 }, CL = { w: {} }, KN = new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const store = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

/** state that outlives one opening; `view` is the live MapView while the panel is open */
export const ctl = { view: null, game: null, layer: LAYERS.includes(load('drift-map-layer')) ? load('drift-map-layer') : 'terrain', track: load('drift-map-track') !== '0', currents: load('drift-map-currents') !== '0', fold: matchMedia('(max-width: 700px)').matches };

addStyle(`#mapPanel .fbar{align-items:baseline}#mapPanel .fbar .ib{align-self:center}#mapPanel .fbar .gold{font-size:13px}
#mapPanel .mp-pills{display:flex;margin-left:6px}#mapPanel .mp-pills .ctabs{margin:0}
#mapPanel .fbody{max-width:none;padding:0 12px;margin:0;overflow:hidden;display:flex;flex-direction:column;touch-action:none;line-height:1.35}
.mp-stage{position:relative;flex:1;min-height:0;border-radius:14px;overflow:hidden;background:#06141e;border:1px solid #9fe3ff22}
.mp-cv{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:crosshair;outline:none;user-select:none;-webkit-user-select:none}.mp-cv:focus-visible{box-shadow:inset 0 0 0 2px #ffd21f88}
.mp-list{position:absolute;left:10px;top:10px;width:min(262px,calc(100% - 96px));max-height:calc(100% - 96px);display:flex;flex-direction:column;background:#031420e6;border:1px solid #9fe3ff33;border-radius:12px;font-size:13px;overflow:hidden}
.mp-lh{display:flex;align-items:center;gap:6px;padding:6px 6px 6px 12px}.mp-lh b{font-weight:500;font-size:13px;color:#9fe3ff;letter-spacing:.04em;flex:none}
.mp-cnt{flex:none;font-size:12px;opacity:.7;padding:0 2px}
.mp-co,.mp-ed{font:inherit;font-size:13px;color:#dff6ff;background:#ffffff14;border:1px solid #9fe3ff2a;border-radius:999px;padding:4px 10px;min-width:0;outline:none}.mp-co{flex:1;width:0}.mp-co:focus,.mp-ed:focus{border-color:#ffd21f99}
.mp-co.bad{animation:mpShake .45s ease}@keyframes mpShake{20%{transform:translateX(-5px)}40%{transform:translateX(4px)}60%{transform:translateX(-3px)}80%{transform:translateX(2px)}}
#mapPanel .mp-ra{flex:none;background:none;border:0;padding:0;width:30px;height:30px;border-radius:50%;display:inline-grid;place-items:center;color:#cfeefc;opacity:.8}#mapPanel .mp-ra:hover{opacity:1;background:#ffffff1a}
.mp-ul{list-style:none;margin:0;padding:0 4px 6px;overflow-y:auto;touch-action:pan-y}
.mp-row{display:flex;align-items:center;border-radius:10px}.mp-row.on{background:#ffd21f1f}
#mapPanel .mp-rb{flex:1;min-width:0;display:flex;align-items:center;gap:8px;background:none;border:0;border-radius:10px;padding:6px 8px;text-align:left}
.mp-rb .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mp-rb .ds{flex:none;opacity:.65;font-size:12px}.mp-rb svg{flex:none}
.mp-ed{flex:1;margin:3px 4px}.mp-none{padding:2px 12px 10px;opacity:.6;font-size:12px}
.mp-rw{position:absolute;right:68px;bottom:10px;max-width:calc(100% - 90px);display:flex;flex-direction:column;align-items:flex-end;gap:6px;pointer-events:none}
.mp-ro{padding:7px 12px;border-radius:12px;background:#031420e6;border:1px solid #9fe3ff33;font-size:12.5px;line-height:1.4;pointer-events:none;text-align:left}
.mp-ro b{font-weight:600;display:block}.mp-ro i{font-style:normal;display:block;color:#9fe8ff}.mp-ro i[hidden]{display:none}.mp-ro[hidden]{display:none}.mp-ro .cl{display:block;color:#bfe6f6;opacity:.9}
.mp-zc{position:absolute;right:10px;top:76px;bottom:12px;width:44px;display:flex;flex-direction:column;align-items:center;gap:8px}
.mp-zs{flex:1;min-height:60px;margin:0;writing-mode:vertical-lr;direction:rtl;width:28px;appearance:slider-vertical;background:transparent;cursor:pointer;accent-color:#ffd21f}
.mp-leg{position:absolute;left:10px;bottom:50px;display:flex;font-size:10.5px;color:#cfeefc;pointer-events:none}.mp-leg span{display:flex;flex-direction:column;align-items:flex-start;min-width:30px}.mp-leg i{display:block;height:8px;width:100%}.mp-leg em{font-style:normal;margin-top:2px;opacity:.85}
.mp-zl{position:absolute;left:10px;bottom:50px;max-width:calc(100% - 100px);display:flex;flex-wrap:wrap;justify-content:flex-start;gap:3px 12px;padding:5px 10px;border-radius:10px;background:#031420c4;border:1px solid #9fe3ff22;font-size:11px;line-height:1.3;color:#cfeefc;pointer-events:none}.mp-zl span{display:flex;align-items:center;gap:5px;white-space:nowrap}.mp-zl i{flex:none;width:9px;height:9px;border-radius:50%;box-shadow:0 0 0 1px #031420}
.mp-empty{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(380px,calc(100% - 80px));text-align:center;padding:16px 20px;border-radius:14px;background:#031420d9;border:1px solid #9fe3ff2a;pointer-events:none;font-size:14px;line-height:1.5}.mp-empty small{display:block;margin-top:8px;opacity:.65;font-size:12px}
.mp-bar{flex:none;display:flex;justify-content:center;gap:clamp(8px,2.6vw,26px);padding:8px 4px max(10px,env(safe-area-inset-bottom))}
.mp-cl{position:absolute;left:10px;display:flex;align-items:center;gap:7px;max-width:calc(100% - 100px);padding:5px 10px;border-radius:10px;background:#031420c4;border:1px solid #9fe3ff22;font-size:11.5px;color:#cfeefc;pointer-events:none}.mp-cl.cz{bottom:84px}.mp-cl i{flex:none;width:44px;height:8px;border-radius:4px;background:linear-gradient(90deg,#7de8ff33,#7de8ffaa,#ffe88cdd)}.mp-cl svg{flex:none}
.mp-b{display:flex;flex-direction:column;align-items:center;gap:3px;width:76px;font-size:11px;color:#bfe6f6;text-align:center;line-height:1.2}
#mapPanel .mp-b button.on{background:#ffd21f2e;border-color:#ffd21faa;color:#ffd21f}
body.kbhint #mapPanel .mp-b [data-key]::after,body.kbhint #mapPanel .mp-zc [data-key]::after{top:-4px;bottom:auto;transform:translate(-50%,-100%)}
@media (max-width:560px){.mp-list{max-height:42%}#mapPanel .fbar{flex-wrap:wrap;row-gap:0}#mapPanel .mp-pills{order:5;flex:1 0 100%;margin:4px 0 0;overflow-x:auto;scrollbar-width:none}#mapPanel .mp-pills::-webkit-scrollbar{display:none}#mapPanel .mp-pills .ctab{min-height:36px;padding:0 12px;font-size:14px}
.mp-zc{right:6px;width:40px}.mp-rw{right:54px;bottom:8px}.mp-ro{font-size:12px}.mp-b{width:62px;font-size:10.5px}.mp-leg{bottom:46px}.mp-zl{bottom:46px}.mp-cl.cz{bottom:108px}}
@media (max-width:440px){.mp-bar{gap:2px}.mp-b{width:calc((100vw - 24px) / 7);font-size:9.5px}}
@media (max-height:520px){.mp-b span{display:none}.mp-bar{padding-top:4px}}`);

// ---- actions (buttons and keys) ----
const sub = (g) => g.active.pos;
const seabed = (v, x, z) => { const c = v.cellAt(x, z); return c ? c.h : undefined; };
export function setLayer(l) {
  ctl.layer = l; store('drift-map-layer', l); if (ctl.view) ctl.view.setLayer(l); bus.emit('maplayer');
}
const act = {
  centre() { const v = ctl.view; if (v) { v._readSub(); v.centerOn(v.sub.x, v.sub.z); } },
  /** a beacon at the cursor (the map centre on touch) */
  drop() {
    const v = ctl.view, g = ctl.game; if (!v) return;
    const x = v.cur.on ? v.cur.x : v.cx, z = v.cur.on ? v.cur.z : v.cz;
    const b = addBeacon(x, z, seabed(v, x, z) || 0);
    g.toast(b ? t('Beacon placed: {name}', { name: beaconName(b) }) : beaconCap() < MAX ? t('All buoys are out: remove one in the list, or get more buoys from the shop.') : t('All {n} buoys are out: remove one in the list to place another.', { n: MAX }));
  },
  track() { ctl.track = !ctl.track; store('drift-map-track', ctl.track ? '1' : '0'); if (ctl.view) ctl.view.setTrack(ctl.track); ctl.game.toast(t(ctl.track ? 'track on' : 'track off')); bus.emit('maplayer'); },
  currents() { ctl.currents = !ctl.currents; store('drift-map-currents', ctl.currents ? '1' : '0'); if (ctl.view) ctl.view.setCurrents(ctl.currents); ctl.game.toast(t(ctl.currents ? 'currents on' : 'currents off')); bus.emit('maplayer'); },
  layers() { setLayer(LAYERS[(LAYERS.indexOf(ctl.layer) + 1) % LAYERS.length]); },
  clear() { clearTarget(); },
  zoom(f) { const v = ctl.view; if (v) v.zoomBy(f); },
};
function pickItem(it) {
  const tg = getTarget(), v = ctl.view;
  if (it.kind === 'beacon') {
    const b = it.ref;
    if (tg && tg.kind === 'beacon' && tg.id === b.id) clearTarget(); else setTarget({ kind: 'beacon', id: b.id, name: '', x: b.x, z: b.z, y: b.y });
  } else {
    const l = it.ref;
    if (tg && tg.kind === 'landmark' && tg.id === l.key) clearTarget(); else setTarget({ kind: 'landmark', id: l.key, name: l.name, x: l.x, z: l.z, y: v ? seabed(v, l.x, l.z) : undefined });
  }
}
/** "12 34.52 N 045 12.31 E" -> a point target and the view moves there; anything else is refused quietly */
function goCoords(text) {
  const p = parseCoords(text), v = ctl.view; if (!p || !v) return false;
  setTarget({ kind: 'point', name: '', x: p.x, z: p.z, y: seabed(v, p.x, p.z) });
  v.centerOn(p.x, p.z); return true;
}

/** keydown while the panel is open (called first, from map.js): true = handled */
export function mapKey(e) {
  const v = ctl.view; if (!v || e.ctrlKey || e.metaKey) return false;
  const el = e.target, tag = el && el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    if (e.code === 'Escape') { el.dataset.cancel = '1'; el.blur(); return true; }   // Esc leaves the field (and cancels a rename), it does not close the panel
    return false;
  }
  if (e.altKey) return false;
  const k = e.code, step = 28;
  if (k === 'ArrowLeft') v.panPx(step, 0); else if (k === 'ArrowRight') v.panPx(-step, 0); else if (k === 'ArrowUp') v.panPx(0, step); else if (k === 'ArrowDown') v.panPx(0, -step);
  else if (k === 'Equal' || k === 'NumpadAdd' || e.key === '+') act.zoom(1.25); else if (k === 'Minus' || k === 'NumpadSubtract' || e.key === '-') act.zoom(0.8);
  else if (e.repeat && /^Key[CBTLS]$/.test(k)) return true;
  else if (k === 'KeyC') act.centre(); else if (k === 'KeyB') act.drop(); else if (k === 'KeyT') act.track(); else if (k === 'KeyL') act.layers(); else if (k === 'KeyS') act.currents();
  else return false;
  return true;
}

// ---- pieces ----
const LayerTabs = [{ id: 'terrain', label: 'Terrain' }, { id: 'depth', label: 'Depth' }, { id: 'places', label: 'Places' }, { id: 'climate', label: 'Climate' }];
/** the layer pills (mounted in the panel bar by map.js) */
export function Layers() {
  useBus('maplayer');
  return <div class="mp-pills"><Tabs tabs={LayerTabs} value={ctl.layer} onChange={setLayer} keys={false} label="Map layers" /></div>;
}

const Dot = ({ d, c }) => <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d={d} fill={c} stroke="#031420" stroke-width="1.5" /></svg>;
const BEACON_D = 'M12 3l7 9-7 9-7-9z';

/** target list rows: the nearest landmarks seen so far plus every beacon, by distance from the sub */
function items(v, g) {
  const p = sub(g), out = [], bc = getBeacons(), K = 40;
  for (const b of bc) out.push({ kind: 'beacon', key: 'b' + b.id, ref: b, x: b.x, z: b.z, d: dist(p.x, p.z, b.x, b.z) });
  const near = [];
  for (const l of v.lms) {
    const d = dist(p.x, p.z, l.x, l.z);
    if (near.length >= K && d >= near[near.length - 1].d) continue;
    let i = near.length; while (i > 0 && near[i - 1].d > d) i--;
    near.splice(i, 0, { kind: 'landmark', key: 'l' + l.key, ref: l, x: l.x, z: l.z, d }); if (near.length > K) near.pop();
  }
  return out.concat(near).sort((a, b) => a.d - b.d);
}

function Row({ it, tg, editing, setEditing }) {
  const beacon = it.kind === 'beacon', ref = it.ref;
  const sel = tg && (beacon ? tg.kind === 'beacon' && tg.id === ref.id : tg.kind === 'landmark' && tg.id === ref.key);
  const name = beacon ? beaconName(ref) : ref.name, ic = beacon ? { d: BEACON_D, c: '#7fe3ff' } : ref.icon;
  const done = (el) => { const cancel = el.dataset.cancel === '1'; el.dataset.cancel = ''; if (!cancel && el.value.trim() !== (ref.name || '')) renameBeacon(ref.id, el.value.trim()); setEditing(0); };
  return (
    <li class={'mp-row' + (sel ? ' on' : '')}>
      {editing ? <input class="mp-ed" maxlength="24" value={ref.name} placeholder={beaconName({ id: ref.id, name: '' })} aria-label={t('Rename')} ref={(el) => el && setTimeout(() => el.isConnected && document.activeElement !== el && el.focus(), 0)}
        onBlur={(e) => done(e.currentTarget)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        : <button class="mp-rb" onClick={() => pickItem(it)}><Dot d={ic.d} c={ic.c} /><span class="nm">{name}</span><span class="ds">{fmtDist(it.d)}</span></button>}
      {beacon && !editing && <>
        <button class="mp-ra" title={t('Rename')} aria-label={t('Rename')} onClick={() => setEditing(ref.id)} dangerouslySetInnerHTML={{ __html: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4"/></svg>' }} />
        <button class="mp-ra" title={t('Remove')} aria-label={t('Remove')} onClick={() => removeBeacon(ref.id)} dangerouslySetInnerHTML={{ __html: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12 M18 6L6 18"/></svg>' }} />
      </>}
    </li>
  );
}

function Targets({ v, g }) {
  const [fold, setFold] = useState(ctl.fold), [editing, setEditing] = useState(0), co = useRef();
  const list = fold ? [] : items(v, g), tg = getTarget();
  const toggle = () => { ctl.fold = !fold; setFold(!fold); };
  const submit = (e) => {
    if (e.key !== 'Enter') return;
    const el = e.currentTarget;
    if (goCoords(el.value)) { el.value = ''; el.blur(); } else { el.classList.remove('bad'); void el.offsetWidth; el.classList.add('bad'); g.toast(t('Coordinates not understood')); }
  };
  return (
    <div class="mp-list">
      <div class="mp-lh">
        <b>{t('Targets')}</b><span class="mp-cnt" title={t('Buoys out')} aria-label={t('Buoys out')}>{getBeacons().length} / {beaconCap()}</span>
        {!fold && <input ref={co} class="mp-co" type="text" inputmode="text" autocomplete="off" spellcheck={false} placeholder={t('Coordinates')} title={t('Type a position, e.g. 12 34.52 N 045 12.31 E, and press Enter')} aria-label={t('Coordinates')} onKeyDown={submit} />}
        {fold && <span style="flex:1" />}
        <button class="mp-ra" title={t('Show or hide the list')} aria-label={t('Show or hide the list')} aria-expanded={!fold} onClick={toggle}
          dangerouslySetInnerHTML={{ __html: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${fold ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'}"/></svg>` }} />
      </div>
      {!fold && (list.length
        ? <ul class="mp-ul">{list.map((it) => <Row key={it.key} it={it} tg={tg} editing={editing === it.ref.id && it.kind === 'beacon'} setEditing={setEditing} />)}</ul>
        : <div class="mp-none">{t('Nothing seen yet')}</div>)}
    </div>
  );
}

/** what the arrows on the map mean: only shown while the currents layer is on and something has been discovered */
function CurrentLegend({ game }) {
  useBus(['maplayer', 'currents']);
  const st = game.currents && game.currents.store;
  if (!ctl.currents || !st || !st.cells) return null;
  return <div class={'mp-cl' + (ctl.layer === 'climate' ? ' cz' : '')} style={ctl.layer === 'climate' ? undefined : { bottom: ctl.layer === 'depth' ? '78px' : '50px' }} aria-hidden="true"><svg viewBox="-8 -8 16 16" width="16" height="16"><path d="M-5 3L0-5 5 3" fill="none" stroke="#ecfaff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg><span>{t('Ocean current: the arrows point downstream, brighter water flows faster')}</span><i /></div>;
}

/** the colours of the Climate layer: one dot and the zone name each (the names come from features/climate.js, the same as the readout and the minimap) */
function ClimateLegend() {
  useBus('maplayer');
  if (ctl.layer !== 'climate') return null;
  return <div class="mp-zl" aria-hidden="true">{ZONES.map((z) => <span key={z}><i style={{ background: ZONE_COLOR[z] }} />{zoneLabel(z)}</span>)}</div>;
}

function Legend() {
  useBus('maplayer');
  if (ctl.layer !== 'depth') return null;
  return (
    <div class="mp-leg" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <span key={i}><i style={{ background: bandColor(i) }} /><em>{i === 0 ? '' : i === 7 ? '' : BAND_LABELS[i - 1]}</em></span>)}
      <span style="min-width:0;justify-content:flex-end"><em style="margin:0 0 0 6px">m</em></span>
    </div>
  );
}

const Cap = ({ label, children }) => <div class="mp-b">{children}<span>{t(label)}</span></div>;

export function MapPanel({ game }) {
  const cvRef = useRef(), stageRef = useRef(), roRef = useRef(), zRef = useRef(), viewRef = useRef();
  const [info, setInfo] = useState({ bounds: undefined }), [, bump] = useReducer((n) => n + 1, 0);
  useBus(['nav', 'maplayer', 'currents', 'autopilot'], () => { if (ctl.view) ctl.view.invalidate(); });
  useEffect(() => { const id = setInterval(bump, 1500); return () => clearInterval(id); }, []);

  useLayoutEffect(() => {
    const cv = cvRef.current, ro = roRef.current;
    const showReadout = (x, z) => {
      const box = ro.firstChild; if (x == null) { ro.hidden = true; return; }
      const p = sub(game), a = fmtPos(x, z), c = viewRef.current.cellAt(x, z);
      box.textContent = a.lat + ' ' + a.lon;
      ro.children[1].textContent = t('Bearing') + ' ' + fmtBearing(bearing(p.x, p.z, x, z)) + ' \u00b7 ' + fmtDist(dist(p.x, p.z, x, z)) + ' \u00b7 ' + t('Depth') + ' ' + (c ? fmtDepthDiff(c.h) : t('unexplored'));
      { const cur = ro.children[2]; let txt = '';
        if (ctl.currents && game.currents && game.currents.discovered(x, z)) { const dg = flowAt(x, z, FO); if (dg === dg) txt = t('Current') + ' ' + t('{v} kn', { v: KN.format(FO.speed * 1.94384) }) + ' \u00b7 ' + t('flows towards') + ' ' + fmtBearing(dg); }
        cur.textContent = txt; cur.hidden = !txt; }
      { const k = climateAt(x, z, CL); ro.children[3].textContent = fmtTemp(k.temp) + ' \u00b7 ' + zoneLabel(k.zone); }   // the sea temperature and the climate zone of the pointed place (frame coordinates, as above)
      ro.hidden = false;
    };
    const v = viewRef.current = new MapView(cv, game, {
      onView: (f) => { if (zRef.current) zRef.current.value = String(Math.round(f * 1000)); },
      onCursor: showReadout, onLms: bump, onBounds: (b) => setInfo({ bounds: b }),
    });
    ctl.view = v; ctl.game = game; v.layer = ctl.layer; v.track = ctl.track; v.showCur = ctl.currents; v.setTouch(matchMedia('(pointer: coarse)').matches);
    v.resize(); v.start();
    // pointer: drag / pinch / tap
    const ptrs = new Map(); let down = null, moved = false, pinch = 0;
    const at = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const onDown = (e) => {
      const [x, y] = at(e); v.setTouch(e.pointerType !== 'mouse'); if (e.pointerType === 'mouse' && e.button !== 0) return;
      try { cv.setPointerCapture(e.pointerId); } catch {}
      ptrs.set(e.pointerId, { x, y });
      if (ptrs.size === 1) { down = { x, y }; moved = false; } else { moved = true; pinch = 0; }
      if (e.pointerType === 'mouse') v.setPointer(x, y);
    };
    const onMove = (e) => {
      const [x, y] = at(e), p = ptrs.get(e.pointerId);
      if (!p) { if (e.pointerType === 'mouse') v.setPointer(x, y); return; }
      const dx = x - p.x, dy = y - p.y; p.x = x; p.y = y;
      if (ptrs.size === 1) {
        if (!moved && Math.hypot(x - down.x, y - down.y) > 5) moved = true;
        if (moved) v.panPx(dx, dy);
        if (e.pointerType === 'mouse') v.setPointer(x, y);
      } else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        if (pinch > 0 && d > 0) v.zoomBy(d / pinch, mx, my);
        pinch = d; v.panPx(dx / 2, dy / 2);
      }
    };
    const onUp = (e) => {
      const was = ptrs.size, [x, y] = at(e); ptrs.delete(e.pointerId); if (was === 1 && ptrs.size === 0) pinch = 0;
      if (was === 1 && !moved && down) { const it = v.pick(x, y, e.pointerType === 'mouse' ? 14 : 24); if (it) pickItem(it); }
    };
    const onLeave = (e) => { if (e.pointerType === 'mouse' && !ptrs.size) v.setPointer(null); };
    const onWheel = (e) => { e.preventDefault(); const [x, y] = at(e), dy = Math.max(-240, Math.min(240, e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY)); v.zoomBy(Math.exp(-dy * 0.0016), x, y); };
    cv.addEventListener('pointerdown', onDown); cv.addEventListener('pointermove', onMove); cv.addEventListener('pointerup', onUp); cv.addEventListener('pointercancel', onUp); cv.addEventListener('pointerleave', onLeave);
    cv.addEventListener('wheel', onWheel, { passive: false });
    const rs = new ResizeObserver(() => v.resize()); rs.observe(stageRef.current);
    const onNav = bus.on('seamap', () => { v.tiles.clear(); v.ver.clear(); v.blocks.clear(); v.lms = []; v.bounds = null; setInfo({ bounds: null }); v.invalidate(); });
    return () => {
      cv.removeEventListener('pointerdown', onDown); cv.removeEventListener('pointermove', onMove); cv.removeEventListener('pointerup', onUp); cv.removeEventListener('pointercancel', onUp); cv.removeEventListener('pointerleave', onLeave);
      cv.removeEventListener('wheel', onWheel); rs.disconnect(); onNav(); v.destroy(); if (ctl.view === v) ctl.view = null; viewRef.current = null;
    };
  }, []);

  const v = viewRef.current, sm = game.seamap, enabled = sm.enabled, empty = info.bounds !== undefined && (!info.bounds || (!!v && !v.loading && !v.hasGround()));
  const hasTarget = !!getTarget(), ap = game.autopilot, showAp = !!(ap && ap.owned && hasTarget);
  return (
    <>
      <div class="mp-stage" ref={stageRef}>
        <canvas class="mp-cv" ref={cvRef} tabindex={0} role="application" aria-label={t('Map')} />
        {v && <Targets v={v} g={game} />}
        <ClimateLegend />
        <div class="mp-rw"><div class="mp-ro" ref={roRef} hidden><b></b><span></span><i hidden></i><span class="cl"></span></div></div>
        <div class="mp-zc">
          <IconButton icon="mpPlus" label="Zoom in" keyHint="+" onClick={() => act.zoom(1.4)} />
          <input ref={zRef} class="mp-zs" type="range" min="0" max="1000" step="1" aria-label={t('Map zoom')} onInput={(e) => viewRef.current && viewRef.current.setFrac(+e.currentTarget.value / 1000)} />
          <IconButton icon="mpMinus" label="Zoom out" keyHint={'\u2212'} onClick={() => act.zoom(1 / 1.4)} />
        </div>
        <Legend />
        <CurrentLegend game={game} />
        {empty && (
          <div class="mp-empty">
            {enabled ? t('Head out: the map fills in as you explore.') : t('This browser cannot store the map, so there is nothing to fill. Allow site storage and it is saved between visits.')}
            {enabled && <small>{t('Only ground within a short reach of the sub is mapped.')}</small>}
          </div>
        )}
      </div>
      <div class="mp-bar">
        <Cap label="Centre"><IconButton icon="mpLocate" label="Centre on the sub" keyHint="C" onClick={act.centre} /></Cap>
        <Cap label="Beacon here"><IconButton icon="mpBeacon" label="Drop a beacon here" keyHint="B" onClick={act.drop} /></Cap>
        <Cap label="Track"><IconButton icon="mpTrack" label="Track on / off" keyHint="T" class={ctl.track ? 'on' : ''} aria-pressed={ctl.track} onClick={act.track} /></Cap>
        <Cap label="Currents"><IconButton icon="mpCurrent" label="Ocean currents on / off" keyHint="S" class={ctl.currents ? 'on' : ''} aria-pressed={ctl.currents} onClick={act.currents} /></Cap>
        <Cap label="Layers"><IconButton icon="mpLayers" label="Map layers" keyHint="L" onClick={act.layers} /></Cap>
        {showAp && <Cap label="Autopilot"><IconButton icon="autopilot" label={ap.active ? 'Autopilot: on (N)' : 'Autopilot (N)'} keyHint="N" class={ap.active ? 'on' : ''} aria-pressed={ap.active} disabled={!ap.active && !ap.usable} onClick={() => ap.toggle()} /></Cap>}
        <Cap label="Clear target"><IconButton icon="close" label="Clear target" disabled={!hasTarget} onClick={act.clear} /></Cap>
      </div>
    </>
  );
}
