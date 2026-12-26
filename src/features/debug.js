/**
 * Hidden debug menu (developer feature, nothing player-facing; not mentioned in the README). Ten quick taps on a lamp button (the dock lamp or the camera-view lamp; each tap
 * within 600 ms of the previous one, a slower tap starts the count again) open the menu, a Preact panel (debug-menu.jsx) over the settings registry (src/settings.js).
 * Ten lamp cycles do not land on the lamp mode the player had (3 or 4 modes), so the mode from before the first tap is put back when the menu opens.
 *
 * This feature owns the settings that need the live game (time / waves lock, pearls, unlock all, teleport, seed, fps overlay, hitboxes) and the follow-ups of settings
 * owned by other modules: a fleet-stat setting re-applies the stats (fleet.onChange), a place / terrain setting drops and rebuilds the chunks around the sub.
 * How to add a setting: CONTRIBUTING.md, "Debug settings".
 */
import { addPanel, addStyle, addTool } from '../ui.js';
import { registerIcons } from '../icons.js';
import { mountPanel } from '../ui/index.js';
import { bus } from '../bus.js';
import { registerSetting, getSetting, setSetting, syncSettings } from '../settings.js';
import { registerSpeciesSettings } from '../species.js';
import { PLACE_TYPES } from '../biomes.js';
import { WORLD_P, HALF, wrap, frameShift, setWrapOn } from '../world-size.js';
import { SUB_IDS, ITEMS } from '../fleet.js';
import { DebugMenu } from './debug-menu.jsx';

export const TAPS = 10, TAP_MS = 600;
/** teleports to the nearest stretch of a climate zone (places.js `goto('zone:...')`, climate.js `zoneSpot`) */
const ZONE_GOTO = ['tropical', 'subtropical', 'temperate', 'polar'].flatMap((z) => [{ value: 'zone:' + z, label: 'climate: ' + z + ' (nearest)' }, { value: 'zone:' + z + ':north', label: 'climate: ' + z + ', north' }, { value: 'zone:' + z + ':south', label: 'climate: ' + z + ', south' }]);
const LAMPS = '#lampBtn, #vfLamp';
const FLEET_IDS = new Set(['sub.thrust', 'sub.top', 'sub.turn', 'sub.noise', 'sub.depth']);
const TERRAIN_IDS = (id) => id.startsWith('places.') || id === 'wrecks.rare' || id === 'world.flora' || id === 'world.wrap' || id === 'world.climate';

addStyle('.dbg-fps{position:fixed;left:8px;top:8px;z-index:15;pointer-events:none;font:12px/1.3 ui-monospace,monospace;color:#9fffa8;background:#00000080;border-radius:6px;padding:3px 7px;white-space:pre}');

