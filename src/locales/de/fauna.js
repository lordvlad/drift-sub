import { registerContent } from '../../i18n.js';

/**
 * German fauna pages (encyclopedia, hover/toast names). Key = species id.
 * name   established German common name (scientific names stay in the English data)
 * gender 'm' | 'f' | 'n' for the name, used when sentences are composed (der/die/das)
 * text   2–3 paragraphs, fun   the fun fact. Units use a non-breaking space (\u00a0).
 */
registerContent('de', 'fauna', {
  // ---- Riff & offenes Wasser ----
  anthias: {
    name: 'Juwelen-Fahnenbarsch', gender: 'm',
    text: [
      'Der Juwelen-Fahnenbarsch, auch Leierschwanz-Fahnenbarsch genannt, gehört zu den häufigsten Riffbewohnern des Indopazifiks. Große Schwärme schweben in der Strömung dicht über den Korallenstöcken und picken Zooplankton aus dem Wasser.',
      'Die Kolonien sind als Harem organisiert: Ein einziges purpurviolettes Männchen mit langen Flossenfäden bewacht eine Schar kleinerer, orangefarbener Weibchen.',
      'Stirbt das Männchen oder verschwindet es, wechselt das dominante Weibchen das Geschlecht und nimmt innerhalb weniger Wochen seinen Platz ein.',
    ],
    fun: 'Jeder Juwelen-Fahnenbarsch beginnt sein Leben als Weibchen. Männchen zu werden ist eine Beförderung.',
  },
  tang: {
    name: 'Gelber Segelflossen-Doktorfisch', gender: 'm',
    text: [
      'Der Gelbe Segelflossen-Doktorfisch ist ein leuchtend gelber, scheibenförmiger Doktorfisch, der vor allem rund um Hawaii vorkommt. Er weidet Algen von Felsen und Korallen ab und verhindert so, dass das Riff zuwächst.',
      'Wie alle Doktorfische trägt er an jeder Seite des Schwanzstiels einen scharfen, skalpellartigen Dorn, mit dem er nach Rivalen schlagen kann.',
    ],
    fun: 'Nachts verblasst der Gelbe Segelflossen-Doktorfisch zu einer matteren Färbung mit einem hellen, waagerechten Streifen; bei Sonnenaufgang leuchtet er wieder auf.',
  },
  chromis: {
    name: 'Blaues Schwalbenschwänzchen', gender: 'n',
    text: [
      'Das Blaue Schwalbenschwänzchen ist ein kleiner, elektrisch blauer Riffbarsch der karibischen Riffe. Lockere Gruppen fressen Plankton einige Meter über den Korallen und tauchen bei Gefahr in Spalten ab.',
      'Dank seiner tief gegabelten Schwanzflosse schwimmt es im offenen Wasser über dem Riff schnell und wendig.',
    ],
    fun: 'Die Männchen bereiten auf dem Riff ein Nest vor und bewachen die Eier selbst, bis sie schlüpfen.',
  },
  damsel: {
    name: 'Grünes Schwalbenschwänzchen', gender: 'n',
    text: [
      'Das Grüne Schwalbenschwänzchen bildet im Indopazifik schimmernde Wolken über verzweigten Korallen. Der ganze Schwarm frisst im freien Wasser und verschwindet bei drohender Gefahr augenblicklich zwischen den Korallenästen.',
      'Weil diese Fische so eng mit ihren Korallen zusammenleben, ist eine gesunde Kolonie ein gutes Zeichen für ein gesundes Riff.',
    ],
    fun: 'Ein einzelner Korallenstock kann einen Schwarm von Hunderten dieser Fische beherbergen, die alle gleichzeitig hineintauchen.',
  },
  wrasse: {
    name: 'Mondsichel-Junker', gender: 'm',
    text: [
      'Der Mondsichel-Junker ist ein geschäftiger, grün-magentafarbener Riffbewohner, benannt nach der sichelförmigen Schwanzflosse der erwachsenen Tiere. Er schwimmt, indem er mit den Brustflossen rudert, statt mit dem Schwanz zu schlagen.',
      'Er ist ein rastloser Jäger kleiner Wirbelloser und folgt oft anderen Fischen, die den Sand aufwühlen.',
    ],
    fun: 'Lippfische schlafen nachts: Viele graben sich im Sand ein oder zwängen sich bis zum Morgen in Spalten.',
  },
  snapper: {
    name: 'Kaiserschnapper', gender: 'm',
    text: [
      'Der Kaiserschnapper ist ein auffällig rot-weißer Fisch der indopazifischen Riffe und der angrenzenden offenen Böden. Jungfische suchen Schutz zwischen den Stacheln von Seeigeln, während erwachsene Tiere an tieferen Riffhängen umherstreifen.',
      'Die kräftigen Bänder verblassen mit dem Alter; große Tiere sind einheitlich tiefrot.',
    ],
    fun: 'Rot ist eine der ersten Farben, die unter Wasser verschwinden. Ein „roter“ Fisch in der Tiefe wirkt auf seine Fressfeinde deshalb dunkelgrau.',
  },
  basslet: {
    name: 'Königsgramma', gender: 'm',
    text: [
      'Der Königsgramma ist ein winziger Riffbewohner der Karibik, zur Hälfte leuchtend violett, zur Hälfte goldgelb. Er lebt an Felsvorsprüngen und in Höhlen und hängt oft kopfüber unter Überhängen.',
      'Die Männchen bauen in Spalten Nester aus Algen, und die Paare verteidigen ein kleines Revier.',
    ],
    fun: 'Königsgrammas richten sich nach der nächsten Oberfläche aus. Unter einem Felsvorsprung schwimmen sie deshalb mit dem Bauch nach oben, als wäre die Decke der Boden.',
  },
  sardine: {
    name: 'Sardine', gender: 'f',
    text: [
      'Sardinen sind kleine, ölreiche Silberfische, die in riesigen Schwärmen durch Küstengewässer und das offene Meer ziehen und beim Schwimmen Plankton herausfiltern.',
      'Ihre Schwärme sind ein wanderndes Festmahl: Haie, Delfine, Seevögel, Thunfische und Wale sind auf sie angewiesen.',
    ],
    fun: 'Jeden Winter gibt es vor Südafrika den „Sardine Run“, eine Schwarmwanderung, die so gewaltig ist, dass man sie aus Flugzeugen sehen kann.',
  },
  trevally: {
    name: 'Goldene Stachelmakrele', gender: 'f',
    text: [
      'Die Goldene Stachelmakrele ist ein schneller Jäger tropischer Gewässer. Jungtiere sind leuchtend gelb mit dunklen Querbändern und schwimmen oft direkt vor Haien, Zackenbarschen oder sogar Tauchern und reiten auf deren Bugwelle.',
      'Erwachsene Tiere werden silbriger und saugen mit ihrem vorstülpbaren, zahnlosen Maul Wirbellose aus dem Sand.',
    ],
    fun: 'Junge Goldene Stachelmakrelen fungieren als „Lotsen“ und begleiten viel größere Tiere, die sie vor Fressfeinden schützen.',
  },
  mackerel: {
    name: 'Blaue Makrele', gender: 'f',
    text: [
      'Die Blaue Makrele ist ein stromlinienförmiger Schwarmfisch des westlichen Pazifiks mit wellenförmigen, dunklen Streifen auf dem blaugrünen Rücken.',
      'Sie ist auf Ausdauer gebaut: Ein fester, torpedoförmiger Körper und kleine Flößchen nahe dem Schwanz verringern beim Dahingleiten den Widerstand.',
    ],
    fun: 'Makrelen haben keine Schwimmblase und müssen deshalb ständig weiterschwimmen, um nicht abzusinken.',
  },
  fusilier: {
    name: 'Gelbschwanz-Füsilier', gender: 'm',
    text: [
      'Der Rotbauch-Gelbschwanz-Füsilier zieht in großen, schnellen Schwärmen an den Riffkanten des Indopazifiks entlang und pickt Zooplankton aus dem vorbeiströmenden Wasser.',
      'Füsiliere sind mit den Schnappern verwandt, aber für das offene Wasser gebaut, mit gegabelten Schwanzflossen und schlanken Körpern.',
    ],
    fun: 'Füsiliere besuchen oft „Putzerstationen“, wo kleine Lippfische ihnen Parasiten von der Haut zupfen.',
  },
  ghost: {
    name: 'Glas-Beilfisch', gender: 'm',
    text: [
      'Glas- oder Beilfische sind kleine, hochrückige, fast durchsichtige Fische, die sich tagsüber in dichten Gruppen in Höhlen und unter Felsvorsprüngen verstecken.',
      'Nachts verlassen sie ihre Verstecke und verteilen sich über das Riff, um Zooplankton zu fressen.',
    ],
    fun: 'Ihre riesigen Augen sind eine Anpassung an die Jagd in fast völliger Dunkelheit.',
  },
  prism: {
    name: 'Regenbogenmakrele', gender: 'f',
    text: [
      'Die Regenbogenmakrele ist eine schlanke, schnell schwimmende Stachelmakrele warmer Meere, benannt nach den blauen und gelben Streifen entlang ihrer Flanken.',
      'Sie durchstreift das offene Wasser und die äußeren Riffhänge, oft in der Nähe von Treibgut, und jagt kleine Fische und Kalmare.',
    ],
    fun: 'Regenbogenmakrelen reiben sich manchmal an Haien, wahrscheinlich um Parasiten von deren Haut abzuschaben.',
  },
  reefsquid: {
    name: 'Großflossen-Riffkalmar', gender: 'm',
    text: [
      'Der Großflossen-Riffkalmar hat Flossen, die fast am ganzen Mantel entlanglaufen und ihn wie eine Sepie aussehen lassen. Er schwebt in kleinen Gruppen über Riffen und Seegraswiesen.',
      'Seine Haut ist voller Farbzellen, die er in Sekundenbruchteilen ausdehnen und zusammenziehen kann, um Signale zu senden oder zu verschwinden.',
    ],
    fun: 'Großflossen-Riffkalmare gehören zu den am schnellsten wachsenden Wirbellosen: Schon nach wenigen Monaten sind sie ausgewachsen.',
  },
  firefly: {
    name: 'Leuchtkalmar', gender: 'm',
    text: [
      'Der Leuchtkalmar ist nur wenige Zentimeter lang, aber mit lichterzeugenden Organen, den Photophoren, übersät.',
      'Tagsüber hält er sich in der Tiefe auf und steigt nachts zur Oberfläche auf. Im Frühjahr versammeln sich riesige Mengen zum Laichen in der Toyama-Bucht in Japan, wo die Küste blau leuchtet.',
    ],
    fun: 'Gegenbeleuchtung: Die Lichter an seinem Bauch gleichen das schwache Licht von oben aus und löschen so seine Silhouette.',
  },

  // ---- Haie ----
  blacktip: {
    name: 'Schwarzspitzen-Riffhai', gender: 'm',
    text: [
      'Der Schwarzspitzen-Riffhai ist ein kleiner, scheuer Hai flacher indopazifischer Riffe, leicht an den schwarzen Spitzen seiner Flossen zu erkennen.',
      'Er patrouilliert oft durch Lagunen und über Riffplatten, in so flachem Wasser, dass seine Rückenflosse die Oberfläche durchbricht.',
    ],
    fun: 'Schwarzspitzen-Riffhaie halten meist Abstand zu Tauchern; sie sind scheuer, als ihr Ruf vermuten lässt.',
  },
  greyreef: {
    name: 'Grauer Riffhai', gender: 'm',
    text: [
      'Der Graue Riffhai ist einer der häufigsten Haie an indopazifischen Riffen und lebt oft an Steilabfällen und in Kanälen mit starker Strömung.',
      'Tagsüber ruhen Gruppen an den Riffhängen; nachts jagen sie Fische und Kalmare.',
    ],
    fun: 'Bevor er zur Verteidigung zubeißt, zeigt ein Grauer Riffhai ein Drohverhalten: Er krümmt den Rücken, senkt die Brustflossen und schwimmt in übertriebenen Zickzackbögen. Ein guter Hinweis, sich langsam zurückzuziehen.',
  },
  tiger: {
    name: 'Tigerhai', gender: 'm',
    text: [
      'Der Tigerhai ist ein großer Räuber tropischer Meere, benannt nach den dunklen Streifen, die bei Jungtieren am deutlichsten sind und mit dem Alter verblassen.',
      'Er frisst fast alles, von Fischen, Meeresschildkröten und Seevögeln bis zu Aas, und ist dafür bekannt, unverdauliche Gegenstände zu verschlucken.',
    ],
    fun: 'Seine gesägten, hahnenkammförmigen Zähne können den Panzer von Schildkröten durchtrennen.',
  },

  // ---- Große Meeresbewohner ----
  manta: {
    name: 'Mantarochen', gender: 'm',
    text: [
      'Mantarochen sind die größten Rochen, mit Flügelspannweiten von über 7\u00a0Metern. Sie gleiten durch das Wasser, schlagen mit den Brustflossen wie mit Flügeln und filtern Plankton mit den Kiemen.',
      'Mantas besuchen regelmäßig Putzerstationen am Riff, wo kleine Fische Parasiten entfernen; anhand der Fleckenmuster auf ihrer Bauchseite lassen sich einzelne Tiere erkennen.',
    ],
    fun: 'Mantas haben im Verhältnis zur Körpergröße eines der größten Gehirne aller Fische, und manche scheinen sich im Spiegel selbst zu erkennen.',
  },
  dolphin: {
    name: 'Großer Tümmler', gender: 'm',
    text: [
      'Der Große Tümmler lebt in warmen und gemäßigten Gewässern auf der ganzen Welt, in sozialen Gruppen von wenigen bis zu vielen Dutzend Tieren.',
      'Er jagt mit Echoortung: Er sendet Klicklaute aus und lauscht auf die Echos. Viele Populationen haben eigene kooperative Jagdtechniken entwickelt.',
    ],
    fun: 'Jeder Delfin entwickelt einen einzigartigen „Signaturpfiff“, der wie ein Name funktioniert; Artgenossen benutzen ihn, um genau dieses Tier zu rufen.',
  },
  orca: {
    name: 'Schwertwal (Orca)', gender: 'm',
    text: [
      'Der Schwertwal, auch Orca genannt, ist das größte Mitglied der Delfinfamilie und ein Spitzenprädator in allen Ozeanen.',
      'Orcas leben in eng verbundenen Familiengruppen unter der Führung älterer Weibchen. Verschiedene Populationen sind auf unterschiedliche Beute spezialisiert, von Fischen über Robben bis zu anderen Walen, und geben ihre Jagdmethoden an die Jungen weiter.',
    ],
    fun: 'Manche Orca-Populationen haben eigene Rufdialekte, die von der Mutter an das Kalb weitergegeben werden.',
  },
  narwhal: {
    name: 'Narwal', gender: 'm',
    text: [
      'Der Narwal ist ein mittelgroßer arktischer Wal, ohne Stoßzahn etwa 4 bis 5,5\u00a0Meter lang und ein enger Verwandter des Belugas. Sein Rücken ist grau und schwarz gefleckt, der Bauch hell, und ältere Tiere werden nach und nach fast weiß. Er hat keine Rückenflosse, nur einen niedrigen Kamm auf dem Rücken, der ihm hilft, unter das Meereis zu schlüpfen.',
      'Der berühmte Stoßzahn ist in Wahrheit ein Zahn: Der linke obere Eckzahn wächst geradewegs durch die Lippe, windet sich linksdrehend und kann drei Meter lang werden. Die meisten Stoßzähne tragen Männchen, doch auch manche Weibchen bilden einen aus. Er ist von Millionen Nervenenden durchzogen und scheint als Sinnesorgan für das umgebende Wasser zu dienen; manchmal kreuzen Männchen ihre Stoßzähne, was wie Spiel oder Kräftemessen aussieht.',
      'Narwale leben in kleinen Gruppen in den arktischen Meeren rund um Grönland, Kanada und Russland. Sie sind hervorragende Taucher, die tiefer als einen Kilometer hinabgehen, um Schwarzen Heilbutt, Polardorsch und Kalmare zu jagen, die sie im Ganzen einsaugen. Männchen ziehen oft in Junggesellengruppen umher, während die Weibchen in der Nähe ihrer Kälber bleiben.',
    ],
    fun: 'Jahrhundertelang wurden Narwal-Stoßzähne in Europa als Hörner von Einhörnern verkauft, und reiche Sammler zahlten dafür kleine Vermögen.',
  },
  beluga: {
    name: 'Beluga', gender: 'm',
    text: [
      'Der Beluga ist ein gedrungener arktischer Wal von etwa 3,5 bis 5\u00a0Metern Länge und der einzige Wal, der vom Kopf bis zur Schwanzflosse weiß ist. Kälber kommen dunkelgrau zur Welt und werden mit jedem Jahr heller; ihr volles Weiß erreichen sie mit etwa sechs bis acht Jahren. Er hat keine Rückenflosse, nur einen zähen Kamm auf dem Rücken, einen kleinen Kopf mit einer großen runden Stirn, der Melone, einen kurzen Schnabel und breite, paddelförmige Brustflossen.',
      'Anders als bei den meisten Walen und Delfinen sind seine Halswirbel nicht miteinander verwachsen, deshalb kann ein Beluga den Kopf frei nicken und drehen – und tut das oft, wenn etwas sein Interesse weckt. Die Melone ist ein Fettpolster, das die Klicklaute für die Echoortung bündelt, und der Wal kann sie beim Klicken verformen. Belugas gehören zu den gesprächigsten Walen überhaupt, mit Pfiffen, Zwitschern und Quietschen, die ihnen den Spitznamen „Kanarienvögel des Meeres“ eingebracht haben.',
      'Belugas leben in Gruppen von einer Handvoll bis zu Hunderten Tieren, wenn sie sich im Sommer in Flussmündungen versammeln, rund um die arktischen und subarktischen Meere von Kanada, Alaska, Grönland und Russland. Sie jagen Fische, Kalmare und Krebstiere in Bodennähe, schwimmen langsam und gemächlich und sind berühmt dafür, dass sie Boote und Taucher neugierig begutachten.',
    ],
    fun: 'Ein Beluga kann Geräusche nachahmen: Ein Wal in Menschenobhut lernte, menschliche Sprache so gut zu imitieren, dass ein Taucher glaubte, jemand habe ihm zugerufen, er solle aus dem Wasser kommen.',
  },
  giantsquid: {
    name: 'Riesenkalmar', gender: 'm',
    text: [
      'Der Riesenkalmar ist ein Tiefseekalmar, der einschließlich seiner beiden langen Fangarme etwa 12 bis 13\u00a0Meter erreichen kann. Jahrhundertelang kannte man ihn nur von Kadavern und aus Seemannsgarn.',
      'Erstmals 2012 wurde er in seinem natürlichen Lebensraum lebend gefilmt, tief im Pazifik vor Japan. Sein wichtigster Fressfeind ist der Pottwal.',
    ],
    fun: 'Seine Augen können so groß wie ein Essteller werden – zu den größten im gesamten Tierreich.',
  },
  humpback: {
    name: 'Buckelwal', gender: 'm',
    text: [
      'Der Buckelwal ist ein Bartenwal, bekannt für seine extrem langen Brustflossen, die Höcker auf seinem Kopf und seine akrobatischen Sprünge.',
      'Buckelwale wandern Tausende von Kilometern zwischen kalten Nahrungsgründen und warmen Fortpflanzungsgewässern, wo die Männchen lange, komplexe Lieder singen.',
    ],
    fun: 'Gruppen von Buckelwalen jagen mit dem „Blasennetz“: Sie schrauben sich nach oben und blasen dabei einen Ring aus Luftblasen, der Fische einschließt.',
  },
  blue: {
    name: 'Blauwal', gender: 'm',
    text: [
      'Der Blauwal ist das größte Tier, das nach unserem Wissen je gelebt hat, und wird rund 30\u00a0Meter lang.',
      'Trotz seiner Größe ernährt er sich fast ausschließlich von Krill: Er nimmt riesige Schlucke Wasser auf und seiht sie durch seine Barten.',
    ],
    fun: 'Die Rufe eines Blauwals sind so laut und tief, dass sie Hunderte von Kilometern durch den Ozean reichen.',
  },

  // ---- Offenes Meer, Höhlen & Wracks ----
  moonfish: {
    name: 'Gotteslachs (Opah)', gender: 'm',
    text: [
      'Der Gotteslachs, besser bekannt als Opah, ist ein runder, seitlich abgeflachter Fisch von der Größe eines Autoreifens, karminrot mit silberweißen Flecken und roten Flossen. Er lebt im offenen Blau, meist unterhalb der sonnendurchfluteten Schicht, wo er in der Tiefe schwebt und sich mit den Strömungen treiben lässt.',
      'Anders als die meisten Fische schwimmt er nicht mit dem Schwanz: Er rudert sich mit seinen langen, sichelförmigen Brustflossen voran und schlägt sie dabei ständig, sodass es aussieht, als flöge er durch das Wasser. Sein winziges, zahnloses Maul schnappt nach Kalmaren, Krill und kleinen Fischen.',
      'Er lebt einzelgängerisch, ist scheu gegenüber Tauchern und wird nur selten gesehen – ein klares Foto von ihm ist daher ein echter Schatz.',
    ],
    fun: 'Der Gotteslachs ist der erste bekannte Fisch, der vollständig warmblütig ist: Die Wärme seiner schlagenden Flossen wird von einem Netz aus Blutgefäßen in den Kiemen eingefangen und hält Herz und Muskeln im kalten Tiefenwasser warm.',
  },
  yellowfin: {
    name: 'Gelbflossen-Thun', gender: 'm',
    text: [
      'Der Gelbflossen-Thun ist ein schneller, torpedoförmiger Fisch des warmen offenen Wassers. Schwärme patrouillieren über Hunderte von Kilometern blauen Ozean, oft entlang von Steilkanten und Unterwasserbergen, wo sich die Nahrung sammelt, und tauchen an einem einzigen Tag einige hundert Meter tief und wieder hinauf.',
      'Sein Körper ist auf Geschwindigkeit gebaut: Die Augen liegen bündig mit der Haut, die Flossen klappen in Furchen, und eine Reihe kleiner Flößchen am Schwanzstiel hält das Wasser glatt strömen. Thunfische gehören zu den wenigen Fischen, die ihre Muskeln wärmer halten als das umgebende Meer, was ihnen einen kraftvollen, anhaltenden Spurt ermöglicht.',
      'Ausgewachsene Tiere bekommen lange gelbe zweite Rücken- und Afterflossen, die wie Sicheln nach hinten schwingen; bei Jungfischen und Weibchen sind sie kürzer. Einen Schwarm, der an der Oberfläche jagt, erkennt man schon von Weitem an den Vögeln, die ihm folgen.',
    ],
    fun: 'Ein Thunfisch muss schwimmen, um zu atmen: Er hat keine Kiemenpumpe, das Wasser muss beim Schwimmen über die Kiemen strömen. Er kann jahrelang dahinziehen, ohne je innezuhalten.',
  },
  mahi: {
    name: 'Goldmakrele (Mahi-Mahi)', gender: 'f',
    text: [
      'Die Goldmakrele, auch Mahi-Mahi, Dorado oder Gemeiner Delfinfisch genannt, ist ein leuchtend bunter Oberflächenbewohner warmer Meere. Sie folgt treibenden Tangfeldern und Treibgut, wo sich kleine Fische sammeln, und jagt Fliegende Fische, indem sie ihnen in langen, flachen Bögen hinterherspringt.',
      'Die Männchen tragen eine hohe, stumpfe Stirn, die dem Fisch sein kantiges Profil gibt, und eine einzige Rückenflosse läuft vom Kopf bis zum Schwanz. Die Farben sind elektrisierend: Blau und Grün auf dem Rücken, Gold an den Flanken und leuchtend blaue Flecken. Sie verblassen binnen Minuten, nachdem der Fisch das Wasser verlassen hat, blitzen aber hell auf, solange er aufgeregt ist.',
      'Mahi-Mahis leben schnell. Sie wachsen innerhalb eines Jahres auf einen Meter oder mehr, laichen immer wieder und werden selten älter als vier oder fünf Jahre; sie ziehen in kleinen Gruppen von einer Handvoll Fischen.',
    ],
    fun: 'Trotz ihres englischen Beinamens „Dolphin“ ist sie ein Fisch und kein Säugetier. Der hawaiianische Name Mahi-Mahi bedeutet schlicht „sehr stark“.',
  },
  gbarracuda: {
    name: 'Großer Barrakuda', gender: 'm',
    text: [
      'Der Große Barrakuda ist ein langer, silberner Lauerjäger an Riffen, Wracks und im offenen Wasser. Ausgewachsene Tiere hängen oft fast regungslos nahe der Oberfläche oder neben einem Wrack, der Strömung zugewandt, und schießen dann blitzschnell vor, um einen Fisch quer in einem Maul voller Fangzähne zu packen.',
      'Die Kiefer sind lang, der Unterkiefer ragt vor, und es gibt zwei Arten von Zähnen: kleine zum Festhalten und große, dolchartige, um Beute zu zerteilen. Dunkle Flecken an der unteren Flanke und schwache Streifen auf dem Rücken lösen seine Umrisse im gesprenkelten Licht auf.',
      'Junge Barrakudas leben in Seegras und Mangroven; große Tiere sind meist Einzelgänger, auch wenn sich halbwüchsige Fische in lockeren Gruppen an Strukturen sammeln. Sie sind neugierig und folgen einem Taucher in einigem Abstand, angelockt von glänzenden Gegenständen.',
    ],
    fun: 'Ein Barrakuda kann über kurze Strecken mit mehr als 40\u00a0km/h sprinten und wird von allem angezogen, was blitzt, etwa einem glänzenden Stück Metall.',
  },
  sailfish: {
    name: 'Fächerfisch', gender: 'm',
    text: [
      'Der Fächerfisch ist auf kurzen Strecken der schnellste Fisch im Meer, mit einem speerartigen Schnabel und einer riesigen, segelförmigen Rückenflosse, die sich in eine Furche am Rücken einklappen lässt. Er ist ein leuchtend kobaltblauer Jäger der Oberflächenwasser mit hellen, senkrechten Streifen an den Flanken.',
      'Er jagt Schwärme von Sardinen und Makrelen. Mehrere Fächerfische können zusammenarbeiten: Sie umkreisen einen Fischball mit aufgestellten Segeln, um ihn eng zusammenzutreiben, und schlagen dann mit ihren Schnäbeln durch den Schwarm, um Fische zu betäuben, bevor sie sie einzeln fressen.',
      'Fächerfische können blitzschnell die Farbe wechseln: Leuchtend blaue Streifen flammen auf, wenn sie jagen, und verblassen zu einem matten Braun, wenn sie sich entspannen.',
    ],
    fun: 'Von Fächerfischen wird berichtet, dass sie kurzzeitig mit rund 100\u00a0km/h sprinten – damit wären sie eines der schnellsten Tiere im Ozean.',
  },
  hammerhead: {
    name: 'Bogenstirn-Hammerhai', gender: 'm',
    text: [
      'Der Bogenstirn-Hammerhai ist ein Hai, dessen Kopf seitlich zu einem breiten „Hammer“ gestreckt ist, mit einem Auge an jedem Ende und zwei sanften Einbuchtungen vorn, die ihm sein gewelltes Aussehen geben. Der breite Kopf spannt seine Sinne weiter auf: Er kann den Meeresboden wie ein Metalldetektor nach Beute absuchen und die schwachen elektrischen Felder vergrabener Fische und Rochen wahrnehmen.',
      'Tagsüber versammeln sich oft Hunderte Bogenstirn-Hammerhaie zu riesigen Schwärmen rund um Unterwasserberge, Inseln und Steilabfälle, hängen in der Strömung und bewegen sich langsam wie in einer würdevollen Parade. Bei Einbruch der Dunkelheit lösen sich die Schwärme auf, und jeder Hai schwimmt allein los, um im offenen Wasser zu fressen; im Morgengrauen kehrt er zurück.',
      'Sie sind scheu gegenüber Tauchern und schwimmen davon, wenn man sich ihnen schnell nähert, doch bei langsamer, ruhiger Annäherung kann man sie lange beobachten. Die Art ist wegen Überfischung inzwischen stark gefährdet, deshalb ist jeder Schwarm ein seltener Anblick.',
    ],
    fun: 'Der Hammer verleiht ihm ein ungewöhnlich scharfes Sehvermögen: Seine Augen sitzen so weit auseinander, dass er rundherum, nach oben und nach unten sehen kann, fast ohne tote Winkel.',
  },
  moray: {
    name: 'Grüne Muräne', gender: 'f',
    text: [
      'Die Grüne Muräne ist die größte Muräne des Atlantiks und erreicht zwei Meter oder mehr. Sie lebt in Spalten und Löchern von Riffen, Felsen und Wracks, nur der Kopf schaut heraus, und ihr Maul öffnet und schließt sich in gleichmäßigem Rhythmus. Das ist keine Drohung: Sie pumpt nur Wasser über ihre Kiemen.',
      'Die Muräne sieht grün aus, doch ihre Haut ist in Wirklichkeit dunkelbraun. Eine gelbe Schleimschicht auf der Oberfläche, die vor Schürfwunden und Parasiten schützt, vermischt sich mit der blaugrauen Haut zu einem olivgrünen Eindruck. Sie sieht schlecht und verlässt sich auf ihren hervorragenden Geruchssinn, mit dem sie ihre Beute über röhrenförmige Nasenöffnungen aufspürt.',
      'Nachts verlässt sie ihre Höhle, um am Riff Fische, Krabben und Kraken zu jagen, und schlüpft in Löcher, die kein anderer Räuber erreicht. Eine Putzergarnele pflegt womöglich ihre Haut und sogar ihre Zähne.',
    ],
    fun: 'Eine Muräne hat einen zweiten Kiefer im Rachen. Beißt sie zu, schnellen die „Schlundkiefer“ nach vorn ins Maul, packen die Beute und ziehen sie hinab.',
  },
  goliath: {
    name: 'Atlantischer Riesenzackenbarsch', gender: 'm',
    text: [
      'Der Atlantische Riesenzackenbarsch ist einer der größten Rifffische der Welt und erreicht über zwei Meter und mehrere hundert Kilo. Er verbringt den größten Teil seines Lebens in der Nähe eines einzigen Riffabschnitts, Wracks oder einer Höhle, meist nahe der Öffnung und gut sichtbar für vorbeikommende Taucher.',
      'Sein riesiger Kopf, die kleinen Augen und die gesprenkelte olivbraune Färbung geben ihm ein schweres, würdevolles Aussehen. Er schluckt Beute im Ganzen, mit einem plötzlichen Ruck seines gewaltigen Mauls, und saugt Krabben, Langusten und kleine Fische ein. Er jagt selten hinter etwas her.',
      'Er ist neugierig und duldet eine langsame, ruhige Annäherung; bei einer plötzlichen Bewegung zieht er sich mit einem dröhnenden Dumpfen seiner Schwimmblase in seine Höhle zurück. Er wurde einst fast bis zur Ausrottung befischt und steht heute unter Schutz.',
    ],
    fun: 'Fühlt er sich bedroht, kann ein Riesenzackenbarsch durch Vibrieren seiner Schwimmblase ein tiefes, grollendes „Wummern“ erzeugen, das laut genug ist, um es im Brustkorb eines Tauchers zu spüren.',
  },
  hawksbill: {
    name: 'Echte Karettschildkröte', gender: 'f',
    text: [
      'Die Echte Karettschildkröte ist eine kleine, anmutige Meeresschildkröte mit schmalem, spitzem Kopf in Form eines Vogelschnabels. Mit diesem Schnabel greift sie in Ritzen und Spalten des Riffs, wo sie sich fast ausschließlich von Schwämmen ernährt, darunter auch solchen, die für andere Tiere giftig sind.',
      'Ihr Panzer besteht aus überlappenden bernsteinfarbenen und braunen Platten mit gezacktem Hinterrand, was ihm das „Schildpatt“-Aussehen gibt. Karettschildkröten bewegen sich mit langsamen, kräftigen Schlägen der Vorderflossen, gleiten über das Riff und schlafen nachts unter Felsvorsprüngen, müssen aber hin und wieder zum Atmen auftauchen.',
      'Die Weibchen kehren zu genau dem Strand zurück, an dem sie geboren wurden, um ihre Eier abzulegen. Die Echte Karettschildkröte ist vom Aussterben bedroht, weil ihr schöner Panzer lange für Schmuck und Zierrat gehandelt wurde.',
    ],
    fun: 'Indem sie Schwämme fressen, verhindern Karettschildkröten, dass diese die Korallen überwuchern und ersticken – ein Riff mit Schildkröten ist daher gesünder.',
  },
  octopus: {
    name: 'Gewöhnlicher Krake', gender: 'm',
    text: [
      'Der Gewöhnliche Krake ist ein weichkörperiger Jäger felsiger Riffe und Geröllfelder mit acht Armen voller Saugnäpfe und ohne Knochen, abgesehen von einem harten Schnabel. Er kann sich durch jede Lücke zwängen, die größer ist als sein Schnabel, verbringt den Tag in einer Höhle aus Steinen und Muscheln und kommt in der Dämmerung heraus, um Krabben und Schalentiere zu jagen.',
      'Tausende Farbzellen in seiner Haut lassen ihn in Sekundenbruchteilen Farbe und Oberflächenstruktur ändern und mit Algen, Sand oder Korallen verschmelzen. Ein erschreckter Krake färbt sich rot oder blass, stößt eine Wolke dunkler Tinte aus, um seinen Feind zu verwirren, und schießt davon, indem er Wasser durch seinen Trichter presst.',
      'Kraken gehören zu den intelligentesten Wirbellosen. Sie können Rätsel lösen, Gläser aufschrauben und einzelne Menschen wiedererkennen. Ihr Leben ist kurz, nur ein bis zwei Jahre.',
    ],
    fun: 'Ein Krake hat drei Herzen und blaues Blut: Zwei pumpen das Blut durch die Kiemen, ein drittes durch den übrigen Körper.',
  },
  bannerfish: {
    name: 'Gemeiner Wimpelfisch', gender: 'm',
    text: [
      'Der Gemeine Wimpelfisch, auch Langflossen-Wimpelfisch genannt, ist ein scheibenförmiger Verwandter der Falterfische mit zwei breiten schwarzen Bändern auf weißem Körper, gelber Schwanzflosse und einem langen weißen Wimpel, der von der Rückenflosse nachschleppt. Paare und kleine Gruppen gleiten langsam durch Riffpassagen, Höhlen und Wrackgänge.',
      'Das schwarze Band durch das Auge verbirgt das wirkliche Auge vor Fressfeinden und löst die Umrisse des Fisches auf. Der lange „Wimpel“ ist eine Verlängerung der Rückenflosse; er kann so lang sein wie der ganze Körper, und der Fisch bewegt ihn beim Schwimmen sanft hin und her.',
      'Wimpelfische fressen Plankton und kleine Wirbellose im Wasser dicht über den Korallen, und Jungtiere putzen manchmal größere Fische. Sie schwimmen oft paarweise und bleiben vermutlich jahrelang am selben Riff zusammen.',
    ],
    fun: 'Sein langer Rückenwimpel kann so lang sein wie der ganze Fisch, und er wiegt ihn beim Schwimmen sanft hin und her.',
  },

  // ---- Tiefsee & Schlote ----
  angler: {
    name: 'Buckliger Anglerfisch', gender: 'm',
    text: [
      'Der Bucklige Anglerfisch hängt regungslos im Dunkeln, ein düsterer Ball von einem Fisch, der fast nur aus Maul besteht. Von seiner Stirn wächst eine Angelrute, die in einem kleinen Kolben endet, der Esca, die in kaltem Blaugrün leuchtet. Kleine Tiere, die zum Licht schwimmen, um nachzusehen, werden von langen, glasigen, nach innen gerichteten Fangzähnen empfangen.',
      'Das Leuchten erzeugt der Fisch nicht selbst: In der Esca leben Leuchtbakterien, die der Anglerfisch hält und ernährt. Der Köder lässt sich schwenken und winken, und er kann gedimmt oder verborgen werden. Gelenkige Kiefer und ein dehnbarer Magen erlauben es dem Fisch, Beute zu verschlucken, die so lang ist wie er selbst – wichtig, wenn zwischen zwei Mahlzeiten Wochen liegen können.',
      'Nur die Weibchen angeln. Die Männchen sind winzige Zwerge, nur ein Bruchteil ihrer Größe, mit großen Nasenöffnungen, um ihren Duft in der weiten Dunkelheit aufzuspüren.',
    ],
    fun: 'Seine ganze Angelschnur ist eine lebende Laterne: Der Köder leuchtet dank Bakterien, die der Fisch seit seiner Jugend mit sich trägt.',
  },
  gulper: {
    name: 'Pelikanaal', gender: 'm',
    text: [
      'Der Pelikanaal, auch Gulper genannt, sieht aus wie ein Maul mit angehängtem Schwanz. Der Schädel ist winzig, und die Kiefer sitzen an langen Knochen, sodass sich das Maul zu einem lockeren, ballonartigen Beutel öffnen kann, der viele Male breiter ist als der Kopf. Der Körper dahinter verjüngt sich zu einer Peitsche, die den größten Teil seiner Länge ausmacht.',
      'Die Spitze dieses Schwanzes trägt ein kleines Leuchtorgan, rosa bis rot, das an- und ausflackert. Vielleicht lockt es kleine Fische zum Maul, oder es hilft dem Aal einfach, im Dunkeln seinen eigenen Schwanz im Auge zu behalten. Die Augen sind klein, und der Körper hat keine Schuppen.',
      'Pelikanaale treiben oder schlängeln sich langsam in der Mitte der Wassersäule, meist weit unterhalb der Reichweite des Sonnenlichts, und ernähren sich vermutlich hauptsächlich von Krebstieren und kleinen Fischen, die sie samt viel Wasser verschlucken.',
    ],
    fun: 'Sein wissenschaftlicher Name Eurypharynx bedeutet auf Griechisch „weiter Schlund“ – und genau das ist er.',
  },
  vampire: {
    name: 'Vampirtintenfisch', gender: 'm',
    text: [
      'Der „Vampirtintenfisch aus der Hölle“ ist weder ein echter Kalmar noch ein Krake. Er ist das einzige lebende Mitglied einer uralten Ordnung der Kopffüßer: ein gallertartiges Wesen von etwa der Größe einer Grapefruit, mit tief rotschwarzem Körper, einem Umhang aus Haut zwischen den Armen und zwei ohrenartigen Flossen, mit denen er durch das Wasser fliegt. Seine großen Augen wirken je nach Licht blau oder rot.',
      'Er lebt in der sauerstoffarmen Schicht der Tiefsee, wohin nur wenige Räuber folgen können. Bei Alarm stülpt er die Arme wie einen stacheligen Kürbis über den Körper, und statt Tinte schleudert er eine Wolke leuchtenden Schleims von den Armspitzen aus – ein treibendes Feuerwerk, während er davongleitet.',
      'Der Name klingt furchterregend, doch der Vampirtintenfisch ist ein sanfter Driftkünstler. Er ernährt sich hauptsächlich von Meeresschnee, dem langsamen Regen aus abgestorbenem Plankton und Schwebstoffen, den er mit zwei dünnen, klebrigen Fäden einsammelt.',
    ],
    fun: 'Statt zu jagen, fischt er nach den treibenden Krümeln des Ozeans: Er wirft lange, klebrige Fäden aus und zieht sie dann durch seine Arme ein, um zu fressen, was daran hängen geblieben ist.',
  },
  dumbo: {
    name: 'Dumbo-Krake', gender: 'm',
    text: [
      'Dumbo-Kraken sind nach dem fliegenden Elefanten benannt: Die beiden runden Flossen oben am Mantel sehen aus wie große Ohren. Die Flossen sind der Hauptantrieb und schlagen langsam, um das Tier über den Meeresboden zu schieben, während die durch Häute verbundenen Arme wie ein Fallschirm oder ein Ruder wirken und der Trichter einen kleinen zusätzlichen Schub gibt, wenn sie fliehen müssen.',
      'Sie sind klein, blass und weich, meist rosaweiß, und leben sehr tief, schweben dicht über Schlamm und Fels und picken Würmer, Ruderfußkrebse und kleine Krebstiere auf. Anders als die meisten Kraken schlucken sie ihre Beute im Ganzen, und sie haben keinen Tintenbeutel, denn es gibt kein Licht, in dem sich eine Tintenwolke verbergen könnte.',
      'Es sind viele Arten bekannt, und manche leben erstaunlich tief: Eine wurde in mehr als sechs Kilometern Tiefe im Java-Graben gefilmt.',
    ],
    fun: 'Anders als die meisten Kraken legen Dumbos ihre Eier einzeln und das ganze Jahr über, und die Jungen schlüpfen fertig entwickelt und können für sich selbst sorgen.',
  },
  lantern: {
    name: 'Laternenfisch', gender: 'm',
    text: [
      'Laternenfische sind kleine, schlanke Fische mit großen Augen und Reihen von Leuchtorganen (Photophoren) an Bauch und Flanken. Es gibt rund zweihundertfünfzig Arten, und jede hat ihr eigenes Lichtmuster – eine Möglichkeit, im Dunkeln Artgenossen zu erkennen.',
      'Die Bauchlampen dienen auch der Tarnung. Von unten gesehen hebt sich ein dunkler Fisch vom schwachen Licht von oben ab; einer, der in derselben Farbe und Helligkeit nach unten leuchtet, verschwindet. Das nennt man Gegenbeleuchtung.',
      'Sie gehören zu den zahlreichsten Wirbeltieren der Erde. Tagsüber halten sie sich im Dunkeln auf, einige hundert Meter tief. Nachts steigen sie zur Oberfläche auf, um Plankton zu fressen, sodass sich ein großer Teil der Tiefsee jeden Tag auf und ab bewegt.',
    ],
    fun: 'Ihre Schwimmblasen und dichten Schwärme werfen Sonarsignale so stark zurück, dass Seeleute die auf- und absteigende Schicht einst für einen falschen Meeresboden hielten.',
  },
  atolla: {
    name: 'Kronenqualle', gender: 'f',
    text: [
      'Die Kronenqualle ist eine tiefrote, helmförmige Qualle, die überall auf der Welt im Dunkeln treibt. Eine tiefe Furche läuft um die Glocke, und von ihrem Rand hängen etwa zwanzig Tentakel, einer davon viel länger als die anderen. Die Glocke ist nur handtellergroß, doch im Wasser der Tiefsee ist sie eine Lampe.',
      'Rot ist hier unten die beste Farbe: Rotes Licht dringt nicht in die Tiefsee, ein rotes Tier ist daher praktisch schwarz. Wird eine Kronenqualle angegriffen, leuchtet ihr Ring in einem kreisenden Rad aus blauen Blitzen auf, das minutenlang anhalten kann.',
      'Das Blitzen gilt als „Einbruchalarm“: Es zieht die Aufmerksamkeit größerer Räuber an, die dann womöglich den angreifen, der die Qualle attackiert hat.',
    ],
    fun: 'Wird sie gestört, leuchtet sie in einem rotierenden Feuerrad aus blauem Licht auf, das Forschende „Alarmanlagen-Display“ nennen.',
  },
  oarfish: {
    name: 'Riemenfisch', gender: 'm',
    text: [
      'Der Riemenfisch ist der längste Knochenfisch der Meere: silbern, bandartig dünn, mit einem Kamm aus karminroten Flossenstrahlen über dem Kopf und einer roten Rückenflosse, die über die gesamte Körperlänge läuft. Längen von acht Metern sind zuverlässig belegt, noch längere werden berichtet. Die langen, peitschenartigen Bauchflossen, die in einem Paddel enden, gaben ihm seinen Namen.',
      'Er schwimmt, indem er die Rückenflosse wellt, so gleichmäßig, dass der Körper gerade bleibt, oft aufrecht im Wasser mit dem Kopf nach oben. Das Maul ist klein und ohne viel Biss, und er frisst Plankton, Krill und kleine Kalmare, die er aus dem Wasser siebt.',
      'Nur sehr wenige Menschen haben einen lebenden Riemenfisch in der Tiefe gesehen, und lange Zeit stammte das Wissen von angespülten Tieren. Er ist wohl der Ursprung mancher Seeschlangen-Geschichten.',
    ],
    fun: 'In Japan heißt er Ryūgū no Tsukai, „Bote aus dem Palast des Meeresgottes“.',
  },
  spermwhale: {
    name: 'Pottwal', gender: 'm',
    text: [
      'Der Pottwal ist der größte Zahnwal der Erde: Ein Bulle kann sechzehn Meter lang werden und bis zu vierzig Tonnen wiegen. In seinem riesigen, eckigen Kopf sitzt das Spermaceti-Organ, und sein Gehirn ist das größte aller Tiere. Er hat einen schmalen Unterkiefer mit Zähnen und ein einzelnes, schräges Blasloch links an der Schnauze.',
      'Er ist ein Tieftaucher. Ein Pottwal kann über eine Stunde unter Wasser bleiben und auf der Suche nach Kalmaren Tiefen von mehr als einem Kilometer erreichen. Dabei nutzt er den lautesten Laut, den ein Tier erzeugt: eine Folge scharfer Klicks, die durch die Dunkelheit hallen und als Bild dessen zurückkehren, was vor ihm liegt.',
      'Die Haut der Erwachsenen ist runzlig wie eine Backpflaume und oft von den Saugnäpfen und Schnäbeln der Riesenkalmare vernarbt, auf die sie Jagd machen.',
    ],
    fun: 'Die Klicks eines Pottwals gehören zu den lautesten Geräuschen, die ein Tier erzeugt – laut genug, um weit durch die Tiefe zu tragen. Sie entstehen in der Nase und werden vom riesigen Kopf gebündelt.',
  },
  isopod: {
    name: 'Riesenassel', gender: 'f',
    text: [
      'Die Riesenassel ist ein Tiefsee-Vetter der Kellerassel, aber weit größer: Ein gutes Exemplar ist so lang wie ein Essteller. Sie hat sieben Beinpaare, zwei Paar Fühler und große Facettenaugen mit Tausenden von Linsen, dazu eine Spiegelschicht dahinter, die im Lampenstrahl glänzt.',
      'Sie lebt am Meeresboden und ist ein Aasfresser. Sie huscht über den Schlamm auf der Suche nach dem Kadaver eines Wals, Fisches oder Kalmars, der von oben herabgesunken ist, und frisst, bis sie zu schwer ist, um sich zu bewegen; dann kommt sie monatelang ohne weitere Mahlzeit aus.',
      'Bei Bedrohung kann sie sich, geschützt von ihren Panzerplatten, zu einer Kugel einrollen, ganz wie eine Assel.',
    ],
    fun: 'Eine Riesenassel in einem japanischen Aquarium verweigerte über fünf Jahre lang jede Nahrung und überlebte trotzdem.',
  },
  yeti: {
    name: 'Yeti-Krabbe', gender: 'f',
    text: [
      'Yeti-Krabben wurden erst 2005 an einem Schlotfeld nahe der Osterinsel entdeckt und tragen ihren Namen nach dem dichten, hellen „Fell“ aus Borsten an ihren langen Vorderscheren. Sie sind weiß, mit winzigen oder gar keinen Augen, und drängen sich zu Tausenden auf dem warmen Gestein rund um hydrothermale Schlote.',
      'Die Borsten, Setae genannt, sind mit Bakterien bewachsen. Die Krabbe hält ihre Scheren ins Schlotwasser und wedelt langsam hin und her, damit die Bakterien stetig die Chemikalien erhalten, von denen sie leben; dann kämmt sie die Bakterien aus dem Fell und frisst sie. Es ist eine Art Garten auf den eigenen Armen.',
      'Die Gattung ist nach Kiwa benannt, einer polynesischen Meeresgöttin. Verwandte leben an kalten Quellen und an einem Schlotrücken im Südpolarmeer.',
    ],
    fun: 'Yeti-Krabben wedeln mit ihren pelzigen Scheren im Schlotwasser wie Gärtner, die ihre Pflanzen pflegen.',
  },
  shrimp: {
    name: 'Schlotgarnele', gender: 'f',
    text: [
      'An den Schwarzen Rauchern des Mittelatlantischen Rückens drängen sich diese Garnelen zu Tausenden, ein lebendiger, wogender Teppich auf den heißen Schlotwänden. Sie sind nur etwa vier Zentimeter lang und blass, mit einem dunklen Fleck auf dem Rücken.',
      'Ihr wissenschaftlicher Name bedeutet „ohne Augen“, dabei haben sie welche: Sie sind zu flachen Flecken zurückgebildet. Stattdessen tragen die Garnelen auf dem Rücken ein Paar lichtempfindlicher Organe, die das schwache Glühen der Schlote selbst wahrnehmen können und die Garnelen nahe am heißen Wasser halten, ohne dass sie gekocht werden.',
      'Ihre Kiemen und Mundwerkzeuge sind von chemosynthetischen Bakterien bewachsen, die die Chemikalien der Schlotflüssigkeit in Nahrung umwandeln. Die Garnelen leben von der Schwefelchemie der Erde, nicht von der Sonne.',
    ],
    fun: 'Diese Garnelen können das Wärmeglühen der Schlote mit lichtempfindlichen Organen auf dem Rücken wahrnehmen, nicht mit den Augen.',
  },
  ventoctopus: {
    name: 'Schlotkrake', gender: 'm',
    text: [
      'Der Schlotkrake ist ein kleiner, blasser, geisterhafter Krake, der nur rund um hydrothermale Schlote am Ostpazifischen Rücken lebt, etwa zweieinhalb Kilometer tief. Er ist der einzige Krake, von dem man weiß, dass er dauerhaft in einem Schlotfeld lebt, zwischen Röhrenwürmern, Krabben und Garnelen.',
      'Er kriecht über warmen Basalt, die Arme am Ansatz durch Häute verbunden, und bleibt nahe den Schloten, wo es reichlich Nahrung gibt. Man nimmt an, dass er Krebstiere jagt, die in den Schlotschwärmen leben, und Krabben und Garnelen aus dem Hinterhalt überfällt, die zu nah herankommen.',
      'Der Gattungsname erinnert an Vulcanus, den römischen Gott des Feuers und der Vulkane, und der Artname bedeutet „aus dem heißen Wasser“.',
    ],
    fun: 'Er ist der einzige bekannte Krake, der im heißen, mineralreichen Wasser hydrothermaler Schlote zu Hause ist.',
  },
});
