/**
 * Commission generation + matching (pure functions; no DOM). A commission is plain JSON:
 *   { id, kind (template key), var (variant: species id / landmark type, for variety), client, flavor, text (English long description),
 *     spec (long text spec), tspec (short title spec), reward (ABSOLUTE pearls, paid on top of the price when the matching snapshot is sold),
 *     rule (see `matches`), created, status: 'open' | 'done', rec? (album record id once fulfilled) }
 * Commissions are composed from the live game: discovered species, landmarks near the player (field.featuresNear), the active sub's depth reach
 * and gear (lamp, strobe, zoom lens). Every one is achievable with what the active sub can reach and carry.
 * Rules are checked against the Photo-shot descriptor of a snapshot (`rec.shot`); missing fields never throw.
 */
import { BESTIARY, FISH, SQUID } from '../species.js';
import { fillCurve } from '../photo.js';
import { t, nameOf } from '../i18n.js';

export const CLIENTS = {
  aquarium: { name: 'Coral Cove Aquarium', lines: ['Our new tank needs a reference image.', 'The children keep asking about this one.', 'We are redesigning the main hall.', 'A calm, honest picture would do nicely.'] },
  magazine: { name: 'Tideline Quarterly', lines: ['Our cover story needs a hero image.', 'We have a page to fill, and no rush.', 'Readers wrote in asking for this.', 'A quiet double-page spread is waiting.'] },
  station: { name: 'Halcyon Research Station', lines: ['For the survey archive, with thanks.', 'We could not get a camera out there ourselves.', 'Our field notes are missing a picture.', 'Any decent frame helps the survey.'] },
};
/** flavour lines that fit a kind of request, per client (a generic client line is used now and then instead) */
const FLAVOR = {
  portrait: {
    aquarium: ['We are planning its tank and need to see it as it really looks.', 'Our keepers want a true-to-life reference before it arrives.'],
    magazine: ['It deserves a proper portrait, unhurried and calm.', 'A single animal, a lot of blue: that is our next spread.'],
  },
  closeup: {
    aquarium: ['The sign above the tank needs a close, honest face.'],
    magazine: ['We want the reader to feel it looking back.'],
  },
  duo: {
    aquarium: ['We are planning a mixed tank and want to see who gets along.'],
    magazine: ['A double portrait would open our feature beautifully.'],
  },
  pair: {
    aquarium: ['Will these two share a tank? A picture of them together would tell us.'],
    magazine: ['Two stars, one page: the readers will love it.'],
  },
  school: {
    aquarium: ['The big tank feels empty without a shoal moving through it.'],
    magazine: ['We want a full wall of silver for the centre fold.'],
  },
  deep: {
    station: ['Our instruments only reach so far. Show us what lives down there.'],
    magazine: ['Readers always ask what the deep looks like.'],
  },
  rare: {
    station: ['We have logged this only once. Another record would help a lot.'],
  },
  landmark: {
    station: ['The survey map has a blank here. A photograph would fill it.'],
    magazine: ['A place like this sells the whole issue.'],
  },
  whale: {
    station: ['We follow these families every season and keep missing them with a camera.'],
    magazine: ['Nothing moves readers like a family, close together.'],
  },
  pod: {
    aquarium: ['Our visitors adore them. A group photo would hang in the entrance.'],
    magazine: ['A whole family in one frame: that is our dream picture.'],
  },
  hunt: {
    station: ['We study who eats whom, and one frame says it all.'],
    aquarium: ['Our feeding talk needs an honest picture of the wild thing.'],
  },
  glow: {
    station: ['Glowing animals are hard to film and easy to miss. Lamps off, please.'],
    magazine: ['Our night issue needs real light from the deep.'],
  },
  scenic: {
    magazine: ['Sunbeams over coral: the cover of our dreams.'],
  },
  lamp: {
    station: ['We would like to see what your headlights reveal in the dark.'],
    magazine: ['Lamplight on the sea is our next photo spread.'],
  },
  strobe: {
    station: ['A flash picture shows true colour at depth.'],
    magazine: ['We need a frozen moment, lit from within.'],
  },
  zoom: {
    station: ['Some animals shy away from the sub. A long lens is the only way.'],
    magazine: ['A long-lens shot, please: we love that compressed look.'],
  },
};
export const SLOTS = 3;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const r5 = (x) => Math.round(x / 5) * 5;
const pickOne = (a) => a[Math.floor(Math.random() * a.length)];
const wpick = (items, w) => { const tot = items.reduce((s, x) => s + w(x), 0); let r = Math.random() * tot; for (const x of items) { r -= w(x); if (r <= 0) return x; } return items[items.length - 1]; };

