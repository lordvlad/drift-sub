/**
 * Body of the Commissions panel (Preact). `api` is game.commissions (state + decline, see commissions.js); the data lives there, the bus event
 * 'commissions' (any change of the list: snapshot, sold, decline, refill, validate) and 'records' (a new record of a hidden game) re-render it.
 */
import { useState } from 'preact/hooks';
import { t, locale } from '../i18n.js';
import { addStyle } from '../ui.js';
import { Tabs, useBus, useRegistry } from '../ui/index.js';
import { CLIENTS, commissionText, commissionTitle, flavorText } from './commission-gen.js';
import { recordSections } from './records-ui.jsx';

addStyle(`.ccard{border:1px solid #9fe3ff33;background:#ffffff0d;border-radius:16px;padding:14px 16px;margin:12px 0}
.ccard.done{border-color:#ffd21f88;background:#ffd21f12}.ccard .cclient{font-size:12px;letter-spacing:.06em;text-transform:uppercase;opacity:.6}
.ccard .ctitle{font-size:18px;margin:4px 0 2px}.ccard .creq{font-size:14px;opacity:.85;margin:2px 0}.ccard .cflav{font-size:13px;opacity:.7;font-style:italic}
.ccard .cfoot{display:flex;align-items:center;gap:10px;margin-top:10px;font-size:13px;flex-wrap:wrap}.ccard .cfoot .sp{flex:1}
.cintro{opacity:.7;font-size:13px;margin:4px 0 0}.cempty{text-align:center;opacity:.75;margin:48px 0}`);

const TABS = [{ id: 'req', label: 'Requests' }, { id: 'rec', label: 'Records' }];

function Card({ c, onDecline }) {
  const done = c.status === 'done';
  return (
    <div class={'ccard' + (done ? ' done' : '')}>
      <div class="cclient">{t(CLIENTS[c.client]?.name || c.client)}</div>
      <div class="ctitle">{commissionTitle(c)}</div>
      <div class="creq">{commissionText(c)}</div>
      <div class="cflav">{t('\u201C{text}\u201D', { text: flavorText(c) })}</div>
      <div class="cfoot">
        <span class="gold">{t('+{n} %', { n: Math.round(c.bonus * 100) })}</span>
        {done
          ? <span>{t('Photographed \u2013 sell that snapshot to collect it.')}</span>
          : <><span class="sp"></span><button class="decline" onClick={onDecline}>{t('Not now')}</button></>}
      </div>
    </div>
  );
}

function Requests({ api }) {
  const slots = api.state.slots;
  return (
    <>
      <p class="cintro">{t('Requests for photographs. Take a picture that fits, then sell that very picture: the percentage on the card is added to its price, so your best shot earns the most. No hurry \u2013 new requests arrive while you dive.')}</p>
      {slots.length ? slots.map((c, i) => <Card key={c.id} c={c} onDecline={() => api.decline(i)} />) : <p class="cempty">{t('No requests yet \u2013 they arrive while you dive')}</p>}
    </>
  );
}

/** every hidden game stays secret until it has a record (its section's has()) */
function Records() {
  useBus('records');
  const shown = useRegistry(recordSections).filter((s) => s.has());
  return shown.length ? shown.map((s) => <s.View key={s.id} />) : <p class="cintro">{t('Nothing here yet. Some things in the sea are worth a second look.')}</p>;
}

export function Commissions({ api }) {
  const [tab, setTab] = useState('req');
  useBus('commissions');
  return (
    <>
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      <div>{tab === 'rec' ? <Records /> : <Requests api={api} />}</div>
    </>
  );
}
