// Render quality presets. Density settings apply when a trail is (re)built;
// resolution and post-processing settings apply instantly.
export const QUALITY = {
  low: {
    id: 'low', label: 'Low', pixelRatio: 0.75, msaa: 0, bloom: false, bloomLevels: 3, dof: false,
    shadowSize: 1024, shadowExtent: 42, terrainShadows: false,
    vegDensity: 0.45, grassDensity: 0.3, drawDist: 0.62, fogMul: 1.3, particleMul: 0.35,
  },
  medium: {
    id: 'medium', label: 'Medium', pixelRatio: 1.0, msaa: 2, bloom: true, bloomLevels: 4, dof: false,
    shadowSize: 2048, shadowExtent: 52, terrainShadows: false,
    vegDensity: 0.72, grassDensity: 0.6, drawDist: 0.82, fogMul: 1.1, particleMul: 0.65,
  },
  high: {
    id: 'high', label: 'High', pixelRatio: 1.5, msaa: 4, bloom: true, bloomLevels: 5, dof: true,
    shadowSize: 2048, shadowExtent: 60, terrainShadows: true,
    vegDensity: 1.0, grassDensity: 1.0, drawDist: 1.0, fogMul: 1.0, particleMul: 1.0,
  },
  ultra: {
    id: 'ultra', label: 'Ultra', pixelRatio: 2.0, msaa: 4, bloom: true, bloomLevels: 6, dof: true,
    shadowSize: 4096, shadowExtent: 72, terrainShadows: true,
    vegDensity: 1.25, grassDensity: 1.35, drawDist: 1.2, fogMul: 0.92, particleMul: 1.25,
  },
};

export const QUALITY_ORDER = ['low', 'medium', 'high', 'ultra'];

// Pick a starting preset for "auto" from the device.
export function autoPreset() {
  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const small = Math.min(window.screen.width, window.screen.height) < 700;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 8;
  if (touch && small) return cores >= 8 && mem >= 6 ? 'medium' : 'low';
  if (touch) return 'medium';
  if (cores <= 2 || mem <= 2) return 'low';
  if (cores <= 4) return 'medium';
  return 'high';
}
