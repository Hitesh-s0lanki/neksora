import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

test('concurrent tabs share a session, logout keeps permission and withdrawal blocks every tab', { timeout: 30000 }, async t => {
  const tracker = await readFile(new URL('../dist/tracker.js', import.meta.url));
  const events = [];
  const server = createServer(async (req, res) => {
    if (req.url === '/tracker.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(tracker); return; }
    if (req.url === '/v1/batch') {
      let raw = ''; for await (const chunk of req) raw += chunk;
      events.push(...JSON.parse(raw).events); res.writeHead(204).end(); return;
    }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<script src="/tracker.js" data-project-key="pk_browser_identity" data-mode="identified" data-endpoint="http://127.0.0.1:${server.address().port}/v1/batch"></script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
  const context = await browser.newContext(); const a = await context.newPage(), b = await context.newPage();
  const origin = `http://127.0.0.1:${server.address().port}`;
  await Promise.all([a.goto(origin), b.goto(origin)]);
  await Promise.all([a.evaluate(() => window.neksora('flush')), b.evaluate(() => window.neksora('flush'))]);
  const pages = events.filter(e => e.name === '$pageview');
  assert.equal(pages.length, 2);
  assert.equal(new Set(pages.map(e => e.anonymous_id)).size, 1);
  assert.equal(new Set(pages.map(e => e.context.session.id)).size, 1);
  const original = pages[0];
  await a.evaluate(async () => { window.neksora('identify', 'account-A'); await window.neksora('flush'); });
  await b.evaluate(async () => { window.neksora('identify', 'account-A'); await window.neksora('flush'); });
  await a.evaluate(() => window.neksora('reset'));
  await b.waitForFunction(() => window.neksora('getUserId') === undefined);
  await b.evaluate(async () => { window.neksora('track', 'after-other-tab-logout'); await window.neksora('flush'); });
  const after = events.find(e => e.name === 'after-other-tab-logout');
  assert.ok(after); assert.equal(after.user_id, undefined);
  assert.notEqual(after.anonymous_id, original.anonymous_id);
  assert.notEqual(after.context.session.id, original.context.session.id);
  await a.evaluate(() => window.neksora('optOut'));
  await b.waitForFunction(() => Object.keys(localStorage).some(k => k.endsWith(':consent') && localStorage.getItem(k) === 'denied'));
  const count = events.length;
  await b.evaluate(async () => { window.neksora('track', 'blocked'); await window.neksora('flush'); });
  assert.equal(events.length, count);
  assert.equal(await b.evaluate(() => Object.keys(localStorage).filter(k => !k.endsWith(':consent')).length), 0);
});
