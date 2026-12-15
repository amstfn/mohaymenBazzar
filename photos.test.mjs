import sharp from "sharp";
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
  const dir = mkdtempSync(join(tmpdir(), 'photos-'));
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
      method, body: body instanceof FormData ? body : JSON.stringify(body),
      headers: { origin, cookie: actor.cookie || '', ...(body instanceof FormData ? {} : {'content-type': 'application/json'}),
        'x-csrf-token': actor.csrf || '' },
    });
    const data = response.headers.get('content-type')?.includes('image') ? response : await response.json();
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

async function image(format, width = 32, height = 20) {
  const bytes = await sharp({create: {width, height, channels: 3, background: '#456789'}})
    .withMetadata().toFormat(format).toBuffer();
  return new File([bytes], 'sample.' + format, {type: 'image/' + format});
}

function form(files, listing) {
  const data = new FormData();
  if (listing) data.append('listing', JSON.stringify(listing));
  for (const file of files) data.append('photos', file);
  return data;
}

test('multipart listing preserves ordered private photos across restart and restricts access', async t => {
  const c = await setup(t);
  const owner = await c.register('Baker', true);
  const files = await Promise.all(['jpeg','png','webp'].map((fmt,i) => image(fmt,32+i)));
  const {data} = await c.request('listings', 201, owner, form(files,sample));
  assert.equal(data.photoIds.length,3);
  const other = await c.register('Other',true);
  const viewer = await c.register('Viewer',false);
  await c.restart();
  const path = 'listings/' + data.id;
  const photos = path + '/photos';
  const first = photos + '/' + data.photoIds[0];
  assert.deepEqual((await c.request(path,200,viewer)).data.photoIds,data.photoIds);
  assert.deepEqual((await c.request('listings',200,viewer)).data.items[0].photoIds,data.photoIds);
  await c.request(first,401);
  for (const [i,id] of data.photoIds.entries()) {
    const {data:response} = await c.request(photos + '/' + id,200,viewer);
    assert.equal(response.headers.get('content-type'),'image/webp');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length <= 1048576);
    const info = await sharp(bytes).metadata();
    assert.equal(info.format,'webp');
    assert.equal(info.width,32+i);
    for (const key of ['exif','icc','xmp','iptc']) assert.equal(info[key],undefined);
  }
  await c.request(photos,403,viewer,form(files),'PUT');
  await c.request(photos,404,other,form(files),'PUT');
  await c.request(path,404,other,form(files,{stock:2}),'PATCH');
  await c.request(path,200,owner,{archived:true},'PATCH');
  await c.request(first,404,viewer);
  await c.request(first,404,other);
  await c.request(first,200,owner);
});

