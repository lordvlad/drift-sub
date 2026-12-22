/**
 * Animals (and floating things) carried by the water: `drift.carry(pos, k, dt)` moves a position by k * (local water velocity) * dt, k = the share of the flow that carries the
 * animal (plankton, jellies, krill, drifting fish 1; small schooling fish about 0.6; sharks, dolphins, whales 0.15 to 0.3; bottom dwellers and birds 0). Call it once per step AFTER the
 * animal's own move, so its decisions are untouched. The flow is `field.currents` (src/currents.js: horizontal, strongest in the upper 50 m, none over shallow water). Nothing
 * allocates; with no current (or k = 0) a call is a few comparisons. `drift.at(x, y, z)` returns the reused { x, y, z, speed } record.
 */
import { registerSetting } from './settings.js';

let cu = null, kAll = 1;
registerSetting({ id: 'currents.animals', group: 'Currents', label: 'Animals carried by currents (x of each species\' drift factor, 0 = none)', type: 'number', min: 0, max: 3, step: 0.05, value: 1, apply: (v) => { kAll = v; } });
const o = { x: 0, y: 0, z: 0, speed: 0, depth: 0 };
export const drift = {
  /** the currents of the live world (main.js); null = none */
  set(c) { cu = c; },
  get on() { return !!cu; },
  /** water velocity at (x, y, z), m/s (the returned object is reused) */
  at(x, y, z) { if (cu) cu.at(x, y, z, o); else { o.x = 0; o.y = 0; o.z = 0; o.speed = 0; } return o; },
  /** move a { x, y, z } position with the water: k = carried share of the flow */
  carry(p, k, dt) {
    if (!cu || k <= 0) return;
    cu.at(p.x, p.y, p.z, o);
    if (o.speed > 0) { k *= kAll; p.x += o.x * k * dt; p.z += o.z * k * dt; }
  },
  /** same for a flat xyz array at index i (stride 3); returns the flow speed so the caller can skip work */
  carryAt(a, i, k, dt) {
    if (!cu || k <= 0) return 0;
    cu.at(a[i], a[i + 1], a[i + 2], o);
    if (o.speed > 0) { k *= kAll; a[i] += o.x * k * dt; a[i + 2] += o.z * k * dt; }
    return o.speed;
  },
};
