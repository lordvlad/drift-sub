// Penguin ground contact: the lowest vertex of the posed model sits on the ground (models/penguins.js lowTable), and animals on a berg stand on the drawn mesh (ice-frame.js).   bun test tools/ice
import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';

const PM = await import('../../src/models/penguins.js');
const { meshTop, bergGround } = await import('../../src/ice-frame.js');

const GEO = { emperor: PM.emperorGeometry, adelie: PM.adelieGeometry, gentoo: PM.gentooGeometry, chick: PM.chickGeometry };
/** the lowest point (body lengths) under the body centre when the model is posed by the shader at `pit`, found by brute force over the vertices, independent of the table */
function brute(geo, id, pit, stand) {
  const v = [0, 0, 0], cp = Math.cos(pit), sp = Math.sin(pit); let low = 1e9;
  for (let i = 0; i < geo.attributes.position.count; i++) { PM.standVertex(geo, id, i, stand, 1, v); low = Math.min(low, v[1] * cp + v[2] * sp); }
  return -low;
}
describe('standing pose', () => {
  for (const id of ['emperor', 'adelie', 'gentoo', 'chick']) {
    test(`${id}: the table is the lowest vertex of the posed model at every pitch`, () => {
      const g = GEO[id](), t = PM.lowTable(g, id, id === 'chick' ? 1 : null);
      for (const pit of [0, 0.3, 0.7, 1.0, 1.38, 1.5]) {
        const want = brute(g, id, pit, id === 'chick' ? 1 : PM.standOf(pit));
        expect(Math.abs(PM.lowAt(t, pit) - want)).toBeLessThan(0.02);
      }
      const hs = PM.lowAt(t, 1.38);
      console.log(`${id}: centre to lowest point standing ${hs.toFixed(3)} body lengths, belly down ${PM.lowAt(t, 0).toFixed(3)}`);
      expect(hs).toBeGreaterThan(0.44); expect(hs).toBeLessThan(0.56);
    });
  }
  test('the old constant 0.47 left the gentoo 5 cm of its length in the ground and the 0.44 of a chick 3 cm: the table is the truth', () => {
    expect(PM.lowAt(PM.lowTable(PM.gentooGeometry(), 'gentoo'), 1.38)).toBeGreaterThan(0.51);
    expect(PM.lowAt(PM.lowTable(PM.chickGeometry(), 'chick', 1), 1.32)).toBeGreaterThan(0.45);
  });
});

describe('the ground of a berg is its drawn mesh', () => {
  // a mesh 0.2 m under the analytic top: two triangles over [-4, 4]^2 tilted along x
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-4, 0.4, -4, 4, 0.8, -4, -4, 0.4, 4, 4, 0.8, 4]), 3)); geo.setIndex([0, 2, 1, 1, 2, 3]);
  const berg = { near: { geometry: geo, visible: true }, far: null }, ice = { topY: (b, x, z) => (Math.abs(x) < 3.5 && Math.abs(z) < 3.5 ? 1.0 : -Infinity) };
  test('height from the triangles (an upward-facing quad), the normal from the slope, analytic where the mesh has nothing', () => {
    const n = [0, 0, 0];
    expect(meshTop(berg, 0, 0)).toBeCloseTo(0.6, 5);
    expect(bergGround(ice, berg, 2, 1, n, -Infinity)).toBeCloseTo(0.7, 5);
    expect(n[0]).toBeCloseTo(-0.05 / Math.hypot(0.05, 1), 3); expect(n[1]).toBeGreaterThan(0.9); expect(Math.hypot(...n)).toBeCloseTo(1, 5);
    expect(bergGround(ice, berg, 3.9, 0, n, -Infinity)).toBe(-Infinity);   // off the ice (analytic shape)
    expect(bergGround(ice, { near: null, far: null }, 0, 0, n, -Infinity)).toBeCloseTo(1.0, 5);   // no mesh yet: the analytic top
  });
});
