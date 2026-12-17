import { registerStrings } from '../../i18n.js';

// German strings: photos taken at / above the surface (album text), the new commissions that ask for surface subjects, and the logbook's leap and island counters.
const N = '\u00a0';

registerStrings('de', {
  // album description of a snapshot
  'at the surface · {phase} · {state} seas': 'an der Oberfläche · {phase} · Seegang: {state}',
  '{h} m above the waves · {phase} · {state} seas': '{h}' + N + 'm über den Wellen · {phase} · Seegang: {state}',

  // logbook
  'Leaps': 'Sprünge',
  'Highest leap': 'Höchster Sprung',
  'Islands seen': 'Gesehene Inseln',

  // commissions: texts, short titles, client lines
  'A seabird in the frame, sharp': 'Ein Seevogel im Bild, scharf',
  'A whale breaching, clear of the water': 'Ein Wal beim Sprung, ganz aus dem Wasser',
  'An island at dusk, in the frame': 'Eine Insel in der Abenddämmerung im Bild',
  'Dolphins leaping clear of the water': 'Delfine, die aus dem Wasser springen',
  'Seabird': 'Seevogel',
  'Breaching whale': 'Springender Wal',
  'Island at dusk': 'Insel im Abendlicht',
  'Porpoising dolphins': 'Springende Delfine',
  'Gulls and boobies are on every postcard of the sea, and we have no picture.': 'Möwen und Tölpel sind auf jeder Postkarte vom Meer, nur wir haben kein Bild.',
  'Our seabird survey needs a record from the water line.': 'Für unsere Seevogelzählung fehlt eine Aufnahme von der Wasserlinie.',
  'A breach lasts a heartbeat. Nobody on our boats ever has the camera ready.': 'Ein Sprung dauert einen Herzschlag. Auf unseren Booten hat nie jemand die Kamera bereit.',
  'A whale in mid-air is our cover, if anyone can catch it.': 'Ein Wal mitten in der Luft ist unser Titelbild, wenn ihn jemand einfängt.',
  'An island in the last light: that is the opening spread.': 'Eine Insel im letzten Licht: das ist unsere Eröffnungsdoppelseite.',
  'We chart these islands by day. We have never seen one at dusk.': 'Wir kartieren diese Inseln bei Tag. Bei Dämmerung hat noch keiner von uns eine gesehen.',
  'Our visitors ask if dolphins really fly. Show them.': 'Unsere Besucher fragen, ob Delfine wirklich fliegen. Zeig es ihnen.',
  'Dolphins mid-leap, with the whole sea behind them: a happy page.': 'Delfine mitten im Sprung, das ganze Meer dahinter: eine fröhliche Seite.',
});
