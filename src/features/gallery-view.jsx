/**
 * Gallery tab of the album and the Pin button of the album viewer (Preact). `g` is the gallery controller built in gallery.js
 * ({ pins, visitors, maxPins(), pinOf(rec), pin, unpin, prune, getFrame, viewing, setViewing, toast, fleet, wallet, updateTabs }); the data lives
 * there and the bus event 'gallery' (pin / unpin / visitor payout / viewing change / purchase) re-renders these components.
 */
import { useEffect } from 'preact/hooks';
import { t, locale } from '../i18n.js';
import { svg } from '../icons.js';
import { metaText } from '../album.js';
import { IconButton, useBus, useAsync } from '../ui/index.js';
import { useBlobUrl, usePortrait } from '../album-view.jsx';
import { ExtensionTile } from '../extension-tile.jsx';

/** one pinned frame on the wall: loads its picture from the gallery's own store (a pin whose picture is gone is dropped) */
function Frame({ g, p }) {
  const f = useAsync(async () => (await g.getFrame(p.pid)) || null, [p.pid]);
  useEffect(() => { if (f === null) g.prune(p); }, [f]);
  const url = useBlobUrl(f && f.thumb), portrait = usePortrait(url);
  return (
    <figure class="gl-frame">
      <button class={'gl-img' + (portrait ? ' portrait' : '')} style={url ? { backgroundImage: `url(${url})` } : undefined} title={t('Open frame')} onClick={() => g.setViewing(p)}></button>
      <figcaption><b>{new Date(p.t).toLocaleDateString(locale())}</b><span>{metaText(p.meta || '')}</span></figcaption>
    </figure>
  );
}

/** large view of one pinned frame, over the whole album; Esc / back closes it */
function FrameView({ g, p }) {
  const f = useAsync(async () => (await g.getFrame(p.pid)) || null, [p.pid]), url = useBlobUrl(f && f.full);
  const unpin = async () => { g.setViewing(null); await g.unpin(p); g.toast('unpinned from the gallery'); };
  return (
    <div class="gl-view">
      <img class="gl-vimg" alt="" src={url} />
      <div class="gl-vbar">
        <IconButton class="gl-vback" icon="close" label="Back to the gallery" keyHint="Esc" onClick={() => g.setViewing(null)} />
        <span class="gl-vcap">{`${new Date(p.t).toLocaleString(locale())} · ${metaText(p.meta || '')}`}</span><span class="sp"></span>
        <IconButton class="gl-vunpin" icon="pinOff" label="Unpin from the gallery" onClick={unpin} />
      </div>
    </div>
  );
}

export function Gallery({ g }) {
  useBus('gallery');
  useEffect(() => () => g.setViewing(null, true), []);   // leaving the tab (or closing the album) closes the large view
  const pins = g.pins, max = g.maxPins(), empties = [];
  for (let i = pins.length; i < max; i++) empties.push(<div key={'e' + i} class="gl-empty">{i === 0 ? <span class="gl-hint"><span class="gl-pin" dangerouslySetInnerHTML={{ __html: svg('pin', 18) }} />{t('Pin snapshots from the album')}</span> : ''}</div>);
  return (
    <>
      <div class="gl-box">
        <div class="gl-head"><span dangerouslySetInnerHTML={{ __html: t('Visitors this session: {n}', { n: `<b>${g.visitors}</b>` }) }}></span><span class="muted">{t('{n} / {max} frames', { n: pins.length, max })}</span></div>
        <div class="gl-wall">
          {pins.map((p) => <Frame key={p.pid} g={g} p={p} />)}
          {empties}
          <ExtensionTile kind="gallery" fleet={g.fleet} wallet={g.wallet} say={g.toast} onBought={() => g.changed()} />
        </div>
        <p class="muted">{t('Visitors drop by while you dive and leave a small entry fee. Well-framed, sharp, rare and varied pictures draw more of them.')}</p>
      </div>
      {g.viewing && <FrameView g={g} p={g.viewing} />}
    </>
  );
}

/** pin / unpin button in the album viewer's action row (`rec` = the picture on show) */
export function PinButton({ g, rec }) {
  useBus('gallery');
  const on = !!g.pinOf(rec), max = g.maxPins(), full = g.pins.length >= max && !on;
  const toggle = async () => {
    const p = g.pinOf(rec);
    if (p) { await g.unpin(p); g.toast('unpinned from the gallery'); }
    else if (await g.pin(rec)) g.toast(t('Pinned to the gallery ({n}/{max}) · see the Gallery tab', { n: g.pins.length, max }));
  };
  return <IconButton id="viewPin" class={on ? 'on' : ''} icon={on ? 'pinOff' : 'pin'} disabled={full}
    label={on ? t('Unpin from the gallery') : full ? t('Gallery wall is full ({max})', { max }) : t('Pin to the gallery ({n}/{max})', { n: g.pins.length, max })} onClick={toggle} />;
}
