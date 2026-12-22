/**
 * Map panel (key 8, top-bar button once the Full map item is owned): the discovered sea as a full-screen canvas map with graticule, landmarks, buoys, track and target.
 * The drawing is features/map-render.js, the panel DOM features/map-view.jsx, the data game.seamap (features/seamap.js: readRect / bounds) and the targets and buoys
 * nav.js. This file wires it into the panel machinery (addPanel, Preact mount, number key 8, Alt badge, button visibility) and feeds the track recorder of nav.js and the round-the-world
 * counter of circ.js every frame (`game.circ`: the pole and circumnavigation messages, `skip()` before a scripted teleport).
 */
import { h } from 'preact';
import { addPanel, addTool } from '../ui.js';
import { mountPanel, mount, unmount } from '../ui/index.js';
import { trackSample } from '../nav.js';
import { circ } from '../circ.js';
import { Pearls } from './submarine-view.jsx';
import { MapPanel, Layers, mapKey, ctl } from './map-view.jsx';

// registered at import time, before the panel's own Esc handler: keys of the open map (arrows, + -, C B T L, Esc inside a field) are taken here
addEventListener('keydown', (e) => { if (mapKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);

export default {
  name: 'map',
  init(game) {
    const owned = () => !!(game.fleet && game.fleet.stats().map);
    const panel = addPanel('mapPanel', 'Map');
    const coins = document.createElement('span'), pills = document.createElement('span');
    coins.className = 'gold'; panel.bar.insertBefore(pills, panel.bar.querySelector('.sp')); panel.bar.insertBefore(coins, pills);
    panel.onOpen = () => { mount(coins, h(Pearls, { game })); mount(pills, h(Layers)); };
    panel.onClose = () => { unmount(coins); unmount(pills); };
    panel.root.addEventListener('keydown', (e) => { if (e.code !== 'Tab' && e.code !== 'Escape' && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) e.stopPropagation(); });   // typing in a field never reaches the game keys
    mountPanel(panel, MapPanel, { game });
    const btn = addTool('mapBtn', 'mapFold', 'Map', () => open());
    const open = () => {
      if (!owned() || panel.isOpen) return false;
      game.setViewfinder(false); panel.open(); return true;
    };
    const sync = () => { btn.hidden = !owned(); if (!owned() && panel.isOpen) panel.close(); };
    sync(); game.fleet.onChange(sync);
    addEventListener('keydown', (e) => {
      if (e.code !== 'Digit8' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || game.viewfinder || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      if (!document.getElementById('intro')?.classList.contains('gone') || game.album.isOpen || game.encyclopedia.isOpen || document.querySelector('.fpanel:not([hidden]), #donate:not([hidden])')) return;
      if (open()) e.preventDefault();
    });
    game.openMap = open; game.mapOwned = owned; game.mapPanel = panel;
    circ.bind(game); game.circ = circ;   // round-the-world progress and the pole message (src/circ.js); `game.circ.skip()` before a scripted teleport
    Object.defineProperty(game, 'mapView', { get: () => ctl.view });   // debug / test hook: the live MapView while the panel is open
  },
  update(dt, game) {
    const a = game.active; if (a) { trackSample(a.pos.x, a.pos.z); circ.update(a.pos.x, a.pos.z, dt); }
  },
};
