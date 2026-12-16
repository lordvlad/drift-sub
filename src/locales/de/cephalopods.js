import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna pages of the chambered nautilus and the blue-ringed octopus (src/groups/cephalopods.js) and their ★★★ hints. Key = species id. */
registerContent('de', 'fauna', {
  nautilus: {
    name: 'Perlboot', gender: 'n',
    text: [
      'Das Perlboot ist ein Kopffüßer, der sein Gehäuse außen trägt. Die Schale, bis etwa 20\u00a0cm groß, ist eine fast vollkommene Spirale, cremeweiß mit rostbraunen Streifen über dem Rücken. Innen ist sie durch dünne Wände in Kammern geteilt, und das Tier lebt nur in der letzten und größten. Es bewohnt die Außenhänge von Korallenriffen im Indopazifik, von der Andamanensee bis Fidschi und vom Süden Japans bis zum Great Barrier Reef.',
      'Die älteren Kammern sind mit Gas und etwas Flüssigkeit gefüllt, und ein dünner Schlauch, der Sipho, erlaubt dem Perlboot, das Mischverhältnis zu ändern und wie ein U-Boot schwerelos im Wasser zu schweben. Meist hält es sich in mehreren hundert Metern Tiefe auf und steigt vermutlich nachts in flacheres Wasser auf, um Krebse, Garnelen und Aas zu fressen, die es mit seinen etwa 90 klebrigen Tentakeln ohne Saugnäpfe erschnüffelt. Seine Augen sind einfache Lochkameras ohne Linse.',
      'Statt einer Flosse hat es einen Trichter. Das Perlboot stößt Wasser stoßweise aus und kommt deshalb in langsamen Schüben voran statt in gleichmäßigem Gleiten. Die Streifen sind Tarnung: oben dunkel, um mit der Tiefe zu verschmelzen, unten hell, um mit dem Licht von oben zu verschmelzen. Die Gruppe der Nautiliden hat sich seit rund 500 Millionen Jahren kaum verändert, doch die Schale ist als Schmuck begehrt, und der Handel mit Perlbooten ist heute beschränkt.',
    ],
    fun: 'Wächst ein Perlboot aus seiner Schale heraus, baut es eine neue Kammer und mauert die alte zu. Eine ausgewachsene Schale hat rund dreißig, und jede ist ein dichter Auftriebstank.',
  },
  blueringed: {
    name: 'Blauring-Krake', gender: 'm',
    text: [
      'Der Große Blauringkrake ist ein kleines, stilles Tier, mit Armen nicht länger als eine Hand, und eines der giftigsten Lebewesen des Meeres. Er lebt im flachen Wasser des westlichen Pazifiks, von Japan bis Nordaustralien, auf Sand, Geröll und Riffdächern und versteckt sich in Spalten, leeren Muscheln und sogar in Flaschen und Dosen.',
      'Meistens ist er sandgelb bis braun, gefleckt und gebändert, und kriecht kaum beachtet über den Boden. Fühlt er sich bedroht, verändert er sich in Sekundenbruchteilen: Die Haut dunkelt nach, und gut sechzig Ringe auf Körper und Armen leuchten in strahlendem, schillerndem Blau. Jeder Ring misst nur wenige Millimeter, und die Farbe ist kein Pigment, sondern entsteht in Stapeln spiegelnder Schichten, die nur blaues und grünes Licht zurückwerfen. Es ist eine unmissverständliche Warnung.',
      'Die Warnung ist ehrlich. Sein Speichel enthält Tetrodotoxin, dasselbe Gift wie beim Kugelfisch. Der Biss ist schmerzlos, doch das Gift kann einen Menschen binnen Minuten lähmen, und ein Gegenmittel gibt es nicht. Der Krake setzt es gegen Krabben und kleine Fische ein, die er jagt, und beißt nur, wenn man ihn aufhebt oder auf ihn tritt. Ein Weibchen trägt seine 60 bis 100 Eier etwa einen Monat lang unter den Armen.',
    ],
    fun: 'Das Gift stellt der Krake nicht selbst her. Das tun Bakterien in seinen Speicheldrüsen, und jeder Blitz der blauen Ringe dauert nur etwa eine Drittelsekunde.',
  },
});

registerStrings('de', {
  'it rises from the dark when the light is gone': 'es steigt aus dem Dunkel auf, wenn das Licht schwindet',
  'a warning, if you dare to provoke it': 'eine Warnung, wenn du dich traust, es zu reizen',
});
