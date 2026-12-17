/**
 * Fauna tab of the Encyclopedia (Preact): grid of species cards and the species page (stars, next-star hint, 3D view at three stars).
 * The data (found pages, stars, pictures) lives in the Bestiary (src/bestiary.js); recording a snapshot emits bus 'encyclopedia', which re-renders
 * the open panel. faunaSection(bestiary) is the section view the Encyclopedia shell (src/encyclopedia.js) registers; same interface as viewOf().
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { BESTIARY } from './species.js';
import { SHEETS } from './bestiary-data.js';
import { addStyle } from './ui.js';
import { thirdStarHint } from './stars.js';
import { svg } from './icons.js';
import { wikiUrl, pageOf } from './encyclopedia/api.js';
import { PageImages, PageLinks, Paragraphs, FunFact, Chips, useEscape } from './encyclopedia/page-parts.jsx';
import { Viewer3D } from './encyclopedia/viewer-view.jsx';
import { Hints } from './encyclopedia/hints-view.jsx';
import { groupByClade } from './data/clades.js';
import { t, lang, locale, nameOf } from './i18n.js';
import { hasModel } from './models/registry.js';
import './models/registry-core.js';   // 3D-view models of the core species (the groups register their own)

addStyle(`.bstars{position:absolute;right:7px;top:5px;z-index:1;font-size:13px;letter-spacing:1px;color:#ffd21f;text-shadow:0 1px 4px #000}
.bstars i{font-style:normal;opacity:.4;color:#fff}
.bpstars{font-size:20px;letter-spacing:3px;color:#ffd21f;margin:2px 0 0}.bpstars i{font-style:normal;opacity:.3;color:#fff}
.bnext{font-size:13px;opacity:.7;margin:2px 0 10px}
.bclades{grid-column:1/-1;position:sticky;top:-4px;z-index:3;display:flex;gap:6px;margin:0 -16px;padding:4px 16px 8px;overflow-x:auto;overflow-y:hidden;background:#031420;scrollbar-width:none;touch-action:pan-x;-webkit-overflow-scrolling:touch}
.bclades::-webkit-scrollbar{display:none}
#bestiary .bclades button{flex:none;border-radius:999px !important;padding:3px 10px !important;font-size:12px;white-space:nowrap;display:inline-flex;align-items:baseline;gap:6px}
#bestiary .bclades button em{font-style:normal;font-size:11px;opacity:.65}
.bclade{scroll-margin-top:44px}
.bclade small{font-size:11px;opacity:.55;font-weight:400}
@media (max-width:560px){.bclades{margin:0 -12px;padding:4px 12px 8px}}`);

const STAR = '\u2605', STAR0 = '\u2606';
const no2 = (i) => String(i).padStart(2, '0');
const Stars = ({ n }) => <>{STAR.repeat(n)}{n < 3 ? <i>{STAR0.repeat(3 - n)}</i> : null}</>;

/** scroll the heading of a clade block to the top of the grid (under the chip bar) and focus its first card, so Tab continues through the block (main.js keeps Tab inside the panel by the tab order, so the heading itself cannot take the focus) */
function jump(e, id) {
  const head = e.currentTarget.closest('#bGrid').querySelector(`[data-clade="${id}"]`);
  if (!head) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  head.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
  const first = head.nextElementSibling;
  if (first) first.focus({ preventScroll: true });
}

/** the grid: a chip bar to jump between the clades, then one block per clade (heading with found / total, then its cards); a card keeps its page number */
function FaunaGrid({ bestiary, open }) {
  const blocks = groupByClade(BESTIARY), seen = (b) => b.items.filter(({ sp }) => bestiary.found[sp.id]).length;
  const out = [
    <nav class="bclades" key="chips" aria-label={t('Animal groups')}>
      {blocks.map((b) => <button key={b.clade.id} title={t(b.clade.name)} onClick={(e) => jump(e, b.clade.id)}>{t(b.clade.name)} <em>{seen(b)} / {b.items.length}</em></button>)}
    </nav>,
  ];
  for (const b of blocks) {
    out.push(<h3 class="bgroup bclade" key={'h:' + b.clade.id} data-clade={b.clade.id}>{t(b.clade.name)} {b.clade.sci ? <small>{t(b.clade.sci)}</small> : null} <em>{seen(b)} / {b.items.length}</em></h3>);
    for (const { sp: s, i } of b.items) {
      const f = bestiary.found[s.id], name = nameOf('fauna', s.id, s.name);
      out.push(
        <button key={s.id} class={'bcard' + (f ? '' : ' locked')} data-i={i} title={f ? t('{name} \u00b7 {n} of 3 stars', { name, n: f.stars }) : t('Page {n}: not yet photographed', { n: i + 1 })} onClick={() => open(i)}>
          <span class="bno">{no2(i + 1)}</span>
          {f ? <><span class="bstars" aria-label={t('{n} of 3 stars', { n: f.stars })}><Stars n={f.stars} /></span>{f.img ? <img alt="" src={f.img} /> : null}<span class="bname">{name}</span></> : <span class="bq">?</span>}
        </button>,
      );
    }
  }
  return <>{out}</>;
}

