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
  const dir = mkdtempSync(join(tmpdir(), 'auth-'));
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
  const call = (path, body, cookie = '', token = '', source = origin) =>
    fetch(origin + '/api/' + path, { method: body ? 'POST' : 'GET',
      headers: { origin: source, cookie, 'content-type':'application/json', 'x-csrf-token': token },
      body: JSON.stringify(body) });
  const first = await call('csrf');
  const cookie = first.headers.get('set-cookie').split(';')[0];
  const csrf = (await first.json()).csrf;
  return { get origin() { return origin; }, call, restart, get db() { return db; }, post: (path, body) => call(path, body, cookie, csrf), cookie, csrf };
}

const user = {username:'Test_user',password:'a long test phrase',displayName:'کاربر آزمایشی'};

test('invite controls role, account survives restart and logout revokes session', async t => {
  const c = await setup(t);
  assert.equal((await c.call('me')).status, 401);
  const invite = issueInvite(c.db, false);
  const result = await c.post('register', {...user, invite, canSell:true});
  assert.equal(result.status, 201);
  const header = result.headers.get('set-cookie');
  for (const flag of ['HttpOnly','Secure','SameSite=Lax']) assert.ok(header.includes(flag));
  const cookie = header.split(';')[0];
  assert.equal((await result.json()).canSell,false);
  assert.equal((await c.post('register',{...user,username:'other',invite})).status,422);
  await c.restart();
  const me = await (await c.call('me',undefined,cookie)).json();
  assert.equal(me.displayName,user.displayName);
  assert.equal((await c.call('logout',{},cookie,'wrong')).status,403);
  assert.equal((await c.call('logout',{},cookie,me.csrf)).status,200);
  assert.equal((await c.call('me',undefined,cookie)).status,401);
  assert.equal((await c.post('login',{...user,password:'something different'})).status,401);
  const login = await c.post('login',{...user,username:'test_user'});
  assert.equal(login.status,200);
  c.db.exec('UPDATE members SET active=0');
  assert.equal((await c.call('me',undefined,login.headers.get('set-cookie').split(';')[0])).status,401);
  assert.equal((await c.post('login',user)).status,401);
});

test('reject invalid writes, expired invites and expired sessions', async t => {
  const c = await setup(t);
  const invite = issueInvite(c.db,true);
  assert.equal((await c.call('register',user,c.cookie,c.csrf,'https://other.invalid')).status,403);
  assert.equal((await c.call('login',user)).status,403);
  assert.equal((await c.post('register',{...user,invite,password:'short'})).status,422);
  assert.equal((await c.post('login',{...user,password:'x'.repeat(9000)})).status,413);
  c.db.exec('UPDATE invites SET expires=1');
  assert.equal((await c.post('register',{...user,invite})).status,422);
  const res = await c.post('register',{...user,invite:issueInvite(c.db,true)});
  assert.equal((await res.json()).canSell,true);
  c.db.exec('UPDATE sessions SET expires=1');
  assert.equal((await c.call('me',undefined,res.headers.get('set-cookie').split(';')[0])).status,401);
});

test('local form script registers, signs out and signs back in against the HTTP server', async t => {
  const {runInNewContext} = await import('node:vm');
  const c = await setup(t);
  const html = await (await fetch(c.origin)).text();
  const elements = new Map([...html.matchAll(/id="([^"]+)"/g)].map(([,id]) =>
    [id, {value:'', setAttribute() {}}]));
  const get = id => elements.get(id);
  const title = {focus() {}};
  const form = {reset() { for (const control of elements.values()) control.value = ''; }};
  const document = {getElementById:get, querySelector:s => s === 'form' ? form : title,
    querySelectorAll:() => [...elements.values()]};
  const jar = new Map();
  async function request(path, options = {}) {
    const cookie = [...jar].map(pair => pair.join('=')).join('; ');
    const response = await fetch(c.origin + path, {...options,
      headers: {...options.headers, cookie, origin:c.origin}});
    for (const value of response.headers.getSetCookie()) {
      const [key, data] = value.split(';')[0].split('=');
      jar.set(key, data);
    }
    return response;
  }
  const script = await (await request('/auth.js')).text();
  await runInNewContext(script, {document, fetch:request});
  assert.equal(get('guest').hidden, false);
  get('register').onclick();
  get('invite').value = issueInvite(c.db,true);
  async function submit() {
    for (const [id,value] of Object.entries(user)) get(id).value = value;
    await form.onsubmit({preventDefault() {}});
    assert.equal(get('error').textContent,'');
    assert.equal(get('role').textContent,'فروشنده');
  }
  await submit();
  await get('logout').onclick();
  assert.equal(get('account').hidden,true);
  await submit();
});

test('excessive attempts are rate limited', async t => {
  const c = await setup(t);
  for (let n=0; n<20; n++) assert.equal((await c.post('login',{})).status,422);
  assert.equal((await c.post('login',{})).status,429);
});

test('connected account links to the real catalog and protects it from guests', async t => {
  const c = await setup(t);
  const account = await (await fetch(c.origin)).text();
  assert.match(account, /href="\/market"/);
  const guest = await fetch(c.origin + '/market', {redirect:'manual'});
  assert.equal(guest.status, 303);
  assert.equal(guest.headers.get('location'), '/');
  const login = await c.post('register', {...user, invite:issueInvite(c.db,false)});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const page = await fetch(c.origin + '/market', {headers:{cookie}});
  assert.equal(page.status, 200);
  assert.match(await page.text(), /market\.js/);
  for (const name of ['market.js', 'market.css', 'connected.css', 'basket.svg', 'vazirmatn.woff2']) {
    assert.equal((await fetch(c.origin + '/' + name)).status,200);
  }
  assert.equal((await fetch(c.origin + '/app.js')).status,404);
});
