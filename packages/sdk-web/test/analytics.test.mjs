import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { AnalyticsClient } from '../dist/index.js';

function fixture(t, options = {}, html = '') {
  const dom = new JSDOM(html, { url: 'https://shop.example/start?utm_source=mail', referrer: 'https://search.example/find?private=1', pretendToBeVisual: true });
  const requests = [];
  dom.window.fetch = async (_, init) => { requests.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); };
  const config = { projectKey: 'pk', endpoint: 'https://events.example/v1/batch', consent: true,
    batchSize: 100, flushIntervalMs: 60_000, engagementTracking: false, ...options };
  const client = new AnalyticsClient(config, dom.window);
  t.after(() => { client.destroy(); dom.window.close(); });
  return { win: dom.window, client, config, events: () => requests.flatMap((batch) => batch.events), requests };
}
function clock(t) {
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  t.after(() => { Date.now = realNow; });
  return (milliseconds) => { now += milliseconds; };
}

test('automatic delivery drains its queue without generating an engagement feedback loop', async (t) => {
  const advance = clock(t);
  const dom = new JSDOM('', { url: 'https://shop.example/', pretendToBeVisual: true });
  const win = dom.window;
  const timeouts = new Map();
  let nextID = 1;
  win.setTimeout = (callback) => { const id = nextID++; timeouts.set(id, callback); return id; };
  win.clearTimeout = (id) => timeouts.delete(id);
  const requests = [];
  win.fetch = async (_, init) => { requests.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); };
  const client = new AnalyticsClient({ projectKey: 'pk', endpoint: 'https://events.example/v1/batch', flushIntervalMs: 1000, engagementIntervalMs: 60_000 }, win);
  t.after(() => { client.destroy(); dom.window.close(); });
  win.dispatchEvent(new win.Event('focus'));
  advance(1000);
  const [id, callback] = timeouts.entries().next().value;
  timeouts.delete(id);
  callback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].events.map((event) => event.name), ['session_start', '$pageview']);
  assert.equal(timeouts.size, 0, 'An empty delivery queue must not schedule another flush');
  // Explicit flush still captures unsent engagement when the host asks for it.
  await client.flush();
  assert.equal(requests.flatMap((batch) => batch.events).filter((event) => event.name === 'user_engagement').length, 1);
});

// These tests exercise analytics semantics rather than simply matching DOM listeners.
test('identified lifecycle emits first visit once, resumes across reload and increments after idle expiry', async (t) => {
  const advance = clock(t);
  const { win, client, config, events } = fixture(t, { mode: 'identified', collectCampaigns: true, sessionTimeoutMs: 1000 });
  await client.flush();
  const first = events();
  assert.deepEqual(first.map((event) => event.name), ['first_visit', 'session_start', '$pageview']);
  assert.equal(new Set(first.map((event) => event.context.session.id)).size, 1);
  assert.equal(first[2].context.session.campaign.utm_source, 'mail');
  assert.equal(first[2].context.visitor_type, 'new');
  const originalVisitor = first[2].anonymous_id;
  const originalSession = first[2].context.session.id;
  client.destroy();
  advance(500);
  const resumed = new AnalyticsClient(config, win);
  await resumed.flush();
  assert.equal(events().filter((event) => event.name === 'first_visit').length, 1);
  assert.equal(events().filter((event) => event.name === 'session_start').length, 1);
  assert.equal(events().at(-1).context.session.id, originalSession);
  advance(1001);
  resumed.track('return');
  await resumed.flush();
  assert.equal(events().at(-1).anonymous_id, originalVisitor);
  assert.equal(events().at(-1).context.session.number, 2);
  assert.equal(events().at(-1).context.visitor_type, 'returning');
  assert.notEqual(events().at(-1).context.session.id, originalSession);
  assert.equal(events().filter((event) => event.name === 'session_start').length, 2);
  resumed.destroy();
});

