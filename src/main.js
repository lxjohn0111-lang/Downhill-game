// Entry point: renderer, post-processing, SDK init and the main loop.
import * as THREE from 'three';
import { PostFX } from './render/post.js';
import { initSDK } from './core/sdk.js';
import { Game } from './game/game.js';

async function main() {
  const canvas = document.getElementById('c');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, alpha: false });
  } catch (e) {
    document.getElementById('load-text').textContent = 'WebGL is not available on this device';
    return;
  }
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // tone mapping + sRGB in the post composite
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // filtered in r18x; the soft variant was folded into it
  renderer.setClearColor(0x9fb6c8, 1);

  const post = new PostFX(renderer);
  await initSDK();
  const game = new Game(renderer, post);
  window.addEventListener('resize', () => game.resize());
  // keep keyboard focus on the game
  canvas.addEventListener('pointerdown', () => canvas.focus());
  window.addEventListener('contextmenu', (e) => e.preventDefault());

  let last = performance.now();
  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = Math.max(0, (now - last) / 1000);
    last = now;
    try {
      game.frame(dt);
    } catch (e) {
      console.error(e);
    }
  };
  requestAnimationFrame(loop);
  await game.boot();
  if (import.meta.env && import.meta.env.DEV) window.__game = game;
}

main();
