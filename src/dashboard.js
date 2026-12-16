import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const types = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']]
]);
const hosts = new Set(['127.0.0.1:8082', 'localhost:8082']);
export function makeDashboard(apiUrl) {
  const assets = new Map([...types].map(([url, [name, type]]) => [
    url, [readFileSync(new URL('./dashboard/' + name, import.meta.url)), type]
  ]));
  return createServer({requestTimeout: 8000, headersTimeout: 4000}, async (req, res) => {
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"});
      res.end(body);
    };
    if (!hosts.has(req.headers.host)) return send(403, '{"error":"unexpected host"}');
    const asset = req.method === 'GET' ? assets.get(req.url) : null;
    if (asset) return send(200, ...asset);
    if (!['/v1/budget', '/v1/snapshots'].includes(req.url)) return send(404, '{"error":"unknown route"}');
    if (req.method !== 'POST' && !(req.method === 'GET' && req.url === '/v1/snapshots'))
      return send(405, '{"error":"method not allowed"}');
    if (req.method === 'POST' && req.headers.origin !== 'http://' + req.headers.host)
      return send(403, '{"error":"same-origin request required"}');
    if (req.method === 'POST' && req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
      return send(415, '{"error":"JSON required"}');
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) return send(413, '{"error":"body too large"}');
        chunks.push(chunk);
      }
      const body = req.method === 'POST' ? Buffer.concat(chunks) : undefined;
      const response = await fetch(new URL(req.url, apiUrl), {method: req.method, body,
        headers: body ? {'Content-Type': 'application/json'} : {},
        redirect: 'error', signal: AbortSignal.timeout(5000)});
      return send(response.status, await response.text());
    } catch {
      if (!res.destroyed) return send(502, '{"error":"API unavailable"}');
    }
  });
}

if (import.meta.main) {
  const server = makeDashboard(process.env.BUDGET_API_URL ?? 'http://api:8080');
  server.listen(8082, '0.0.0.0');
  process.once('SIGTERM', () => server.close());
}
