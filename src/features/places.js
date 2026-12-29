/**
 * Places feature: the quiet lava heat hazard and teleport helpers on window.__sim for testers (goto / gotoXZ). A submarine swap settles the
 * terrain around the player first (the world keeps the profile that generated it, see regions.js).
 */
import { warmLandmarks } from '../landmarks.js';
import { zoneSpot } from '../climate.js';

let said = 0, hooked = false;

const DEFAULT_VANTAGE = {
  bigreef: { dist: 0.55, up: 16 }, vent: { dist: 26, up: 7 }, magma: { dist: 18, up: 6 }, volcano: { dist: 0.7, up: 18 },
  cave: { dist: 22, up: 3 }, arch: { dist: 24, up: 4 }, wreck: { dist: 26, up: 7 }, canyon: { dist: 12, up: 12 },
  garden: { dist: 0.7, up: 8 }, trench: { dist: 0.5, up: 18 }, dropoff: { dist: 40, up: 16 }, seamount: { dist: 60, up: 16 },
  stacks: { dist: 1.0, up: 12 }, bluehole: { dist: 1.05, up: 20 }, bridge: { dist: 30, up: 5 }, basalt: { dist: 1.1, up: 9 }, mushroom: { dist: 1.2, up: 5 }, terrace: { dist: 0.9, up: 14 }, meadow: { dist: 0.6, up: 6 },
  ruin: { dist: 14, up: 3 }, ruincity: { dist: 0.62, up: 9 },
};

function install(game) {
  const { field, sub, terrain } = game, sim = window.__sim;
  if (!sim || sim.goto) return;
  /** jump to the nearest landmark of `type` (string or array; 'zone:<polar|temperate|subtropical|tropical>[:north|:south]' = the nearest climate zone stretch, see climate.js zoneSpot) and face it; opts: { dist (m, or <=3 = fraction of the feature radius), up (m above the seabed), yaw (view angle around it), maxR }.
   *  type 'runcanyon': the nearest crevice entrance (either end, see runCanyons), `dist` m before it (default 90) looking in, opts.skip = n skips the n nearest */
  sim.goto = (type, opts = {}) => {
    if (typeof type === 'string' && type.startsWith('zone:')) {   // 'zone:polar', 'zone:tropical:north', 'zone:temperate:south': the nearest stretch of that climate zone (either hemisphere unless given), 8 m deep (opts.y)
      const [, zone, hs] = type.split(':'), p = zoneSpot(zone, hs === 'south' ? -1 : hs === 'north' ? 1 : 0, sub.pos.x, sub.pos.z);
      if (!p) return null;
      sim.gotoXZ(p.x, p.z, opts.y ?? -8);
      return { type: 'zone', zone, x: p.x, z: p.z };
    }
    if (type === 'runcanyon') {
      const c = sim.runCanyons(opts.maxR || 4000)[opts.skip || 0];
      if (!c) return null;
      const D = opts.dist ?? 90, x = c.x - c.dx * D, z = c.z - c.dz * D;
      sim.gotoXZ(x, z, null, opts.up ?? 8);
      sub.yaw = Math.atan2(c.dx, c.dz); sub.pitch = opts.pitch ?? -0.05;
      return c.f;
    }
    let f;
    if (typeof type === 'string' && type.startsWith('big:')) {   // 'big:volisland', 'big:islet', 'big:cay', 'big:iceberg': the nearest BIG place of that kind (places-big.js), the widening search up to maxR
      const want = type.slice(4), p = sub.pos, maxR = opts.maxR || 16000;
      for (let R = 1500; !f && R <= maxR * 2; R *= 2) { let bd = 1e18; for (const q of field.featuresNear(p.x, p.z, Math.min(R, maxR))) { if (q.type !== want || !q.f.big) continue; const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < bd) { bd = d; f = q; } } }
    } else f = field.findFeature(type, sub.pos.x, sub.pos.z, opts.maxR || 4000);
    if (!f) return null;
    if (f.f.isl) {   // islands: just under the waterline, outside the shore (the ground there is in the water), looking at the island
      const a = opts.yaw ?? 0.7, sx = Math.sin(a), sz = Math.cos(a), top = f.f.type === 'cay' && f.f.ring ? f.f.Rr + f.f.wd : f.f.type === 'mangrove' ? f.f.rf : f.f.rho;
      let D = opts.dist ?? top + 14, x = f.x + sx * D, z = f.z + sz * D;
      for (let k = 0; k < 120 && field.heightAt(x, z) > -(opts.depth ?? 3.2); k++) { D += 5; x = f.x + sx * D; z = f.z + sz * D; }
      sim.gotoXZ(x, z, opts.y ?? -2.2);
      sub.yaw = Math.atan2(f.x - x, f.z - z); sub.pitch = opts.pitch ?? 0.04;
      return f;
    }
    if (f.f.type === 'iceberg') {   // icebergs float: just under the waterline, `dist` (default 1.3 radii + 8 m) from the home position, looking at the berg; opts { yaw, dist, y, pitch }
      const a = opts.yaw ?? 0.7, D = opts.dist ?? f.r * 1.3 + 8, x = f.x + Math.sin(a) * D, z = f.z + Math.cos(a) * D;
      sim.gotoXZ(x, z, opts.y ?? -3);
      sub.yaw = Math.atan2(f.x - x, f.z - z); sub.pitch = opts.pitch ?? 0.02;
      return f;
    }
    const d0 = DEFAULT_VANTAGE[f.type] || { dist: 30, up: 8 }, dist = opts.dist ?? d0.dist, up = opts.up ?? d0.up;
    const D = dist <= 3 ? f.r * dist : dist, a = opts.yaw ?? 0.7;
    const x = f.x + Math.sin(a) * D, z = f.z + Math.cos(a) * D;
    sim.gotoXZ(x, z, null, up);
    sub.yaw = Math.atan2(f.x - x, f.z - z); sub.pitch = opts.pitch ?? -0.12;
    return f;
  };
  /** the run canyons (the crevices with a red smoker at each end, f.f.run) with an ENTRANCE (either end) within maxR of the sub, nearest entrance first:
   *  [{ f (the place), end (0 = first / 1 = last point of its line), x, z (that entrance), dx, dz (unit heading into the canyon), dist, total (length, m) }]; the search widens step by step so a near one stays cheap */
  sim.runCanyons = (maxR = 4000) => {
    const p = sub.pos;
    for (let R = Math.min(1000, maxR); ; R = Math.min(R * 2, maxR)) {
      const out = [];
      for (const f of field.featuresNear(p.x, p.z, R)) {
        if (f.type !== 'canyon' || !f.f.run) continue;
        const L = f.f.line, q = L.pts, n = q.length;
        const ends = [[q[0], q[1], (q[2] - q[0]) / L.len[0], (q[3] - q[1]) / L.len[0]], [q[n - 2], q[n - 1], (q[n - 4] - q[n - 2]) / L.len[L.len.length - 1], (q[n - 3] - q[n - 1]) / L.len[L.len.length - 1]]];
        for (let end = 0; end < 2; end++) {
          const [x, z, dx, dz] = ends[end], dist = Math.hypot(x - p.x, z - p.z);
          if (dist <= R) out.push({ f, end, x, z, dx, dz, dist, total: L.total });
        }
      }
      if (out.length || R >= maxR) return out.sort((a, b) => a.dist - b.dist);
    }
  };
  /** jump to (x, z); y = absolute (m, negative) or null for `up` metres above the seabed */
  sim.gotoXZ = (x, z, y = null, up = 8) => {
    sub.pos.set(x, y ?? Math.min(-4, field.heightAt(x, z) + up), z);
    sub.vel.set(0, 0, 0); sub.throttle = 0;
    terrain.update(x, z, 99);
    return sub.pos;
  };
}

