import * as THREE from 'three';
import { CS } from './terrain.js';
import { detectFlora, floraSeen, FLORA_VALUE } from './encyclopedia/flora-detect.js';
import { ruinSubjects } from './landmarks-ruins.js';
import { registerSetting } from './settings.js';
import { sea as waves } from './sea.js';
import { inOverBand } from './periscope.js';

const v = new THREE.Vector3(), tmp = new THREE.Vector3();
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const FISH_LEN = 1.1, BIG_LEN = 1.12;

/** Line of sight from camera to p is blocked if the seabed rises above the ray. */
function occluded(field, cam, p) {
  for (let i = 1; i <= 7; i++) {
    const t = i / 8, x = cam.x + (p.x - cam.x) * t, z = cam.z + (p.z - cam.z) * t, y = cam.y + (p.y - cam.y) * t;
    if (field.heightAt(x, z) > y + 0.4) return true;
  }
  return false;
}

/** NDC projection if the point is inside the view volume, else null */
function inView(camera, x, y, z, out) {
  out.set(x, y, z).project(camera);
  return out.z > -1 && out.z < 1 && Math.abs(out.x) < 1 && Math.abs(out.y) < 1 ? out : null;
}

const PRICE = 3.4;
/** pearls every recognised animal is worth on top of its species value (keeps a sardine from being worth ~nothing next to a whale: the spread is ~40x, not ~130x) */
const FLOOR = 18;
/** base value of a landmark that fills the frame (rare named wrecks: 12; unlisted rock formations: 4) */
const LANDMARK_VALUE = { volcano: 12, magma: 7, vent: 6, trench: 6, bigreef: 4, cave: 4, arch: 4, canyon: 4, wreck: 4, seamount: 4, garden: 3, dropoff: 3, meadow: 2, islet: 5, volisland: 10, cay: 6, mangrove: 7, iceberg: 6 };   // pearls for a rarity-1 subject filling ~the frame, well composed, sharp and lit
/** pearls for a sunken-ruin subject that fills ~the frame (kind: see landmarks-ruins.js): a column photographed well is worth about a good whale shot, a statue a lot more, the colossus of the city most */
const RUIN_VALUE = { column: 180, toppled: 160, steps: 150, mosaic: 170, arch: 210, altar: 240, statue: 280, colossus: 410, columns: 260, tower: 190, wall: 140 };
/** pricing factors, adjustable in the debug menu (defaults = the shipped prices; every number is a multiplier or a shift, read from this cache) */
const K = { school: 1, species: 1, variety: 1, floor: 1, blur: 1, depth: 1, landmark: 1, ruin: 1, golden: 1, light: 1, composition: 1, rare: 1, overunder: 1, airborne: 1 };
for (const [id, label, max] of [
  ['school', 'School / group bonus strength (x of 0.5 per doubling, up to 64 animals)', 4], ['species', 'Species value (x)', 4], ['variety', 'Variety bonus strength (x, several species in one shot)', 4],
  ['floor', 'Base value every recognised animal gets (x of 18 pearls)', 4], ['blur', 'Motion blur penalty strength (x; 0 = no penalty)', 3], ['depth', 'Deep dive bonus strength (x)', 4],
  ['landmark', 'Landmark value (x, wrecks, reefs, volcanoes ...)', 4], ['ruin', 'Sunken ruin value (x)', 4], ['golden', 'Golden hour bonus strength (x)', 4], ['light', 'Poor light penalty strength (x; 0 = none)', 3],
  ['composition', 'Composition weight (x; 0 = framing does not matter)', 3], ['rare', 'Extra multiplier for rare species (x)', 4],
  ['overunder', 'Over-under bonus strength (x of +30%; lens at the waterline, both media in frame)', 4], ['airborne', 'Airborne bonus strength (x of +25%; sub or subject out of the water)', 4],
]) registerSetting({ id: 'econ.price.' + id, group: 'Economy', label, type: 'number', min: 0, max, step: 0.1, value: 1, apply: (v) => { K[id] = v; } });
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const r3 = (x) => Math.round(x * 1000) / 1000;

/** How much of the frame a subject of this size (body length / frame height) fills: a speck is worth nothing, a full frame everything. */
export const fillCurve = (frac, len) => 1 - Math.exp(-Math.pow(frac / (len == null ? 0.5 : clamp(0.25 + 0.04 * len, 0.3, 0.6)), 2.2));
// the half-credit point depends on body length `len` (m): a small fish earns full credit at ~30% of the frame, a whale needs ~60% (no `len`: 50%)

