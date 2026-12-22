/**
 * Climate affinities: how well a species does in each climate zone of the sea (src/climate.js). One row per species id:
 *
 *   id: [polar, temperate, subtropical, tropical, hemisphere?]
 *
 * The four numbers are spawn multipliers 0..1.5 (0 = never there, 1 = as common as the game always had it); `hemisphere` is optional: 'n' keeps the species to the northern hemisphere
 * (latitude > 0, the -z side of the world) and 's' to the southern one; the real latitude decides (a debug-forced zone keeps the hemisphere), and the cut-off is smooth over +-5 degrees of latitude.
 * The spawn rate of a species at a site is the blended affinity there, sum over the zones of weight x affinity (`climateMul(id, x, z)` in climate.js), so ecotones fade a species in and out
 * smoothly; the spawn plan applies it ONCE per site (`clim` of `plan.define`, `admit(site, rate, mul)` for entity sites), see src/spawnplan.js. A multiplier above 1 can only raise the
 * spawn rate up to the `cap` of the spawn definition (the highest natural time-of-day rate, so it saturates there): use 1 for "richest" unless the definition has room.
 * Deep-sea animals are climate independent (1 everywhere): below the thermocline the sea is cold and dark everywhere.
 * A species missing here falls back to the row of its clade (`CLADE_CLIMATE`, clade ids of data/clades.js), then to 1 everywhere; tools/world/climate.test.mjs fails when a bestiary species has no row.
 *
 * Zone bands by |latitude|: tropical 0-23, subtropical 23-45, temperate 45-66, polar 66-90 degrees (ecotones about 8 degrees wide, ~1.8 km).
 */
export const ZONES = ['polar', 'temperate', 'subtropical', 'tropical'];

/** per clade: used for species without a row (new species land sensibly) */
export const CLADE_CLIMATE = {
  bony: [0, 0.5, 1, 1], sharks: [0, 0.4, 1, 1], cetaceans: [0.8, 1, 1, 0.8], pinnipeds: [0.3, 1, 0.6, 0.2], sirenians: [0, 0, 0.7, 1], reptiles: [0, 0, 0.8, 1],
  cephalopods: [0.1, 0.8, 1, 1], crustaceans: [0.1, 0.8, 1, 1], molluscs: [0, 0.5, 1, 1], echinoderms: [0, 0.5, 1, 1], jellies: [0.5, 1, 1, 0.8], seabirds: [0.3, 1, 1, 0.7], penguins: [1, 0.2, 0, 0], other: [0.2, 0.8, 1, 1],
};

