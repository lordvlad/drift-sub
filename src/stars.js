import { FISH, SQUID, SHARKS, MANTAS, DOLPHINS, ORCAS, NARWHALS, BELUGAS, GIANT_SQUID, WHALES } from './species.js';
import { t } from './i18n.js';

/**
 * Bestiary star rules. A page holds 1-3 stars:
 *   1  seen (any recognisable shot)
 *   2  good portrait: the animal fills >= ~30% of the frame height (or a school / pod fills the frame), reasonably centred,
 *      sharp, lens not heavily cracked
 *   3  special moment, defined per species / class from the Photo-shot descriptor (see rules below)
 * Everything tolerates a missing descriptor / missing fields.
 */
export const STAR_GRANT = [0, 1.5, 3, 6];   // x species value (value floor 40/1.5 so that a one-star page pays at least 40)
export const grantFor = (sp, star) => Math.round(Math.max(sp.value || 0, 40 / 1.5) * STAR_GRANT[star] / 5) * 5;

const ids = (l) => new Set(l.map((s) => s.id));
const CLASS_OF = new Map();
for (const [cls, list] of [['fish', FISH], ['squid', SQUID], ['shark', SHARKS], ['ray', MANTAS], ['dolphin', DOLPHINS], ['orca', ORCAS], ['narwhal', NARWHALS], ['beluga', BELUGAS], ['giantsquid', GIANT_SQUID], ['whale', WHALES]])
  for (const id of ids(list)) CLASS_OF.set(id, cls);
const PREDATOR = new Set(['shark', 'orca', 'giantsquid']);
const PREY = new Set(['fish', 'squid']);
/** landmark types a habitat is "signature" for */
const HABITAT_LM = { vent: ['vent'], magma: ['magma', 'volcano'], volcano: ['magma', 'volcano'], cave: ['cave'], trench: ['trench'], wreck: ['wreck'], reef: ['bigreef'], bigreef: ['bigreef'], arch: ['arch'] };

const classOf = (sp, spot) => CLASS_OF.get(sp?.id) || sp?.cls || sp?.kind || spot?.kind || 'other';
const KNOWN = new Set(CLASS_OF.values());

const centred = (s) => (typeof s.x === 'number' && typeof s.y === 'number') ? Math.hypot(s.x, s.y) <= 0.75 : typeof s.cent === 'number' ? s.cent >= 0.35 : true;
const sharpShot = (sh) => (sh.blur ?? 0) <= 0.35 && (sh.damage ?? 0) <= 0.35;
const count = (s) => s.count || 1;
/** ★★: a good portrait of this spot */
export function isPortrait(s, sh = {}) {
  if (!sharpShot(sh) || !centred(s)) return false;
  const f = s.frac || 0, n = count(s);
  if (f >= 0.3) return true;
  if (n >= 10 && f >= 0.05) return true;          // a school that fills the frame
  if (n >= 3 && f >= 0.18) return true;           // a pod
  return false;
}

const lms = (sh) => (sh.landmarks || []).map((l) => l.type);
const hasLM = (sh, types) => lms(sh).some((t) => types.includes(t));
const night = (sh) => sh.phase === 'night';
/** predator and prey together: a sizeable predator plus a recognisable prey animal */
const hunt = (s, sh, others) => decent(s, sh, 0.15) && others.some((o) => PREY.has(o.cls) && (o.frac || 0) >= 0.03);
const decent = (s, sh, min = 0.08) => (s.frac || 0) >= min && sharpShot(sh);

