/**
 * Record list of the Manta's jelly game: the five longest rounds with their date, kept in localStorage 'drift-dance'.
 * Read synchronously by the Records tab of the Commissions panel (renderRecords).
 */
import { t, locale } from '../i18n.js';
import { addStyle } from '../ui.js';

const KEY = 'drift-dance', KEEP = 5;

let list = [];   // [{ rounds, t (Date.now()) }] best first
try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(j)) list = j.filter((r) => r && Number.isFinite(r.rounds) && r.rounds > 0).slice(0, KEEP); } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} };

export const records = () => list.slice();
export const best = () => list[0] || null;
export const qualifies = (rounds) => rounds > 0 && (list.length < KEEP || rounds > list[list.length - 1].rounds);
/** "1 round" / "{n} rounds" */
export const fmtRounds = (n) => (n === 1 ? t('1 round') : t('{n} rounds', { n }));

/** Store a finished game. Returns { rank (1 = new best, 0 = not in the top five), prev (previous best, 0 when none) }. */
export function addRecord({ rounds, t: when }) {
  const prev = list.length ? list[0].rounds : 0;
  if (!qualifies(rounds)) return { rank: 0, prev };
  const rec = { rounds, t: when };
  list.push(rec); list.sort((a, b) => b.rounds - a.rounds || a.t - b.t);
  list.splice(KEEP); save();
  return { rank: list.indexOf(rec) + 1, prev };
}

/** True once a game has been recorded (the Records tab keeps the section secret until then). */
export const hasRecords = () => list.length > 0;

/** Records-tab section: heading, the personal best with its date, the other entries smaller below. Nothing when there are none. */
let styled = false;
export function renderRecords(body) {
  if (!list.length) return;
  if (!styled) { styled = true; addStyle('.dr-box{margin-top:8px;display:flex;flex-direction:column;gap:4px;opacity:.85}.dr-box .sm{opacity:.7;font-size:12px}'); }
  const h = document.createElement('h3'); h.textContent = t('Dance along'); body.appendChild(h);
  const box = document.createElement('div'); box.className = 'dr-box';
  const fmtDate = (ms) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
  list.forEach((r, i) => {
    const row = document.createElement('div'); if (i) row.className = 'sm';
    const a = document.createElement('div'); a.textContent = i ? fmtRounds(r.rounds) : t('Personal best: {rounds}', { rounds: fmtRounds(r.rounds) });
    const b = document.createElement('div'); b.className = 'muted'; b.textContent = fmtDate(r.t);
    row.append(a, b); box.appendChild(row);
  });
  body.appendChild(box);
}
