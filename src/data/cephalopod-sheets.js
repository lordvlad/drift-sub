/**
 * Bestiary fact sheets for the chambered nautilus and the blue-ringed octopus (src/groups/cephalopods.js).
 * `wiki` is the English Wikipedia page title (checked against the REST summary API); same shape as src/bestiary-data.js.
 */
export const CEPHALOPOD_SHEETS = {
  nautilus: {
    sci: 'Nautilus pompilius', wiki: 'Chambered nautilus',
    text: [
      'The chambered nautilus is a cephalopod that wears its shell on the outside. The shell, up to about 20 centimetres across, is a near-perfect spiral, creamy white with rusty brown stripes over the back. Inside it is divided by thin walls into chambers, and the animal lives only in the last and largest one. It lives on the outer slopes of coral reefs in the Indo-Pacific, from the Andaman Sea to Fiji and from southern Japan to the Great Barrier Reef.',
      'The older chambers are filled with gas and a little fluid, and a thin tube called the siphuncle lets the nautilus change the mix, so that it can hang weightless in the water like a submarine. It usually stays at depths of several hundred metres and is thought to rise toward shallower water at night, to feed on crabs, shrimps and carrion, which it finds by smell with its 90 or so sticky tentacles that have no suckers. Its eyes are simple pinholes with no lens.',
      'Instead of a fin it has a funnel. A nautilus squirts water out through it in pulses, so it moves in slow surges rather than a steady glide. The stripes are camouflage: dark on top to blend with the deep, pale underneath to blend with the light from above. The nautilus group has changed little in some 500 million years, but the shell is prized for jewellery, and trade in nautiluses is now restricted.',
    ],
    fun: 'Each time a nautilus outgrows its shell it builds a new chamber and seals off the old one. A grown shell has around thirty, and each of them is a sealed buoyancy tank.',
  },
  blueringed: {
    sci: 'Hapalochlaena lunulata', wiki: 'Greater blue-ringed octopus',
    text: [
      'The greater blue-ringed octopus is a small, quiet animal, no longer than a hand with its arms included, and one of the most venomous creatures in the sea. It lives in the shallow waters of the western Pacific, from Japan down to northern Australia, on sand, rubble and reef flats, and hides in crevices, empty shells and even bottles and cans.',
      'Most of the time it is sandy yellow-brown, mottled and banded, and it creeps along the bottom, hardly noticed. When it is threatened it changes in a fraction of a second: the skin darkens and some sixty rings across its body and arms light up in brilliant, iridescent blue. Each ring is a few millimetres across, and the colour is not a pigment but stacks of mirror-like layers that reflect only blue and green light. It is a plain warning.',
      'The warning is honest. Its saliva contains tetrodotoxin, the same poison as in pufferfish. A bite is painless, yet the poison can paralyse a person within minutes, and there is no antidote. The octopus uses it on the crabs and small fish it hunts, and it only bites when it is picked up or trodden on. A female carries her 60 to 100 eggs under her arms for about a month.',
    ],
    fun: 'The octopus does not make its poison itself. Bacteria that live in its salivary glands do, and each flash of the blue rings lasts only about a third of a second.',
  },
};