test('anonymous sessions are memory-only and do not claim first/returning visitors', async (t) => {
  const { client, win, config, events } = fixture(t);
  await client.flush();
  assert.deepEqual(events().map((event) => event.name), ['session_start', '$pageview']);
  const id = events()[0].context.session.id;
  assert.equal(events()[0].context.visitor_type, undefined);
  assert.equal(win.localStorage.length, 0);
  assert.equal(win.sessionStorage.length, 0);
  client.destroy();
  const next = new AnalyticsClient(config, win);
  await next.flush();
  assert.notEqual(events().at(-1).context.session.id, id);
  next.destroy();
});

test('session acquisition stays fixed while page campaign and virtual referrer change', async (t) => {
  const { client, win, events } = fixture(t, { collectCampaigns: true, collectPageTitle: true, collectDeviceInfo: true });
  win.document.title = 'Cart';
  win.history.pushState({}, '', '/cart?utm_source=second&email=private');
  client.track('cart_action');
  await client.flush();
  const page = events().filter((event) => event.name === '$pageview').at(-1);
  assert.equal(page.context.page.referrer, 'https://shop.example/start');
  assert.equal(page.context.page.url, 'https://shop.example/cart');
  assert.equal(page.context.page.title, 'Cart');
  assert.equal(page.context.campaign.utm_source, 'second');
  assert.equal(page.context.session.campaign.utm_source, 'mail');
  assert.equal(events().at(-1).context.page.referrer, 'https://shop.example/start');
  assert.ok(page.context.device.viewport_width > 0);
  assert.ok(!JSON.stringify(events()).includes('email=private'));
});

test('optional query and hash routes emit without copying arbitrary query values', async (t) => {
  const { client, win, events } = fixture(t, { trackQueryChanges: true, hashRouting: true });
  win.history.pushState({}, '', '/start?secret=hidden');
  win.history.pushState({}, '', '/start#/catalog?token=hidden');
  win.history.pushState({}, '', '/start#/cart?token=hidden');
  await client.flush();
  const pages = events().filter((event) => event.name === '$pageview');
  assert.equal(pages.length, 4);
  assert.equal(pages.at(-1).context.page.url, 'https://shop.example/start#/cart');
  assert.equal(pages.at(-1).context.page.referrer, 'https://shop.example/start#/catalog');
  assert.ok(!JSON.stringify(events()).includes('hidden'));
});

test('scroll milestones fire once per virtual page and ignore short pages', async (t) => {
  const { client, win, events } = fixture(t, { enhancedMeasurement: { scroll: [25, 50, 90] } });
  Object.defineProperty(win.document.documentElement, 'scrollHeight', { configurable: true, value: 2000 });
  Object.defineProperty(win, 'innerHeight', { value: 500 });
  Object.defineProperty(win, 'scrollY', { configurable: true, value: 1300 });
  win.dispatchEvent(new win.Event('scroll'));
  win.dispatchEvent(new win.Event('scroll'));
  win.history.pushState({}, '', '/next');
  win.dispatchEvent(new win.Event('scroll'));
  await client.flush();
  assert.deepEqual(events().filter((event) => event.name === 'scroll').map((event) => event.properties.percent_scrolled), [25, 50, 90, 25, 50, 90]);
  Object.defineProperty(win.document.documentElement, 'scrollHeight', { value: 200 });
  win.history.pushState({}, '', '/short');
  win.dispatchEvent(new win.Event('scroll'));
  await client.flush();
  assert.equal(events().filter((event) => event.name === 'scroll').length, 6);
});

test('outbound links and downloads use safe metadata, ignore sensitive DOM and do not hijack navigation', async (t) => {
  const { client, win, events } = fixture(t, {}, `
    <a id="external" href="https://other.example/article?token=hidden#secret"><span>Personal text</span></a>
    <a id="download" href="https://files.example/guide.pdf?signature=hidden">Guide</a>
    <a id="local" href="/inside">Inside</a>
    <div data-neksora-ignore><a id="ignored" href="https://other.example/private">Secret</a></div>
    <a id="email" href="mailto:private@example.com">Email</a>`);
  for (const id of ['external', 'download', 'local', 'ignored', 'email']) {
    const element = win.document.querySelector('#' + id + ' span') ?? win.document.getElementById(id);
    const click = new win.MouseEvent('click', { bubbles: true, cancelable: true });
    element.dispatchEvent(click);
    assert.equal(click.defaultPrevented, false);
    // Stop jsdom's deferred navigation without changing the SDK's handler.
    click.preventDefault();
  }
  await client.flush();
  const measured = events().filter((event) => ['click', 'file_download'].includes(event.name));
  assert.equal(measured.length, 2);
  assert.equal(measured[0].properties.link_url, 'https://other.example/article');
  assert.equal(measured[1].properties.file_extension, 'pdf');
  assert.ok(!JSON.stringify(measured).includes('Personal text'));
  assert.ok(!JSON.stringify(measured).includes('hidden'));
});

