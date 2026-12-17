/**
 * Submarine panel (Preact, see submarine-view.jsx): the one top-bar button (submarine icon) that replaces the old shop, swap, logbook and wardrobe buttons.
 * Two tab tiers: one tab per submarine (the active one carries a dot, unowned ones are dimmed) and, for an owned sub, Logbook | Equipment | Skins.
 * An unowned sub only shows its purchase page. Every owned sub page has a "Take out this submarine" action (main.js swapSub keeps position,
 * heading and speed; same depth-safety rule as the old swap button). Opening the panel starts on the active sub's Equipment tab (the former shop);
 * while it stays open the chosen sub / tab is remembered. Tab content: Equipment in the view, Logbook in features/logbook-view.jsx,
 * Skins in features/wardrobe-view.jsx (with a live 3D preview). Fleet changes are announced on the bus as 'fleet', pearls as 'wallet'.
 */
import { h } from 'preact';
import { addPanel, addTool, addStyle, registerIcons } from '../ui.js';
import { mountPanel, mount, unmount } from '../ui/index.js';
import { bus } from '../bus.js';
import { SubmarinePanel, Pearls } from './submarine-view.jsx';
// side view, nose to the right: hull, conning tower with periscope, three portholes, propeller
registerIcons({ submarine: 'M6 12.5h11a3.5 3.5 0 0 1 0 7H6a3.5 3.5 0 0 1 0-7z M9 12.5V10a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1v2.5 M12 9V5h3.5 M9 16h.01 M12 16h.01 M15 16h.01 M21 14.2v3.6 M21 16h1.5' });

export default {
  name: 'submarine',
  init(game) {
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
.sright{display:flex;align-items:center;gap:8px;flex:none}
#submarinePanel .sbtn{min-width:96px;min-height:40px;flex:none;font-size:13px}#submarinePanel .sbtn.big{min-height:48px;padding:0 28px;font-size:16px}
#submarinePanel .sbtn.buy:not(:disabled){background:#ffd21f;color:#06222f;border:0;font-weight:600}
#submarinePanel .sbtn:disabled{opacity:.45;cursor:default}#submarinePanel .sbtn.owned:disabled{opacity:.7}
@media (max-width:700px){#submarinePanel .fbody{padding-left:12px;padding-right:12px}.sp-nav{margin:0 -12px;padding:4px 12px 6px}.sp-head .sbtn{width:100%;min-height:46px}}`);
    const panel = addPanel('submarinePanel', 'Submarine');
    const coins = document.createElement('span'); coins.className = 'gold'; panel.bar.insertBefore(coins, panel.bar.querySelector('.sp'));
    panel.onOpen = () => mount(coins, h(Pearls, { game }));
    panel.onClose = () => unmount(coins);
    mountPanel(panel, SubmarinePanel, { game });
    addTool('submarineBtn', 'submarine', 'Submarine', () => { game.setViewfinder(false); panel.open(); });
    game.fleet.onChange(() => bus.emit('fleet'));
  },
};
