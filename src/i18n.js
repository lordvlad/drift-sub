/**
 * Localisation. English text is the source and the key: `t('lamps on')`. Other languages register dictionaries
 * (English string -> translated string) and content tables (per-entry overrides for encyclopedia pages etc.).
 *  - t(text, params?)       translate + fill `{name}` placeholders (works without a dictionary: params are still substituted)
 *  - lang()                 active language code ('en' | 'de'); chosen via localStorage 'drift-lang', else navigator.languages, else 'en'
 *  - setLang(code)          persists the choice and reloads the page (all UI is built once at start-up, so a reload is the cleanest switch)
 *  - registerStrings(code, dict)      merge a dictionary
 *  - registerContent(code, kind, table)   kind: 'fauna' | 'flora' | 'terrain' | 'wrecks' | ...; table: { entryId: { name?, sci?, hint?, text?: [..], fun?, facts?: [[label, value]], desc? } }
 *  - tc(kind, id)           content override for the active language (or null)
 *  - nameOf(kind, id, fallback)  localized display name of an entry
 *  - locale()               BCP-47 tag for Intl / toLocaleString
 */
export const LANGS = [{ code: 'en', label: 'English', native: 'English' }, { code: 'de', label: 'German', native: 'Deutsch' }];
const KEY = 'drift-lang';
const dicts = { en: {} }, content = {};

function detect() {
  try { const s = localStorage.getItem(KEY); if (s && LANGS.some((l) => l.code === s)) return s; } catch {}
  const prefs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en']);
  for (const p of prefs) { const c = String(p).toLowerCase().split('-')[0]; if (LANGS.some((l) => l.code === c)) return c; }
  return 'en';
}
let current = detect();
export const lang = () => current;
export const locale = () => (current === 'de' ? 'de-DE' : 'en-GB');
export const hasChosen = () => { try { return !!localStorage.getItem(KEY); } catch { return false; } };

export function setLang(code, { reload = true } = {}) {
  if (!LANGS.some((l) => l.code === code)) return;
  try { localStorage.setItem(KEY, code); } catch {}
  if (code === current) return;
  current = code; document.documentElement.lang = code;
  if (reload) location.reload();
}

export function registerStrings(code, dict) { Object.assign(dicts[code] ||= {}, dict); }
export function registerContent(code, kind, table) { ((content[code] ||= {})[kind] ||= {}); Object.assign(content[code][kind], table); }

const fill = (s, p) => (p ? s.replace(/\{(\w+)\}/g, (m, k) => (k in p ? String(p[k]) : m)) : s);
export function t(text, params) {
  const d = dicts[current];
  return fill((d && d[text]) || text, params);
}
export const tc = (kind, id) => (content[current] && content[current][kind] && content[current][kind][id]) || null;
export function nameOf(kind, id, fallback) { const c = tc(kind, id); return (c && c.name) || fallback; }

document.documentElement.lang = current;
