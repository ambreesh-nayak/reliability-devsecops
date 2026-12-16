import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { budget } from './budget.js';

import { readBudget } from './snapshot-route.js';
const MAX_ROWS = 200;

export function makeSnapshotStore(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  db.exec('CREATE TABLE IF NOT EXISTS snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL, total INTEGER NOT NULL CHECK(total BETWEEN 1 AND 10000000000), failed INTEGER NOT NULL CHECK(failed BETWEEN 0 AND total), targetBps INTEGER NOT NULL CHECK(targetBps BETWEEN 1 AND 10000))');
  const append = db.prepare('INSERT INTO snapshots(timestamp, total, failed, targetBps) VALUES (?, ?, ?, ?)');
  const trim = db.prepare('DELETE FROM snapshots WHERE id IN (SELECT id FROM snapshots ORDER BY id DESC LIMIT -1 OFFSET ?)');
  const list = db.prepare('SELECT id, timestamp, total, failed, targetBps FROM snapshots ORDER BY id DESC LIMIT ?');
  const server = createServer({requestTimeout: 6000, headersTimeout: 4000}, async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
      res.end(JSON.stringify(body));
    };
    try {
      switch (req.method + ' ' + req.url) {
        case 'GET /readyz': db.prepare('SELECT count(*) FROM snapshots').get(); return reply(200, {ready: true});
        case 'GET /snapshots': return reply(200, list.all(MAX_ROWS).map(({id, timestamp, ...input}) => ({id, timestamp, input, result: budget(input)})));
        case 'POST /snapshots': {
          const {input, status, error} = await readBudget(req);
          if (!input) return reply(status, {error});
          const timestamp = new Date().toISOString();
          db.exec('BEGIN IMMEDIATE');
          try {
            const {lastInsertRowid: id} = append.run(timestamp, input.total, input.failed, input.targetBps);
            trim.run(MAX_ROWS);
            db.exec('COMMIT');
            return reply(201, {id, timestamp, input, result: budget(input)});
          } catch (err) {
            db.exec('ROLLBACK');
            throw err;
          }
        }
        default: return reply(404, {error: 'unknown route'});
      }
    } catch {
      if (!res.headersSent && !res.destroyed) reply(503, {error: 'snapshot store unavailable'});
    }
  });
  server.once('close', () => db.close());
  return server;
}

if (import.meta.main) {
  const store = makeSnapshotStore(process.env.SNAPSHOT_DB_PATH ?? '/data/snapshots.sqlite');
  store.listen(8081, '0.0.0.0');
  process.once('SIGTERM', () => store.close());
}