/** Composition 0..1 of a subject at NDC (x, y): dead centre scores well, rule-of-thirds power points and thirds lines nearly as well, the frame edge poorly. */
export function composition(x, y) {
  const ax = Math.abs(x), ay = Math.abs(y);
  const centre = 1 - Math.hypot(ax * 0.85, ay) / 1.1;
  const power = 1 - Math.hypot(ax - 1 / 3, ay - 1 / 3) / 0.5;
  const line = 1 - Math.abs(ax - 1 / 3) / 0.4;
  let c = Math.max(centre, 0.92 * power, 0.82 * line * (1 - ay * 0.4));
  if (ax > 0.88 || ay > 0.88) c *= 0.6;   // cropped by the frame edge
  return clamp(c, 0, 1);
}
/** a subject counts as out of the water when it sits this far (m) above the local waterline (a gull riding the waves does not) */
const AIR_MARGIN = 0.15;
const ISLAND = new Set(['islet', 'volisland', 'cay', 'mangrove', 'iceberg']);   // island landmark types (biomes.js island places; absent in builds without islands)
/** the lens counts as sitting at the waterline (the frame can hold both media) within this height (m) of it */
const OVER_BAND = 0.6;
/**
 * Over-under split: fraction (0..1) of the frame height below the waterline, or null when the frame holds one medium. Only for a lens at the surface (|rel| <= OVER_BAND, rel = eye height
 * over the local waterline); with the periscope out (`lift` m above the hull's eye) the hull at the surface counts too (inOverBand, periscope.js: the mast looks out over the waves, up to 2.5 m
 * above them). The waterline then lies on the horizon row (view ray with a zero vertical component), found per column from the camera's own axes so a rolling hull tilts the line.
 * Allocation free.
 */
function overUnder(camera, tanH, rel, lift) {
  if (!inOverBand(rel, lift, OVER_BAND)) return null;
  const m = camera.matrixWorld.elements, B = tanH / 2, A = B * camera.aspect, fy = -m[9], ry = m[1], uy = m[5];   // forward / right / up y components
  if (uy < 0.1) return null;
  let s = 0;
  for (let i = -1; i <= 1; i++) s += clamp((1 - (fy + i * 0.7 * A * ry) / (B * uy)) / 2, 0, 1);
  s /= 3;
  return s > 0.02 && s < 0.98 ? s : null;
}

/** Price of a picture taken by ctx.camera right now (both phases at once; ctx.sampleLuma: luma of the rendered frame, optional). */
export const scorePhoto = (ctx) => pricePhoto(observePhoto(ctx), ctx.sampleLuma);

/**
 * Everything a picture taken by ctx.camera shows that has to be read at the moment of the shot (animals, flora, scenery, landmarks, the eye's medium), as
 * plain data. pricePhoto prices it later, once the rendered pixels are back from the GPU (the luma samples), so the shutter frame never waits for them.
 */
