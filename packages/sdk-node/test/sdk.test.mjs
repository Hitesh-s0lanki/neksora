import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { createRequire } from 'node:module';
import { createAnalytics, DeliveryError } from '../dist/esm/index.js';

const writeKey = 'sk_' + 'a'.repeat(64);
function setup(t, options = {}, respond) {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    const payload = JSON.parse(init.body); requests.push({ url, init, payload });
    return respond ? respond(requests.length, payload, init) : accepted(payload.events.length);
  };
  t.after(() => { globalThis.fetch = original; });
  const diagnostics = [];
  const client = createAnalytics({ writeKey, endpoint: 'https://events.example/v1/server/batch', flushIntervalMs: 60000,
    retryBaseDelayMs: 1, maxRetries: 2, onDiagnostic: (value) => diagnostics.push(value), ...options });
  return { client, requests, diagnostics };
}
const accepted = (count, suppressed = 0) => new Response(JSON.stringify({ status: 'accepted', accepted: count - suppressed, suppressed }), { status: 202 });

test('runs in Node without browser globals; ESM and CommonJS exports work', async (t) => {
  assert.equal(typeof window, 'undefined');
  const cjs = createRequire(import.meta.url)('../dist/cjs/index.js');
  assert.equal(typeof cjs.createAnalytics, 'function');
  const { client, requests } = setup(t);
  client.track({ userId: 'customer-1', event: 'paid' });
  await client.shutdown();
  assert.equal(requests[0].payload.sdk.name, '@neksora/sdk-node');
  assert.deepEqual(requests[0].payload.events[0].context, {});
  assert.equal(requests[0].payload.project_key, undefined);
  assert.equal(requests[0].init.headers.Authorization, 'Bearer ' + writeKey);
});

test('identities and context are per call and snapshotted across concurrent requests', async (t) => {
  const { client, requests } = setup(t);
  const context = { timezone: 'Asia/Kolkata', timezone_offset_minutes: 330 };
  client.track({ userId: 'alice', anonymousId: crypto.randomUUID(), event: 'one', context });
  context.timezone = 'UTC';
  client.identify({ userId: 'bob', traits: { plan: 'pro' } });
  client.group({ userId: 'carol', groupId: 'org-3' });
  await Promise.all([client.flush(), client.flush(), client.flush()]);
  const events = requests.flatMap((request) => request.payload.events);
  assert.deepEqual(events.map((event) => event.user_id), ['alice', 'bob', 'carol']);
  assert.equal(events[0].context.timezone, 'Asia/Kolkata');
  assert.equal(events[1].group_id, undefined);
  assert.equal(events[2].group_id, 'org-3');
  assert.equal(new Set(events.map((event) => event.event_id)).size, 3);
});

test('redacts nested secrets, strips URL query/credentials, supports explicit visitor context', async (t) => {
  const { client, requests } = setup(t, { redactKeys: ['private_field'] });
  client.track({ userId: 'one', event: 'probe', clientIP: '8.8.8.8',
    context: { page: { url: 'https://user:secret@example.com/path?email=hidden#fragment' } },
    properties: { password: 'never-send', nested: [{ access_token: 'never-send' }], private_field: 'never-send' } });
  await client.flush();
  const wire = requests[0].payload.events[0];
  assert.ok(!JSON.stringify(wire).includes('never-send'));
  assert.equal(wire.properties.nested[0].access_token, '[REDACTED]');
  assert.equal(wire.context.page.url, 'https://example.com/path');
  assert.equal(wire.client_ip, '8.8.8.8');
  assert.equal(wire.context.ip, undefined);
});

test('disabled calls collect nothing; anonymous calls cannot carry identity', async (t) => {
  const { client, requests } = setup(t);
  assert.equal(client.track({ consent: false, userId: 'one', event: 'off' }), undefined);
  assert.throws(() => client.track({ mode: 'anonymous', userId: 'bad', event: 'bad' }));
  client.track({ mode: 'anonymous', event: 'aggregate' });
  await client.flush();
  assert.equal(requests[0].payload.events[0].user_id, undefined);
  assert.equal(requests[0].payload.events[0].mode, 'anonymous');
});

test('flush drains multiple bounded batches without duplicating concurrent flushes', async (t) => {
  const { client, requests, diagnostics } = setup(t);
  for (let i = 0; i < 121; i++) client.track({ userId: 'user-' + i, event: 'batch' });
  await Promise.all([client.flush(), client.flush()]);
  assert.equal(client.pending, 0);
  assert.ok(requests.every((request) => request.payload.events.length <= 50));
  assert.equal(requests.flatMap((request) => request.payload.events).length, 121);
  assert.equal(diagnostics.filter((event) => event.code === 'accepted').reduce((sum, event) => sum + event.count, 0), 121);
});

test('network retry preserves exact event IDs and properties', async (t) => {
  const { client, requests } = setup(t, {}, (count, body) => { if (count === 1) throw new Error('connection lost'); return accepted(body.events.length); });
  const eventId = crypto.randomUUID();
  client.track({ eventId, userId: 'one', event: 'stable', properties: { value: 12 } });
  await client.flush();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].payload.events, requests[1].payload.events);
  assert.equal(requests[1].payload.events[0].event_id, eventId);
});

