// Flowing creek water: animated ripples, fresnel sky reflection, sun glints,
// foam at banks, atmospheric fog.
import * as THREE from 'three';
import { G } from '../render/materials.js';

const VERT = /* glsl */ `
attribute float lat;
attribute float along;
varying float vLat;
varying float vAlong;
varying vec3 vW;
void main(){
  vLat = lat;
  vAlong = along;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSky;
uniform vec3 uFogColor;
uniform vec3 uFogSunColor;
uniform float uFogDensity;
uniform float uFogFalloff;
uniform float uFogBase;
varying float vLat;
varying float vAlong;
varying vec3 vW;
float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float h(vec2 p){
  float t = uTime;
  return vn(p * vec2(1.2, 0.5) + vec2(0.0, -t * 1.6)) * 0.6 + vn(p * vec2(2.7, 1.1) + vec2(t * 0.2, -t * 2.6)) * 0.3 + vn(p * 5.3 + vec2(0.0, -t * 3.5)) * 0.15;
}
void main(){
  vec2 p = vec2(vLat * 2.0, vAlong * 0.9);
  float e = 0.05;
  float hx = h(p + vec2(e, 0.0)) - h(p - vec2(e, 0.0));
  float hz = h(p + vec2(0.0, e)) - h(p - vec2(0.0, e));
  vec3 n = normalize(vec3(-hx * 1.4, 1.0, -hz * 1.4));
  vec3 V = normalize(cameraPosition - vW);
  float fres = pow(1.0 - max(dot(n, V), 0.0), 4.0) * 0.8 + 0.06;
  float depthK = 1.0 - abs(vLat);
  vec3 base = mix(uShallow, uDeep, smoothstep(0.1, 0.9, depthK));
  vec3 col = mix(base, uSky, fres);
  vec3 R = reflect(-V, n);
  float spec = pow(max(dot(R, uSunDir), 0.0), 140.0);
  col += uSunCol * spec * 6.0;
  float foam = smoothstep(0.62, 1.0, abs(vLat) + (h(p * 2.0) - 0.5) * 0.35);
  foam += smoothstep(0.75, 0.95, h(p * 1.7 + 3.0)) * 0.35;
  col = mix(col, vec3(0.92, 0.95, 0.97), clamp(foam, 0.0, 1.0) * 0.8);
  // atmosphere
  vec3 Vw = vW - cameraPosition;
  float dist = length(Vw);
  vec3 dir = Vw / max(dist, 1e-3);
  float fh = uFogDensity * exp(-uFogFalloff * (cameraPosition.y - uFogBase));
  float k = uFogFalloff * dir.y * dist;
  float fogInt = abs(k) > 1e-4 ? fh * dist * (1.0 - exp(-k)) / k : fh * dist;
  float fogAmt = 1.0 - exp(-max(fogInt, 0.0));
  vec3 fogCol = mix(uFogColor, uFogSunColor, pow(max(dot(dir, uSunDir), 0.0), 5.0) * 0.85);
  col = mix(col, fogCol, clamp(fogAmt, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}`;

export function buildWater(ctx) {
  const { terrain, biome, scene } = ctx;
  const meshes = [];
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime: G.uTime,
      uSunDir: G.uSunDir,
      uSunCol: { value: new THREE.Color(biome.sun.color) },
      uDeep: { value: new THREE.Color(biome.water).multiplyScalar(0.45) },
      uShallow: { value: new THREE.Color(biome.water) },
      uSky: { value: new THREE.Color(biome.sky.zenith).lerp(new THREE.Color(biome.sky.horizon), 0.5) },
      uFogColor: G.uFogColor,
      uFogSunColor: G.uFogSunColor,
      uFogDensity: G.uFogDensity,
      uFogFalloff: G.uFogFalloff,
      uFogBase: G.uFogBase,
    },
  });
  for (const cr of terrain.creeks) {
    const pos = [], lat = [], along = [], idx = [];
    const W = 2.0;
    const L = 5;
    const n = cr.pts.length;
    for (let i = 0; i < n; i++) {
      const [x, z] = cr.pts[i];
      const [x0, z0] = cr.pts[Math.max(0, i - 1)], [x1, z1] = cr.pts[Math.min(n - 1, i + 1)];
      let dx = x1 - x0, dz = z1 - z0;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;
      const rx = -dz, rz = dx;
      for (let l = 0; l < L; l++) {
        const t = (l / (L - 1)) * 2 - 1;
        pos.push(x + rx * t * W, cr.water[i], z + rz * t * W);
        lat.push(t);
        along.push(i);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      for (let l = 0; l < L - 1; l++) {
        const a = i * L + l, b = a + 1, c = a + L, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('lat', new THREE.Float32BufferAttribute(lat, 1));
    geo.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = false;
    scene.add(mesh);
    meshes.push(mesh);
  }
  return meshes;
}
