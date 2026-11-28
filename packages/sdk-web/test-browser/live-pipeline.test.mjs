import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

// Opt-in live test: uses the actual hosted script and running ingestion/worker.
const localTracker = process.env.SDK_TEST_LOCAL_TRACKER === '1';
test((localTracker ? 'Built tracker' : 'Cloudflare tracker') + ' delivers sample project events through to ClickHouse', {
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
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const hostedURL = 'https://neksora.hiteshsolanki4623.workers.dev/tracker.js';
  if (localTracker) {
    const script = await readFile(new URL('../dist/tracker.js', import.meta.url), 'utf8');
    await page.route(hostedURL, (route) => route.fulfill({ contentType: 'text/javascript', body: script }));
  }
  const hosted = page.waitForResponse((response) => response.url() === hostedURL);
  const visit = '/demo/visit-' + randomUUID();
  const delivered = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/v1/batch') && request.method() === 'POST') {
      delivered.push(...request.postDataJSON().events);
    }
  });
  await page.goto(origin + visit);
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
  let stored = [];
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await page.request.get(origin + '/events');
    assert.equal(response.status(), 200);
    stored = await response.json();
    const purchase = delivered.find((event) => event.name === 'purchase');
    const pageview = delivered.find((event) => event.name === '$pageview' && event.context.page.url.includes(visit));
    const redacted = delivered.find((event) => event.name === 'redaction_contract_e2e');
    if (purchase && pageview && redacted && [purchase, pageview, redacted].every((event) => stored.some((row) => row.event_id === event.event_id))) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  for (const name of ['$pageview', 'view_item_list', 'view_item', 'add_to_cart', 'view_cart', 'begin_checkout', 'purchase', 'redaction_contract_e2e']) {
    const submitted = delivered.find((event) => event.name === name);
    assert.ok(submitted, `Normal storefront actions did not emit ${name}`);
    assert.ok(stored.some((event) => event.event_id === submitted.event_id), `${name} not processed into ClickHouse`);
  }
  const redacted = delivered.find((event) => event.name === 'redaction_contract_e2e');
  assert.equal(redacted.properties.password, '[REDACTED]');
  assert.ok(!JSON.stringify(delivered).includes('synthetic-private-value'));
  assert.deepEqual(errors, []);
});
