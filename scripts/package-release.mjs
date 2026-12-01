import { spawnSync } from 'node:child_process';
import { readFile, mkdir, mkdtemp, cp, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const version = (await readFile(join(root, 'VERSION'), 'utf8')).trim();
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error('Invalid VERSION');
for (const path of ['package.json', 'packages/sdk-web/package.json']) {
  if (JSON.parse(await readFile(join(root, path), 'utf8')).version !== version) throw new Error(`Version mismatch: ${path}`);
}
for (const path of ['packages/sdk-web/src/index.ts', 'packages/sdk-web/src/types.ts']) {
  if (!(await readFile(join(root, path), 'utf8')).includes(`version: '${version}'`)) throw new Error(`Wire SDK version mismatch: ${path}`);
}
const targetOS = process.argv[2] ?? 'linux';
const targetArch = process.argv[3] ?? 'amd64';
if (!['linux', 'darwin'].includes(targetOS) || !['amd64', 'arm64'].includes(targetArch)) throw new Error('Unsupported release target');
const output = resolve(root, 'dist/releases', `${targetOS}-${targetArch}`);
await mkdir(output, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), 'neksora-release-'));
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8', stdio: 'inherit' });
  if (result.error || result.status !== 0) throw new Error(`${command} failed building release`);
}
try {
  for (const service of ['ingestion', 'worker']) {
    const bundle = join(scratch, `${service}-${targetOS}-${targetArch}`);
    await mkdir(bundle);
    const entry = service === 'ingestion' ? 'server' : 'worker';
    const env = { ...process.env, GOOS: targetOS, GOARCH: targetArch, CGO_ENABLED: '0' };
    for (const [cmd, binary] of [[entry, service], ['admin', `${service}-admin`]]) {
      run('go', ['-C', `services/${service}`, 'build', '-trimpath', '-ldflags=-s -w', '-o', join(bundle, binary), `./cmd/${cmd}`], env);
    }
    await cp(join(root, '.env.example'), join(bundle, '.env.example'));
    await cp(join(root, `services/${service}/README.md`), join(bundle, 'README.md'));
    const database = service === 'ingestion' ? 'postgres' : 'clickhouse';
    await cp(join(root, `databases/${database}/migrations`), join(bundle, `databases/${database}/migrations`), { recursive: true });
    await writeFile(join(bundle, 'VERSION'), version + '\n');
    await writeFile(join(bundle, 'INSTALL.txt'), `neksora ${service} v${version} (${targetOS}/${targetArch})\n\nCopy .env.example to .env and set credentials. From this extracted directory:\n./${service}-admin --env .env --action migrate --migrations databases/${database}/migrations\n./${service}-admin --env .env --action broker-init\n./${service} --env .env\n\nStart ingestion broker-init before worker broker-init. See README.md for guarantees and remaining production work. Never use the example placeholders as real credentials.\n`);
    run('tar', ['-czf', join(output, `neksora-${service}-v${version}-${targetOS}-${targetArch}.tar.gz`), '-C', bundle, '.']);
  }
  if (targetOS === 'linux' && targetArch === 'amd64') {
    for (const sdk of ['@neksora/sdk-web','@neksora/sdk-node']) run('npm', ['pack', '--workspace', sdk, '--pack-destination', output]);
  }
  const hashes = [];
  for (const file of (await readdir(output)).sort()) {
    if (!/\.(tar\.gz|tgz)$/.test(file)) continue;
    hashes.push(`${createHash('sha256').update(await readFile(join(output, file))).digest('hex')}  ${file}`);
  }
  await writeFile(join(output, `SHA256SUMS-${targetOS}-${targetArch}`), hashes.join('\n') + '\n');
  console.log(`Release packages created: ${output}`);
} finally { await rm(scratch, { recursive: true, force: true }); }
