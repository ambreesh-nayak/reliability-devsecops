import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { budget } from '../src/budget.js';
import { makeServer } from '../src/server.js';

const sample = {total:10000, failed:10, targetBps:9990};
test('exactly meets 99.9%', () => {
  assert.deepEqual(budget(sample), {allowed:10,remaining:0,meetsTarget:true,availabilityPercent:99.9});
});
test('overspend and rounding', () => {
  assert.equal(budget({...sample,failed:11}).remaining,-1);
  assert.equal(budget({...sample,total:999}).allowed,0);
  assert.equal(budget({...sample,targetBps:10000}).meetsTarget,false);
});
test('reject invalid data', () => {
  for (const v of [null, [], {}, ...[{failed:-1},{total:0},{total:1e11},{total:9},
    {failed:1.1},{targetBps:10001},{targetBps:0},{extra:1},{failed:'1'}].map(x=>({...sample,...x}))])
    assert.equal(budget(v),null);
});
const app = makeServer();
let url;
before(async () => {
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  url = 'http://127.0.0.1:' + app.address().port;
});
after(() => app.close());
for (const [code,body,type] of [[200,JSON.stringify(sample)],[400,'{'],[422,'{}'],[413,'x'.repeat(4097)],[415,'{}','text/plain']]) {
  test('API returns '+code, async () => {
    const r = await fetch(url+'/v1/budget',{method:'POST',headers:{'Content-Type':type??'application/json'},body});
    assert.equal(r.status,code);
    assert.equal(r.headers.get('x-content-type-options'),'nosniff');
    if (code===200) assert.deepEqual(await r.json(),budget(sample));
  });
}
test('routing, metrics and graceful shutdown',async () => {
  for (const [path,code] of [['/healthz',200],['/readyz',200],['/v1/budget',405],['/missing',404]])
    assert.equal((await fetch(url+path)).status,code);
  assert.match(await (await fetch(url+'/metrics')).text(),/budget_http_requests_total\{code="405"\} 1/);
  app.drain();
  assert.equal((await fetch(url+'/readyz')).status,503);
});
