/**
 * Periscope (equipment item `periscope`, viewfinder toggle in features/equipment.js): a mast that lifts the viewfinder's eye straight up (world up).
 * This file holds the pure parts: the tuning setting, the easing of the mast and the eye's offset. main.js applies the offset in `vfPose`.
 */
import { registerSetting } from './settings.js';

/** `lift`: how far the mast raises the eye (m); `time`: seconds from retracted to fully extended (and back) */
export const PERI = { lift: 1.5, time: 0.4, clearance: 0.3, over: 2.5 };
registerSetting({ id: 'camera.periscope', group: 'Sub', label: 'Periscope height (m the viewfinder eye rises above the hull)', type: 'number', min: 0.5, max: 3, step: 0.1, value: PERI.lift, unit: 'm', apply: (v) => { PERI.lift = v; } });

/** smoothstep: the mast starts and stops gently */
export const periEase = (k) => k * k * (3 - 2 * k);

/** move the mast position k (0 retracted .. 1 extended) toward its target, linear in time, `time` seconds for the whole stroke */
export function periStep(k, extend, dt, time = PERI.time) {
  const d = dt / Math.max(0.05, time);
  return extend ? Math.min(1, k + d) : Math.max(0, k - d);
}

/**
 * The eye's offset (m, along world up) at mast position k: the eased lift, but never so little that the raised eye sits closer than `clearance` to the ground
 * (`groundY`: seabed height under the eye, `eyeY`: the eye before the mast). Scaled by the ease, so the offset is continuous and exactly 0 while retracted.
 */
export function periOffset(k, lift, eyeY, groundY, clearance = PERI.clearance) {
  if (k <= 0) return 0;
  return periEase(k > 1 ? 1 : k) * Math.max(lift, groundY + clearance - eyeY);
}

/**
 * Over-under band (photo.js): the lens counts as at the waterline when |rel| <= `band` (rel = lens height over the local waterline). With the periscope out (`lift` > 0) a picture
 * also counts when the HULL's eye (rel - lift) sits at the waterline, up to `max` m above the water: the sub floats and the mast looks out over the waves.
 */
export function inOverBand(rel, lift, band, max = PERI.over) {
  if (Math.abs(rel) <= band) return true;
  return lift > 0 && rel <= max && Math.abs(rel - lift) <= band;
}

/** can the mast be out right now? (the owned item, the main sub in the water of the camera view: not the mini sub, no mini game holding the sub) */
export const periAvailable = (owned, detached, pinned, calm) => !!owned && !detached && !pinned && !calm;   // positional: read every frame, no object per call

/**
 * The height the album text (`metaLine`) and the EXIF line speak of: the hull's, not the mast head's (`rel` = the eye's height over the waterline, `lift` = the mast's offset).
 * A mast head that stands out of the water reads as "at the surface" even while the hull is a little below it. Without the periscope: `rel` unchanged.
 */
export const labelRel = (rel, lift) => (lift > 0 && rel > -0.3 ? Math.max(rel - lift, -0.3) : rel - lift);
