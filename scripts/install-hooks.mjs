import { chmodSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// CI and source archives do not need local hooks.
if (process.env.CI) process.exit(0);
const root = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
if (git('rev-parse', '--is-inside-work-tree').stdout?.trim() !== 'true') process.exit(0);
const existing = git('config', '--get', 'core.hooksPath').stdout?.trim();
if (existing && existing !== '.githooks') {
  console.error(`Existing core.hooksPath (${existing}) preserved. Integrate .githooks/pre-push into your hooks before pushing.`);
  process.exit(1);
}
chmodSync(new URL('../.githooks/pre-push', import.meta.url), 0o755);
const result = git('config', '--local', 'core.hooksPath', '.githooks');
if (result.status !== 0) {
  console.error(result.stderr || result.error?.message || 'Unable to install Git hooks.');
  process.exit(1);
}
console.log('Installed local pre-push checks. Install Chromium once with: npx playwright install chromium');