test('form interactions deduplicate starts per session, capture submit attempts, and exclude password/ignored forms', async (t) => {
  const { client, win, events } = fixture(t, { enhancedMeasurement: { forms: true } }, `
    <form id="contact" action="/contact?secret=hidden"><input id="name" value="Private person"></form>
    <form id="login"><input id="password" type="password" value="secret"></form>
    <form data-neksora-ignore><input id="ignored"></form>`);
  const name = win.document.getElementById('name');
  name.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
  name.dispatchEvent(new win.Event('input', { bubbles: true }));
  win.document.getElementById('contact').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  win.document.getElementById('password').dispatchEvent(new win.Event('input', { bubbles: true }));
  win.document.getElementById('ignored').dispatchEvent(new win.Event('input', { bubbles: true }));
  await client.flush();
  const forms = events().filter((event) => event.name.startsWith('form_'));
  assert.deepEqual(forms.map((event) => event.name), ['form_start', 'form_submit']);
  assert.equal(forms[0].properties.form_id, 'contact');
  assert.equal(forms[0].properties.form_destination, 'https://shop.example/contact');
  assert.ok(!JSON.stringify(forms).includes('Private person'));
});

test('search is opt-in, detects same-path query changes and deduplicates repeated route notifications', async (t) => {
  const { client, win, events } = fixture(t, { enhancedMeasurement: { siteSearch: { parameters: ['q'] } } });
  win.history.pushState({}, '', '/search?q=boots&email=private');
  win.history.replaceState({}, '', '/search?q=boots&email=private');
  win.history.pushState({}, '', '/search?q=shoes');
  await client.flush();
  const search = events().filter((event) => event.name === 'view_search_results');
  assert.deepEqual(search.map((event) => event.properties.search_term), ['boots', 'shoes']);
  assert.ok(!JSON.stringify(search).includes('email=private'));
});

test('engagement counts focused visible time, caps idle gaps and attributes navigation to the prior page', async (t) => {
  const advance = clock(t);
  const { client, win, events } = fixture(t, { engagementTracking: true, engagementIdleTimeoutMs: 1000 });
  win.dispatchEvent(new win.Event('focus'));
  advance(500);
  win.history.pushState({}, '', '/cart');
  advance(2500);
  await client.flush();
  let engagement = events().filter((event) => event.name === 'user_engagement');
  assert.deepEqual(engagement.map((event) => event.properties.engagement_time_msec), [500, 1000]);
  assert.equal(engagement[0].context.page.url, 'https://shop.example/start');
  assert.equal(engagement[1].context.page.url, 'https://shop.example/cart');
  win.dispatchEvent(new win.Event('blur'));
  advance(5000);
  await client.flush();
  assert.equal(events().filter((event) => event.name === 'user_engagement').length, 2);
  win.dispatchEvent(new win.Event('focus'));
  advance(300);
  Object.defineProperty(win.document, 'visibilityState', { configurable: true, value: 'hidden' });
  win.document.dispatchEvent(new win.Event('visibilitychange'));
  await client.flush();
  advance(5000);
  win.dispatchEvent(new win.Event('pagehide'));
  await client.flush();
  engagement = events().filter((event) => event.name === 'user_engagement');
  assert.equal(engagement.length, 3);
  assert.equal(engagement.at(-1).properties.engagement_time_msec, 300);
});

