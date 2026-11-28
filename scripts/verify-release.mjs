import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const targetOS = process.argv[2] ?? 'linux';
const arch = process.argv[3] ?? 'amd64';
assert.ok(['linux', 'darwin'].includes(targetOS) && ['amd64', 'arm64'].includes(arch));
const directory = `dist/releases/${targetOS}-${arch}`;
const manifest = await readFile(join(directory, `SHA256SUMS-${targetOS}-${arch}`), 'utf8');
for (const line of manifest.trim().split('\n')) {
  const [hash, filename] = line.split('  ');
  assert.equal(createHash('sha256').update(await readFile(join(directory, filename))).digest('hex'), hash);
}
const scratch = await mkdtemp(join(tmpdir(), 'neksora-package-check-'));
function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error(`Package verification command failed: ${command}`);
  return result.stdout;
}
try {
  const archives = (await readdir(directory)).filter((file) => file.endsWith('.tar.gz'));
  assert.equal(archives.length, 2);
  for (const file of archives) {
    const service = file.includes('-ingestion-') ? 'ingestion' : 'worker';
    const entries = run('tar', ['-tzf', join(directory, file)]).trim().split('\n');
    assert.ok(entries.includes(`./${service}`) && entries.includes(`./${service}-admin`));
    assert.ok(entries.includes('./.env.example') && entries.includes('./INSTALL.txt'));
    assert.ok(entries.some((entry) => entry.endsWith('.sql')));
    assert.ok(!entries.some((entry) => entry === './.env' || entry.includes('node_modules') || entry.includes('key.pem')));
    if (process.platform === targetOS && (process.arch === arch || (process.arch === 'x64' && arch === 'amd64'))) {
      run('tar', ['-xzf', join(directory, file), '-C', scratch]);
      run(join(scratch, service), ['--help']);
      run(join(scratch, `${service}-admin`), ['--help']);
    }
  }
  console.log('Release archives, checksums, and compatible entry points verified.');
} finally { await rm(scratch, { recursive: true, force: true }); }