test('invalid images and failed inserts leave listing and previous photos intact', async t => {
  const c = await setup(t);
  const owner = await c.register('Artist',true);
  const file = await image('png');
  const {data} = await c.request('listings',201,owner,form([file],sample));
  const path = 'listings/' + data.id;
  const photos = path + '/photos';
  const snapshot = () => c.db.prepare('SELECT * FROM listing_photos ORDER BY position').all();
  const original = snapshot();
  const invalid = new File(['invalid'],'fake.png',{type:'image/png'});
  const huge = new File([new Uint8Array(5*1024*1024+1)],'large.png',{type:'image/png'});
  await c.request(photos,413,owner,form([huge]),'PUT');
  await c.request(photos,422,owner,form([file,file,file,file]),'PUT');
  await c.request(photos,422,owner,form([await image('png',4001,4001)]),'PUT');
  await c.request(path,422,owner,form([file,invalid],{stock:2}),'PATCH');
  assert.deepEqual(snapshot(),original);
  assert.equal((await c.request(path,200,owner)).data.stock,sample.stock);

  c.db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON listing_photos
    WHEN NEW.position=2 BEGIN SELECT RAISE(ABORT,'test failure'); END`);
  await c.request(path,500,owner,form([file,file],{stock:1}),'PATCH');
  await c.request('listings',500,owner,form([file,file],sample));
  c.db.exec('DROP TRIGGER fail_second');
  assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM listings').get().n,1);
  assert.deepEqual(snapshot(),original);
  assert.equal((await c.request(path,200,owner)).data.stock,sample.stock);
  const updated = await c.request(path,200,owner,form([file,file],{stock:0}),'PATCH');
  assert.equal(updated.data.stock,0);
  assert.equal(updated.data.photoIds.length,2);
  assert.equal((await c.request(photos,200,owner,form([file]),'PUT')).data.photoIds.length,1);
  assert.deepEqual((await c.request(photos,200,owner,form([]),'PUT')).data.photoIds,[]);
  assert.deepEqual(snapshot(),[]);
});

test('photo IDs belong to one listing, text edits preserve them and SQLite backup restores the bytes', async t => {
  const c = await setup(t);
  const owner = await c.register('Seller',true);
  const file = await image('jpeg');
  const {data:a} = await c.request('listings',201,owner,form([file],sample));
  const {data:b} = await c.request('listings',201,owner,sample);
  const path = 'listings/' + a.id;
  const old = '/photos/' + a.photoIds[0];
  await c.request('listings/' + b.id + old,404,owner);
  await c.request(path + '/photos',403,{...owner,csrf:'invalid'},form([]),'PUT');
  const {data:edited} = await c.request(path,200,owner,{stock:0},'PATCH');
  assert.deepEqual(edited.photoIds,a.photoIds);
  const {backup} = await import('node:sqlite');
  const tmp = mkdtempSync(join(tmpdir(),'backup-'));
  t.after(() => rmSync(tmp,{recursive:true,force:true}));
  const target = join(tmp,'copy.sqlite');
  const original = c.db.prepare('SELECT * FROM listing_photos').all();
  await backup(c.db,target);
  await c.request(path + '/photos',200,owner,form([]),'PUT');
  await c.request(path + old,404,owner);
  const copy = openMarketplace(target);
  try {
    assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.deepEqual(copy.prepare('SELECT * FROM listing_photos').all(), original);
  } finally { copy.close(); }
});

test('adding to saved photos keeps original bytes and cannot reuse other listing IDs', async t => {
  const c = await setup(t);
  const owner = await c.register('Studio',true);
  const file = await image('png');
  const create = async () => (await c.request('listings',201,owner,form([file],sample))).data;
  const first = await create();
  const second = await create();
  const path = 'listings/' + first.id;
  const patch = (ids, files, status) => {
    const body = form(files,{stock:2});
    body.append('keepPhotoIds',JSON.stringify(ids));
    return c.request(path,status,owner,body,'PATCH');
  };
  const old = c.db.prepare('SELECT image FROM listing_photos WHERE id=?').get(first.photoIds[0]);
  const {data} = await patch(first.photoIds,[file],200);
  assert.equal(data.photoIds.length,2);
  assert.equal(data.photoIds[0],first.photoIds[0]);
  assert.deepEqual(c.db.prepare('SELECT image FROM listing_photos WHERE id=?').get(first.photoIds[0]),old);
  await patch(second.photoIds,[],422);
  await patch(data.photoIds,[file,file],422);
  await patch([data.photoIds[0],data.photoIds[0]],[],422);
  assert.deepEqual((await c.request(path,200,owner)).data.photoIds,data.photoIds);
  const remaining = await patch([data.photoIds[1]],[],200);
  assert.deepEqual(remaining.data.photoIds,[data.photoIds[1]]);
});

test('picker accumulates separate selections, preserves them on overflow and removes one', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const source = readFileSync(new URL('./public/market.js',import.meta.url),'utf8');
  function node() {
    return {children:[], append(...children){this.children.push(...children);},
      replaceChildren(...children){this.children=children;}, setAttribute(){}, focus(){},
      decode:async()=>{}, naturalWidth:20, naturalHeight:10};
  }
  const elements = new Map();
  function get(id) {
    if (!elements.has(id)) elements.set(id,node());
    return elements.get(id);
  }
  const picker = runInNewContext(source.replace(/start\(\);\s*$/, 'photoPicker()'), {
    document:{getElementById:get, createElement:node}, URL,
  });
  const input = get('photos');
  const file = await image('png');
  for (const count of [1,2,3,3]) {
    input.files = [file];
    await input.onchange();
    assert.equal(get('preview').children.length,count);
    assert.equal(picker.files.length,count);
  }
  assert.ok(get('listing-error').textContent);
  get('preview').children[1].children[1].onclick();
  assert.equal(picker.files.length,2);
  get('undo-photos').onclick();
  assert.equal(picker.files,null);
  input.files = [file,file,file];
  await input.onchange();
  assert.equal(picker.files.length,3);
  get('editor').onclose();
});
