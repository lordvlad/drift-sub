/**
 * Logbook tab of the Submarine panel (Preact): level, progress bar, stats and the level list of one sub. The data lives in logbook.js and the
 * log of the sub in use keeps counting while the panel is open, so the view re-reads it every ~3 s while mounted (and on a swap).
 */
import { useEffect, useReducer } from 'preact/hooks';
import { t, locale } from '../i18n.js';
import { addStyle } from '../ui.js';
import { useBus } from '../ui/index.js';
import { logbook, MAX_LEVEL } from './logbook.js';

addStyle(`.lb-bar{height:8px;border-radius:99px;background:#ffffff1a;overflow:hidden}.lb-bar i{display:block;height:100%;background:linear-gradient(90deg,#4fd1ff,#ffd21f);border-radius:99px;transition:width .6s}
.lb-stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px;margin-top:14px}.lb-stats div{display:flex;flex-direction:column;background:#ffffff0d;border-radius:12px;padding:8px 12px}.lb-stats b{font-weight:500;font-size:17px}
.lb-row{display:flex;gap:14px;align-items:center;padding:8px 12px;border-radius:12px;background:#ffffff08;margin-bottom:6px;opacity:.5}.lb-row.got{opacity:1;background:#ffd21f14}
.lb-row>b{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;border:1px solid #9fe3ff55;flex:none;font-weight:500;font-size:13px}.lb-row.got>b{background:#ffd21f;color:#06222f;border:0}`);

const nbsp = '\u00a0';
const fmtDist = (m) => m >= 1000 ? (m / 1000).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + nbsp + 'km' : Math.round(m).toLocaleString(locale()) + nbsp + 'm';
const fmtTime = (s) => { const m = Math.floor(s / 60); return m >= 60 ? `${Math.floor(m / 60)}${nbsp}h ${String(m % 60).padStart(2, '0')}${nbsp}min` : `${m}${nbsp}min`; };

export function LogbookView({ sub }) {
  const [, bump] = useReducer((n) => n + 1, 0);
  useBus('swap');
  useEffect(() => { const id = setInterval(bump, 3000); return () => clearInterval(id); }, []);
  const s = logbook.stats(sub), inf = logbook.info(sub);
  const cells = [
    [t('Distance travelled'), fmtDist(s.dist)], [t('Time submerged'), fmtTime(s.time)], [t('Deepest dive'), s.maxDepth.toFixed(0) + nbsp + 'm'], [t('Dives'), s.dives],
    [t('Dives below 30 m'), s.d30], [t('Dives below 60 m'), s.d60], [t('Dives below 90 m'), s.d90], [t('Snapshots taken'), s.shots],
  ];
  // leaps and islands appear once the sea has a top for this player (surfaced, or a leap / island already logged)
  if (s.leaps > 0 || s.isl.length > 0 || localStorage.getItem('drift-surfaced') === '1') cells.push([t('Leaps'), s.leaps], [t('Highest leap'), s.maxLeap.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + nbsp + 'm'], [t('Islands seen'), s.isl.length]);
  if (s.around) cells.push([t('Sailed around the world'), new Date(s.around).toLocaleDateString(locale())]);
  const levels = []; for (let l = 2; l <= MAX_LEVEL; l++) levels.push(l);
  return (
    <>
      <h3><span class="gold" style="text-transform:capitalize">{t('level {n}', { n: inf.level })}</span>{inf.level >= MAX_LEVEL ? ' \u00b7 ' + t('full logbook') : ''}</h3>
      <div class="lb-bar"><i style={{ width: (inf.frac * 100).toFixed(1) + '%' }} /></div>
      <div class="lb-stats">{cells.map(([k, v]) => <div key={k}><span class="muted">{k}</span><b>{v}</b></div>)}</div>
      <h3>{t('Levels')}</h3>
      <div class="lb-levels">
        {levels.map((l) => (
          <div key={l} class={'lb-row' + (inf.level >= l ? ' got' : '')}>
            <b>{l}</b>
            <span>{logbook.unlocksAt(sub, l).map((x) => <div key={x}>{x}</div>)}</span>
          </div>
        ))}
      </div>
      <p class="muted">{t('Each submarine keeps its own log. Levels come slowly with distance, depth, time at sea and snapshots; they never cost anything and only grant small handling refinements and paint.')}</p>
    </>
  );
}