/** a seal, sea lion or walrus resting on an island (s.haul, groups/pinnipeds.js) in the evening light */
const ISLES = ['islet', 'volisland', 'cay', 'mangrove'];
const haulDusk = ({ s, sh }) => !!s.haul && sh.phase === 'evening' && decent(s, sh, 0.05);
/** ★★★ for any animal in an over-under shot (lens at the waterline, the waterline across the middle of the frame, shot.over) of an island that fills a good part of the frame, over a reef seafloor */
const OVERUNDER = {
  test: ({ s, sh }) => typeof sh.over === 'number' && sh.over >= 0.3 && sh.over <= 0.7 && (sh.landmarks || []).some((l) => ISLES.includes(l.type) && (l.frac || 0) >= 0.1) && ((sh.biomes?.reef || 0) + (sh.biomes?.bigreef || 0) >= 0.25 || (sh.biomes?.mangrove || 0) >= 0.3) && decent(s, sh, 0.01),
  hint: 'two worlds in one frame',
};
/** Species-specific ★★★ rules: id -> { test(ctx), hint } where ctx = { s (spot), sh (shot), sp, cls, others (other spots) } */
/** a sea star mid-crawl, arms spread, in focus; a sea cucumber crawling with its tentacles out (not contracted) */
const starWalk = (s, sh) => !!(s.crawl && s.spread) && decent(s, sh, 0.12) && (sh.blur ?? 0) <= 0.2;
const cucFeed = (s, sh) => !!(s.crawl && s.relaxed) && decent(s, sh, 0.12) && (sh.blur ?? 0) <= 0.2;
// penguins (groups/penguins.js): s.chick = a colony with chicks (or a chick), s.dive = in the air over a dive-in or a porpoise arc, s.fly = underwater flight, s.berg / s.ice = standing on an iceberg / on ice; the moments: chicks, a dive-in splash, flight, a penguin on an iceberg
const penguinMoment = ({ s, sh }) => (!!s.chick && decent(s, sh, 0.04)) || (!!s.dive && decent(s, sh, 0.04)) || (!!s.fly && decent(s, sh, 0.06) && (sh.blur ?? 0) <= 0.3) || (!!s.berg && decent(s, sh, 0.05));
const RULES = {
  blue: { test: ({ s, sh }) => (s.frac || 0) >= 0.05 && (sh.blur ?? 0) <= 0.6, hint: 'a giant among giants' },
  giantsquid: { test: ({ s, sh }) => (s.frac || 0) >= 0.05 && (sh.blur ?? 0) <= 0.6, hint: 'it is rarely seen at all' },
  humpback: { test: ({ s, sh }) => (!!sh.calf && decent(s, sh, 0.05)) || (!!(s.air || s.leap) && decent(s, sh, 0.05)), hint: 'it is not always alone' },   // or caught in mid-breach
  orca: { test: ({ s, sh }) => (count(s) >= 3 && decent(s, sh, 0.06)) || (!!(s.air || s.leap) && decent(s, sh, 0.05)), hint: 'a family affair' },
  narwhal: { test: ({ s, sh }) => count(s) >= 3 && decent(s, sh, 0.06), hint: 'a family affair' },
  beluga: { test: ({ s, sh }) => count(s) >= 4 && decent(s, sh, 0.05), hint: 'it is curious, and rarely alone' },
  dolphin: { test: ({ s, sh }) => (count(s) >= 5 && decent(s, sh, 0.05)) || (!!(s.air || s.leap) && decent(s, sh, 0.04)), hint: 'the more the merrier' },   // or one in mid-air
  manta: { test: ({ s, sh }) => (hasLM(sh, ['arch', 'bigreef']) || count(s) >= 2) && decent(s, sh, 0.1), hint: 'it loves the big architecture of the sea' },
  seal: { test: (c) => (count(c.s) >= 2 && decent(c.s, c.sh, 0.06)) || haulDusk(c), hint: 'it is curious, and rarely alone' },   // or hauled out on an island at dusk
  sealion: { test: (c) => (count(c.s) >= 3 && decent(c.s, c.sh, 0.05)) || haulDusk(c), hint: 'playtime is better with friends' },
  walrus: { test: (c) => decent(c.s, c.sh, count(c.s) >= 2 ? 0.07 : 0.22) || haulDusk(c), hint: 'keep very still, and get close' },
  dugong: { test: ({ s, sh }) => count(s) >= 2 && decent(s, sh, 0.06), hint: 'a mother keeps her calf close' },
  manatee: { test: ({ s, sh }) => (!!s.breathe && decent(s, sh, 0.05)) || (!!s.family && count(s) >= 2 && decent(s, sh, 0.06)) || (!!s.graze && decent(s, sh, 0.2) && (sh.blur ?? 0) <= 0.2), hint: 'a breath of air, a calf kept close, a slow meal up close' },   // s.breathe = the nostrils above the water, s.family = a calf or a mate alongside, s.graze = the muzzle on the ground (groups/manatee.js)
  cuttlefish: { test: ({ s, sh }) => count(s) >= 2 && decent(s, sh, 0.06), hint: 'two of a kind, in colourful conversation' },
  nautilus: { test: ({ s, sh }) => night(sh) && (sh.depth ?? 99) <= 40 && decent(s, sh, 0.08), hint: 'it rises from the dark when the light is gone' },
  blueringed: { test: ({ s, sh }) => !!s.flash && decent(s, sh, 0.05), hint: 'a warning, if you dare to provoke it' },
  whaleshark: { test: ({ s, sh, others }) => decent(s, sh, 0.1) && others.some((o) => o.id === 'trevally'), hint: 'it never travels alone' },
  sunfish: { test: ({ s, sh }) => decent(s, sh, 0.15) && ((sh.depth ?? 99) <= 4 || (sh.biomes?.reef || 0) + (sh.biomes?.bigreef || 0) >= 0.3), hint: 'it likes to sunbathe, and to be cleaned' },
  pearloyster: { test: ({ s, sh }) => !!(s.open && s.pearl) && decent(s, sh, 0.08) && (sh.blur ?? 0) <= 0.15, hint: 'it keeps a treasure, and shows it only to the patient' },
  giantclam: { test: ({ s, sh }) => (s.dist ?? 99) <= 3 && decent(s, sh, 0.2), hint: 'get close, but gently' },
  oyster: { test: ({ s, sh }) => count(s) >= Math.max(10, (s.bank || 12) * 0.9) && decent(s, sh, 0.02), hint: 'there is strength in numbers' },
  lightfoot: { test: ({ s, sh }) => count(s) >= 4 && decent(s, sh, 0.04), hint: 'they gather where the waves wash the rocks' },
  spidercrab: { test: ({ s, sh }) => !!s.display && decent(s, sh, 0.15), hint: 'it stands tall for those who stay calm' },
  hermitcrab: { test: ({ s, sh }) => count(s) >= 2 && !!s.out && decent(s, sh, 0.05), hint: 'a quiet street of tiny homes' },
  hardclam: { test: ({ s, sh }) => !!s.open && decent(s, sh, 0.06), hint: 'it only comes out when it feels safe' },
  // the surface (groups/birds.js, the flying fish of groups/pelagic.js): s.air = an individual above the waves, s.leap = the animal's own breaching / leaping flag, s.plunge = a bird at the moment it enters the water
  flyingfish: { test: ({ s, sh }) => !!(s.air || s.leap) && decent(s, sh, 0.01), hint: 'it glides far on its fins' },
  browngull: { test: ({ s, sh }) => count(s) >= 3 && decent(s, sh, 0.012), hint: 'a gull is never alone' },
  laughinggull: { test: ({ s, sh }) => count(s) >= 4 && decent(s, sh, 0.012), hint: 'it loves the company of others' },
  booby: { test: ({ s, sh }) => !!s.plunge && decent(s, sh, 0.02), hint: 'it plunges, and so must you' },
  pelican: { test: ({ s, sh }) => !!s.plunge && decent(s, sh, 0.02), hint: 'it dives on its prey from high above' },
  frigatebird: { test: ({ s, sh }) => decent(s, sh, 0.03) && (count(s) >= 2 || hasLM(sh, ['islet', 'volisland', 'cay'])), hint: 'a master of the wind' },
  albatross: { test: ({ s, sh }) => !!s.air && decent(s, sh, 0.03) && !hasLM(sh, ['islet', 'volisland', 'cay']), hint: 'it rides the wind over the open sea' },
  puffin: { test: ({ s, sh }) => count(s) >= 3 && decent(s, sh, 0.02), hint: 'above the waves, this is a rare sight' },
  emperor: { test: penguinMoment, hint: 'it is at home on the ice, and keeps its young close' },
  adelie: { test: penguinMoment, hint: 'it is never far from the ice edge, and quick to leap' },
  gentoo: { test: penguinMoment, hint: 'it flies, but only under water' },
  // echinoderms (groups/echinoderms.js): s.crawl = on the move, s.spread = arms not curled, s.relaxed = not contracted, s.fanned = spines out, s.open = the flower urchin's pedicellariae fully open
  bluestar: { test: ({ s, sh }) => starWalk(s, sh) || (count(s) >= 3 && decent(s, sh, 0.05)), hint: 'a slow walk, and good company' },
  crownofthorns: { test: ({ s, sh }) => starWalk(s, sh) || (count(s) >= 3 && decent(s, sh, 0.05)), hint: 'where one thrives, more follow' },
  sunflowerstar: { test: ({ s, sh }) => starWalk(s, sh) || (count(s) >= 2 && decent(s, sh, 0.08)), hint: 'a giant that never stops walking' },
  diadema: { test: ({ s, sh }) => (night(sh) && !!s.fanned && decent(s, sh, 0.08)) || (count(s) >= 6 && decent(s, sh, 0.04)), hint: 'it comes out when the light is gone' },
  pencilurchin: { test: ({ s, sh }) => (count(s) >= 3 && decent(s, sh, 0.05)) || (!!s.fanned && decent(s, sh, 0.2)), hint: 'sturdy, and happiest in company' },
  flowerurchin: { test: ({ s, sh }) => !!s.open && decent(s, sh, 0.12) && (sh.blur ?? 0) <= 0.2, hint: 'it opens up for the patient' },
  leopardcucumber: { test: ({ s, sh }) => cucFeed(s, sh) || (count(s) >= 2 && decent(s, sh, 0.08)), hint: 'it feeds slowly, tentacles out' },
  californiacucumber: { test: ({ s, sh }) => cucFeed(s, sh) || (count(s) >= 2 && decent(s, sh, 0.06)), hint: 'it likes it cool, and keeps a slow pace' },
  blackcucumber: { test: ({ s, sh }) => cucFeed(s, sh) || (count(s) >= 3 && decent(s, sh, 0.05)), hint: 'a quiet gathering on the sand' },
  // gastropods (groups/gastropods.js): s.swim = the Spanish dancer rippling through the water, s.spread = not contracted, s.hop = the conch mid-hop, s.out = the cone snail out of its tuck, s.mantle = the cowrie's mantle fully out,
  // s.fanned = the blue dragon's cerata spread, s.below = the camera under the surface looking up through Snell's window at the raft
  spanishdancer: { test: ({ s, sh }) => !!s.swim && decent(s, sh, 0.08) && (sh.blur ?? 0) <= 0.3, hint: 'it dances, for those who keep their distance' },
  chromodoris: { test: ({ s, sh }) => count(s) >= 3 && decent(s, sh, 0.04), hint: 'jewels look best together' },
  seahare: { test: ({ s, sh }) => !!(s.crawl && s.spread) && decent(s, sh, 0.12) && (sh.blur ?? 0) <= 0.2, hint: 'slow and soft, and worth a patient look' },
  bluedragon: { test: ({ s, sh }) => (!!s.below && count(s) >= 2 && decent(s, sh, 0.015)) || (!!s.fanned && decent(s, sh, 0.05)), hint: 'it sails upside down, and shows its fingers to the patient' },
  conesnail: { test: ({ s, sh }) => !!s.out && (sh.phase === 'evening' || night(sh)) && decent(s, sh, 0.1), hint: 'it wakes at dusk, and hunts in the dark' },
  triton: { test: ({ s, sh, others }) => decent(s, sh, 0.06) && others.some((o) => o.id === 'crownofthorns' && (o.frac || 0) >= 0.03), hint: 'it follows a thorny trail' },
  queenconch: { test: ({ s, sh }) => !!s.hop && decent(s, sh, 0.1) && (sh.blur ?? 0) <= 0.2, hint: 'it moves in leaps, not in steps' },
  tigercowrie: { test: ({ s, sh }) => !!s.mantle && decent(s, sh, 0.12) && (sh.blur ?? 0) <= 0.2, hint: 'it wears its coat only when it feels safe' },
  greenturtle: { test: ({ s, sh }) => !!s.nest && decent(s, sh, 0.04), hint: 'it comes ashore when the sea is dark' },   // s.nest: ashore, digging, laying or covering a nest (groups/turtles.js)
  // crustaceans (groups/crustaceans.js): s.hidden = in a crevice (antennae and eyes only), s.queue = walking nose to tail in single file, s.claws = the lobster's claws raised, s.strike = the mantis shrimp's club mid-strike,
  // s.eyes = both mantis eyes turned head-on to the camera, s.open = the barnacle's cirri fully out, s.hole = a krill swarm parted round the sub (a whale or dolphin in the frame counts through the other spots)
  spinylobster: { test: ({ s, sh }) => (night(sh) && !!s.queue && count(s) >= 2 && decent(s, sh, 0.05)) || (!!s.hidden && decent(s, sh, 0.06) && (sh.blur ?? 0) <= 0.25), hint: 'by day it hides, by night it walks with friends' },
  europeanlobster: { test: ({ s, sh }) => !!s.claws && decent(s, sh, 0.12) && (sh.blur ?? 0) <= 0.25, hint: 'it stands up to those who come slowly' },
  peacockmantis: { test: ({ s, sh }) => (!!s.strike && decent(s, sh, 0.1) && (sh.blur ?? 0) <= 0.25) || (!!s.eyes && decent(s, sh, 0.15) && (sh.blur ?? 0) <= 0.2), hint: 'it watches with both eyes, and has a quick hand' },
  goosebarnacle: { test: ({ s, sh }) => !!s.open && count(s) >= 4 && decent(s, sh, 0.04) && (sh.blur ?? 0) <= 0.3, hint: 'it combs the water with feathery fingers' },
  giantbarnacle: { test: ({ s, sh }) => !!s.open && decent(s, sh, 0.1) && (sh.blur ?? 0) <= 0.25, hint: 'it opens its crown to the patient' },
  krill: { test: ({ s, sh, others }) => (decent(s, sh, 0.12) && !!s.hole) || (decent(s, sh, 0.1) && others.some((o) => (o.cls === 'whale' || o.cls === 'dolphin') && (o.frac || 0) >= 0.04)), hint: 'a cloud that parts for the big ones' },
  // mangrove coast (groups/mangrove-shore.js): s.skip = a mudskipper in the air mid-skip, s.sail = its dorsal fin up, s.wave = the male fiddler crab's big claw raised in its wave, s.fold = claws pulled in, s.above = a Cassiopea patch seen from the water above
  mudskipper: { test: ({ s, sh }) => (!!s.skip && decent(s, sh, 0.03)) || (!!s.sail && count(s) >= 2 && decent(s, sh, 0.05) && (sh.blur ?? 0) <= 0.25), hint: 'it leaves the ground, if only for a moment' },
  fiddlercrab: { test: ({ s, sh }) => !!s.wave && decent(s, sh, 0.1) && (sh.blur ?? 0) <= 0.2, hint: 'it calls to the whole flat with one big claw' },
  cassiopea: { test: ({ s, sh }) => count(s) >= 2 && !!s.above && decent(s, sh, 0.04) && (sh.blur ?? 0) <= 0.3, hint: 'it rests upside down, and shows its best side from above' },
  // mangrove fish (groups/mangrove-fish.js): s.spit = the archerfish's jet of water in the air, s.roll = the tarpon rolling at the surface (s.leap = it leaps clear), s.circle = lemon shark pups circling their patch of the flat
  archerfish: { test: ({ s, sh }) => !!s.spit && decent(s, sh, 0.03) && (sh.blur ?? 0) <= 0.3, hint: 'it spits at what it cannot reach' },
  nurseryfish: { test: ({ s, sh }) => count(s) >= 20 && (sh.phase === 'evening' || sh.phase === 'dawn') && decent(s, sh, 0.03), hint: 'a school keeps close under the roots, and flashes together at dusk' },
  tarpon: { test: ({ s, sh }) => !!(s.roll || s.leap) && decent(s, sh, 0.05), hint: 'it comes up for air, and for the light' },
  lemonpup: { test: ({ s, sh }) => !!s.circle && count(s) >= 2 && decent(s, sh, 0.06), hint: 'they circle quietly where the roots keep the big ones out' },
};
const CLASS_RULES = {
  shark: { test: ({ s, sh, others }) => hunt(s, sh, others) || (decent(s, sh, 0.1) && count(s) >= 3), hint: 'dinner is served?' },
  orca: { test: ({ s, sh, others }) => hunt(s, sh, others), hint: 'dinner is served?' },
  whale: { test: ({ s, sh }) => !!sh.calf && decent(s, sh, 0.05), hint: 'it is not always alone' },
  fish: { test: ({ s, sh, others }) => decent(s, sh, 0.03) && others.some((o) => PREDATOR.has(o.cls) && (o.frac || 0) >= 0.15), hint: 'company is not always friendly' },
  squid: { test: ({ s, sh, others }) => decent(s, sh, 0.03) && others.some((o) => PREDATOR.has(o.cls) && (o.frac || 0) >= 0.15), hint: 'company is not always friendly' },
};
const GLOW = { test: ({ s, sh, sp }) => !!(sp?.glow || sp?.biolum) && !sh.lit && (night(sh) || (sh.depth || 0) >= 30) && decent(s, sh, 0.04) && (count(s) >= 6 || (s.frac || 0) >= 0.1), hint: 'it likes the dark, and lights of its own' };
const SIGNATURE = { test: ({ s, sh, sp }) => { const h = HABITAT_LM[sp?.landmark || sp?.habitat || sp?.biome]; return !!h && hasLM(sh, h) && decent(s, sh, 0.1); }, hint: 'it belongs somewhere particular' };
const UNKNOWN = { test: ({ s, sh, sp }) => !!(s.rare || sp?.rare) && isPortrait(s, sh) && (night(sh) || lms(sh).length > 0), hint: 'something special?' };

