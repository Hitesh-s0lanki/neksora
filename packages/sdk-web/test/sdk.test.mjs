import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { AnalyticsClient } from '../dist/index.js';

function setup(t, options = {}, fetcher) {
  const dom = new JSDOM('', {
    url: 'https://shop.example/products?email=private@example.com&utm_source=newsletter#secret',
    referrer: 'https://search.example/find?q=private',
  });
  const requests = [];
  dom.window.fetch = async (url, init) => {
    requests.push({ url, init, payload: JSON.parse(init.body) });
    return fetcher ? fetcher(url, init) : new Response(null, { status: 204 });
  };
  const diagnostics = [];
  const client = new AnalyticsClient({
    projectKey: 'pk_test', endpoint: 'https://events.example/v1/batch',
    consent: true, autoPageviews: false, flushIntervalMs: 60_000,
    sessionTracking: false, engagementTracking: false, enhancedMeasurement: false,
    onDiagnostic: (event) => diagnostics.push(event), ...options,
  }, dom.window);
  t.after(() => { client.destroy(); dom.window.close(); });
  return { client, win: dom.window, requests, diagnostics };
}

test('omitted consent enables collection in both privacy modes and opt-out still stops it', async (t) => {
  for (const mode of ['anonymous', 'identified']) {
    const { client, requests, win } = setup(t, { consent: undefined, mode, autoPageviews: true });
    client.track('enabled_by_default');
    await client.flush();
    const events = requests[0].payload.events;
    assert.ok(events.some((event) => event.name === '$pageview'));
    assert.ok(events.some((event) => event.name === 'enabled_by_default'));
    assert.equal(Boolean(events[0].anonymous_id), mode === 'identified');
    client.optOut();
    client.track('after_opt_out');
    await client.flush();
    assert.equal(requests.length, 1);
    assert.equal(win.localStorage.length, mode === 'identified' ? 1 : 0);
  }
});

test('explicit denial discards events until enabled and starts at the current page', async (t) => {
  const { client, requests, win } = setup(t, { consent: false, autoPageviews: true, mode: 'identified' });
  client.track('before');
  client.identify('customer-1');
  await client.flush();
  assert.equal(requests.length, 0);
  assert.equal(win.localStorage.length, 1); // Non-identifying denial marker.
  client.setConsent(true);
  await client.flush();
  assert.deepEqual(requests[0].payload.events.map((event) => event.name), ['$pageview']);
  assert.equal(requests[0].payload.events[0].user_id, undefined);
});

test('anonymous mode never stores or transmits visitor, customer, or group IDs', async (t) => {
  const { client, requests, win } = setup(t);
  client.identify('customer-1');
  client.group('company-1');
  client.track('product_viewed', { product_id: 'p1' });
  await client.flush();
  const event = requests[0].payload.events[0];
  assert.equal(requests[0].payload.events.length, 1);
  assert.equal(event.anonymous_id, undefined);
  assert.equal(event.user_id, undefined);
  assert.equal(event.group_id, undefined);
  assert.equal(win.localStorage.length, 0);
  assert.equal(event.context.page.url, 'https://shop.example/products');
  assert.equal(event.context.page.referrer, 'https://search.example/find');
  assert.equal(event.context.campaign, undefined);
  assert.equal(requests[0].init.credentials, 'omit');
  assert.equal(requests[0].init.referrerPolicy, 'no-referrer');
});

test('identified mode links activity and reset rotates identity and purges pending events', async (t) => {
  const { client, requests, win } = setup(t, { mode: 'identified' });
  client.track('visit');
  client.identify('user-1', { plan: 'growth' });
  client.group('account-1');
  await client.flush();
  const events = requests[0].payload.events;
  assert.equal(new Set(events.map((event) => event.anonymous_id)).size, 1);
  assert.equal(events[1].user_id, 'user-1');
  assert.equal(events[2].group_id, 'account-1');
  assert.equal(win.localStorage.length, 2); // Visitor and account binding.
  client.track('discard-on-logout');
  client.reset();
  assert.equal(win.localStorage.length, 0);
  client.track('next-visit');
  await client.flush();
  assert.equal(requests[1].payload.events.length, 1);
  assert.notEqual(requests[1].payload.events[0].anonymous_id, events[0].anonymous_id);
  assert.equal(requests[1].payload.events[0].user_id, undefined);
  assert.equal(requests[1].payload.events[0].group_id, undefined);
});

test('switching identified users clears the previous account association', async (t) => {
  const { client, requests } = setup(t, { mode: 'identified' });
  client.identify('user-1');
  client.group('account-1');
  await client.flush();
  client.identify('user-2');
  await client.flush();
  assert.equal(requests[1].payload.events[0].user_id, 'user-2');
  assert.equal(requests[1].payload.events[0].group_id, undefined);
  assert.notEqual(requests[0].payload.events[0].anonymous_id, requests[1].payload.events[0].anonymous_id);
});

