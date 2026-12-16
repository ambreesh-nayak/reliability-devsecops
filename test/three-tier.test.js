import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeServer } from '../src/server.js';
import { makeSnapshotStore } from '../src/snapshots.js';
import { makeDashboard } from '../src/dashboard.js';

async function start(server, port = 0) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function stop(server) {
  if (!server.listening) return;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

function send(port, path, {body, host = 'localhost:8082', origin = 'http://localhost:8082'} = {}) {
  return new Promise((resolve, reject) => {
    const headers = {host};
    const data = body ? JSON.stringify(body) : undefined;
    if (data) {
      headers.origin = origin;
      headers['content-type'] = 'application/json';
      headers['content-length'] = Buffer.byteLength(data);
    }
    const req = request({host: '127.0.0.1', port, path, method: data ? 'POST' : 'GET', headers, agent: false, timeout: 6000}, res => {
      let content = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { content += chunk; });
      res.on('error', reject);
      res.on('end', () => resolve({status: res.statusCode, content, headers: res.headers}));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('test request timed out')));
    req.end(data);
  });
}

const counts = {total: 10000, failed: 7, targetBps: 9990};
test('explicit save persists across data service restart while calculation stays stateless', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'budget-test-'));
  const servers = [];
  t.after(async () => {
    await Promise.all(servers.map(stop));
    await rm(dir, {recursive: true, force: true});
  });
  const path = join(dir, 'snapshots.sqlite');
  const store = makeSnapshotStore(path);
  servers.push(store);
  const storePort = await start(store);
  const api = makeServer({snapshotStoreUrl: 'http://127.0.0.1:' + storePort});
  servers.push(api);
  const apiPort = await start(api);
  const dashboard = makeDashboard('http://127.0.0.1:' + apiPort);
  servers.push(dashboard);
  const port = await start(dashboard);

  const page = await send(port, '/');
  assert.equal(page.status, 200);
  assert.match(page.content, /SLO error budget/);
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal((await send(port, '/', {host: 'untrusted.invalid'})).status, 403);
  assert.equal((await send(port, '/v1/snapshots', {body: counts, origin: 'http://untrusted.invalid'})).status, 403);
  assert.equal((await send(port, '/v1/snapshots', {body: {...counts, failed: -1}})).status, 422);
  const calculation = await send(port, '/v1/budget', {body: counts});
  assert.equal(calculation.status, 200);
  assert.equal(JSON.parse(calculation.content).remaining, 3);
  assert.deepEqual(JSON.parse((await send(port, '/v1/snapshots')).content), []);

  const saved = await send(port, '/v1/snapshots', {body: counts});
  assert.equal(saved.status, 201);
  const snapshot = JSON.parse(saved.content);
  assert.equal(snapshot.result.remaining, 3);
  assert.deepEqual(snapshot.input, counts);
  await stop(store);
  assert.equal((await send(port, '/v1/snapshots')).status, 503);
  assert.equal((await send(port, '/v1/budget', {body: counts})).status, 200);

  const restarted = makeSnapshotStore(path);
  servers.push(restarted);
  await start(restarted, storePort);
  assert.deepEqual(JSON.parse((await send(port, '/v1/snapshots')).content), [snapshot]);
});

test('production-default API does not expose snapshots', async t => {
  const api = makeServer();
  t.after(() => stop(api));
  const port = await start(api);
  assert.equal((await send(port, '/v1/snapshots')).status, 404);
  assert.equal((await send(port, '/v1/budget', {body: counts})).status, 200);
});
