/**
 * Record list of the Manta's jelly game: the five best games (stage reached; the field is still called `rounds`) with their date, kept in localStorage 'drift-dance'.
 * Read synchronously by the Records tab of the Commissions panel (the DanceRecords section registered at the bottom).
 */
import { t } from '../i18n.js';
import { bus } from '../bus.js';
import { Section } from '../ui/index.js';
import { recordSections, fmtDate } from './records-ui.jsx';

const KEY = 'drift-dance', KEEP = 5;

let list = [];   // [{ rounds, t (Date.now()) }] best first
try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(j)) list = j.filter((r) => r && Number.isFinite(r.rounds) && r.rounds > 0).slice(0, KEEP); } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} };

export const records = () => list.slice();
export const best = () => list[0] || null;
export const qualifies = (rounds) => rounds > 0 && (list.length < KEEP || rounds > list[list.length - 1].rounds);
/** "1 stage" / "{n} stages" */
export const fmtRounds = (n) => (n === 1 ? t('1 stage') : t('{n} stages', { n }));

/** Store a finished game. Returns { rank (1 = new best, 0 = not in the top five), prev (previous best, 0 when none) }. */
export function addRecord({ rounds, t: when }) {
  const prev = list.length ? list[0].rounds : 0;
  if (!qualifies(rounds)) return { rank: 0, prev };
  const rec = { rounds, t: when };
  list.push(rec); list.sort((a, b) => b.rounds - a.rounds || a.t - b.t);
  list.splice(KEEP); save();
  bus.emit('records', { game: 'dance' });
  return { rank: list.indexOf(rec) + 1, prev };
}

/** True once a game has been recorded (the Records tab keeps the section secret until then). */
export const hasRecords = () => list.length > 0;

/** Records-tab section: the personal best with its date, the other entries smaller below. */
function DanceRecords() {
  return (
    <Section title={t('Dance along')} class="dr-box">
      {list.map((r, i) => (
        <div key={r.t + ':' + i} class={i ? 'sm' : undefined}>
          <div>{i ? fmtRounds(r.rounds) : t('Personal best: {rounds}', { rounds: fmtRounds(r.rounds) })}</div>
          <div class="muted">{fmtDate(r.t)}</div>
        </div>
      ))}
    </Section>
  );
}
recordSections.register({ id: 'dance', order: 2, has: hasRecords, View: DanceRecords });
