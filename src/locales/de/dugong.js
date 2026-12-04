import { registerContent, registerStrings } from '../../i18n.js';

/** German fauna page of the dugong (src/groups/dugong.js) and its ★★★ hint. Key = species id. */
registerContent('de', 'fauna', {
  dugong: {
    name: 'Dugong', gender: 'm',
    text: [
      'Der Dugong, auch Gabelschwanzseekuh genannt, ist ein sanftes, langsames Meeressäugetier der warmen, flachen Küsten des Indischen und des westlichen Pazifischen Ozeans, von Ostafrika bis zu den Pazifikinseln; die größten Bestände leben vor Nordaustralien. Er ist das einzige rein im Meer lebende pflanzenfressende Säugetier: Sein ganzer Körper ist aufs Abweiden von Seegras ausgelegt. Erwachsene Tiere werden etwa drei Meter lang und wiegen einige hundert Kilogramm.',
      'Sein Kopf ist groß und stumpf, und die Schnauze knickt scharf nach unten ab in eine breite, bewegliche Maulscheibe voller steifer Borsten, die ganze Seegraspflanzen samt Wurzeln ertasten, greifen und ausreißen. Hinter den kleinen Augen liegen winzige Ohröffnungen, und die Nasenlöcher sitzen oben auf dem Kopf, sodass er zum Atmen nur die Schnauze heben muss. Eine Rückenflosse fehlt; die paddelförmigen Flossen steuern, und der Schwanz ist eine walartige Fluke mit einer Kerbe in der Mitte, die ihn vom runden, paddelförmigen Schwanz seines Vetters, des Manatis, unterscheidet.',
      'Einen Großteil des Tages weidet ein Dugong Wiesen in wenigen Metern Wassertiefe ab, hinterlässt dabei gewundene Furchen im Sand und taucht alle paar Minuten zum Atmen auf. Die Mütter bringen nach einer rund einjährigen Tragzeit ein einziges Kalb zur Welt und halten es weit über ein Jahr lang dicht bei sich. Dugongs sind scheue, ruhige Tiere: Einen stillen Beobachter dulden sie, vor allem Schnellen und Lauten schwimmen sie davon. Weil sie vom Seegras abhängen, sind sie überall gefährdet, wo die Wiesen verschwinden.',
    ],
    fun: 'Die nächsten lebenden Landverwandten des Dugongs sind die Elefanten. Seeleute, die diese rundköpfigen Tiere beim Säugen ihrer Kälber an der Oberfläche sahen, gelten als Ursprung vieler Meerjungfrauen-Geschichten; der Name selbst stammt vom malaiischen Wort duyung, „Dame des Meeres“.',
  },
});

registerStrings('de', {
  'a mother keeps her calf close': 'eine Mutter hält ihr Kalb dicht bei sich',
});
