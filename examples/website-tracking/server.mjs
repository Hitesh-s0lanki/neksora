// Loopback-only live pipeline demo, with explicit memory mode for isolated SDK tests.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';

try { loadEnvFile(new URL('../../.env', import.meta.url)); }
catch (error) { if (error.code !== 'ENOENT') throw new Error('Cannot load the demo environment file'); }

const mode = process.env.SDK_DEMO_MODE ?? 'live';
if (!['live', 'memory'].includes(mode)) throw new Error('SDK_DEMO_MODE must be live or memory');
const live = mode === 'live';
const hostedScript = 'https://neksora.hiteshsolanki4623.workers.dev/tracker.js';
const scriptURL = process.env.SDK_DEMO_SCRIPT_URL || '/tracker.js';
const privacyMode = process.env.SDK_DEMO_PRIVACY_MODE ?? 'identified';
if (!['anonymous', 'identified'].includes(privacyMode)) throw new Error('SDK_DEMO_PRIVACY_MODE must be anonymous or identified');
const endpoint = process.env.SDK_DEMO_INGESTION_URL ?? 'http://127.0.0.1:8080/v1/batch';
const projectKey = live ? process.env.NEKSORA_TEST_PROJECT_KEY : 'pk_demo';
const projectID = process.env.NEKSORA_TEST_PROJECT_ID;
if (live && (!projectKey?.startsWith('pk_') || !/^[0-9a-f-]{36}$/i.test(projectID ?? ''))) {
  throw new Error('Set NEKSORA_TEST_PROJECT_KEY and NEKSORA_TEST_PROJECT_ID in .env before running the live demo');
}
const database = process.env.CLICKHOUSE_DATABASE ?? 'neksora';
if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(database)) throw new Error('Invalid ClickHouse database name');
const collector = new URL(endpoint);
if (!['http:', 'https:'].includes(collector.protocol) || collector.username || collector.password) throw new Error('Invalid demo ingestion URL');
const readbackURL = new URL(process.env.SDK_DEMO_CLICKHOUSE_HTTP_URL ||
  `https://${(process.env.CLICKHOUSE_ADDR ?? 'localhost:9440').split(':')[0]}:8443/`);
if (readbackURL.protocol !== 'https:' || readbackURL.username || readbackURL.password) throw new Error('ClickHouse readback requires an HTTPS URL without embedded credentials');

