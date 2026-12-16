/**
 * Registered encyclopedia sections (Flora, Wrecks, Terrain, ...; registerSection in api.js) drawn with the generic grid and page layout.
 * viewOf(sec) gives every section the same view interface the Encyclopedia shell (src/encyclopedia.js) uses:
 *   { id, title, size, count, summary(), pageLabel(i), Grid({ open }), Page({ i }) }
 * Fauna (src/bestiary-view.jsx) supplies such a view itself; a registry item that already has `Page` is used as it is.
 * Entries with a `group` (Terrain) get a heading above the first card of each group; page numbers run over all entries.
 */
import { t, locale, nameOf } from '../i18n.js';
import { addStyle } from '../ui.js';
import { enc, wikiUrl, pageOf } from './api.js';
import { PageImages, PageLinks, Paragraphs, FunFact, Chips } from './page-parts.jsx';
import { Hints } from './hints-view.jsx';

addStyle(`.bgroup{grid-column:1/-1;margin:12px 0 0;font-size:15px;font-weight:500;opacity:.85;display:flex;align-items:baseline;gap:8px}.bgroup:first-child{margin-top:0}.bgroup em{font-style:normal;font-size:11px;opacity:.65}`);

const no2 = (i) => String(i).padStart(2, '0');

function EntryGrid({ def, open }) {
  const out = []; let group;
  def.entries.forEach((e, i) => {
    if (e.group && e.group !== group) {
      group = e.group;
      const all = def.entries.filter((o) => o.group === group);
      out.push(<h3 class="bgroup" key={'g:' + group}>{t(group)} <em>{all.filter((o) => enc.found(def.id, o.id)).length} / {all.length}</em></h3>);
    }
    const f = enc.get(def.id, e.id), name = nameOf(def.id, e.id, e.name);
    out.push(
      <button key={e.id} class={'bcard' + (f ? '' : ' locked')} data-i={i} title={f ? name : t('Page {n}: not yet found', { n: i + 1 })} onClick={() => open(i)}>
        <span class="bno">{no2(i + 1)}</span>
        {f ? <>{f.img ? <img alt="" src={f.img} /> : null}<span class="bname">{name}</span></> : <span class="bq">?</span>}
      </button>,
    );
  });
  return <>{out}</>;
}

function EntryPage({ def, i }) {
  const e = def.entries[i], f = enc.get(def.id, e.id), sh = e.sheet || {}, no = no2(i + 1), p = pageOf(def.id, e.id, e, sh);
  if (!f) {
    return (
      <div class="blocked"><div class="bq big">?</div><h2>{t('Page {no} — undiscovered', { no })}</h2>
        <p>{t(def.unlockText || 'Photograph this with the viewfinder to unlock its page.')}</p>{p.hint ? <p class="bhint">{p.hint}</p> : null}
        <Hints kind={def.id} entry={e} page={p} /></div>
    );
  }
  const hasDepth = Array.isArray(e.depth);
  const facts = p.facts.filter(([k]) => !(hasDepth && (k === 'Depth' || k === t('Depth'))));
  const links = [...(sh.wiki ? [['Wikipedia', wikiUrl(sh.wiki), true]] : []), ...(sh.links || [])];
  return (
    <>
      <h2>{p.name}</h2><div class="bsci">{p.sci}</div>
      <div class="bfacts">
        {hasDepth ? <span>{t('Depth {a}–{b} m', { a: e.depth[0], b: e.depth[1] })}</span> : null}
        <Chips facts={facts} />
        <span>{t('First photographed {date}', { date: new Date(f.t).toLocaleDateString(locale()) })}</span>
      </div>
      <PageImages img={f.img} wiki={sh.wiki} name={p.name} />
      <Paragraphs text={p.text} />
      <FunFact fun={p.fun} />
      {links.length ? <PageLinks links={links} /> : null}
    </>
  );
}

const cache = new WeakMap();
/** the shell's view of a registry item */
export function viewOf(sec) {
  if (sec.Page) return sec;
  let v = cache.get(sec);
  if (!v) {
    v = {
      id: sec.id,
      get title() { return t(sec.title); },
      get size() { return sec.entries.length; },
      get count() { return enc.count(sec.id); },
      summary() { return t('{n} / {total} discovered', { n: this.count, total: this.size }); },
      pageLabel(i) { return t('No. {n} / {total}', { n: no2(i + 1), total: this.size }); },
      Grid: ({ open }) => <EntryGrid def={sec} open={open} />,
      Page: ({ i }) => <EntryPage def={sec} i={i} />,
    };
    cache.set(sec, v);
  }
  return v;
}
