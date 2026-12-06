// Shared material factory with shader patches: atmospheric height fog with sun
// in-scattering, wind sway for vegetation, and dithered fade of occluders
// between the camera and the rider.
import * as THREE from 'three';

export const G = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.5).normalize() },
  uFogColor: { value: new THREE.Color(0xc9d4d8) },
  uFogSunColor: { value: new THREE.Color(0xffc98f) },
  uFogDensity: { value: 0.004 },
  uFogFalloff: { value: 0.012 },
  uFogBase: { value: 0 },
  uWind: { value: 1 },
  uCamPos: { value: new THREE.Vector3() },
  uFocusPos: { value: new THREE.Vector3() },
  uFadeRadius: { value: 2.6 },
};

const cache = new Map();

const VERT_HEAD = /* glsl */ `
uniform float uTime;
uniform float uWind;
varying vec3 vWPos;
`;
const FRAG_HEAD = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform vec3 uFogSunColor;
uniform float uFogDensity;
uniform float uFogFalloff;
uniform float uFogBase;
uniform vec3 uCamPos;
uniform vec3 uFocusPos;
uniform float uFadeRadius;
varying vec3 vWPos;
float bayer4(vec2 p){
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
vec3 applyAtmosphere(vec3 col, vec3 wpos){
  vec3 V = wpos - cameraPosition;
  float dist = length(V);
  vec3 dir = V / max(dist, 1e-3);
  float fh = uFogDensity * exp(-uFogFalloff * (cameraPosition.y - uFogBase));
  float k = uFogFalloff * dir.y * dist;
  float fogInt = abs(k) > 1e-4 ? fh * dist * (1.0 - exp(-k)) / k : fh * dist;
  float fogAmt = 1.0 - exp(-max(fogInt, 0.0));
  float sunAmt = pow(max(dot(dir, uSunDir), 0.0), 5.0);
  vec3 fogCol = mix(uFogColor, uFogSunColor, sunAmt * 0.85);
  return mix(col, fogCol, clamp(fogAmt, 0.0, 1.0));
}
`;

function windCode(kind) {
  if (kind === 'tree') {
    return /* glsl */ `
    {
      vec3 wo = vec3(0.0);
      #ifdef USE_INSTANCING
        wo = instanceMatrix[3].xyz;
      #endif
      wo = (modelMatrix * vec4(wo, 1.0)).xyz;
      float h = max(position.y, 0.0);
      float ph = uTime * 1.3 + dot(wo.xz, vec2(0.11, 0.07));
      float s = (sin(ph) * 0.65 + sin(ph * 2.7 + 1.3) * 0.22) * uWind * 0.0035 * h * h;
      float f = sin(uTime * 7.0 + dot(position, vec3(3.1, 2.3, 4.7))) * uWind * 0.012 * smoothstep(1.5, 6.0, h);
      transformed.x += s + f;
      transformed.z += s * 0.55 - f * 0.6;
    }`;
  }
  if (kind === 'grass') {
    return /* glsl */ `
    {
      vec3 wo = vec3(0.0);
      #ifdef USE_INSTANCING
        wo = instanceMatrix[3].xyz;
      #endif
      wo = (modelMatrix * vec4(wo, 1.0)).xyz;
      float h = max(position.y, 0.0);
      float ph = uTime * 2.2 + dot(wo.xz, vec2(0.21, 0.13)) + position.x * 2.0;
      float s = (sin(ph) * 0.7 + sin(ph * 2.3 + 0.7) * 0.3) * uWind * 0.18 * h * h;
      transformed.x += s;
      transformed.z += s * 0.6;
    }`;
  }
  if (kind === 'flag') {
    return /* glsl */ `
    {
      float u = max(position.x, 0.0);
      float w = sin(uTime * 7.0 - u * 6.0) * 0.08 * u + sin(uTime * 11.0 - u * 9.0) * 0.03 * u;
      transformed.z += w * uWind;
      transformed.y += sin(uTime * 5.0 - u * 4.0) * 0.02 * u;
    }`;
  }
  if (kind === 'bush') {
    return /* glsl */ `
    {
      vec3 wo = vec3(0.0);
      #ifdef USE_INSTANCING
        wo = instanceMatrix[3].xyz;
      #endif
      wo = (modelMatrix * vec4(wo, 1.0)).xyz;
      float h = max(position.y, 0.0);
      float ph = uTime * 1.9 + dot(wo.xz, vec2(0.17, 0.11));
      float s = sin(ph + position.x) * uWind * 0.03 * h;
      transformed.x += s;
      transformed.z += s * 0.5;
    }`;
  }
  return '';
}

export function patchShader(mat, opts = {}) {
  const { wind = null, fade = false, fog = true } = opts;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, G);
    shader.vertexShader = VERT_HEAD + shader.vertexShader;
    if (wind) {
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + windCode(wind));
    }
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      {
        vec4 fwp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fwp = instanceMatrix * fwp;
        #endif
        vWPos = (modelMatrix * fwp).xyz;
      }`
    );
    shader.fragmentShader = FRAG_HEAD + shader.fragmentShader;
    if (fade) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        {
          vec3 ab = uFocusPos - uCamPos;
          float L = length(ab);
          vec3 dir = ab / max(L, 1e-3);
          vec3 ap = vWPos - uCamPos;
          float t = dot(ap, dir);
          if (t > 0.3 && t < L - 0.6) {
            float d = length(ap - dir * t);
            float r = uFadeRadius * (0.55 + 0.45 * clamp((L - t) / 6.0, 0.0, 1.0));
            if (d < r) {
              float kf = smoothstep(r, r * 0.45, d);
              if (bayer4(gl_FragCoord.xy) < kf * 0.9) discard;
            }
          }
        }`
      );
    }
    if (fog) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <fog_fragment>',
        'gl_FragColor.rgb = applyAtmosphere(gl_FragColor.rgb, vWPos);'
      );
    }
  };
  mat.customProgramCacheKey = () => `p_${wind}_${fade}_${fog}`;
  return mat;
}

/**
 * Standard faceted material with vertex colors.
 */
export function stdMat(o = {}) {
  const key = JSON.stringify(o);
  if (cache.has(key)) return cache.get(key);
  const m = new THREE.MeshStandardMaterial({
    color: o.color ?? 0xffffff,
    roughness: o.rough ?? 0.92,
    metalness: o.metal ?? 0.0,
    vertexColors: o.vc ?? true,
    flatShading: o.flat ?? true,
    side: o.side ?? THREE.FrontSide,
    transparent: !!o.transparent,
    opacity: o.opacity ?? 1,
    depthWrite: o.depthWrite ?? true,
    envMapIntensity: o.env ?? 1.0,
  });
  if (o.emissive) {
    m.emissive = new THREE.Color(o.emissive);
    m.emissiveIntensity = o.emissiveIntensity ?? 1;
  }
  if (o.polyOffset) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = o.polyOffset;
    m.polygonOffsetUnits = o.polyOffset;
  }
  patchShader(m, { wind: o.wind || null, fade: !!o.fade, fog: o.fog ?? true });
  m.userData.shared = true;
  cache.set(key, m);
  return m;
}

// Material for shadow/depth passes of wind-animated meshes so shadows sway too.
export function windDepthMat(kind) {
  const key = 'depth_' + kind;
  if (cache.has(key)) return cache.get(key);
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, G);
    shader.vertexShader = 'uniform float uTime;\nuniform float uWind;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + windCode(kind));
  };
  m.customProgramCacheKey = () => 'wd_' + kind;
  cache.set(key, m);
  return m;
}
