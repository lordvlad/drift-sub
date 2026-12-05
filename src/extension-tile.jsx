import { t, locale } from './i18n.js';
import { useBus } from './ui/index.js';

/**
 * Purchase tile for the next album / gallery extension, shown at the end of the album grid and of the gallery wall.
 * kind: 'album' | 'gallery'. Renders nothing when every extension of that kind is owned. Re-renders when the pearls change (bus 'wallet');
 * `onBought()` lets the host refresh whatever else depends on the new capacity. Extensions belong to the whole profile and cost the same
 * on every submarine (fleet.priceOf).
 */
export function ExtensionTile({ fleet, wallet, kind, say, onBought }) {
  useBus('wallet');
  const it = fleet && fleet.nextExtension(kind); if (!it) return null;
  const fmt = (n) => n.toLocaleString(locale()), price = fleet.priceOf(it.id), enough = wallet.n >= price;
  const gain = kind === 'album' ? t('+{n} album slots', { n: it.slots }) : t('+{n} gallery frames', { n: it.frames });
  const buy = () => {
    const r = fleet.buyItem(it.id, wallet);
    if (r.ok) { say && say(t('{item} fitted · ◎ {price}', { item: t(it.name), price: fmt(r.price) })); onBought && onBought(); }
  };
  return (
    <div class="exttile">
      <b>{t(it.name)}</b><span class="exgain">{gain}</span>
      <button class="exbuy" disabled={!enough} onClick={buy}>{enough ? `\u25CE ${fmt(price)}` : t('{n} more pearls needed', { n: fmt(price - wallet.n) })}</button>
    </div>
  );
}
