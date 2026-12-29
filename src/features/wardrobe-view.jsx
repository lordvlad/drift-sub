/**
 * Skins tab of the Submarine panel (Preact): live 3D preview of the sub, then paint schemes, headlight beams, propeller blades and the Decals
 * section (a chip row of the hull's mounts, then every decal as a card). The data lives in wardrobe.js (owned / sel); every change there emits
 * bus 'wardrobe', pearl changes emit 'wallet', fleet changes 'fleet' and a swap 'swap'; any of them re-renders this view.
 * <SkinsView sub="lemon" /> must be mounted only while the tab is shown: unmounting disposes the preview's WebGL context.
 */
import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import { t, locale } from '../i18n.js';
import { addStyle } from '../ui.js';
import { useBus } from '../ui/index.js';
import { priceFor, SLOTS, SLOT_NAMES, itemsFor, DECALS, DECAL_MOUNTS, DECAL_MOUNT_NAMES } from './cosmetics.js';
import { festiveSeason } from './season.js';
import { levelOf } from './logbook.js';
import { wardrobe } from './wardrobe.js';
import { SubPreview } from './sub-preview-view.jsx';

addStyle(`.wd-prev{position:sticky;top:var(--sp-tabs-h,0px);z-index:2;padding:6px 0;background:#031420}
.wd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}.wd-card{background:#ffffff0d;border:1px solid transparent;border-radius:14px;padding:10px;display:flex;flex-direction:column;gap:6px}
.wd-card.on{border-color:#ffd21f88;background:#ffd21f12}.wd-card.lock{opacity:.55}.wd-name{font-size:13px}.wd-card button{padding:8px 10px;font-size:13px;min-height:38px}
.wd-chips{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px}.wd-chips button{padding:6px 12px;font-size:13px;border-radius:999px}.wd-chips button.on{background:#ffd21f;color:#06222f;border-color:#ffd21f}.wd-decals{grid-template-columns:repeat(auto-fill,minmax(120px,1fr))}.wd-dsw{height:78px;border-radius:10px;background:linear-gradient(#1b6f93,#0b3550);display:grid;place-items:center;font-size:28px;opacity:.95}.wd-dsw canvas{width:72px;height:72px}.wd-sw{display:flex;gap:4px}.wd-sw i{width:22px;height:22px;border-radius:50%;border:1px solid #ffffff55;display:block}.wd-sw i.def{background:conic-gradient(#c9d2da,#8a95a0,#dfe6ec,#8a95a0,#c9d2da)}
.wd-fest{grid-column:1/-1;border:1px solid #9fe3ff2e;border-radius:14px;padding:8px 8px 10px;background:#ffffff08}.wd-fest-h{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 12px;margin:0 2px 8px}.wd-fest-h b{font-size:14px;font-weight:600}.wd-fest-h span{font-size:12px;opacity:.65}`);

const fmt = (n) => n.toLocaleString(locale());
const hex = (c) => '#' + (c ?? 0).toString(16).padStart(6, '0');

/**
 * the action button of a card: Fitted / Apply (free or bought) / locked label; something still to buy takes two taps: "View" shows it on the
 * model in the preview, then "◎ price · Buy" (peeked = this card is the one on show), and once bought "Apply" fits it
 */
function Action({ cur, st, price, locked, lockTitle, peeked, onPeek, onFit, onBuy }) {
  if (cur) return <button disabled>{t('Fitted')}</button>;
  if (st === 'free' || st === 'owned') return <button onClick={onFit}>{t('Apply')}</button>;
  if (st === 'buy') {
    if (!peeked) return <button class="primary" onClick={onPeek}>{t('View')}</button>;
    return <button class="primary" disabled={wardrobe.wallet.n < price} onClick={onBuy}>{`\u25CE ${fmt(price)} \u00B7 ${t('Buy')}`}</button>;
  }
  return <button disabled title={lockTitle}>{locked}</button>;
}

function Slot({ slot, sub, peek, setPeek }) {
  const cur = wardrobe.chosen(slot, sub);
  return (
    <>
      <h3>{t(SLOT_NAMES[slot])}</h3>
      {slot === 'lamp' && !wardrobe.game.fleet.has('lamp', sub) && <div class="muted">{t('Headlights are not fitted yet (Equipment tab). Colours show once they are.')}</div>}
      <div class="wd-grid">
        {itemsFor(slot, sub).map((it) => {
          const st = wardrobe.statusOf(slot, sub, it);
          return (
            <div key={it.id} class={'wd-card' + (it === cur ? ' on' : '') + (st === 'locked' ? ' lock' : '')}>
              <div class="wd-sw">
                {slot === 'paint'
                  ? [it.base, it.trim ?? it.base, it.accent].map((c, i) => <i key={i} style={{ background: hex(c) }} />)
                  : it.color == null ? <i class="def" /> : <i style={{ background: hex(it.color) }} />}
              </div>
              <div class="wd-name">{t(it.name)}</div>
              <Action cur={it === cur} st={st} price={priceFor(sub, it.cost)} locked={t('Level {n}', { n: it.level })} peeked={!!peek && peek.slot === slot && peek.it === it} onPeek={() => setPeek({ slot, it })}
                onFit={() => { setPeek(null); wardrobe.equip(slot, sub, it); }} onBuy={() => { setPeek(null); wardrobe.buy(slot, sub, it); }} />
            </div>
          );
        })}
      </div>
    </>
  );
}

