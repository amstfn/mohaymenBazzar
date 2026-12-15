import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMarketplace } from './db/open.mjs';
import { createAccountServer } from './auth.mjs';
import { issueInvite } from './accounts.mjs';

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'listings-'));
  const file = join(dir, 'accounts.sqlite');
  let db, server, origin;
  async function restart() {
    if (server) { await new Promise(resolve => server.close(resolve)); db.close(); }
    db = openMarketplace(file);
    server = createAccountServer(db).listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  await restart();
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
    rmSync(dir, {recursive:true, force:true});
  });
  async function request(path, status, actor = {}, body, method = body ? 'POST' : 'GET') {
    const response = await fetch(origin + '/api/' + path, {
      method, body: JSON.stringify(body),
      headers: { origin, cookie: actor.cookie || '', 'content-type': 'application/json',
        'x-csrf-token': actor.csrf || '' },
    });
    const data = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status);
    if (status >= 400) assert.ok(data.error.message);
    return { data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  async function register(username, seller) {
    const form = await request('csrf', 200);
    const result = await request('register', 201, { cookie: form.cookie, csrf: form.data.csrf }, {
      username, password: 'a synthetic passphrase', displayName: username, invite: issueInvite(db, seller),
    });
    return { cookie: result.cookie, csrf: result.data.csrf };
  }
  return { request, register, restart, get origin() { return origin; }, get db() { return db; } };
}

const sample = { title: 'کیک', description: 'خانگی', price_toman: 20000, category: 'food', stock: 3, contact_ref: 'team@example.test' };

test('only active sellers create listings and only owners edit or archive', async t => {
  const c = await setup(t);
  const { request, register } = c;
  await request('listings', 401);
  const owner = await register('Baker', true);
  const other = await register('Other', true);
  const viewer = await register('Viewer', false);
  await request('listings', 403, viewer, sample);
  await request('listings', 403, { ...owner, csrf: 'invalid' }, sample);
  for (const bad of [{stock:-1}, {price_toman:0}, {category:'bad'}, {seller_id:2}, {contact_ref:''}]) {
    await request('listings', 422, owner, {...sample, ...bad});
  }
  assert.equal((await request('listings', 200, viewer)).data.items.length, 0);
  const {data: created} = await request('listings', 201, owner, sample);
  const path = 'listings/' + created.id;
  assert.equal(created.mine, true);
  const {data: details} = await request(path, 200, viewer);
  assert.equal(details.contact_ref, sample.contact_ref);
  assert.equal(details.mine, false);
  assert.equal(details.description, sample.description);
  await request(path, 403, viewer, {stock:1}, 'PATCH');
  await request(path, 404, other, {stock:1}, 'PATCH');
  await request(path, 404, other, {archived:true}, 'PATCH');
  await request(path, 422, owner, {stock:10001}, 'PATCH');
  assert.equal((await request(path, 200, owner)).data.stock, 3);
  await request(path, 200, owner, {stock:0, price_toman:1}, 'PATCH');
  await c.restart();
  const persisted = (await request(path, 200, viewer)).data;
  assert.equal(persisted.stock, 0);
  assert.equal(persisted.price_toman, 1);
  await request(path, 200, owner, {archived:true}, 'PATCH');
  await request(path, 404, viewer);
  assert.equal((await request(path, 200, owner)).data.archived, true);
  assert.equal((await request('listings', 200, owner)).data.items.length, 0);
  assert.equal((await request('me/listings', 200, other)).data.items.length, 0);
  assert.equal((await request('me/listings', 200, owner)).data.items[0].archived, true);
  c.db.exec('UPDATE members SET active=0');
  await request('listings', 401, owner);
  await request('listings', 401, owner, sample);
});

test('cursor pages are stable, filter by category and search normalized titles only', async t => {
  const c = await setup(t);
  const owner = await c.register('Artist', true);
  const insert = c.db.prepare(`INSERT INTO listings
    (seller_id,title,category,description,price_toman,stock,contact_ref)
    SELECT member_id, ?, ?, 'توضیح', 10, 1, username FROM credentials WHERE username='artist'`);
  for (let i=1; i<=21; i++) insert.run('کیک ' + i, 'food');
  insert.run('کیک تزئینی', 'handmade');
  insert.run('نان', 'food');
  const list = async path => (await c.request(path, 200, owner)).data;
  for (const endpoint of ['listings','me/listings']) {
    const path = endpoint + '?category=food&q=' + encodeURIComponent('كيك');
    const first = await list(path);
    assert.deepEqual(first.items.map(item => item.id), Array.from({length:20}, (_, i) => 21-i));
    assert.ok(first.nextCursor);
    assert.ok(first.items.every(item => item.mine && !item.archived && !('contact_ref' in item)));
    const second = await list(path + '&cursor=' + encodeURIComponent(first.nextCursor));
    assert.deepEqual(second.items.map(item => item.id), [1]);
    assert.equal(second.nextCursor, null);
  }
  assert.deepEqual((await list('listings?q=' + encodeURIComponent('توضیح'))).items, []);
  await c.request('listings?cursor=abc', 422, owner);
  await c.request('listings?category=bad', 422, owner);
});

