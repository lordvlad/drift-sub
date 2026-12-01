/**
 * Submarine panel: the one top-bar button (submarine icon) that replaces the old shop, swap, logbook and wardrobe buttons.
 * Two tab tiers: one tab per submarine (the active one carries a dot, unowned ones are dimmed) and, for an owned sub, Logbook | Equipment | Skins.
 * An unowned sub only shows its purchase page. Every owned sub page has a "Take out this submarine" action (main.js swapSub keeps position,
 * heading and speed; same depth-safety rule as the old swap button). Opening the panel starts on the active sub's Equipment tab (the former shop);
 * while it stays open the chosen sub / tab is remembered across refreshes. Tab content: Equipment here (any owned sub can be fitted),
 * Logbook in features/logbook.js (renderLogbook), Skins in features/wardrobe.js (renderSkins, with a live 3D preview).
 */
import { t, locale } from '../i18n.js';
import { addPanel, addTool, addStyle, registerIcons } from '../ui.js';
import { SUBS, SUB_IDS, ITEMS, ITEM, GROUPS, PRICE_MULT, hullBonus } from '../fleet.js';
import { logbook } from './logbook.js';
import { wardrobe } from './wardrobe.js';
import { createSubPreview } from './sub-preview.js';

// side view, nose to the right: hull, conning tower with periscope, three portholes, propeller
registerIcons({ submarine: 'M6 12.5h11a3.5 3.5 0 0 1 0 7H6a3.5 3.5 0 0 1 0-7z M9 12.5V10a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1v2.5 M12 9V5h3.5 M9 16h.01 M12 16h.01 M15 16h.01 M21 14.2v3.6 M21 16h1.5' });

const fmt = (n) => n.toLocaleString(locale());
const TABS = [['logbook', 'Logbook'], ['equipment', 'Equipment'], ['skins', 'Skins']];

let game, panel, coins, view = { sub: 'lemon', tab: 'equipment' }, shownKey = '', buyPrev = null, lastPearls = -1, tick = 0;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const dropBuyPreview = () => { if (buyPrev) { buyPrev.api.dispose(); buyPrev = null; } };

function btn(label, cls, disabled, onClick) {
  const b = el('button', cls, label); b.disabled = !!disabled;
  if (!disabled && onClick) b.addEventListener('click', onClick);
  return b;
}
function row(title, text, state, right) {
  const r = el('div', 'srow'), m = el('div', 'smain');
  m.appendChild(el('b', null, title)); m.appendChild(el('span', null, text));
  if (state) m.appendChild(el('em', null, state));
  r.append(m, right); return r;
}
function statsLine(id) {
  const es = game.fleet.stats(id);
  return t('max depth {depth} m · damage taken ×{dmg} · thrust ×{thrust} · turning ×{turn}', { depth: es.maxDepth, dmg: fmt(es.fragility), thrust: fmt(Math.round(es.thrust * 100) / 100), turn: fmt(es.turn) });
}

// ---------- Equipment tab ----------
/** the Equipment tab of one sub, or (shared = true) the common Album / Gallery extensions that belong to the whole profile */
function renderEquipment(host, sub, shared = false) {
  const { fleet, wallet } = game, name = SUBS[sub].name, mult = PRICE_MULT[sub] || 1;
  const note = el('p', 'snote', t('Upgrades are fitted to this submarine only; they do not move to another sub.') + (mult !== 1 ? ' ' + t('Everything on the {sub} costs ×{mult} (consumables too).', { sub: name, mult: fmt(mult) }) : ''));
  if (shared) host.appendChild(el('p', 'snote', t('Album and gallery extensions belong to the whole profile: they apply to every submarine, at one price.'))); else host.appendChild(note);
  for (const group of GROUPS.filter((g) => (g === 'Album') === shared)) {
    if (!shared) host.appendChild(el('h3', 'sgroup', t(group)));
    for (const it of ITEMS.filter((i) => i.group === group)) {
      const owned = !it.consumable && fleet.has(it.id, sub), why = fleet.itemBlock(it.id, wallet, sub), price = fleet.priceOf(it.id, sub);
      let state = '', b;
      if (owned) b = btn(t('Owned ✓'), 'sbtn owned', true);
      else {
        if (why.startsWith('needs')) state = t('Requires {item}', { item: t(ITEM[it.requires].name) });
        else if (why === 'undamaged') state = t('Hull is undamaged');
        else if (it.id === 'repair') state = t('Hull damage {n}%', { n: Math.round(fleet.damageOf(sub) * 100) });
        b = btn(`◎ ${fmt(price)}`, 'sbtn buy', !!why, () => {
          const r = fleet.buyItem(it.id, wallet, sub), here = shared || sub === fleet.active;
          if (r.ok) game.toast(it.consumable
            ? (here ? t('Hull repaired · ◎ {price}', { price: fmt(r.price) }) : t('Hull of {sub} repaired · ◎ {price}', { sub: name, price: fmt(r.price) }))
            : (here ? t('{item} fitted · ◎ {price}', { item: t(it.name), price: fmt(r.price) }) : t('{item} fitted on {sub} · ◎ {price}', { item: t(it.name), sub: name, price: fmt(r.price) })));
          render();
        });
      }
      host.appendChild(row(t(it.name), t(it.effect, { n: it.id === 'hull2' ? hullBonus(sub)[1] : hullBonus(sub)[0] }), state || (owned && it.shared ? t('Applies to all submarines') : ''), b));
    }
  }
}

