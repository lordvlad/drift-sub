/**
 * Bestiary fact sheets for the seabirds of the sea surface (src/groups/birds.js).
 * `wiki` is the English Wikipedia page title (checked against the REST summary API); same shape as src/bestiary-data.js.
 * The Wikipedia title of the wandering albatross is "Snowy albatross".
 */
export const BIRD_SHEETS = {
  browngull: {
    sci: 'Chroicocephalus maculipennis', wiki: 'Brown-hooded gull',
    text: [
      'The brown-hooded gull is a small, sociable gull of southern South America and the Falkland Islands. In the breeding season the adult wears a dark brown hood with a white crescent behind the eye, over a white body, with a red bill and red legs. The wings are silvery grey, and the outer flight feathers are white with black tips, the "spotted wings" of its scientific name. In winter most of the hood fades, leaving just a dark spot behind the eye.',
      'It is not only a bird of the open sea. Brown-hooded gulls live on lakes, marshes, river banks and open fields as well as the coast, and in winter some travel north as far as northern Chile and central Brazil. They eat mostly insects and carrion, and they are good thieves: a brown-hooded gull will snatch a crab from a coot, or a clam from an oystercatcher, rather than dig for its own. Between meals the flock rests together, on the shore or on the water.',
      'A bird that earns its living by watching other animals for scraps will also watch a boat. Gregarious and curious, it keeps company with others of its kind and is quick to join a gathering. Drift slowly and it will usually stay where it is; come in fast and the whole flock lifts off at once, a cloud of white wings with black tips.',
    ],
    fun: 'Brown-hooded gulls build floating nests among the plants at the edge of ponds and lakes, so their three or four eggs rest on a small raft.',
  },
  laughinggull: {
    sci: 'Leucophaeus atricilla', wiki: 'Laughing gull',
    text: [
      'The laughing gull is a medium-sized gull, about forty centimetres long, with a wingspan of around a metre. In summer an adult has a black hood, a long red bill and a white body, with wings and back much darker grey than those of most gulls and tipped in black. The hood is mostly lost in winter. Young birds are darker and more mottled, with an all-black tail, and it takes them three years to reach adult plumage.',
      'It breeds in colonies along the Atlantic coast of North America, in the Caribbean and in northern South America. The nests, built by both parents from whatever plants are at hand, are usually on low coastal islands, and a colony may hold anything from a few pairs to twenty-five thousand. The usual clutch is three eggs, and the young can fly at about forty days old. Outside the breeding season the gulls spread out along the coast and over the water.',
      'The laughing gull is an opportunistic omnivore and a scavenger, which means it eats nearly anything it comes across and is always looking for the next chance. It circles low over cays and shorelines, drops onto the water to rest, and checks out anything that floats past, a boat included. A slow approach is usually tolerated; a sudden one sends the birds up, calling.',
    ],
    fun: 'The laughing gull is named for its call, a raucous, high-pitched "ha... ha... ha..." that really does sound like laughter.',
  },
  booby: {
    sci: 'Sula leucogaster', wiki: 'Brown booby',
    text: [
      'The brown booby is a large seabird, about three quarters of a metre long, with a wingspan of around a metre and a half. Its head, back and wings are dark chocolate brown, and a sharp line separates them from the white belly. It has a long, tapered tail, short wings that beat fast, and a sharp, jagged-edged bill. Females are slightly bigger, and the colour round the eye tells the sexes apart: yellow in the female, blue in the male.',
      'It is one of the most common and widespread boobies, found in tropical seas all around the world. It commutes and feeds low over inshore waters, and when a flock finds small fish that predators have driven up to the surface, the birds fold their wings and plunge-dive one after another. They also catch flying fish that leap into the air, skimming the waves to snatch them. Some boobies steal food from other seabirds instead, even from frigatebirds.',
      'A booby rests on solid things rather than on the water, so rocks, buoys and wreckage all make good perches. Although it is a strong, agile flier, it is clumsy at taking off and landing, and it uses strong winds and high places to help it into the air. Plunging boobies are a useful sign: they usually mean that a shoal is near the surface, with larger hunters beneath it.',
    ],
    fun: 'A brown booby lays two eggs, but usually raises only one chick: the second to hatch cannot compete for food with its older sibling, and may even be pushed out of the nest.',
  },
  frigatebird: {
    sci: 'Fregata magnificens', wiki: 'Magnificent frigatebird',
    text: [
      'The magnificent frigatebird is the largest of the frigatebirds: about a metre long, with a wingspan of over two metres, yet very light for its size. It has brownish-black plumage, long narrow wings and a deeply forked tail. The male is all black and carries a scarlet throat pouch that he blows up like a balloon in the breeding season. The female has a white breast and a blue ring round her eye. It is one of the fastest of all birds.',
      'It lives over tropical and subtropical waters off the Americas, nesting in trees and bushes on islands and cays with mangroves. Frigatebirds do not rest on the sea. They soar high, and when one spots prey, it swoops down and takes it from the surface with its bill, without getting wet. Its food is fish, often flying fish, along with squid and jellyfish. It also harasses other seabirds in the air until they spit out their catch, then dives and snatches it before it reaches the water.',
      'Sailors have watched the bird for centuries, and it has been named after a fast warship: the French mariners called it la frégate, and English seamen called it the man-of-war bird. Columbus noted frigatebirds near the Cape Verde Islands in 1492. From its height it sees a lot of sea at once: a school of fish pushed to the surface, flying fish bursting out of the water, or a boat stirring things up.',
    ],
    fun: 'When the egg hatches, the male leaves, and the female feeds the single chick on her own for almost a year.',
  },
  albatross: {
    sci: 'Diomedea exulans', wiki: 'Snowy albatross',
    text: [
      'The wandering albatross has the longest wingspan of any living bird: three metres on average, and up to nearly four. A young bird is chocolate brown and grows whiter with age. An old adult has a white body and white wings with black tips and trailing edges, males whiter than females, and a large pink bill. It weighs up to thirteen kilograms, yet it hardly seems to weigh anything in the air.',
      'It lives in the Southern Ocean all the way round the world and spends most of its life in flight, landing only to breed and to feed. Its long, narrow wings let it glide for hours without a single flap, travelling about twenty-two metres forward for every metre it sinks, and it uses the wind blowing over the waves to climb back up. It takes squid, small fish and crustaceans from the surface, and it is not built for diving. A salt gland above its nostrils lets it drink sea water.',
      'Albatrosses have always been companions of ships. In the days of sail, one would often follow a vessel for days, wheeling in wide circles around it and never seen to land on the water; Coleridge\'s poem about the Ancient Mariner is built on this. Today they still gather behind fishing boats for bait, offal and discarded fish. A drifting boat to an albatross is a short stop, not a threat.',
    ],
    fun: 'A wandering albatross can live for more than fifty years, but it does not start to breed until it is eleven to fifteen years old, and then it breeds only every other year.',
  },
  puffin: {
    sci: 'Fratercula arctica', wiki: 'Atlantic puffin',
    text: [
      'The Atlantic puffin is a small, sturdy seabird, about thirty centimetres long, with short wings and a blunt tail. It is black above and white below, with a black collar and pale grey cheeks. The bill is its trademark: broad, triangular, and bright orange-red at the tip, slate grey near the head, with a yellow ridge and a yellow rosette at the corner of the mouth. After breeding, the colourful plates drop away, and the beak looks smaller and darker.',
      'For most of the year the puffin lives far from land, out on the open ocean, and comes ashore only to nest in burrows on grassy cliffs. At sea it floats like a cork, usually turned into the wind, and preens a good deal. To fish, it flies underwater, using its half-open wings as paddles and its feet as a rudder, and can stay down for up to a minute. It catches sand eels, herring, capelin and sprats, and eats around forty small fish a day.',
      'Its wings are small for its weight and made for swimming as well as flying, so it beats them very fast, several times a second, and flies low and straight over the waves at up to eighty kilometres an hour. To take off it patters across the water; landing is clumsy, either into a wave crest or in a belly flop. A puffin startled by a boat will paddle, patter off, or simply dive.',
    ],
    fun: 'A puffin can carry a whole row of small fish crosswise in its bill: the tongue presses them against the rough edges of the beak, and the two halves can be held parallel while it catches more.',
  },
  pelican: {
    sci: 'Pelecanus occidentalis', wiki: 'Brown pelican',
    text: [
      'The brown pelican is the smallest of the eight pelican species, but still one of the larger seabirds wherever it lives: about one to one and a half metres long, with a wingspan of two metres or more, and a bill about thirty centimetres long. A breeding adult has a white head washed with yellow, a dark maroon-brown neck and a brownish-silver body; out of the breeding season the head and neck are white.',
      'It lives along the Atlantic coast from New Jersey to the mouth of the Amazon and along the Pacific coast from British Columbia to Peru, including the Galápagos Islands. It is very sociable and lives in flocks all year, flying in lines or a V low over the water, with its head tucked back on its shoulders. Most of its food is fish, above all menhaden, and it nests on islands, in dunes and in mangroves.',
      'Unlike most pelicans, which float and scoop, the brown pelican hunts by diving. It cruises up to twenty metres above the sea, spots a school, and plunges bill-first like a kingfisher, often disappearing under the surface for a moment. Then it comes up, spills the water out of its throat pouch and swallows the catch. It is very sensitive to disturbance at the nest and can abandon it, so keep your distance from the nesting islands.',
    ],
    fun: 'A brown pelican keeps its eggs warm by holding them on or under its webbed feet.',
  },
};