/**
 * Landmark kinds that can be requested: [description, short title, pearls a typical good picture of it earns].
 * photo.js LANDMARK_VALUE (3.4 pearls x value x fill x composition x light) priced a well-framed shot at roughly 15 + 3 x value, with its backdrop bonus.
 */
const LM_VALUE = { vent: 6, magma: 7, volcano: 12, wreck: 4, arch: 4, cave: 4, trench: 6, bigreef: 4, canyon: 4, garden: 3, seamount: 4, dropoff: 3 };
const LM_TEXT = {
  vent: ['A hydrothermal vent in the frame', 'Vent view'],
  magma: ['A glowing magma rift, in the frame', 'Magma rift'],
  volcano: ['An undersea volcano, in the frame', 'Undersea volcano'],
  wreck: ['A wreck resting on the seabed', 'Wreck visit'],
  arch: ['A natural rock arch, in the frame', 'Rock arch'],
  cave: ['A cave mouth, in the frame', 'Cave mouth'],
  trench: ['The edge of a trench, in the frame', 'Trench edge'],
  bigreef: ['A great reef, in the frame', 'Great reef'],
  canyon: ['A canyon wall, in the frame', 'Canyon wall'],
  garden: ['A coral garden, in the frame', 'Coral garden'],
  seamount: ['A seamount rising from the seabed, in the frame', 'Seamount'],
  dropoff: ['A drop-off edge, in the frame', 'The drop-off'],
};
/** shallowest sub depth that reaches each landmark kind - only used when the live terrain cannot be asked (conservative) */
const LM_DEPTH = { arch: 5, bigreef: 5, wreck: 15, cave: 20, vent: 30, magma: 30, volcano: 25, trench: 60, garden: 15, canyon: 25, seamount: 30, dropoff: 30 };
const HABITAT_SPECIAL = new Set(['vent', 'magma', 'volcano', 'cave', 'trench', 'wreck']);
const PRED = new Set(['blacktip', 'greyreef', 'tiger', 'orca', 'giantsquid']);
const FISH_IDS = new Set(FISH.map((s) => s.id));
const PREY = new Set([...FISH, ...SQUID].map((s) => s.id));
const spotOk = (s, min = 0.03) => (s.frac || 0) >= min;

/** Short titles of commissions saved before titles existed (by kind), and generic fallbacks. */
const KIND_TITLE = { portrait: 'Portrait request', duo: 'Two species', school: 'School of fish', rareDeep: 'Rare and deep', landmark: 'A place worth a picture', calf: 'Mother and calf', pod: 'Group portrait', hunt: 'Hunter and hunted', glow: 'Lights in the dark', scenic: 'Reef in the rays' };

/**
 * Commission texts with parameters are stored as a spec { key (English template = translation key), p (params, species params hold the
 * English name), sp ({ param: speciesId } - resolved through the content tables), tr ([params translated on their own]) } so that
 * they render in the language active at display time. `text` always holds the English rendering (used for de-duplication).
 */
