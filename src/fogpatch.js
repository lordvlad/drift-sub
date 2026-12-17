/**
 * Medium-aware fog: one patch of three's fog chunks, installed once at import time (main.js imports this first), so every material that
 * uses scene fog (built-in materials, the terrain / creature patches, plumes, canyon markers, sprites) gets it without changes.
 *
 * `scene.fog` stays a FogExp2 holding the WATER fog (colour and density from daylight, darker with depth, exactly as before). The chunk
 * splits the camera -> fragment ray at y = 0 (calm sea level): the part in the water gets that water fog (plus a little red absorption), the
 * part in the air gets a thin haze (`AIRFOG`: rgb = sky horizon colour, a = density). If the whole ray is under the waterline (the camera
 * underwater, looking at anything underwater) the original three.js expression runs unchanged, so underwater pictures are bit-identical.
 *
 * The extra uniform `uAirFog` is a Float32Array shared by reference (three's uniform clone copies typed arrays by reference), added to
 * UniformsLib.fog and every ShaderLib entry that has fogColor. Materials built before the patch or without it just see density 0.
 */
import * as THREE from 'three';
import { registerSetting } from './settings.js';

/** rgb haze colour + density (1/m), written by main.js every frame through `setHaze`. Built-in materials mix fog AFTER the colour space conversion, so
 *  the colour is stored in the output space of the target being rendered (sRGB on screen, linear for the snapshot targets): `airSpace(screen)` */
export const AIRFOG = new Float32Array([0.62, 0.78, 0.9, 0.0006]);
export const AIR = { haze: 1, far: 2500, near: 0.2 };
registerSetting({ id: 'surface.haze', group: 'World', label: 'Air haze density (x of 0.0006 per metre; 0 = clear air)', type: 'number', min: 0, max: 8, step: 0.1, value: 1, apply: (v) => { AIR.haze = v; } });
registerSetting({ id: 'surface.farAir', group: 'World', label: 'Far plane above water (m; 320 below)', type: 'number', min: 400, max: 6000, step: 100, value: 2500, apply: (v) => { AIR.far = v; } });

const _lin = new THREE.Color(), _o = { r: 0, g: 0, b: 0 };
let _screen = true;
function put() { _lin.getRGB(_o, _screen ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace); AIRFOG[0] = _o.r; AIRFOG[1] = _o.g; AIRFOG[2] = _o.b; }
/** the air haze: colour (linear, THREE.Color) and density in 1/m */
export function setHaze(color, density) { _lin.copy(color); AIRFOG[3] = density; put(); }
/** the next renders go to the screen (true) or to a linear render target (false: snapshots, captured views) */
export function airSpace(screen) { if (screen !== _screen) { _screen = screen; put(); } }
const C = THREE.ShaderChunk;
C.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogRay;
#endif
`;
C.fog_vertex = /* glsl */`
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vFogRay = mvPosition.xyz * mat3( viewMatrix );
#endif
`;
C.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
	uniform vec3 fogColor;
	uniform vec4 uAirFog;
	varying float vFogDepth;
	varying vec3 vFogRay;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif
`;
C.fog_fragment = /* glsl */`
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fgY1 = cameraPosition.y + vFogRay.y;
		if ( cameraPosition.y < 0.0 && fgY1 < 0.0 ) {
			float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
			gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
		} else {
			float fgW = ( cameraPosition.y >= 0.0 && fgY1 >= 0.0 ) ? 0.0 : abs( min( cameraPosition.y, 0.0 ) - min( fgY1, 0.0 ) ) / abs( cameraPosition.y - fgY1 );
			float fgLw = vFogDepth * fgW, fgLa = vFogDepth - fgLw;
			float fgFw = 1.0 - exp( - fogDensity * fogDensity * fgLw * fgLw );
			float fgFa = 1.0 - exp( - uAirFog.a * uAirFog.a * fgLa * fgLa );
			vec3 fgAbs = exp( - fgLw * vec3( 0.030, 0.0065, 0.0018 ) );
			if ( cameraPosition.y >= 0.0 ) {   // camera in the air: the far part of the ray is the water
				gl_FragColor.rgb = mix( mix( gl_FragColor.rgb * fgAbs, fogColor, fgFw ), uAirFog.rgb, fgFa );
			} else {                           // camera under water, the fragment above it: the far part is the air
				gl_FragColor.rgb = mix( mix( gl_FragColor.rgb, uAirFog.rgb, fgFa ) * fgAbs, fogColor, fgFw );
			}
		}
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
	#endif
#endif
`;

const slot = { value: AIRFOG };
THREE.UniformsLib.fog.uAirFog = slot;
for (const k in THREE.ShaderLib) { const u = THREE.ShaderLib[k].uniforms; if (u && u.fogColor) u.uAirFog = slot; }

/**
 * Camera clip planes for the medium: above the local waterline far = surface.farAir and near 0.2 (the water fog no longer hides the 5x5 chunk
 * window, depth precision needs the larger near), below 320 / 0.1 as always. Returns true when the camera is in the air.
 */
export function mediumClip(cam, air) {
  const far = air ? AIR.far : 320, near = air ? AIR.near : 0.1;
  if (cam.far !== far || cam.near !== near) { cam.far = far; cam.near = near; cam.updateProjectionMatrix(); }
  return air;
}
