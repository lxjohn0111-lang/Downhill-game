// Build for hosting as a Claude artifact: three.js comes from jsDelivr (an
// allowed CDN) through an import map, and the CrazyGames SDK script, which
// that host blocks, is left out (the game runs standalone without it).
import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config.js';

const THREE = 'https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js';

export default mergeConfig(base, defineConfig({
  build: { outDir: 'dist-artifact', emptyOutDir: true, rollupOptions: { external: ['three'] } },
  plugins: [{
    name: 'artifact-html',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html
        .replace(/\s*<script src="https:\/\/sdk\.crazygames\.com[^"]*"><\/script>/, '')
        .replace('<head>', `<head>\n  <script type="importmap">{ "imports": { "three": "${THREE}" } }</script>`),
    },
  }],
}));