const fillEn = (s, p) => s.replace(/\{(\w+)\}/g, (m, k) => (k in p ? String(p[k]) : m));
export function specText(spec, loc = true) {
  const p = { ...spec.p };
  if (loc) {
    for (const [k, id] of Object.entries(spec.sp || {})) p[k] = nameOf('fauna', id, p[k]);
    for (const k of spec.tr || []) p[k] = t(p[k]);
    return t(spec.key, p);
  }
  return fillEn(spec.key, p);
}
/** commissions saved before specs existed only carry the English text: recover the template from it */
function legacySpec(text) {
  let m;
  if ((m = /^A school of at least (\d+) fish, sharp$/.exec(text))) return { key: 'A school of at least {n} fish, sharp', p: { n: m[1] } };
  if ((m = /^A rare animal below (\d+) m$/.exec(text))) return { key: 'A rare animal below {depth} m', p: { depth: m[1] } };
  if ((m = /^(Dolphins|Orcas): at least (\d+) together in one frame$/.exec(text))) return { key: `${m[1]}: at least {n} together in one frame`, p: { n: m[2] } };
  if ((m = /^(An?) (.+?)( at dusk| at dawn| in the morning light)?, filling (a third|a quarter) of the frame$/.exec(text))) {
    const sp = BESTIARY.find((s) => s.name === m[2]), ph = m[3] && m[3].trim();
    const p = { art: m[1], species: m[2], frac: m[4], ...(ph ? { phase: ph } : {}) };
    return { key: ph ? '{art} {species} {phase}, filling {frac} of the frame' : '{art} {species}, filling {frac} of the frame', p, sp: sp ? { species: sp.id } : {}, tr: ph ? ['phase', 'frac'] : ['frac'] };
  }
  return null;
}
/** display text of a commission in the active language (static texts are plain translation keys) */
export const commissionText = (c) => { const spec = c.spec || legacySpec(c.text); return spec ? specText(spec) : t(c.text); };
/** short title ("Moray at dusk") shown on the card, in the sale message and in the album */
export function commissionTitle(c) {
  if (c.tspec) return specText(c.tspec);
  const sp = c.spec || legacySpec(c.text || '');
  if (c.kind === 'portrait' && sp && sp.sp && sp.sp.species) return specText({ key: '{species} portrait', p: { species: sp.p.species }, sp: sp.sp });
  if (c.kind === 'landmark' && c.rule && c.rule.lm && LM_TEXT[c.rule.lm[0]]) return t(LM_TEXT[c.rule.lm[0]][1]);
  return t(KIND_TITLE[c.kind] || 'Photo request');
}
export const flavorText = (c) => t(c.flavor);

/**
 * Does a snapshot descriptor satisfy a rule? Rule fields (all optional, all must hold):
 *   sp (species id) + minFrac (animal height / frame height), all (these species together), animal (any animal at least this big in frame),
 *   phases[], lm[] (a landmark of one of these types in frame), species (n distinct species), school (n animals of one species), rare, minDepth,
 *   calf, sharp, pod {sp, n}, predator (a predator and prey together), glow (n animals of a glowing species), dark (lamps off, and night or deeper than 30 m),
 *   lit (lamps on), strobe (flash used), zoom (at least this lens factor), scenic {coral, rays}
 */
