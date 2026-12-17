/**
 * Body of the Submarine panel (Preact). Two tab tiers: one tab per submarine (the active one carries a dot, unowned ones are dimmed) and, for
 * an owned sub, Logbook | Equipment | Skins. An unowned sub only shows its purchase page. Local state (the chosen sub / tab) starts fresh on
 * every open (Equipment of the active sub, the former shop); the data lives in game.fleet / game.wallet, the bus events 'fleet' (any fleet
 * change: items, subs, switch, repair lock), 'swap' and 'wallet' (pearls) re-render it. `game` is the game object (see submarine.js).
 */
import { Fragment } from 'preact';
import { useState, useLayoutEffect, useRef } from 'preact/hooks';
import { t, locale } from '../i18n.js';
import { useBus, usePanel, IconButton } from '../ui/index.js';
import { SUBS, SUB_IDS, ITEMS, ITEM, GROUPS, PRICE_MULT, hullBonus } from '../fleet.js';
import { LogbookView } from './logbook-view.jsx';
import { SkinsView } from './wardrobe-view.jsx';
import { SubPreview } from './sub-preview-view.jsx';
import { Legend } from './equipment-legend-view.jsx';

const fmt = (n) => n.toLocaleString(locale());
const TABS = [['logbook', 'Logbook'], ['equipment', 'Equipment'], ['skins', 'Skins']];
const EVENTS = ['fleet', 'swap', 'wallet'];

function statsLine(game, id) {
  const es = game.fleet.stats(id);
  return t('max depth {depth} m · damage taken ×{dmg} · thrust ×{thrust} · turning ×{turn}', { depth: es.maxDepth, dmg: fmt(es.fragility), thrust: fmt(Math.round(es.thrust * 100) / 100), turn: fmt(es.turn) });
}

/** the pearls count next to the panel title (mounted into the panel bar, see submarine.js) */
export function Pearls({ game }) {
  useBus(EVENTS);
  return <>{t('◎ {n} pearls', { n: fmt(game.wallet.n) })}</>;
}

function Row({ title, text, state, right }) {
  return (
    <div class="srow">
      <div class="smain"><b>{title}</b><span>{text}</span>{state ? <em>{state}</em> : null}</div>
      {right}
    </div>
  );
}

/** one shop item of the Equipment tab */
function Item({ game, sub, it, onInfo }) {
  const { fleet, wallet } = game, name = SUBS[sub].name;
  const owned = !it.consumable && fleet.has(it.id, sub), why = fleet.itemBlock(it.id, wallet, sub), price = fleet.priceOf(it.id, sub);
  let state = '', right;
  if (owned) right = <button class="sbtn owned" disabled>{t('Owned ✓')}</button>;
  else {
    if (why.startsWith('needs')) state = t('Requires {item}', { item: t(ITEM[it.requires].name) });
    else if (why === 'undamaged') state = t('Hull is undamaged');
    else if (why === 'locked') state = t('Locked during the canyon run');
    else if (it.id === 'repair') state = t('Hull damage {n}%', { n: Math.round(fleet.damageOf(sub) * 100) });
    if (it.id !== 'repair') { const other = fleet.fittedElsewhere(it.id, sub); if (other) state = (state ? state + ' · ' : '') + t('Half price: already fitted to {sub}', { sub: SUBS[other].name }); }
    const buy = () => {
      const r = fleet.buyItem(it.id, wallet, sub), here = sub === fleet.active;
      if (r.ok) game.toast(it.consumable
        ? (here ? t('Hull repaired · ◎ {price}', { price: fmt(r.price) }) : t('Hull of {sub} repaired · ◎ {price}', { sub: name, price: fmt(r.price) }))
        : (here ? t('{item} fitted · ◎ {price}', { item: t(it.name), price: fmt(r.price) }) : t('{item} fitted on {sub} · ◎ {price}', { item: t(it.name), sub: name, price: fmt(r.price) })));
    };
    right = <button class="sbtn buy" disabled={!!why} onClick={buy}>{`◎ ${fmt(price)}`}</button>;
  }
  if (onInfo) right = <span class="sright"><IconButton icon="info" label="What the colours mean" onClick={(e) => onInfo(e.currentTarget)} />{right}</span>;
  return <Row title={t(it.name)} text={t(it.effect, { n: it.id === 'hull2' ? hullBonus(sub)[1] : hullBonus(sub)[0] })} state={state || (owned && it.shared ? t('Applies to all submarines') : '')} right={right} />;
}

