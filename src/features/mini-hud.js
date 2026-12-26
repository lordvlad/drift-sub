/**
 * Mini-game HUD mode, shared by the hidden games (dance, canyon run, ...): hides the whole HUD (top bar, dock, gauges, joysticks and levers, navigation
 * overlays, sonar / hydrophone, message stack, camera view ...) and keeps only what the game asks for.
 *   miniHud.enter(id, { keep: ['#danceUi', ...], freeze?, cursor?, onAbort? })   // true when entered; a second enter with the same id just updates the options
 *   miniHud.leave(id)                                                          // restores everything; unknown id: no-op
 *   miniHud.on / miniHud.has(id) / miniHud.frozen / miniHud.leaveAll(reason)
 * How: `body.mh` hides every direct child of <body> except the canvas with `visibility:hidden` (a hidden parent never hides a descendant that sets
 * `visibility:visible`, so a kept element may sit anywhere in the tree), and a per-game <style> adds `visibility:visible` for the `keep` selectors.
 * Nothing else is touched (no inline styles, no `hidden` attributes), so leaving is only: remove the class and the style, undo the input switches.
 *   keep    CSS selectors (strings) of the elements that stay visible, e.g. '#touchui #joy' or the game's own overlay.
 *   freeze  the sub ignores the controls (Input.frozen): keys, mouse look, joystick and lever all read as zero, so a game may use them freely.
 *   cursor  the mouse cursor is released and not captured again while the mode is on (the game has clickable buttons); given back on leave.
 *   onAbort(reason)  called when the mode ends without the game asking: 'swap' (another sub), 'hide' (only with abortOnHide), 'leaveAll'.
 * The camera view (Space / P) cannot be opened while the mode is on (main.js setViewfinder asks `game.miniHud.on`); an open one is closed on enter.
 */
import { addStyle } from '../ui.js';

const entries = new Map();   // id -> { keep, freeze, cursor, abortOnHide, onAbort, style, wasLocked }
let G;

const rule = (id, keep) => `html body.mh-${id} :is(${keep.join(',')}){visibility:visible !important}`;

function sync() {
  const b = document.body;
  b.classList.toggle('mh', entries.size > 0);
  let freeze = false;
  for (const e of entries.values()) if (e.freeze) freeze = true;
  if (G && G.input) G.input.frozen = freeze;
}

const api = {
  get on() { return entries.size > 0; },
  get frozen() { for (const e of entries.values()) if (e.freeze) return true; return false; },
  has: (id) => entries.has(id),
  enter(id, { keep = [], freeze = false, cursor = false, abortOnHide = false, onAbort = null } = {}) {
    if (!G) return false;
    let e = entries.get(id);
    if (!e) {
      e = { wasLocked: false, style: document.createElement('style') };
      e.style.dataset.miniHud = id; document.head.appendChild(e.style);
      if (G.viewfinder && G.setViewfinder) G.setViewfinder(false);
      entries.set(id, e); document.body.classList.add('mh-' + id);
    }
    e.keep = keep; e.freeze = freeze; e.abortOnHide = abortOnHide; e.onAbort = onAbort;
    e.style.textContent = keep.length ? rule(id, keep) : '';
    if (cursor && !e.cursor) { e.wasLocked = !!document.pointerLockElement; if (e.wasLocked) document.exitPointerLock(); }
    e.cursor = cursor;
    sync();
    return true;
  },
  leave(id) {
    const e = entries.get(id); if (!e) return false;
    entries.delete(id); e.style.remove(); document.body.classList.remove('mh-' + id);
    sync();
    if (e.wasLocked && !entries.size && G.input && G.input.relock) try { G.input.relock(); } catch {}   // only works inside a click; the next click on the sea captures again
    return true;
  },
  /** end every mode (sub swap, page hide ...) and tell the games, which stop on their own */
  leaveAll(reason = 'leaveAll') {
    for (const [id, e] of [...entries]) { api.leave(id); if (e.onAbort) try { e.onAbort(reason); } catch {} }
  },
};

export default {
  name: 'mini-hud',
  init(g) {
    G = g; g.miniHud = api; window.__miniHud = api;
    addStyle('body.mh > *:not(#view){visibility:hidden !important}');
    const prev = g.input.blockLock;
    g.input.blockLock = () => { for (const e of entries.values()) if (e.cursor) return true; return !!(prev && prev()); };
    g.bus.on('swap', () => api.leaveAll('swap'));
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      for (const [id, e] of [...entries]) if (e.abortOnHide) { api.leave(id); if (e.onAbort) try { e.onAbort('hide'); } catch {} }
    });
  },
};
export { api as miniHud };
