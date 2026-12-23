import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna pages of the fish and sharks of the mangrove coast (src/groups/mangrove-fish.js), their zone / hint phrases and the three-star hints. Key = species id. */
registerContent('de', 'fauna', {
  archerfish: {
    name: 'Gebänderter Schützenfisch', gender: 'm',
    text: [
      'Der Gebänderte Schützenfisch ist ein silberner Fisch mit fünf schwarzen Sätteln auf dem Rücken und einem Maul, das leicht nach oben zeigt. Er lebt in den Brackwasserkanälen und Flachwasserzonen der Mangrovenküsten, und kleine Schwärme ziehen knapp unter der Oberfläche dahin, oft dicht an den Stelzwurzeln, die Augen nur wenige Zentimeter unter der Wasserlinie.',
      'Er jagt wie kein anderer Fisch im Meer. Entdeckt er ein Insekt auf einem Blatt oder einer Wurzel über dem Wasser, drückt er die Zunge gegen eine Rinne im Gaumen, sodass ein Rohr entsteht, und schlägt die Kiemendeckel zu. Ein dünner Wasserstrahl schießt hervor, und ein guter Schuss wirft das Insekt von seinem Sitz ins Wasser, wo die Fische schon warten. Der Fisch zielt durch die Wasseroberfläche, an der sich das Licht bricht, und trifft trotzdem.',
      'Junge Fische verfehlen oft und üben. Erwachsene treffen ein Ziel von der Größe einer Münze aus ein bis zwei Metern Entfernung, und die besten lernen abzuschätzen, wohin die Beute fällt, damit der Schwarm an der richtigen Stelle ist, wenn sie landet. Sie halten dicht zusammen und beobachten einander, und Fische, die nur zuschauen, lernen den Trick von den Schützen.',
    ],
    fun: 'Ein Schützenfisch passt die Kraft seines Strahls an die Größe des Ziels an und formt das Wasser so, dass es kurz vor dem Treffer zu einem dicken Tropfen anschwillt, der härter trifft, als der Strahl zu Beginn könnte.',
  },
  nurseryfish: {
    name: 'Mangrovenbrut', gender: 'f', sci: 'Lutjanus griseus (Jungfische) und andere Brutfische',
    text: [
      'Schau dich im Wasser zwischen den Wurzeln einer Mangrove genau um, und du siehst Wolken winziger silberner Fische, kaum länger als ein Fingerglied. Es sind die Jungen von Schnappern, Grunzern und vielen anderen Riff- und Meeresfischen, die die ersten Monate ihres Lebens im geschützten Flachwasser der Mangroven verbringen, bevor sie zu den Riffen hinausziehen.',
      'Das Wurzelgewirr ist die beste Kinderstube im Meer. Große Jäger passen nicht zwischen die Wurzeln, das Wasser ist warm, Schlamm und Wurzeln bieten reichlich winzige Tiere zum Fressen, und die Brut schlüpft beim ersten Anzeichen von Gefahr in jede Lücke. Jeder Fisch im Ball behält seine Nachbarn im Auge: Dreht einer ab, folgen alle im Augenblick, und beim Schwenken blitzen ihre Flanken im Licht wie eine Handvoll Münzen.',
      'Trotzdem wird das Flachwasser von Reihern, Tarpunen, Schnappern und jungen Haien beobachtet, und nur wenige der Jungfische überleben bis zum Erwachsenenalter. Die, die es schaffen, nehmen die Mangrove mit: Viele Fische an einem Riff einen Kilometer vor der Küste haben ihr erstes Jahr in ihren Wurzeln verbracht.',
    ],
    fun: 'Forschende haben herausgefunden, dass ein Riff mit gesunder Mangrovenküste in der Nähe von manchen Arten mehr als doppelt so viele Fische beherbergen kann wie ein Riff ohne, weil die Jungfische einen Ort zum Aufwachsen haben.',
  },
  tarpon: {
    name: 'Atlantischer Tarpun', gender: 'm',
    text: [
      'Der Atlantische Tarpun ist ein alter und sehr großer Fisch: ein silberner Riese von bis zu zweieinhalb Metern und mehr als hundert Kilo, mit münzgroßen Schuppen, einem hohen, flachen Körper, einem großen Auge und einem Maul, das nach oben öffnet. Der letzte Strahl der Rückenflosse ist zu einem langen Faden ausgezogen, der wie ein Band hinter ihm herweht. Ein Tarpun sieht fast so aus wie seine Vorfahren vor hundert Millionen Jahren.',
      'Tarpune streifen allein oder zu zweit durch die Kanäle und an den Rändern der Mangrovenflächen und jagen Fische und Krabben. Sie können Luft atmen wie Wasser: Eine umgebaute Schwimmblase arbeitet wie eine Lunge, sodass ein Tarpun im warmen, sauerstoffarmen Wasser eines Mangrovenkanals ab und zu aufsteigt, sich an der Oberfläche rollt und einen Schluck Luft nimmt, mit Platschen und einem silbernen Blitz. Abends und im Morgengrauen folgen die Rollen dicht aufeinander.',
      'Gehakte Tarpune springen immer wieder, manchmal zwei Meter hoch aus dem Wasser, und schütteln den Kopf, um den Haken loszuwerden. Deshalb gehören sie zu den berühmtesten Sportfischen der Welt. Sie wachsen langsam und werden ein halbes Jahrhundert alt. Die Jungen verbringen ihre ersten Jahre im Flachwasser der Mangroven.',
    ],
    fun: 'Ein junger Tarpun sieht zunächst gar nicht wie ein Fisch aus: Er schlüpft als glasklare, bandförmige Larve, die im offenen Meer treibt, und wird eine Weile sogar kürzer, bevor er zum Fisch heranwächst und in einen Mangrovenkanal schwimmt.',
  },
  lemonpup: {
    name: 'Junger Zitronenhai', gender: 'm', sci: 'Negaprion brevirostris (Jungtier)',
    text: [
      'Der Zitronenhai ist ein gedrungener, gelbbrauner Hai, der seinen Namen von seiner Farbe hat, die zum sandigen Grund seines Flachwassers passt. Erwachsene werden bis zu drei Meter lang, die Jungen sind bei der Geburt nur etwa einen halben Meter lang, und sie bleiben die ersten Jahre im sicheren Flachwasser der Mangrovenküsten, das damit ihre Kinderstube ist. Achte auf die zwei fast gleich großen Rückenflossen, den flachen, stumpfen Kopf und die ruhige Art zu schwimmen.',
      'Ein Rudel Jungtiere zieht langsam um eine Stelle der Fläche, jedes auf seiner eigenen Bahn, und jagt kleine Fische und Krabben in nur ein bis zwei Metern tiefem Wasser. Die Wurzeln und das flache Wasser halten große Haie fern, aber die Jungen sind scheu vor allem Großen, das sich schnell bewegt, und flüchten sofort zu den Wurzeln. Sobald es wieder still ist, kommen sie zurück.',
      'Zitronenhaie gehören zu den am besten erforschten Haien: Sie kehren zu der Mangrovenküste zurück, an der sie geboren wurden, um ihre eigenen Jungen zu bekommen, oft nach zehn Jahren und mehr. Ihre Zahl sinkt, und der Verlust der Mangroven ist einer der Gründe dafür.',
    ],
    fun: 'Ein junger Zitronenhai kommt lebend zur Welt, in einem Wurf von vier bis siebzehn Tieren, und schwimmt sofort allein davon. Er hat einen feinen Sinn für elektrische Felder und spürt das Zucken eines im Sand versteckten Fisches.',
  },
});