/** the Equipment tab of one sub (album and gallery extensions are bought in the album itself, see src/extension-tile.jsx) */
function Equipment({ game, sub }) {
  const name = SUBS[sub].name, mult = PRICE_MULT[sub] || 1, panel = usePanel();
  const [legend, setLegend] = useState(false), from = useRef(), open = useRef(false);
  open.current = legend;
  const close = () => { setLegend(false); if (from.current && from.current.isConnected) from.current.focus(); };
  // Esc closes the pop-out first, the panel only when none is open
  useLayoutEffect(() => { panel.back = () => { if (!open.current) return false; close(); return true; }; return () => { panel.back = null; }; }, []);
  return (
    <>
      <p class="snote">{t('Upgrades are fitted to this submarine only; they do not move to another sub.') + (mult !== 1 ? ' ' + t('Equipment on the {sub} costs ×{mult} (the repair kit costs the same everywhere).', { sub: name, mult: fmt(mult) }) : '') + ' ' + t('An upgrade already fitted to another sub costs half.')}</p>
      {GROUPS.filter((g) => g !== 'Album').map((group) => (
        <Fragment key={group}>
          <h3 class="sgroup">{t(group)}</h3>
          {ITEMS.filter((i) => i.group === group).map((it) => <Item key={it.id} game={game} sub={sub} it={it} onInfo={it.id === 'sonar' || it.id === 'hydro' ? (el) => { from.current = el; setLegend(true); } : null} />)}
        </Fragment>
      ))}
      {legend ? <Legend onClose={close} /> : null}
    </>
  );
}

/** purchase page of an unowned sub */
function Purchase({ game, id }) {
  const { fleet, wallet } = game, s = SUBS[id], why = fleet.subBlock(id, wallet);
  const buy = () => {
    const r = fleet.buySub(id, wallet);
    if (r.ok) game.toast(t('{sub} bought · ◎ {price}', { sub: s.name, price: fmt(s.price) }));
  };
  return (
    <>
      <SubPreview type={id} class="sp-pv" />
      <h2 class="sp-name">{s.name}</h2>
      <p class="sp-desc">{t(s.desc)}</p>
      <p class="sp-stats">{statsLine(game, id)}</p>
      <p class="snote">{t('Submarines are very expensive. Each keeps its own upgrades and its own hull damage.')}</p>
      <div class="sp-buy">
        <button class="sbtn buy big" disabled={!!why} onClick={buy}>{`◎ ${fmt(s.price)}`}</button>
        {why === 'pearls' ? <span class="muted">{t('{n} more pearls needed', { n: fmt(s.price - wallet.n) })}</span> : null}
      </div>
    </>
  );
}

/** centre the selected tab in its horizontally scrolling row */
const centreOn = (row) => { const on = row && row.querySelector('.on'); if (on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2; };

export function SubmarinePanel({ game }) {
  const panel = usePanel(), { fleet } = game;
  const [sub, setSub] = useState(fleet.active), [tab, setTab] = useState('equipment');
  const nav = useRef(), tier1 = useRef(), tier2 = useRef();
  useBus(EVENTS);
  const cur = SUBS[sub] ? sub : fleet.active, owns = fleet.owns(cur), page = owns ? tab : 'equipment';

  // a new sub / tab starts at the top, the tab rows scroll the selection into view
  useLayoutEffect(() => { panel.body.scrollTop = 0; centreOn(tier1.current); centreOn(tier2.current); }, [cur, page]);
  // the Skins preview is sticky below the tab bar: publish its height
  useLayoutEffect(() => { panel.body.style.setProperty('--sp-tabs-h', nav.current.offsetHeight + 'px'); });

  const pick = (id) => { setSub(id); if (!fleet.owns(id)) setTab('equipment'); };
  const here = cur === fleet.active;
  return (
    <>
      <div class="sp-nav" ref={nav}>
        <div class="sp-row sp-subs" role="tablist" ref={tier1}>
          {SUB_IDS.map((id) => (
            <button key={id} class={'sp-tab' + (id === cur ? ' on' : '') + (fleet.owns(id) ? '' : ' dim')} role="tab" aria-selected={id === cur} title={id === fleet.active ? t('Active') : undefined} onClick={() => pick(id)}>
              {id === fleet.active ? <i class="sp-dot" /> : null}{SUBS[id].name}
            </button>
          ))}
        </div>
        {owns ? (
          <div class="sp-row sp-pages" role="tablist" ref={tier2}>
            {TABS.map(([id, label]) => (
              <button key={id} class={'sp-tab sm' + (id === page ? ' on' : '')} role="tab" aria-selected={id === page} onClick={() => setTab(id)}>{t(label)}</button>
            ))}
          </div>
        ) : null}
      </div>
      <div class="sp-page">
        {owns ? (
          <>
            <div class="sp-head">
              <div class="sp-info"><h2 class="sp-name">{SUBS[cur].name}</h2><div class="sp-stats">{statsLine(game, cur)}</div></div>
              {here ? <button class="sbtn owned" disabled>{t('Active')}</button> : <button class="sbtn buy" onClick={() => game.swapSub(cur)}>{t('Take out this submarine')}</button>}
            </div>
            <div class="sp-content">
              {page === 'logbook' ? <LogbookView sub={cur} /> : page === 'skins' ? <SkinsView sub={cur} /> : <Equipment game={game} sub={cur} />}
            </div>
          </>
        ) : <Purchase game={game} id={cur} />}
      </div>
    </>
  );
}
