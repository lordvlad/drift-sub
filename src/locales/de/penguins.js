import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna pages of the penguins (src/groups/penguins.js) and their ★★★ hints. Key = species id. '\u00a0' = non-breaking space (before units). */
registerContent('de', 'fauna', {
  emperor: {
    name: 'Kaiserpinguin', gender: 'm',
    text: [
      'Der Kaiserpinguin ist der größte und schwerste aller Pinguine: Ein erwachsenes Tier ist etwa einen Meter hoch und wiegt zwischen 22 und 45\u00a0Kilogramm. Kopf und Rücken sind schwarz, scharf abgesetzt von einem weißen Bauch, einer blassgelben Brust und leuchtend gelborangen Flecken an den Halsseiten. Der lange Schnabel trägt an der Unterseite einen rosa bis orangefarbenen Streifen. Die Geschlechter sehen gleich aus, und die grauen, flaumigen Küken haben einen schwarzen Kopf mit weißen Wangen.',
      'Er lebt nur rund um die Antarktis, und er ist der einzige Pinguin, der mitten im Winter brütet, auf dem Meereis. Nachdem das Weibchen ein einziges Ei gelegt hat, balanciert das Männchen es auf seinen Füßen unter einer warmen Hautfalte und frisst rund zwei Monate lang nichts, während die Weibchen zu Fuß oder auf dem Bauch rutschend zum offenen Meer ziehen, um zu fressen. Die Männchen stehen dicht gedrängt zusammen und drehen sich langsam, damit jedes Tier einmal in der warmen Mitte steht. Auf See ist der Kaiserpinguin ein Tieftaucher: Er kann bis auf etwa 500\u00a0Meter hinabtauchen und über 20\u00a0Minuten unten bleiben, wo er Fische, Tintenfische und Krill jagt.',
      'An Land geht er aufrecht mit einem langsamen Watscheln, aber über das Eis legt er sich oft auf den Bauch und schiebt sich mit Füßen und Flossen voran. Das nennt man Rodeln, und es geht viel schneller. Zum Verlassen des Wassers nimmt er von unten mit Schwung Anlauf und schießt auf die Eiskante hinauf, manchmal landet er ein paar Meter über dem Wasserspiegel. Wenn du dich ruhig näherst, kannst du ihn lange betrachten; hastest du heran, stürzt sich die Gruppe eilig über die Kante.',
    ],
    fun: 'Unter Wasser lässt ein Kaiserpinguin einen Strom winziger Bläschen aus seinem Gefieder aufsteigen, damit er schnell zur Oberfläche aufsteigen kann, ohne vom Wasserwiderstand gebremst zu werden.',
  },
  adelie: {
    name: 'Adeliepinguin', gender: 'm',
    text: [
      'Der Adeliepinguin ist ein mittelgroßer Pinguin von etwa 70\u00a0Zentimetern Höhe, mit schwarzem Kopf und Rücken, weißem Bauch und einem schmalen weißen Ring um jedes Auge. Benannt ist er nach dem Adélieland, das der französische Entdecker Jules Dumont d\'Urville nach seiner Frau Adèle benannte. Er lebt rund um die ganze Küste der Antarktis und ist, zusammen mit dem Kaiserpinguin, der südlichste aller Pinguine.',
      'Adeliepinguine brüten in riesigen Kolonien an steinigen Küsten, die im antarktischen Sommer auftauen. Ein Paar baut sein Nest aus kleinen Kieselsteinen, und die Steine sind wertvoll: Ein Männchen bringt seiner Partnerin einen als Geschenk, und ein Nachbar stiehlt heimlich einen vom Nest nebenan. Außerhalb der Brutzeit leben die Pinguine auf dem Packeis und auf Eisbergen und verbringen einen großen Teil des Tages im Wasser, wo sie Krill und kleine Fische fressen.',
      'Der Adeliepinguin ist ein lebhafter, neugieriger Vogel. Er schwimmt schnell und springt in flachen Bögen aus dem Wasser, um zu atmen, ohne Tempo zu verlieren, und er kommt mit einem einzigen Satz aus dem Meer auf eine Eisscholle. Gegenüber Neuankömmlingen ist er dreist: Ein Boot, das langsam an einer Gruppe auf einem Eisberg vorbeitreibt, wird oft mit großem Interesse beobachtet, und ein Schwimmer, der gerade von der Kante getaucht ist, kommt vielleicht zurück, um nachzusehen, wer du bist.',
    ],
    fun: 'Der Kot einer großen Adeliepinguin-Kolonie ist von dem Krill, den sie fressen, rotbraun, und die Flecken sind so groß, dass man die Kolonien aus dem Weltraum mit Satelliten kartieren kann.',
  },
  gentoo: {
    name: 'Eselspinguin', gender: 'm',
    text: [
      'Den Eselspinguin erkennst du leicht: ein leuchtend orangeroter Schnabel, orangefarbene Füße und ein weißes Band, das auf der schwarzen Kapuze von Auge zu Auge über den Kopf läuft. Er ist etwa 75 bis 90\u00a0Zentimeter hoch und hat den längsten Schwanz aller Pinguine, einen steifen Pinsel, der beim Gehen von einer Seite zur anderen schwingt. Er brütet auf den subantarktischen Inseln, darunter die Falklandinseln und Südgeorgien, und an der Antarktischen Halbinsel.',
      'Er ist außerdem der schnellste Schwimmer unter den Pinguinen und erreicht unter Wasser etwa 36\u00a0Kilometer pro Stunde. Seine Flossen schlagen wie Flügel, sodass er durchs Meer zu fliegen scheint, und zum Luftholen kommt er oft in langen, flachen Bögen nach oben. Er jagt Krill, kleine Fische und Tintenfische nahe der Küste, auf Ausflügen von ein paar Stunden, und taucht selten tiefer als 100\u00a0Meter.',
      'Eselspinguine nisten in Kolonien auf offenem Boden in Strandnähe, auf kleinen Haufen aus Kieselsteinen, Gras und Federn. Beide Eltern wechseln sich bei den Eiern und den Küken ab, und die Küken sammeln sich in Gruppen, den sogenannten Kindergärten, wenn die Eltern zum Fischen unterwegs sind. Anders als der Kaiserpinguin entfernt er sich nicht weit von seinem Brutplatz, deshalb triffst du ihn an den Küsten und auf dem Treibeis in ihrer Nähe, wo er in Gesellschaft herumsteht und beobachtet, was vorbeitreibt.',
    ],
    fun: 'Das Wort „Gentoo“ war ein alter Name für die Hindus Indiens. Warum er diesem Pinguin gegeben wurde, ist nicht sicher bekannt.',
  },
});

registerStrings('de', {
  // group of the Fauna tab and its hint-shop phrases (src/data/clades.js)
  'Penguins': 'Pinguine',
  'emperor, Adélie and gentoo penguins': 'Kaiser-, Adelie- und Eselspinguine',
  'on the ice and in the polar sea': 'auf dem Eis und im Polarmeer',
  'near icebergs and ice floes in the cold southern sea': 'bei Eisbergen und Eisschollen im kalten Südmeer',
  'near icebergs and ice floes, and on shores in the cold southern sea': 'bei Eisbergen und Eisschollen und an Küsten im kalten Südmeer',
  'It is curious, and may come over to look at a calm sub.': 'Es ist neugierig und kommt vielleicht herüber, um ein ruhiges U-Boot anzusehen.',
  // the encyclopedia page's zone line
  'On the ice and in the sea': 'Auf dem Eis und im Meer',
  // star hints
  'it is at home on the ice, and keeps its young close': 'er ist auf dem Eis zu Hause und hält seine Jungen nah bei sich',
  'it is never far from the ice edge, and quick to leap': 'er ist nie weit von der Eiskante und schnell beim Springen',
  'it flies, but only under water': 'er fliegt, aber nur unter Wasser',
});
