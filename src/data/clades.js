/**
 * Clades (animal groups) of the Encyclopedia's Fauna tab: the grid is split into one block per clade (heading, found / total, jump chip).
 * Page numbers never depend on this: a page keeps its bestiary index, the clade only decides which block its card sits in.
 *
 * cladeOf(species) picks the clade in this order:
 *   1. species.clade (a clade id), when a group sets it itself
 *   2. BY_ID: the species id, listed below for every species of the game
 *   3. BY_RULE: the first rule whose regex matches `id name cls`, so a species added later (nautilus, blue-ringed octopus, crabs ...) lands sensibly
 *   4. the catch-all clade 'other'
 * Each clade also carries the short place phrases the hint shop (src/encyclopedia/hints.js) builds its texts from.
 *
 * { id, name (English, passed through t()), sci (the scientific group, shown as is),
 *   where: where the group lives ("Lives between 3 and 40 m, {where}."), near: a place type to try ("Try {near}, between ..."), how?: one behaviour sentence }
 */
export const CLADES = [
  { id: 'bony', name: 'Bony fishes', sci: 'Actinopterygii', where: 'around reefs and in open water', near: 'near big reefs or in open water' },
  { id: 'sharks', name: 'Sharks and rays', sci: 'Chondrichthyes', where: 'along reefs and over the open sea', near: 'along reef edges or in open water' },
  { id: 'cetaceans', name: 'Cetaceans', sci: 'whales, dolphins, porpoises', where: 'in open water', near: 'in open water, away from the seabed' },
  { id: 'pinnipeds', name: 'Pinnipeds', sci: 'seals, sea lions, walrus', where: 'in the shallows', near: 'in the shallows', how: 'Stay calm and slow, and it may come to take a look at you.' },
  { id: 'sirenians', name: 'Sirenians', sci: 'dugong, manatee', where: 'over seagrass meadows', near: 'over seagrass meadows', how: 'It grazes slowly, nose to the seabed.' },
  { id: 'reptiles', name: 'Reptiles', sci: 'sea turtles', where: 'around reefs', near: 'near big reefs' },
  { id: 'cephalopods', name: 'Cephalopods', sci: 'squid, octopus, cuttlefish, nautilus', where: 'near the seabed and in open water', near: 'near reefs and rocky seabed' },
  { id: 'crustaceans', name: 'Crustaceans', sci: 'lobsters, crabs, shrimp, barnacles, krill, isopods', where: 'on the seabed', near: 'on the seabed, among rocks, reefs and wrecks' },
  { id: 'molluscs', name: 'Bivalves and other molluscs', sci: 'clams, oysters, snails, sea slugs', where: 'on the seabed', near: 'on reefs, rubble and sand', how: 'It moves slowly or sits still, and draws itself in when something moves close.' },
  { id: 'echinoderms', name: 'Echinoderms', sci: 'sea stars, sea urchins, sea cucumbers', where: 'on the seabed', near: 'on reefs, rubble and sand', how: 'It creeps along very slowly and draws itself in when something rushes close.' },
  { id: 'jellies', name: 'Jellyfish and comb jellies', sci: 'Cnidaria, Ctenophora', where: 'drifting in open water', near: 'in open water, where the current drifts', how: 'It drifts with the water rather than swimming against it.' },
  { id: 'seabirds', name: 'Seabirds', sci: 'gulls, boobies, albatrosses, pelicans, puffins', where: 'at the surface and in the air', near: 'near the surface, over open water or near islands' },
  { id: 'penguins', name: 'Penguins', sci: 'emperor, Adélie and gentoo penguins', where: 'on the ice and in the polar sea', near: 'near icebergs and ice floes in the cold southern sea', how: 'It is curious, and may come over to look at a calm sub.' },
  { id: 'other', name: 'Other', sci: '', where: 'in the sea', near: 'in open water or near reefs' },
];
const ORDER = new Map(CLADES.map((c, i) => [c.id, i]));
export const cladeById = (id) => CLADES[ORDER.get(id) ?? ORDER.get('other')];

