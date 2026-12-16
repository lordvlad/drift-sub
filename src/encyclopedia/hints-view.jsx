/**
 * The hint shop on a locked page (Fauna and the generic section pages): the hints bought so far, then a quiet "Buy a hint" button for the next
 * tier with its price (disabled, price still shown, while the wallet is short). Texts, prices and storage: src/encyclopedia/hints.js.
 */
import { t, locale } from '../i18n.js';
import { addStyle } from '../ui.js';
import { useBus } from '../ui/index.js';
import { enc } from './api.js';
import { TIERS, TIER_TITLES, hintTexts, tiersBought, priceOf, buyHint } from './hints.js';

addStyle(`.bhx{max-width:520px;margin:22px auto 0;text-align:left;font-size:13px}
.bhx p{margin:0 0 8px;opacity:.85;line-height:1.45}.bhx p b{font-weight:600;opacity:.7;margin-right:6px}
.bhx .bbuy{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px 12px;margin-top:12px}
#bestiary .bhx .bbuybtn{background:transparent !important;border:1px dashed #9fe3ff55 !important;border-radius:999px !important;padding:6px 14px !important;font-size:13px;opacity:.8;display:inline-flex;gap:8px;align-items:baseline}
#bestiary .bhx .bbuybtn:hover:not(:disabled),#bestiary .bhx .bbuybtn:focus-visible{opacity:1;background:#ffffff14 !important}
#bestiary .bhx .bbuybtn:disabled{opacity:.4;cursor:default}
.bhx .bbuynote{font-size:12px;opacity:.6}`);

export function Hints({ kind, entry, page }) {
  useBus('wallet');
  const texts = hintTexts(kind, entry, page), wallet = enc.hooks.wallet;
  if (!texts) return null;
  const have = tiersBought(kind, entry.id), next = have + 1, price = have < TIERS ? priceOf(kind, entry, next) : 0;
  const owned = wallet ? Math.floor(wallet.n) : 0, afford = !!wallet && wallet.n >= price;
  return (
    <div class="bhx">
      {texts.slice(0, have).map((x, i) => <p key={i}><b>{t(TIER_TITLES[i])}</b>{x}</p>)}
      {have < TIERS && wallet ? (
        <div class="bbuy">
          <button class="bbuybtn" disabled={!afford} title={t('◎ {n} pearls', { n: owned.toLocaleString(locale()) })} onClick={() => buyHint(kind, entry)}>
            {t('Buy a hint')} <span>{'\u25CE'} {price.toLocaleString(locale())}</span>
          </button>
          <span class="bbuynote">{t('Hint {n} of {total} \u00b7 {what}', { n: next, total: TIERS, what: t(TIER_TITLES[have]) })}</span>
        </div>
      ) : null}
    </div>
  );
}
