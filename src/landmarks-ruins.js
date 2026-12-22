/**
 * Chunk decor of the sunken ruins (places 'ruin' and 'ruincity', made in biomes.js; geometry in models/landmarks-ruins.js). Same contract as landmarks.js: every
 * function is a pure function of (feature, chunk) and the chunk owns whatever falls inside its square (items by their centre).
 *
 *  - A ruin piece (column, toppled column, statue, arch, steps, mosaic slab, altar) is a small composition of instanced templates plus some growth.
 *  - The city is a layout (cityLayout, cached per city): a street grid with ruined buildings (wall runs, floors, tower stumps), a colonnaded forum with a big statue
 *    and a temple front at one end, an avenue of columns and a gate on the side the trail arrives from, a curved harbour wall on the opposite side, rubble and
 *    fallen columns, and a lot of coral and weed over everything. The same layout gives the "sights" the camera prices (ruinSubjects).
 * Layout frame: (u, v) with u along the main axis (toward the trail), world = centre + u * (cos yaw, sin yaw) + v * (-sin yaw, cos yaw); an item's `phi` is the world
 * angle of its local +x axis, the three.js yaw is -phi.
 */
import { mulberry32, hash2, createNoise } from './noise.js';
import { RUIN_BUILDERS } from './models/landmarks-ruins.js';
import { FK, coralKind, weedKind, variant } from './templates.js';
import { coralK, coldK, coralKeep, coldTint } from './climate-decor.js';

const nz = createNoise(6217);
const GROUPS = {};
const RT = (name) => GROUPS[name] || (GROUPS[name] = RUIN_BUILDERS[name](4242));
const UPN = [0, 1, 0];
const inChunk = (c, x, z) => x >= c.x0 && x < c.x0 + c.CS && z >= c.z0 && z < c.z0 + c.CS;
const R = (rng, a, b) => a + rng() * (b - a);
const pickFrom = (rng, a) => a[Math.floor(rng() * a.length)];
const GROUP_NAMES = Object.keys(RUIN_BUILDERS);
export const RUIN_STEPS = GROUP_NAMES.length;
/** start-up slice `step` (0 .. RUIN_STEPS - 1): builds one template group, so the first chunk with ruins does not hitch */
export function warmRuins(step) { if (step < RUIN_STEPS) RT(GROUP_NAMES[step]); return step < RUIN_STEPS - 1; }

/**
 * What the camera sees of a ruin place, as separate subjects: a piece is one subject, a city is a handful of sights (colossus, colonnades, temple, gate, towers, harbour wall ...).
 * pub = a feature from field.featuresNear ({ type, id, x, y, z, r, f }); returns [{ type: 'ruin', kind, id, x, y, z, r, city }] (y = the middle of the subject).
 */
