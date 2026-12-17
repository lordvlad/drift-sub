import * as THREE from 'three';
import { shared } from './materials.js';
import { WAVES_GLSL, sea } from './sea.js';
import { registerSetting } from './settings.js';
import { skyU, SKY_GLSL, SKY_NOISE } from './sky.js';

let bubbleK = 1;
registerSetting({ id: 'world.bubbles', group: 'World', label: 'Propeller bubbles (x of the default rate; 1 = default)', type: 'number', min: 0, max: 4, step: 0.1, value: 1, apply: (v) => { bubbleK = v; } });

const NOFOG = { fog: false };

export class Bubbles {
  constructor(scene, count = 420) {
    this.n = count; this.i = 0;
    this.p = new Float32Array(count * 3); this.v = new Float32Array(count * 3);
    this.age = new Float32Array(count).fill(99); this.life = new Float32Array(count).fill(1);
    this.size = new Float32Array(count); this.alpha = new Float32Array(count); this.base = new Float32Array(count); this.ph = new Float32Array(count);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.uScale = { value: 800 };
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: this.uScale }, transparent: true, depthWrite: false,
      vertexShader: `attribute float aSize; attribute float aAlpha; uniform float uScale; varying float vA;
        void main(){ vA=aAlpha; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(aSize*uScale/max(-mv.z,0.1),1.5,90.); }`,
      fragmentShader: `varying float vA;
        void main(){ vec2 c=gl_PointCoord-.5; float r=length(c)*2.; if(r>1.) discard;
          float ring=smoothstep(.55,.95,r)*(1.-smoothstep(.95,1.,r));
          float hl=smoothstep(.3,0.,length(c-vec2(-.17,-.17)))*.9;
          float a=(ring*.55+.07+hl)*vA; gl_FragColor=vec4(vec3(.8,.95,1.),a);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; scene.add(this.points);
    this.carry = 0; this.g = g;
    this.onPop = null;   // (x, waterlineY, z, size) => void: a bubble that reached the surface burst there (features/splash.js draws the ring)
  }
  emit(origin, shipVel, back, strength) {
    const i = this.i; this.i = (this.i + 1) % this.n;
    const j = i * 3, r = Math.random;
    this.p[j] = origin.x + (r() - 0.5) * 0.18; this.p[j + 1] = origin.y + (r() - 0.5) * 0.18; this.p[j + 2] = origin.z + (r() - 0.5) * 0.18;
    const k = 0.5 + strength * 0.5;
    this.v[j] = shipVel.x * 0.35 + back.x * k * 1.2 + (r() - 0.5) * 0.5;
    this.v[j + 1] = shipVel.y * 0.35 + back.y * k * 1.2 + (r() - 0.5) * 0.5;
    this.v[j + 2] = shipVel.z * 0.35 + back.z * k * 1.2 + (r() - 0.5) * 0.5;
    this.age[i] = 0; this.life[i] = 2.2 + r() * 2.6; this.base[i] = 0.025 + r() * r() * 0.09; this.ph[i] = r() * 6.28;
  }
  /** a plume of bubbles (a splash going under): `power` 0..1, spread around (x, y, z), then buoyancy lifts them to the surface */
  burst(x, y, z, power, k = 1) {
    const n = Math.min(this.n >> 3, Math.round((10 + 46 * power) * k)), r = Math.random;
    for (let m = 0; m < n; m++) {
      const i = this.i, j = i * 3; this.i = (i + 1) % this.n;
      const a = r() * 6.2832, s = (0.25 + r()) * (0.5 + power * 1.6), up = (r() - 0.7) * (0.6 + power * 1.8), rr = (0.1 + r() * 0.5) * (0.5 + power);
      this.p[j] = x + Math.cos(a) * rr * 0.5; this.p[j + 1] = y - r() * (0.2 + power * 0.9); this.p[j + 2] = z + Math.sin(a) * rr * 0.5;
      this.v[j] = Math.cos(a) * s; this.v[j + 1] = up - power * 1.5 * r(); this.v[j + 2] = Math.sin(a) * s;
      this.age[i] = 0; this.life[i] = 1.8 + r() * 2.2; this.base[i] = 0.03 + r() * r() * (0.08 + 0.1 * power); this.ph[i] = r() * 6.28;
    }
  }
  update(dt, t, origin, sub) {
    // emission scales with propeller speed
    const w = Math.abs(sub.omega);
    const wet = origin.y < sea.waterline(origin.x, origin.z);   // a propeller out of the water makes no bubbles
    this.carry += dt * (w > 1.2 && wet ? w * 1.0 * bubbleK : 0);   // 1.0 per rev unit (was 2.3: about 55% fewer bubbles)
    const back = _b.set(-sub.fwd.x, -sub.fwd.y, -sub.fwd.z).multiplyScalar(Math.sign(sub.omega) || 1);
    while (this.carry >= 1) { this.carry -= 1; this.emit(origin, sub.vel, back, Math.min(1, w / 30)); }
    const drag = Math.exp(-dt * 1.4);
    for (let i = 0; i < this.n; i++) {
      this.age[i] += dt;
      const a = this.age[i] / this.life[i], j = i * 3;
      if (a >= 1) { this.alpha[i] = 0; this.size[i] = 0; continue; }
      this.v[j] *= drag; this.v[j + 2] *= drag;
      this.v[j + 1] = this.v[j + 1] * drag + (0.9 + this.base[i] * 4) * (1 - drag);
      this.p[j] += (this.v[j] + Math.sin(t * 3 + this.ph[i]) * 0.12) * dt;
      this.p[j + 1] += this.v[j + 1] * dt;
      this.p[j + 2] += (this.v[j + 2] + Math.cos(t * 2.6 + this.ph[i]) * 0.12) * dt;
      if (this.p[j + 1] > -4.5) {   // a bubble that reaches the waterline pops there (waves reach about +-3.5 m, so deeper ones need no test)
        const wl = sea.waterline(this.p[j], this.p[j + 2]);
        if (this.p[j + 1] >= wl) { this.age[i] = this.life[i]; this.alpha[i] = 0; this.size[i] = 0; if (this.onPop) this.onPop(this.p[j], wl, this.p[j + 2], this.base[i]); continue; }
      }
      this.size[i] = this.base[i] * (0.6 + a * 0.9);
      this.alpha[i] = Math.min(1, a * 12) * (1 - a * a);
    }
    this.g.attributes.position.needsUpdate = true; this.g.attributes.aSize.needsUpdate = true; this.g.attributes.aAlpha.needsUpdate = true;
  }
}
const _b = new THREE.Vector3();

/** Floating particulate in a wrapped box around the camera: gives parallax / speed sense. */
export class Snow {
  constructor(scene, count = 700, box = 56) {
    const pos = new Float32Array(count * 3), sz = new Float32Array(count);
    for (let i = 0; i < count; i++) { pos[i * 3] = Math.random() * box; pos[i * 3 + 1] = Math.random() * box; pos[i * 3 + 2] = Math.random() * box; sz[i] = 0.5 + Math.random(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    this.u = { uCam: { value: new THREE.Vector3() }, uTime: shared.uTime, uBox: { value: box }, uScale: { value: 800 }, uBright: { value: 1 }, uMed: { value: 1 } };   // uMed: camera medium (1 underwater, 0 in the air; features/splash.js)
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false,
      vertexShader: `attribute float aSize; uniform vec3 uCam; uniform float uTime, uBox, uScale, uMed; varying float vA;
        void main(){ vec3 p=position+vec3(sin(uTime*.1+position.y),-uTime*.06,cos(uTime*.08+position.x))*1.0;
          vec3 q=mod(p-uCam+uBox*.5,uBox)-uBox*.5; vec3 w=q+uCam; vec4 mv=viewMatrix*vec4(w,1.);
          gl_Position=projectionMatrix*mv; float d=length(q); vA=(1.-smoothstep(uBox*.25,uBox*.5,d))*smoothstep(.5,3.,d)*smoothstep(.3,-.7,w.y)*uMed;   // nothing above the water
          gl_PointSize=clamp(0.045*aSize*uScale/max(-mv.z,.1),1.,6.); }`,
      fragmentShader: `uniform float uBright; varying float vA;
        void main(){ vec2 c=gl_PointCoord-.5; float a=(1.-smoothstep(.2,.5,length(c)))*vA*.5*uBright; gl_FragColor=vec4(.75,.9,.95,a);
        #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; scene.add(this.points);
  }
}