// ---------- purchase page of an unowned sub ----------
function renderPurchase(host, id) {
  const { fleet, wallet } = game, s = SUBS[id];
  if (buyPrev && buyPrev.sub !== id) dropBuyPreview();
  if (!buyPrev) buyPrev = { sub: id, api: createSubPreview(id) };
  const pv = el('div', 'sp-pv'); pv.appendChild(buyPrev.api.el); host.appendChild(pv);
  host.appendChild(el('h2', 'sp-name', s.name));
  host.appendChild(el('p', 'sp-desc', t(s.desc)));
  host.appendChild(el('p', 'sp-stats', statsLine(id)));
  host.appendChild(el('p', 'snote', t('Submarines are very expensive. Each keeps its own upgrades and its own hull damage.')));
  const why = fleet.subBlock(id, wallet), bar = el('div', 'sp-buy');
  bar.appendChild(btn(`◎ ${fmt(s.price)}`, 'sbtn buy big', !!why, () => {
    const r = fleet.buySub(id, wallet);
    if (r.ok) game.toast(t('{sub} bought · ◎ {price}', { sub: s.name, price: fmt(s.price) }));
    render();
  }));
  if (why === 'pearls') bar.appendChild(el('span', 'muted', t('{n} more pearls needed', { n: fmt(s.price - wallet.n) })));
  host.appendChild(bar);
}

// ---------- panel ----------
function scrollToSelected(rowEl) {
  const on = rowEl.querySelector('.on'); if (on) rowEl.scrollLeft = on.offsetLeft - (rowEl.clientWidth - on.offsetWidth) / 2;
}

