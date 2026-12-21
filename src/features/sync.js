/**
 * Device sync, page side (docs/sync-design.md): the one quiet 'Sync' entry on the title screen, the dialog it opens (sync-dialog.jsx), the calm messages,
 * and the late hook-up of the page lifecycle listeners (they must run AFTER the other modules' own save-on-hide handlers). All of the engine is
 * loaded only when sync is on or the entry is clicked; with sync off this feature adds one button and nothing else.
 */
import { registerIcons } from '../ui.js';
import { ib } from '../icons.js';
import { registerSetting } from '../settings.js';
import { bus } from '../bus.js';
import { config } from '../sync/manager.js';
import { getManager, setSay } from '../sync/index.js';
import { syncIsOn } from '../sync/boot.js';
import { openSyncDialog } from './sync-dialog.jsx';

registerIcons({ sync: 'M20 8a8 8 0 0 0-14.3-2.3 M5 3v4h4 M4 16a8 8 0 0 0 14.3 2.3 M19 21v-4h-4' });
registerSetting({ id: 'sync.delay', group: 'Sync', label: 'Wait after a change before saving to the sync folder (s)', type: 'number', min: 1, max: 120, step: 1, value: 25, apply: (v) => { config.debounce = v * 1000; } });

const intro = () => document.getElementById('intro');
const onTitle = () => { const i = intro(); return !!i && !i.classList.contains('gone'); };

export default {
  name: 'sync',
  init(game) {
    setSay((m) => game.say(m));
    registerSetting({ id: 'sync.now', group: 'Sync', label: 'Save to the sync folder and look for a newer game now', type: 'action', button: 'Sync now', run: () => { if (syncIsOn) getManager().syncNow(); } });
    const row = document.getElementById('introLinks') || intro();
    if (row) {
      const b = document.createElement('button'); b.id = 'syncBtn'; b.type = 'button'; ib(b, 'sync', 'Sync between devices');
      b.addEventListener('click', () => openSyncDialog());
      row.appendChild(b);
    }
    try { const note = sessionStorage.getItem('drift-sync-note'); if (note) { sessionStorage.removeItem('drift-sync-note'); setTimeout(() => game.say(note === 'restored' ? 'Your game was restored from the folder.' : 'Loaded the newer game from the sync folder.'), 1800); } } catch { /* no session storage */ }
    if (!syncIsOn) return;
    const m = getManager();
    m.attachLifecycle();
    const offer = () => { if (m.status.plan && onTitle()) { openSyncDialog(); return true; } return false; };
    if (!offer()) { const off = bus.on('sync', () => { if (offer()) off(); }); }   // a slow folder check can end after the title screen is up
  },
};
