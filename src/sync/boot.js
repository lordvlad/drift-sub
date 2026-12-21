/**
 * First import of main.js. With sync on, the folder is checked BEFORE any module reads its saved state (a newer game from another device is taken
 * and the page reloads; a game that has to be chosen is offered by the title screen). With sync off this file costs one localStorage read.
 * The wait is bounded: a slow provider never keeps the title screen from the player (the check then ends in the background).
 */
const WAIT_MS = 6000;
const on = (() => { try { const m = JSON.parse(localStorage.getItem('drift-sync') || 'null'); return !!(m && m.on === true); } catch { return false; } })();

export const syncBoot = on
  ? (async () => {
    try {
      const { getManager } = await import('./index.js');
      const m = getManager();
      return await Promise.race([m.startup(), new Promise((r) => setTimeout(() => { m.late = true; r('slow'); }, WAIT_MS))]);
    } catch (e) { console.warn('sync start-up failed', e); return 'down'; }
  })()
  : Promise.resolve('off');
export const syncIsOn = on;
await syncBoot;