function render() {
  if (!game || !panel.isOpen) return;
  const { fleet, wallet } = game, body = panel.body;
  const isAlbum = view.sub === 'album';   // the common Album / Gallery extensions, one tab next to the subs
  if (!SUBS[view.sub] && !isAlbum) view.sub = fleet.active;
  const owns = !isAlbum && fleet.owns(view.sub);
  if (!owns) view.tab = 'equipment';
  const key = view.sub + ':' + view.tab, scroll = key === shownKey ? body.scrollTop : 0; shownKey = key;
  lastPearls = wallet.n; coins.textContent = t('◎ {n} pearls', { n: fmt(wallet.n) });
  if (!(owns && view.tab === 'skins')) wardrobe.disposePreview();
  if (owns || isAlbum) dropBuyPreview();
  body.textContent = '';

  const nav = el('div', 'sp-nav'), tier1 = el('div', 'sp-row sp-subs');
  for (const id of SUB_IDS) {
    const own = fleet.owns(id), b = el('button', 'sp-tab' + (id === view.sub ? ' on' : '') + (own ? '' : ' dim'));
    b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', id === view.sub);
    if (id === fleet.active) { b.appendChild(el('i', 'sp-dot')); b.title = t('Active'); }
    b.appendChild(document.createTextNode(SUBS[id].name));
    b.addEventListener('click', () => { view.sub = id; render(); });
    tier1.appendChild(b);
  }
  { const b = el('button', 'sp-tab' + (isAlbum ? ' on' : '')); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', isAlbum); b.appendChild(document.createTextNode(t('Album'))); b.addEventListener('click', () => { view.sub = 'album'; render(); }); tier1.appendChild(b); }
  nav.appendChild(tier1);
  if (owns) {
    const tier2 = el('div', 'sp-row sp-pages');
    for (const [id, label] of TABS) {
      const b = el('button', 'sp-tab sm' + (id === view.tab ? ' on' : ''), t(label));
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', id === view.tab);
      b.addEventListener('click', () => { view.tab = id; render(); });
      tier2.appendChild(b);
    }
    nav.appendChild(tier2);
  }
  body.appendChild(nav);

  const page = el('div', 'sp-page');
  if (owns) {
    const head = el('div', 'sp-head'), info = el('div', 'sp-info');
    info.appendChild(el('h2', 'sp-name', SUBS[view.sub].name)); info.appendChild(el('div', 'sp-stats', statsLine(view.sub)));
    const here = view.sub === fleet.active;
    head.append(info, here ? btn(t('Active'), 'sbtn owned', true) : btn(t('Take out this submarine'), 'sbtn buy', false, () => { if (game.swapSub(view.sub)) render(); }));
    page.appendChild(head);
    const host = el('div', 'sp-content');
    if (view.tab === 'logbook') logbook.renderLogbook(host, view.sub);
    else if (view.tab === 'skins') wardrobe.renderSkins(host, view.sub, render);
    else renderEquipment(host, view.sub);
    page.appendChild(host);
  } else if (isAlbum) { const host = el('div', 'sp-content'); renderEquipment(host, fleet.active, true); page.appendChild(host); }
  else renderPurchase(page, view.sub);
  body.appendChild(page);

  body.style.setProperty('--sp-tabs-h', nav.offsetHeight + 'px');
  scrollToSelected(tier1); const t2 = nav.querySelector('.sp-pages'); if (t2) scrollToSelected(t2);
  body.scrollTop = scroll;
}

export default {
  name: 'submarine',
  init(g) {
    game = g;
    addStyle(`#submarinePanel .fbody{max-width:820px;padding-top:0}
#submarinePanel .fbar .gold{font-size:13px}
.sp-nav{position:sticky;top:0;z-index:3;background:#031420;margin:0 -18px;padding:4px 18px 6px;box-shadow:0 6px 10px -6px #000a}
.sp-row{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;touch-action:pan-x;padding:4px 0}.sp-row::-webkit-scrollbar{display:none}
#submarinePanel .sp-tab{flex:none;display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 20px;font-size:15px;white-space:nowrap}
#submarinePanel .sp-tab.sm{min-height:40px;padding:0 16px;font-size:14px;background:transparent}
#submarinePanel .sp-tab.dim{opacity:.5}
#submarinePanel .sp-tab.on{background:#ffd21f;color:#06222f;border-color:#ffd21f;opacity:1}#submarinePanel .sp-tab.on.dim{opacity:.85}
#submarinePanel .sp-tab.sm.on{background:#9fe3ff2a;color:#dff6ff;border-color:#9fe3ffaa}
.sp-dot{width:9px;height:9px;border-radius:50%;background:#ffd21f;box-shadow:0 0 0 2px #ffd21f44;flex:none}.sp-tab.on .sp-dot{background:#06222f;box-shadow:0 0 0 2px #06222f44}
.sp-head{display:flex;align-items:center;gap:14px;margin:12px 0 4px;flex-wrap:wrap}.sp-info{flex:1;min-width:220px}
.sp-name{margin:8px 0 2px;font-weight:500;font-size:22px}.sp-stats{font-size:12.5px;color:#9fe3ff;margin:0}.sp-desc{margin:4px 0 6px}
.sp-pv{margin-top:12px}.sp-buy{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:8px}
.snote{margin:0 0 10px;opacity:.6;font-size:12px}.sp-content>.snote{margin-top:10px}
#submarinePanel .fbar{align-items:baseline}#submarinePanel .fbar .ib{align-self:center}#submarinePanel h3.sgroup{margin:16px 0 6px;font-weight:500;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#9fe3ff;opacity:.85}
.srow{display:flex;align-items:center;gap:12px;padding:10px 14px;margin-bottom:8px;border-radius:12px;background:#ffffff0f;border:1px solid #9fe3ff22}
.smain{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;font-size:13px}.smain b{font-weight:600;font-size:14px}.smain span{opacity:.75}.smain em{font-style:normal;font-size:12px;color:#9fe3ff}
#submarinePanel .sbtn{min-width:96px;min-height:40px;flex:none;font-size:13px}#submarinePanel .sbtn.big{min-height:48px;padding:0 28px;font-size:16px}
#submarinePanel .sbtn.buy:not(:disabled){background:#ffd21f;color:#06222f;border:0;font-weight:600}
#submarinePanel .sbtn:disabled{opacity:.45;cursor:default}#submarinePanel .sbtn.owned:disabled{opacity:.7}
@media (max-width:700px){#submarinePanel .fbody{padding-left:12px;padding-right:12px}.sp-nav{margin:0 -12px;padding:4px 12px 6px}.sp-head .sbtn{width:100%;min-height:46px}}`);
    panel = addPanel('submarinePanel', 'Submarine');
    coins = el('span', 'gold'); panel.bar.insertBefore(coins, panel.bar.querySelector('.sp'));
    panel.onOpen = () => { view = { sub: g.fleet.active, tab: 'equipment' }; shownKey = ''; render(); };
    panel.onClose = () => { wardrobe.disposePreview(); dropBuyPreview(); shownKey = ''; };
    addTool('submarineBtn', 'submarine', 'Submarine', () => { g.setViewfinder(false); panel.open(); });
    g.fleet.onChange(() => render());
    g.bus.on('swap', () => render());
  },
  update(dt, g) {
    if (!panel.isOpen) return;
    if (g.wallet.n !== lastPearls) render();
    else if (view.tab === 'logbook' && (tick += dt) > 3) { tick = 0; render(); }   // the log of the sub in use keeps counting
  },
};
