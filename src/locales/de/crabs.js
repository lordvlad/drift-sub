import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna pages of the shallow-water crabs (src/groups/crabs.js) and their ★★★ hints. Key = species id. */
registerContent('de', 'fauna', {
  lightfoot: {
    name: 'Klippenkrabbe', gender: 'f',
    text: [
      'Die Klippenkrabbe, auch Rote Klippenkrabbe oder Sally Lightfoot genannt, lebt an felsigen Küsten des östlichen Pazifiks, von Mexiko bis Peru und Chile und auf den Galapagosinseln, sowie in Teilen des tropischen Atlantiks. Der Panzer eines erwachsenen Tieres ist etwa 7 bis 9\u00a0cm breit und leuchtend rot und orange mit gelben und weißen Zeichen, die Scheren sind klein. Junge Krabben sind dunkelbraun, fast schwarz, und verschwinden so vor den Lavafelsen.',
      'Sie lebt dort, wo die Wellen brechen: auf nassen Felsen über der Wasserlinie, in Gezeitentümpeln und knapp unter der Oberfläche. Sie gehört zu den schnellsten und flinksten Krabben überhaupt. Seitwärts rennt sie über Fels und steile Wände, springt über kleine Lücken und drückt sich bei einer anrollenden Welle regungslos in eine Spalte. Ihre Augen auf kurzen Stielen sehen rundum, und beim kleinsten Alarm huscht sie in eine Felsritze.',
      'Meist weidet sie Algen ab und schabt sie mit ihren kleinen Scheren vom Fels; sie frisst aber auch kleine Tiere und alles Tote, das sie findet. Oft arbeiten mehrere von ihnen am selben Küstenstreifen, und zum Ruhen drängen sie sich in Spalten.',
    ],
    fun: 'Auf den Galapagosinseln klettern Klippenkrabben auf Meerechsen und lesen ihnen Zecken und tote Haut ab. Der Leguan hält für diesen Dienst still.',
  },
  spidercrab: {
    name: 'Japanische Riesenkrabbe', gender: 'f',
    text: [
      'Die Japanische Riesenkrabbe hat die längsten Beine aller lebenden Gliederfüßer. Ihre Beine spannen von Scherenspitze zu Scherenspitze etwa 3,7\u00a0m, ihr Panzer ist rund 40\u00a0cm breit, und ein großes Tier wiegt bis zu 19\u00a0kg. Die Männchen sind am größten und haben Scheren, die länger sind als ihre Beine. Der Panzer ist orange und mit kleinen Höckern und weißen Flecken bedeckt, die Beine sind weiß gebändert.',
      'Sie lebt am Meeresboden des Pazifiks vor Japan, meist auf felsigem Grund und sandigen Hängen zwischen etwa 50 und 300\u00a0m, manchmal tiefer. Im Frühling steigen die Weibchen in flacheres Wasser auf, rund 50\u00a0m, um ihre Eier abzulegen. Sie geht langsam und gleichmäßig auf den Spitzen ihrer Beine und frisst Tierleichen, Muscheln und Pflanzen, die sie mit den Scheren aufnimmt.',
      'Die Krabbe ist sanft, nicht gefährlich. Fühlt sie sich bedroht, hebt sie ihre langen Arme und hält sie weit auseinander, was sie noch größer wirkt, und sie weicht nur zurück, wenn die Gefahr näher kommt. Junge Krabben bedecken ihren Panzer zur Tarnung mit Schwämmen und anderen kleinen Tieren. Eine Riesenkrabbe kann viele Jahrzehnte alt werden, und in Japan ist der Fang in der Fortpflanzungszeit eingeschränkt.',
    ],
    fun: 'Mit ihrer Beinspannweite ist die Japanische Riesenkrabbe der größte Gliederfüßer der Welt, obwohl ihr Körper nur so groß ist wie ein Essteller.',
  },
  hermitcrab: {
    name: 'Einsiedlerkrebs', gender: 'm',
    text: [
      'Der Gemeine Einsiedlerkrebs lebt an den Küsten Nordwesteuropas, vom Nordpolarmeer bis zur Atlantikküste Spaniens, auf Sand, Schlick und Kies, von der Gezeitenlinie bis über hundert Meter tief. Er wird bis etwa 10\u00a0cm lang. Anders als eine echte Krabbe hat er einen weichen, eingerollten Hinterleib ohne Panzer; deshalb zieht er in ein leeres Schneckenhaus und trägt es überallhin, und nur Kopf, Scheren und die vorderen beiden Beinpaare schauen heraus.',
      'Der Hinterleib passt zur Windung des Hauses und hält sich innen mit einem Haken fest. Die rechte Schere ist größer als die linke, und zieht sich der Krebs zurück, verschließt er das Haus damit wie mit einer Tür. Bei der ersten Gefahr verschwindet er im Haus und kommt langsam wieder heraus, wenn alles ruhig ist. Er frisst fast alles: Tierreste, Abfälle und Stückchen von Algen.',
      'Wächst der Krebs, braucht er ein größeres Haus, und gute Häuser sind knapp, also prüfen Einsiedlerkrebse Gehäuse mit den Scheren genau und streiten manchmal darum. Oft stellen sie sich in einer Reihe auf, jeder wartet auf ein größeres Haus. Taucht eines auf, tauschen sie nacheinander die Wohnungen, die ganze Reihe entlang.',
    ],
    fun: 'Einsiedlerkrebse ziehen in einer Umzugskette um: Findet einer ein größeres Gehäuse und zieht ein, übernimmt der Nächste in der Reihe sein altes, und so weiter, sodass eine ganze Schlange von Krebsen auf einmal ein neues Zuhause bekommt.',
  },
});

registerStrings('de', {
  'they gather where the waves wash the rocks': 'sie sammeln sich dort, wo die Wellen die Felsen umspülen',
  'On wet rocks and in the shallows': 'Auf nassen Felsen und im Flachwasser',
  'on wet rocks by the water and in the shallows': 'auf nassen Felsen am Wasser und im Flachwasser',
  'on wet rocks by the water, or on rocky reefs close to the surface': 'auf nassen Felsen am Wasser oder auf Felsriffen dicht unter der Oberfläche',
  'it stands tall for those who stay calm': 'sie richtet sich auf, wenn man ruhig bleibt',
  'a quiet street of tiny homes': 'eine ruhige Straße voller winziger Häuser',
});
