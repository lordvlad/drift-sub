import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna page of the West Indian manatee (src/groups/manatee.js), its place phrases (hint shop) and its ★★★ hint. Key = species id. */
registerContent('de', 'fauna', {
  manatee: {
    name: 'Karibik-Manati', gender: 'm',
    text: [
      'Der Karibik-Manati, auch Amerikanischer Manati genannt, ist eine große, sanfte Seekuh der warmen Küsten, Lagunen und Flüsse der Karibik, des Golfs von Mexiko und des westlichen Atlantiks, von Florida bis nach Brasilien. Wie der Dugong gehört er zu den Seekühen, und seine nächsten lebenden Landverwandten sind die Elefanten. Erwachsene Tiere werden etwa drei Meter lang und wiegen meist zwischen 400 und 600 Kilogramm, manche deutlich mehr.',
      'Sein Körper ist eine runde, faltige Tonne in Graubraun, oft mit Algen bewachsen und von den hellen Narben von Schiffsschrauben gezeichnet. Der Kopf ist klein, mit winzigen Augen und einer stumpfen Schnauze, und die dicke Oberlippe ist in zwei borstige Polster geteilt, die Pflanzen greifen und ins Maul schieben. Die Vorderglieder sind breite Flossen mit drei oder vier kleinen Nägeln, mit denen er steuert, über den Grund läuft und Futter hält. Eine Rückenflosse fehlt, und der Schwanz ist ein einziges, rundes Ruder, das auf und ab schlägt; der Dugong hat stattdessen eine gekerbte Fluke.',
      'Einen Großteil des Tages weidet ein Manati, auf Seegras in flachen Buchten und auf Wasserpflanzen und Mangrovenblättern entlang von Prielen und Flussmündungen, und frisst täglich rund ein Zehntel seines eigenen Gewichts. Alle paar Minuten kommt er zum Atmen herauf, nur mit der Schnauzenspitze, und kann unter Wasser viel länger ruhen. Ein Kalb bleibt bis zu zwei Jahre bei seiner Mutter. Manatis sind langsam, ruhig und neugierig, doch kaltes Wasser macht sie krank, und Boote sind ihre größte Gefahr.',
    ],
    fun: 'Ein Manati hat ein Fließband aus Zähnen: Hinten wachsen neue Backenzähne nach, wandern langsam nach vorn, während die vorderen am sandigen Seegras verschleißen, und fallen schließlich aus.',
  },
});

registerStrings('de', {
  'in mangrove creeks and over seagrass meadows': 'in Mangrovenprielen und über Seegraswiesen',
  'in mangrove creeks, or over seagrass meadows': 'in Mangrovenprielen oder über Seegraswiesen',
  'a breath of air, a calf kept close, a slow meal up close': 'ein Atemzug an der Oberfläche, ein Kalb dicht bei der Mutter, ein langsames Mahl ganz aus der Nähe',
});
