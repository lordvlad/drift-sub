import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna pages of the seabirds and the flying fish (src/groups/birds.js) and their ★★★ hints. Key = species id. '\u00a0' = non-breaking space (before units). */
registerContent('de', 'fauna', {
  flyingfish: {
    name: 'Atlantischer Fliegender Fisch', gender: 'm',
    text: [
      'Der Atlantische Fliegende Fisch ist ein schlanker, walzenförmiger Fisch von etwa einem Viertelmeter Länge, auf dem Rücken blaugrün und unten silberweiß, mit dunkler Rückenflosse und dunklem Schwanz. Seine beiden Brustflossen sind sehr lang und breit wie Flügel, und die kleineren Bauchflossen dahinter wirken wie ein zweites Paar, weshalb man ihn einen vierflügeligen Fliegenden Fisch nennt. Er lebt im warmen Oberflächenwasser des tropischen Atlantiks, oft nahe der Küste, und frisst winziges Plankton.',
      'Der Fisch fliegt eigentlich nicht, er gleitet. Kommt etwas Schnelles in die Nähe, schwimmt er mit hoher Geschwindigkeit nach oben, schnellt aus dem Wasser und spannt seine steifen Flossen, um die Luft zu fangen. Beim Abheben schlägt er mit dem Schwanz weiter auf die Wasseroberfläche, eine Art Anrollen, das ihm einen letzten Schub gibt und ein auffälliges Muster auf dem Wasser hinterlässt. Ein Flug kann ein kurzer Sprung von wenigen Metern sein oder ein langes Gleiten über Dutzende Meter.',
      'Der Grund ist Flucht. Thunfische, Goldmakrelen, Wahoos und andere schnelle Jäger verfolgen den Fliegenden Fisch von unten, und ein schnelles Boot kann denselben Sprung auslösen. In der Luft ist er vor ihnen sicher, nicht aber vor den Seevögeln darüber: Fregattvögel, Tölpel und Seeschwalben fangen Fliegende Fische im Flug. Die Weibchen legen klebrige Eier mit Fäden, die an treibendem Tang und anderen Dingen im Wasser haften.',
    ],
    fun: 'Der längste Flug eines Fliegenden Fisches, den man kennt, dauerte 45\u00a0Sekunden. Er wurde 2008 vor der Insel Yakushima in Japan gefilmt.',
  },
  browngull: {
    name: 'Patagonienmöwe', gender: 'f',
    text: [
      'Die Patagonienmöwe ist eine kleine, gesellige Möwe im Süden Südamerikas und auf den Falklandinseln. In der Brutzeit trägt der erwachsene Vogel eine dunkelbraune Kapuze mit einem weißen Halbmond hinter dem Auge, dazu einen weißen Körper, einen roten Schnabel und rote Beine. Die Flügel sind silbergrau, und die äußeren Schwungfedern sind weiß mit schwarzer Spitze, die „gefleckten Flügel“ ihres wissenschaftlichen Namens. Im Winter verblasst die Kapuze größtenteils und lässt nur einen dunklen Fleck hinter dem Auge zurück.',
      'Sie ist nicht nur ein Vogel des offenen Meeres. Patagonienmöwen leben an Seen, Sümpfen, Flussufern und auf offenen Feldern ebenso wie an der Küste, und im Winter ziehen manche nach Norden bis ins nördliche Chile und ins mittlere Brasilien. Sie fressen vor allem Insekten und Aas, und sie sind gute Diebe: Eine Patagonienmöwe schnappt einem Blässhuhn lieber die Krabbe weg oder einem Austernfischer die Muschel, statt selbst zu graben. Zwischen den Mahlzeiten ruht der Schwarm zusammen, am Ufer oder auf dem Wasser.',
      'Ein Vogel, der sein Futter davon bekommt, dass er andere Tiere beobachtet, beobachtet auch ein Boot. Gesellig und neugierig hält sie sich zu ihresgleichen und ist schnell dabei, wenn sich etwas zusammenfindet. Treib langsam heran, und sie bleibt meist, wo sie ist. Fährst du schnell auf sie zu, hebt der ganze Schwarm auf einmal ab, eine Wolke aus weißen Flügeln mit schwarzen Spitzen.',
    ],
    fun: 'Patagonienmöwen bauen schwimmende Nester zwischen den Pflanzen am Rand von Teichen und Seen, ihre drei oder vier Eier ruhen also auf einem kleinen Floß.',
  },
  laughinggull: {
    name: 'Aztekenmöwe', gender: 'f',
    text: [
      'Die Aztekenmöwe ist eine mittelgroße Möwe von etwa 40\u00a0Zentimetern Länge und rund einem Meter Flügelspannweite. Im Sommer hat der erwachsene Vogel eine schwarze Kapuze, einen langen roten Schnabel und einen weißen Körper, mit Flügeln und Rücken in einem viel dunkleren Grau als bei den meisten Möwen und mit schwarzen Spitzen. Im Winter geht die Kapuze größtenteils verloren. Jungvögel sind dunkler und gefleckter, mit rein schwarzem Schwanz, und sie brauchen drei Jahre bis zum Alterskleid.',
      'Sie brütet in Kolonien an der Atlantikküste Nordamerikas, in der Karibik und im Norden Südamerikas. Die Nester, von beiden Eltern aus den Pflanzen der Umgebung gebaut, liegen meist auf flachen Küsteninseln, und eine Kolonie kann von ein paar Paaren bis zu 25\u00a0000 Vögeln zählen. Üblich sind drei Eier, und die Jungen können mit etwa 40 Tagen fliegen. Außerhalb der Brutzeit verteilen sich die Möwen entlang der Küste und über dem Wasser.',
      'Die Aztekenmöwe ist ein Allesfresser, der jede Gelegenheit nutzt, und ein Aasfresser, sie frisst also fast alles, was ihr begegnet, und hält immer Ausschau nach der nächsten Chance. Sie kreist niedrig über Sandinseln und Ufern, lässt sich zum Ausruhen aufs Wasser fallen und sieht sich alles an, was vorbeitreibt, auch ein Boot. Eine langsame Annäherung duldet sie meist, eine plötzliche lässt die Vögel rufend aufsteigen.',
    ],
    fun: 'Die Aztekenmöwe hat ihren englischen Namen von ihrem Ruf, einem rauen, hohen „ha ... ha ... ha ...“, das tatsächlich wie Lachen klingt.',
  },
  booby: {
    name: 'Weißbauchtölpel', gender: 'm',
    text: [
      'Der Weißbauchtölpel ist ein großer Seevogel von etwa drei Vierteln eines Meters Länge und gut anderthalb Metern Flügelspannweite. Kopf, Rücken und Flügel sind schokoladenbraun, und eine scharfe Linie trennt sie vom weißen Bauch. Er hat einen langen, spitz zulaufenden Schwanz, kurze, schnell schlagende Flügel und einen spitzen Schnabel mit gezackten Rändern. Die Weibchen sind etwas größer, und an der Farbe rund ums Auge erkennt man die Geschlechter: gelb beim Weibchen, blau beim Männchen.',
      'Er gehört zu den häufigsten und am weitesten verbreiteten Tölpeln und lebt in tropischen Meeren rund um die Welt. Er fliegt tief über küstennahem Wasser und sucht dort sein Futter, und wenn ein Schwarm kleine Fische entdeckt, die Räuber an die Oberfläche getrieben haben, legen die Vögel die Flügel an und stürzen einer nach dem anderen ins Wasser. Sie fangen auch Fliegende Fische, die in die Luft springen, und streifen dafür dicht über die Wellen. Manche Tölpel stehlen stattdessen anderen Seevögeln die Beute, sogar Fregattvögeln.',
      'Ein Weißbauchtölpel ruht auf festen Dingen statt auf dem Wasser, Felsen, Tonnen und Wrackteile sind ihm also gute Sitzplätze. Obwohl er ein kräftiger, wendiger Flieger ist, tut er sich mit Start und Landung schwer und nutzt starken Wind und hohe Plätze, um in die Luft zu kommen. Stürzende Tölpel sind ein nützliches Zeichen: Meist bedeuten sie, dass ein Schwarm dicht unter der Oberfläche steht und darunter größere Jäger lauern.',
    ],
    fun: 'Ein Weißbauchtölpel legt zwei Eier, zieht aber meistens nur ein Küken groß: Das zweite, das schlüpft, kann sich gegen das ältere Geschwister nicht beim Futter durchsetzen und wird manchmal sogar aus dem Nest gestoßen.',
  },
  frigatebird: {
    name: 'Prachtfregattvogel', gender: 'm',
    text: [
      'Der Prachtfregattvogel ist der größte der Fregattvögel: etwa einen Meter lang, mit über zwei Metern Flügelspannweite, und für seine Größe sehr leicht. Er hat braunschwarzes Gefieder, lange, schmale Flügel und einen tief gegabelten Schwanz. Das Männchen ist ganz schwarz und trägt einen scharlachroten Kehlsack, den es in der Brutzeit wie einen Ballon aufbläst. Das Weibchen hat eine weiße Brust und einen blauen Ring ums Auge. Er gehört zu den schnellsten Vögeln überhaupt.',
      'Er lebt über tropischen und subtropischen Gewässern vor Amerika und nistet in Bäumen und Büschen auf Inseln und Sandinseln mit Mangroven. Fregattvögel setzen sich nicht aufs Meer. Sie segeln hoch oben, und entdeckt einer Beute, stößt er herab und nimmt sie mit dem Schnabel von der Oberfläche, ohne nass zu werden. Er frisst Fisch, oft Fliegende Fische, dazu Tintenfische und Quallen. Er jagt auch anderen Seevögeln in der Luft nach, bis sie ihren Fang ausspucken, stürzt dann hinab und schnappt ihn, bevor er das Wasser erreicht.',
      'Seeleute beobachten den Vogel seit Jahrhunderten, und er hat seinen Namen von einem schnellen Kriegsschiff: Französische Seeleute nannten ihn la frégate, englische den Man-of-War-Vogel. Kolumbus bemerkte 1492 Fregattvögel in der Nähe der Kapverdischen Inseln. Aus der Höhe überblickt er viel Meer auf einmal: einen Fischschwarm, der an die Oberfläche getrieben wird, Fliegende Fische, die aus dem Wasser schießen, oder ein Boot, das etwas aufwirbelt.',
    ],
    fun: 'Wenn das Ei schlüpft, verlässt das Männchen das Nest, und das Weibchen füttert das einzige Küken fast ein Jahr lang allein.',
  },
  albatross: {
    name: 'Wanderalbatros', gender: 'm',
    text: [
      'Der Wanderalbatros hat die größte Flügelspannweite aller lebenden Vögel: im Durchschnitt drei Meter, und bis zu fast vier. Ein junger Vogel ist schokoladenbraun und wird mit dem Alter weißer. Ein alter Altvogel hat einen weißen Körper und weiße Flügel mit schwarzen Spitzen und Hinterkanten, die Männchen weißer als die Weibchen, dazu einen großen rosafarbenen Schnabel. Er wiegt bis zu dreizehn Kilogramm, und doch scheint er in der Luft kaum etwas zu wiegen.',
      'Er lebt im Südpolarmeer rund um die Erde und verbringt den größten Teil seines Lebens im Flug, an Land geht er nur zum Brüten, und aufs Wasser setzt er sich nur zum Fressen. Mit seinen langen, schmalen Flügeln gleitet er stundenlang ohne einen einzigen Flügelschlag, legt für jeden Meter, den er sinkt, etwa 22\u00a0Meter nach vorn zurück, und steigt im Wind über den Wellen wieder auf. Er nimmt Tintenfische, kleine Fische und Krebstiere von der Oberfläche und ist nicht zum Tauchen gebaut. Eine Salzdrüse über den Nasenlöchern lässt ihn Meerwasser trinken.',
      'Albatrosse waren schon immer Begleiter der Schiffe. Zur Zeit der Segelschiffe folgte einer oft tagelang einem Schiff, zog weite Kreise um es und wurde nie dabei gesehen, wie er sich aufs Wasser setzte; Coleridges Gedicht vom Alten Seemann beruht darauf. Heute versammeln sie sich noch hinter Fischerbooten, wegen Köder, Abfällen und aussortierten Fischen. Ein treibendes Boot ist für einen Albatros ein kurzer Halt, keine Bedrohung.',
    ],
    fun: 'Ein Wanderalbatros kann über fünfzig Jahre alt werden, beginnt aber erst mit elf bis fünfzehn Jahren zu brüten, und dann nur jedes zweite Jahr.',
  },
  puffin: {
    name: 'Papageitaucher', gender: 'm',
    text: [
      'Der Papageitaucher ist ein kleiner, kräftiger Seevogel von etwa 30\u00a0Zentimetern Länge, mit kurzen Flügeln und stumpfem Schwanz. Er ist oben schwarz und unten weiß, mit schwarzem Halsband und hellgrauen Wangen. Sein Markenzeichen ist der Schnabel: breit, dreieckig, an der Spitze leuchtend orangerot, nahe am Kopf schiefergrau, mit einer gelben Leiste und einer gelben Rosette im Mundwinkel. Nach der Brut fallen die bunten Platten ab, und der Schnabel wirkt kleiner und dunkler.',
      'Den größten Teil des Jahres lebt der Papageitaucher weit vom Land entfernt auf dem offenen Ozean und kommt nur zum Nisten in Erdhöhlen an grasbewachsenen Klippen an Land. Auf See treibt er wie ein Korken, meist mit dem Kopf in den Wind gedreht, und putzt sich ausgiebig. Zum Fischen fliegt er unter Wasser, benutzt die halb geöffneten Flügel als Paddel und die Füße als Ruder und kann bis zu einer Minute lang tauchen. Er fängt Sandaale, Heringe, Lodden und Sprotten und frisst etwa vierzig kleine Fische am Tag.',
      'Seine Flügel sind klein für sein Gewicht und zum Schwimmen ebenso gemacht wie zum Fliegen, also schlägt er sie sehr schnell, mehrmals pro Sekunde, und fliegt niedrig und geradeaus über die Wellen, bis zu 80\u00a0Kilometer pro Stunde schnell. Zum Starten trippelt er übers Wasser, die Landung ist ungelenk, entweder in einen Wellenkamm oder als Bauchklatscher. Ein Papageitaucher, den ein Boot aufschreckt, paddelt davon, trippelt los oder taucht einfach ab.',
    ],
    fun: 'Ein Papageitaucher kann eine ganze Reihe kleiner Fische quer im Schnabel tragen: Die Zunge drückt sie gegen die rauen Ränder des Schnabels, und die beiden Hälften lassen sich parallel halten, während er weitere fängt.',
  },
  pelican: {
    name: 'Braunpelikan', gender: 'm',
    text: [
      'Der Braunpelikan ist die kleinste der acht Pelikanarten, aber überall, wo er lebt, immer noch einer der größeren Seevögel: etwa ein bis anderthalb Meter lang, mit zwei Metern Flügelspannweite oder mehr und einem Schnabel von rund 30\u00a0Zentimetern. Ein brütender Altvogel hat einen weißen Kopf mit gelblichem Hauch, einen dunkel kastanienbraunen Hals und einen bräunlich silbernen Körper, außerhalb der Brutzeit sind Kopf und Hals weiß.',
      'Er lebt an der Atlantikküste von New Jersey bis zur Amazonasmündung und an der Pazifikküste von British Columbia bis Peru, auch auf den Galápagosinseln. Er ist sehr gesellig und lebt das ganze Jahr in Schwärmen, fliegt in Reihen oder im V niedrig über dem Wasser, den Kopf zurück auf die Schultern gelegt. Er frisst vor allem Fisch, am liebsten Menhaden, und nistet auf Inseln, in Dünen und in Mangroven.',
      'Anders als die meisten Pelikane, die schwimmen und schöpfen, jagt der Braunpelikan im Sturzflug. Er kreuzt bis zu zwanzig Meter über dem Meer, entdeckt einen Schwarm und stürzt wie ein Eisvogel mit dem Schnabel voran ins Wasser, oft verschwindet er dabei kurz ganz unter der Oberfläche. Dann taucht er auf, lässt das Wasser aus dem Kehlsack laufen und schluckt den Fang. Am Nest reagiert er sehr empfindlich auf Störungen und kann es aufgeben, halte also Abstand zu den Brutinseln.',
    ],
    fun: 'Ein Braunpelikan wärmt seine Eier, indem er sie auf oder unter seine Schwimmfüße legt.',
  },
});

