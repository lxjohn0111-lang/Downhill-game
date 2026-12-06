// Custom post-processing: HDR scene -> bloom chain + depth-of-field (tilt-shift
// miniature focus on the rider) -> filmic tonemap, color grade, vignette, grain.
import * as THREE from 'three';

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

function fsMat(frag, uniforms) {
  return new THREE.ShaderMaterial({
    vertexShader: FS_VERT,
    fragmentShader: frag,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });
}

const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform vec2 texel;
uniform float threshold;
varying vec2 vUv;
void main(){
  vec3 c = vec3(0.0);
  c += texture2D(tColor, vUv + texel * vec2(-1.0, -1.0)).rgb;
  c += texture2D(tColor, vUv + texel * vec2( 1.0, -1.0)).rgb;
  c += texture2D(tColor, vUv + texel * vec2(-1.0,  1.0)).rgb;
  c += texture2D(tColor, vUv + texel * vec2( 1.0,  1.0)).rgb;
  c *= 0.25;
  c = min(c, vec3(40.0));
  float l = max(max(c.r, c.g), c.b);
  float k = max(l - threshold, 0.0) / max(l, 1e-4);
  gl_FragColor = vec4(c * k, 1.0);
}`;

// Dual-filter (Kawase) down/up sampling.
const DOWN_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 texel;
varying vec2 vUv;
void main(){
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += texture2D(tSrc, vUv - texel).rgb;
  s += texture2D(tSrc, vUv + texel).rgb;
  s += texture2D(tSrc, vUv + vec2(texel.x, -texel.y)).rgb;
  s += texture2D(tSrc, vUv - vec2(texel.x, -texel.y)).rgb;
  gl_FragColor = vec4(s / 8.0, 1.0);
}`;
const UP_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform sampler2D tPrev;
uniform vec2 texel;
uniform float mixPrev;
varying vec2 vUv;
void main(){
  vec3 s = vec3(0.0);
  s += texture2D(tSrc, vUv + vec2(-texel.x * 2.0, 0.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(-texel.x, texel.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(0.0, texel.y * 2.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(texel.x, texel.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(texel.x * 2.0, 0.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(texel.x, -texel.y)).rgb * 2.0;
  s += texture2D(tSrc, vUv + vec2(0.0, -texel.y * 2.0)).rgb;
  s += texture2D(tSrc, vUv + vec2(-texel.x, -texel.y)).rgb * 2.0;
  s /= 12.0;
  gl_FragColor = vec4(s + texture2D(tPrev, vUv).rgb * mixPrev, 1.0);
}`;

// Half-res blur for DOF, CoC-weighted to limit bleeding of sharp foreground.
const COC_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 texel;
uniform float cameraNear;
uniform float cameraFar;
uniform float focusDist;
uniform float focusRange;
uniform float dofStrength;
varying vec2 vUv;
float linDepth(float d){
  float z = d * 2.0 - 1.0;
  return (2.0 * cameraNear * cameraFar) / (cameraFar + cameraNear - z * (cameraFar - cameraNear));
}
void main(){
  vec3 c = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i == 1 || i == 3 ? 1.0 : -1.0, i >= 2 ? 1.0 : -1.0) * texel * 0.5;
    c += texture2D(tColor, vUv + o).rgb;
  }
  c *= 0.25;
  float d = linDepth(texture2D(tDepth, vUv).r);
  float diff = d - focusDist;
  float coc = diff > 0.0 ? smoothstep(focusRange, focusRange * 4.5 + 30.0, diff) : smoothstep(focusRange * 0.4, focusRange * 1.4, -diff);
  coc = clamp(coc * dofStrength, 0.0, 1.0);
  gl_FragColor = vec4(min(c, vec3(30.0)), coc);
}`;
const BLUR_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 dir;
varying vec2 vUv;
void main(){
  vec4 center = texture2D(tSrc, vUv);
  vec3 acc = center.rgb * 0.2270270;
  float wsum = 0.2270270;
  float coc = center.a;
  const int N = 4;
  float offs[4]; offs[0]=1.3846; offs[1]=3.2308; offs[2]=5.1; offs[3]=7.0;
  float wts[4]; wts[0]=0.3162162; wts[1]=0.0702703; wts[2]=0.03; wts[3]=0.012;
  for (int i = 0; i < N; i++) {
    vec2 o = dir * offs[i] * (0.6 + coc * 1.6);
    vec4 a = texture2D(tSrc, vUv + o);
    vec4 b = texture2D(tSrc, vUv - o);
    float wa = wts[i] * (0.15 + a.a);
    float wb = wts[i] * (0.15 + b.a);
    acc += a.rgb * wa + b.rgb * wb;
    wsum += wa + wb;
    coc = max(coc, max(a.a, b.a) * 0.6);
  }
  gl_FragColor = vec4(acc / wsum, max(center.a, coc * 0.8));
}`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tBlur;
uniform sampler2D tBloom;
uniform vec2 resolution;
uniform float cameraNear;
uniform float cameraFar;
uniform float focusDist;
uniform float focusRange;
uniform float dofStrength;
uniform float exposure;
uniform float bloomStrength;
uniform vec3 lift;
uniform vec3 gammaC;
uniform vec3 gain;
uniform float saturation;
uniform float contrast;
uniform float vignette;
uniform float grain;
uniform float time;
uniform float fade;
uniform vec3 fadeColor;
uniform float flash;
uniform float desat;
uniform float aberration;
varying vec2 vUv;
float linDepth(float d){
  float z = d * 2.0 - 1.0;
  return (2.0 * cameraNear * cameraFar) / (cameraFar + cameraNear - z * (cameraFar - cameraNear));
}
// ACES fitted (Stephen Hill)
vec3 RRTAndODTFit(vec3 v){
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 aces(vec3 c){
  const mat3 i = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 o = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = i * c;
  c = RRTAndODTFit(c);
  c = o * c;
  return clamp(c, 0.0, 1.0);
}
vec3 toSRGB(vec3 c){
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  vec2 uv = vUv;
  vec2 cdir = uv - 0.5;
  float r2 = dot(cdir, cdir);
  vec3 sharp;
  if (aberration > 0.0) {
    vec2 off = cdir * r2 * aberration;
    sharp.r = texture2D(tColor, uv + off).r;
    sharp.g = texture2D(tColor, uv).g;
    sharp.b = texture2D(tColor, uv - off).b;
  } else {
    sharp = texture2D(tColor, uv).rgb;
  }
  float d = linDepth(texture2D(tDepth, uv).r);
  float diff = d - focusDist;
  float coc = diff > 0.0 ? smoothstep(focusRange, focusRange * 4.5 + 30.0, diff) : smoothstep(focusRange * 0.4, focusRange * 1.4, -diff);
  coc = clamp(coc * dofStrength, 0.0, 1.0);
  vec4 bl = texture2D(tBlur, uv);
  coc = max(coc, bl.a * 0.5 * step(0.0, -diff + focusRange * 3.0) * 0.0);
  vec3 col = mix(sharp, bl.rgb, coc);
  col += texture2D(tBloom, uv).rgb * bloomStrength;
  col *= exposure;
  col = aces(col);
  // color grade (lift / gamma / gain)
  col = clamp(col * gain + lift * (1.0 - col), 0.0, 1.0);
  col = pow(col, 1.0 / gammaC);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, saturation * (1.0 - desat));
  col = (col - 0.5) * contrast + 0.5;
  // vignette
  float v = smoothstep(0.85, 0.2, length(cdir * vec2(1.0, 0.85)));
  col *= mix(1.0 - vignette, 1.0, v);
  col = clamp(col, 0.0, 1.0);
  col = toSRGB(col);
  // film grain + dither
  float n = hash(uv * resolution + fract(time) * 100.0) - 0.5;
  col += n * grain + (hash(uv * resolution * 1.37 + 3.1) - 0.5) / 255.0;
  col = mix(col, vec3(1.0), flash);
  col = mix(col, fadeColor, fade);
  gl_FragColor = vec4(col, 1.0);
}`;

export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.qScene = new THREE.Scene();
    this.qScene.add(this.quad);
    this.qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.samples = 4;
    this.bloomLevels = 5;
    this.enableBloom = true;
    this.enableDOF = true;
    this.params = {
      exposure: 1.0,
      bloomStrength: 0.22,
      bloomThreshold: 1.1,
      focusDist: 12,
      focusRange: 6,
      dofStrength: 1.0,
      lift: new THREE.Vector3(0, 0, 0),
      gamma: new THREE.Vector3(1, 1, 1),
      gain: new THREE.Vector3(1, 1, 1),
      saturation: 1.1,
      contrast: 1.05,
      vignette: 0.32,
      grain: 0.028,
      fade: 0,
      fadeColor: new THREE.Color(0, 0, 0),
      flash: 0,
      desat: 0,
      aberration: 0.012,
    };
    this.brightMat = fsMat(BRIGHT_FRAG, { tColor: { value: null }, texel: { value: new THREE.Vector2() }, threshold: { value: 1 } });
    this.downMat = fsMat(DOWN_FRAG, { tSrc: { value: null }, texel: { value: new THREE.Vector2() } });
    this.upMat = fsMat(UP_FRAG, { tSrc: { value: null }, tPrev: { value: null }, texel: { value: new THREE.Vector2() }, mixPrev: { value: 1 } });
    this.cocMat = fsMat(COC_FRAG, {
      tColor: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2() },
      cameraNear: { value: 0.1 }, cameraFar: { value: 1000 }, focusDist: { value: 10 }, focusRange: { value: 5 }, dofStrength: { value: 1 },
    });
    this.blurMat = fsMat(BLUR_FRAG, { tSrc: { value: null }, dir: { value: new THREE.Vector2() } });
    this.compMat = fsMat(COMPOSITE_FRAG, {
      tColor: { value: null }, tDepth: { value: null }, tBlur: { value: null }, tBloom: { value: null },
      resolution: { value: new THREE.Vector2() }, cameraNear: { value: 0.1 }, cameraFar: { value: 1000 },
      focusDist: { value: 10 }, focusRange: { value: 5 }, dofStrength: { value: 1 },
      exposure: { value: 1 }, bloomStrength: { value: 0.2 },
      lift: { value: new THREE.Vector3() }, gammaC: { value: new THREE.Vector3(1, 1, 1) }, gain: { value: new THREE.Vector3(1, 1, 1) },
      saturation: { value: 1 }, contrast: { value: 1 }, vignette: { value: 0.3 }, grain: { value: 0.03 }, time: { value: 0 },
      fade: { value: 0 }, fadeColor: { value: new THREE.Color() }, flash: { value: 0 }, desat: { value: 0 }, aberration: { value: 0.01 },
    });
    this.blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.blackTex.needsUpdate = true;
    this.targets = null;
  }

  setQuality(q) {
    this.samples = q.msaa;
    this.enableBloom = q.bloom;
    this.enableDOF = q.dof;
    this.bloomLevels = q.bloomLevels || 5;
    if (this.size) this.setSize(this.size.w, this.size.h);
  }

  dispose() {
    if (!this.targets) return;
    this.targets.scene.dispose();
    this.targets.scene.depthTexture?.dispose();
    this.targets.coc.dispose();
    this.targets.blurA.dispose();
    this.targets.blurB.dispose();
    this.targets.bloom.forEach((t) => t.dispose());
    this.targets.bloomUp.forEach((t) => t.dispose());
  }

  setSize(w, h) {
    w = Math.max(2, Math.floor(w));
    h = Math.max(2, Math.floor(h));
    this.size = { w, h };
    this.dispose();
    const hf = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    const depthTexture = new THREE.DepthTexture(w, h);
    depthTexture.type = THREE.UnsignedIntType;
    const scene = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, samples: this.samples, depthBuffer: true, depthTexture,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    const hw = Math.max(2, w >> 1), hh = Math.max(2, h >> 1);
    const coc = new THREE.WebGLRenderTarget(hw, hh, hf);
    const blurA = new THREE.WebGLRenderTarget(hw, hh, hf);
    const blurB = new THREE.WebGLRenderTarget(hw, hh, hf);
    const bloom = [], bloomUp = [];
    let bw = hw, bh = hh;
    for (let i = 0; i < this.bloomLevels; i++) {
      bloom.push(new THREE.WebGLRenderTarget(bw, bh, hf));
      bloomUp.push(new THREE.WebGLRenderTarget(bw, bh, hf));
      bw = Math.max(2, bw >> 1);
      bh = Math.max(2, bh >> 1);
    }
    this.targets = { scene, coc, blurA, blurB, bloom, bloomUp };
  }

  pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.qScene, this.qCam);
  }

  render(scene, camera, time) {
    const r = this.renderer;
    const T = this.targets;
    const p = this.params;
    r.setRenderTarget(T.scene);
    r.render(scene, camera);

    const colorTex = T.scene.texture;
    const depthTex = T.scene.depthTexture;

    // Bloom
    let bloomTex = this.blackTex;
    if (this.enableBloom) {
      this.brightMat.uniforms.tColor.value = colorTex;
      this.brightMat.uniforms.texel.value.set(1 / this.size.w, 1 / this.size.h);
      this.brightMat.uniforms.threshold.value = p.bloomThreshold;
      this.pass(this.brightMat, T.bloom[0]);
      for (let i = 1; i < T.bloom.length; i++) {
        this.downMat.uniforms.tSrc.value = T.bloom[i - 1].texture;
        this.downMat.uniforms.texel.value.set(1 / T.bloom[i - 1].width, 1 / T.bloom[i - 1].height);
        this.pass(this.downMat, T.bloom[i]);
      }
      let prev = T.bloom[T.bloom.length - 1].texture;
      for (let i = T.bloom.length - 2; i >= 0; i--) {
        this.upMat.uniforms.tSrc.value = prev;
        this.upMat.uniforms.tPrev.value = T.bloom[i].texture;
        this.upMat.uniforms.mixPrev.value = 1.0;
        const src = i === T.bloom.length - 2 ? T.bloom[i + 1] : T.bloomUp[i + 1];
        this.upMat.uniforms.texel.value.set(0.5 / src.width, 0.5 / src.height);
        this.pass(this.upMat, T.bloomUp[i]);
        prev = T.bloomUp[i].texture;
      }
      bloomTex = prev;
    }

    // DOF blur
    let blurTex = colorTex;
    const dofOn = this.enableDOF && p.dofStrength > 0.01;
    if (dofOn) {
      const cu = this.cocMat.uniforms;
      cu.tColor.value = colorTex;
      cu.tDepth.value = depthTex;
      cu.texel.value.set(1 / this.size.w, 1 / this.size.h);
      cu.cameraNear.value = camera.near;
      cu.cameraFar.value = camera.far;
      cu.focusDist.value = p.focusDist;
      cu.focusRange.value = p.focusRange;
      cu.dofStrength.value = p.dofStrength;
      this.pass(this.cocMat, T.coc);
      const tx = 1 / T.coc.width, ty = 1 / T.coc.height;
      this.blurMat.uniforms.tSrc.value = T.coc.texture;
      this.blurMat.uniforms.dir.value.set(tx, 0);
      this.pass(this.blurMat, T.blurA);
      this.blurMat.uniforms.tSrc.value = T.blurA.texture;
      this.blurMat.uniforms.dir.value.set(0, ty);
      this.pass(this.blurMat, T.blurB);
      blurTex = T.blurB.texture;
    }

    const u = this.compMat.uniforms;
    u.tColor.value = colorTex;
    u.tDepth.value = depthTex;
    u.tBlur.value = blurTex;
    u.tBloom.value = bloomTex;
    u.resolution.value.set(this.size.w, this.size.h);
    u.cameraNear.value = camera.near;
    u.cameraFar.value = camera.far;
    u.focusDist.value = p.focusDist;
    u.focusRange.value = p.focusRange;
    u.dofStrength.value = dofOn ? p.dofStrength : 0;
    u.exposure.value = p.exposure;
    u.bloomStrength.value = this.enableBloom ? p.bloomStrength : 0;
    u.lift.value.copy(p.lift);
    u.gammaC.value.copy(p.gamma);
    u.gain.value.copy(p.gain);
    u.saturation.value = p.saturation;
    u.contrast.value = p.contrast;
    u.vignette.value = p.vignette;
    u.grain.value = p.grain;
    u.time.value = time;
    u.fade.value = p.fade;
    u.fadeColor.value.copy(p.fadeColor);
    u.flash.value = p.flash;
    u.desat.value = p.desat;
    u.aberration.value = p.aberration;
    this.pass(this.compMat, null);
  }
}
