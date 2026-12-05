import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks';
import { bus } from '../bus.js';

/**
 * Re-render the calling component whenever one of the game-bus events fires (game.bus.on/off underneath).
 * `events`: 'snapshot' or ['snapshot', 'sold']. `handler(payload)` (optional) runs first, e.g. to copy the payload into state.
 * Keep the data in a module / game object and read it while rendering; the event only says "look again".
 */
export function useBus(events, handler) {
  const [, bump] = useReducer((n) => n + 1, 0), fn = useRef(handler); fn.current = handler;
  const key = [].concat(events).join();
  useLayoutEffect(() => {   // layout effect: subscribed synchronously inside render(), so an event emitted right after mounting is not lost
    const offs = key.split(',').map((ev) => bus.on(ev, (d) => { if (fn.current) fn.current(d); bump(); }));
    return () => offs.forEach((off) => off());
  }, [key]);
}

/** Value of an async function (undefined until it resolves; reset and re-run when `deps` change; late results of a stale run are dropped). */
export function useAsync(fn, deps) {
  const [v, set] = useState();
  useEffect(() => {
    let dead = false; set(undefined);
    Promise.resolve().then(fn).then((r) => { if (!dead) set(r); }, () => {});
    return () => { dead = true; };
  }, deps);
  return v;
}

/**
 * A list that features fill at load time (tabs, sections): `reg.register({ id, order?, ...anything })` (same id replaces; lower `order` first,
 * then registration order), `reg.list()`. Components read it through `useRegistry(reg)` and re-render when something registers later.
 */
export function createRegistry() {
  const items = [], subs = new Set();
  const sorted = () => items.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return {
    register(def) {
      const i = items.findIndex((d) => d.id === def.id); if (i >= 0) items[i] = def; else items.push(def);
      subs.forEach((fn) => fn());
      return () => { const k = items.indexOf(def); if (k >= 0) { items.splice(k, 1); subs.forEach((fn) => fn()); } };
    },
    list: sorted,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}
export function useRegistry(reg) {
  const [, bump] = useReducer((n) => n + 1, 0);
  useLayoutEffect(() => reg.subscribe(bump), [reg]);
  return reg.list();
}
