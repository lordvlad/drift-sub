import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna pages of the crustacean group (lobsters, mantis shrimp, barnacles, krill). Key = species id. */
registerContent('de', 'fauna', {
  spinylobster: {
    name: 'Karibische Languste', gender: 'f',
    text: [
      'Die Karibische Languste lebt im warmen westlichen Atlantik, von den Carolinas und den Bermudas durch die Karibik und den Golf von Mexiko bis nach Brasilien. Große Scheren hat sie nicht. Stattdessen ist ihr orangebrauner Panzer mit scharfen Stacheln bedeckt, und zwei dicke, bestachelte Antennen, länger als der Körper, ragen weit nach vorn. Der Schwanz trägt helle Flecken, die Beine sind gestreift. Ein gewöhnliches erwachsenes Tier ist 20 bis 45\u00a0cm lang. Sie lebt auf Korallenriffen, felsigem Grund und in Seegraswiesen, von den Flachwasserzonen bis etwa 100\u00a0m Tiefe, und die Jungtiere siedeln sich im Seegras und zwischen Mangrovenwurzeln an.',
      'Tagsüber versteckt sie sich in Spalten und unter Felsvorsprüngen, oft zusammen mit mehreren anderen, und nur die langen Antennen schauen heraus. Nach Einbruch der Dunkelheit zieht sie auf Nahrungssuche über Sand und Seegras neben dem Riff, läuft auf ihren Beinen und frisst Schnecken, Muscheln, Krabben und andere kleine Tiere. Ihre Verteidigung sind die Stacheln und der Schwanz: Ein kräftiger Schlag des Schwanzes schießt sie rückwärts davon. Außerdem kann sie ein lautes Raspeln erzeugen, Stridulation genannt, indem sie den Ansatz jeder Antenne über eine gerillte Platte am Kopf reibt, was viele Fische erschreckt, die sie fressen wollen.',
      'Im Herbst, wenn Stürme und kühleres Wasser kommen, verlassen Langusten das Flachwasser und wandern über den Meeresboden in tieferes Wasser. Sie laufen in einer Reihe hintereinander, jede berührt mit den Antennen den Schwanz der Vorderfrau, in Schlangen, die Dutzende Tiere lang sein und viele Kilometer zurücklegen können. In der Reihe ist der Wasserwiderstand geringer, die Gruppe bleibt zusammen, und ein Räuber kann nicht so leicht ein einzelnes Tier herausgreifen. Der Marsch beginnt oft nach der ersten starken Kaltfront der Jahreszeit.',
    ],
    fun: 'Langusten in einer wandernden Schlange halten so dicht Abstand, dass jede den Schwanz der Vordertiere berührt, und die Reihe zieht wie eine lange Kette über den Meeresboden.',
  },
  europeanlobster: {
    name: 'Europäischer Hummer', gender: 'm',
    text: [
      'Der Europäische Hummer lebt auf felsigem Meeresboden des Nordostatlantiks, von Nordnorwegen bis Marokko und zu den Azoren, sowie in Teilen des Mittelmeers. Er kommt von der Niedrigwasserlinie bis etwa 150\u00a0m Tiefe vor. Er wird bis etwa 60\u00a0cm lang und kann 5\u00a0kg oder mehr wiegen, die meisten sind aber kleiner. Ein lebender Hummer ist dunkelblau mit helleren Zeichen und einer cremefarbenen Unterseite. Rot wird er erst beim Kochen, denn die Hitze zerlegt das Eiweiß, das einen roten Farbstoff, Astaxanthin, in eine blaue Form zwingt, und das Rot kommt dann zum Vorschein.',
      'Sein erstes Beinpaar trägt zwei Scheren von unterschiedlicher Form und Größe. Die schwere Knackschere hat stumpfe Zähne und bricht die Schalen von Miesmuscheln, Schnecken und Krabben auf. Die schlankere Schneidschere hat scharfe Kanten und hält und zerreißt weichere Nahrung. Außerdem frisst der Hummer Seeigel, Seesterne und Würmer. Auf welcher Seite die Knackschere sitzt, ist von Tier zu Tier verschieden. Die Scheren dienen auch bei Kämpfen und zum Drohen, und ein Hummer, der eine verliert, kann im Lauf mehrerer Häutungen eine neue wachsen lassen.',
      'Tagsüber bleibt der Hummer in einem Loch oder unter einem Stein, die Scheren nahe am Eingang, und er geht meist nachts hinaus. Er lebt allein und verteidigt sein Versteck, und Männchen tragen Streit mit den Scheren aus. Der harte Panzer wächst nicht mit, also muss sich der Hummer von Zeit zu Zeit häuten, lässt die alte Schale zurück und bleibt versteckt, bis die neue erhärtet ist. Junge Hummer häuten sich mehrmals im Jahr, große etwa einmal im Jahr oder seltener. Sie wachsen langsam und können mehrere Jahrzehnte alt werden.',
    ],
    fun: 'Ein lebender Europäischer Hummer ist blau, nicht rot. Rot wird er erst im Kochtopf.',
  },
  peacockmantis: {
    name: 'Pfauenfangschreckenkrebs', gender: 'm',
    text: [
      'Der Pfauenfangschreckenkrebs gehört zu den farbenprächtigsten Tieren des Riffs. Sein Körper ist leuchtend grün, die Beine sind rot, und er wird etwa 18\u00a0cm lang. Er ist weder eine echte Garnele noch eine Gottesanbeterin, sondern ein Fangschreckenkrebs, eine eigene Gruppe der Krebstiere. Er lebt in warmen, flachen Gewässern des Indopazifiks, von Ostafrika bis Japan und Nordaustralien, von wenigen Metern bis etwa 40\u00a0m Tiefe. Den größten Teil seines Lebens verbringt er in einer Röhre, die er in Sand und Geröll gräbt, und den Eingang verteidigt er gegen Artgenossen.',
      'Unter seinem Kopf eingeklappt sitzen zwei gefleckte, keulenartige Fangbeine. Sie werden wie eine Feder gelöst, und die Keule trifft mit etwa 23\u00a0m/s auf, so schnell wie eine Kugel aus einer Waffe kleinen Kalibers. Das Wasser um die Keule bewegt sich so schnell, dass sich Bläschen bilden, Kavitation genannt, und wenn sie zusammenfallen, setzen sie dem Schlag einen zweiten Stoß hinzu. Mit diesen Schlägen zertrümmert er die Schalen von Krabben und Schnecken und zieht dann das weiche Fleisch heraus. Die Keule ist so gebaut, dass sie tausende solcher Schläge übersteht, ohne zu brechen.',
      'Seine Stielaugen sind ebenso bemerkenswert. Jedes Auge bewegt sich für sich und kann allein Entfernungen abschätzen, sodass das Tier zwei Dinge zugleich beobachten kann. Menschen haben drei Arten von Farbrezeptoren, der Pfauenfangschreckenkrebs hat zwischen 12 und 16 Typen, und er sieht auch polarisiertes Licht, einschließlich zirkular polarisierten Lichts, was kaum ein anderes Tier wahrnehmen kann. Wie er all das nutzt, ist noch nicht ganz geklärt. Er jagt rund um seine Röhre, schlägt nach Beute, die vorbeikommt, und zieht sich hinein, sobald etwas Größeres sich nähert.',
    ],
    fun: 'Von großen Fangschreckenkrebsen in Aquarien ist bekannt, dass sie mit einem einzigen Schlag ihrer Keulen das Glas ihres Beckens zerbrechen.',
  },
  goosebarnacle: {
    name: 'Entenmuschel', gender: 'f',
    text: [
      'Die Entenmuschel ist ein gestielter Rankenfußkrebs der Atlantikküste, verbreitet von Frankreich und Spanien bis Marokko, zu den Kanarischen Inseln und nach Senegal. Eine Entenmuschel ist keine Muschel, sondern ein Krebstier, verwandt mit Krabben und Garnelen. Sie hat einen fleischigen, gummiartigen Hals, den Stiel, bis etwa 10\u00a0cm lang, der am Fels festsitzt. Oben sitzt der Kopf, bedeckt von vielen kleinen weißen Kalkplatten, bei älteren Tieren können es über hundert sein. Die Platten schützen den weichen Körper im Inneren.',
      'Sie lebt in dichten Gruppen auf Fels, wo die Wellen am stärksten brechen, in der Brandungszone und knapp darunter. Spült eine Welle über sie, öffnen sich die Platten, und die federartigen Beine, Rankenfüße oder Cirren genannt, strecken sich heraus und streichen durchs Wasser und fangen Plankton und winzige Nahrungsreste. Läuft das Wasser ab oder wird das Tier gestört, schließen sich die Platten, und die Cirren ziehen sich zurück. Entenmuscheln wachsen auch auf Treibholz und auf Wracks. In Spanien und Portugal werden sie als Delikatesse mit dem Namen Percebes von Hand an den Klippen gesammelt.',
      'Wie alle Seepocken beginnt sie ihr Leben als freischwimmende Larve im Plankton, zwischen vielen anderen winzigen Tieren. Nach einer Weile setzt sich die Larve fest, klebt sich mit dem Kopf voran mit einem starken natürlichen Zement an eine harte Fläche und wandelt sich zum festsitzenden Erwachsenen. Von da an bewegt sie sich nie mehr. Jedes Tier ist zugleich männlich und weiblich, und die Eier werden unter den Platten getragen, bis sie schlüpfen. Der alte Glaube, aus diesen Tieren würden Gänse, weil Form und Farben an eine Gans erinnern, hat ihr den Namen gegeben.',
    ],
    fun: 'Im Mittelalter glaubte man, Nonnengänse schlüpften aus Entenmuscheln, weil noch niemand die Gänse beim Brüten gesehen hatte. So kam die Entenmuschel zu ihrem Namen.',
  },
  giantbarnacle: {
    name: 'Picoroco', gender: 'm',
    text: [
      'Der Picoroco, eine Riesenseepocke, lebt an den kalten Pazifikküsten von Chile und dem Süden Perus. Er gehört zu den größten Seepocken der Welt und ist mit den kleinen Seepocken verwandt, die an Küsten überall die Felsen bedecken. Sein Gehäuse hat die Form eines kleinen Vulkans und kann 20\u00a0cm hoch werden oder mehr, gebaut aus zwölf dicken Platten aus Kalzit, die miteinander verkittet sind. Die Schale ist mattweiß mit purpurnen und braunen Zeichnungen. Oben sitzt eine Öffnung, die sich mit beweglichen Platten wie mit einer Doppeltür verschließen lässt.',
      'Er wächst auf Fels im kalten, nährstoffreichen Wasser des Humboldtstroms, vom Ufer bis etwa 35\u00a0m Tiefe, am häufigsten zwischen 2 und 20\u00a0m. Die jungen Larven setzen sich nahe anderen Seepocken fest, und so wachsen die Tiere in dichten Klumpen, die sich zu Hügeln auftürmen können, mit mehr als tausend Tieren auf einem Quadratmeter. Die Tiere in der Mitte werden höher als die am Rand. Durch die enge Packung können sie anderen Seepocken den Platz abnehmen, und Seesterne und manche Fische fressen sie.',
      'Er ist ein Filtrierer. Ist die Öffnung offen, schiebt die Seepocke ihre Cirren heraus, umgebildete, federartige Beine, und schlägt sie durchs Wasser, um Plankton und kleine Teilchen zu fangen, die sie zum Mund führt. Droht Gefahr oder fällt das Tier bei Ebbe trocken, zieht sie die Cirren ein und schließt die Platten. An der chilenischen Küste isst man das Fleisch des Picoroco seit langem, es ist eine Zutat des Gerichts Curanto, und die Art ist durch Überfischung inzwischen seltener.',
    ],
    fun: 'In den dichten Klumpen der Riesenseepocken werden die Tiere in der Mitte etwa doppelt so hoch wie die am Rand, sodass kleine Türme entstehen.',
  },
  krill: {
    name: 'Krill', gender: 'm',
    text: [
      'Krill sind kleine, durchscheinende Krebstiere, die wie Garnelen aussehen, aber nicht eng mit ihnen verwandt sind. Es gibt etwa 85 Arten in allen Meeren. Am bekanntesten ist der Antarktische Krill, der etwa 6\u00a0cm lang wird und rund 2\u00a0g wiegt, mit rosaorangenem Schimmer und großen schwarzen Augen. Sein Körper ist fast durchsichtig, und entlang des Körpers trägt er Leuchtorgane, Photophoren genannt, die einen schwachen Schein abgeben. Krill lebt überwiegend im freien Wasser und ernährt sich von winzigen schwebenden Algen, dem Phytoplankton, das er mit einem Korb aus seinen vorderen Beinen herausfiltert.',
      'Krill sammelt sich in Schwärmen, die zehntausende Tiere in einem einzigen Kubikmeter enthalten können, und insgesamt ist der Antarktische Krill eine der häufigsten Tierarten der Erde. Die meisten Arten wandern täglich senkrecht: Nachts steigen sie zum Fressen zur Oberfläche, tagsüber sinken sie in tieferes, dunkleres Wasser, um sich vor Räubern zu verstecken, die nach Sicht jagen. Sie schwimmen mit ihren Schwimmbeinen, einer Reihe kleiner Ruderglieder unter dem Hinterleib. Droht Gefahr, schnellt der Krill mit dem Schwanz rückwärts davon, und ein Schwarm stiebt nach allen Seiten auseinander.',
      'Krill ist die Hauptnahrung vieler Tiere. Bartenwale wie Blauwale und Buckelwale nehmen riesige Mäuler voll Wasser auf und filtern den Krill heraus, und ein Blauwal kann an einem guten Tag mehrere Tonnen fressen. Auch Pinguine, Robben, Tintenfische und viele Fische fressen Krill. Weil in den kalten südlichen Meeren so viele Tiere von ihm abhängen, ist er ein zentrales Bindeglied zwischen den Algen des Meeres und den größeren Tieren des Nahrungsnetzes. Auch Menschen fangen Antarktischen Krill, vor allem für Tierfutter und Nahrungsergänzungsmittel.',
    ],
    fun: 'Das Wort Krill kommt aus dem Norwegischen, wo es die kleine Brut von Fischen bezeichnete. Heute benennt es eine ganze Gruppe kleiner Krebstiere.',
  },
});