test('HTML5 video deduplicates start/progress/completion, strips source query and skips seeks', async (t) => {
  const { client, win, events } = fixture(t, { enhancedMeasurement: { video: true } }, '<video src="https://media.example/demo.mp4?secret=hidden"></video>');
  const video = win.document.querySelector('video');
  Object.defineProperty(video, 'duration', { value: 100 });
  video.dispatchEvent(new win.Event('play'));
  video.dispatchEvent(new win.Event('play'));
  video.currentTime = 26;
  video.dispatchEvent(new win.Event('timeupdate'));
  video.dispatchEvent(new win.Event('timeupdate'));
  video.currentTime = 80;
  video.dispatchEvent(new win.Event('seeked'));
  video.dispatchEvent(new win.Event('timeupdate'));
  video.dispatchEvent(new win.Event('ended'));
  video.dispatchEvent(new win.Event('ended'));
  await client.flush();
  const media = events().filter((event) => event.name.startsWith('video_'));
  assert.deepEqual(media.map((event) => event.name), ['video_start', 'video_progress', 'video_progress', 'video_complete']);
  assert.deepEqual(media.filter((event) => event.name === 'video_progress').map((event) => event.properties.video_percent), [10, 25]);
  assert.equal(media[0].properties.video_url, 'https://media.example/demo.mp4');
});

test('YouTube adapter works with a host player and detaches on consent withdrawal without destroying it', async (t) => {
  const { client, win, events } = fixture(t, {}, '<iframe></iframe>');
  let callback;
  let callbackName;
  let currentTime = 0;
  let removed = 0;
  const player = {
    addEventListener(name, fn) { assert.equal(name, 'onStateChange'); assert.equal(typeof fn, 'string'); callbackName = fn; callback = win[fn]; },
    removeEventListener(name, fn) { assert.equal(fn, callbackName); removed++; },
    getCurrentTime: () => currentTime, getDuration: () => 100,
    getVideoUrl: () => 'https://www.youtube.com/watch?v=demo123',
    getPlayerState: () => -1, getIframe: () => win.document.querySelector('iframe'),
  };
  client.attachYouTube(player);
  callback({ data: 1 });
  currentTime = 60;
  callback({ data: 2 });
  callback({ data: 0 });
  await client.flush();
  assert.deepEqual(events().filter((event) => event.name.startsWith('video_')).map((event) => event.name), [
    'video_start', 'video_progress', 'video_progress', 'video_progress', 'video_complete',
  ]);
  client.setConsent(false);
  assert.equal(removed, 1);
  assert.equal(win[callbackName], undefined);
  assert.ok(win.document.querySelector('iframe'));
});

test('validated ecommerce rejects malformed revenue and preserves a complete purchase payload', async (t) => {
  const { client, events } = fixture(t, { autoPageviews: false });
  const purchase = { transaction_id: 'order-1', value: 25, currency: 'USD', items: [{ item_id: 'sku1', price: 12.5, quantity: 2 }] };
  assert.throws(() => client.ecommerce('purchase', { items: purchase.items }), /transaction_id/);
  assert.throws(() => client.ecommerce('purchase', { ...purchase, currency: undefined }), /currency/);
  assert.throws(() => client.ecommerce('purchase', { ...purchase, value: NaN }), /finite/);
  assert.throws(() => client.ecommerce('add_to_cart', { items: [{ item_id: '1', quantity: -1 }] }), /quantity/);
  client.ecommerce('purchase', purchase);
  await client.flush();
  assert.deepEqual(events().at(-1).properties, purchase);
});

test('excluded routes, revoked consent and ignored DOM cannot emit automatic or manual analytics', async (t) => {
  const { client, win, events } = fixture(t, { mode: 'identified', excludePaths: ['/private/'], enhancedMeasurement: { forms: true, siteSearch: true, video: true } }, '<a href="https://other.example">out</a>');
  await client.flush();
  const before = events().length;
  win.history.pushState({}, '', '/private/payment?q=sensitive');
  client.track('blocked');
  win.document.querySelector('a').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  await client.flush();
  assert.equal(events().length, before);
  win.history.pushState({}, '', '/public');
  await client.flush();
  const last = events().at(-1);
  assert.ok(!JSON.stringify(last).includes('/private/'));
  client.setConsent(false);
  assert.equal(win.localStorage.length, 1); // Non-identifying denial marker.
  win.history.pushState({}, '', '/after?q=sensitive');
  client.page(); client.track('blocked');
  await client.flush();
  assert.equal(events().at(-1).event_id, last.event_id);
});