test('permanent failures retain unsent events and never expose credentials', async (t) => {
  let fail = true;
  const { client, requests } = setup(t, {}, (_, body) => fail ? new Response(writeKey, { status: 401 }) : accepted(body.events.length));
  client.track({ userId: 'one', event: 'auth' });
  await assert.rejects(client.flush(), (error) => error instanceof DeliveryError && error.status === 401 && !String(error).includes(writeKey));
  assert.equal(requests.length, 1);
  assert.equal(client.pending, 1);
  assert.ok(!JSON.stringify(client).includes(writeKey));
  assert.ok(!inspect(client, { showHidden: true }).includes(writeKey));
  fail = false;
  await client.shutdown();
  assert.equal(client.pending, 0);
});

test('429 retries honor Retry-After', async (t) => {
  const times = [];
  const { client } = setup(t, {}, (count, body) => {
    times.push(Date.now());
    return count === 1 ? new Response(null, { status: 429, headers: { 'Retry-After': '0.025' } }) : accepted(body.events.length);
  });
  client.track({ userId: 'one', event: 'rate' });
  await client.flush();
  assert.ok(times[1] - times[0] >= 20);
});

test('Retry-After exceeding the flush deadline rejects promptly and retains events', async (t) => {
  const { client, requests } = setup(t, { flushTimeoutMs: 50 }, () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }));
  client.track({ userId: 'one', event: 'deadline' });
  await assert.rejects(client.flush(), (error) => error.code === 'flush_deadline');
  assert.equal(client.pending, 1);
  assert.equal(requests.length, 1);
});

test('request timeouts are bounded, reject flush, and keep the batch', async (t) => {
  const { client } = setup(t, { requestTimeoutMs: 10, maxRetries: 0 }, (_, __, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))));
  client.track({ userId: 'one', event: 'timeout' });
  await assert.rejects(client.flush(), (error) => error.code === 'network_or_timeout');
  assert.equal(client.pending, 1);
});

test('invalid or oversized success responses cannot remove a batch', async (t) => {
  for (const response of [JSON.stringify({ accepted: 99, suppressed: 0 }), 'x'.repeat(9000)]) {
    const { client } = setup(t, { maxRetries: 0 }, () => new Response(response, { status: 202 }));
    client.track({ userId: 'one', event: 'receipt' });
    await assert.rejects(client.flush());
    assert.equal(client.pending, 1);
  }
});

test('shutdown seals collection, drains once, and is safe to call concurrently', async (t) => {
  const { client, requests } = setup(t);
  client.track({ userId: 'one', event: 'last' });
  const pending = client.shutdown();
  assert.equal(client.shutdown(), pending);
  assert.throws(() => client.track({ userId: 'two', event: 'too_late' }), /shutting down/);
  await pending;
  assert.equal(requests.length, 1);
  assert.deepEqual(await client.flush(), { accepted: 0, suppressed: 0 });
});

test('accepted suppression is terminal delivery; diagnostic callback failures are isolated', async (t) => {
  const { client } = setup(t, { onDiagnostic: () => { throw new Error('application callback'); } }, (_, body) => accepted(body.events.length, 1));
  client.track({ userId: 'one', event: 'deleted' });
  assert.deepEqual(await client.flush(), { accepted: 0, suppressed: 1 });
  assert.equal(client.pending, 0);
});

test('invalid inputs and queue overflow fail before network transmission', async (t) => {
  const { client, requests } = setup(t, { maxQueueSize: 1 });
  for (const input of [
    { event: 'missing_identity' }, { userId: 'a\0b', event: 'nul' }, { userId: 'one', event: '界'.repeat(67) },
    { userId: 'one', event: 'geo', context: { geo: { country: 'spoof' } } },
    { userId: 'one', event: 'ip', clientIP: 'not-an-ip' }, { userId: 'one', event: 'future', timestamp: new Date(Date.now() + 600000) },
  ]) assert.throws(() => client.track(input));
  const eventId = crypto.randomUUID();
  client.track({ eventId, userId: 'one', event: 'queued' });
  assert.throws(() => client.track({ eventId, userId: 'one', event: 'duplicate' }));
  assert.throws(() => client.track({ userId: 'two', event: 'overflow' }), /queue is full/);
  await client.flush();
  assert.equal(requests[0].payload.events.length, 1);
});

test('byte budgets account for UTF-8 and split batches safely', async (t) => {
  const { client, requests } = setup(t, { maxBatchBytes: 2048 });
  for (let i = 0; i < 12; i++) client.track({ userId: 'one', event: 'unicode', properties: { value: '界'.repeat(200) } });
  await client.flush();
  assert.ok(requests.length > 1);
  assert.ok(requests.every((request) => Buffer.byteLength(request.init.body) <= 2048));
});

test('email opt-in is restricted to per-call identify traits and system properties are reserved', async t => {
  const { client, requests } = setup(t, { collectUserEmail: true });
  client.identify({ userId: 'alice', traits: { $email: ' Alice@EXAMPLE.COM ' } });
  client.track({ userId: 'bob', event: 'other', properties: { email: 'private@example.com' } });
  client.identify({ userId: 'alice', traits: { email: null } });
  assert.throws(() => client.track({ userId: 'alice', event: 'bad', properties: { $session_id: crypto.randomUUID() } }));
  assert.throws(() => client.identify({ userId: 'bob', traits: { email: 'bad' } }));
  await client.shutdown();
  const events = requests.flatMap(r => r.payload.events);
  assert.equal(events[0].properties.email, 'Alice@example.com');
  assert.equal(events[1].properties.email, '[REDACTED]');
  assert.equal(events[1].user_id, 'bob');
  assert.equal(events[2].properties.email, null);
});
