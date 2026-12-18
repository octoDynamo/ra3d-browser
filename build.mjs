// Bundles src/ into dist/, the folder the browser loads as an extension.
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
await mkdir('dist');
await build({
  entryPoints: { background: 'src/background/index.js', canvas: 'src/canvas/main.js' },
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  target: 'firefox142',
  legalComments: 'none',
});
await Promise.all([
  cp('manifest.json', 'dist/manifest.json'),
  cp('src/canvas/canvas.html', 'dist/canvas.html'),
  cp('src/canvas/canvas.css', 'dist/canvas.css'),
  cp('src/canvas/map.svg', 'dist/map.svg'),
  cp('browser/icon.svg', 'dist/icon.svg'),
]);
