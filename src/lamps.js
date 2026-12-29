/**
 * Headlight rigs (pure numbers, no three.js): the one SpotLight per lamp, its visible beam cone and the glare shy animals feel.
 * Mk I is the stock headlight; Mk II (shop item `lamp2`, fleet.stats().lampWide) only changes these parameters of the same lights.
 *   angle / penumbra / distance / intensity: the SpotLight (half angle in rad, soft edge 0..1, cut-off range in m, candela-like peak)
 *   beamR / beamL: scale of the visible beam cone mesh across and along its axis (the cone is 14 m long with a 1.7 m base radius)
 *   glare: [c0, span]: the 'ahead' ramp of the stealth test in fauna.js alarm(): 0 at cos = c0, 1 at cos = c0 + span (cos of the angle off the nose)
 */
export const LAMP_MK1 = { angle: 0.5, penumbra: 0.7, distance: 60, intensity: 38, beamR: 1, beamL: 1, glare: [0.3, 0.5] };
export const LAMP_MK2 = { angle: 0.85, penumbra: 0.85, distance: 50, intensity: 32, beamR: 1.41, beamL: 0.83, glare: [0, 0.45] };
export const lampRig = (wide) => (wide ? LAMP_MK2 : LAMP_MK1);

/** half angle of the visible beam cone (rad) for a rig: the stock cone is atan(1.7 / 14) */
export const beamHalfAngle = (r) => Math.atan((1.7 * r.beamR) / (14 * r.beamL));

/**
 * Irradiance of one lamp on a flat floor, in three.js terms (intensity x distance falloff x spot cone x cosine of incidence), used by tools/lamps to size the lit patch.
 * The lamp hangs `h` m above the floor and points `pitch` rad below the horizon; (x, z) is a floor point (x ahead, z sideways) relative to the point below the lamp.
 */
export function floorLight(r, h, pitch, x, z, decay = 1.2) {
  const lx = x, ly = -h, lz = z, d = Math.hypot(lx, ly, lz);
  if (d >= r.distance) return 0;
  const ax = Math.cos(pitch), ay = -Math.sin(pitch), cosA = (lx * ax + ly * ay) / d;
  const outer = Math.cos(r.angle), inner = Math.cos(r.angle * (1 - r.penumbra));
  const q = Math.min(1, Math.max(0, (cosA - outer) / (inner - outer))), spot = q * q * (3 - 2 * q);
  const w = Math.max(0, 1 - Math.pow(d / r.distance, 4)), fall = w * w / Math.max(Math.pow(d, decay), 0.01);
  const cosI = h / d;   // flat floor: the normal points up
  return r.intensity * fall * spot * cosI;
}
