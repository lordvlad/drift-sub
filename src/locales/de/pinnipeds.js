import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna pages of the pinnipeds (src/groups/pinnipeds.js) and their ★★★ hints. Key = species id. */
registerContent('de', 'fauna', {
  seal: {
    name: 'Seehund', gender: 'm',
    text: [
      'Der Seehund ist die am weitesten verbreitete Robbe der Nordhalbkugel. Er lebt an Felsküsten, in Flussmündungen und auf Sandbänken von den Küsten des Atlantiks und des Pazifiks bis an den Rand der Arktis. Als echte Robbe hat er keine äußeren Ohrmuscheln, nur kleine Öffnungen hinter den Augen, dazu einen runden Kopf mit kurzer, hundeartiger Schnauze und große, dunkle, feuchte Augen.',
      'Sein Fell ist silbergrau bis braun mit dunklen Flecken, ein Muster, das so einzigartig ist wie ein Fingerabdruck. Erwachsene Tiere werden 1,4 bis 1,9\u00a0m lang und bis zu etwa 130\u00a0kg schwer. Im Wasser schwimmt der Seehund, indem er die Hinterflossen von einer Seite zur anderen schwingt, während die kurzen, bekrallten Vorderflossen steuern. An Land kann er die Hinterflossen nicht nach vorn drehen und robbt auf dem Bauch voran.',
      'Seehunde jagen allein nach Fischen, Tintenfischen und Krebstieren, meist in den oberen paar Dutzend Metern, und können über eine halbe Stunde unten bleiben. Bei Ebbe ruhen sie auf trockenfallenden Sandbänken und Felsen. Neugierig und ein bisschen kühn, schwimmen sie oft auf Taucher zu, umkreisen sie in einigem Abstand und beobachten sie mit dem Kopf knapp über der Wasseroberfläche.',
    ],
    fun: 'Ein Seehund kann der Spur eines Fisches folgen, der vor einer halben Minute vorbeigeschwommen ist: Seine Schnurrhaare lesen die winzigen Wirbel im Wasser. Seine Jungen können schon wenige Stunden nach der Geburt schwimmen.',
  },
  sealion: {
    name: 'Kalifornischer Seelöwe', gender: 'm',
    text: [
      'Der Kalifornische Seelöwe ist der Seelöwe, den die meisten kennen: schlank, schokoladenbraun, laut und unermüdlich verspielt. Anders als echte Robben hat er kleine äußere Ohrmuscheln, einen langen Hals, eine spitze Schnauze und sehr lange Vorderflossen. Er lebt an der Pazifikküste Nordamerikas von British Columbia bis Mexiko und ruht in bellenden Scharen auf Felsen, Molen und Bojen.',
      'Er schwimmt, indem er mit den Vorderflossen durchs Wasser „fliegt“ und mit den Hinterflossen steuert; in einem Spurt erreicht er etwa 40\u00a0km/h. An Land lassen sich die Hinterflossen unter den Körper nach vorn drehen, sodass er gehen und sogar rennen kann. Erwachsene Bullen, bis zu etwa 2,4\u00a0m lang und 350\u00a0kg schwer, bekommen auf der Stirn einen hohen, hellen Höcker, den Scheitelkamm; die Weibchen sind kleiner und schlanker.',
      'Seelöwen jagen Fische und Tintenfische, oft in Gruppen, und sind berühmt für ihre Neugier: Sie schlagen Loopings und Spiralen, surfen in der Dünung und kommen heran, um Taucher zu begutachten. Ihre Intelligenz macht sie zu wertvollen Partnern des Menschen, etwa in Marineprogrammen, in denen sie verlorene Ausrüstung auf dem Meeresgrund aufspüren.',
    ],
    fun: 'Eine Kalifornische Seelöwin namens Ronan lernte, im Takt zur Musik mit dem Kopf zu nicken, und hielt sogar bei Liedern den Takt, die sie nie zuvor gehört hatte: eines von ganz wenigen Tieren, die das können.',
  },
  walrus: {
    name: 'Walross', gender: 'n',
    text: [
      'Das Walross ist der Riese unter den Robben, ein fassförmiges Tier von 2,5 bis 3,5\u00a0m Länge, das weit über eine Tonne wiegen kann. Es lebt auf den flachen Schelfen der Arktis und der angrenzenden Meere und ruht auf Eisschollen und Stränden in dichten, grunzenden Herden. Seine runzlige Haut ist mehrere Zentimeter dick und liegt über einer dicken Speckschicht; ihre Farbe wechselt mit der Temperatur: blass im kalten Wasser, zimtrosa durchblutet, wenn es warm ist.',
      'Beide Geschlechter tragen zwei lange Stoßzähne aus Elfenbein. Es sind verlängerte obere Eckzähne, die ein Leben lang wachsen und einen Meter erreichen können. Mit ihnen zieht sich das Tier aufs Eis, zeigt seinen Rang und wehrt Eisbären ab. Der Gattungsname Odobenus bedeutet „Zahnwandler“. Zwischen den Stoßzähnen trägt die breite Schnauze Hunderte steifer Barthaare.',
      'Walrosse fressen am Meeresboden, meist in 10 bis 50\u00a0m Tiefe, und pflügen mit gesenktem Kopf durch den Grund. Die Barthaare ertasten im Dunkeln Muscheln; das Walross saugt dann das Fleisch mit seiner kolbenartigen Zunge aus der Schale und spuckt diese aus. Es ist ein scheues, langsames Tier, das vor einem schnellen Eindringling zurückweicht, einen ruhigen aber duldet.',
    ],
    fun: 'Ein Walross kann auf dem Wasser schlafen: Zwei Luftsäcke im Hals blähen sich wie eine Schwimmweste auf, sodass es aufrecht im Wasser hängt, die Stoßzähne am Rand einer Eisscholle eingehakt.',
  },
});

registerStrings('de', {
  'it is curious, and rarely alone': 'es ist neugierig und selten allein',
  'playtime is better with friends': 'mit Freunden spielt es sich besser',
  'keep very still, and get close': 'ganz still halten und nah herankommen',
  'two worlds in one frame': 'zwei Welten in einem Bild',
  'it comes ashore when the sea is dark': 'es kommt an Land, wenn das Meer dunkel ist',
});