export const CLIMATE = {
  // ---- reef and open-water fishes (schools): warm seas ----
  anthias: [0, 0, 0.9, 1], tang: [0, 0, 0.9, 1], chromis: [0, 0.1, 0.9, 1], damsel: [0, 0, 0.9, 1], wrasse: [0, 0, 0.9, 1], snapper: [0, 0, 0.9, 1], basslet: [0, 0, 0.9, 1],
  sardine: [0.2, 1, 1, 1], trevally: [0, 0.3, 1, 1], mackerel: [0.1, 1, 1, 0.9], fusilier: [0, 0, 0.9, 1], ghost: [0, 0, 0.9, 1], prism: [0, 0.1, 0.9, 1],
  reefsquid: [0, 0.1, 0.9, 1], firefly: [0.2, 1, 1, 1],
  // ---- sharks, rays, dolphins, whales ----
  blacktip: [0, 0.1, 0.9, 1], greyreef: [0, 0, 0.9, 1], tiger: [0, 0.4, 1, 1], manta: [0, 0, 0.9, 1], hammerhead: [0, 0.2, 1, 1], whaleshark: [0, 0, 0.8, 1],
  dolphin: [0.1, 0.9, 1, 1],
  orca: [1, 1, 0.5, 0.25], humpback: [1, 1, 0.9, 0.7], blue: [1, 1, 0.9, 0.5], spermwhale: [0.8, 1, 1, 1],
  narwhal: [1, 0, 0, 0, 'n'], beluga: [1, 0, 0, 0, 'n'],
  // ---- big pelagics and other fishes ----
  yellowfin: [0, 0.4, 1, 1], mahi: [0, 0.1, 1, 1], gbarracuda: [0, 0, 0.9, 1], sailfish: [0, 0.1, 0.9, 1], moray: [0, 0.2, 0.9, 1], goliath: [0, 0, 0.9, 1],
  moonfish: [0, 0.7, 1, 1], bannerfish: [0, 0, 0.9, 1], flyingfish: [0, 0, 0.8, 1], sunfish: [0, 0.7, 1, 1],
  // ---- turtles, sirenians, pinnipeds ----
  hawksbill: [0, 0, 0.9, 1], greenturtle: [0, 0, 0.9, 1], dugong: [0, 0, 0.8, 1], manatee: [0, 0, 0.7, 1],
  seal: [0.8, 1, 0.1, 0, 'n'], sealion: [0, 0.7, 1, 0.85], walrus: [1, 0, 0, 0, 'n'],   // the harbour seal is a northern animal (the south has the sea lion, the penguins)
  // ---- seabirds ----
  browngull: [0.3, 1, 1, 1], laughinggull: [0.3, 1, 1, 1], pelican: [0, 0.05, 0.9, 1], booby: [0, 0, 0.8, 1], frigatebird: [0, 0, 0.8, 1],
  albatross: [0.6, 1, 0.5, 0.1], puffin: [1, 1, 0, 0, 'n'],
  emperor: [1, 0.05, 0, 0, 's'], adelie: [1, 0.2, 0, 0, 's'], gentoo: [0.6, 1, 0.05, 0, 's'],   // penguins: the polar south, the gentoo also the cold south temperate sea (groups/penguins.js)
  // ---- cephalopods and other molluscs ----
  octopus: [0, 0.8, 1, 1], nautilus: [0, 0, 0.9, 1], blueringed: [0, 0.1, 0.9, 1], cuttlefish: [0, 0.8, 1, 1], giantsquid: [1, 1, 1, 1],
  spanishdancer: [0, 0, 0.9, 1], chromodoris: [0, 0.1, 0.9, 1], seahare: [0.3, 1, 0.2, 0], bluedragon: [0, 0.1, 0.9, 1], conesnail: [0, 0, 0.9, 1], triton: [0, 0, 0.9, 1],
  queenconch: [0, 0, 0.9, 1], tigercowrie: [0, 0, 0.9, 1],
  oyster: [0, 1, 1, 0.9], giantclam: [0, 0, 0.9, 1], hardclam: [0, 1, 1, 0.95], pearloyster: [0, 0, 0.9, 1],
  // ---- crustaceans ----
  lightfoot: [0, 0, 0.9, 1], spidercrab: [0.1, 1, 0.8, 0.2], hermitcrab: [0, 0.8, 1, 1], spinylobster: [0, 0.2, 1, 1], europeanlobster: [0.4, 1, 0.05, 0],
  peacockmantis: [0, 0, 0.9, 1], goosebarnacle: [0.1, 0.8, 1, 1], giantbarnacle: [0.8, 1, 0.1, 0], krill: [1, 1, 0.5, 0.2],
  // ---- mangrove coast: mud and shallow flat (tropical only) ----
  mudskipper: [0, 0, 0.3, 1], fiddlercrab: [0, 0, 0.3, 1], cassiopea: [0, 0, 0.4, 1],
  // ---- echinoderms ----
  bluestar: [0, 0, 0.9, 1], crownofthorns: [0, 0, 0.9, 1], sunflowerstar: [0.5, 1, 0.05, 0], diadema: [0, 0.1, 0.9, 1], pencilurchin: [0, 0, 0.9, 1], flowerurchin: [0, 0, 0.9, 1],
  leopardcucumber: [0, 0, 0.9, 1], californiacucumber: [0.4, 1, 0.1, 0], blackcucumber: [0, 0, 0.9, 1],
  // ---- jellies ----
  moonjelly: [0.5, 1, 1, 0.9], compassjelly: [0.2, 1, 0.6, 0.3],
  // ---- mangrove coast: fish and sharks ----
  archerfish: [0, 0, 0.3, 1], nurseryfish: [0, 0, 0.3, 1], tarpon: [0, 0, 0.4, 1], lemonpup: [0, 0, 0.3, 1],
  // ---- dark sea, trench and vent animals: the same everywhere ----
  lantern: [1, 1, 1, 1], atolla: [1, 1, 1, 1], angler: [1, 1, 1, 1], dumbo: [1, 1, 1, 1], gulper: [1, 1, 1, 1], vampire: [1, 1, 1, 1], oarfish: [1, 1, 1, 1],
  isopod: [1, 1, 1, 1], yeti: [1, 1, 1, 1], shrimp: [1, 1, 1, 1], ventoctopus: [1, 1, 1, 1],
};
