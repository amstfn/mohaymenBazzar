import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMarketplace } from './db/open.mjs';
import { createAccountServer } from './auth.mjs';
import { deploymentConfig } from './deployment.mjs';

test('deployment requires a canonical HTTPS origin and absolute persistent database path', () => {
  for (const origin of ['', 'http://market.example', 'https://user@market.example',
    'https://market.example/path', 'https://market.example/?x=1', 'https://market.example/#x']) {
    assert.throws(() => deploymentConfig({MARKETPLACE_ORIGIN:origin, MARKETPLACE_DB:'/data/app.sqlite'}));
  }
  assert.throws(() => deploymentConfig({MARKETPLACE_ORIGIN:'https://market.example',MARKETPLACE_DB:'relative'}));
  assert.deepEqual(deploymentConfig({MARKETPLACE_ORIGIN:'https://market.example',MARKETPLACE_DB:'/data/app.sqlite'}),
    {origin:'https://market.example',file:'/data/app.sqlite'});
});

test('reverse proxy mode accepts only configured host and origin without trusting forwarded headers', async t => {
  const dir = mkdtempSync(join(tmpdir(),'proxy-test-'));
  const db = openMarketplace(join(dir,'app.sqlite'));
  const server = createAccountServer(db,{origin:'https://market.example'}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close(); rmSync(dir,{recursive:true,force:true});
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  // Node fetch does not allow overriding Host. Use the HTTP client to model the proxy.
  const proxy = (url, options = {}) => new Promise((resolve,reject) => {
    const req = request(url,{method:options.method,headers:options.headers},res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end',() => resolve({status:res.statusCode,headers:new Headers(res.headers),
        json:async () => JSON.parse(Buffer.concat(chunks).toString())}));
    });
    req.on('error',reject);
    req.end(options.body);
  });
  const headers = {host:'market.example'};
  assert.equal((await proxy(base+'/healthz')).status,403);
  const response = await proxy(base+'/api/csrf',{headers});
  assert.equal(response.status,200);
  assert.match(response.headers.get('set-cookie'),/Secure/);
  const {csrf} = await response.json();
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const post = origin => proxy(base+'/api/login',{method:'POST',
    headers:{...headers,origin,cookie,'content-type':'application/json','x-csrf-token':csrf,
      'x-forwarded-host':'market.example','x-forwarded-proto':'https'},body:'{}'});
  assert.equal((await post('https://evil.example')).status,403);
  assert.equal((await post('http://market.example')).status,403);
  assert.equal((await post('https://market.example')).status,422);
  assert.equal((await proxy(base+'/healthz',{headers:{host:'evil.example','x-forwarded-host':'market.example'}})).status,403);
});
