/**
 * Cross-section of a run canyon (a crevice, see biomes.js `runShape` and features/canyon.js): pure numbers, shared by the terrain generator, the mini game and the tests.
 * A crevice `dep` metres deep is `2 hwm` wide at half its depth. Its walls take CT_WALL metres of depth per metre across on average (a smoothstep: about 66 degrees,
 * 74 at the steepest), the floor is `edgeA` wide on each side of the centre line and the rim `edgeB` (beyond it the ground is untouched).
 */
export const CT_WALL = 2.3;
export const CT_FLOOR_MIN = 2.2;   // narrowest floor half-width (m)
export const CT_RAMP = 48;         // m: at each end the depth grows from nothing to full over this distance (the ground there is the ordinary seabed)

/** floor half-width (m) of a crevice `dep` m deep that is `2 hwm` wide at half its depth */
export const edgeA = (dep, hwm) => Math.max(CT_FLOOR_MIN, hwm - (dep / CT_WALL) * 0.5);
/** rim half-width (m): where the wall meets the ordinary ground */
export const edgeB = (dep, hwm) => edgeA(dep, hwm) + dep / CT_WALL;
