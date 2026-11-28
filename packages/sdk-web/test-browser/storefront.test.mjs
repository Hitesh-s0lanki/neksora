import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

test('sample storefront tracks normal shopping automatically and fits narrow screens', { timeout: 30_000 }, async (t) => {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const server = spawn(process.execPath, ['examples/website-tracking/server.mjs'], {
    cwd: root, env: { ...process.env, SDK_DEMO_MODE: 'live', SDK_DEMO_PORT: '0',
      NEKSORA_TEST_PROJECT_KEY: 'pk_browser_fixture', NEKSORA_TEST_PROJECT_ID: '00000000-0000-4000-8000-000000000001' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => server.kill());
  const origin = await new Promise((resolve, reject) => {
    server.stdout.on('data', (chunk) => { const match = String(chunk).match(/SDK demo: (http:\/\/127\.0\.0\.1:\d+)/); if (match) resolve(match[1]); });
    server.on('error', reject); server.on('exit', () => reject(new Error('Storefront failed to start')));
  });
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const events = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Isolated UI regression uses the local build. test:live separately verifies
  // the unmodified Cloudflare script and real ingestion/worker/database path.
  const script = await readFile(new URL('../dist/tracker.js', import.meta.url), 'utf8');
  await page.route('https://neksora.hiteshsolanki4623.workers.dev/tracker.js', (route) => route.fulfill({ contentType: 'text/javascript', body: script }));
  await page.route('**/v1/batch', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' } });
    events.push(...route.request().postDataJSON().events);
    return route.fulfill({ status: 202, headers: { 'Access-Control-Allow-Origin': origin }, body: '{"status":"accepted"}' });
  });
  await page.goto(origin);
  const media = await page.locator('.product-media').first().boundingBox();
  const artwork = await page.locator('.product-media svg').first().boundingBox();
  assert.ok(artwork.width > media.width * 0.9, 'Product artwork is incorrectly constrained to icon size');
  assert.equal(await page.locator('#grant, #revoke, #page, #flush, #track').count(), 0);
  await page.locator('[data-view="morning-cup"]').first().click();
  await page.locator('#product-dialog [data-add]').click();
  await page.getByRole('button', { name: 'Close product details' }).click();
  await page.locator('#open-bag').click();
  await page.locator('#checkout').click();
  await page.locator('#checkout').click();
  await page.getByText('Your demo order is complete.').waitFor();
  await page.getByRole('button', { name: 'Close bag' }).click();
  await page.locator('#search').fill('tote');
  await page.locator('#store-search button').click();
  assert.equal(await page.locator('.product').count(), 1);
  await page.goBack();
  assert.equal(await page.locator('.product').count(), 3);
  await page.goForward();
  assert.equal(await page.locator('.product').count(), 1);
  await page.locator('#email').fill('private-test@example.test');
  await page.locator('#newsletter button').click();
  // Wait for the SDK's own delivery timer; never manually flush or enable it.
  await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => { clearInterval(timer); reject(new Error('Automatic delivery did not include purchase and signup')); }, 10_000);
    const timer = setInterval(() => {
      if (events.some((event) => event.name === 'purchase') && events.some((event) => event.name === 'newsletter_signup')) { clearTimeout(deadline); clearInterval(timer); resolve(); }
    }, 50);
  });
  for (const name of ['$pageview', 'view_item_list', 'view_item', 'add_to_cart', 'view_cart', 'begin_checkout', 'purchase', 'view_search_results', 'form_submit']) assert.ok(events.some((event) => event.name === name), `Missing ${name}`);
  assert.ok(!JSON.stringify(events).includes('private-test@example.test'));
  for (const width of [1440, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `Horizontal overflow at ${width}px`);
  }
  assert.deepEqual(errors, []);
});