const RULE_LIST = (id, cls) => {
  const l = [];
  if (RULES[id]) l.push(RULES[id]);
  if (CLASS_RULES[cls]) l.push(CLASS_RULES[cls]);
  l.push(GLOW, OVERUNDER, SIGNATURE);
  if (!RULES[id] && !KNOWN.has(cls)) l.push(UNKNOWN);
  return l;
};

/** Species-class hint for the ★★★ condition (kept vague on purpose). */
export function thirdStarHint(sp) {
  const cls = classOf(sp), l = RULE_LIST(sp.id, cls);
  return t((RULES[sp.id] || CLASS_RULES[cls] || (sp.glow || sp.biolum ? GLOW : null) || l[l.length - 1]).hint || 'something special?');
}

/**
 * Stars (1..3) one animal earned in one shot.
 * @param spot descriptor spot { id, frac, x, y, count, school, cent, rare }
 * @param shot Photo-shot descriptor (may be undefined)
 * @param sp species table entry (may be undefined)
 */
export function rate(spot, shot, sp) {
  const sh = shot || {}, spots = (sh.spots || []).filter((o) => o.id !== spot.id).map((o) => ({ ...o, cls: CLASS_OF.get(o.id) || o.cls || o.kind || 'other' }));
  const cls = classOf(sp, spot), ctx = { s: spot, sh, sp, cls, others: spots };
  for (const r of RULE_LIST(spot.id, cls)) { let ok = false; try { ok = r.test(ctx); } catch {} if (ok) return 3; }
  return isPortrait(spot, sh) ? 2 : 1;
}