/** the 3D model of a 3-star page, shown right away; its (x) folds it into a "View in 3D" button (Esc folds it only after the player reopened it) */
function Model3D({ id, name }) {
  const [open, setOpen] = useState(true), [reopened, setReopened] = useState(false), host = useRef();
  useEscape(open && reopened, () => setOpen(false));
  useEffect(() => { if (open && reopened) host.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [open, reopened]);
  return (
    <>
      {open ? null : (
        <button class="b3btn" onClick={() => { setOpen(true); setReopened(true); }}>
          <span class="ib" dangerouslySetInnerHTML={{ __html: svg('cube', 20) }} />{t('View in 3D')}
        </button>
      )}
      <div id="b3Host" ref={host}>
        {open ? <Viewer3D key={id} id={id} name={name} onClose={() => setOpen(false)} /> : null}
      </div>
    </>
  );
}

function FaunaPage({ bestiary, i }) {
  const s = BESTIARY[i], f = bestiary.found[s.id], sh = SHEETS[s.id] || {}, no = no2(i + 1), p = pageOf('fauna', s.id, { name: s.name, sci: sh.sci }, sh);
  if (!f) {
    return (
      <div class="blocked"><div class="bq big">?</div><h2>{t('Page {no} — undiscovered', { no })}</h2>
        <p>{t('Photograph this animal with the viewfinder to unlock its page.')}</p>
        <Hints kind="fauna" entry={s} page={p} /></div>
    );
  }
  const links = [['Wikipedia', wikiUrl(sh.wiki || s.name), true], ['iNaturalist', 'https://www.inaturalist.org/taxa/search?q=' + encodeURIComponent(sh.sci ? sh.sci.split(' /')[0].split(' and')[0] : s.name)]];
  if (s.habitat) links.push(['FishBase', 'https://www.fishbase.se/search.php?lang=' + (lang() === 'de' ? 'German' : 'English') + '&what=species&q=' + encodeURIComponent(sh.sci?.split(' ').slice(0, 2).join(' ') || s.name)]);
  const hint3 = thirdStarHint(s), model = hasModel(s.id);
  const next = f.stars >= 3 ? t('Every star earned.') : f.stars === 1 ? t('Next star: a closer, sharper portrait?') : hint3 === 'something special?' ? t('Next star: something special?') : t('Next star: something special? ({hint})', { hint: t(hint3) });
  const stars = t('{n} of 3 stars', { n: f.stars });
  return (
    <>
      <h2>{p.name}</h2><div class="bsci">{p.sci}</div>
      <div class="bpstars" aria-label={stars}><Stars n={f.stars} /></div>
      <div class="bnext">{next}</div>
      <div class="bfacts">
        <span>{s.zone ? t(s.zone) : t('Depth {a}–{b} m', { a: s.min, b: s.max })}</span>{s.rare ? <span>{t('Rare')}</span> : null}
        <Chips facts={p.facts} />
        <span>{t('First photographed {date}', { date: new Date(f.t).toLocaleDateString(locale()) })}</span>
      </div>
      {model ? (f.stars >= 3 ? <Model3D id={s.id} name={p.name} />
        : <div class="b3lock"><span style="display:flex" dangerouslySetInnerHTML={{ __html: svg('lock', 18) }} />{t('Earn 3 stars to inspect it in 3D')}</div>) : null}
      <PageImages img={f.img} wiki={sh.wiki || s.name} name={p.name} />
      <Paragraphs text={p.text} />
      <FunFact fun={p.fun} />
      <PageLinks links={links} />
    </>
  );
}

/** the section view of the Fauna tab (see viewOf in encyclopedia/section-view.jsx) */
export function faunaSection(bestiary) {
  return {
    id: 'fauna', order: -1,
    get title() { return t('Fauna'); },
    get size() { return BESTIARY.length; },
    get count() { return bestiary.count; },
    summary: () => bestiary.summary(),
    pageLabel: (i) => t('No. {n} / {total}', { n: no2(i + 1), total: BESTIARY.length }),
    Grid: ({ open }) => <FaunaGrid bestiary={bestiary} open={open} />,
    Page: ({ i }) => <FaunaPage bestiary={bestiary} i={i} />,
  };
}