/** a decal drawn with the sub's current ink colours */
function DecalThumb({ it, col }) {
  const cv = useRef();
  useEffect(() => {
    const x = cv.current.getContext('2d'); x.clearRect(0, 0, 96, 96); x.save(); x.scale(96 / 256, 96 / 256); x.lineJoin = 'round'; x.lineCap = 'round';
    try { it.draw(x, 256, col); } catch {}
    x.restore();
  }, [it, col.fg, col.bg, col.hi, col.base]);
  return <canvas ref={cv} width="96" height="96" />;
}

const decalMount = {};   // sub -> the mount whose decals are being chosen (kept while the app runs, like the tab's choices)

function Decals({ sub, onMount, peek, setPeek }) {
  const mounts = DECAL_MOUNTS[sub] || []; if (!mounts.length) return null;
  const mount = mounts.includes(decalMount[sub]) ? decalMount[sub] : mounts[0], cur = wardrobe.decalChosen(sub, mount), col = wardrobe.decalColors(sub);
  const card = (it) => {
    const st = wardrobe.decalStatus(sub, it), trophy = it.group === 'trophy';
    return (
      <div key={it.id} class={'wd-card' + (it === cur ? ' on' : '') + (st === 'locked' ? ' lock' : '')}>
        <div class="wd-dsw">{it.group === 'none' ? '\u2205' : <DecalThumb it={it} col={col} />}</div>
        <div class="wd-name">{trophy ? wardrobe.speciesName(it.species) : t(it.name)}</div>
        <Action cur={it === cur} st={st} price={priceFor(sub, it.cost)}
          locked={trophy ? '\u2605\u2605\u2605' : t('Level {n}', { n: it.level })} lockTitle={trophy ? t('Earn three stars on this animal\u2019s encyclopedia page') : undefined}
          peeked={!!peek && peek.slot === 'decal' && peek.mount === mount && peek.it === it} onPeek={() => setPeek({ slot: 'decal', mount, it })}
          onFit={() => { setPeek(null); wardrobe.equipDecal(sub, mount, it); }} onBuy={() => { setPeek(null); wardrobe.buyDecal(sub, mount, it); }} />
      </div>
    );
  };
  // festive decals: hidden entirely while the season is off and they are not owned yet; a section of their own, between the shapes and the earned decals
  const festive = DECALS.filter((it) => it.group === 'festive' && wardrobe.decalStatus(sub, it) !== 'off');
  return (
    <>
      <h3>{t('Decals')}</h3>
      <div class="wd-chips">
        {mounts.map((m) => <button key={m} class={m === mount ? 'on' : ''} onClick={() => { decalMount[sub] = m; setPeek(null); onMount(); }}>{t(DECAL_MOUNT_NAMES[m])}</button>)}
      </div>
      <div class="wd-grid wd-decals">
        {DECALS.filter((it) => it.group === 'none' || it.group === 'shape').map(card)}
        {festive.length > 0 && (
          <div class="wd-fest">
            <div class="wd-fest-h"><b>{t('Festive')}</b>{festiveSeason().on && <span>{t('Available until 6 Jan')}</span>}</div>
            <div class="wd-grid wd-decals">{festive.map(card)}</div>
          </div>
        )}
        {DECALS.filter((it) => it.group === 'rank' || it.group === 'trophy').map(card)}
      </div>
    </>
  );
}

export function SkinsView({ sub }) {
  const [, bump] = useReducer((n) => n + 1, 0);
  useBus(['wardrobe', 'wallet', 'fleet', 'swap', 'stars']);
  const [peek, setPeek] = useState(null);   // the item on show in the preview before it is bought: { slot, it } (decals: slot 'decal' + mount)
  const ov = peek ? (peek.slot === 'decal' ? { decal: peek.it, mount: peek.mount } : { [peek.slot]: peek.it }) : {};
  const sig = [peek ? peek.slot + ':' + peek.it.id + (peek.mount || '') : '', ...SLOTS.map((s) => wardrobe.chosen(s, sub).id), ...(DECAL_MOUNTS[sub] || []).map((m) => wardrobe.decalChosen(sub, m).id), wardrobe.game.fleet.has('lamp', sub) ? 1 : 0, wardrobe.game.fleet.has('lamp2', sub) ? 1 : 0].join();
  const apply = (api) => { const v = wardrobe.previewOf(sub, ov); api.setPaint(v.paint); api.setDecals(v.decals); api.setLamps(v.lamps); api.setLampWide(v.wide); };
  return (
    <>
      <SubPreview class="wd-prev" type={sub} sig={sig} apply={apply} />
      <p class="muted">{t('logbook level {n} · looks only, no effect on performance', { n: levelOf(sub) })}</p>
      {SLOTS.map((slot) => <Slot key={slot} slot={slot} sub={sub} peek={peek} setPeek={setPeek} />)}
      <Decals sub={sub} onMount={bump} peek={peek} setPeek={setPeek} />
    </>
  );
}
