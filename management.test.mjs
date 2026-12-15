import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMarketplace } from './db/open.mjs';
import { authenticate, issueInvite, member } from './accounts.mjs';
import { listMembers, changeMember, issueReset, resetPassword } from './management.mjs';

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(),'market-management-'));
  const db = openMarketplace(join(dir,'market.sqlite'));
  t.after(() => { db.close(); rmSync(dir,{recursive:true,force:true}); });
  const register = async (username, seller) => authenticate(db, {
    username, password:'synthetic old passphrase', displayName:username, invite:issueInvite(db,seller),
  }, true, '');
  return {db, register};
}

test('operator changes revoke sessions and protect disabled accounts', async t => {
  const {db,register} = await setup(t);
  const a = await register('Seller',true);
  assert.equal(listMembers(db)[0].username,'seller');
  changeMember(db,'seller',{active:false});
  assert.equal(member(db,a.token),undefined);
  assert.throws(() => issueReset(db,'seller'));
  changeMember(db,'seller',{active:true});
  assert.equal(member(db,a.token),undefined);
  const b = await authenticate(db,{username:'seller',password:'synthetic old passphrase'},false,'');
  changeMember(db,'seller',{canSell:false});
  assert.equal(member(db,b.token),undefined);
  assert.equal(listMembers(db)[0].canSell,false);
  assert.throws(() => changeMember(db,'missing',{active:false}));
});

test('one-time recovery invalidates sessions and old password', async t => {
  const {db,register} = await setup(t);
  const a = await register('Viewer',false);
  const token = issueReset(db,'viewer');
  await assert.rejects(() => resetPassword(db,token,'short'));
  await resetPassword(db,token,'synthetic new passphrase');
  assert.equal(member(db,a.token),undefined);
  await assert.rejects(() => resetPassword(db,token,'another new passphrase'));
  await assert.rejects(() => authenticate(db,{username:'viewer',password:'synthetic old passphrase'},false,''));
  assert.ok((await authenticate(db,{username:'viewer',password:'synthetic new passphrase'},false,'')).token);
});

test('reset endpoint requires origin and CSRF and rejects replay', async t => {
  const {db,register} = await setup(t);
  const {createAccountServer} = await import('./auth.mjs');
  const {once} = await import('node:events');
  await register('Reader',false);
  const token = issueReset(db,'reader');
  const server = createAccountServer(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const csrfResponse = await fetch(origin + '/api/csrf');
  const cookie = csrfResponse.headers.get('set-cookie').split(';')[0];
  const {csrf} = await csrfResponse.json();
  const post = (requestOrigin, value) => fetch(origin + '/api/reset', {method:'POST',
    headers:{origin:requestOrigin, cookie, 'content-type':'application/json','x-csrf-token':value},
    body:JSON.stringify({token,password:'synthetic replacement passphrase'})});
  assert.equal((await post('https://evil.example',csrf)).status,403);
  assert.equal((await post(origin,'bad')).status,403);
  assert.equal((await post(origin,csrf)).status,200);
  assert.equal((await post(origin,csrf)).status,422);
});

test('expired and revoked reset codes cannot change passwords', async t => {
  const {db,register} = await setup(t);
  await register('Reader',false);
  const first = issueReset(db,'reader');
  const second = issueReset(db,'reader');
  await assert.rejects(() => resetPassword(db,first,'synthetic replacement passphrase'));
  db.exec('UPDATE password_resets SET expires=1');
  await assert.rejects(() => resetPassword(db,second,'synthetic replacement passphrase'));
  const third = issueReset(db,'reader');
  changeMember(db,'reader',{active:false});
  await assert.rejects(() => resetPassword(db,third,'synthetic replacement passphrase'));
});

test('operator CLI requires an explicit existing database and applies changes', async t => {
  const {execFileSync} = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(),'market-cli-'));
  const file = join(dir,'market.sqlite');
  const db = openMarketplace(file);
  t.after(() => { db.close(); rmSync(dir,{recursive:true,force:true}); });
  db.exec(`INSERT INTO members(identity_key,display_name,can_sell) VALUES ('cli','Reader',0);
    INSERT INTO credentials VALUES (1,'reader','salt','hash');`);
  const run = (...args) => execFileSync(process.execPath,['members.mjs',...args],{
    env:{...process.env,MARKETPLACE_DB:file},encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  assert.match(run('list'),/reader/);
  run('seller','reader');
  assert.equal(listMembers(db)[0].canSell,true);
  run('disable','reader');
  assert.equal(listMembers(db)[0].active,false);
  run('enable','reader');
  assert.match(run('reset','reader').trim(),/^[A-Za-z0-9_-]{43}$/);
  run('signout','reader');
  assert.equal(db.prepare('SELECT count(*) AS n FROM password_resets').get().n,0);
  assert.throws(() => execFileSync(process.execPath,['members.mjs','list'],{
    env:{...process.env,MARKETPLACE_DB:join(dir,'missing.sqlite')},stdio:'pipe',
  }));
});
