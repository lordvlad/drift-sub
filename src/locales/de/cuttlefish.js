import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna page of the common cuttlefish (src/groups/cuttlefish.js) and its ★★★ hint. Key = species id. */
registerContent('de', 'fauna', {
  cuttlefish: {
    name: 'Gemeiner Tintenfisch', gender: 'm',
    text: [
      'Der Gemeine Tintenfisch, auch Gemeine Sepia genannt, ist ein gedrungener, flacher Kopffüßer der Flachmeere im östlichen Atlantik, in der Nordsee und im Mittelmeer. Sein ovaler Mantel ist 25 bis 45\u00a0cm lang und von einem durchgehenden Flossensaum umgeben, der wie ein Rock wellt: Damit schwebt er, gleitet rückwärts und steht regungslos über Sand und Seegras. Um den Schnabel stehen acht kurze Arme und zwei lange, versteckte Fangarme, und seine Augen haben eigenartige W-förmige Pupillen.',
      'Seine Haut ist eine lebende Leinwand. Millionen von Farbzellen und spiegelnden Schichten lassen ihn Farbe, Muster und sogar Oberflächenstruktur in Sekundenbruchteilen wechseln. Sitzt er still, gleicht er sich dem Meeresboden mit einer gefleckten Tarnung an; schleicht er sich an Beute an, lässt er dunkle Bänder wie ziehende Wolken über den Körper laufen, und erschrickt er, blitzt er fast schwarz auf. Tintenfische scheinen farbenblind zu sein und treffen Farben trotzdem erstaunlich genau.',
      'Der Gemeine Tintenfisch jagt Garnelen, Krebse und kleine Fische, indem er sich anpirscht und seine beiden Fangarme blitzschnell vorschnellen lässt. Kommt ihm ein größeres Tier zu nah, läuft er dunkel an, stößt eine Wolke Sepia-Tinte als Köder aus und schießt rückwärts davon, indem er Wasser aus seinem Trichter presst. Tintenfische sind neugierig und wenden sich einem Taucher oft zu und winken mit den Armen, wenn dieser ruhig und langsam bleibt.',
    ],
    fun: 'Die helle, kreidige „Schulp“ im Inneren eines Tintenfischs ist ein Auftriebstank aus winzigen gasgefüllten Kammern. Und das dunkelbraune Pigment seiner Tinte hat uns die Farbe Sepia geschenkt.',
  },
});

registerStrings('de', {
  'two of a kind, in colourful conversation': 'zwei von der gleichen Sorte im bunten Zwiegespräch',
});