test('denied consent clears a previously persisted visitor on a new initialization', async (t) => {
  const { client, win } = setup(t, { mode: 'identified' });
  client.track('previous-visit');
  assert.equal(win.localStorage.length, 1);
  client.destroy();
  const next = new AnalyticsClient({ projectKey: 'pk_test', endpoint: 'https://events.example/v1/batch', mode: 'identified', consent: false }, win);
  assert.equal(win.localStorage.length, 1); // Only the denial marker remains.
  next.destroy();
});

test('redacts nested sensitive properties and applies allowlists to traits', async (t) => {
  const { client, requests } = setup(t, {
    mode: 'identified', propertyAllowlist: ['plan', 'nested', 'email', 'custom'], redactKeys: ['custom'],
  });
  client.identify('user-1', {
    plan: 'pro', email: 'private@example.com', custom: 'hidden', ignored: 'drop',
    nested: [{ authorization: 'secret', value: 2, bad: Infinity }],
  });
  await client.flush();
  assert.deepEqual(requests[0].payload.events[0].properties, {
    plan: 'pro', email: '[REDACTED]', custom: '[REDACTED]', nested: [{ authorization: '[REDACTED]', value: 2 }],
  });
});

test('SPA tracking emits once per pathname change and cleans up history', async (t) => {
  const { client, requests, win } = setup(t, { autoPageviews: true });
  const originalWrapped = win.history.pushState;
  win.history.pushState({}, '', '/cart?token=hidden');
  win.history.replaceState({}, '', '/cart?token=other');
  win.dispatchEvent(new win.PopStateEvent('popstate'));
  win.history.pushState({}, '', '/checkout');
  await client.flush();
  assert.deepEqual(requests[0].payload.events.map((event) => event.context.page.url), [
    'https://shop.example/products', 'https://shop.example/cart', 'https://shop.example/checkout',
  ]);
  client.destroy();
  assert.notEqual(win.history.pushState, originalWrapped);
});

test('multiple clients share navigation hooks and removing one preserves the other', async (t) => {
  const { client, requests, win } = setup(t, { autoPageviews: true });
  const second = new AnalyticsClient({ projectKey: 'other', endpoint: 'https://events.example/v1/batch', consent: true, sessionTracking: false, engagementTracking: false, enhancedMeasurement: false }, win);
  client.destroy();
  win.history.pushState({}, '', '/second');
  await second.flush();
  assert.equal(requests[0].payload.project_key, 'other');
  assert.equal(requests[0].payload.events.length, 2);
  second.destroy();
});

test('network failures retry the same events without overlapping requests', async (t) => {
  let attempt = 0;
  const { client, requests } = setup(t, {}, async () => {
    if (++attempt === 1) throw new Error('offline');
    return new Response(null, { status: 204 });
  });
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  client.track('purchase', { total: 42 });
  await Promise.all([client.flush(), client.flush()]);
  assert.equal(requests.length, 1);
  await client.flush();
  assert.equal(requests.length, 1, 'backoff cannot be bypassed by manual flush');
  Date.now = () => realNow() + 120_000;
  await client.flush();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].payload.events, requests[1].payload.events);
});

test('429 honors Retry-After, terminal 400 drops the batch', async (t) => {
  let attempt = 0;
  const { client, requests, diagnostics } = setup(t, {}, async () => ++attempt === 1
    ? new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
    : new Response(null, { status: 400 }));
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  client.track('event');
  await client.flush();
  Date.now = () => realNow() + 60_000;
  await client.flush();
  assert.equal(requests.length, 1);
  Date.now = () => realNow() + 121_000;
  await client.flush();
  await client.flush();
  assert.equal(requests.length, 2);
  assert.ok(diagnostics.some((event) => event.code === 'dropped' && event.status === 400));
});

test('offline queues are bounded and recover on the online event', async (t) => {
  const { client, win, requests, diagnostics } = setup(t, { maxQueueSize: 2 });
  Object.defineProperty(win.navigator, 'onLine', { configurable: true, value: false });
  client.track('one'); client.track('two'); client.track('three');
  await client.flush();
  assert.equal(requests.length, 0);
  assert.ok(diagnostics.some((event) => event.code === 'dropped'));
  Object.defineProperty(win.navigator, 'onLine', { configurable: true, value: true });
  win.dispatchEvent(new win.Event('online'));
  await client.flush();
  assert.deepEqual(requests[0].payload.events.map((event) => event.name), ['one', 'two']);
});