const BY_ID = {
  bony: 'anthias tang chromis damsel wrasse snapper basslet sardine trevally mackerel fusilier ghost prism lantern angler gulper oarfish yellowfin mahi gbarracuda sailfish moray goliath moonfish bannerfish sunfish flyingfish',
  sharks: 'blacktip greyreef tiger manta hammerhead whaleshark',
  cetaceans: 'dolphin orca narwhal beluga humpback blue spermwhale',
  pinnipeds: 'seal sealion walrus',
  sirenians: 'dugong manatee',
  reptiles: 'hawksbill',
  cephalopods: 'reefsquid firefly giantsquid dumbo vampire octopus ventoctopus cuttlefish nautilus blueringed',
  crustaceans: 'isopod yeti shrimp spinylobster europeanlobster peacockmantis goosebarnacle giantbarnacle krill',
  molluscs: 'oyster giantclam hardclam pearloyster spanishdancer chromodoris seahare bluedragon conesnail triton queenconch tigercowrie',
  echinoderms: 'bluestar crownofthorns sunflowerstar diadema pencilurchin flowerurchin leopardcucumber californiacucumber blackcucumber',
  jellies: 'atolla moonjelly compassjelly',
  seabirds: 'browngull laughinggull booby frigatebird albatross puffin pelican',
  penguins: 'emperor adelie gentoo',
};
const ID = new Map();
for (const c in BY_ID) for (const id of BY_ID[c].split(' ')) ID.set(id, c);

/** tested in order against `${id} ${name} ${cls}` (lower case); sharks and rays come before whales ("whale shark"), cephalopods before fishes ("cuttlefish") */
const BY_RULE = [
  ['sharks', /shark|\bray\b|manta|skate|sawfish|chimaera|ratfish|stingray/],
  ['cetaceans', /whale|dolphin|porpoise|orca|narwhal|beluga|cachalot/],
  ['pinnipeds', /\bseal\b|sealion|sea lion|walrus|pinniped|elephant seal|fur seal/],
  ['sirenians', /dugong|manatee|sea cow|sirenian/],
  ['reptiles', /turtle|tortoise|sea snake|crocodile|iguana|terrapin|hawksbill|loggerhead/],
  ['cephalopods', /octopus|squid|cuttlefish|nautilus|sepia|argonaut|cephalopod|blueringed|blue-ringed/],
  ['crustaceans', /crab|shrimp|prawn|lobster|krill|isopod|amphipod|barnacle|crayfish|langoustine|copepod|crustacean/],
  ['molluscs', /clam|oyster|mussel|scallop|snail|nudibranch|sea slug|sea hare|aplysia|conch|conus|triton|glaucus|whelk|limpet|abalone|chiton|cowrie|shell|bivalve|mollus|\bcone\b/],
  ['echinoderms', /starfish|sea star|sea urchin|urchin|sea cucumber|holothur|brittle star|sand dollar|echinoderm/],
  ['jellies', /jelly|jellies|ctenophore|comb jelly|siphonophore|medusa|hydroid|portuguese man|sea nettle|cnidaria/],
  ['bony', /fish|\beel\b|tuna|barracuda|grouper|snapper|wrasse|goby|seahorse|pipefish|trevally|mackerel|sardine|anchov|herring|marlin|swordfish|sailfish|cod\b|\bschool\b|moray|\bbass|parrot|angel|butterfly|damsel|chromis|tang\b|clown|lionfish|scorpion|stonefish|flounder|sole\b|halibut|pufferfish|boxfish|trigger/],
];

/** the clade of a bestiary species (always one of CLADES) */
export function cladeOf(sp) {
  if (sp.clade && ORDER.has(sp.clade)) return cladeById(sp.clade);
  const id = ID.get(sp.id);
  if (id) return cladeById(id);
  const key = `${sp.id} ${sp.name || ''} ${sp.cls || ''}`.toLowerCase();
  for (const [c, re] of BY_RULE) if (re.test(key)) return cladeById(c);
  return cladeById('other');
}

/** split a species list into clade blocks, in CLADES order, empty blocks left out: [{ clade, items: [{ sp, i }] }] (i = index in `list` = page number - 1) */
export function groupByClade(list) {
  const blocks = CLADES.map((clade) => ({ clade, items: [] }));
  list.forEach((sp, i) => blocks[ORDER.get(cladeOf(sp).id)].items.push({ sp, i }));
  return blocks.filter((b) => b.items.length);
}
