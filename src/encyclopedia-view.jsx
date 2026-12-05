/**
 * The Encyclopedia panel (Preact): section tabs, the grid of cards of the chosen section, and the page view over it (previous / next, back).
 * Mounted into #bestiary by Encyclopedia.open() (src/encyclopedia.js), unmounted on close. Sections come from the registry in
 * encyclopedia/api.js (useRegistry) and are drawn through the view interface of encyclopedia/section-view.jsx; unlocks, new stars and new sections
 * (bus 'encyclopedia') re-render it in place, so the open grid / page, scroll position and focus stay.
 * Keys while open: Esc (3D view, then page, then panel), <- / -> turn pages, PageUp / PageDown and 1-9 switch tabs.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from './i18n.js';
import { IconButton, useBus, useRegistry } from './ui/index.js';
import { sections } from './encyclopedia/api.js';
import { viewOf } from './encyclopedia/section-view.jsx';
import { EscContext } from './encyclopedia/page-parts.jsx';

let lastTab = 'fauna';   // the open tab is remembered between visits (the page is not)

export function EncyclopediaPanel({ close }) {
  useBus('encyclopedia');
  const views = useRegistry(sections).map(viewOf);
  const [tabId, setTabId] = useState(lastTab), [page, setPage] = useState(-1);
  const tab = Math.max(0, views.findIndex((v) => v.id === tabId)), view = views[tab];
  const grid = useRef(), tabs = useRef(), saved = useRef(0), focusCard = useRef(-1), esc = useRef(new Set()).current;

  const setTab = (i) => { if (i === tab && page < 0) return; saved.current = 0; lastTab = views[i].id; setTabId(lastTab); setPage(-1); };
  const show = (i) => { if (page < 0 && grid.current) saved.current = grid.current.scrollTop; setPage(i); };
  const toGrid = () => { focusCard.current = page; setPage(-1); };
  const turn = (d) => show((page + d + view.size) % view.size);

  // grid: back to the top on a tab change, back to where it was after a page; the card of the page just left gets the focus back
  useLayoutEffect(() => {
    if (page >= 0 || !grid.current) return;
    grid.current.scrollTop = saved.current;
    if (focusCard.current >= 0) { const c = grid.current.querySelector(`[data-i="${focusCard.current}"]`); focusCard.current = -1; c && c.focus({ preventScroll: true }); }
  }, [tabId, page < 0]);
  useEffect(() => { const on = tabs.current && tabs.current.querySelector('.on'); on && on.scrollIntoView && on.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [tabId]);
  const body = useRef(); useLayoutEffect(() => { if (body.current) body.current.scrollTop = 0; }, [tabId, page]);

  const S = useRef(); S.current = { tab, page, views, view, setTab, toGrid, turn, close };
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const { tab: ti, page: pg, views: vs, setTab: set, toGrid: back, turn: go, close: quit } = S.current;
      if (e.code === 'Escape') { let used = false; for (const h of [...esc].reverse()) { if (h()) { used = true; break; } } if (!used) pg >= 0 ? back() : quit(); }
      else if (pg >= 0 && e.code === 'ArrowLeft') go(-1);
      else if (pg >= 0 && e.code === 'ArrowRight') go(1);
      else if (e.code === 'PageDown' || e.code === 'PageUp') { e.preventDefault(); set((ti + (e.code === 'PageUp' ? -1 : 1) + vs.length) % vs.length); }
      else if (/^(Digit|Numpad)[1-9]$/.test(e.code) && +e.code.slice(-1) <= vs.length) set(+e.code.slice(-1) - 1);
      else return;
      e.stopPropagation(); e.preventDefault();
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, []);

  const Grid = view.Grid, Page = view.Page, open = page >= 0;
  return (
    <EscContext.Provider value={esc}>
      <div class="bbar"><b>{t('Encyclopedia')}</b><span id="bCount">{view.summary()}</span><span class="sp" /><IconButton id="bClose" icon="close" label="Close encyclopedia" keyHint="Esc" onClick={close} /></div>
      <nav id="bTabs" role="tablist" aria-label={t('Encyclopedia sections')} hidden={views.length < 2 || open} ref={tabs}>
        {views.map((v, i) => (
          <button key={v.id} role="tab" aria-selected={i === tab} class={i === tab ? 'on' : ''} title={`${v.title} (${i + 1})`} data-key={i < 9 ? String(i + 1) : undefined} onClick={() => setTab(i)}>
            {v.title} <em>{v.count} / {v.size}</em>
          </button>
        ))}
      </nav>
      <div id="bGrid" ref={grid} style={open ? 'display:none' : undefined}><Grid open={show} /></div>
      {open ? (
        <div id="bPage">
          <div class="bbar">
            <IconButton id="bBack" icon="close" label="All pages" keyHint="Esc" onClick={toGrid} />
            <span id="bNum">{view.pageLabel(page)}</span><span class="sp" />
            <IconButton id="bPrev" icon="chevL" label="Previous page" keyHint="←" onClick={() => turn(-1)} />
            <IconButton id="bNext" icon="chevR" label="Next page" keyHint="→" onClick={() => turn(1)} />
          </div>
          <article id="bBody" ref={body}><Page key={view.id + ':' + page} i={page} /></article>
        </div>
      ) : null}
    </EscContext.Provider>
  );
}