test('consent revocation aborts in-flight delivery and prevents requeue', async (t) => {
  let signal;
  const { client, requests, win } = setup(t, { mode: 'identified' }, async (_, init) => {
    signal = init.signal;
    await new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('abort')), { once: true }));
    return new Response(null, { status: 204 });
  });
  client.identify('user-1');
  const pending = client.flush();
  client.setConsent(false);
  assert.equal(signal.aborted, true);
  assert.equal(win.localStorage.length, 1); // Only the denial marker remains.
  await pending;
  client.track('after-optout');
  await client.flush();
  assert.equal(requests.length, 1);
});

test('respects DNT and Global Privacy Control', async (t) => {
  for (const [key, value] of [['doNotTrack', '1'], ['globalPrivacyControl', true]]) {
    const { client, win, requests } = setup(t, { mode: 'identified' });
    Object.defineProperty(win.navigator, key, { value });
    client.track('blocked'); client.identify('blocked');
    await client.flush();
    assert.equal(requests.length, 0);
    assert.equal(win.localStorage.length, 0);
  }
});

test('batches fit the keepalive byte budget, including unicode', async (t) => {
  const { client, requests } = setup(t, { batchSize: 100 });
  for (let index = 0; index < 20; index++) client.track('unicode', { text: '🎉'.repeat(1000) });
  await client.flush();
  await client.flush();
  assert.equal(requests.flatMap((request) => request.payload.events).length, 20);
  for (const request of requests) assert.ok(Buffer.byteLength(request.init.body) <= 48_000);
});

test('hidden pages send with keepalive and no credentials', async (t) => {
  const { client, win, requests } = setup(t);
  client.track('leaving');
  win.dispatchEvent(new win.Event('pagehide'));
  await client.flush();
  assert.equal(requests[0].init.keepalive, true);
  assert.equal(requests[0].init.credentials, 'omit');
});

test('timeouts and retry exhaustion release the batch without infinite retries', async (t) => {
  const { client, requests, diagnostics } = setup(t, { requestTimeoutMs: 5, maxRetries: 0 }, async (_, init) => {
    await new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true }));
    return new Response(null, { status: 204 });
  });
  client.track('timed-out');
  await client.flush();
  await client.flush();
  assert.equal(requests.length, 1);
  assert.ok(diagnostics.some((event) => event.code === 'dropped' && event.count === 1));
});

test('blocked localStorage falls back to stable in-memory identity', async (t) => {
  const { client, requests, win, diagnostics } = setup(t, { mode: 'identified' });
  Object.defineProperty(win, 'localStorage', { get() { throw new Error('blocked'); } });
  client.track('one'); client.track('two');
  await client.flush();
  const events = requests[0].payload.events;
  assert.equal(events[0].anonymous_id, events[1].anonymous_id);
  assert.ok(diagnostics.some((event) => event.code === 'storage_unavailable'));
});

test('properties are snapshotted, cyclic input is bounded, oversized events are dropped', async (t) => {
  const { client, requests, diagnostics } = setup(t);
  const properties = { nested: { value: 1 } };
  client.track('snapshot', properties);
  properties.nested.value = 2;
  const cycle = {};
  cycle.self = cycle;
  client.track('cycle', cycle);
  client.track('oversized', Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['key' + i, 'x'.repeat(2048)])));
  await client.flush();
  assert.equal(requests[0].payload.events.length, 2);
  assert.equal(requests[0].payload.events[0].properties.nested.value, 1);
  assert.ok(diagnostics.some((event) => event.code === 'dropped'));
});

test('campaigns require opt-in and never copy unrelated query values', async (t) => {
  const { client, requests } = setup(t, { collectCampaigns: true });
  client.page();
  await client.flush();
  assert.deepEqual(requests[0].payload.events[0].context.campaign, { utm_source: 'newsletter' });
  assert.ok(!JSON.stringify(requests[0].payload).includes('private@example.com'));
});

test('automatic timer flushes pending events and destroy prevents future collection', async (t) => {
  const { client, requests } = setup(t, { flushIntervalMs: 5 });
  client.track('timer');
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(requests.length, 1);
  client.destroy();
  client.destroy();
  client.track('after-destroy');
  await client.flush();
  assert.equal(requests.length, 1);
});