/** Sun shafts: wrapped billboard ribbons hanging from the surface. */
export class Shafts {
  constructor(scene, count = 16) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-.5, 0, 0, .5, 0, 0, .5, 1, 0, -.5, 0, 0, .5, 1, 0, -.5, 1, 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
    const base = new Float32Array(count * 3), ph = new Float32Array(count);
    for (let i = 0; i < count; i++) { base[i * 3] = Math.random() * 300; base[i * 3 + 1] = Math.random() * 300; base[i * 3 + 2] = 5 + Math.random() * 14; ph[i] = Math.random(); }
    geo.setAttribute('aBase', new THREE.InstancedBufferAttribute(base, 3)); this.base = base; this.count = count;
    geo.setAttribute('aPh', new THREE.InstancedBufferAttribute(ph, 1));
    geo.instanceCount = count;
    this.u = { uTime: shared.uTime, uCam: { value: new THREE.Vector3() }, uInt: { value: 0.2 }, uMed: { value: 1 }, uCol: { value: new THREE.Color(.55, .9, 1) }, uSun: { value: new THREE.Vector3(0.22, -1, 0.12).normalize() } };
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: `attribute vec3 aBase; attribute float aPh; uniform vec3 uCam; uniform vec3 uSun; varying vec2 vUv; varying float vPh; varying float vD;
        void main(){ vec2 b=mod(aBase.xy-uCam.xz+150.,300.)-150.+uCam.xz;
          vec3 top=vec3(b.x,0.,b.y); vec3 bot=top+uSun*110.; vec3 pt=mix(top,bot,position.y);   // the shafts hang from the surface
          vec3 axis=bot-top; vec3 vd=normalize(uCam-pt); vec3 side=normalize(cross(axis,vd));
          vec3 w=pt+side*position.x*aBase.z; vUv=uv; vPh=aPh; vD=length(uCam-w);
          gl_Position=projectionMatrix*viewMatrix*vec4(w,1.); }`,
      fragmentShader: `uniform float uTime, uInt, uMed; uniform vec3 uCol; varying vec2 vUv; varying float vPh; varying float vD;
        void main(){ float ac=1.-abs(vUv.x*2.-1.); ac=pow(ac,1.6); float al=pow(1.-vUv.y,1.3);
          float fl=.65+.35*sin(vUv.y*7.+uTime*.6+vPh*20.)*sin(uTime*.31+vPh*9.+vUv.x*3.);
          float a=ac*al*fl*uInt*uMed*smoothstep(170.,50.,vD)*smoothstep(1.,9.,vD);
          gl_FragColor=vec4(uCol*a,1.);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; scene.add(this.mesh);
  }
}

/**
 * The sea surface. Plane (700 m, 220 cells) and horizon ring (a square frame from the plane's edge out past the far plane) follow the camera, snapped to the
 * grid so vertices don't swim; the waves fade to flat between 250 and 340 m (one function of the distance to the camera, so plane and ring meet without a seam).
 * Seen from below (back face): the ceiling with Snell window glint, exactly as it always was. Seen from above (front face): Fresnel reflection of the
 * analytic sky (src/sky.js), sun and moon glitter, foam on crests by gust and amp, and it is blended over what is behind it, so the sea floor (already
 * fogged by its own water path, src/fogpatch.js) shows through the shallows and the open sea shows the colour of the dome under the horizon.
 */
const SURF_SIZE = 700, SURF_SEG = 220;
export const SURF_CELL = SURF_SIZE / SURF_SEG;
export class Surface {
  constructor(scene) {
    const g = new THREE.PlaneGeometry(SURF_SIZE, SURF_SIZE, SURF_SEG, SURF_SEG); g.rotateX(-Math.PI / 2);
    const H = SURF_SIZE / 2, O = 6000, ring = new THREE.BufferGeometry();   // the horizon ring: flat, 8 vertices, 8 triangles
    ring.setAttribute('position', new THREE.Float32BufferAttribute([-H, 0, -H, H, 0, -H, H, 0, H, -H, 0, H, -O, 0, -O, O, 0, -O, O, 0, O, -O, 0, O], 3));
    ring.setIndex([0, 5, 4, 0, 1, 5, 1, 6, 5, 1, 2, 6, 2, 7, 6, 2, 3, 7, 3, 4, 7, 3, 0, 4]);   // wound like the plane (up is the front face)
    this.u = {
      uTime: shared.uTime, uFog: { value: new THREE.Color() }, uDensity: { value: 0.013 }, uLight: { value: new THREE.Color(0.35, 0.8, 0.95) },
      uAmp: { value: 0.3 }, uFreq: { value: 1 }, uSpeed: { value: 1 }, uGust: { value: 0 },
      uHazeCol: { value: new THREE.Color() }, uHazeD: { value: 0.0006 }, uLit: { value: new THREE.Color(1, 1, 1) },   // air haze (colour, density) and the light on the foam
      ...skyU,
    };
    const WAVES = WAVES_GLSL;   // src/sea.js: the same octave table the CPU waterline uses
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.u, side: THREE.DoubleSide, transparent: true,
      vertexShader: `${WAVES}
        varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vec2 gr; w.y+=waves(w.xz,4,gr)*(1.-clamp(cameraPosition.y+1.,0.,1.)*smoothstep(250.,340.,length(w.xz-cameraPosition.xz)));   /* flat toward the plane's edge, but only where the ring is in view (camera above water) */ vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `${WAVES}
        ${SKY_GLSL}
        ${SKY_NOISE}
        uniform vec3 uFog, uLight, uHazeCol, uLit; uniform float uDensity, uHazeD; varying vec3 vW;
        void main(){ float d=length(vW-cameraPosition);
          if (uAir < .5) {   // from below (the camera is under the waterline; not gl_FrontFacing: far wave facets tilt toward a deep camera and would flip): the ceiling
            vec2 g; waves(vW.xz,6,g);
            vec3 n=normalize(vec3(-g.x,1.,-g.y)); vec3 vd=normalize(cameraPosition-vW);
            float sl=length(g); float glint=smoothstep(.25,.9,sl)*.55+pow(max(dot(reflect(-vd,n),normalize(vec3(.3,-1.,.2))),0.),24.)*.4;
            vec2 p=vW.xz*.1; float w=sin(p.x*3.+uTime*.8)+sin(p.y*2.3-uTime*.6)+sin((p.x+p.y)*4.1+uTime*1.1);
            vec3 c=uLight*(.8+.04*w+g.x*.25-g.y*.15)+glint*vec3(.5,.7,.7);
            c*=exp(-max(-cameraPosition.y,0.)*.018);
            float f=1.-exp(-pow(d*uDensity,2.)); c=mix(c,uFog,f);
            gl_FragColor=vec4(c,1.);
          } else {                  // from above
            vec2 g=vec2(0.); float h=0.;
            if (d<1100.) { h=waves(vW.xz,6,g); g*=1.-smoothstep(120.,1100.,d); }   // the far sea is calm and cheap
            vec3 n=normalize(vec3(-g.x,1.,-g.y)); vec3 vd=(cameraPosition-vW)/d;
            float F=.02+.98*pow(1.-clamp(dot(n,vd),0.,1.),5.);
            vec3 r=reflect(-vd,n); r.y=abs(r.y);
            vec3 sky=skyGrad(r);
            float ds=max(dot(r,uSunDir),0.), dm=max(dot(r,uMoonDir),0.), cl=1.-uSky.z*.8;
            vec3 spec=uSunDisc*(pow(ds,260.)*2.4+pow(ds,28.)*.12)*uSky.x*cl+uMoonCol*(pow(dm,300.)*1.2+pow(dm,30.)*.06)*uSky.y*uSky2.z*cl;
            float amp=uAmp*(1.+uGust*.5), wind=smoothstep(.45,2.,uAmp);
            float hn=h/max(amp*1.1,.02), nz=fbm(vW.xz*.7+vec2(uTime*.25,-uTime*.18),3);
            float foam=smoothstep(.78-wind*.22,1.05,hn+(nz-.5)*.6)*wind*(1.-smoothstep(150.,900.,d));
            float ba=(.1+.3*wind)*(1.-F); vec3 body=uWaterCol*clamp(.5+.5*dot(uLit,vec3(.33)),0.,1.);   // a little body colour, more in a churned sea
            vec3 col=sky*F+spec+foam*uLit*.9+body*ba;
            float a=clamp(F+max(spec.r,max(spec.g,spec.b))+foam*.85+ba,0.,1.);
            col/=max(a,.001);
            float hz=1.-exp(-pow(d*uHazeD,2.)); col=mix(col,uHazeCol,hz); a=mix(a,1.,hz);
            gl_FragColor=vec4(col,a);
          }
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = -10; scene.add(this.mesh);   // first among the transparent objects
    this.ring = new THREE.Mesh(ring, this.mat); this.ring.frustumCulled = false; this.ring.renderOrder = -10; scene.add(this.ring);
  }
  follow(cam) {
    const x = Math.round(cam.x / SURF_CELL) * SURF_CELL, z = Math.round(cam.z / SURF_CELL) * SURF_CELL;
    this.mesh.position.set(x, 0, z); this.ring.position.set(x, 0, z);
  }
}
