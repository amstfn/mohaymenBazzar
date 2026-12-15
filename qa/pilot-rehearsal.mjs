import test from 'node:test';
import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { openMarketplace } from '../db/open.mjs';
import { issueInvite } from '../accounts.mjs';
import { changeMember } from '../management.mjs';
import { listReports, resolveReport } from '../moderation.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('pilot rehearsal: three sellers, three viewers, access, moderation and restore', {timeout:120000}, async t => {
  const dir = mkdtempSync(join(tmpdir(),'market-pilot-'));
  const file = join(dir,'market.sqlite');
  const backup = join(dir,'backup.sqlite');
  const restored = join(dir,'restored.sqlite');
  let child, origin;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const exit = once(child,'exit');
    if (child.connected) child.disconnect();
    const [code] = await exit;
    assert.equal(code,0);
  }
  t.after(async () => { await stop(); rmSync(dir,{recursive:true,force:true}); });
  async function start(path) {
    child = fork(new URL('./fixture.mjs',import.meta.url),[path],{execArgv:[]});
    const [port] = await Promise.race([
      once(child,'message'),
      once(child,'exit').then(() => { throw new Error('Fixture exited before ready'); }),
    ]);
    origin = 'http://127.0.0.1:' + port;
    assert.equal((await fetch(origin+'/healthz')).status,200);
  }
  async function request(path, {actor, method='GET', body, status=200} = {}) {
    const headers = {origin};
    if (actor) {
      headers.cookie = actor.cookie;
      headers['x-csrf-token'] = actor.csrf;
    }
    const multipart = body instanceof FormData;
    if (body && !multipart) headers['content-type'] = 'application/json';
    const response = await fetch(origin+path,{
      method,headers,body:body ? (multipart ? body : JSON.stringify(body)) : undefined,
    });
    assert.equal(response.status,status,method+' '+path+' returned '+response.status);
    return response;
  }
  async function json(path, options) { return (await request(path,options)).json(); }
  async function authenticate(username, password, invite) {
    const form = await request('/api/csrf');
    const cookie = form.headers.get('set-cookie').split(';')[0];
    const {csrf} = await form.json();
    const response = await request(invite ? '/api/register' : '/api/login',{
      method:'POST',actor:{cookie,csrf},status:invite ? 201 : 200,
      body:{username,password,...(invite ? {invite,displayName:username} : {})},
    });
    const data = await response.json();
    return {cookie:response.headers.get('set-cookie').split(';')[0],csrf:data.csrf};
  }
  const db = openMarketplace(file);
  const codes = Array.from({length:6},(_,i) => issueInvite(db,i<3));
  db.close();
  const password = randomBytes(24).toString('hex');
  await start(file);
  const sellers = [], viewers = [];
  for (let i=0;i<6;i++) {
    const actor = await authenticate('pilot'+i,password,codes[i]);
    (i<3 ? sellers : viewers).push(actor);
  }
  const image = await sharp({create:{width:64,height:48,channels:3,background:'#37634c'}}).png().toBuffer();
  const listings = [];
  for (let i=0;i<3;i++) {
    const form = new FormData();
    form.append('listing',JSON.stringify({title:'کالای آزمایشی '+i,description:'تمرین پایلوت',
      category:'personal',price_toman:1000+i,stock:i,contact_ref:'seller'+i+'@example.test'}));
    form.append('photos',new File([image],'sample.png',{type:'image/png'}));
    listings.push(await json('/api/listings',{actor:sellers[i],method:'POST',body:form,status:201}));
  }
  await request('/api/listings',{status:401});
  await request('/api/listings',{actor:viewers[0],method:'POST',body:{},status:403});
  await request('/api/listings/'+listings[0].id,{actor:sellers[1],method:'PATCH',body:{stock:5},status:404});
  const photoPath = item => '/api/listings/'+item.id+'/photos/'+item.photoIds[0];
  const photoHashes = [];
  for (let i=0;i<3;i++) {
    const list = await json('/api/listings?q='+encodeURIComponent('کالای آزمایشی'),{actor:viewers[i]});
    assert.equal(list.items.length,3);
    const item = listings[i];
    const detail = await json('/api/listings/'+item.id,{actor:viewers[i]});
    assert.equal(detail.contact_ref,'seller'+i+'@example.test');
    assert.equal(detail.stock,i);
    await request(photoPath(item),{status:401});
    const photo = await request(photoPath(item),{actor:viewers[i]});
    photoHashes.push(sha(Buffer.from(await photo.arrayBuffer())));
    await json('/api/listings/'+item.id+'/comments',{
      actor:viewers[i],method:'POST',body:{body:'پرسش آزمایشی'},status:201,
    });
  }
  await json('/api/reports',{actor:viewers[0],method:'POST',
    body:{listingId:listings[0].id,reason:'other',note:'تمرین'},status:201});
  const operator = openMarketplace(file);
  const reports = listReports(operator);
  assert.equal(reports.length,1);
  resolveReport(operator,reports[0].id,'dismiss','pilot-test');
  changeMember(operator,'pilot2',{canSell:false});
  changeMember(operator,'pilot4',{active:false});
  operator.close();
  await request('/api/me',{actor:sellers[2],status:401});
  await request('/api/me',{actor:viewers[1],status:401});
  sellers[2] = await authenticate('pilot2',password);
  await request('/api/listings/'+listings[2].id,{actor:sellers[2],method:'PATCH',body:{stock:5},status:403});
  await stop();
  await start(file);
  assert.equal((await json('/api/listings',{actor:viewers[0]})).items.length,3);
  await stop();
  const run = (...args) => execFileSync(process.execPath,['backup.mjs',...args],{
    env:{...process.env,MARKETPLACE_DB:file},stdio:'pipe',
  });
  run('create',backup);
  run('restore',backup,restored);
  await start(restored);
  await request('/api/me',{actor:viewers[0],status:401});
  const recovered = await authenticate('pilot3',password);
  for (let i=0;i<3;i++) {
    const item = listings[i];
    const comments = await json('/api/listings/'+item.id+'/comments',{actor:recovered});
    assert.equal(comments.items.length,1);
    const photo = await request(photoPath(item),{actor:recovered});
    assert.equal(sha(Buffer.from(await photo.arrayBuffer())),photoHashes[i]);
  }
  t.diagnostic('Synthetic sellers: 3; viewers: 3; listings/photos/comments: 3 each. Access, moderation, restart and isolated restore verified.');
});