test('live role changes, archive immutability and input limits preserve the saved record', async t => {
  const c = await setup(t);
  const seller = await c.register('Seller',true);
  const {request} = c;
  const {data} = await request('listings',201,seller,{...sample,price_toman:1000000000,stock:10000});
  const path = 'listings/' + data.id;
  for (const patch of [{},{title:'  '},{description:'x'.repeat(2001)},{stock:1.5},
    {stock:'2'},{price_toman:1000000001},{archived:true,title:'تغییر'},{contact_ref:''}]) {
    await request(path,422,seller,patch,'PATCH');
  }
  await request(path,403,{...seller,csrf:'no'}, {stock:0},'PATCH');
  c.db.exec('UPDATE members SET can_sell=0');
  await request(path,403,seller,{stock:0},'PATCH');
  assert.deepEqual((await request(path,200,seller)).data,data);
  c.db.exec('UPDATE members SET can_sell=1');
  const changed = await request(path,200,seller,{title:'شیرینی',category:'handmade',description:'تازه'},'PATCH');
  assert.equal(changed.data.title,'شیرینی');
  assert.equal(changed.data.stock,10000);
  await request(path,200,seller,{archived:true},'PATCH');
  await request(path,404,seller,{stock:2},'PATCH');
  assert.equal((await request(path,200,seller)).data.stock,10000);
});

test('listing write limit is scoped to the member', async t => {
  const c = await setup(t);
  const a = await c.register('First',true);
  const b = await c.register('Second',true);
  for (let i=0;i<30;i++) await c.request('listings',422,a,{});
  await c.request('listings',429,a,sample);
  await c.request('listings',201,b,sample);
});

