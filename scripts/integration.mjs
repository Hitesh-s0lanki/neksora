import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), 'neksora-ci-'));
const project = `neksora-ci-${process.pid}`;
const env = { ...process.env,
  NEKSORA_CI_CERT_DIR: scratch,
  DATABASE_URL: 'postgresql://neksora_ci:local-ci-only@127.0.0.1:15432/neksora_ci?sslmode=disable',
  DATABASE_URL_UNPOOLED: 'postgresql://neksora_ci:local-ci-only@127.0.0.1:15432/neksora_ci?sslmode=disable',
  INGESTION_ADDR: '127.0.0.1:18081', NATS_URL: 'nats://127.0.0.1:14223', NATS_CREDENTIALS_FILE: '',
  NATS_STREAM: 'NEKSORA_CI_EVENTS', NATS_SUBJECT: 'neksora.ci.events.v1', NATS_REPLICAS: '1', NATS_MAX_BYTES: '16777216',
  CLICKHOUSE_ADDR: 'localhost:19440', CLICKHOUSE_DATABASE: 'neksora_ci', CLICKHOUSE_USER: 'default', CLICKHOUSE_PASSWORD: 'local-ci-only',
  CLICKHOUSE_TLS_CA_FILE: join(scratch, 'cert.pem'), NODE_EXTRA_CA_CERTS: join(scratch, 'cert.pem'),
  WORKER_CONSUMER: 'analytics-ci', WORKER_CONCURRENCY: '2', WORKER_MAX_ATTEMPTS: '3',
  WORKER_PROCESSING_TIMEOUT: '20s', WORKER_ACK_WAIT: '60s', WORKER_RETRY_DELAY: '1s',
  WORKER_DLQ_STREAM: 'NEKSORA_CI_DLQ', WORKER_DLQ_SUBJECT: 'neksora.ci.deadletters.v1', WORKER_DLQ_MAX_BYTES: '16777216',
  SDK_DEMO_MODE: 'live', SDK_DEMO_PORT: '13000', SDK_DEMO_INGESTION_URL: 'http://127.0.0.1:18081/v1/batch',
  SDK_DEMO_CLICKHOUSE_HTTP_URL: 'https://localhost:18443/',
  SDK_LIVE_TEST: '1', SDK_LIVE_ORIGIN: 'http://127.0.0.1:13000', SDK_TEST_LOCAL_TRACKER: '1',
  INGESTION_DATABASE_TEST: '1', WORKER_CLICKHOUSE_TEST: '1', WORKER_LIFECYCLE_TEST: '1',
  WORKER_EXPORT_DIR: join(scratch, 'exports'),
  NEKSORA_TEST_PROJECT_KEY: '', NEKSORA_TEST_PROJECT_ID: '',
  INGESTION_MAX_EVENTS: '100', INGESTION_MAX_BODY_BYTES: '524288', INGESTION_MAX_INFLIGHT: '64', INGESTION_REQUEST_TIMEOUT: '10s',
  INGESTION_GEOIP_DB: '', INGESTION_TRUSTED_PROXY_CIDRS: '',
  SDK_DEMO_PRIVACY_MODE: 'identified', SDK_DEMO_SCRIPT_URL: '/tracker.js',
};
const compose = ['compose', '-p', project, '-f', 'infra/compose/integration.yml'];
const children = [];
const logs = [];
const envFile = join(scratch, 'empty.env');
let dockerStarted = false;
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8', stdio: options.capture ? 'pipe' : 'inherit', timeout: 300_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed (${result.status})`);
  return result.stdout;
}
function admin(service, action, extra = [], capture = false) {
  return run('go', ['-C', `services/${service}`, 'run', './cmd/admin', '--env', envFile, '--action', action, ...extra], { capture });
}
function start(name, command, args) {
  const child = spawn(command, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.on('error', (error) => logs.push(`${name}: ${error.message}`));
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => logs.push(`${name}: ${chunk}`));
  children.push(child);
  return child;
}
async function ready(url, child) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error(`Service exited before readiness: ${url}`);
    try { const response = await fetch(url, { signal: AbortSignal.timeout(1500) }); if (response.ok) return; } catch { /* wait for startup */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Readiness timed out: ${url}`);
}
try {
  await writeFile(envFile, '');
  run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-keyout', join(scratch, 'key.pem'), '-out', join(scratch, 'cert.pem'), '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { capture: true });
  // Only the ephemeral test certificate is shared with the container's UID.
  await chmod(scratch, 0o755);
  await chmod(join(scratch, 'key.pem'), 0o644);
  dockerStarted = true;
  run('docker', [...compose, 'up', '-d', '--wait', '--wait-timeout', '120']);
  admin('ingestion', 'migrate');
  admin('worker', 'migrate');
  admin('ingestion', 'broker-init');
  admin('worker', 'broker-init');
  const provisioned = JSON.parse(admin('ingestion', 'provision', ['--name', 'CI storefront', '--environment', 'test', '--origins', 'http://127.0.0.1:13000', '--allow-identified=true'], true));
  env.NEKSORA_TEST_PROJECT_KEY = provisioned.project_key;
  env.NEKSORA_TEST_PROJECT_ID = provisioned.project_id;
  env.NEKSORA_TEST_ORGANIZATION_ID = provisioned.organization_id;
  env.NEKSORA_INTEGRATION_ENV_FILE = envFile;
  run('go', ['-C', 'services/ingestion', 'test', '-race', './internal/collection', '-run', 'TestPostgresIntegration', '-count=1', '-v']);
  run('go', ['-C', 'services/worker', 'test', '-race', './internal/storage', './internal/queue', './internal/lifecycle', '-run', 'TestClickHouseIntegration|TestAnalyticsDimensionsIntegration|TestBrokerClickHouseIntegration|TestLifecycleIntegration|TestCustomerIdentityIntegration', '-count=1', '-v']);
  const ingestionBinary = join(scratch, 'ingestion');
  const workerBinary = join(scratch, 'worker');
  run('go', ['-C', 'services/ingestion', 'build', '-o', ingestionBinary, './cmd/server']);
  run('go', ['-C', 'services/worker', 'build', '-o', workerBinary, './cmd/worker']);
  const ingestion = start('ingestion', ingestionBinary, ['--env', envFile]);
  start('worker', workerBinary, ['--env', envFile]);
  await ready('http://127.0.0.1:18081/readyz', ingestion);
  const demo = start('storefront', process.execPath, ['examples/website-tracking/server.mjs']);
  await ready('http://127.0.0.1:13000/', demo);
  run(process.execPath, ['--test', 'packages/sdk-web/test-browser/live-pipeline.test.mjs']);
  run(process.execPath, ['scripts/test-lifecycle-pipeline.mjs']);
  run(process.execPath, ['scripts/test-node-pipeline.mjs']);
  console.log('Isolated PostgreSQL + verified-TLS ClickHouse + JetStream + browser pipeline passed.');
} catch (error) {
  await new Promise((resolve) => setImmediate(resolve));
  console.error(logs.join('').slice(-20_000));
  if (dockerStarted) run('docker', [...compose, 'logs', '--tail', '80']);
  throw error;
} finally {
  await Promise.all(children.map((child) => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) { resolve(); return; }
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
    child.kill('SIGTERM');
  })));
  if (dockerStarted) run('docker', [...compose, 'down', '-v', '--remove-orphans']);
  await rm(scratch, { recursive: true, force: true });
}
