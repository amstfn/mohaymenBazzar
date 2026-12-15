import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMarketplace } from './db/open.mjs';
import { reportContent, listReports, resolveReport } from './moderation.mjs';
import { commentService } from './comments.mjs';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(),'market-moderation-'));
  const db = openMarketplace(join(dir,'market.sqlite'));
  t.after(() => { db.close(); rmSync(dir,{recursive:true,force:true}); });
  db.exec(`INSERT INTO members(id,identity_key,display_name,can_sell) VALUES
    (1,'seller','Seller',1),(2,'reader','Reader',0),(3,'other','Other',0);
    INSERT INTO listings(id,seller_id,title,category,description,price_toman,stock,contact_ref)
      VALUES (1,1,'نان','food','خانگی',10,1,'team@example.test');
    INSERT INTO comments(id,listing_id,author_id,body) VALUES (1,1,2,'نظر');`);
  return db;
}

test('reports are scoped, deduplicated and operator can hide a comment', t => {
  const db = setup(t);
  assert.throws(() => reportContent(db,{id:2},{listingId:1,commentId:99,reason:'spam'}));
  assert.throws(() => reportContent(db,{id:2},{listingId:1,commentId:1,reason:'spam'}));
  const report = reportContent(db,{id:3},{listingId:1,commentId:1,reason:'spam',note:'sample'});
  assert.throws(() => reportContent(db,{id:3},{listingId:1,commentId:1,reason:'spam'}));
  assert.equal(listReports(db)[0].id,report.id);
  resolveReport(db,report.id,'hide','operator');
  assert.equal(commentService(db).list({id:3},1,new URLSearchParams()).items.length,0);
  assert.throws(() => resolveReport(db,report.id,'dismiss','operator'));
  assert.equal(listReports(db)[0].status,'hidden');
});

test('listing moderation archives without deleting and rejects inaccessible targets', t => {
  const db = setup(t);
  const report = reportContent(db,{id:2},{listingId:1,reason:'other'});
  resolveReport(db,report.id,'hide','operator');
  assert.ok(db.prepare('SELECT archived_at FROM listings WHERE id=1').get().archived_at);
  assert.throws(() => reportContent(db,{id:3},{listingId:1,reason:'spam'}));
  assert.equal(db.prepare('SELECT count(*) n FROM comments').get().n,1);
});

test('report HTTP requires an active session and CSRF, and never exposes the operator queue', async t => {
  const db = setup(t);
  const {createAccountServer} = await import('./auth.mjs');
  const {digest} = await import('./accounts.mjs');
  const {once} = await import('node:events');
  const token = 'synthetic-session';
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token),3,Date.now()+60000);
  const server = createAccountServer(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (cookie, csrf, requestOrigin = origin) => fetch(origin+'/api/reports',{
    method:'POST',headers:{origin:requestOrigin,cookie,'content-type':'application/json','x-csrf-token':csrf},
    body:JSON.stringify({listingId:1,reason:'spam'}),
  });
  const cookie = '__Host-market=' + token;
  const csrf = digest('csrf:'+token);
  assert.equal((await post('',csrf)).status,401);
  assert.equal((await post(cookie,'bad')).status,403);
  assert.equal((await post(cookie,csrf,'https://evil.example')).status,403);
  assert.equal((await post(cookie,csrf)).status,201);
  assert.equal((await post(cookie,csrf)).status,409);
  assert.equal((await fetch(origin+'/api/reports',{headers:{cookie}})).status,404);
  db.exec('UPDATE members SET active=0 WHERE id=3');
  assert.equal((await post(cookie,csrf)).status,401);
  assert.equal(db.prepare('SELECT count(*) n FROM content_reports').get().n,1);
});