export function matches(rule, sh) {
  if (!sh) return false;
  const spots = (sh.spots || []).filter((s) => spotOk(s, 0.02));
  if ((sh.damage ?? 0) > 0.5) return false;
  if (rule.sharp && (sh.blur ?? 0) > 0.3) return false;
  if (rule.phases && !rule.phases.includes(sh.phase)) return false;
  if (rule.lm && !(sh.landmarks || []).some((l) => rule.lm.includes(l.type))) return false;
  if (rule.minDepth && (sh.depth || 0) < rule.minDepth) return false;
  if (rule.calf && !sh.calf) return false;
  if (rule.sp && !spots.some((s) => s.id === rule.sp && (s.frac || 0) >= (rule.minFrac ?? 0.03))) return false;
  if (rule.all && !rule.all.every((id) => spots.some((s) => s.id === id && (s.frac || 0) >= 0.04))) return false;
  if (rule.animal && !spots.some((s) => (s.frac || 0) >= rule.animal)) return false;
  if (rule.species && new Set(spots.map((s) => s.id)).size < rule.species) return false;
  if (rule.school && !spots.some((s) => (s.count || 1) >= rule.school)) return false;
  if (rule.rare && !spots.some((s) => s.rare && (s.frac || 0) >= 0.05)) return false;
  if (rule.pod && !spots.some((s) => s.id === rule.pod.sp && (s.count || 1) >= rule.pod.n)) return false;
  if (rule.predator) {
    const pr = spots.some((s) => (PRED.has(s.id) || s.kind === 'shark') && (s.frac || 0) >= 0.1);
    const prey = spots.some((s) => (PREY.has(s.id) || s.kind === 'fish' || s.kind === 'squid') && (s.frac || 0) >= 0.03);
    if (!pr || !prey) return false;
  }
  if (rule.glow && !spots.some((s) => (s.count || 1) >= rule.glow && BESTIARY.find((b) => b.id === s.id)?.glow)) return false;
  if (rule.dark && (sh.lit || !(sh.phase === 'night' || (sh.depth || 0) >= 30))) return false;
  if (rule.lit && !sh.lit) return false;
  if (rule.strobe && !sh.strobe) return false;
  if (rule.zoom && !((sh.zoom || 1) >= rule.zoom - 0.05)) return false;
  if (rule.scenic && ((sh.coral || 0) < rule.scenic.coral || (sh.rays || 0) < rule.scenic.rays)) return false;
  return true;
}

/** Landmark kinds (with how many) within reach of the sub around the player right now: { vent: 2, wreck: 1 }; null when the terrain cannot say. */
function nearbyLandmarks(game, maxDepth) {
  try {
    const p = game.sub.pos, out = {};
    for (const f of game.field.featuresNear(p.x, p.z, 1100) || []) {
      if (!LM_TEXT[f.type] || !(-f.y <= maxDepth - 6)) continue;
      out[f.type] = (out[f.type] || 0) + 1;
    }
    return out;
  } catch { return null; }
}

/** Generation context from the live game: the ACTIVE sub's reach and gear, what the player has found, the landmarks around. */
export function context(game) {
  const f = game.fleet, owned = f.owned || ['lemon'];
  let st = {}; try { st = f.stats(); } catch {}
  const maxDepth = Math.max(st.maxDepth || 60, 30);
  const found = game.bestiary.found || {}, disc = BESTIARY.filter((s) => found[s.id]).length;
  const g = clamp(0.6 * (disc / Math.max(1, BESTIARY.length)) + 0.4 * ((owned.length - 1) / 3), 0, 1);
  const gear = { lamp: !!st.hasLamp, strobe: !!st.strobe, zoom: Math.max(1, ...(st.zoomLevels || [1])) };
  return { maxDepth, found, g, owned: owned.length, gear, near: nearbyLandmarks(game, maxDepth) };
}

const accessible = (ctx) => BESTIARY.filter((s) => s.min + 2 <= ctx.maxDepth && (!HABITAT_SPECIAL.has(s.habitat) || ctx.found[s.id]));
/** pick weight of a species: discovered ones first, rare ones as the player progresses, bulky ones less often (value^0.3) */
const spW = (ctx, s) => (s.rare ? (0.3 + ctx.g) * (ctx.found[s.id] ? 1 : 0.25) : 1) * (ctx.found[s.id] ? 2 : 1) * (s.weight || 1) ** 0.3;   // a rare animal nobody has seen yet is rarely asked for
const when = [['evening', 'at dusk'], ['dawn', 'at dawn'], ['morning', 'in the morning light']];
const article = (name) => (/^[aeiou]/i.test(name) ? 'An' : 'A');
const PRICE = 3.4;   // photo.js PRICE: pearls for a rarity-1 subject filling the frame

