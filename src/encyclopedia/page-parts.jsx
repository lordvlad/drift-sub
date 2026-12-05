/**
 * Pieces shared by the encyclopedia's Fauna pages (src/bestiary-view.jsx) and the generic section pages (section-view.jsx).
 */
import { createContext } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { t, lang } from '../i18n.js';
import { useAsync } from '../ui/index.js';
import { wikiUrl, wikiImage, wikiDeTitle, wikiTitleOf, linkTarget } from './api.js';

/**
 * Esc stack of the open encyclopedia: the shell asks the newest handler first; a handler that is registered (`useEscape(active, fn)`)
 * consumes the key (e.g. the open 3D view closes before the page does).
 */
export const EscContext = createContext(null);
export function useEscape(active, fn) {
  const stack = useContext(EscContext), cur = useRef(); cur.current = fn;
  useEffect(() => {
    if (!active || !stack) return;
    const h = () => { cur.current(); return true; };
    stack.add(h);
    return () => stack.delete(h);
  }, [active, stack]);
}

/** `t(text, params)` where some params are nodes: 'Photo via {link}' with an <a> -> ['Photo via ', <a>] */
export function tNode(text, params) {
  const M = '\u0001', plain = {};
  for (const k in params) plain[k] = typeof params[k] === 'object' ? M + k + M : params[k];
  return t(text, plain).split(M).map((p, i) => (i % 2 ? params[p] : p));
}

/** Wikipedia lead image of `title` (fetched at runtime, cached on this device) */
export function WikiImage({ title, alt }) {
  const [st, set] = useState({ s: 'loading' });
  useEffect(() => {
    let dead = false; set({ s: 'loading' });
    wikiImage(title).then((src) => { if (!dead) set({ s: 'ok', src }); }, () => { if (!dead) set({ s: 'offline' }); });
    return () => { dead = true; };
  }, [title]);
  return (
    <div class="bweb">
      {st.s === 'ok' ? <img alt={t('{name} (photo)', { name: alt })} referrerpolicy="no-referrer" src={st.src} onError={() => set({ s: 'broken' })} />
        : <span>{t(st.s === 'loading' ? 'loading…' : st.s === 'broken' ? 'image unavailable' : 'web image unavailable (offline?)')}</span>}
    </div>
  );
}

/** the two pictures of a page: your snapshot (crop) and, when `wiki` is given, the article's lead image */
export function PageImages({ img, wiki, name }) {
  const link = <a target="_blank" rel="noopener" href={wikiUrl(wiki || '')}>{t('Wikipedia / Wikimedia Commons')}</a>;
  return (
    <div class={'bimgs' + (wiki ? '' : ' one')}>
      <figure>
        {img ? <img alt={t('Your snapshot')} src={img} /> : <div class="bmissing">{t('Your snapshot could not be kept (device storage is full)')}</div>}
        <figcaption>{t('Your snapshot')}</figcaption>
      </figure>
      {wiki ? <figure><WikiImage title={wiki} alt={name} /><figcaption>{tNode('Photo via {link}', { link })}</figcaption></figure> : null}
    </div>
  );
}

/** one link of the page: English Wikipedia links point to the German article in German when it exists */
function PageLink({ label, url, main }) {
  const en = wikiTitleOf(url), de = useAsync(() => (en && lang() === 'de' ? wikiDeTitle(en) : undefined), [en]);
  const { href, text } = linkTarget(label, url, main, de);
  return <a target="_blank" rel="noopener" href={href}><span>{text}</span> ↗</a>;
}
export const PageLinks = ({ links }) => <div class="blinks">{links.map(([label, url, main]) => <PageLink key={url} label={label} url={url} main={main} />)}</div>;

/** text paragraphs, fun fact box */
export const Paragraphs = ({ text }) => <>{text.map((q) => <p key={q}>{q}</p>)}</>;
export const FunFact = ({ fun }) => (fun ? <div class="bfun"><b>{t('Fun fact')}</b> {fun}</div> : null);
export const Chips = ({ facts }) => <>{facts.map(([k, v]) => <span key={k}><b>{k}</b>{v}</span>)}</>;