export default {
  name: 'debug',
  init(game) {
    const { daylight, weather, wallet, fleet, terrain, sub, scene, THREE } = game;
    const panel = mountPanel(addPanel('debugPanel', 'Debug settings'), DebugMenu);
    // a button in the top right icon group, once the menu has been opened for the first time (remembered)
    registerIcons({ debug: 'M4 7h9 M17 7h3 M4 17h3 M11 17h9 M15 4v6 M9 14v6' });
    let btn = null; const SEEN = 'drift-debug-seen';
    const showBtn = () => { if (!btn) btn = addTool('debugBtn', 'debug', 'Debug settings', () => panel.open()); };
    try { if (localStorage.getItem(SEEN)) showBtn(); } catch {}
    panel.onOpen = () => { syncSettings(); try { localStorage.setItem(SEEN, '1'); } catch {} showBtn(); };
    // typing in a field must not steer the sub, flip the lamps or open panels (the game listens on window): keys from inputs stop at the panel (Tab, for the focus trap, and Esc pass)
    const typing = (e) => { if (e.code !== 'Tab' && e.code !== 'Escape' && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) e.stopPropagation(); };
    panel.root.addEventListener('keydown', typing); panel.root.addEventListener('keyup', typing);

    // ---- ten quick taps on a lamp button ----
    let taps = 0, last = 0, before = '', seqMode = '';
    document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest(LAMPS)) before = game.lampMode; }, true);   // capture: the lamp mode before this tap's own cycle
    document.addEventListener('click', (e) => {
      if (!(e.target.closest && e.target.closest(LAMPS))) return;
      const now = performance.now();
      if (!taps || now - last > TAP_MS) { taps = 0; seqMode = before; }
      taps++; last = now;
      if (taps >= TAPS) { taps = 0; game.setLampMode(seqMode); panel.open(); }
    });

    // ---- settings that need the live game ----
    const dawnTimes = ['auto', 'dawn', 'morning', 'day', 'evening', 'night'];
    registerSetting({ id: 'world.time', group: 'World', label: 'Time of day (auto = your clock; the time button also sets this)', type: 'select', options: dawnTimes, value: 'auto', sync: () => daylight.mode, apply: (v) => daylight.setMode(v) });
    registerSetting({ id: 'world.waves', group: 'World', label: 'Wave state (auto = live weather or drifting; the wave button also sets this)', type: 'select', options: ['auto', 'still', 'calm', 'windy', 'gusty', 'stormy'], value: 'auto', sync: () => weather.mode, apply: (v) => weather.setMode(v) });
    // the round world (world-size.js): off = the old endless sea (no wrapping anywhere), for comparisons; the chunks around the sub are rebuilt
    registerSetting({ id: 'world.wrap', group: 'World', label: 'Round world (off = the old endless sea)', type: 'bool', value: true, apply: (v) => { setWrapOn(v); } });
    /** `__game.world`: P (the lap, m), wrap(v) canonical coordinate, shift(c, near) multiple of P to add to a canonical coordinate c to get the copy nearest `near`, canonical(x, z) -> { x, z }, lap() -> { x, z } laps of the active sub (0 inside the first lap) */
    game.world = { P: WORLD_P, HALF, wrap, shift: frameShift, canonical: (x, z) => ({ x: wrap(x), z: wrap(z) }), lap: () => { const p = game.active.pos; return { x: Math.floor((p.x + HALF) / WORLD_P), z: Math.floor((p.z + HALF) / WORLD_P) }; } };

    registerSetting({ id: 'econ.addPearls', group: 'Economy', label: 'Add 1000 pearls', type: 'action', button: '+1000 \u25ce', run: () => { wallet.add(1000); game.toast('+1000 pearls'); } });
    registerSetting({ id: 'econ.unlockAll', group: 'Economy', label: 'Unlock every submarine and all equipment', type: 'action', button: 'Unlock all', run: () => {
      for (const id of SUB_IDS) if (!fleet.owns(id)) { fleet.owned.push(id); fleet.items[id] = []; fleet.damage[id] = 0; }
      for (const id of fleet.owned) fleet.items[id] = ITEMS.filter((i) => !i.consumable && !i.shared).map((i) => i.id);
      fleet.shared = ITEMS.filter((i) => i.shared).map((i) => i.id);
      fleet._emit('items'); game.toast('all submarines and equipment unlocked');
    } });

    const teleport = (type) => {
      if (!type) return;
      const sim = window.__sim, f = sim && sim.goto && sim.goto(type);
      panel.close();
      game.toast(f ? 'teleported to ' + type : 'no ' + type + ' within 4 km');
      queueMicrotask(() => setSetting('misc.teleport', ''));
    };
    registerSetting({ id: 'misc.teleport', group: 'Misc', label: 'Teleport to the nearest ...', type: 'select', transient: true, options: [{ value: '', label: '(choose)' }, ...PLACE_TYPES.map((p) => ({ value: p, label: p })), { value: 'runcanyon', label: 'runcanyon (crevice with a red smoker at each end)' }, ...ZONE_GOTO], value: '', apply: teleport });

    // islands (biomes-islands.js): jump to the nearest one of a kind, just under the waterline (group 'Surface')
    for (const [type, label] of [['islet', 'rocky islet'], ['volisland', 'volcanic island'], ['cay', 'coral cay'], ['mangrove', 'mangrove coast']]) {
      registerSetting({ id: 'surface.goto.' + type, group: 'Surface', label: 'Teleport to the nearest ' + label, type: 'action', button: 'Go', run: () => teleport(type) });
    }

    // next ruin: the nearest ruin piece or city that has not been visited yet (cycles through them, nearest first; the list restarts when all have been seen)
    const seenRuins = new Set();
    registerSetting({ id: 'misc.nextRuin', group: 'Misc', label: 'Teleport to the next ruin (nearest one not visited yet, trail pieces and cities)', type: 'action', button: 'Next ruin', run: () => {
      const sim = window.__sim, p = sim.sub.pos, key = (f) => Math.round(f.x) + ',' + Math.round(f.z);
      const all = sim.field.featuresNear(p.x, p.z, 3500).filter((f) => f.type === 'ruin' || f.type === 'ruincity').sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
      let next = all.find((f) => !seenRuins.has(key(f)));
      if (!next && all.length) { seenRuins.clear(); next = all[0]; }
      if (!next) { game.toast('no ruins within 3.5 km'); return; }
      seenRuins.add(key(next));
      const v = next.type === 'ruincity' ? { dist: 0.62, up: 9 } : { dist: 14, up: 3 }, D = v.dist <= 3 ? next.r * v.dist : v.dist, a = 0.7, x = next.x + Math.sin(a) * D, z = next.z + Math.cos(a) * D;
      sim.gotoXZ(x, z, null, v.up); sim.sub.yaw = Math.atan2(next.x - x, next.z - z); sim.sub.pitch = -0.12;
      panel.close(); game.toast(`teleported to ${next.type === 'ruincity' ? 'a sunken city' : 'a ruin'} (${all.length} within 3.5 km)`);
    } });

    // next run canyon: the nearest long canyon with a smoke marker at its entrance that has not been visited yet (nearest entrance first; the list restarts when all have been seen)
    const seenRuns = new Set();
    registerSetting({ id: 'misc.nextRunCanyon', group: 'Misc', label: 'Teleport to the next run canyon (nearest one not visited yet, 90 m before its entrance)', type: 'action', button: 'Next run canyon', run: () => {
      const sim = window.__sim, all = sim.runCanyons(3500), key = (c) => Math.round(c.x) + ',' + Math.round(c.z);
      let i = all.findIndex((c) => !seenRuns.has(key(c)));
      if (i < 0 && all.length) { seenRuns.clear(); i = 0; }
      if (i < 0) { game.toast('no run canyons within 3.5 km'); return; }
      seenRuns.add(key(all[i]));
      sim.goto('runcanyon', { skip: i, maxR: 3500 });
      panel.close(); game.toast(`teleported to a run canyon entrance (${Math.round(all[i].dist)} m away, ${Math.round(all[i].total)} m long, ${all.length} within 3.5 km)`);
    } });

    const reload = (seed) => { const u = new URL(location.href); if (seed == null) u.searchParams.delete('seed'); else u.searchParams.set('seed', String(seed)); location.href = u.href; };
    registerSetting({ id: 'misc.seed', group: 'Misc', label: 'World seed (the one in use is shown when the menu opens)', type: 'number', transient: true, min: -2147483648, max: 2147483647, step: 1, value: 0, sync: () => window.__sim && window.__sim.seed });
    registerSetting({ id: 'misc.loadSeed', group: 'Misc', label: 'Reload with the seed above (?seed=)', type: 'action', button: 'Load seed', run: () => reload(getSetting('misc.seed')) });
    registerSetting({ id: 'misc.randomSeed', group: 'Misc', label: 'Reload into a new random world (drops the kept seed and the ?seed= parameter; the old world and its map stay stored under their seed)', type: 'action', button: 'New world', run: () => { try { localStorage.removeItem('drift-seed'); } catch {} reload(null); } });

    // ---- frame time overlay ----
    let fpsEl = null, acc = 0, frames = 0, worst = 0;
    registerSetting({ id: 'misc.fps', group: 'Misc', label: 'Show fps and frame time overlay', type: 'bool', value: false, apply: (v) => {
      if (v && !fpsEl) { fpsEl = document.createElement('div'); fpsEl.className = 'dbg-fps'; document.body.appendChild(fpsEl); acc = frames = worst = 0; }
      else if (!v && fpsEl) { fpsEl.remove(); fpsEl = null; }
    } });
    bus.on('frame', ({ dt }) => {
      if (!fpsEl) return;
      acc += dt; frames++; if (dt > worst) worst = dt;
      if (acc >= 0.5) {
        fpsEl.textContent = `${(frames / acc).toFixed(0)} fps  ${(acc / frames * 1000).toFixed(1)} ms (worst ${(worst * 1000).toFixed(0)})\nchunks ${terrain.chunks.size}  build ${terrain.buildMs.toFixed(1)} ms (worst ${terrain.worstMs.toFixed(0)})`;
        acc = frames = worst = 0;
      }
    });

    // ---- hitboxes: the colliders of the chunks around the player (rock / coral spheres, wrecks ...) and the sub's own hull: its capsule(s), turning with pitch, yaw and roll (hull.js) ----
    const CAP = 600;
    let hb = null, hbT = 0, hg = null, hullOf = null;
    const m4 = new THREE.Matrix4(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0), ax = new THREE.Vector3(), qa = new THREE.Quaternion();
    const hullMat = new THREE.MeshBasicMaterial({ color: 0x44ff66, wireframe: true, transparent: true, opacity: 0.55, depthTest: false });
    /** one wireframe capsule (cylinder + two hemispheres) per hull part, in the model's frame: the group follows the pose of the hull */
    function buildHull(h) {
      for (const m of hg.children) m.geometry.dispose();
      hg.clear();
      for (const [x0, y0, z0, x1, y1, z1, r] of h.caps) {
        const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0), g = new THREE.CapsuleGeometry(r, len, 4, 14);   // along y; turned onto the segment
        if (len > 1e-6) g.applyQuaternion(qa.setFromUnitVectors(up, ax.set(x1 - x0, y1 - y0, z1 - z0).normalize()));
        const m = new THREE.Mesh(g, hullMat); m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); m.frustumCulled = false; m.renderOrder = 999; hg.add(m);
      }
      hullOf = h;
    }
    registerSetting({ id: 'misc.hitboxes', group: 'Misc', label: 'Show collision shapes (terrain colliders red / orange, the sub\'s hull capsule(s) green)', type: 'bool', value: false, apply: (v) => {
      if (v && !hb) {
        hb = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ wireframe: true, transparent: true, opacity: 0.55, depthTest: false }), CAP);
        hb.frustumCulled = false; hb.renderOrder = 999; hb.count = 0; hb.setColorAt(0, col.set(1, 1, 1)); scene.add(hb); hbT = 0;
        hg = new THREE.Group(); hg.matrixAutoUpdate = true; hullOf = null; scene.add(hg);
      } else if (!v && hb) { scene.remove(hb); hb.geometry.dispose(); hb.material.dispose(); hb = null; for (const m of hg.children) m.geometry.dispose(); scene.remove(hg); hg = null; }
    } });
    bus.on('frame', ({ dt }) => {
      if (!hb) return;
      const a = game.active;
      if (a.hull !== hullOf) buildHull(a.hull);
      hg.position.copy(a.pos); hg.quaternion.copy(a.hull.q);   // (the pose the last physics step used)
      hbT -= dt; if (hbT > 0) return; hbT = 0.2;
      const cx = Math.floor(a.pos.x / 64), cz = Math.floor(a.pos.z / 64);
      let n = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const ch = terrain.chunks.get(terrain.key(cx + dx, cz + dz)); if (!ch) continue;
        const c = ch.colliders;
        for (let i = 0; i < c.length && n < CAP; i += 5) { m4.makeScale(c[i + 3], c[i + 3], c[i + 3]).setPosition(c[i], c[i + 1], c[i + 2]); hb.setMatrixAt(n, m4); hb.setColorAt(n++, col.set(c[i + 4] >= 1 ? 0xff4444 : 0xffa030)); }
      }
      hb.count = n; hb.instanceMatrix.needsUpdate = true; hb.instanceColor.needsUpdate = true;
    });

    // ---- follow-ups of other modules' settings ----
    let rebuild = 0;
    bus.on('setting', (id) => {
      if (FLEET_IDS.has(id)) fleet._emit('debug');   // fleet.stats() reads the settings: re-apply the stats (gauge, thrust, noise ...)
      else if (TERRAIN_IDS(id)) {   // places, terrain depth, flora: the cached cells were dropped (biomes.js); rebuild the chunk window around the player once the slider settles
        clearTimeout(rebuild);
        rebuild = setTimeout(() => { terrain.reset(); const a = game.active; terrain.update(a.pos.x, a.pos.z, 99); }, 250);
      }
    });

    registerSpeciesSettings();   // every BESTIARY species (all groups have registered theirs by now)
  },
};