/** pearls a good picture of this species at this fill earns (photo.js: value x kind x PRICE x fill x composition ~0.8, plus a little for the seascape) */
const typical = (sp, frac) => 6 + (sp.value || 5) * (FISH_IDS.has(sp.id) ? 1.5 : 1) * PRICE * fillCurve(frac) * 0.8;
/** 0..1: how rare / valuable a species is (log of its value: tang 5 -> .26, shark 70 -> .68, humpback 400 -> .96) */
const rarity = (sp) => clamp(Math.log10(sp.value || 5) / 2.7, 0, 1) * 0.8 + (sp.rare ? 0.2 : 0);
/**
 * The reward is an ABSOLUTE bonus: the typical price of a good picture of the subject x (1 + 2 x difficulty), i.e. one to three good snapshots.
 * Difficulty d (0..1) comes from the rarity of the species, the depth and the special conditions of the request.
 */
const pay = (base, d) => clamp(r5(base * (1 + 2 * clamp(d, 0, 1))), 20, 2500);

/**
 * Templates: each returns { spec, text, tspec, rule, base (typical price of a good picture of it), d (difficulty 0..1), clients, flav (FLAVOR key), var } or null.
 * Titles and descriptions of every template are translation keys (see locales/de/game.js).
 */
const TEMPLATES = {
  portrait: { w: 3, make(ctx) {
    const sp = wpick(accessible(ctx), (s) => spW(ctx, s));
    if (!sp) return null;
    const big = sp.len && sp.len[0] > 10, frac = big ? 0.25 : 0.3;
    const rule = { sp: sp.id, minFrac: frac, sharp: true };
    const night = sp.glow || (sp.max >= 40 && sp.min >= 25);   // deep dwellers are fine whenever
    let ph = null;
    if (!night && Math.random() < 0.5) { const [pid, label] = pickOne(when); rule.phases = pid === 'evening' || pid === 'dawn' ? [pid] : [pid, 'day']; ph = label; }
    const p = { art: article(sp.name), species: sp.name, frac: frac >= 0.3 ? 'a third' : 'a quarter' };
    if (ph) p.phase = ph;
    const spec = { key: ph ? '{art} {species} {phase}, filling {frac} of the frame' : '{art} {species}, filling {frac} of the frame', p, sp: { species: sp.id }, tr: ph ? ['phase', 'frac'] : ['frac'] };
    const tspec = ph ? { key: '{species} {phase}', p: { species: sp.name, phase: ph }, sp: { species: sp.id }, tr: ['phase'] } : { key: '{species} portrait', p: { species: sp.name }, sp: { species: sp.id } };
    return { spec, tspec, rule, base: typical(sp, frac), d: 0.1 + 0.55 * rarity(sp) + 0.2 * clamp(sp.min / ctx.maxDepth, 0, 1) + (rule.phases ? 0.15 : 0), clients: ['aquarium', 'magazine'], flav: 'portrait', var: sp.id };
  } },
  closeup: { w: 1.3, make(ctx) {
    const sp = wpick(accessible(ctx).filter((s) => !(s.len && s.len[0] > 6) && (!s.rare || ctx.found[s.id])), (s) => spW(ctx, s));
    if (!sp) return null;
    const rule = { sp: sp.id, minFrac: 0.5, sharp: true };
    return { spec: { key: '{species}: a close portrait, filling half of the frame', p: { species: sp.name }, sp: { species: sp.id } }, tspec: { key: '{species} up close', p: { species: sp.name }, sp: { species: sp.id } },
      rule, base: typical(sp, 0.5), d: 0.3 + 0.4 * rarity(sp), clients: ['aquarium', 'magazine'], flav: 'closeup', var: sp.id };
  } },
  duo: { w: 1.3, make(ctx) {
    const reef = ctx.near ? !!ctx.near.bigreef : false;
    const n = ctx.g > 0.5 && Math.random() < 0.5 ? 3 : 2;
    const rule = { species: n }; let key = n === 2 ? 'Two species in one frame' : 'Three species in one frame', title = n === 2 ? 'Two of a kind' : 'Three in one frame';
    if (reef && Math.random() < 0.7) { rule.lm = ['bigreef']; key += ' at the big reef'; title = n === 2 ? 'Reef company' : 'Reef crowd'; }
    return { text: key, tspec: { key: title, p: {} }, rule, base: 25 + 20 * n, d: 0.2 + 0.2 * (n - 2) + (rule.lm ? 0.2 : 0), clients: ['magazine', 'aquarium'], flav: 'duo', var: key };
  } },
  pair: { w: 1.5, make(ctx) {
    const pool = accessible(ctx).filter((s) => (s.habitat === 'reef' || s.habitat === 'open') && !(s.len && s.len[0] > 6));
    const a = wpick(pool, (s) => spW(ctx, s));
    if (!a) return null;
    const mates = pool.filter((b) => b.id !== a.id && b.habitat === a.habitat && Math.min(a.max, b.max) - Math.max(a.min, b.min) >= 12);
    const b = mates.length ? wpick(mates, (s) => spW(ctx, s)) : null;
    if (!b) return null;
    const [x, y] = a.name < b.name ? [a, b] : [b, a];
    return { spec: { key: '{a} and {b} together in one frame', p: { a: x.name, b: y.name }, sp: { a: x.id, b: y.id } }, tspec: { key: '{a} and {b}', p: { a: x.name, b: y.name }, sp: { a: x.id, b: y.id } },
      rule: { all: [x.id, y.id], sharp: true }, base: (typical(x, 0.15) + typical(y, 0.15)) * 1.15, d: 0.3 + 0.3 * Math.max(rarity(x), rarity(y)), clients: ['aquarium', 'magazine'], flav: 'pair', var: x.id + '+' + y.id };
  } },
  school: { w: 2, make(ctx) {
    const n = [20, 30, 40, 60][Math.min(3, Math.floor(ctx.g * 3.2 + Math.random() * 1.2))];
    return { spec: { key: 'A school of at least {n} fish, sharp', p: { n } }, tspec: { key: 'School of {n}', p: { n } }, rule: { school: n, sharp: true }, base: 10 + 0.5 * n, d: n / 90, clients: ['aquarium', 'magazine'], flav: 'school', var: 'school' + n };
  } },
  rareDeep: { w: 1.4, make(ctx) {
    const rare = BESTIARY.filter((s) => s.rare && s.min + 2 <= ctx.maxDepth && !HABITAT_SPECIAL.has(s.habitat));
    let depth = clamp(r5(ctx.maxDepth * (0.5 + 0.25 * ctx.g)), 20, 70);
    while (depth > 15 && !rare.some((s) => s.max >= depth + 2 && s.min <= depth)) depth -= 5;
    if (depth < 15 || !rare.length) return null;
    // median pearls of a decently framed picture of a rare animal that lives that deep
    const here = rare.filter((s) => s.max >= depth + 2 && s.min <= depth).map((s) => typical(s, 0.25)).sort((a, b) => a - b), mid = here[Math.floor(here.length / 2)];
    if (!here.length) return null;
    return { spec: { key: 'A rare animal below {depth} m', p: { depth } }, tspec: { key: 'Rare below {depth} m', p: { depth } }, rule: { rare: true, minDepth: depth }, base: mid, d: 0.25 + 0.6 * depth / ctx.maxDepth, clients: ['station'], flav: 'rare', var: 'rare' + depth };
  } },
  deep: { w: 1.2, make(ctx) {
    if (ctx.maxDepth < 40) return null;
    const depth = clamp(r5(ctx.maxDepth * (0.55 + 0.25 * Math.random())), 25, ctx.maxDepth - 8);
    if (!BESTIARY.some((s) => s.max >= depth + 2 && s.min <= depth && !HABITAT_SPECIAL.has(s.habitat))) return null;
    return { spec: { key: 'Any animal below {depth} m, sharp', p: { depth } }, tspec: { key: 'Down to {depth} m', p: { depth } }, rule: { animal: 0.06, minDepth: depth, sharp: true }, base: 25 + depth, d: 0.2 + 0.6 * depth / ctx.maxDepth, clients: ['station', 'magazine'], flav: 'deep', var: 'deep' + depth };
  } },
  landmark: { w: 1.8, make(ctx) {
    let types;
    if (ctx.near) types = Object.keys(ctx.near);   // landmarks that exist around the player and that the sub can reach
    else types = Object.keys(LM_TEXT).filter((k) => LM_DEPTH[k] <= ctx.maxDepth);
    types = types.filter((k) => LM_TEXT[k]);
    if (!types.length) return null;
    const tp = wpick(types, (k) => (ctx.recent || []).includes('lm:' + k) ? 0.15 : 1), [text, title] = LM_TEXT[tp];
    return { text, tspec: { key: title, p: {} }, rule: { lm: [tp], sharp: true }, base: 15 + 3 * LM_VALUE[tp], d: 0.25 + 0.5 * LM_VALUE[tp] / 12, clients: ['station', 'magazine'], flav: 'landmark', var: 'lm:' + tp };
  } },
  calf: { w: 0.7, make(ctx) {
    const wh = BESTIARY.filter((s) => (s.id === 'humpback' || s.id === 'blue') && s.min + 2 <= ctx.maxDepth);
    if (!wh.length) return null;
    return { text: 'A whale mother and her calf', tspec: { key: 'Mother and calf', p: {} }, rule: { calf: true }, base: 300, d: 0.6, clients: ['station', 'magazine'], flav: 'whale', var: 'calf' };
  } },
  pod: { w: 1, make(ctx) {
    const sp = pickOne(BESTIARY.filter((s) => (s.id === 'dolphin' || s.id === 'orca') && s.min + 2 <= ctx.maxDepth));
    if (!sp) return null;
    const n = sp.id === 'dolphin' ? 4 + Math.floor(ctx.g * 3) : 3, dol = sp.id === 'dolphin';
    return { spec: { key: dol ? 'Dolphins: at least {n} together in one frame' : 'Orcas: at least {n} together in one frame', p: { n } }, tspec: { key: dol ? 'Dolphin pod' : 'Orca pod', p: {} }, rule: { pod: { sp: sp.id, n }, sharp: true },
      base: typical(sp, 0.2) * (1 + 0.5 * Math.log2(n)), d: 0.45 + 0.3 * rarity(sp), clients: ['magazine', 'aquarium'], flav: 'pod', var: sp.id + 'pod' };
  } },
  hunt: { w: 1, make() { return { text: 'A predator and its prey in one frame', tspec: { key: 'Hunter and hunted', p: {} }, rule: { predator: true, sharp: true }, base: 60, d: 0.55, clients: ['aquarium', 'station'], flav: 'hunt', var: 'hunt' }; } },
  glow: { w: 0.9, make(ctx) {
    const sp = BESTIARY.filter((s) => (s.glow || s.biolum) && s.min + 2 <= ctx.maxDepth);
    if (!sp.length) return null;
    return { text: 'Glowing animals in the dark: lamps off, in the frame', tspec: { key: 'Lights in the dark', p: {} }, rule: { dark: true, glow: 6, sharp: true }, base: 45, d: 0.5, clients: ['station', 'magazine'], flav: 'glow', var: 'glow' };
  } },
  scenic: { w: 0.9, make() { return { text: 'Light rays falling over a coral reef', tspec: { key: 'Reef in the rays', p: {} }, rule: { scenic: { coral: 8, rays: 2 } }, base: 40, d: 0.3, clients: ['magazine'], flav: 'scenic', var: 'scenic' }; } },
  lamp: { w: 1.1, make(ctx) {
    if (!ctx.gear.lamp) return null;
    const night = Math.random() < 0.5, depth = clamp(r5(ctx.maxDepth * 0.4), 20, 40);
    const rule = night ? { lit: true, phases: ['night'], animal: 0.08, sharp: true } : { lit: true, minDepth: depth, animal: 0.08, sharp: true };
    return night
      ? { text: 'An animal in your lamplight, at night', tspec: { key: 'Lamplight at night', p: {} }, rule, base: 30, d: 0.35, clients: ['station', 'magazine'], flav: 'lamp', var: 'lampnight' }
      : { spec: { key: 'An animal in your lamplight below {depth} m', p: { depth } }, tspec: { key: 'Lamplight below {depth} m', p: { depth } }, rule, base: 30 + depth, d: 0.35 + 0.3 * depth / ctx.maxDepth, clients: ['station', 'magazine'], flav: 'lamp', var: 'lampdeep' };
  } },
  strobe: { w: 1.1, make(ctx) {
    if (!ctx.gear.strobe) return null;
    const depth = clamp(r5(ctx.maxDepth * 0.4), 20, 45);
    return { spec: { key: 'An animal lit by the strobe below {depth} m', p: { depth } }, tspec: { key: 'Flash below {depth} m', p: { depth } }, rule: { strobe: true, minDepth: depth, animal: 0.1, sharp: true }, base: 35 + depth, d: 0.4 + 0.3 * depth / ctx.maxDepth, clients: ['station', 'magazine'], flav: 'strobe', var: 'strobe' };
  } },
  zoom: { w: 1.1, make(ctx) {
    if (ctx.gear.zoom < 2) return null;
    const z = ctx.gear.zoom >= 4 && Math.random() < 0.5 ? 4 : 2;
    return { spec: { key: 'An animal photographed with the {z}\u00D7 zoom lens, sharp', p: { z } }, tspec: { key: 'Long lens {z}\u00D7', p: { z } }, rule: { zoom: z, animal: 0.1, sharp: true }, base: 35, d: 0.3 + 0.1 * z / 4, clients: ['station', 'magazine'], flav: 'zoom', var: 'zoom' + z };
  } },
};

