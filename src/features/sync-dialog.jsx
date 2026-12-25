/**
 * The sync dialog (title screen only): off -> choose a folder; first connection (empty folder / a game in it / this device was here before);
 * running (folder, last synced, size, Sync now, Stop syncing); split brain (pick one). Everything the dialog does goes through the sync manager
 * (src/sync/manager.js); it holds no state of its own beyond what the buttons just did. Strings are English keys through t().
 */
import { render } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { t, locale } from '../i18n.js';
import { addStyle } from '../ui.js';
import { ib } from '../icons.js';
import { useBus } from '../ui/index.js';
import { saveBlobAs, pickZipFile } from '../sync/zip.js';
import { fmtPos, navSeed } from '../nav.js';
import { messageFor } from '../sync/manager.js';
import { bridge } from '../platform.js';

addStyle(`#syncDlg{position:fixed;inset:0;z-index:40;background:#031420dd;backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px}
#syncDlg[hidden]{display:none}
#syncDlg .card{position:relative;width:min(560px,100%);max-height:100%;overflow:auto;touch-action:pan-y;background:#0b2f44;border:1px solid #9fe3ff44;border-radius:18px;padding:26px 22px 22px;line-height:1.55;font-size:14px;user-select:text;-webkit-user-select:text}
#syncDlg h2{margin:2px 40px 8px 0;font-weight:500;font-size:20px}#syncDlg p{margin:6px 0;opacity:.85}#syncDlg .muted{opacity:.6;font-size:12px}
#syncDlg #syncX{position:absolute;top:10px;right:10px;width:40px;height:40px;border-radius:50%;background:#ffffff1a;border:1px solid #9fe3ff33;color:#dff6ff;cursor:pointer;display:grid;place-items:center;padding:0}
#syncDlg button.pill{font:inherit;color:#dff6ff;background:#ffffff1a;border:1px solid #9fe3ff33;cursor:pointer;border-radius:999px;padding:9px 18px;margin:4px 6px 4px 0}
#syncDlg button.pill.primary{background:#ffd21f;color:#06222f;border:0}#syncDlg button.pill:disabled{opacity:.45;cursor:default}
#syncDlg .btns{margin-top:12px}
#syncDlg .cols{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:12px 0}
#syncDlg .col{border:1px solid #9fe3ff33;background:#ffffff0d;border-radius:14px;padding:10px 12px}
#syncDlg .col h3{margin:0 0 4px;font-size:14px;font-weight:600}#syncDlg .col .when{font-size:12px;opacity:.6;margin-bottom:6px}
#syncDlg .col .row{display:flex;justify-content:space-between;gap:8px;font-size:13px}#syncDlg .col .row b{font-weight:500;font-variant-numeric:tabular-nums}
#syncDlg .col.newer{border-color:#ffd21f88}
#syncDlg dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:10px 0}#syncDlg dt{opacity:.6}#syncDlg dd{margin:0;word-break:break-word}
#syncDlg .bar{height:6px;border-radius:3px;background:#ffffff22;overflow:hidden;margin:10px 0}#syncDlg .bar i{display:block;height:100%;background:#ffd21f;transition:width .3s}
#syncDlg .err{color:#ffb4a8}
#syncDlg hr{border:0;border-top:1px solid #9fe3ff22;margin:16px 0 8px}
@media (max-width:480px){#syncDlg .cols{grid-template-columns:1fr}}`);

let mgrP = null;
const manager = () => (mgrP ||= import('../sync/index.js').then((m) => m.getManager()));

