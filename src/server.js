import { createServer } from 'node:http';
import { budget } from './budget.js';

import { handleSnapshotRoute } from './snapshot-route.js';

export function makeServer({snapshotStoreUrl} = {}) {
  const counts = new Map();
  let draining = false;
  const server = createServer({requestTimeout: 10000, headersTimeout: 5000}, async (req, res) => {
    const reply = (code, body, type = 'application/json') => {
      counts.set(code, (counts.get(code) ?? 0) + 1);
      res.writeHead(code, {'Content-Type': type, 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'"});
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    const route = req.method + ' ' + req.url;
    if (route === 'GET /healthz') return reply(200, {alive: true});
    if (route === 'GET /readyz') return reply(draining ? 503 : 200, {ready: !draining});
    if (route === 'GET /metrics') {
      const lines = ['# TYPE budget_http_requests_total counter'];
      for (const [code, n] of counts) lines.push('budget_http_requests_total{code="' + code + '"} ' + n);
      return reply(200, lines.join('\n') + '\n', 'text/plain; version=0.0.4');
    }
    if (req.url === '/v1/snapshots' && snapshotStoreUrl) return handleSnapshotRoute(req, reply, snapshotStoreUrl);
    if (req.url !== '/v1/budget') return reply(404, {error:'unknown route'});
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return reply(405, {error:'POST required'});
    }
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
      return reply(415, {error:'JSON required'});
    let size = 0;
    const chunks = [];
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) return reply(413, {error:'body too large'});
        chunks.push(chunk);
      }
      const result = budget(JSON.parse(Buffer.concat(chunks).toString()));
      return result ? reply(200, result) : reply(422, {error:'invalid counts or target'});
    } catch {
      if (!res.destroyed) reply(400, {error:'invalid JSON'});
    }
  });
  server.drain = () => { draining = true; };
  return server;
}

if (import.meta.main) {
  const server = makeServer({snapshotStoreUrl: process.env.SNAPSHOT_STORE_URL});
  server.listen(8080, '0.0.0.0', () => console.log('Listening on 8080'));
  process.once('SIGTERM', () => {
    server.drain();
    setTimeout(() => server.close(), 3000);
    setTimeout(() => process.exit(1), 15000).unref();
  });
}
