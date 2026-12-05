/**
 * Shared pieces of the Records tab of the Commissions panel. Each hidden game (canyon-records.jsx, pursuit-records.jsx, dance-records.jsx)
 * registers its section here when its feature loads: `recordSections.register({ id, order, has(), View })`. The tab lists the sections
 * whose `has()` is true (a game stays secret until it has a record) and says "Nothing here yet" when there are none.
 */
import { locale } from '../i18n.js';
import { addStyle } from '../ui.js';
import { createRegistry, useAsync } from '../ui/index.js';

export const recordSections = createRegistry();

addStyle(`.pr-box{margin-top:8px;display:flex;flex-direction:column;gap:6px;opacity:.85}.pr-box.cn{margin-top:16px}.pr-row{display:flex;align-items:center;gap:12px}
.pr-row img{width:96px;aspect-ratio:16/10;object-fit:cover;border-radius:8px;background:#041a28;flex:none}.pr-row.sm img{width:52px;border-radius:6px}.pr-row.sm{opacity:.7;font-size:12px}
.dr-box{margin-top:8px;display:flex;flex-direction:column;gap:4px;opacity:.85}.dr-box .sm{opacity:.7;font-size:12px}`);

export const fmtDate = (ms) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

/** A record with its picture (`image()` resolves to an object URL or ''; the <img> stays hidden until there is one). Give it a `key` of the record id. */
export function PictureRow({ small, image, title, meta }) {
  const url = useAsync(image, []);
  return (
    <div class={'pr-row' + (small ? ' sm' : '')}>
      <img alt="" hidden={!url} src={url || undefined} />
      <div><div>{title}</div><div class="muted">{meta}</div></div>
    </div>
  );
}