test('custom allowlist does not silently remove built-in measurement fields', async (t) => {
  const { client, win, events } = fixture(t, { propertyAllowlist: ['product_id'], enhancedMeasurement: { siteSearch: true } });
  win.history.pushState({}, '', '/search?q=boots');
  client.track('custom', { product_id: '1', other: 'discard' });
  await client.flush();
  assert.equal(events().find((event) => event.name === 'view_search_results').properties.search_term, 'boots');
  assert.deepEqual(events().at(-1).properties, { product_id: '1' });
});

test('pending CMP resolution preserves stored visitor/session without reading them before consent', async (t) => {
  const { client, win, config, events } = fixture(t, { mode: 'identified' });
  await client.flush();
  const original = events().at(-1);
  client.destroy();
  const stored = Array.from({ length: win.localStorage.length }, (_, i) => [win.localStorage.key(i), win.localStorage.getItem(win.localStorage.key(i))]);
  const prototype = Object.getPrototypeOf(win.localStorage);
  const originalGet = prototype.getItem;
  let reads = 0;
  prototype.getItem = function (...args) { reads++; return originalGet.apply(this, args); };
  const next = new AnalyticsClient({ ...config, consent: 'pending' }, win);
  await next.flush();
  assert.equal(reads, 0);
  assert.equal(win.localStorage.length, 2);
  prototype.getItem = originalGet;
  for (const [key, value] of stored) assert.equal(win.localStorage.getItem(key), value);
  next.setConsent(true);
  await next.flush();
  assert.equal(events().at(-1).anonymous_id, original.anonymous_id);
  assert.equal(events().at(-1).context.session.id, original.context.session.id);
  next.destroy();
});

test('first form interaction initializes its session without duplicating form_start on the next input', async (t) => {
  const advance = clock(t);
  const { client, win, events } = fixture(t, { autoPageviews: false, sessionTimeoutMs: 1000, enhancedMeasurement: { forms: true } }, '<form><input></form>');
  const input = win.document.querySelector('input');
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  await client.flush();
  assert.equal(events().filter((event) => event.name === 'form_start').length, 1);
  advance(1001);
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  await client.flush();
  assert.equal(events().filter((event) => event.name === 'form_start').length, 2);
  assert.equal(events().filter((event) => event.name === 'session_start').length, 2);
});

test('ignored shadow hosts suppress nested link collection', async (t) => {
  const { client, win, events } = fixture(t, {}, '<div id="host" data-neksora-ignore></div>');
  const root = win.document.getElementById('host').attachShadow({ mode: 'open' });
  root.innerHTML = '<a href="https://other.example">hidden</a>';
  const click = new win.MouseEvent('click', { bubbles: true, composed: true, cancelable: true });
  root.querySelector('a').dispatchEvent(click);
  click.preventDefault();
  await client.flush();
  assert.equal(events().filter((event) => event.name === 'click').length, 0);
});

test('collector switches disable automatic measurements without disabling manual tracking', async (t) => {
  const { client, win, events } = fixture(t, { autoPageviews: false, sessionTracking: false, engagementTracking: false, enhancedMeasurement: false }, '<a href="https://other.example">out</a><form><input></form><video></video>');
  const click = new win.MouseEvent('click', { bubbles: true, cancelable: true });
  win.document.querySelector('a').dispatchEvent(click); click.preventDefault();
  win.document.querySelector('input').dispatchEvent(new win.Event('input', { bubbles: true }));
  win.document.querySelector('video').dispatchEvent(new win.Event('play'));
  win.history.pushState({}, '', '/search?q=boots');
  client.track('manual');
  await client.flush();
  assert.deepEqual(events().map((event) => event.name), ['manual']);
});

test('automatic lifecycle and interaction events keep stable IDs and session metadata on retries', async (t) => {
  const advance = clock(t);
  const { client, win, events, requests } = fixture(t, { mode: 'identified' });
  let attempt = 0;
  win.fetch = async (_, init) => {
    requests.push(JSON.parse(init.body));
    return new Response(null, { status: ++attempt === 1 ? 503 : 204 });
  };
  await client.flush();
  advance(120_000);
  await client.flush();
  assert.deepEqual(requests[0].events, requests[1].events);
  assert.equal(events().filter((event) => event.name === 'session_start').length, 2, 'same event appears in both attempts');
  assert.equal(requests[0].events[1].event_id, requests[1].events[1].event_id);
});