export function observePhoto(ctx) {
  const { camera, fauna, terrain, field, shafts, daylight, depth: depthIn, damage = 0, zoom = 1, blur = 0, profile = null, strobe = false, lamp = null, airborne = false, lift = 0 } = ctx;
  const lit = ctx.lit ?? (lamp ? lamp.level > 0.3 : false);
  camera.updateMatrixWorld(true);
  const cp = camera.position, tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * 2;
  // ---- the medium of the eye: depth never goes below 0 (an eye above the water has depth 0 and `air` metres of height), `rel` = eye height over the local waterline ----
  const wl = ctx.waterline || ((x, z) => waves.waterline(x, z)), rel = cp.y - wl(cp.x, cp.z), air = Math.max(0, rel), depth = Math.max(0, depthIn ?? -cp.y);
  const split = overUnder(camera, tanH, rel, lift);   // fraction of the frame height below the waterline when the lens (or, with the periscope out, the hull) sits at the surface and both media are in frame, else null
  const seen = new Map();
  const see = (sp, kind, len, x, y, z, maxDist, minFrac, key = sp.id, info = null, fl = null) => {
    const d = Math.hypot(x - cp.x, y - cp.y, z - cp.z);
    if (d > maxDist || d < 0.5) return false;
    const frac = len / d / tanH;
    if (frac < minFrac) return false;
    const n = inView(camera, x, y, z, tmp); if (!n) return false;
    let e = seen.get(key); if (!e) seen.set(key, e = { sp, kind, count: 0, frac: 0, len: 0, cent: 0, cx: 0, cy: 0, x0: 9, x1: -9, y0: 9, y1: -9, dmin: 1e9, info: null, airN: 0, fl: false });
    if (info && frac >= e.frac) e.info = info;   // the individual that fills most of the frame speaks for the species
    if (y > -3 && y > wl(x, z) + AIR_MARGIN) e.airN++;   // out of the water (waves reach at most ~2.3 m, so deeper individuals skip the wave lookup)
    if (fl && (fl.breaching || fl.leaping)) e.fl = true;   // the animal's own flag (fauna object contract: `breaching` / `leaping`)
    e.count++; e.cx += n.x; e.cy += n.y; e.frac = Math.max(e.frac, frac); e.len = Math.max(e.len, len); e.cent += composition(n.x, n.y); e.dmin = Math.min(e.dmin, d);
    if (n.x < e.x0) e.x0 = n.x; if (n.x > e.x1) e.x1 = n.x; if (n.y < e.y0) e.y0 = n.y; if (n.y > e.y1) e.y1 = n.y;
    return true;
  };

  // ---- animals ----
  fauna.swarms.forEach((sw, si) => {   // every school is priced on its own (key per swarm), not merged with another school of the same species
    if (!sw.active) return;
    v.set(sw.c.x, sw.c.y, sw.c.z);
    if (Math.hypot(v.x - cp.x, v.z - cp.z) > 140 || occluded(field, cp, v)) return;
    for (let i = 0; i < sw.n; i++) see(sw.sp, 'fish', FISH_LEN * sw.SZ[i], sw.P[i * 3], sw.P[i * 3 + 1], sw.P[i * 3 + 2], 110, 0.006, `${sw.sp.id}#${si}`);
  });
  for (const s of fauna.sharks) {
    if (!s.active) continue;
    v.copy(s.pos); if (occluded(field, cp, v)) continue;
    see(s.sp, 'shark', s.len * BIG_LEN, s.pos.x, s.pos.y, s.pos.z, 160, 0.01, undefined, null, s);
  }
  const w = fauna.whale; let calf = false;
  if (w.active && !occluded(field, cp, w.pos)) {
    see(w.sp, 'whale', w.len * BIG_LEN, w.pos.x, w.pos.y, w.pos.z, 260, 0.02, undefined, null, w);
    if (w.hasCalf) { const c = w.calfPos; if (see({ id: 'calf', name: 'Whale calf', value: 0 }, 'calf', w.len * 0.4 * BIG_LEN, c.x, c.y, c.z, 260, 0.02)) calf = true; }
  }

  // ---- environment ----
  let coral = 0, weed = 0;
  const ccx = Math.floor(cp.x / CS), ccz = Math.floor(cp.z / CS);
  for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
    const ch = terrain.chunks.get(terrain.key(ccx + dx, ccz + dz)); if (!ch) continue;
    for (const [arr, which] of [[ch.corals, 0], [ch.weeds, 1]]) {
      const st = which ? 4 : 3;
      for (let i = 0; i < arr.length; i += st) {
        const py = which ? arr[i + 1] + arr[i + 3] * 0.5 : arr[i + 1];
        const d = Math.hypot(arr[i] - cp.x, py - cp.y, arr[i + 2] - cp.z);
        if (d < 4 || d > 85 || !inView(camera, arr[i], py, arr[i + 2], tmp)) continue;
        which ? weed++ : coral++;
      }
    }
  }
  const floraInFrame = detectFlora(camera, terrain, field, tanH, occluded);   // encyclopedia flora in frame (src/encyclopedia/flora-detect.js)
  // light rays: replicate the shaft placement of the shader
  let rays = 0; const str = shafts.u.uInt.value;
  if (str > 0.01 && air <= 0.05) {   // no light shafts hang over a camera that is out of the water
    const sun = shafts.u.uSun.value;
    for (let i = 0; i < shafts.count; i++) {
      const bx = shafts.base[i * 3], bz = shafts.base[i * 3 + 1];
      const mod = (a, m) => a - m * Math.floor(a / m);
      const tx = mod(bx - cp.x + 150, 300) - 150 + cp.x, tz = mod(bz - cp.z + 150, 300) - 150 + cp.z;
      let vis = false;
      for (const t of [0.1, 0.4, 0.7]) {
        const x = tx + sun.x * 110 * t, y = 3 + sun.y * 110 * t, z = tz + sun.z * 110 * t, d = Math.hypot(x - cp.x, y - cp.y, z - cp.z);
        if (d > 12 && d < 150 && inView(camera, x, y, z, tmp)) { vis = true; break; }
      }
      if (vis) rays++;
    }
  }
  const rayStr = clamp(str / 0.22, 0, 1.2);

  // ---- price ----
  for (const c of fauna.cruisers) {
    if (!c.active || occluded(field, cp, c.pos)) continue;
    see(c.sp, 'big', c.len * BIG_LEN, c.pos.x, c.pos.y, c.pos.z, 200, 0.012, undefined, null, c);
  }
  for (const p of fauna.pods) {
    if (!p.active || occluded(field, cp, p.pos)) continue;
    for (let i = 0; i < p.n; i++) see(p.sp, 'pod', p.SC[i] * BIG_LEN, p.P[i * 3], p.P[i * 3 + 1], p.P[i * 3 + 2], 200, 0.012, undefined, null, p);
  }
  const emit = (sp, kind, len, x, y, z, o = {}) => {
    if (o.skipOcclusion !== true && !o.checked && occluded(field, cp, v.set(x, y, z))) return;
    see(sp, kind, len, x, y, z, o.maxDist ?? 140, o.minFrac ?? 0.008, sp.id, o.info, o.flag);   // o.info: extra facts about the individual (open, pearl, bank ...), kept for the price and the stars; o.flag: the animal (its `breaching` / `leaping` flags)
  };
  emit.occluded = (x, y, z) => occluded(field, cp, v.set(x, y, z));
  emit.cam = cp;   // where the shot is taken (groups that only matter in a photo check it: tiny shellfish)
  for (const g of fauna.groups) if (g.sightings) g.sightings(emit);
  // visible landmarks (vents, reefs, wrecks ...) from the terrain's feature list
  const landmarks = [];
  if (field.featuresNear) {
    const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)), sph = new THREE.Sphere();
    const subjects = [];   // a ruin piece is one subject, a city a handful of sights (landmarks-ruins.js ruinSubjects)
    for (const f of field.featuresNear(cp.x, cp.z, 220) || []) { if (ISLAND.has(f.type)) continue; if (f.type === 'ruin' || f.type === 'ruincity') subjects.push(...ruinSubjects(f)); else subjects.push(f); }
    for (const f of field.featuresNear(cp.x, cp.z, 800) || []) if (ISLAND.has(f.type)) subjects.push(f);   // an island shows from afar: it counts within 800 m
    for (const f of subjects) {
      const d = Math.hypot(f.x - cp.x, (f.y ?? cp.y) - cp.y, f.z - cp.z);
      if (d > (ISLAND.has(f.type) ? 800 + (f.r || 0) : 240) || !fr.intersectsSphere(sph.set(v.set(f.x, f.y ?? cp.y, f.z), Math.max(1, f.r || 1)))) continue;
      const nd = v.set(f.x, f.y ?? cp.y, f.z).project(camera), rr = Math.max(1, f.r || 1);
      // x,y: NDC of the landmark centre; frac: its (approximate) apparent height as a fraction of the frame; id: set for named rare landmarks (rare wrecks); ruins: kind, city (a sight of the city), az (which sixth of the compass the camera is in: another side of the same piece is another composition)
      landmarks.push({ type: f.type, dist: Math.round(f.f && f.f.big ? Math.max(0, d - f.r) : d), x: Math.round(nd.x * 100) / 100, y: Math.round(nd.y * 100) / 100, frac: Math.round(Math.min(2, rr * 2 / Math.max(3, d) / tanH) * 100) / 100, ...(f.id ? { id: f.id } : {}),
        ...(f.kind ? { kind: f.kind, az: Math.floor((Math.atan2(cp.x - f.x, cp.z - f.z) / 6.2832 + 0.5) * 6) % 6, ...(f.city ? { city: 1 } : {}) } : {}) });
    }
    landmarks.sort((a, b) => a.dist - b.dist); landmarks.length = Math.min(landmarks.length, 6);
  }
  const bw = field.biomeAt ? field.biomeAt(cp.x, cp.z) : null;
  return { seen, calf, calfValue: w.sp ? w.sp.value : 0, floraInFrame, coral, weed, rays, rayStr, landmarks, bw: bw && { ...bw }, ph: daylight.phase, depth, air, rel, split,
    lit, strobe, lamp: lamp && { level: lamp.level, mode: lamp.mode }, blur, damage, zoom, fov: camera.fov, profile, airborne, lift };
}