/**
 * Build one new commission that differs from the open ones. `ctx.recent` = recent kinds / variants (species, landmark types): both are picked less often.
 * Returns null when nothing fits.
 */
export function generate(game, have = [], extra = {}) {
  const ctx = { ...context(game), ...extra };
  const used = new Set(have.map((c) => c.kind)), texts = new Set(have.map((c) => c.text)), vars = new Set(have.map((c) => c.var).filter(Boolean));
  const recent = ctx.recent || [];
  for (let tries = 0; tries < 40; tries++) {
    const keys = Object.keys(TEMPLATES);
    const key = wpick(keys, (k) => TEMPLATES[k].w * (used.has(k) ? 0.1 : 1) * (recent.includes(k) ? 0.4 : 1));
    const m = TEMPLATES[key].make(ctx);
    if (!m) continue;
    const text = m.spec ? specText(m.spec, false) : m.text;
    if (texts.has(text) || vars.has(m.var) || (recent.includes(m.var) && tries < 25)) continue;
    const client = m.clients.length ? pickOne(m.clients) : 'aquarium', now = Date.now();
    const lines = (FLAVOR[m.flav] || {})[client];
    const flavor = lines && Math.random() < 0.7 ? pickOne(lines) : pickOne(CLIENTS[client].lines);
    return { id: now.toString(36) + Math.random().toString(36).slice(2, 6), kind: key, var: m.var, client, flavor, text, spec: m.spec, tspec: m.tspec, rule: m.rule,
      reward: pay(m.base, m.d), created: now, status: 'open' };
  }
  return null;
}