const when = (ms) => (ms ? new Date(ms).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : t('never'));
const nf = (n) => Number(n || 0).toLocaleString(locale());
const size = (b) => (b >= 1 << 30 ? (b / (1 << 30)).toFixed(1) + ' GB' : b >= 1 << 20 ? (b / (1 << 20)).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

/** where the sub was left, as the lat / lon label of the game (only for the world this device plays: the labels follow the seed) */
const placeOf = (s) => { if (!s || !s.pos || s.seed == null || (Number(s.seed) | 0) !== navSeed()) return ''; const g = fmtPos(s.pos.x, s.pos.z); return g.lat + ' ' + g.lon; };

function Side({ title, at, s, newer }) {
  const place = placeOf(s);
  return (
    <div class={'col' + (newer ? ' newer' : '')}>
      <h3>{title}</h3>
      <div class="when">{at ? t('last played {when}', { when: when(at) }) : '\u00a0'}</div>
      <div class="row"><span>{t('Pearls')}</span><b>{nf(s.pearls)}</b></div>
      <div class="row"><span>{t('Submarines')}</span><b>{nf(s.fleet)}</b></div>
      <div class="row"><span>{t('Encyclopedia pages')}</span><b>{nf(s.pages)}</b></div>
      <div class="row"><span>{t('Pictures')}</span><b>{nf(s.pictures)}</b></div>
      <div class="row"><span>{t('Map')}</span><b>{t('{n} tiles', { n: nf(s.tiles) })}</b></div>
      {place && <div class="row"><span>{t('Position')}</span><b>{place}</b></div>}
    </div>
  );
}

function Progress({ p }) {
  if (!p) return <p class="muted">{t('Working \u2026')}</p>;
  const label = p.phase === 'apply' ? t('Writing your game to this device \u2026') : p.phase === 'zip' ? t('Packing the file \u2026') : t('Reading your game \u2026');
  const pct = p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
  return <><p>{label}</p><div class="bar"><i style={{ width: pct + '%' }}></i></div></>;
}

function Body({ m, close }) {
  useBus('sync');
  const s = m.status, plan = s.plan;
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [info, setInfo] = useState(null), [pick, setPick] = useState(''), [mine, setMine] = useState(null);
  const on = m.meta.on;
  useEffect(() => { if (on && !plan) m.measure().then(setInfo); }, [on, plan, s.last]);
  useEffect(() => { if (info && info.restore) m.local.quickSummary().then(setMine); }, [info]);
  const run = async (fn) => { setBusy(true); setErr(''); try { return await fn(); } catch (e) { setErr(messageFor((e && e.code) || 'EIO')); } finally { setBusy(false); } };
  const kinds = m.supported();
  const working = busy || s.state === 'syncing' || s.state === 'connecting';

  if (busy && s.progress && !plan) return <><h2>{t('Sync between devices')}</h2><Progress p={s.progress} /></>;

  // ---- a folder was picked: what is in it ----
  if (plan && plan.type === 'empty') {
    return <>
      <h2>{t('This folder is empty')}</h2>
      <p>{t('\u201C{name}\u201D has no game in it yet. Syncing will put this device\u2019s game there, and other devices can pick it up from the same folder.', { name: m.driver ? m.driver.name : '' })}</p>
      {busy && <Progress p={s.progress} />}
      {err && <p class="err">{err}</p>}
      <div class="btns"><button class="pill primary" disabled={busy} onClick={() => run(() => m.choose('start')).then(() => close())}>{t('Start syncing this device')}</button><button class="pill" disabled={busy} onClick={() => m.cancel()}>{t('Cancel')}</button></div>
    </>;
  }
  if (plan && plan.type === 'existing') {
    const sel = pick || plan.newest, theirs = plan.theirs.find((x) => x.dev === sel) || plan.theirs[0];
    return <>
      <h2>{t('There is a game in this folder')}</h2>
      <p>{t('Restore it here, or put this device\u2019s game in the folder instead. The side you do not pick is overwritten.')}</p>
      {plan.theirs.length > 1 && <p class="muted">{plan.theirs.map((x, i) => <label key={x.dev} style="margin-right:12px"><input type="radio" name="syncpick" checked={x.dev === sel} onChange={() => setPick(x.dev)} /> {t('Version {n}', { n: i + 1 })} ({when(x.t)})</label>)}</p>}
      <div class="cols"><Side title={t('This device')} s={plan.mine} /><Side title={t('In the folder')} at={theirs.t} s={theirs.summary} newer /></div>
      {busy && <Progress p={s.progress} />}
      {err && <p class="err">{err}</p>}
      <div class="btns">
        <button class="pill primary" disabled={busy} onClick={() => run(() => m.choose('restore', sel))}>{t('Restore from folder')}</button>
        <button class="pill" disabled={busy} onClick={() => run(() => m.choose('replace')).then(() => close())}>{t('Replace the folder with this device')}</button>
        <button class="pill" disabled={busy} onClick={() => m.cancel()}>{t('Cancel')}</button>
      </div>
    </>;
  }
  if (plan && plan.type === 'resume') {
    return <>
      <h2>{t('This device was synced here before')}</h2>
      <p>{t('Turn syncing back on: this device\u2019s game is compared with the folder and brought up to date.')}</p>
      {err && <p class="err">{err}</p>}
      <div class="btns"><button class="pill primary" disabled={busy} onClick={() => run(() => m.choose('resume')).then(() => close())}>{t('Turn syncing on')}</button><button class="pill" disabled={busy} onClick={() => m.cancel()}>{t('Cancel')}</button></div>
    </>;
  }
  if (plan && plan.type === 'split') {
    const sel = pick || plan.newest, theirs = plan.theirs.find((x) => x.dev === sel) || plan.theirs[0];
    return <>
      <h2>{t('Two versions of your game')}</h2>
      <p>{t('This device and another one both changed your game since they last matched. Pick the one to keep; the other one is overwritten.')}</p>
      {plan.theirs.length > 1 && <p class="muted">{plan.theirs.map((x, i) => <label key={x.dev} style="margin-right:12px"><input type="radio" name="syncpick" checked={x.dev === sel} onChange={() => setPick(x.dev)} /> {t('Version {n}', { n: i + 1 })} ({when(x.t)})</label>)}</p>}
      <div class="cols"><Side title={t('This device')} at={plan.mineAt} s={plan.mine} /><Side title={t('Other device')} at={theirs.t} s={theirs.summary} newer /></div>
      {busy && <Progress p={s.progress} />}
      {err && <p class="err">{err}</p>}
      <div class="btns">
        <button class="pill primary" disabled={busy} onClick={() => run(() => m.choose('mine')).then(() => close())}>{t('Keep this device')}</button>
        <button class="pill" disabled={busy} onClick={() => run(() => m.choose('theirs', sel))}>{t('Take the other device')}</button>
        {!plan.connecting && <button class="pill" disabled={busy} onClick={close}>{t('Decide later')}</button>}
        {plan.connecting && <button class="pill" disabled={busy} onClick={() => m.cancel()}>{t('Cancel')}</button>}
      </div>
      {!plan.connecting && <p class="muted">{t('Until you decide, this device keeps its game and does not write to the folder.')}</p>}
    </>;
  }

  // ---- running ----
  if (on) {
    const bad = s.state === 'error' || s.state === 'permission';
    return <>
      <h2>{t('Syncing is on')}</h2>
      <dl>
        <dt>{t('Folder')}</dt><dd>{m.meta.folder || s.folder}</dd>
        <dt>{t('Last synced')}</dt><dd>{when(s.last)}</dd>
        <dt>{t('Size')}</dt><dd>{info ? t('{size} in {n} files', { size: size(info.bytes), n: nf(info.files) }) : '\u2026'}</dd>
      </dl>
      {bad && <p class="err">{t(messageFor(s.code))}</p>}
      {s.state === 'syncing' && <Progress p={s.progress} />}
      {err && <p class="err">{err}</p>}
      <p class="muted">{t('Your game is written to the folder by itself a little while after it changes, and when you leave the app. Use a sync app of your choice to carry the folder to your other devices.')}</p>
      <div class="btns">
        {s.state === 'permission' && <button class="pill primary" onClick={() => run(async () => { await m.reconnect(); })}>{t('Allow the folder again')}</button>}
        <button class="pill primary" disabled={working || s.state === 'permission'} onClick={() => run(() => m.syncNow())}>{t('Sync now')}</button>
        <button class="pill" disabled={working} onClick={() => run(async () => { await m.stop(); })}>{t('Stop syncing')}</button>
      </div>
    </>;
  }

  // ---- off ----
  const pickerFor = kinds.includes('android') ? 'android' : kinds.includes('fsa') ? 'fsa' : null;
  return <>
    <h2>{t('Sync between devices')}</h2>
    <p>{t('Keep your game \u2013 pearls, submarines, encyclopedia, pictures and map \u2013 the same on all your devices. Choose a folder; a sync app you already use (Syncthing, Dropbox, Drive, Nextcloud and others) carries it between your devices. Nothing goes through a server of ours.')}</p>
    {pickerFor
      ? <div class="btns"><button class="pill primary" disabled={working} onClick={() => run(() => m.begin(pickerFor))}>{t('Choose folder')}</button></div>
      : <p class="muted">{t('This browser cannot pick a folder. You can still move your game with a backup file below.')}</p>}
    {err && <p class="err">{err}</p>}
    {!bridge && <hr />}
    {!bridge && <p class="muted">{t('Backup file: save your whole game as one file, and load it on another device.')}</p>}
    {busy && <Progress p={s.progress} />}
    {!bridge && <div class="btns">
      <button class="pill" disabled={working} onClick={() => run(async () => { const b = await m.exportZip(); saveBlobAs(b, 'drift-backup-' + new Date().toISOString().slice(0, 10) + '.zip'); setInfo({ saved: true }); })}>{t('Save a backup file')}</button>
      <button class="pill" disabled={working} onClick={() => run(async () => {
        const bytes = await pickZipFile(); if (!bytes) return;
        setInfo({ restore: await m.importZip(bytes) });
      })}>{t('Load a backup file')}</button>
    </div>}
    {info && info.saved && <p class="muted">{t('Saved. The file is in your downloads.')}</p>}
    {info && info.restore && <>
      <div class="cols"><Side title={t('This device')} s={mine || { pearls: 0, fleet: 0, pages: 0, pictures: 0, tiles: 0 }} /><Side title={t('Backup file')} at={info.restore.at} s={info.restore.summary} newer /></div>
      <div class="btns"><button class="pill primary" disabled={busy} onClick={() => run(() => info.restore.apply())}>{t('Replace this device\u2019s game with the file')}</button><button class="pill" onClick={() => setInfo(null)}>{t('Cancel')}</button></div>
    </>}
  </>;
}

let host = null, returnFocus = null;
function ensureHost() {
  if (host) return host;
  host = document.createElement('div'); host.id = 'syncDlg'; host.hidden = true; host.setAttribute('role', 'dialog'); host.setAttribute('aria-modal', 'true'); host.setAttribute('aria-label', t('Sync between devices'));
  host.innerHTML = '<div class="card"><button id="syncX" type="button"></button><div id="syncBody"></div></div>';
  document.body.appendChild(host);
  ib(host.querySelector('#syncX'), 'close', 'Close');
  host.querySelector('#syncX').addEventListener('click', closeSyncDialog);
  host.addEventListener('pointerdown', (e) => { if (e.target === host) closeSyncDialog(); });
  addEventListener('keydown', (e) => {
    if (host.hidden) return;
    if (e.code === 'Escape') { closeSyncDialog(); e.stopPropagation(); }
    else if (e.code === 'Tab') {   // keep Tab inside the dialog
      const f = [...host.querySelectorAll('button:not(:disabled),input')]; if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { f[f.length - 1].focus(); e.preventDefault(); } else if (!e.shiftKey && i === f.length - 1) { f[0].focus(); e.preventDefault(); }
    }
  }, true);
  return host;
}

export async function openSyncDialog() {
  const h = ensureHost(), m = await manager();
  returnFocus = document.activeElement;
  render(<Body m={m} close={closeSyncDialog} />, h.querySelector('#syncBody'));
  h.hidden = false;
  setTimeout(() => { const b = h.querySelector('.btns button:not(:disabled)') || h.querySelector('#syncX'); if (b) b.focus({ preventScroll: true }); }, 30);
}

export function closeSyncDialog() {
  if (!host || host.hidden) return;
  host.hidden = true; render(null, host.querySelector('#syncBody'));
  const go = document.getElementById('go');
  (go && !go.disabled && document.getElementById('intro') && !document.getElementById('intro').classList.contains('gone') ? go : returnFocus && returnFocus.focus ? returnFocus : null)?.focus({ preventScroll: true });
}