/** Prices an observation (observePhoto); sampleLuma(nx, ny, rad): mean luma 0..1 of the rendered picture around an NDC point (null: everything counts as lit). */
export function pricePhoto(o, sampleLuma = null) {
  const { seen, calf, calfValue, floraInFrame, coral, weed, rays, rayStr, landmarks, bw, ph, depth, air, rel, split, lit, strobe, lamp, blur, damage, zoom, fov, profile, airborne, lift = 0 } = o;
  // ---- recognisability: an animal or plant only counts (price, species list, metadata, encyclopedia) when it is big enough to make out and not lost in the dark ----
  const litAt = (x, y, frac) => !sampleLuma || strobe || sampleLuma(x, y, clamp(frac * 0.2, 0.01, 0.06)) >= 0.045;
  for (const [id, e] of [...seen]) {
    if (e.kind === 'calf') continue;
    const cover = Math.sqrt(Math.max(0, e.x1 - e.x0) * Math.max(0, e.y1 - e.y0)) / 2;
    const bigEnough = e.frac >= 0.05 || (e.count >= 3 && e.frac >= 0.025 && cover >= 0.08);
    const px = e.cx / e.count, py = e.cy / e.count;
    const visible = litAt(px, py, e.frac) || e.sp.glow;
    if (!bigEnough || !visible) seen.delete(id);
  }
  const flora = floraInFrame.filter((f) => floraSeen(f) && litAt(f.x, f.y, f.frac));
  // ---- price: skill first (frame fill, composition, sharpness, light), then rarity, group, variety, scenery; reef organisms priced like animals, cheaper ----
  const ambient = sampleLuma ? sampleLuma(0, 0, 0.5) : 0.5;   // 9 coarse samples across the whole frame
  const lightAt = (x, y, frac) => { if (!sampleLuma) return 1; const v = 0.3 + 0.7 * smooth(0.05, 0.28, 0.7 * sampleLuma(x, y, clamp(frac * 0.12, 0.008, 0.05)) + 0.3 * ambient); return K.light === 1 ? v : clamp(1 - K.light * (1 - v), 0, 1); };
  const sharp0 = Math.max(0.03, Math.pow(1 - clamp((blur - 0.03) / 0.5, 0, 1), 1.5)), sharp = K.blur === 1 ? sharp0 : clamp(1 - K.blur * (1 - sharp0), 0.03, 1);   // blur 0.1 keeps 80%, 0.2 54%, 0.3 31%, 0.4 13%, a smear almost nothing
  const items = []; let animals = 0, reef = 0, best = 0, lightSum = 0, lightN = 0; const names = new Set(), qual = new Set();
  const bd = { subjects: [], flora: [], scenic: [], mult: [] };   // every number that went into the price, written into the JPEG's XMP only (jpegmeta.js `pricing`), not into the stored record
  for (const e of seen.values()) {
    if (e.kind === 'calf') continue;
    names.add(e.sp.name);
    const n = e.count, comp = e.cent / n, over = e.frac > 1.2 ? 1 / (1 + (e.frac - 1.2) * 0.7) : 1;
    let fill = fillCurve(e.frac, e.len);
    if (n >= 3) {   // a school or pod counts by the area it covers, not by the size of its smallest member
      const cover = Math.sqrt(Math.max(0, e.x1 - e.x0) * Math.max(0, e.y1 - e.y0)) / 2;
      fill = Math.max(fill, 0.8 * fillCurve(cover * 0.8) * clamp(Math.log2(n) / 4, 0.25, 1));
    }
    fill *= over; best = Math.max(best, fill); if (fill >= 0.12) qual.add(e.sp.id);
    const lightF = lightAt(e.cx / n, e.cy / n, e.frac), centF = K.composition === 1 ? 0.55 + 0.45 * comp : 1 - 0.45 * K.composition * (1 - comp), groupF = 1 + 0.5 * K.school * Math.log2(Math.min(n, 64));
    const amt = (FLOOR * K.floor + e.sp.value * K.species * (e.kind === 'fish' ? 1.5 : 1) * PRICE) * fill * centF * groupF * lightF * sharp * (e.sp.rare ? K.rare : 1);   // small schooling fish start 50% higher; the floor lifts small subjects
    animals += amt; if (fill > 0.05) { lightSum += lightF; lightN++; }
    items.push([`${e.sp.name}${n > 1 ? ' ×' + n : ''}${e.sp.rare ? ' (rare)' : ''}`, amt]);
    const rec = { id: e.sp.id, name: e.sp.name, kind: e.kind, n, frac: r3(e.frac), len: r3(e.len), fill: r3(fill), over: r3(over), cent: r3(comp), centF: r3(centF), groupF: r3(groupF), lightF: r3(lightF), sharp: r3(sharp),
      value: e.sp.value, floor: r3(FLOOR * K.floor), kindMul: e.kind === 'fish' ? 1.5 : 1, rare: !!e.sp.rare, rareMul: e.sp.rare ? K.rare : 1, amt: r3(amt), ...(e.info ? { info: e.info } : {}) };
    bd.subjects.push(rec);
    if (e.sp.gape && e.info && e.info.open !== undefined) {   // gaping shellfish (groups/shellfish.js): an open pearl oyster is worth more (a visible pearl most), a shut one less
      const g = e.sp.gape, k = !e.info.open ? g.closed : e.frac >= g.minFrac ? (e.info.pearl ? g.pearl : g.open) : 1;
      rec.gape = { open: !!e.info.open, pearl: !!e.info.pearl, closed: g.closed, openK: g.open, pearlK: g.pearl, minFrac: g.minFrac, k, extra: r3(amt * (k - 1)) };
      if (k !== 1) { animals += amt * (k - 1); items.push([!e.info.open ? 'Shell shut' : e.info.pearl ? 'Pearl in view' : 'Shell open', null, k]); }
    }
  }
  if (calf) { const c = seen.get('calf'), amt = calfValue * 0.35 * PRICE * fillCurve(c.frac) * (0.55 + 0.45 * c.cent / c.count) * sharp; animals += amt; items.push(['Mother and calf', amt]);   bd.calf = { frac: r3(c.frac), fill: r3(fillCurve(c.frac)), cent: r3(c.cent / c.count), value: calfValue, amt: r3(amt) }; }
  for (const f of flora) {   // one item per recognised kind: its most prominent plant sets fill and composition, the patch size adds a little; no variety bonus (reefs are everywhere and hold still)
    const over = f.frac > 1.2 ? 1 / (1 + (f.frac - 1.2) * 0.7) : 1, fill = fillCurve(f.frac) * over;
    best = Math.max(best, fill);
    const lightF = lightAt(f.x, f.y, f.frac), groupF = 1 + 0.25 * Math.log2(Math.min(f.count, 32)), fcomp = composition(f.x, f.y);
    const amt = (FLORA_VALUE[f.id] || 1) * PRICE * fill * (0.55 + 0.45 * fcomp) * groupF * lightF * sharp;
    reef += amt; if (fill > 0.05) { lightSum += lightF; lightN++; }
    items.push([`${f.name}${f.count > 1 ? ' ×' + f.count : ''}`, amt]);
    bd.flora.push({ id: f.id, name: f.name, n: f.count, frac: r3(f.frac), fill: r3(fill), over: r3(over), cmp: r3(fcomp), groupF: r3(groupF), lightF: r3(lightF), sharp: r3(sharp), value: FLORA_VALUE[f.id] || 1, amt: r3(amt) });
  }
  const lightF = lightN ? lightSum / lightN : 0.3 + 0.7 * smooth(0.05, 0.28, ambient);
  // scenery is a backdrop: next to nothing on its own, a multiplier behind a well-framed animal
  let flat = 1; items.unshift(['Seascape', 1]); const sea = { rays, rayStr: r3(rayStr), coral, weed };
  if (rays > 0) { const a = 0.4 * Math.min(rays, 5) * rayStr; flat += a; sea.raysAdd = r3(a); items.push([`Light rays (${rays})`, a]); }
  if (coral > 0) { const a = 0.08 * Math.min(coral, 16); flat += a; sea.coralAdd = r3(a); items.push([`Coral (${coral})`, a]); }
  if (weed > 0) { const a = 0.04 * Math.min(weed, 20); flat += a; sea.weedAdd = r3(a); items.push([`Seaweed (${weed})`, a]); }
  // landmarks are subjects too: a volcano or a wreck that fills the frame is priced like an animal (value x fill x composition x light x sharpness)
  let scenic = 0, citySights = 0;
  for (const l of landmarks.slice(0, 3)) {
    const over = l.frac > 1.2 ? 1 / (1 + (l.frac - 1.2) * 0.7) : 1, fill = fillCurve(l.frac) * over;
    if (fill < 0.05) continue;
    const base = l.kind ? (RUIN_VALUE[l.kind] || 300) : (l.id ? 12 : LANDMARK_VALUE[l.type] || 4), kMul = l.kind ? K.ruin : K.landmark, lcomp = composition(l.x, l.y), llight = lightAt(l.x, l.y, l.frac);
    const amt = (20 + base * kMul * PRICE) * fill * (0.55 + 0.45 * lcomp) * llight * sharp;
    scenic += amt; best = Math.max(best, fill); items.push([l.kind ? `Ruins (${l.kind})` : `Landmark (${l.type})`, amt]);
    bd.scenic.push({ type: l.type, ...(l.id ? { id: l.id } : {}), ...(l.kind ? { kind: l.kind } : {}), ...(l.city ? { city: 1 } : {}), dist: l.dist, frac: l.frac, fill: r3(fill), over: r3(over), cmp: r3(lcomp), lightF: r3(llight), sharp: r3(sharp), base, kMul, lead: 20, amt: r3(amt) });
    if (l.city) citySights++;
  }
  animals += scenic;
  let total = (animals + reef + flat * lightF * sharp), mult = 1; const notes = [], base0 = total;
  const gate = smooth(0.05, 0.3, best);
  const qualified = qual.size;
  if (qualified >= 2) { const m = Math.min(2.2, 1 + 0.3 * K.variety * (qualified - 1)); mult *= m; notes.push([`Variety (${qualified} species)`, m]); }
  if (gate > 0 && coral > 0) { const m = 1 + 0.3 * gate * Math.min(coral, 16) / 16; mult *= m; notes.push([`Coral backdrop (${coral})`, m]); }
  if (gate > 0 && rays > 0 && rayStr > 0.1) { const m = 1 + 0.2 * gate * Math.min(rays, 5) / 5 * Math.min(rayStr, 1); mult *= m; notes.push([`Light rays backdrop (${rays})`, m]); }
  if (gate > 0 && landmarks.length) { const m = 1 + 0.12 * gate * Math.min(landmarks.length, 3); mult *= m; notes.push([`Landmark backdrop (${landmarks[0].type})`, m]); }
  if (citySights >= 2) { mult *= 1.25; notes.push(['Sunken city', 1.25]); }   // several sights of one city in the frame: a view of the whole
  for (const [label, m] of notes) { items.push([label, null, m]); bd.mult.push([label, r3(m)]); }
  total *= mult;
  if (sharp < 0.97) items.push(['Motion blur', null, sharp]);   // already inside every subject's price (sharp); listed for the player
  if (lightF < 0.95) items.push(['Poor light', null, lightF]);   // likewise (lightF)
  if (ph === 'morning' || ph === 'dawn' || ph === 'evening') { const m = 1 + 0.1 * K.golden; total *= m; items.push(['Golden hour', null, m]); bd.mult.push(['Golden hour', r3(m)]); }
  if (depth > 10) { const m = 1 + K.depth * Math.min(0.5, 0.006 * (depth - 10)); total *= m; items.push(['Deep dive', null, m]); bd.mult.push(['Deep dive', r3(m)]); }   // x1.18 at 40 m, x1.3 at 60 m, x1.48 at 90 m: deeper subs and hulls pay back
  const subjAir = [...seen.values()].some((e) => e.kind !== 'calf' && (e.airN > 0 || e.fl));   // a recognised subject out of the water (above the waterline, or its own breaching / leaping flag)
  if (split !== null && split >= 0.3 && split <= 0.7) { const m = 1 + 0.3 * K.overunder; total *= m; items.push(['Over-under', null, m]); bd.mult.push(['Over-under', r3(m)]); }   // lens at the waterline, the waterline across the middle of the frame: x1.3
  if (airborne || subjAir) { const m = 1 + 0.25 * K.airborne; total *= m; items.push(['Airborne', null, m]); bd.mult.push(['Airborne', r3(m)]); }   // the sub (or the subject) is out of the water: x1.25
  if (damage > 0.04) { const m = Math.max(0.15, 1 - 1.8 * damage); total *= m; items.push(['Cracked lens', null, m]); bd.mult.push(['Cracked lens', r3(m)]); }
  const value = Math.max(1, Math.round(total));
  Object.assign(bd, {
    v: 1, value, total: r3(total), base: r3(base0), seascape: { ...sea, flat: r3(flat), lightF: r3(lightF), landmarks: landmarks.length }, scenicSum: r3(scenic), animalsSum: r3(animals), reefSum: r3(reef), noteMult: r3(mult), gate: r3(gate), best: r3(best), qualified,
    inputs: { blur: r3(blur), sharp0: r3(sharp0), sharp: r3(sharp), depth: r3(depth), air: r3(air), rel: r3(rel), over: split === null ? null : r3(split), airborne: !!airborne, subjectAir: subjAir, ...(lift > 0 ? { periscope: r3(lift) } : {}), phase: ph, damage: r3(damage), zoom, fov: Math.round(fov * 10) / 10, lit, strobe: !!strobe, lamp: lamp ? { level: r3(lamp.level), mode: lamp.mode } : null, ambient: r3(ambient), lumaSampled: !!sampleLuma, profile },
    consts: { PRICE, FLOOR, fishMul: 1.5, LANDMARK_VALUE, RUIN_VALUE, FLORA_VALUE, K: { ...K } },
  });
  // composition fingerprint: species + rough group size + which third of the frame + scenery buckets + depth band + light
  const parts = [...seen.values()].filter((e) => e.kind !== 'calf').sort((a, b) => (a.sp.id < b.sp.id ? -1 : 1))
    .map((e) => `${e.sp.id}:${Math.min(3, Math.round(Math.log2(e.count)))}:${Math.min(2, Math.floor((e.cx / e.count + 1) * 1.5))}`);
  if (calf) parts.push('calf');
  parts.push(...flora.filter((f) => fillCurve(f.frac) >= 0.12).map((f) => `f:${f.id}`).sort());   // a reef portrait is its own composition
  parts.push(...landmarks.filter((l) => l.kind && fillCurve(l.frac) >= 0.12).map((l) => `u:${l.id}:${l.az}:${l.dist < 12 ? 0 : l.dist < 30 ? 1 : 2}:${Math.min(2, Math.floor((l.x + 1) * 1.5))}`).sort());   // ruins: this piece / sight, from this side, at this range, in this third of the frame
  parts.push(`c${coral ? 1 + Math.min(2, Math.floor(coral / 6)) : 0}`, `r${rays ? 1 : 0}`, `d${Math.floor(depth / 15)}`, ph === 'night' ? 'n' : ph === 'day' ? 'd' : 'g');
  if (air > 0.05 || split !== null) parts.push(`a${air > 0.05 ? 1 : 0}${split !== null ? 1 : 0}`);   // above-water / over-under frames are compositions of their own (nothing added underwater)
  let h = 5381; const sig = parts.join('|'); for (let i = 0; i < sig.length; i++) h = ((h * 33) ^ sig.charCodeAt(i)) >>> 0;
  const key = 'k' + h.toString(36);
  // ---- shot descriptor (JSON-small, consumed by commissions / bestiary stars / logbook) ----
  const r2 = (x) => Math.round(x * 100) / 100;
  const biomes = {}; let biome = 'open', bmax = -1;
  if (bw) for (const k in bw) { if (bw[k] > bmax) { bmax = bw[k]; biome = k; } if (bw[k] > 0.05) biomes[k] = r2(bw[k]); }
  const shot = {
    spots: [...seen.values()].filter((e) => e.kind !== 'calf').map((e) => ({
      id: e.sp.id, name: e.sp.name, kind: e.kind, rare: !!e.sp.rare, frac: r2(e.frac), x: r2(e.cx / e.count), y: r2(e.cy / e.count), count: e.count, school: e.count > 3, cent: r2(e.cent / e.count), dist: r2(e.dmin), ...(e.airN ? { air: true } : {}), ...(e.fl ? { leap: true } : {}), ...e.info,
    })),
    calf, phase: ph, depth: Math.round(depth), air: r2(air), rel: r2(rel), over: split === null ? null : r2(split), airborne: !!airborne, profile, biome, biomes, landmarks, flora, rays, coral, weed, blur: r2(blur), damage: r2(damage), zoom, fov: Math.round(fov * 10) / 10, lit, strobe: !!strobe, light: r2(lightF),
  };
  return {
    value, key, species: [...names], shot, breakdown: Object.assign(bd, { key }),   // breakdown: the full price derivation, written into the JPEG's XMP only (jpegmeta.js); never stored in the record
    spots: [...seen.values()].filter((e) => e.kind !== 'calf').map((e) => ({ id: e.sp.id, x: e.cx / e.count, y: e.cy / e.count, frac: e.frac, school: e.count > 3 })),
    items: items.map(([label, amt, m]) => m ? [label, '×' + m.toFixed(2)] : [label, '+' + Math.round(amt)]),
  };
}
