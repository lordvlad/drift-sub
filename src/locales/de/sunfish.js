import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna page of the ocean sunfish (src/groups/sunfish.js) and its ★★★ hint. Key = species id. */
registerContent('de', 'fauna', {
  sunfish: {
    name: 'Mondfisch', gender: 'm',
    text: [
      'Der Mondfisch ist einer der größten Knochenfische der Welt: Ein erwachsenes Tier wiegt zwischen einer Viertel- und einer ganzen Tonne, und mit ausgebreiteten Flossen ist es so hoch wie lang, etwa zwei Meter. Er sieht aus wie die vordere Hälfte eines Fisches, den jemand nicht fertig gemacht hat: eine hohe, flache Scheibe mit kleinem Schnabelmaul, runden Augen und winzigen, fächerförmigen Brustflossen. Wo der Schwanz sein sollte, sitzt nur ein steifes Ruder mit gewelltem Rand, der Clavus.',
      'Ohne Schwanz kann der Mondfisch nicht wie andere Fische schwimmen. Er skullt: Die sehr hohe Rücken- und Afterflosse schlagen gemeinsam von einer Seite zur anderen und schieben den schweren Körper in gemächlichem Spaziergängertempo voran, der Clavus steuert, nicht besonders gut. Kurven werden weit und ungelenk. In kaltem Wasser taucht der Mondfisch tief nach Quallen und anderer weicher Beute, steigt dann wieder zur Sonne auf und legt sich an der Oberfläche flach auf die Seite, wärmt sich und lässt Seevögel die Parasiten von seiner Haut picken. Dieses Sonnenbaden hat ihm seinen Namen gegeben.',
      'Mondfische tragen viele Parasiten und tun einiges, um sich reinigen zu lassen. Sie besuchen Riffe und treibende Tangfelder, hängen fast bewegungslos, oft mit dem Kopf nach oben und schräg, und lassen Putzerlippfische und andere Riffbewohner an ihrer Haut knabbern. Sie sind gelassen und gegenüber Tauchern geduldig, sogar neugierig, und meistens allein unterwegs. Erwachsene Tiere haben kaum Feinde, vor allem Seelöwen, Schwertwale und große Haie, und ihre dicke, gummiartige Haut ist schwer zu beißen.',
    ],
    fun: 'Ein Mondfischweibchen kann bis zu 300 Millionen Eier auf einmal ablegen, mehr als jedes andere bekannte Wirbeltier. Die Larven schlüpfen etwa 2,5 Millimeter lang und stachelig wie winzige Kugelfische, und die Überlebenden wachsen auf bis zu das Sechzigmillionenfache ihres Geburtsgewichts, das extremste Wachstum aller Wirbeltiere.',
  },
});

registerStrings('de', {
  'it likes to sunbathe, and to be cleaned': 'es sonnt sich gern und lässt sich gern putzen',
});
