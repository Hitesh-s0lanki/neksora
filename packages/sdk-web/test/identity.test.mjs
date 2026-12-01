import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { AnalyticsClient } from '../dist/index.js';

function fixture(t, extra = {}) {
  const dom = new JSDOM('', { url: 'https://shop.example/' });
  const win = dom.window;
  const events = [];
  win.fetch = async (_, init) => { events.push(...JSON.parse(init.body).events); return new Response(null, { status: 204 }); };
  const options = { projectKey: 'pk_identity', endpoint: 'https://events.example/v1/batch', mode: 'identified', autoPageviews: false,
    enhancedMeasurement: false, engagementTracking: false, flushIntervalMs: 60000, ...extra };
  const clients = [];
  const create = () => { const client = new AnalyticsClient(options, win); clients.push(client); return client; };
  t.after(() => { clients.forEach(c => c.destroy()); win.close(); });
  return { win, events, create, options };
}

test('account changes across reload rotate visitor and session without inheriting a group', async t => {
  const { create, events } = fixture(t);
  const first = create(); first.identify('account-A'); first.group('team-A'); await first.flush();
  const previous = events.at(-1); first.destroy();
  const next = create(); next.identify('account-B'); await next.flush();
  assert.notEqual(events.at(-1).anonymous_id, previous.anonymous_id);
  assert.notEqual(events.at(-1).context.session.id, previous.context.session.id);
  assert.equal(events.at(-1).user_id, 'account-B');
  assert.equal(events.at(-1).group_id, undefined);
});

test('separate devices keep their visitor and session IDs but share the application account ID', async t => {
  const a = fixture(t), b = fixture(t);
  const first = a.create(), second = b.create();
  first.identify('same-account'); second.identify('same-account');
  await Promise.all([first.flush(), second.flush()]);
  assert.equal(a.events.at(-1).user_id, b.events.at(-1).user_id);
  assert.notEqual(a.events.at(-1).anonymous_id, b.events.at(-1).anonymous_id);
  assert.notEqual(a.events.at(-1).context.session.id, b.events.at(-1).context.session.id);
});

test('continuous activity rotates sessions at 24 hours without rotating the visitor', async t => {
  const real = Date.now; let now = real(); Date.now = () => now;
  t.after(() => { Date.now = real; });
  const { create, events } = fixture(t), client = create();
  client.track('start'); await client.flush(); const original = events.at(-1);
  for (let hour = 0; hour < 24; hour++) for (let minute = 0; minute < 60; minute += 20) {
    now += 20 * 60000; client.track('active'); await client.flush();
  }
  assert.notEqual(events.at(-1).context.session.id, original.context.session.id);
  assert.equal(events.at(-1).anonymous_id, original.anonymous_id);
  assert.equal(events.filter(e => e.name === 'session_start').length, 2);
});

test('explicit email collection only passes identify traits, normalizes aliases, and supports removal', async t => {
  const { create, events } = fixture(t, { collectUserEmail: true }), client = create();
  client.identify('user-A', { $email: ' Case.Sensitive@EXAMPLE.COM ', nested: { email: 'hidden@example.com' } });
  client.track('custom', { email: 'hidden@example.com' });
  client.identify('user-A', { email: null }); await client.flush();
  const identify = events.filter(e => e.type === 'identify');
  assert.equal(identify[0].properties.email, 'Case.Sensitive@example.com');
  assert.equal(identify[0].properties.nested.email, '[REDACTED]');
  assert.equal(events.find(e => e.name === 'custom').properties.email, '[REDACTED]');
  assert.equal(identify[1].properties.email, null);
  assert.equal(identify[0].properties.$email, undefined);
});

test('email defaults, explicit redaction and property allowlists cannot be bypassed', async t => {
  for (const options of [{}, { collectUserEmail: true, redactKeys: ['email'] }, { collectUserEmail: true, propertyAllowlist: ['plan'] }]) {
    const { create, events } = fixture(t, options), client = create();
    client.identify('user-A', { $email: 'hidden@example.com' }); await client.flush();
    assert.ok(!JSON.stringify(events).includes('hidden@example.com'));
  }
});

