// Test the packed artifact, including type resolution, outside the monorepo.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const metadata = JSON.parse(await readFile(join(root, 'packages/sdk-node/package.json'), 'utf8'));
assert.match(metadata.version, /^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?$/);
if (process.env.EXPECTED_VERSION) assert.equal(metadata.version, process.env.EXPECTED_VERSION, 'Release version mismatch');
if (process.argv.includes('--publish-check')) {
  assert.ok(metadata.license && metadata.license !== 'UNLICENSED', 'Choose an SDK license before public publication');
  assert.ok(metadata.repository?.url, 'Repository metadata is required');
}
const output = join(root, 'dist/releases/npm');
await mkdir(output, { recursive: true });
function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 120000 });
  if (result.error || result.status !== 0) throw new Error(`${command} package verification failed\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
const packed = JSON.parse(run('npm', ['pack', '--workspace', '@neksora/sdk-node', '--pack-destination', output, '--json']))[0];
assert.equal(packed.name,'@neksora/sdk-node');
assert.equal(packed.version,metadata.version);
assert.ok(packed.files.some((file) => file.path === 'LICENSE'), 'License must be included in the npm archive');
assert.ok(packed.files.some((file) => file.path === 'dist/esm/index.d.ts'));
assert.ok(packed.files.some((file) => file.path === 'dist/cjs/package.json'));
for (const file of packed.files) {
  assert.ok(!/(^|\/)(\.env[^/]*|node_modules|test|src)(\/|$)/.test(file.path), `Unexpected packed path: ${file.path}`);
  assert.ok(file.path.startsWith('dist/') || ['package.json','README.md','LICENSE'].includes(file.path));
}
const scratch = await mkdtemp(join(tmpdir(), 'neksora-node-consumer-'));
try {
  await writeFile(join(scratch, 'package.json'), '{"name":"neksora-sdk-consumer-smoke","version":"1.0.0","private":true}\n');
  run('npm', ['install', resolve(output, packed.filename), '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false'], scratch);
  assert.equal(await readFile(join(scratch, 'node_modules/@neksora/sdk-node/LICENSE'), 'utf8'),
    await readFile(join(root, 'packages/sdk-node/LICENSE'), 'utf8'), 'Installed license differs from source');
  const configuration = `{writeKey:'sk_'+ 'a'.repeat(64),endpoint:'https://events.example/v1/server/batch'}`;
  await writeFile(join(scratch, 'consumer.mjs'), `import {createAnalytics} from '@neksora/sdk-node'; await createAnalytics(${configuration}).shutdown();`);
  await writeFile(join(scratch, 'consumer.cjs'), `const {createAnalytics}=require('@neksora/sdk-node'); createAnalytics(${configuration}).shutdown().catch(()=>process.exitCode=1);`);
  run(process.execPath, ['consumer.mjs'], scratch); run(process.execPath, ['consumer.cjs'], scratch);
  const sample = `const client=createAnalytics(${configuration});\nclient.track({userId:'one',event:'paid',properties:{value:12}});\nclient.track({mode:'anonymous',event:'aggregate'});\n// @ts-expect-error identified events require identity\nclient.track({event:'missing_identity'});\n// @ts-expect-error anonymous events cannot carry a user\nclient.track({mode:'anonymous',userId:'one',event:'bad'});\n// @ts-expect-error visitor IP is transient, not context\nclient.track({userId:'one',event:'bad',context:{ip:'8.8.8.8'}});\nvoid client.shutdown();\n`;
  await writeFile(join(scratch, 'consumer.mts'), `import {createAnalytics} from '@neksora/sdk-node';\n${sample}`);
  await writeFile(join(scratch, 'consumer.cts'), `import sdk = require('@neksora/sdk-node');\nconst {createAnalytics}=sdk;\n${sample}`);
  await writeFile(join(scratch, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, noEmit: true, lib: ['ES2022'], types: [] }, files: ['consumer.mts','consumer.cts'] }));
  run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', join(scratch, 'tsconfig.json')], scratch);
  console.log(`Verified packed Node SDK ${metadata.version}: JavaScript ESM/CommonJS, TypeScript NodeNext consumers, negative type tests and package contents.`);
  console.log(`Artifact: dist/releases/npm/${packed.filename}`);
} finally { await rm(scratch, { recursive: true, force: true }); }