registerStrings('de', {
  // species places (the zone chips and the hint shop of locked pages)
  'In the mangrove creeks': 'In den Mangrovenkanälen',
  'Under the mangrove roots': 'Unter den Mangrovenwurzeln',
  'At the mangrove channels': 'An den Mangrovenkanälen',
  'On the mangrove flats': 'Auf den Mangrovenflächen',
  'in the creeks and shallows of mangrove coasts': 'in den Kanälen und im Flachwasser von Mangrovenküsten',
  'among the roots of mangrove coasts': 'zwischen den Wurzeln von Mangrovenküsten',
  'in the channels and along the rim of mangrove flats': 'in den Kanälen und am Rand von Mangrovenflächen',
  'in the shallow flats of mangrove coasts': 'auf den flachen Wattflächen von Mangrovenküsten',
  'along mangrove coasts, just under the surface of the creeks': 'an Mangrovenküsten, knapp unter der Oberfläche der Kanäle',
  'in the shallow water between the roots, close to the land': 'im flachen Wasser zwischen den Wurzeln, nah am Land',
  'near the surface, along the channels and the edge of a mangrove flat': 'nah an der Oberfläche, entlang der Kanäle und am Rand einer Mangrovenfläche',
  'over the shallow flat of a mangrove coast, among the roots': 'über der flachen Fläche einer Mangrovenküste, zwischen den Wurzeln',
  // the three-star hints (kept vague)
  'it spits at what it cannot reach': 'es spuckt nach dem, was es nicht erreichen kann',
  'a school keeps close under the roots, and flashes together at dusk': 'ein Schwarm hält sich dicht unter den Wurzeln und blitzt in der Dämmerung gemeinsam auf',
  'it comes up for air, and for the light': 'es kommt zum Luftholen hoch, und für das Licht',
  'they circle quietly where the roots keep the big ones out': 'sie ziehen ruhig ihre Kreise, wo die Wurzeln die Großen fernhalten',
});
