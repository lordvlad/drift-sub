/**
 * Preact panel layer. Panels (not the per-frame HUD: gauges, levers, crosshair, zoom gauge, messages, timers stay imperative) are
 * Preact components rendered INTO the existing panel machinery; the manager itself (addPanel / addTool in src/ui.js, the Panel
 * handling in main.js: number keys 1-7, Tab trap, Esc, cursor release / capture, Alt badges) is unchanged and not rewritten.
 *
 * Porting a panel (see features/commissions.js + commissions-view.jsx):
 *  1. Keep `const panel = addPanel(id, title)` and `addTool(...)` (close X, Esc, top-bar button, number key all come with them).
 *  2. Write the body as a component in a .jsx file (JSX is configured by /jsconfig.json, import source preact). Use `t()` for every
 *     string, species through nameOf(), and the existing CSS classes (addStyle(...) at import time for the panel's own CSS).
 *  3. `mountPanel(panel, MyPanel, props)`: the component is mounted on panel.open() (after panel.onOpen ran, so state set
 *     there is visible) and unmounted on panel.close(), so local state (useState: the selected tab, ...) starts fresh on every open.
 *  4. Keep the data in modules / game objects, NOT in component state, and tell the UI about changes by emitting a bus event
 *     (bus.emit('commissions')). The component calls `useBus(['commissions', 'sold'])` and simply re-reads while rendering; there is
 *     no manual render() any more. Interactions mutate the data, emit the event, done.
 *  5. Building blocks: <Tabs> (pill tab bar, 1-9 / PageUp / PageDown + Alt badges), <IconButton icon label keyHint> (round icon
 *     button, `keyHint` = key shown while Alt is held), <Section title class> (h3 + wrapper), useBus, useAsync(fn, deps) (e.g. an
 *     image URL), usePanel() (the addPanel object: panel.close(), panel.titleEl, panel.bar ...).
 *  6. Alt badges: put the key in `data-key` (IconButton keyHint / Tabs do it); body.kbhint (set by main.js) shows them. The panel's own
 *     close button is badged by main.js. Anything the component renders is inside .fpanel, so Tab trapping needs nothing else;
 *     keep real <button>s (no click handlers on divs) so Tab and touch work.
 *  7. Features that contribute tabs / sections to somebody else's panel use a registry: `const sections = createRegistry()` in the
 *     owner, `sections.register({ id, order, ...data, View })` in the contributor, `useRegistry(sections)` in the owner's component.
 *     Old imperative registration APIs (album.addTab, registerSection) are adapted by registering a def that renders a component.
 */
import { render, createContext, h } from 'preact';
import { useContext } from 'preact/hooks';

export { Tabs, IconButton, Section } from './components.jsx';
export { useBus, useAsync, createRegistry, useRegistry } from './hooks.js';

const PanelContext = createContext(null);
/** the addPanel() object of the panel the calling component is mounted in */
export const usePanel = () => useContext(PanelContext);

/** Render a vnode into any element (for non-panel uses) / remove it again. */
export const mount = (el, vnode) => render(vnode, el);
export const unmount = (el) => render(null, el);

/**
 * Plug a component into an addPanel() panel: `<Component {...props} />` is mounted into panel.body when the panel opens and unmounted
 * when it closes (open() / close() are wrapped; the X button, Esc and callers all go through them).
 */
export function mountPanel(panel, Component, props) {
  const open = panel.open, close = panel.close;
  panel.open = () => { open(); render(h(PanelContext.Provider, { value: panel }, h(Component, props)), panel.body); };
  panel.close = () => { render(null, panel.body); close(); };
  return panel;
}