const PIECE = { column: [4, 3.2], toppled: [1.2, 4.2], statue: [3.4, 3.8], arch: [3.8, 5.2], steps: [1.4, 4.2], mosaic: [0.3, 3.2], altar: [1.6, 3.6] };
export function ruinSubjects(pub) {
  const f = pub.f;
  if (f.type === 'ruin') { const [h, r] = PIECE[f.kind] || [2, 4]; return [{ type: 'ruin', kind: f.kind, id: String(f.id), x: f.x, y: pub.y + h * 0.5, z: f.z, r }]; }
  const L = cityLayout(f), out = [];
  for (let i = 0; i < L.sights.length; i++) {
    const s = L.sights[i];
    out.push({ type: 'ruin', kind: s.kind, id: f.id + ':' + i, x: s.x, y: f.y0 + f.gx * (s.x - f.x) + f.gz * (s.z - f.z) + s.h, z: s.z, r: s.r, city: true });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------ layouts
const cache = new Map();
const memo = (key, make) => {
  let v = cache.get(key);
  if (!v) { v = make(); if (cache.size >= 24) cache.delete(cache.keys().next().value); cache.set(key, v); }
  return v;
};

/** helper that collects items / growth / sights in a frame centred on (x0, z0), rotated by `yaw` */
function frame(x0, z0, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw), items = [], growth = [], sights = [];
  const W = (u, v) => [x0 + u * c - v * s, z0 + u * s + v * c];
  const add = (k, v, u, vv, phi, o = {}) => {
    const [x, z] = W(u, vv);
    items.push({ k, v, x, z, phi: yaw + phi, sx: o.sx || 1, sy: o.sy || 1, sz: o.sz || 1, dy: o.dy || 0, tilt: o.tilt });
    return items.length - 1;
  };
  const grow = (u, vv, kind, s, seed) => { const [x, z] = W(u, vv); growth.push({ x, z, kind, s, seed }); };
  const sight = (kind, u, vv, h, r) => { const [x, z] = W(u, vv); sights.push({ kind, x, z, h, r }); };
  return { W, add, grow, sight, items, growth, sights };
}

/** a handful of growth spots around (u, v) */
function patch(F, rng, u, v, n, spread, big = 0.65) {
  for (let i = 0; i < n; i++) {
    const a = rng() * 6.283, d = spread * Math.sqrt(rng()), k = rng();
    F.grow(u + Math.cos(a) * d, v + Math.sin(a) * d, k < 0.22 ? 0 : k < 0.6 ? 1 : 2, R(rng, 0.45, 1.0) * big, Math.floor(rng() * 1e6));
  }
}

function pieceLayout(f) {
  return memo('p' + f.id + ':' + f.sx + ':' + f.sz, () => {   // (items hold frame coordinates: one layout per frame copy of the place)
    const rng = mulberry32(hash2(f.id, f.seed, 0x91ec)), F = frame(f.x, f.z, f.yaw), s = f.s;
    switch (f.kind) {
      case 'column': {
        F.add('col', f.v % 3, 0, 0, rng() * 6.283, { sx: s, sy: s, sz: s });
        if (f.pair) F.add('col', (f.v + 2) % 4, R(rng, 3.6, 5), R(rng, -1.5, 1.5), rng() * 6.283, { sx: s, sy: s, sz: s });
        F.add('drum', Math.floor(rng() * 2), R(rng, -3, -1.6), R(rng, 1.4, 2.6), rng() * 6.283);
        F.add('rubble', Math.floor(rng() * 3), R(rng, -1.5, 1.5), R(rng, -2.5, -1.5), rng() * 6.283);
        patch(F, rng, 0, 0, 6, 3.5);
        break;
      }
      case 'toppled': {
        F.add('fallen', f.v % 3, 0, 0, 0, { sx: s, sy: s, sz: s });
        F.add('rubble', Math.floor(rng() * 3), R(rng, -1, 1), R(rng, 1.5, 2.5), rng() * 6.283);
        patch(F, rng, 0, 0, 7, 4);
        break;
      }
      case 'statue': {
        const idx = f.id % 6;
        F.add('statue', idx, 0, 0, rng() * 6.283, { sx: s, sy: s, sz: s });
        F.add('rubble', 0, R(rng, 1.6, 2.4), R(rng, -2, 2), rng() * 6.283);
        F.add('rubble', 2, R(rng, -2.4, -1.6), R(rng, -2, 2), rng() * 6.283);
        F.add('drum', 1, R(rng, -3.2, -2.4), R(rng, 1, 2.5), rng() * 6.283);
        patch(F, rng, 0, 0, 8, 3.8);
        break;
      }
      case 'arch': {
        F.add('arch', f.v % 2, 0, 0, 0, { dy: -1.3, sx: s, sy: s, sz: s });
        F.add('rubble', 1, R(rng, -3, 3), R(rng, 1.5, 2.5), rng() * 6.283);
        F.add('col', 3, R(rng, 4, 5.5), R(rng, -2, 2), rng() * 6.283);
        patch(F, rng, 0, 0, 7, 4.5);
        break;
      }
      case 'steps': {
        F.add('steps', f.v % 2, 0, 0, 0, { dy: -0.3, sx: s, sy: s, sz: s });
        F.add('drum', 0, R(rng, -4, 4), R(rng, -2.5, -1.5), rng() * 6.283);
        F.add('rubble', Math.floor(rng() * 3), R(rng, -3, 3), R(rng, 5, 8), rng() * 6.283);
        patch(F, rng, 0, 4, 6, 4.5);
        break;
      }
      case 'mosaic': {
        F.add('mosaic', f.v % 3, 0, 0, rng() * 6.283, { sx: s * 1.5, sy: 1, sz: s * 1.5, dy: -0.05 });
        F.add('mosaic', (f.v + 1) % 3, R(rng, 4.5, 6), R(rng, -2, 2), rng() * 6.283, { sx: 0.8, sy: 1, sz: 0.8, dy: -0.12 });
        F.add('flag', 0, R(rng, -5.5, -4), R(rng, -2, 2), rng() * 6.283, { sx: 0.8, sz: 0.8 });
        F.add('rubble', 2, R(rng, -2, 2), R(rng, 3, 4), rng() * 6.283);
        patch(F, rng, 0, 0, 4, 4);
        break;
      }
      case 'altar': {
        F.add('altar', f.v % 3, 0, 0, 0, { sx: 1.1, sy: 1.1, sz: 1.1 });
        F.add('statue', 3 + Math.floor(rng() * 3), R(rng, 6, 7.5), R(rng, 3, 5), rng() * 6.283, { sx: 0.9, sy: 0.9, sz: 0.9 });
        F.add('col', 3, R(rng, -7, -6), R(rng, 3, 5), rng() * 6.283);
        F.add('col', 2, R(rng, -7, -6), R(rng, -5, -3), rng() * 6.283);
        F.add('rubble', 1, R(rng, 5, 6), R(rng, -4, -2), rng() * 6.283);
        patch(F, rng, 0, 0, 9, 5.5);
        break;
      }
    }
    return F;
  });
}

/** the whole city; sizes follow the feature (f.r, f.B block pitch, f.gw street width, f.fu / f.fv forum half sizes) */
export function cityLayout(f) {
  return memo('c' + f.id + ':' + f.sx + ':' + f.sz, () => {
    const rng = mulberry32(hash2(f.lay, f.id, 0xc17)), F = frame(f.x, f.z, f.yaw), { add, grow, sight } = F, B = f.B, gw = f.gw, fu = f.fu, fv = f.fv, r = f.r, rIn = r * 0.82;
    const colVariant = () => { const t = rng(); return t < 0.45 ? [rng() < 0.5 ? 0 : 1] : t < 0.72 ? [2] : [3]; };
    // ---- forum: two colonnades, a big statue, two flanking statues, a temple front at the far end, mosaics and wreckage
    const cs = 6.2;
    for (const side of [-1, 1]) for (let u = -fu + 15; u < fu - 2.5; u += cs) {
      const t = rng(), v = side * (fv - 3);
      if (t < 0.18) { add('drum', 0, u, v, rng() * 6.283); add('drum', 1, u + 1.2, v + side * 1.5, rng() * 6.283); continue; }
      const [kv] = colVariant();
      add('col', kv, u + R(rng, -0.3, 0.3), v, rng() * 6.283);
      if (kv >= 2 && rng() < 0.6) add('drum', Math.floor(rng() * 2), u + R(rng, -2, 2), v - side * R(rng, 1.5, 3), rng() * 6.283);
    }
    add('plinth', 0, 4, 0, 0, {});
    const big = [3, 4, 2][Math.floor(rng() * 3)];
    add('statue', big, 4, 0, -Math.PI / 2, { sx: 2.1, sy: 2.1, sz: 2.1, dy: 2.45 });
    sight('colossus', 4, 0, 7.5, 11);
    for (const side of [-1, 1]) { const u = -13, v = side * 9; add('statue', side < 0 ? 0 : 5, u, v, Math.atan2(-v, -u) - Math.PI / 2, {}); sight('statue', u, v, 2.4, 4.5); }
    // temple front: a flight of steps leading up to a row of columns and a back wall (the steps rise toward -u)
    const tu = -fu + 12;
    add('steps', 1, tu, 0, Math.PI / 2, { sx: 1.7, sy: 1, sz: 1 });
    for (let v = -9; v <= 9.1; v += 4.5) add('col', Math.abs(v) < 5 ? 0 : [1, 2, 0][Math.floor(rng() * 3)], tu - 7.6, v, rng() * 6.283, { dy: 0.0 });
    add('wall', 2, tu - 10.4, 0, Math.PI / 2, { sx: 4.6, sy: 1.5, sz: 1.8 });
    sight('columns', tu - 7.6, 0, 3, 10); sight('columns', -fu * 0.35, fv - 3, 3, 11); sight('columns', -fu * 0.35, -(fv - 3), 3, 11);
    for (let i = 0; i < 4; i++) { const u = R(rng, -fu + 18, fu - 8), v = R(rng, -fv + 6, fv - 6); add('mosaic', i % 3, u, v, rng() * 6.283, { sx: R(rng, 1.3, 1.9), sz: R(rng, 1.3, 1.9), sy: 1, dy: -0.05 }); if (i === 0) sight('mosaic', u, v, 0.2, 3.5); }
    for (let i = 0; i < 7; i++) add('flag', i % 2, R(rng, -fu + 14, fu), R(rng, -fv + 3, fv - 3), rng() * 6.283, { sx: R(rng, 0.9, 1.5), sz: R(rng, 0.9, 1.5) });
    for (let i = 0; i < 2; i++) add('fallen', Math.floor(rng() * 3), R(rng, -fu + 22, fu - 12), R(rng, -fv + 8, fv - 8), rng() * 6.283);
    for (let i = 0; i < 4; i++) add('rubble', Math.floor(rng() * 3), R(rng, -fu + 14, fu), R(rng, -fv + 2, fv - 2), rng() * 6.283);
    // ---- avenue of columns and the gate toward the trail
    const gu = Math.min(rIn * 0.96, 0.9 * r);
    for (let u = fu + 8; u < gu - 6; u += 11) for (const side of [-1, 1]) {
      if (rng() < 0.2) { add('drum', 0, u, side * (gw * 0.5 - 0.3), rng() * 6.283); continue; }
      add('col', colVariant()[0], u + R(rng, -0.5, 0.5), side * (gw * 0.5 - 0.3), rng() * 6.283);
    }
    add('arch', rng() < 0.7 ? 0 : 1, gu, 0, Math.PI / 2, { dy: -1.3, sx: 1.05, sy: 1.05, sz: 1.05 });
    sight('arch', gu, 0, 3.6, 7);
    add('rubble', 1, gu + 2, 3, rng() * 6.283);
    // ---- blocks: ruined buildings between the streets
    let towers = 0;
    const n = Math.ceil(rIn / B) + 1;
    for (let i = -n; i < n; i++) for (let j = -n; j < n; j++) {
      const bu = (i + 0.5) * B, bv = (j + 0.5) * B, half = (B - gw) / 2;
      if (Math.hypot(bu, bv) + half * 0.7 > rIn + nz(bu * 0.05 + f.lay, bv * 0.05) * 8) continue;
      if (Math.abs(bu) - half < fu + 1 && Math.abs(bv) - half < fv + 1) continue;                 // the forum
      const t = rng();
      if (t < 0.1) { patch(F, rng, bu, bv, 8, half * 0.8); continue; }                           // an open lot, all coral and weed
      const inset = gw * 0.5 + 1.4, w = B - 2 * inset, parts = [];
      if (rng() < 0.3) { const sp = rng() < 0.5; parts.push(sp ? [bu - w / 4, bv, w / 2 - 1.2, w * R(rng, 0.7, 1)] : [bu, bv - w / 4, w * R(rng, 0.7, 1), w / 2 - 1.2], sp ? [bu + w / 4, bv, w / 2 - 1.2, w * R(rng, 0.6, 0.95)] : [bu, bv + w / 4, w * R(rng, 0.6, 0.95), w / 2 - 1.2]); }
      else parts.push([bu + R(rng, -1, 1), bv + R(rng, -1, 1), w * R(rng, 0.75, 1), w * R(rng, 0.7, 1)]);
      for (const [cu, cv, bw, bd] of parts) {
        const sides = [[cu, cv - bd / 2, bw, 0], [cu, cv + bd / 2, bw, 0], [cu - bw / 2, cv, bd, Math.PI / 2], [cu + bw / 2, cv, bd, Math.PI / 2]];
        for (const [su, sv, len, phi] of sides) {
          if (rng() < 0.18) continue;
          const kind = rng() < 0.45 ? 0 : rng() < 0.65 ? 1 : 2, door = len > 9 && rng() < 0.5, h = R(rng, 0.8, 1.25);
          if (door) {
            const a = len / 2 - 1.3, du = Math.cos(phi), dv = Math.sin(phi), off = len / 4 + 0.6;
            add('wall', kind, su - du * off, sv - dv * off, phi, { sx: (len / 2 - 1.3) / 4, sy: h, sz: 1, dy: 0 });
            add('wall', (kind + 1) % 3, su + du * off, sv + dv * off, phi, { sx: a / 4, sy: h, sz: 1 });
          } else add('wall', kind, su, sv, phi, { sx: len / 4, sy: h, sz: 1 });
        }
        if (rng() < 0.35) add('flag', Math.floor(rng() * 2), cu + R(rng, -2, 2), cv + R(rng, -2, 2), rng() * 6.283, { sx: R(rng, 1.2, 1.8), sz: R(rng, 1.2, 1.8) });
        else if (rng() < 0.15) add('mosaic', Math.floor(rng() * 3), cu, cv, rng() * 6.283, { sx: 1.2, sz: 1.2, sy: 1, dy: -0.05 });
        for (let q = rng() < 0.5 ? 2 : 1; q > 0; q--) add('rubble', Math.floor(rng() * 3), cu + R(rng, -bw / 3, bw / 3), cv + R(rng, -bd / 3, bd / 3), rng() * 6.283);
        if (rng() < 0.12) { const kind = rng() < 0.4 ? 1 : rng() < 0.5 ? 0 : 2, tu2 = cu + (rng() < 0.5 ? -1 : 1) * bw / 2, tv2 = cv + (rng() < 0.5 ? -1 : 1) * bd / 2; add('tower', kind, tu2, tv2, rng() * 6.283, { sx: 1, sy: 1, sz: 1 }); if (towers++ < 3) sight('tower', tu2, tv2, [2.2, 4, 1.5][kind], 5); }
        patch(F, rng, cu, cv, 2 + Math.floor(rng() * 4), Math.min(bw, bd) * 0.45);
      }
    }
    // ---- harbour wall: a curved quay on the side opposite the gate, a gate tower at each end
    const ha = Math.PI + R(rng, -0.35, 0.35), hr = r * 0.9, span = 0.9, step = 7.4 / hr;
    for (let a = ha - span; a <= ha + span; a += step) {
      if (rng() < 0.2) continue;
      add('wall', rng() < 0.6 ? 2 : 1, Math.cos(a) * hr, Math.sin(a) * hr, a + Math.PI / 2, { sx: 7.8 / 4, sy: R(rng, 1.1, 1.7), sz: 2.4, dy: -0.4 });
    }
    for (const e of [-1, 1]) { const a = ha + e * (span + 0.05); add('tower', 1, Math.cos(a) * hr, Math.sin(a) * hr, rng() * 6.283, { sx: 1.1, sy: 0.9, sz: 1.1, dy: -0.4 }); towers++; }
    sight('wall', Math.cos(ha) * hr, Math.sin(ha) * hr, 2, 13);
    sight('tower', Math.cos(ha + span) * hr, Math.sin(ha + span) * hr, 3.5, 6);
    // ---- scatter: wreckage and growth everywhere
    for (let i = 0; i < 28; i++) { const a = rng() * 6.283, d = rIn * Math.sqrt(rng()); add('rubble', Math.floor(rng() * 3), Math.cos(a) * d, Math.sin(a) * d, rng() * 6.283); }
    for (let i = 0; i < 5; i++) { const a = rng() * 6.283, d = rIn * 0.9 * Math.sqrt(rng()); add('fallen', Math.floor(rng() * 3), Math.cos(a) * d, Math.sin(a) * d, rng() * 6.283); }
    for (let i = 0; i < 8; i++) { const a = rng() * 6.283, d = rIn * Math.sqrt(rng()); add('drum', Math.floor(rng() * 2), Math.cos(a) * d, Math.sin(a) * d, rng() * 6.283); }
    for (let i = 0; i < 9; i++) { const a = rng() * 6.283, d = rIn * Math.sqrt(rng()); add('flag', i % 2, Math.cos(a) * d, Math.sin(a) * d, rng() * 6.283, { sx: R(rng, 0.9, 1.5), sz: R(rng, 0.9, 1.5) }); }
    for (let i = 0; i < 70; i++) { const a = rng() * 6.283, d = r * 0.88 * Math.sqrt(rng()); patch(F, rng, Math.cos(a) * d, Math.sin(a) * d, 2, 2.5); }
    for (const it of F.items) if ((it.k === 'col' || it.k === 'wall' || it.k === 'tower') && rng() < 0.3) { const [uu, vv] = [(it.x - f.x) * Math.cos(f.yaw) + (it.z - f.z) * Math.sin(f.yaw), -(it.x - f.x) * Math.sin(f.yaw) + (it.z - f.z) * Math.cos(f.yaw)]; patch(F, rng, uu, vv, 1 + Math.floor(rng() * 2), 2.5); }
    return F;
  });
}

// ------------------------------------------------------------------------------------------------------------ decor
let _ti = 0, _wi = 0;
function growthAt(c, L, g) {
  if (g.kind < 2 && !coralKeep(coralK(g.x, g.z), g.x, g.z)) return;   // corals thrive warm only (climate-decor.js); each growth has its own rng, so skipping one shifts nothing
  const rng = mulberry32(g.seed), { out } = c, y = c.ground(g.x, g.z), s = g.s;
  if (g.kind === 0) { const tp = pickFrom(rng, c.CORAL_TINTS); _ti = c.CORAL_TINTS.indexOf(tp); out.place(pickFrom(rng, L.gorgonians), g.x, y - 0.2, g.z, rng() * 6.283, s, s, s, UPN, 0, c.tint(rng() < 0.75 ? tp[0] : tp[1], (rng() - 0.5) * 0.2), 1); c.addFlora(FK['sea-fan'], g.x, y - 0.2, g.z, s); c.corals.push(g.x, y + s * 0.5, g.z); }
  else if (g.kind === 1) {
    const tp = pickFrom(rng, c.CORAL_TINTS); _ti = c.CORAL_TINTS.indexOf(tp);
    const ki = rng() < 0.5 ? 0 : 5, fk = coralKind(ki, _ti);
    out.place(pickFrom(rng, c.T.flora[fk]), g.x, y - 0.1, g.z, rng() * 6.283, s, s, s, UPN, 0, c.tint(rng() < 0.75 ? tp[0] : tp[1], (rng() - 0.5) * 0.2));
    c.addFlora(fk, g.x, y - 0.1, g.z, s); c.corals.push(g.x, y + s * 0.5, g.z);
  } else {
    _wi = Math.floor(rng() * c.WEED_TINTS.length);
    const fk = weedKind('grass', _wi), col = coldTint(c.tint(c.WEED_TINTS[_wi], (rng() - 0.5) * 0.3), coldK(g.x, g.z));
    out.place(variant(c.T.flora[fk], rng()), g.x, y - 0.05, g.z, rng() * 6.283, s, s, s, UPN, 0, col);
    c.weeds.push(g.x, y, g.z, 2 * s); c.addFlora(fk, g.x, y, g.z, s);
  }
}

/** one item: its template at the ground (plus dy), spheres into the colliders */
const TILT = { steps: 0.9, fallen: 0.9, mosaic: 1, flag: 1, rubble: 0.6, drum: 0.6, wall: 0.7 };   // how far a group follows the slope of the ground (columns, statues, towers and arches stand upright)
function itemAt(c, it) {
  const T = RT(it.k)[it.v];
  const y = c.ground(it.x, it.z) + it.dy, yaw = -it.phi, shade = 0.88 + 0.24 * nz((it.x - c.sx) * 0.13, (it.z - c.sz) * 0.13);
  c.out.place(T, it.x, y, it.z, yaw, it.sx, it.sy, it.sz, c.nrm, it.tilt ?? TILT[it.k] ?? 0, null, 1, shade);
  const cy = Math.cos(yaw), sy = Math.sin(yaw), rs = (it.sx + it.sz) * 0.5, col = c.colliders;
  if (it.k === 'wall') {   // spheres along the run, every ~1.6 m
    const len = 4 * it.sx, h = T.h * it.sy, rad = Math.min(1.5, Math.max(0.6, h * 0.5 * Math.max(it.sz, 0.8))), n = Math.max(1, Math.round(len / 1.6));
    for (let k = 0; k < n; k++) { const lx = (-len / 2 + (k + 0.5) * len / n); col.push(it.x + lx * cy, y + h * 0.4, it.z - lx * sy, rad, 1); }
    return;
  }
  for (const k of T.cols) { const lx = k[0] * it.sx, lz = k[2] * it.sz; col.push(it.x + lx * cy + lz * sy, y + k[1] * it.sy, it.z - lx * sy + lz * cy, k[3] * rs, 1); }
}

function drawLayout(F, c, L) {
  for (const it of F.items) if (inChunk(c, it.x, it.z)) itemAt(c, it);
  for (const g of F.growth) if (inChunk(c, g.x, g.z)) growthAt(c, L, g);
}

export function ruinDecor(LT) {
  return {
    ruin: (f, c) => drawLayout(pieceLayout(f), c, LT()),
    ruincity: (f, c) => drawLayout(cityLayout(f), c, LT()),
  };
}
