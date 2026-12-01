import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Isolated Chrome/Chromium regression test. Does not use the user's in-app browser.
test('local script captures analytics by default and respects opt-out in a real browser', { timeout: 30_000 }, async (t) => {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const server = spawn(process.execPath, ['examples/website-tracking/server.mjs'], {
    cwd: root, env: { ...process.env, SDK_DEMO_PORT: '0', SDK_DEMO_MODE: 'memory' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => server.kill());
  const origin = await new Promise((resolve, reject) => {
    let output = '';
    server.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/SDK demo: (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) resolve(match[1]);
    });
    server.on('error', reject);
    server.on('exit', (code) => reject(new Error(`Receiver exited before startup: ${code}`)));
  });
  const browser = await chromium.launch({ headless: true, ...(process.env.SDK_BROWSER_CHANNEL ? { channel: process.env.SDK_BROWSER_CHANNEL } : {}) });
  t.after(() => browser.close());
  const context = await browser.newContext({ acceptDownloads: true });
  await context.route('https://example.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>External link test fixture</p>' }));
  const page = await context.newPage();
  const errors = [];
  const batches = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.url() === origin + '/v1/batch') batches.push(request.postDataJSON());
  });
  const events = () => batches.flatMap((batch) => batch.events);
  await page.goto(origin);
  await page.waitForFunction(() => window.neksora && !window.neksora.q);
  await page.addScriptTag({ url: origin + '/tracker.js' });
  const productDelivery = page.waitForResponse((response) => response.url() === origin + '/v1/batch' &&
    response.request().postDataJSON()?.events.some((event) => event.name === 'product_viewed'));
  await page.click('#track');
  await page.evaluate(() => window.neksora('flush'));
  await productDelivery;
  assert.ok(events().some((event) => event.name === '$pageview'));
  assert.ok(events().some((event) => event.name === 'product_viewed'));
  await page.click('#identify');
  await page.fill('#message', 'THIS FIELD VALUE MUST NEVER BE COLLECTED');
  await page.click('#demo-contact button');
  await page.fill('#search-term', 'boots');
  await page.click('#demo-search button');
  await page.click('#navigate');
  await page.click('#purchase');
  // Preserve navigation and actual download behavior while observing link events.
  const popupPromise = page.waitForEvent('popup');
  await page.click('#outbound');
  const popup = await popupPromise;
  await popup.close();
  const downloadPromise = page.waitForEvent('download');
  await page.click('#download');
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), 'sample.txt');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.evaluate(() => window.neksora('flush'));
  await page.waitForFunction(() => document.getElementById('events').textContent.includes('purchase'));
  const names = events().map((event) => event.name);
  for (const name of ['first_visit', 'session_start', '$pageview', 'product_viewed', '$identify', 'form_start', 'form_submit', 'view_search_results', 'purchase', 'click', 'file_download', 'scroll']) {
    assert.ok(names.includes(name), `Missing ${name}: ${names.join(', ')}`);
  }
  const virtual = events().find((event) => event.name === '$pageview' && event.context.page.url.endsWith('/demo/page-1'));
  assert.equal(virtual.context.page.referrer, origin + '/demo/search');
  assert.equal(new Set(events().map((event) => event.context.session?.id)).size, 1);
  assert.ok(!JSON.stringify(batches).includes('THIS FIELD VALUE MUST NEVER BE COLLECTED'));
  assert.ok(!JSON.stringify(batches).includes('not-collected'));
  // A fresh tab collects by default and resumes the first tab's visitor/session.
  const known = events().find((event) => event.name === 'first_visit');
  const second = await context.newPage();
  second.on('request', (request) => {
    if (request.url() === origin + '/v1/batch') batches.push(request.postDataJSON());
  });
  const resumedDelivery = second.waitForResponse((response) => response.url() === origin + '/v1/batch' &&
    response.request().postDataJSON()?.events.some((event) => event.name === '$pageview'));
  await second.goto(origin + '/demo/reload');
  await second.waitForFunction(() => window.neksora && !window.neksora.q);
  await second.evaluate(() => window.neksora('flush'));
  await resumedDelivery;
  const resumed = events().filter((event) => event.name === '$pageview').at(-1);
  assert.equal(resumed.anonymous_id, known.anonymous_id);
  assert.equal(resumed.context.session.id, known.context.session.id);
  assert.equal(events().filter((event) => event.name === 'first_visit').length, 1);
  await second.close();
  await page.bringToFront();
  const before = batches.length;
  await page.click('#revoke');
  await page.click('#track');
  await page.evaluate(() => window.neksora('flush'));
  assert.equal(await page.evaluate(() => localStorage.length), 1); // Non-identifying denial marker remains.
  assert.equal(batches.length, before);
  assert.deepEqual(errors, []);
});
