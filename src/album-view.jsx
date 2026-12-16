/**
 * Body of the Album overlay (Preact). The AlbumUI controller (album.js) owns the data and the UI state (`items`, `cur` = open picture,
 * `tab`) and tells this view about every change with the bus event 'album'; 'wallet' re-renders the pearl count and the extension tile.
 * Tabs and viewer buttons that features contribute (the Gallery) come through the controller's registries (addTab / addViewAction).
 * Object URLs of the pictures live in useBlobUrl and are revoked when a picture changes or the album closes (unmount).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t, locale } from './i18n.js';
import { addStyle } from './ui.js';
import { IconButton, useBus, useRegistry, mount, unmount } from './ui/index.js';
import { ExtensionTile } from './extension-tile.jsx';

addStyle(`body.kbhint #album #albumTabs [data-key]::after{top:auto;bottom:1px;transform:translate(-50%,0);font-size:10px;line-height:1.2;padding:0 5px}
body.kbhint #albumTabs button{position:relative}
#viewBar .ib:disabled{opacity:.3;cursor:default}
#viewMain{touch-action:pan-y}`);

const fmt = (n) => n.toLocaleString(locale());

/** object URL of a Blob, created synchronously with the blob and revoked once it is replaced or the component unmounts */
export function useBlobUrl(blob) {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}

/** true when the picture at `url` is portrait-oriented: such pictures are shown whole and centred in their (landscape) tile instead of cropped to a middle band */
export function usePortrait(url) {
  const [portrait, set] = useState(false);
  useEffect(() => {
    set(false); if (!url) return;
    let dead = false; const im = new Image();
    im.onload = () => { if (!dead && im.naturalHeight > im.naturalWidth) set(true); };
    im.src = url;
    return () => { dead = true; };
  }, [url]);
  return portrait;
}

function Thumb({ rec, onOpen }) {
  const url = useBlobUrl(rec.thumb), portrait = usePortrait(url);
  return <button class={'thumb' + (portrait ? ' portrait' : '')} style={url ? { backgroundImage: `url(${url})` } : undefined} title={new Date(rec.t).toLocaleString(locale())} onClick={onOpen}></button>;
}

function Snapshots({ ui }) {
  return (
    <>
      <div id="albumGrid">
        {ui.items.map((rec, i) => <Thumb key={rec.id} rec={rec} onOpen={() => ui.show(i)} />)}
        <ExtensionTile kind="album" fleet={ui.fleet} wallet={ui.wallet} say={ui.say} onBought={() => ui.updateTabs()} />
      </div>
      {ui.ready && !ui.items.length && (document.body.classList.contains('touch')
        ? <div id="albumEmpty">{t('No snapshots yet — tap the camera button.')}</div>
        : <div id="albumEmpty" dangerouslySetInnerHTML={{ __html: t('No snapshots yet — press {key} or the camera button.', { key: `<kbd>${t('Space')}</kbd>` }) }}></div>)}
    </>
  );
}

/** single-picture viewer over the album: newer / caption / older on the first row, the actions (features' buttons first, then sell, share, download, delete) on their own row.
 *  Direction as in Google Photos: the grid is newest first, so Right arrow / swipe left / the right button go to the OLDER picture (cur + 1), Left / swipe right / the left button to the NEWER one. */
function Viewer({ ui, rec }) {
  const url = useBlobUrl(rec.full), actions = useRegistry(ui.viewActions), swipe = useRef(null);
  const down = (e) => { if (e.pointerType === 'mouse') return; swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; };
  const up = (e) => {
    const s = swipe.current; swipe.current = null; if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > 1.5 * Math.abs(dy)) ui.show(ui.cur + (dx < 0 ? 1 : -1));   // finger moves left: the picture to the right, i.e. the older one
  };
  return (
    <div id="albumView">
      <div id="viewMain" onPointerDown={down} onPointerUp={up} onPointerCancel={() => { swipe.current = null; }}><img id="albumImg" alt={t('snapshot')} src={url} draggable={false} /></div>
      <div id="viewBar">
        <IconButton id="viewPrev" icon="chevL" label="Newer" keyHint="←" disabled={ui.cur <= 0} onClick={() => ui.show(ui.cur - 1)} />
        <span id="albumCap">{ui.caption(rec)}</span>
        <IconButton id="viewNext" icon="chevR" label="Older" keyHint="→" disabled={ui.cur >= ui.items.length - 1} onClick={() => ui.show(ui.cur + 1)} />
        <span class="sp"></span>
        {actions.map((a) => <a.View key={a.id} rec={rec} />)}
        {ui.saleLocked && ui.saleLocked(rec)
          ? <IconButton id="viewSell" primary icon="coin" label="Pinned to the gallery: unpin it to sell" disabled onClick={() => {}} />
          : <IconButton id="viewSell" primary icon="coin" label="Sell this snapshot" onClick={() => ui.sell()} />}
        <IconButton id="viewShare" icon="share" label="Share" onClick={() => ui.share(rec)} />
        <IconButton id="viewDl" icon="download" label="Download" onClick={() => ui.download(rec)} />
        <IconButton id="viewDel" icon="trash" label="Delete" onClick={() => ui.del()} />
        <IconButton id="viewClose" icon="close" label="Back to album" keyHint="Esc" onClick={() => ui.closeViewer()} />
      </div>
    </div>
  );
}

export function Album({ ui }) {
  useBus(['album', 'wallet', 'gallery']); useRegistry(ui.tabReg);
  const tabs = ui.tabList(), tab = tabs.find((x) => x.id === ui.tab) || tabs[0], rec = ui.cur >= 0 ? ui.items[ui.cur] : null;
  return (
    <>
      <div id="albumBar"><b>{t('Album')}</b><span id="albumCoins">{t('◎ {n} pearls', { n: fmt(ui.wallet.n) })}</span><span class="sp"></span><IconButton id="albumClose" icon="close" label="Close album" keyHint="Esc" onClick={() => ui.close()} /></div>
      <nav id="albumTabs" role="tablist" aria-label={t('Album sections')}>
        {tabs.map((v, i) => (
          <button key={v.id} role="tab" aria-selected={v === tab} class={v === tab ? 'on' : ''} title={`${t(v.title)} (Tab)`} data-key={i < 9 ? String(i + 1) : undefined} onClick={() => ui.setTab(v.id)}>{t(v.title)} <em>{v.count ? v.count() : ''}</em></button>
        ))}
      </nav>
      {tab.View ? <section class="atab" id={`albumTab-${tab.id}`}><tab.View /></section> : <Snapshots ui={ui} />}
      {rec && <Viewer ui={ui} rec={rec} />}
    </>
  );
}

export const mountAlbum = (root, ui) => mount(root, <Album ui={ui} />);
export const unmountAlbum = unmount;