// star hints (src/stars.js), the clade's phrases (src/data/clades.js) and the place texts of the goose barnacle
registerStrings('de', {
  'by day it hides, by night it walks with friends': 'tagsüber versteckt sie sich, nachts geht sie mit Freunden spazieren',
  'it stands up to those who come slowly': 'er stellt sich denen, die langsam kommen',
  'it watches with both eyes, and has a quick hand': 'er sieht mit beiden Augen zu, und hat eine schnelle Hand',
  'it combs the water with feathery fingers': 'sie kämmt das Wasser mit federigen Fingern',
  'it opens its crown to the patient': 'sie öffnet ihre Krone für die Geduldigen',
  'a cloud that parts for the big ones': 'eine Wolke, die sich vor den Großen teilt',
  'lobsters, crabs, shrimp, barnacles, krill, isopods': 'Hummer, Krabben, Garnelen, Rankenfüßer, Krill, Asseln',
  'on the seabed, among rocks, reefs and wrecks': 'auf dem Meeresboden, zwischen Felsen, Riffen und Wracks',
  'On wave-washed rocks and wrecks': 'Auf wellenumspülten Felsen und Wracks',
  'on wave-washed rocks, rock outcrops and wrecks': 'auf wellenumspülten Felsen, Felsvorsprüngen und Wracks',
  'at the waterline of islets, on rock outcrops and on wrecks': 'an der Wasserlinie von Felseninseln, auf Felsvorsprüngen und an Wracks',
});