registerStrings('de', {
  'Seabirds': 'Seevögel',
  'gulls, boobies, albatrosses, pelicans, puffins': 'Möwen, Tölpel, Albatrosse, Pelikane, Papageitaucher',
  'at the surface and in the air': 'an der Oberfläche und in der Luft',
  'Above the waves': 'Über den Wellen',
  'At the surface': 'An der Oberfläche',
  // star hints
  'a gull is never alone': 'eine Möwe ist nie allein',
  'it dives on its prey from high above': 'er stürzt sich aus großer Höhe auf seine Beute',
  'a master of the wind': 'ein Meister des Windes',
  'it loves the company of others': 'am liebsten in Gesellschaft anderer',
  'it glides far on its fins': 'er gleitet weit auf seinen Flossen',
  'it rides the wind over the open sea': 'er reitet auf dem Wind über das offene Meer',
  'it plunges, and so must you': 'er stürzt hinab, und du musst es auch tun',
  'above the waves, this is a rare sight': 'über den Wellen ein seltener Anblick',
  // hint shop of the surface species (src/encyclopedia/hints.js): no depth band, a zone instead
  'Found {where}.': 'Zu finden {where}.',
  'Look {near}.': 'Such {near}.',
  'at the surface of the open sea': 'an der Oberfläche des offenen Meeres',
  'over open water, where a moving sub startles a school': 'über offenem Wasser, wo ein fahrendes U-Boot einen Schwarm aufschreckt',
  'near the surface, over open water or near islands': 'nahe der Oberfläche, über offenem Wasser oder in der Nähe von Inseln',
});
