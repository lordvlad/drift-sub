/**
 * Bestiary fact sheets for the pinnipeds (src/groups/pinnipeds.js): harbour seal, California sea lion, walrus.
 * `wiki` is the English Wikipedia page title (checked against the REST summary API); same shape as src/bestiary-data.js.
 */
export const PINNIPED_SHEETS = {
  seal: {
    sci: 'Phoca vitulina', wiki: 'Harbor seal',
    text: [
      'The harbour seal is the most widespread seal of the northern hemisphere, living along rocky shores, estuaries and sandbanks from the Atlantic and Pacific coasts up to the edge of the Arctic. It is a true seal: it has no external ear flaps, only small holes behind the eyes, a rounded head with a short, dog-like muzzle, and big, dark, liquid eyes.',
      'Its coat is silver-grey to brown with dark spots, a pattern as individual as a fingerprint. Adults are 1.4 to 1.9 metres long and weigh up to about 130 kilograms. In the water it swims by sweeping its hind flippers from side to side while the short, clawed fore-flippers steer; on land it cannot turn its hind flippers forward, so it hitches itself along on its belly.',
      'Harbour seals hunt alone for fish, squid and crustaceans, mostly in the upper few dozen metres, and can stay down for more than half an hour. They rest on tidal sandbanks and rocks at low tide. Curious and a little bold, they often swim up to divers, circle them at a distance, and watch with only their heads above the surface.',
    ],
    fun: 'A harbour seal can follow the trail of a fish that swam past half a minute ago: its whiskers read the tiny swirls left in the water. Its pups can swim within hours of being born.',
  },
  sealion: {
    sci: 'Zalophus californianus', wiki: 'California sea lion',
    text: [
      'The California sea lion is the sea lion most people know: sleek, chocolate-brown, noisy, and endlessly playful. Unlike true seals it has small external ear flaps, a long neck, a pointed muzzle and very long fore-flippers. It lives along the Pacific coast of North America from British Columbia to Mexico, hauling out on rocks, jetties and buoys in barking crowds.',
      'It swims by flying through the water with its fore-flippers, steering with the hind flippers, and can reach about 40 kilometres per hour in a burst. On land the hind flippers turn forward under the body, letting it walk and even run. Adult males, up to about 2.4 metres long and 350 kilograms, develop a high, pale bump on the forehead called a sagittal crest; females are smaller and slimmer.',
      'Sea lions hunt fish and squid, often in groups, and are famously inquisitive: they swim loops, spiral and bodysurf in the swell, and approach divers to check them out. Their intelligence has made them valuable partners to people, for example in navy programmes that find lost equipment on the seabed.',
    ],
    fun: 'A California sea lion named Ronan learned to bob her head in time with music, and could even keep the beat of songs she had never heard before: one of very few animals known to do so.',
  },
  walrus: {
    sci: 'Odobenus rosmarus', wiki: 'Walrus',
    text: [
      'The walrus is the giant of the pinnipeds, a barrel of an animal 2.5 to 3.5 metres long that can weigh well over a tonne. It lives on the shallow shelves of the Arctic and nearby seas, resting on ice floes and beaches in dense, grunting herds. Its wrinkled skin is up to several centimetres thick over a thick layer of blubber, and its colour changes with temperature: pale in cold water, flushed cinnamon-pink when warm.',
      'Both sexes carry two long ivory tusks, which are elongated upper canine teeth that grow throughout life and may reach a metre. They are used to haul the body onto ice, to show rank, and to defend against polar bears. The name Odobenus means tooth-walker. Between the tusks the broad muzzle carries hundreds of stiff whiskers.',
      'Walruses feed on the seabed, usually 10 to 50 metres down, rooting along the bottom with their heads down. The whiskers feel for clams and other bivalves in the dark; the walrus then sucks the meat from the shell with its piston-like tongue and spits out the shell. It is a shy, slow animal that retreats from a fast-moving intruder, but is tolerant of a quiet one.',
    ],
    fun: 'A walrus can sleep afloat: two air pouches in its throat inflate like a life jacket, so it can hang upright in the water with its tusks hooked over the edge of an ice floe.',
  },
};
