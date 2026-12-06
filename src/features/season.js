/**
 * The festive season: 1 Dec - 6 Jan by the player's local date. Festive hull decals (decal-art.js, group 'festive') can only be bought while it
 * runs; bought ones stay owned and usable all year. Debug override for testing: ?season=xmas forces the season on, ?season=off forces it off.
 * The season's year is the year it starts in (the days of January belong to the season that began the December before).
 */
const force = (() => { try { return new URLSearchParams(location.search).get('season'); } catch { return null; } })();
const KEY = 'drift-festive-note';

/** { on: whether festive decals are on sale, year: the season's year } */
export function festiveSeason(now = new Date()) {
  const m = now.getMonth(), d = now.getDate();
  const on = force === 'xmas' ? true : force === 'off' ? false : m === 11 || (m === 0 && d <= 6);
  return { on, year: m === 0 ? now.getFullYear() - 1 : now.getFullYear() };
}

/** One quiet line (through `say`, the game's message path) the first time a season's dive begins; remembered per season year in localStorage. */
export function announceFestive(say) {
  const { on, year } = festiveSeason();
  if (!on) return;
  try { if (localStorage.getItem(KEY) === String(year)) return; } catch {}
  say('Festive decals are in the sub\u2019s Skins this season', 7000);
  try { localStorage.setItem(KEY, String(year)); } catch {}
}
