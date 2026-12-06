// Stylized physically-inspired sky dome: graded atmosphere, sun disc + halo,
// warm horizon band and soft painterly clouds lit from the sun side.
import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const FRAG = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunColor;
uniform vec3 uSunGlow;
uniform vec3 uCloud;
uniform vec3 uCloudShade;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uCover;
uniform float uSunDisc;
varying vec3 vDir;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 6; i++) { s += a * vnoise(p); p = r * p * 2.03 + 3.7; a *= 0.5; }
  return s;
}
void main(){
  vec3 d = normalize(vDir);
  float y = d.y;
  float t = pow(clamp(y, 0.0, 1.0), 0.42);
  vec3 col = mix(uHorizon, uZenith, t);
  col = mix(col, uGround, smoothstep(0.0, -0.2, y));
  float sd = max(dot(d, uSunDir), 0.0);
  vec2 hd = normalize(d.xz + 1e-5), hs = normalize(uSunDir.xz + 1e-5);
  float az = max(dot(hd, hs), 0.0);
  // warm band hugging the horizon towards the sun
  col += uSunGlow * exp(-abs(y) * 7.0) * pow(az, 2.5) * 0.55;
  // halo + disc
  col += uSunGlow * (pow(sd, 5.0) * 0.35 + pow(sd, 48.0) * 0.9);
  col += uSunColor * smoothstep(0.99935, 0.99965, sd) * uSunDisc;
  // clouds
  if (y > -0.02) {
    float yy = max(y, 0.0);
    vec2 uv = d.xz / (yy + 0.11) * 0.9 + vec2(uTime * 0.0035, uTime * 0.0012);
    float n = fbm(uv * 1.1);
    float big = fbm(uv * 0.35 + 9.1);
    float dens = n * 0.65 + big * 0.55;
    float th = 1.0 - uCover;
    float cov = smoothstep(th, th + 0.22, dens);
    vec2 so = hs * 0.09;
    float n2 = fbm((uv + so) * 1.1) * 0.65 + fbm((uv + so) * 0.35 + 9.1) * 0.55;
    float lit = clamp(0.5 + (dens - n2) * 3.5, 0.0, 1.0);
    vec3 cc = mix(uCloudShade, uCloud, lit);
    cc += uSunGlow * pow(sd, 6.0) * 1.2 * (1.0 - cov * 0.6);
    // edges catch the light (silver lining)
    float edge = cov * (1.0 - cov) * 4.0;
    cc += uSunGlow * edge * pow(sd, 3.0) * 0.8;
    cc = mix(cc, col, 0.18);
    float fade = smoothstep(-0.02, 0.22, y);
    col = mix(col, cc, cov * fade * 0.96);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

export class Sky {
  constructor(biome) {
    const s = biome.sky;
    this.uniforms = {
      uZenith: { value: new THREE.Color(s.zenith) },
      uHorizon: { value: new THREE.Color(s.horizon) },
      uGround: { value: new THREE.Color(s.ground) },
      uSunColor: { value: new THREE.Color(biome.sun.color).multiplyScalar(1.0) },
      uSunGlow: { value: new THREE.Color(s.sunGlow) },
      uCloud: { value: new THREE.Color(s.cloud) },
      uCloudShade: { value: new THREE.Color(s.cloudShade) },
      uSunDir: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uCover: { value: s.cloudCover },
      uSunDisc: { value: 40 },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.name = 'sky';
  }

  setSun(dir) {
    this.uniforms.uSunDir.value.copy(dir);
  }

  update(camera, time) {
    this.mesh.position.copy(camera.position);
    this.uniforms.uTime.value = time;
  }

  // Bake an environment map from the sky for image-based ambient + reflections.
  buildEnv(renderer) {
    const scene = new THREE.Scene();
    const m = this.mesh.clone();
    m.material = this.mesh.material.clone();
    m.material.uniforms = THREE.UniformsUtils.clone(this.uniforms);
    m.material.uniforms.uSunDisc.value = 2.0;
    m.material.uniforms.uSunDir.value.copy(this.uniforms.uSunDir.value);
    m.position.set(0, 0, 0);
    scene.add(m);
    // ground bounce hemisphere
    const pm = new THREE.PMREMGenerator(renderer);
    const rt = pm.fromScene(scene, 0.02, 0.1, 200);
    pm.dispose();
    m.geometry.dispose();
    m.material.dispose();
    return rt.texture;
  }
}
