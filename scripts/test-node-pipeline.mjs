// Real Node SDK -> authenticated ingestion -> JetStream -> guarded worker -> ClickHouse.
// Mutating fixtures are restricted to the disposable integration environment.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createAnalytics, DeliveryError } from '../packages/sdk-node/dist/esm/index.js';
const pg = new URL(process.env.DATABASE_URL);
assert.equal(pg.hostname, '127.0.0.1'); assert.equal(pg.port, '15432'); assert.equal(pg.pathname, '/neksora_ci');
const project = process.env.NEKSORA_TEST_PROJECT_ID;
const organization = process.env.NEKSORA_TEST_ORGANIZATION_ID;
const envFile = process.env.NEKSORA_INTEGRATION_ENV_FILE;
function admin(service, action, extra = [], json = false) {
  const result = spawnSync('go', ['-C', `services/${service}`, 'run', './cmd/admin', '--env', envFile, '--action', action, ...extra], { env: process.env, encoding: 'utf8', timeout: 120000 });
  assert.equal(result.status, 0, `${service} ${action} failed: ${result.stderr}`);
  return json ? JSON.parse(result.stdout) : result.stdout;
}
const credential = admin('ingestion', 'server-key-create', ['--project', project, '--environment', 'test', '--name', 'Node SDK integration', '--expires-in', '1h'], true);
const endpoint = new URL('/v1/server/batch', process.env.SDK_DEMO_INGESTION_URL).href;
const client = createAnalytics({ writeKey: credential.write_key, endpoint, batchSize: 100, maxRetries: 0 });
let revoked = false;
const subject = 'node-sdk-fixture-' + crypto.randomUUID();
const emailEventId = crypto.randomUUID();
const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
async function query(sql) {
  const url = new URL(process.env.SDK_DEMO_CLICKHOUSE_HTTP_URL);
  url.searchParams.set('param_project', project);
  url.searchParams.set('param_email_event', emailEventId);
  ids.forEach((id, i) => url.searchParams.set('param_id' + i, id));
  const response = await fetch(url, { method: 'POST', redirect: 'error', headers: { Authorization: 'Basic ' + Buffer.from(`${process.env.CLICKHOUSE_USER}:${process.env.CLICKHOUSE_PASSWORD}`).toString('base64') }, body: sql, signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  const text = (await response.text()).trim(); return text ? text.split('\n').map(JSON.parse) : [];
}
const select = `SELECT toString(e.event_id) AS event_id, e.user_id, e.collection_source, e.properties, e.context FROM ${process.env.CLICKHOUSE_DATABASE}.analytics_events AS e WHERE e.project_id={project:UUID} AND e.environment='test' AND e.event_id IN ({id0:UUID},{id1:UUID},{id2:UUID}) FORMAT JSONEachRow`;
async function wait(predicate) {
  for (let i = 0; i < 40; i++) { if (await predicate()) return; await new Promise((resolve) => setTimeout(resolve, 250)); }
  console.error('Expected IDs:', JSON.stringify(ids));
  console.error('Analytical server event metadata:', JSON.stringify(await query(`SELECT toString(event_id) AS id,name,collection_source FROM ${process.env.CLICKHOUSE_DATABASE}.analytics_events WHERE project_id={project:UUID} AND sdk_name='@neksora/sdk-node' FORMAT JSONEachRow`)));
  console.error('Stored server event metadata:', JSON.stringify(await query(`SELECT toString(event_id) AS id,name,mode,JSONExtractString(context,'source') AS source FROM ${process.env.CLICKHOUSE_DATABASE}.events WHERE project_id={project:UUID} AND sdk_name='@neksora/sdk-node' FORMAT JSONEachRow`)));
  console.error('Worker state:', JSON.stringify(admin('worker','status',[],true)));
  console.error('Dead-letter metadata:', JSON.stringify(admin('worker','dlq-list',[],true)));
  throw new Error('Node pipeline did not converge');
}
try {
  const timestamp = new Date();
  const business = { eventId: ids[0], timestamp, userId: subject, event: 'server_payment_confirmed', properties: { transaction_id: 'synthetic-' + ids[0], value: 20, password: 'must-not-survive' } };
  client.track(business);
  client.track({ eventId: ids[1], userId: subject, anonymousId: crypto.randomUUID(), event: 'server_checkout', clientIP: '8.8.8.8', context: {
    timezone: 'Asia/Kolkata', timezone_offset_minutes: 330,
    session: { id: crypto.randomUUID(), number: 1, started_at: timestamp.toISOString(), landing_page: 'https://shop.example/checkout?private=hidden' },
    device: { browser: 'Chrome', os: 'Android', type: 'mobile', viewport_width: 400, viewport_height: 800 },
  } });
  client.track({ eventId: ids[2], mode: 'anonymous', event: 'server_aggregate' });
  assert.deepEqual(await client.flush(), { accepted: 3, suppressed: 0 });
  await wait(async () => (await query(select)).length === 3);
  const rows = await query(select);
  assert.ok(rows.every((row) => row.collection_source === 'server'));
  for (const row of rows) {
    const context = JSON.parse(row.context);
    assert.equal(context.page, undefined);
    assert.ok(!row.context.includes('8.8.8.8'));
    assert.ok(!row.context.includes('private=hidden'));
    assert.ok(!row.properties.includes('must-not-survive'));
    if (row.event_id === ids[0]) { assert.equal(context.timezone, undefined); assert.equal(context.geo.status, 'not_provided'); }
    if (row.event_id === ids[1]) { assert.equal(context.timezone_offset_minutes, 330); assert.equal(context.device.type, 'mobile'); }
  }
  // Verify the opt-in path through the real SDK, authentication, contract,
  // trusted queue envelope, worker policy and retained identify event.
  admin('ingestion', 'email-policy', ['--project', project, '--environment', 'test', '--allow-user-email=true']);
  const emailClient = createAnalytics({ writeKey: credential.write_key, endpoint, collectUserEmail: true, maxRetries: 0 });
  emailClient.identify({ eventId: emailEventId, userId: subject, traits: { $email: ' Synthetic@EXAMPLE.COM ' } });
  await emailClient.shutdown();
  const emailSelect = `SELECT properties,toString(customer_id) AS customer_id FROM ${process.env.CLICKHOUSE_DATABASE}.analytics_events WHERE project_id={project:UUID} AND event_id={email_event:UUID} FORMAT JSONEachRow`;
  await wait(async () => (await query(emailSelect)).length === 1);
  const identified = (await query(emailSelect))[0];
  assert.equal(JSON.parse(identified.properties).email, 'Synthetic@example.com');
  assert.match(identified.customer_id, /^[0-9a-f-]{36}$/);
  admin('ingestion', 'email-policy', ['--project', project, '--environment', 'test', '--allow-user-email=false']);
  client.track(business); await client.flush();
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal((await query(select)).length, 3, 'Business retry inflated event counts');
  const deleted = admin('worker', 'data-delete', ['--organization', organization, '--project', project, '--environment', 'test', '--subject-kind', 'user', '--subject', subject], true);
  await wait(async () => { admin('worker', 'jobs-run'); return admin('worker', 'jobs', [], true).some((job) => job.id === deleted.job_id && job.state === 'complete'); });
  await wait(async () => (await query(select)).length === 1);
  client.track({ userId: subject, event: 'server_after_delete' });
  assert.deepEqual(await client.flush(), { accepted: 0, suppressed: 1 });
  admin('ingestion', 'server-key-revoke', ['--project', project, '--environment', 'test', '--key-id', credential.key_id]); revoked = true;
  client.track({ userId: 'unrelated-fixture', event: 'revoked_key' });
  await assert.rejects(client.flush(), (error) => error instanceof DeliveryError && error.status === 401 && !String(error).includes(credential.write_key));
  assert.equal(client.pending, 1);
  console.log('Node SDK pipeline passed: profile email policy, stable customer UUID, pageless events, server provenance, explicit visitor context, transient-IP removal, business retry deduplication, deletion suppression and credential revocation.');
} finally {
  if (!revoked) admin('ingestion', 'server-key-revoke', ['--project', project, '--environment', 'test', '--key-id', credential.key_id]);
}
