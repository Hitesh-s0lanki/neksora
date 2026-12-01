// Isolated CLI + actual SDK/HTTP/worker lifecycle regression. No cloud deletion.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { AnalyticsClient } from '../packages/sdk-web/dist/index.js';

const database = new URL(process.env.DATABASE_URL);
assert.equal(database.hostname, '127.0.0.1');
assert.equal(database.port, '15432');
assert.equal(database.pathname, '/neksora_ci');
const organization = process.env.NEKSORA_TEST_ORGANIZATION_ID;
const project = process.env.NEKSORA_TEST_PROJECT_ID;
assert.ok(organization && project);
const origin = process.env.SDK_LIVE_ORIGIN;
const visit = '/demo/visit-' + crypto.randomUUID();
const subject = 'lifecycle-fixture-' + crypto.randomUUID();
function admin(action, args = [], json = false) {
  const result = spawnSync('go', ['-C', 'services/worker', 'run', './cmd/admin', '--env', process.env.NEKSORA_INTEGRATION_ENV_FILE,
    '--action', action, ...args], { env: process.env, encoding: 'utf8', timeout: 120_000 });
  assert.equal(result.status, 0, `${action} failed: ${result.stderr}`);
  return json ? JSON.parse(result.stdout) : result.stdout;
}
async function events() { const response = await fetch(origin + '/events?visit=' + encodeURIComponent(visit)); assert.equal(response.status, 200); return response.json(); }
async function waitFor(predicate) {
  for (let i = 0; i < 40; i++) { if (await predicate()) return; await new Promise((resolve) => setTimeout(resolve, 250)); }
  throw new Error('Lifecycle state did not converge');
}
async function finish(id) {
  await waitFor(async () => { admin('jobs-run', ['--limit', '10']); return admin('jobs', [], true).some((job) => job.id === id && job.state === 'complete'); });
}
const dom = new JSDOM('', { url: origin + visit });
const responses = [];
let original;
dom.window.fetch = async (url, options) => {
  original ??= JSON.parse(options.body);
  const response = await fetch(url, { ...options, headers: { ...options.headers, Origin: origin } });
  responses.push(await response.clone().json());
  return response;
};
const client = new AnalyticsClient({ projectKey: process.env.NEKSORA_TEST_PROJECT_KEY, endpoint: process.env.SDK_DEMO_INGESTION_URL,
  mode: 'identified', collectDeviceInfo: true, autoPageviews: false, engagementTracking: false, enhancedMeasurement: false,
  batchSize: 100, flushIntervalMs: 60_000 }, dom.window);
try {
  client.track('lifecycle_prelogin');
  client.identify(subject);
  client.track('lifecycle_identified');
  await client.flush();
  await waitFor(async () => (await events()).length === original.events.length);
  const scope = ['--organization', organization, '--project', project, '--environment', 'test', '--subject-kind', 'user', '--subject', subject];
  const exported = admin('data-export', scope, true); await finish(exported.job_id);
  const completed = admin('jobs', [], true).find((job) => job.id === exported.job_id);
  assert.ok((await stat(join(process.env.WORKER_EXPORT_DIR, completed.artifact))).isFile());
  const deleted = admin('data-delete', scope, true); await finish(deleted.job_id);
  await waitFor(async () => (await events()).length === 0);
  await assert.rejects(stat(join(process.env.WORKER_EXPORT_DIR, completed.artifact)), { code: 'ENOENT' });
  client.track('lifecycle_after_delete'); await client.flush();
  assert.equal(responses.at(-1).accepted, 0);
  assert.equal(responses.at(-1).suppressed, 1);
  const retry = await fetch(process.env.SDK_DEMO_INGESTION_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(original) });
  assert.equal(retry.status, 202);
  const suppression = await retry.json(); assert.equal(suppression.accepted, 0); assert.equal(suppression.suppressed, original.events.length);
  assert.equal((await events()).length, 0);
  admin('cleanup');
  console.log('SDK/HTTP lifecycle passed: export, durable deletion, pre-login alias suppression, retry rejection, export invalidation and processed-source cleanup.');
} finally { client.destroy(); dom.window.close(); }
