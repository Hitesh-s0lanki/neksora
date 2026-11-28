import { build } from 'esbuild';
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

await build({
  absWorkingDir: root,
  entryPoints: ['packages/sdk-web/src/browser.ts'],
  outfile: 'packages/sdk-web/dist/tracker.js',
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  sourcemap: true,
});
const script = await readFile(new URL('../packages/sdk-web/dist/tracker.js', import.meta.url));
console.log(`tracker.js: ${script.length} bytes, ${gzipSync(script).length} bytes gzip`);