test('remote logout clears identity but preserves collection permission', async (t) => {
  const { client, win, events } = fixture(t, { mode: 'identified' });
  client.identify('account-A');
  await client.flush();
  const before = events().at(-1);
  const key = Array.from({ length: win.localStorage.length }, (_, i) => win.localStorage.key(i)).find((key) => key.endsWith(':visitor'));
  win.localStorage.removeItem(key);
  win.localStorage.removeItem(key + ':account');
  win.dispatchEvent(new win.StorageEvent('storage', { key, oldValue: before.anonymous_id, newValue: null }));
  client.track('after-remote-logout');
  await client.flush();
  assert.equal(events().at(-1).name, 'after-remote-logout');
  assert.equal(events().at(-1).user_id, undefined);
  assert.notEqual(events().at(-1).anonymous_id, before.anonymous_id);
});

test('JS configuration rejects invalid collectors before patching browser navigation', (t) => {
  const { win, config, client } = fixture(t);
  client.destroy();
  const push = win.history.pushState;
  for (const extra of [
    { enhancedMeasurement: true }, { enhancedMeasurement: { scroll: [101] } },
    { enhancedMeasurement: { forms: 'yes' } }, { enhancedMeasurement: { siteSearch: { parameters: [12] } } },
    { collectPageTitle: 'yes' }, { excludePaths: 'private' },
  ]) {
    assert.throws(() => new AnalyticsClient({ ...config, ...extra }, win));
    assert.equal(win.history.pushState, push);
  }
});

test('engagement does not create an unidentified session before the first explicit event', async (t) => {
  const advance = clock(t);
  const { client, win, events } = fixture(t, { autoPageviews: false, engagementTracking: true, enhancedMeasurement: false });
  win.dispatchEvent(new win.Event('focus'));
  advance(5000);
  await client.flush();
  assert.deepEqual(events(), []);
  client.page();
  advance(1000);
  await client.flush();
  assert.equal(events().at(-1).name, 'user_engagement');
  assert.equal(events().at(-1).context.session.id, events()[0].context.session.id);
});

test('timezone is attached to every event and can be disabled without changing timestamps', async (t) => {
  const { client, events } = fixture(t);
  client.track('timezone_probe');
  await client.flush();
  for (const event of events()) {
    assert.equal(event.context.timezone, new Intl.DateTimeFormat().resolvedOptions().timeZone);
    // JSON serialization normalizes UTC's negative zero to zero.
    assert.equal(event.context.timezone_offset_minutes, -new Date().getTimezoneOffset() || 0);
    assert.ok(event.timestamp.endsWith('Z'));
  }
  const disabled = fixture(t, { collectTimezone: false });
  await disabled.client.flush();
  assert.equal(disabled.events()[0].context.timezone, undefined);
  assert.equal(disabled.events()[0].context.timezone_offset_minutes, undefined);
});

test('device context distinguishes Android tablets and iPad desktop agents and reports versions', async (t) => {
  const { win, client, events } = fixture(t, { collectDeviceInfo: true, autoPageviews: false });
  Object.defineProperty(win.navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Linux; Android 14; Tablet) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36' });
  client.track('android_tablet');
  await client.flush();
  assert.equal(events().at(-1).context.device.type, 'tablet');
  assert.equal(events().at(-1).context.device.os_version, '14');
  assert.equal(events().at(-1).context.device.browser_version, '130.0.0.0');
  Object.defineProperty(win.navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15' });
  Object.defineProperty(win.navigator, 'maxTouchPoints', { value: 5 });
  client.track('ipad_desktop_agent');
  await client.flush();
  const device = events().at(-1).context.device;
  assert.equal(device.type, 'tablet');
  assert.equal(device.os, 'iOS');
  assert.equal(device.browser, 'Safari');
  assert.equal(device.os_version, undefined, 'Desktop-style iPad UA does not expose its iOS version');
  assert.equal(device.touch, true);
  assert.ok(device.pixel_ratio > 0);
});
