// Development receiver only: no authentication, durable storage, or tenant isolation.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const events = [];
const assets = new Map([
  ['/', { file: new URL('./index.html', import.meta.url), type: 'text/html; charset=utf-8' }],
  ['/tracker.js', { file: new URL('../../packages/sdk-web/dist/tracker.js', import.meta.url), type: 'text/javascript; charset=utf-8' }],
]);

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (request.method === 'GET' && (assets.has(url.pathname) || url.pathname.startsWith('/demo/'))) {
      const asset = assets.get(url.pathname) ?? assets.get('/');
      response.writeHead(200, { 'Content-Type': asset.type });
      response.end(await readFile(asset.file));
      return;
    }
    if (request.method === 'GET' && url.pathname === '/sample.txt') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="sample.txt"' });
      response.end('Sample download for the browser analytics SDK.');
      return;
    }
    if (request.method === 'GET' && url.pathname === '/events') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(events));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/v1/batch') {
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
    if (!response.headersSent) response.writeHead(400);
    response.end();
  }
});

const port = Number(process.env.SDK_DEMO_PORT ?? 3000);
server.listen(port, '127.0.0.1', () => {
  console.log(`SDK demo: http://127.0.0.1:${server.address().port}`);
  console.log('Events are kept in memory only. This receiver is for local development.');
});
