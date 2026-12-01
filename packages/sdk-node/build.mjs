import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
const metadata=JSON.parse(await readFile('package.json','utf8'));
const source=await readFile('src/index.ts','utf8');
if(!source.includes(`version: '${metadata.version}'`))throw new Error('SDK package and wire versions must match');
for (const config of ['tsconfig.json', 'tsconfig.cjs.json']) {
  const result = spawnSync('tsc', ['-p', config], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
await mkdir('dist/cjs', { recursive: true });
await writeFile('dist/cjs/package.json', '{"type":"commonjs"}\n');
