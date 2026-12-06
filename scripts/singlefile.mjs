// Inline the Vite build (JS and CSS) into one self-contained index.html for
// CrazyGames, which takes a zip holding just that file. The CrazyGames SDK
// <script> stays external: the platform serves it.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'dist', out = process.argv[2] || 'dist-single';
let html = readFileSync(join(dist, 'index.html'), 'utf8');
const used = new Set();

// (a function replacement is inserted literally, so "$&" in the code is safe)
html = html.replace(/<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"><\/script>/g, (_, f) => {
  used.add(f);
  // a literal "</script" inside the code would end the tag early
  const js = readFileSync(join(dist, f), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `<script type="module">\n${js}\n</script>`;
});
html = html.replace(/<link rel="stylesheet" crossorigin href="\.\/(assets\/[^"]+\.css)">/g, (_, f) => {
  used.add(f);
  return `<style>\n${readFileSync(join(dist, f), 'utf8')}\n</style>`;
});

const left = readdirSync(join(dist, 'assets')).map((f) => 'assets/' + f).filter((f) => !used.has(f));
if (left.length || /(src|href)="\.\/assets\//.test(html)) {
  console.error('not inlined:', left, html.match(/(src|href)="\.\/assets\/[^"]*"/g));
  process.exit(1);
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'index.html'), html);
console.log(`${out}/index.html: ${(html.length / 1024).toFixed(0)} KB, inlined ${[...used].join(', ')}`);
