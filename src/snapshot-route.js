import { budget } from './budget.js';

export async function readBudget(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    return { status: 415, error: 'JSON required' };
  let size = 0;
  const chunks = [];
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 4096) return { status: 413, error: 'body too large' };
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString());
    return budget(input) ? { input } : { status: 422, error: 'invalid counts or target' };
  } catch {
    return { status: 400, error: 'invalid JSON' };
  }
}

export async function handleSnapshotRoute(req, reply, baseUrl) {
  if (!['GET', 'POST'].includes(req.method)) return reply(405, {error: 'GET or POST required'});
  let body;
  if (req.method === 'POST') {
    const {input, status, error} = await readBudget(req);
    if (!input) return reply(status, {error});
    body = JSON.stringify(input);
  }
  try {
    const response = await fetch(new URL('/snapshots', baseUrl), {
      method: req.method, body, signal: AbortSignal.timeout(3000), redirect: 'error',
      headers: body ? {'Content-Type': 'application/json'} : {}
    });
    if (!response.ok) return reply(503, {error: 'snapshot store unavailable'});
    return reply(response.status, await response.json());
  } catch {
    return reply(503, {error: 'snapshot store unavailable'});
  }
}
