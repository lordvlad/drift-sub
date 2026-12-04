import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna page of the whale shark (src/groups/whaleshark.js) and its ★★★ hint. Key = species id. */
registerContent('de', 'fauna', {
  whaleshark: {
    name: 'Walhai', gender: 'm',
    text: [
      'Der Walhai ist der größte Fisch der Meere. Erwachsene Tiere werden meist 8 bis 12\u00a0m lang, die größten vermessenen erreichten mehr als 18\u00a0m, und ein großes Tier wiegt rund 20 Tonnen. Trotz seines Namens ist er ein Hai und kein Wal: Sein Skelett besteht aus Knorpel, er atmet durch fünf große Kiemenspalten und hat kein Blasloch. Er durchstreift die warmen Gewässer aller tropischen und subtropischen Ozeane, oft dicht unter der Oberfläche, und manche Tiere durchqueren ganze Ozeanbecken.',
      'Sein dunkler blaugrauer Rücken und die Flanken sind mit einem Schachbrett aus hellen Flecken und dünnen hellen Streifen bedeckt, einem Muster, das so einzigartig ist wie ein Fingerabdruck und mit dem Forschende einzelne Tiere auf Fotos wiedererkennen. Über jede Flanke ziehen sich drei kräftige Längskanten. Der Kopf ist breit und flach, das Maul bis zu 1,5\u00a0m breit und ganz vorn an der Schnauze, und die beiden winzigen Augen sitzen an den äußeren Ecken.',
      'Der Walhai frisst Plankton, Fischeier und kleine Fische. Entweder schwimmt er langsam mit offenem Maul und seiht das Wasser durch siebartige Filterplatten in den Kiemen, oder er hängt senkrecht nahe der Oberfläche und saugt seine Nahrung ein. Obwohl er rund 3000 winzige Zähne trägt, spielen sie beim Fressen keine Rolle. Ruhig, langsam und unbeeindruckt von Tauchern ist er einer der wenigen Riesen, neben denen man schwimmen kann; kleine Fische begleiten ihn oft in der Nähe von Maul und Flanken.',
    ],
    fun: 'Das Fleckenmuster hinter den Kiemen ist bei jedem Walhai einzigartig. Astronomen haben sogar eine Software, die eigentlich Sternfelder abgleicht, dafür umgebaut, einzelne Haie auf Fotos zu erkennen.',
  },
});

registerStrings('de', {
  'it never travels alone': 'er reist nie allein',
});
