import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna pages of the mangrove shore and floor animals (src/groups/mangrove-shore.js) and their ★★★ hints. Key = species id. */
registerContent('de', 'fauna', {
  mudskipper: {
    name: 'Schlammspringer', gender: 'm',
    text: [
      'Schlammspringer sind Fische, die den größten Teil ihres Lebens außerhalb des Wassers verbringen. Sie leben auf den Watt- und Schlammflächen und in den Mangroven des Indischen Ozeans und des westlichen Pazifiks, von Ostafrika bis Australien und Japan. Ein Schlammspringer wird etwa 10 bis 20\u00a0cm lang, ist graubraun mit blauweißen Sprenkeln und hat eine große, auffällige Rückenflosse, die er wie ein Segel aufstellen kann.',
      'Seine Augen sitzen wie Periskope oben auf dem Kopf und lassen sich in Höhlen zurückziehen, damit sie feucht bleiben. Er stützt sich auf die kräftigen Brustflossen, die wie Arme funktionieren, und bewegt sich in Sprüngen über den Schlamm, indem er mit dem Schwanz gegen den Boden schlägt. Er atmet durch die Haut und die Schleimhaut von Mund und Kiemen und muss deshalb feucht bleiben; ab und zu wälzt er sich in einer Pfütze oder taucht ins Wasser.',
      'Schlammspringer fressen kleine Krabben, Würmer und Insekten, und jeder verteidigt sein Stück Schlamm. Die Männchen stellen die Flosse auf und springen in die Luft, um Weibchen zu beeindrucken und Rivalen zu warnen. Bei Flut oder Gefahr hüpfen sie ins Wasser oder verschwinden in ihren Höhlen.',
    ],
    fun: 'Ein Schlammspringer kann mit einem Schlag des Schwanzes etwa 60\u00a0cm weit springen, ein Vielfaches seiner Körperlänge.',
  },
  fiddlercrab: {
    name: 'Winkerkrabbe', gender: 'f',
    text: [
      'Winkerkrabben sind kleine Krabben auf schlammigen und sandigen Küsten, in Mangroven und Salzwiesen warmer Meere auf der ganzen Welt. Der Panzer ist etwa 2 bis 3\u00a0cm breit und oft olivbraun mit einem hellblauen oder türkisen Fleck. Die Männchen erkennt man sofort: Eine Schere ist riesig, bis zu halb so schwer wie die ganze Krabbe, und oft orange oder gelb, die andere ist klein.',
      'Die Krabben leben zu Hunderten in Kolonien auf dem offenen Schlamm, und jede hat ihre eigene Höhle. Bei Ebbe kommen sie heraus, schaufeln mit den kleinen Scheren Schlamm in den Mund, filtern das Fressbare heraus und legen den sauberen Schlamm als kleine Kügelchen wieder ab. Bei Flut und beim ersten Anzeichen eines Vogels rennen sie seitwärts in ihre Höhlen.',
      'Das Männchen winkt mit der großen Schere nach oben und außen, nach einem festen Muster, ähnlich wie ein Geiger mit dem Bogen, daher der englische Name. Jede Art hat ihren eigenen Rhythmus, an dem das Weibchen die richtige erkennt. Ist ein Weibchen in der Nähe, winkt er schneller und lockt es zu seiner Höhle.',
    ],
    fun: 'Verliert eine Winkerkrabbe ihre große Schere, wächst die kleine zur großen heran, und dort, wo die große war, wächst eine neue kleine nach.',
  },
  cassiopea: {
    name: 'Kussmundqualle', gender: 'f',
    text: [
      'Die Mangroven-Kussmundqualle, auch Mangrovenqualle oder Upside-down-Qualle genannt, lebt in warmem, flachem, ruhigem Wasser von Mangrovenlagunen, Sandflächen und Seegraswiesen in den Tropen, nur ein oder zwei Meter tief. Sie ist eine Qualle, die nicht im offenen Wasser schwimmt. Der Schirm misst etwa 10 bis 30\u00a0cm und liegt flach auf dem Sand, die gekräuselten Mundarme zeigen nach oben, so sieht sie aus wie eine seltsame grünbraune Blume am Boden.',
      'Sie liegt verkehrt herum, weil sie ihr Futter anbaut. In ihren Armen leben winzige Algen, die mit dem Sonnenlicht Zucker herstellen und ihn mit der Qualle teilen, deshalb liegt sie im Licht und dreht die Arme zur Sonne. Außerdem fängt sie mit Nesselzellen in den Armen kleine Tiere, und mit dem Schirm pulsiert sie langsam und gleichmäßig, um das Wasser über die Arme zu bewegen.',
      'Oft liegen viele dicht beieinander in einem Feld. Ihr Gift ist mild, doch die Qualle gibt auch winzige Klümpchen von Nesselzellen ins Wasser ab, sodass Schwimmer über einem Feld manchmal ein leichtes Kribbeln spüren. Eine Lagune voller Quallen zeigt warmes Wasser, viel Sonne und wenig Störung an.',
    ],
    fun: 'Die grünbraune Farbe der Kussmundqualle stammt von den Algen in ihrem Körper, und diese winzigen Partner stellen einen großen Teil ihrer Nahrung her.',
  },
});

registerStrings('de', {
  'On the mud, above the waterline': 'Auf dem Schlamm, über der Wasserlinie',
  'on the mud banks of mangrove coasts': 'auf den Schlammbänken der Mangrovenküsten',
  'on the mud among the mangroves, close to the water': 'auf dem Schlamm zwischen den Mangroven, nah am Wasser',
  'On the mud flats, above the waterline': 'Auf den Schlammflächen, über der Wasserlinie',
  'on the open mud of mangrove coasts': 'auf dem offenen Schlamm der Mangrovenküsten',
  'on the open mud, away from the trees': 'auf dem offenen Schlamm, abseits der Bäume',
  'on the sandy bottom of shallow mangrove flats': 'auf dem sandigen Boden flacher Mangrovenwatten',
  'on the shallow, sandy flats between the mangrove roots': 'auf den flachen, sandigen Wattflächen zwischen den Mangrovenwurzeln',
  'It props itself up on its front fins, and skips away down to the water when you come too close.': 'Er stützt sich auf die Brustflossen und hüpft zum Wasser hinunter, wenn du zu nah kommst.',
  'The males wave one huge claw; at the first sign of trouble they all run sideways into their burrows.': 'Die Männchen winken mit einer riesigen Schere; beim ersten Anzeichen von Ärger rennen alle seitwärts in ihre Höhlen.',
  'It lies upside down on the bottom, pulsing slowly, and curls its arms in when disturbed.': 'Sie liegt verkehrt herum am Boden, pulsiert langsam und rollt die Arme ein, wenn man sie stört.',
  'it leaves the ground, if only for a moment': 'er verlässt den Boden, und sei es nur für einen Augenblick',
  'it calls to the whole flat with one big claw': 'sie ruft die ganze Fläche mit einer einzigen großen Schere',
  'it rests upside down, and shows its best side from above': 'sie liegt auf dem Kopf und zeigt sich von oben am schönsten',
});
