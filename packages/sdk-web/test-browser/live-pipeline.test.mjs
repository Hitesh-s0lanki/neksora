import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

// Opt-in live test: uses the actual hosted script and running ingestion/worker.
const localTracker = process.env.SDK_TEST_LOCAL_TRACKER === '1';
test((localTracker ? 'Built tracker' : 'Configured tracker') + ' delivers sample project events through to ClickHouse', {
  skip: process.env.SDK_LIVE_TEST !== '1', timeout: 60_000,
}, async (t) => {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const origin = process.env.SDK_LIVE_ORIGIN ?? 'http://127.0.0.1:3000';
  const testURL = new URL(origin);
  if (testURL.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(testURL.hostname) || testURL.origin !== origin) throw new Error('Pipeline tests require an exact loopback HTTP origin');
  if (!process.env.SDK_LIVE_ORIGIN) {
    const server = spawn(process.execPath, ['examples/website-tracking/server.mjs'], {
    cwd: root, env: { ...process.env, SDK_DEMO_MODE: 'live', SDK_DEMO_PORT: '3000' },
    stdio: ['ignore', 'pipe', 'pipe'],
    });
    t.after(() => server.kill());
    await new Promise((resolve, reject) => {
    server.stdout.on('data', (chunk) => { if (String(chunk).includes('SDK demo:')) resolve(); });
    server.on('error', reject);
    server.on('exit', (code) => reject(new Error(`Live demo failed to start (${code}); ensure port 3000 is free and .env is configured`)));
    });
  }
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ timezoneId: 'Asia/Kolkata' });
  const page = await context.newPage();
  const errors = [];
  const deliveryStatuses = [];
  const deliveryFailures = [];
  page.on('response', (response) => {
    if (response.url().endsWith('/v1/batch') && response.request().method() === 'POST') deliveryStatuses.push(response.status());
  });
  page.on('requestfailed', (request) => {
    if (request.url().endsWith('/v1/batch')) deliveryFailures.push(request.failure()?.errorText);
  });
  page.on('pageerror', (error) => errors.push(error.message));
  if (localTracker) {
    const script = await readFile(new URL('../dist/tracker.js', import.meta.url), 'utf8');
    await page.route('**/tracker.js', (route) => route.fulfill({ contentType: 'text/javascript', body: script }));
  }
  const hosted = page.waitForResponse((response) => new URL(response.url()).pathname === '/tracker.js');
  const visit = '/demo/visit-' + randomUUID();
  const delivered = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/v1/batch') && request.method() === 'POST') {
      delivered.push(...request.postDataJSON().events);
    }
  });
  await page.goto(origin + visit);
  const expectedTimezone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.equal((await hosted).status(), 200);
  await page.waitForFunction(() => window.neksora && !window.neksora.q);
  assert.equal(await page.locator('#grant, #revoke, #track, #flush, #page, #identify').count(), 0);
  await page.locator('[data-view="morning-cup"]').first().click();
  await page.locator('#product-dialog [data-add="morning-cup"]').click();
  await page.getByRole('button', { name: 'Close product details' }).click();
  await page.locator('#open-bag').click();
  await page.locator('#checkout').click();
  await page.locator('#checkout').click();
  await page.getByText('Your demo order is complete.').waitFor();
  await page.evaluate(() => window.neksora('track', 'redaction_contract_e2e', {
    password: 'synthetic-private-value', nested: [{ access_token: 'synthetic-private-value' }],
  }));
  await page.evaluate(() => window.neksora('flush'));
  let stored = [];
  const requiredNames = ['$pageview', 'view_item_list', 'view_item', 'add_to_cart', 'view_cart', 'begin_checkout', 'purchase', 'redaction_contract_e2e'];
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await page.request.get(origin + '/events?visit=' + encodeURIComponent(visit));
    assert.equal(response.status(), 200);
    stored = await response.json();
    // Workers process batches concurrently: a purchase can be visible before an
    // earlier add_to_cart batch. Wait for every asserted event, not a subset.
    if (requiredNames.every((name) => {
      const submitted = delivered.find((event) => event.name === name);
      return submitted && stored.some((row) => row.event_id === submitted.event_id);
    })) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  for (const name of requiredNames) {
    const submitted = delivered.find((event) => event.name === name);
    assert.ok(submitted, `Normal storefront actions did not emit ${name}`);
    const persisted = stored.find((event) => event.event_id === submitted.event_id);
    assert.ok(persisted, `${name} not processed into ClickHouse; ingestion statuses=${deliveryStatuses}, network failures=${deliveryFailures}`);
    // Delivery alone does not prove that analytics dimensions survive the pipeline.
    for (const field of ['schema_version', 'type', 'name', 'mode', 'properties']) {
      assert.deepEqual(persisted[field], submitted[field], `${name}: ${field} changed between SDK and ClickHouse`);
    }
    const { geo, ...clientContext } = persisted.context;
    assert.deepEqual(clientContext, submitted.context, `${name}: SDK context changed in the pipeline`);
    assert.ok(['private_ip', 'resolved', 'not_configured', 'not_found'].includes(geo.status));
    assert.equal(persisted.context.timezone, expectedTimezone);
    assert.equal(persisted.context.timezone_offset_minutes, 330);
    assert.ok(persisted.context.device.browser);
    assert.ok(persisted.context.session.id);
    for (const field of ['anonymous_id', 'user_id', 'group_id']) {
      assert.equal(persisted[field], submitted[field] ?? '', `${name}: ${field} changed between SDK and ClickHouse`);
    }
  }
  assert.ok(deliveryStatuses.length > 0, 'No ingestion response received');
  assert.ok(deliveryStatuses.every((status) => status === 202), `Ingestion rejected events: ${deliveryStatuses}`);
  assert.deepEqual(deliveryFailures, []);
  // Identified deployments must maintain visitor/session continuity across reloads.
  const initial = delivered.find((event) => event.name === '$pageview');
  if (initial.mode === 'identified') {
    assert.ok(initial.anonymous_id);
    const user = 'pipeline-test-' + randomUUID();
    const identified = page.waitForResponse((response) => response.url().endsWith('/v1/batch') &&
      response.request().postDataJSON()?.events.some((event) => event.type === 'identify'));
    await page.evaluate((id) => { window.neksora('identify', id); window.neksora('flush'); }, user);
    assert.equal((await identified).status(), 202);
    await page.goto(origin + visit + '/reload');
    await page.waitForFunction(() => window.neksora && !window.neksora.q);
    const reloaded = page.waitForResponse((response) => response.url().endsWith('/v1/batch') && response.status() === 202);
    await page.evaluate(() => window.neksora('flush'));
    await reloaded;
    const resumed = delivered.find((event) => event.name === '$pageview' && event.context.page.url.endsWith('/reload'));
    assert.ok(resumed);
    assert.equal(resumed.anonymous_id, initial.anonymous_id);
    assert.equal(resumed.context.session.id, initial.context.session.id);
  }
  const redacted = delivered.find((event) => event.name === 'redaction_contract_e2e');
  assert.equal(redacted.properties.password, '[REDACTED]');
  assert.ok(!JSON.stringify(delivered).includes('synthetic-private-value'));
  assert.deepEqual(errors, []);
});