test('invalid identification and reserved properties cannot mutate an existing identity', async t => {
  const { create, events } = fixture(t, { collectUserEmail: true }), client = create();
  client.identify('user-A'); await client.flush(); const id = client.getAnonymousId();
  for (const traits of [{ email: 'bad' }, { email: 'a\u0085@example.com' }, { email: 'a@example.com', $email: 'b@example.com' }, { $session_id: crypto.randomUUID() }, []]) {
    assert.throws(() => client.identify('user-B', traits));
    assert.equal(client.getUserId(), 'user-A'); assert.equal(client.getAnonymousId(), id);
  }
  assert.throws(() => client.track('fake', { $user_id: 'other' }));
  assert.equal(events.at(-1).user_id, 'user-A');
});

test('cross-tab withdrawal uses a distinct marker and suppresses stale queued events', async t => {
  const { create, win, events } = fixture(t), client = create();
  client.identify('user-A'); await client.flush();
  client.track('must-drop'); const count = events.length;
  const key = Object.keys(win.localStorage).find(k => k.endsWith(':visitor'));
  win.localStorage.setItem(key + ':consent', 'denied');
  win.dispatchEvent(new win.StorageEvent('storage', { key: key + ':consent', newValue: 'denied' }));
  client.track('must-block'); await client.flush();
  assert.equal(events.length, count); assert.equal(client.getUserId(), undefined);
  client.setConsent(true); client.track('enabled'); await client.flush();
  assert.equal(events.at(-1).name, 'enabled');
});

test('read-only getters do not allocate identities or read storage before pending consent', t => {
  const { create, win } = fixture(t, { consent: 'pending' }), client = create();
  assert.equal(client.getSessionId(), undefined); assert.equal(client.getAnonymousId(), undefined); assert.equal(client.getUserId(), undefined);
  assert.equal(win.localStorage.length, 0);
});

test('Web Locks capture keeps event identity snapshots and page context through async login', async t => {
  const { create, win, events } = fixture(t);
  let serial = Promise.resolve();
  Object.defineProperty(win.navigator, 'locks', { value: { request: (_name, fn) => { const next = serial.then(fn); serial = next; return next; } } });
  const client = create(); client.track('before-login'); client.identify('user-A');
  win.history.pushState({}, '', '/checkout'); client.track('after-login'); await client.flush();
  assert.equal(events.find(e => e.name === 'before-login').user_id, undefined);
  assert.equal(events.find(e => e.name === 'after-login').user_id, 'user-A');
  assert.equal(events.find(e => e.name === 'before-login').context.page.url, 'https://shop.example/');
  assert.equal(events.find(e => e.name === 'after-login').context.page.url, 'https://shop.example/checkout');
});

test('write-only storage failures retain a stable in-memory visitor and account', async t => {
  const { create, win, events } = fixture(t);
  const proto = Object.getPrototypeOf(win.localStorage), original = proto.setItem;
  proto.setItem = () => { throw new Error('quota'); };
  t.after(() => { proto.setItem = original; });
  const client = create(); client.identify('user-A'); client.track('one'); client.track('two'); await client.flush();
  assert.equal(new Set(events.map(e => e.anonymous_id)).size, 1);
  assert.ok(events.every(e => e.user_id === 'user-A'));
});

test('a queued Web Locks capture rechecks logout generation before using its user snapshot', async t => {
  const { create, win, events } = fixture(t), client = create();
  client.identify('account-A'); await client.flush();
  let release;
  Object.defineProperty(win.navigator, 'locks', { configurable: true, value: { request: (_name, fn) => new Promise(resolve => { release = () => resolve(fn()); }) } });
  client.track('stale-account-event');
  await new Promise(resolve => setImmediate(resolve));
  const visitorKey = Object.keys(win.localStorage).find(k => k.endsWith(':visitor'));
  // No storage event: the queued capture itself must detect the remote reset.
  win.localStorage.removeItem(visitorKey); win.localStorage.removeItem(visitorKey + ':account');
  release(); await client.flush();
  assert.ok(!events.some(e => e.name === 'stale-account-event'));
  assert.equal(client.getUserId(), undefined);
});