export default {
  name: 'places',
  init(game) {
    let step = 0; const warm = () => { if (warmLandmarks(step++)) setTimeout(warm, 700); }; setTimeout(warm, 1500);
    // a swap never changes the ground around the player: finish the loaded chunk window under the outgoing profile, then only ground nobody has
    // seen yet follows the new sub (regions.js); no rebuild, no fade
    game.bus.on('swap', ({ id }) => {
      const { field, terrain, sub } = game;
      terrain.update(sub.pos.x, sub.pos.z, 99);
      field.setProfile(id, sub.pos.x, sub.pos.z);
    });
  },
  update(dt, game) {
    if (!hooked) { hooked = true; install(game); }
    // live lava: a gentle, forgiving heat tick, readable by the red glow
    const { sub, terrain } = game;
    const k = terrain.heatAt(sub.pos);
    if (k > 0) {
      const proof = sub.stats.heatProof;   // heat-resistant hull: ~85% less damage, a muted flash
      sub.damage = Math.min(1, sub.damage + dt * 0.012 * k * sub.stats.fragility * (proof ? 0.15 : 1));
      sub.hurtFlash = Math.max(sub.hurtFlash, (0.3 + 0.3 * k) * (proof ? 0.3 : 1));
      said -= dt;
      if (said <= 0) { game.say(proof ? 'the hot water barely touches the hull' : 'the water is hot here — back off', 2600); said = 18; }
    } else if (said > 0) said = Math.max(0, said - dt);
  },
};