async function processedEvents(visit = '') {
  if (!process.env.CLICKHOUSE_USER || !process.env.CLICKHOUSE_PASSWORD) throw new Error('ClickHouse readback is not configured');
  const url = new URL(readbackURL);
  url.searchParams.set('param_project_id', projectID);
  url.searchParams.set('param_visit',visit);
  url.searchParams.set('max_execution_time', '3');
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${process.env.CLICKHOUSE_USER}:${process.env.CLICKHOUSE_PASSWORD}`).toString('base64') },
    body: `SELECT toString(event_id) AS event_id, timestamp, received_at, schema_version,
      type, name, mode, anonymous_id, user_id, group_id, properties, context
      FROM ${database}.events WHERE project_id = {project_id:UUID} AND environment = 'test'
      AND ({visit:String}='' OR position(JSONExtractString(context,'page','url'),{visit:String})>0)
      ORDER BY received_at DESC, event_id LIMIT 100 FORMAT JSONEachRow`,
    signal: AbortSignal.timeout(5000), redirect: 'error',
  });
  if (!response.ok) throw new Error('ClickHouse readback unavailable');
  const text = (await response.text()).trim();
  return text ? text.split('\n').map((line) => {
    const event = JSON.parse(line);
    event.properties = JSON.parse(event.properties);
    event.context = JSON.parse(event.context);
    return event;
  }) : [];
}

const events = [];
const assets = new Map([
  ['/', { file: new URL(live ? './index.html' : './memory.html', import.meta.url), type: 'text/html; charset=utf-8' }],
  ['/store.css', { file: new URL('./store.css', import.meta.url), type: 'text/css; charset=utf-8' }],
  ['/store.mjs', { file: new URL('./store.mjs', import.meta.url), type: 'text/javascript; charset=utf-8' }],
  ['/tracker.js', { file: new URL('../../packages/sdk-web/dist/tracker.js', import.meta.url), type: 'text/javascript; charset=utf-8' }],
]);

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  // Keep the local credential-backed readback inaccessible through DNS rebinding
  // or cross-site browser requests. This server must remain bound to loopback.
  try {
    const host = new URL('http://' + (request.headers.host ?? 'invalid'));
    if (!['127.0.0.1', 'localhost'].includes(host.hostname) ||
        request.headers['sec-fetch-site'] === 'cross-site') {
      response.writeHead(403).end(); return;
    }
    if (request.method === 'GET' && (assets.has(url.pathname) || url.pathname.startsWith('/demo/'))) {
      const asset = assets.get(url.pathname) ?? assets.get('/');
      let body = await readFile(asset.file);
      if (asset.type.startsWith('text/html')) {
        const config = JSON.stringify({ mode, projectKey, privacyMode,
          endpoint: live ? endpoint : '/v1/batch',
          scriptURL: live ? scriptURL : '/tracker.js',
        }).replaceAll('<', '\\u003c');
        body = body.toString('utf8').replace('/* DEMO_CONFIG */', `window.NEKSORA_DEMO = ${config};`);
        body = body.replace(`src="${hostedScript}"`, `src="${live ? scriptURL.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;') : '/tracker.js'}"`);
      }
      response.writeHead(200, { 'Content-Type': asset.type });
      response.end(body);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/sample.txt') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="sample.txt"' });
      response.end('Sample download for the browser analytics SDK.');
      return;
    }
    if (request.method === 'GET' && url.pathname === '/events') {
      const visit = url.searchParams.get('visit') ?? '';
      if (visit && !/^\/demo\/visit-[0-9a-f-]{36}$/.test(visit)) { response.writeHead(400).end(); return; }
      const result = live ? await processedEvents(visit) : events;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(result));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/v1/batch') {
      if (live) {
        response.writeHead(410, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: 'Use the configured ingestion endpoint; the live demo has no local receiver' }));
        return;
      }
      if (request.headers['content-type'] !== 'application/json') {
        response.writeHead(415).end(); return;
      }
      let size = 0;
      const chunks = [];
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 48_000) { response.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const batch = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (batch.project_key !== 'pk_demo' || !Array.isArray(batch.events) || !batch.events.length ||
        batch.events.some((event) => !event || typeof event.event_id !== 'string' || typeof event.name !== 'string' || event.consent?.analytics !== true)) {
        response.writeHead(400).end(); return;
      }
      const existing = new Set(events.map((event) => event.event_id));
      for (const event of batch.events) {
        if (!existing.has(event.event_id)) {
          existing.add(event.event_id);
          events.push(event);
        }
      }
      events.splice(0, Math.max(0, events.length - 100));
      console.log(`Received ${batch.events.length} event(s); ${events.length} retained in memory`);
      response.writeHead(204).end();
      return;
    }
    response.writeHead(404).end();
  } catch {
    if (!response.headersSent) response.writeHead(live ? 503 : 400, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: live ? 'Processed events unavailable; check ClickHouse settings and worker status' : 'Invalid demo request' }));
  }
});

const port = Number(process.env.SDK_DEMO_PORT ?? 3000);
server.listen(port, '127.0.0.1', () => {
  console.log(`SDK demo: http://127.0.0.1:${server.address().port}`);
  console.log(live ? `Live pipeline: ${scriptURL} → ${endpoint} → JetStream → worker → ClickHouse` : 'Events are kept in memory only. This receiver is for isolated SDK tests.');
});