test('script bundle drains queued commands and supports data-attribute installation', async (t) => {
  const script = await readFile(new URL('../dist/tracker.js', import.meta.url), 'utf8');
  for (const queued of [true, false]) {
    const requests = [];
    const html = queued
      ? '<script>window.neksora=function(){(neksora.q=neksora.q||[]).push(Array.from(arguments))};neksora("init",{projectKey:"queued",endpoint:"https://events.example/v1/batch",autoPageviews:false});neksora("track","queued_event");</script>'
      : '';
    const dom = new JSDOM(`${html}<script data-project-key="attributes" data-endpoint="https://events.example/v1/batch">${script}</script>`, {
      url: 'https://shop.example/', runScripts: 'dangerously',
      beforeParse(win) {
        win.TextEncoder = TextEncoder;
        win.AbortController = AbortController;
        win.fetch = async (_, init) => { requests.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); };
      },
    });
    t.after(() => { dom.window.neksora('destroy'); dom.window.close(); });
    dom.window.neksora('flush');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].project_key, queued ? 'queued' : 'attributes');
    assert.equal(requests[0].events.find((event) => event.name === (queued ? 'queued_event' : '$pageview')).name, queued ? 'queued_event' : '$pageview');
  }
});

test('script data attributes can still pause or deny collection before enabling it', async (t) => {
  const script = await readFile(new URL('../dist/tracker.js', import.meta.url), 'utf8');
  for (const consent of ['pending', 'denied', 'invalid']) {
    const requests = [];
    const dom = new JSDOM(`<script data-project-key="attributes" data-endpoint="https://events.example/v1/batch" data-consent="${consent}">${script}</script>`, {
      url: 'https://shop.example/', runScripts: 'dangerously',
      beforeParse(win) {
        win.TextEncoder = TextEncoder;
        win.AbortController = AbortController;
        win.fetch = async (_, init) => { requests.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); };
      },
    });
    t.after(() => { dom.window.neksora('destroy'); dom.window.close(); });
    dom.window.neksora('track', 'before_enable');
    dom.window.neksora('flush');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(requests.length, 0);
    dom.window.neksora('setConsent', true);
    dom.window.neksora('flush');
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(requests[0].events.some((event) => event.name === '$pageview'));
    assert.ok(!requests[0].events.some((event) => event.name === 'before_enable'));
  }
});

test('invalid endpoints/config are rejected; package import is safe without a browser', (t) => {
  const { win } = setup(t);
  for (const endpoint of ['http://events.example/batch', 'https://secret@example.com/batch', 'file:///tmp/events']) {
    assert.throws(() => new AnalyticsClient({ projectKey: 'p', endpoint }, win));
  }
  assert.throws(() => new AnalyticsClient({ projectKey: 'p', endpoint: 'https://events.example', batchSize: 0 }, win));
  assert.throws(() => new AnalyticsClient({ projectKey: 'p', endpoint: 'https://events.example' }), /browser/);
});

test('UTF-8 identity and event-name limits match ingestion before an invalid event can enter a batch', async (t) => {
  const {client, requests} = setup(t, {mode:'identified'});
  assert.throws(() => client.identify('界'.repeat(86)), /256 UTF-8 bytes/);
  assert.throws(() => client.track('界'.repeat(67)), /200 UTF-8 bytes/);
  client.identify('界'.repeat(85));
  client.track('界'.repeat(66));
  await client.flush();
  assert.equal(requests[0].payload.events.length, 2);
});

test('script campaign attribute opts into all five UTMs and preserves landing attribution', async (t) => {
  const script = await readFile(new URL('../dist/tracker.js', import.meta.url), 'utf8');
  const campaign = { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'launch', utm_term: 'analytics', utm_content: 'hero' };
  for (const setting of ['', 'false', 'true']) {
    const requests = [];
    const dom = new JSDOM(`<script data-project-key="attributes" data-endpoint="https://events.example/v1/batch" data-collect-campaigns="${setting}">${script}</script>`, {
      url: `https://shop.example/?${new URLSearchParams(campaign)}&email=private@example.com`, runScripts: 'dangerously',
      beforeParse(win) {
        win.TextEncoder = TextEncoder;
        win.AbortController = AbortController;
        win.fetch = async (_, init) => { requests.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); };
      },
    });
    t.after(() => { dom.window.neksora('destroy'); dom.window.close(); });
    await dom.window.neksora('flush');
    const page = requests.flatMap(batch => batch.events).find(event => event.type === 'page');
    assert.ok(page);
    assert.equal(page.context.page.url, 'https://shop.example/');
    if (setting === 'true') {
      assert.deepEqual(page.context.campaign, campaign);
      assert.deepEqual(page.context.session.campaign, campaign);
      dom.window.history.pushState({}, '', '/next?utm_source=other');
      dom.window.neksora('track', 'later_activity');
      await dom.window.neksora('flush');
      const later = requests.flatMap(batch => batch.events).find(event => event.name === 'later_activity');
      assert.deepEqual(later.context.session.campaign, campaign);
    } else {
      assert.equal(page.context.campaign, undefined);
      assert.equal(page.context.session.campaign, undefined);
    }
  }
});
