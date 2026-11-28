import { registerStrings } from '../../i18n.js';

// Encyclopedia shell, pages, 3D viewer, star hints and toasts. '\u00a0' = non-breaking space (before units).
registerStrings('de', {
  // tabs and chrome
  'Fauna': 'Fauna',
  'Flora': 'Flora',
  'Wrecks': 'Wracks',
  'Terrain': 'Gelände',
  'Close encyclopedia': 'Enzyklopädie schließen',
  'All pages': 'Alle Seiten',
  'Previous page': 'Vorherige Seite',
  'Next page': 'Nächste Seite',
  '{n} / {total} discovered': '{n} / {total} entdeckt',
  '{n} / {total} discovered · {stars} / {max} \u2605': '{n} / {total} entdeckt · {stars} / {max} \u2605',
  'No. {n} / {total}': 'Nr. {n} / {total}',
  'Page {n}: not yet found': 'Seite {n}: noch nicht gefunden',
  'Page {n}: not yet photographed': 'Seite {n}: noch nicht fotografiert',
  '{n} of 3 stars': '{n} von 3 Sternen',
  '{name} \u00b7 {n} of 3 stars': '{name} \u00b7 {n} von 3 Sternen',

  // locked pages
  'Page {no} — undiscovered': 'Seite {no} — unentdeckt',
  'Photograph this animal with the viewfinder to unlock its page.': 'Fotografiere dieses Tier mit dem Sucher, um seine Seite freizuschalten.',
  'Photograph this with the viewfinder to unlock its page.': 'Fotografiere es mit dem Sucher, um die Seite freizuschalten.',
  'It lives around {a}–{b} m and is rare.': 'Es lebt in etwa {a}–{b}\u00a0m Tiefe und ist selten.',
  'It lives around {a}–{b} m.': 'Es lebt in etwa {a}–{b}\u00a0m Tiefe.',
  'Photograph this plant, coral or reef organism, close enough to fill a fair part of the frame, to unlock the page.': 'Fotografiere diese Pflanze, Koralle oder dieses Riffwesen nah genug, sodass es einen guten Teil des Bildes füllt, um die Seite freizuschalten.',
  'A famous wreck: find it and photograph it from close by, with the whole ship well inside the frame, to unlock this page. A faint brass bell marks the rare ones.': 'Ein berühmtes Wrack: Finde es und fotografiere es aus der Nähe, sodass das ganze Schiff gut im Bild ist, um diese Seite freizuschalten. Ein leises Messingglöckchen verrät die seltenen.',
  'Photograph this kind of place, with the landform or the surroundings clearly in frame, to unlock the page.': 'Fotografiere diese Art von Ort, sodass die Landform oder die Umgebung deutlich im Bild ist, um die Seite freizuschalten.',

  // page content
  'Depth {a}–{b} m': 'Tiefe {a}–{b}\u00a0m',
  'Rare': 'Selten',
  'First photographed {date}': 'Erstmals fotografiert am {date}',
  'Your snapshot': 'Dein Schnappschuss',
  'Depth': 'Tiefe',
  'Your snapshot could not be kept (device storage is full)': 'Dein Schnappschuss konnte nicht gespeichert werden (Gerätespeicher voll)',
  'Photo via {link}': 'Foto über {link}',
  'Wikipedia / Wikimedia Commons': 'Wikipedia / Wikimedia Commons',
  'loading…': 'lädt …',
  'image unavailable': 'Bild nicht verfügbar',
  'web image unavailable (offline?)': 'Webbild nicht verfügbar (offline?)',
  '{name} (photo)': '{name} (Foto)',
  'Fun fact': 'Wusstest du?',
  'Wikipedia': 'Wikipedia',
  'Wikipedia (DE)': 'Wikipedia (DE)',
  'Wikipedia (EN)': 'Wikipedia (EN)',
  'iNaturalist': 'iNaturalist',
  'FishBase': 'FishBase',

  // stars
  'Every star earned.': 'Alle Sterne verdient.',
  'Next star: a closer, sharper portrait?': 'Nächster Stern: ein näheres, schärferes Porträt?',
  'Next star: something special?': 'Nächster Stern: etwas Besonderes?',
  'Next star: something special? ({hint})': 'Nächster Stern: etwas Besonderes? ({hint})',
  'a giant among giants': 'ein Riese unter Riesen',
  'it is rarely seen at all': 'es lässt sich nur selten blicken',
  'it is not always alone': 'es ist nicht immer allein',
  'a family affair': 'eine Familienangelegenheit',
  'the more the merrier': 'je mehr, desto besser',
  'it loves the big architecture of the sea': 'es liebt die große Architektur des Meeres',
  'dinner is served?': 'das Essen ist angerichtet?',
  'company is not always friendly': 'Gesellschaft ist nicht immer freundlich',
  'it likes the dark, and lights of its own': 'es mag die Dunkelheit \u2013 und eigene Lichter',
  'it belongs somewhere particular': 'es gehört an einen ganz bestimmten Ort',

  // 3D viewer
  'View in 3D': 'In 3D ansehen',
  'Earn 3 stars to inspect it in 3D': 'Verdiene 3 Sterne, um es in 3D zu betrachten',
  'Reset view': 'Ansicht zurücksetzen',
  'Close 3D view': '3D-Ansicht schließen',
  'Drag to turn · pinch or scroll to zoom · double-tap to reset': 'Ziehen zum Drehen · Zoomen per Pinch oder Scrollen · Doppeltippen zum Zurücksetzen',
  '3D view is not available on this device': 'Die 3D-Ansicht ist auf diesem Gerät nicht verfügbar',

  // toasts
  'New page: {name}': 'Neue Seite: {name}',
  'New page: {name} +\u25CE{grant}': 'Neue Seite: {name} +\u25CE{grant}',
  '{name} {stars} +\u25CE{grant}': '{name} {stars} +\u25CE{grant}',
});