test('market form script persists Persian and Arabic numbers, edits and archives via HTTP', async t => {
  const c = await setup(t);
  const {cookie} = await c.register('Shop',true);
  const {runInNewContext} = await import('node:vm');
  const request = (path, opts = {}) => fetch(c.origin + path, {...opts,
    headers: {...opts.headers, cookie, origin:c.origin}});
  const html = await (await request('/market')).text();
  const script = await (await request('/market.js')).text();
  const buttons = [];
  function createElement(tag) {
    const node = {
      value:'',children:[],setAttribute(){},focus(){},add(){},
      append(...nodes){ this.children.push(...nodes); },
      prepend(node){ this.children.unshift(node); },
      replaceChildren(){ this.children = []; },
      showModal(){ this.open = true; }, close(){ this.open = false; },
      querySelector(){return {};},querySelectorAll(){return [];},
    };
    if (tag === 'button') buttons.push(node);
    return node;
  }
  const ids = new Map([...html.matchAll(/id="([^"]+)"/g)].map(([,id]) => [id,createElement()]));
  const get = id => ids.get(id);
  const document = {getElementById:get,createElement};
  await runInNewContext(script,{document,fetch:request,URLSearchParams,Option:class {},confirm:()=>true,clearTimeout});
  assert.equal(get('account-name').textContent,'Shop');
  assert.match(get('status').textContent,/هنوز/);
  assert.equal(get('empty-action').hidden,false);
  assert.equal(get('create').hidden,false);
  get('empty-action').onclick();
  get('title').value = 'کتاب';
  get('description').value = 'رمان';
  get('price').value = '۱۲۰۰۰';
  get('stock').value = '١٠٠٠١';
  const save = () => get('listing-form').onsubmit({preventDefault(){}});
  await save();
  assert.ok(get('listing-error').textContent);
  assert.match(get('stock-error').textContent,/موجودی/);
  assert.equal(get('editor').open,true);
  get('stock').value = '٢';
  get('contact_ref').value = 'team@example.test';
  await save();
  assert.equal(get('listings').children.length,1);
  get('search').value = 'ناموجود در جستجو';
  await get('filters').children[1].onclick();
  assert.equal(get('listings').children.length,0);
  assert.equal(get('reset-filters').hidden,false);
  await get('reset-filters').onclick();
  assert.equal(get('search').value,'');
  assert.equal(get('listings').children.length,1);
  assert.match(get('result-count').textContent,/۱/);
  const open = () => buttons.findLast(b => b.className === 'card-trigger').onclick();
  await open();
  assert.equal(get('owner').hidden,false);
  const send = () => get('comment-form').onsubmit({preventDefault(){}});
  get('comment-text').value = '   ';
  await send();
  assert.ok(get('comment-error').textContent);
  get('comment-text').value = '<b>متن ساده</b>';
  await Promise.all([send(),send()]);
  assert.equal(get('comment-list').children.length,1);
  assert.equal(get('comment-list').children[0].children[1].textContent,'<b>متن ساده</b>');
  assert.equal(get('comment-text').value,'');
  get('edit').onclick();
  assert.equal(Number(get('price').value),12000);
  assert.equal(Number(get('stock').value),2);
  get('price').value = '۲۵۰۰۰';
  get('stock').value = '۰';
  await save();
  await open();
  assert.match(get('content').children[0].textContent,/ناموجود/);
  await get('archive').onclick();
  await open();
  assert.equal(get('owner').hidden,true);
  assert.equal(get('comments').hidden,true);
  await get('mode').onclick();
  assert.equal(get('listings').children.length,0);
  assert.equal(c.db.prepare('SELECT price_toman FROM listings').get().price_toman,25000);
});

test('members comment as themselves, persist across restarts and lose access on archive', async t => {
  const c = await setup(t);
  const owner = await c.register('Seller',true);
  const viewer = await c.register('Reader',false);
  const second = await c.register('OtherSeller',true);
  const {data:item} = await c.request('listings',201,owner,sample);
  const path = 'listings/' + item.id;
  const comments = path + '/comments';
  await c.request(comments,401);
  await c.request(comments,401,{}, {body:'نظر'});
  await c.request(comments,403,{...viewer,csrf:'no'},{body:'نظر'});
  await c.request('listings/999/comments',404,viewer,{body:'نظر'});
  await c.request(comments,405,viewer,{body:'نظر'},'PATCH');
  for (const bad of [{},{body:'  \n '},{body:12},{body:'الف',author_id:1},
    {body:'نظر',parentId:1},{body:'الف\0ب'},{body:'ب'.repeat(501)}]) {
    await c.request(comments,422,viewer,bad);
  }
  assert.deepEqual((await c.request(comments,200,owner)).data,{items:[],nextCursor:null});
  const body = '<b>متن ساده</b>\nسؤال';
  const {data:posted} = await c.request(comments,201,viewer,{body:'  '+body+' '});
  assert.equal(posted.author,'Reader');
  assert.equal(posted.body,body);
  assert.equal(posted.mine,true);
  assert.equal(posted.isSeller,false);
  assert.equal(new Date(posted.createdAt).toISOString(),posted.createdAt);
  const {data:reply} = await c.request(comments,201,owner,{body:'بله'});
  assert.equal(reply.isSeller,true);
  assert.equal((await c.request(comments,201,second,{body:'👍'.repeat(500)})).data.isSeller,false);
  await c.restart();
  const {items} = (await c.request(comments,200,owner)).data;
  assert.equal(items.length,3);
  assert.deepEqual(items[2],{...posted,mine:false});
  assert.deepEqual(items[1],reply);
  c.db.exec("UPDATE members SET active=0 WHERE display_name='Reader'");
  await c.request(comments,401,viewer);
  await c.request(comments,401,viewer,{body:'نظر'});
  await c.request(path,200,owner,{archived:true},'PATCH');
  for (const actor of [owner,second]) {
    await c.request(comments,404,actor);
    await c.request(comments,404,actor,{body:'نظر'});
  }
  assert.equal(c.db.prepare('SELECT count(*) AS n FROM comments').get().n,3);
});

test('older comment pages stay scoped to the listing while new comments arrive', async t => {
  const c = await setup(t);
  const owner = await c.register('Owner',true);
  const reader = await c.register('Member',false);
  const create = async () => 'listings/' + (await c.request('listings',201,owner,sample)).data.id + '/comments';
  const path = await create();
  const other = await create();
  for (let i=1;i<=21;i++) await c.request(path,201,reader,{body:String(i)});
  await c.request(other,201,reader,{body:'جداگانه'});
  const first = (await c.request(path,200,owner)).data;
  assert.deepEqual(first.items.map(row => row.body),Array.from({length:20},(_,i)=>String(21-i)));
  await c.request(path,201,reader,{body:'تازه'});
  const last = (await c.request(path+'?cursor='+first.nextCursor,200,owner)).data;
  assert.deepEqual(last.items.map(row => row.body),['1']);
  assert.equal(last.nextCursor,null);
  for (const cursor of ['-2','0','abc','9007199254740992']) await c.request(path+'?cursor='+cursor,422,reader);
  for (let i=0;i<7;i++) await c.request(path,201,reader,{body:'نظر'});
  await c.request(path,429,reader,{body:'نظر'});
  c.db.exec("UPDATE members SET active=0 WHERE display_name='Owner'");
  await c.request(path,404,reader);
});

test('seller explicitly supplies public contact without exposing login name', async t => {
  const c = await setup(t);
  const seller = await c.register('PrivateLogin',true);
  const viewer = await c.register('Viewer',false);
  const {contact_ref: omitted, ...withoutContact} = sample;
  await c.request('listings',422,seller,withoutContact);
  for (const contact_ref of ['', '  ', 'x'.repeat(121), 'a\nb', 'team@evil.test', 'team@sub.example.test']) {
    await c.request('listings',422,seller,{...sample,contact_ref});
  }
  const {data} = await c.request('listings',201,seller,{...sample,contact_ref:'  team@example.test  '});
  const path = 'listings/' + data.id;
  assert.equal((await c.request(path,200,viewer)).data.contact_ref,'team@example.test');
  await c.request(path,404,await c.register('OtherSeller',true),{contact_ref:'other@example.test'},'PATCH');
  await c.request(path,403,viewer,{contact_ref:'other@example.test'},'PATCH');
  await c.request(path,200,seller,{contact_ref:'new@example.test'},'PATCH');
  await c.restart();
  assert.equal((await c.request(path,200,viewer)).data.contact_ref,'new@example.test');
});
