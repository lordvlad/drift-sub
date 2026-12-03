import { t, locale } from './i18n.js';

/**
 * Purchase tile for the next album / gallery extension, shown at the end of the album grid and of the gallery wall.
 * kind: 'album' | 'gallery'. Returns an element, or null when every extension of that kind is owned.
 * Extensions belong to the whole profile and cost the same on every submarine (fleet.priceOf).
 */
export function extensionTile(fleet, wallet, kind, { say, onBought } = {}) {
  const it = fleet && fleet.nextExtension(kind); if (!it) return null;
  const price = fleet.priceOf(it.id), fmt = (n) => n.toLocaleString(locale()), enough = wallet.n >= price;
  const tile = document.createElement('div'); tile.className = 'exttile';
  const gain = kind === 'album' ? t('+{n} album slots', { n: it.slots }) : t('+{n} gallery frames', { n: it.frames });
  tile.innerHTML = `<b>${t(it.name)}</b><span class="exgain">${gain}</span>`;
  const b = document.createElement('button'); b.className = 'exbuy'; b.disabled = !enough;
  b.textContent = enough ? `\u25CE ${fmt(price)}` : t('{n} more pearls needed', { n: fmt(price - wallet.n) });
  b.addEventListener('click', () => {
    const r = fleet.buyItem(it.id, wallet);
    if (r.ok) { say && say(t('{item} fitted · ◎ {price}', { item: t(it.name), price: fmt(r.price) })); onBought && onBought(); }
  });
  tile.appendChild(b);
  return tile;
}
