import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createPreviewServer } from './server.mjs';

test('local preview serves the app and restricts access to declared assets', async (context) => {
  const server = createPreviewServer().listen(0, '127.0.0.1');
  context.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.match(await page.text(), /lang="fa" dir="rtl"/);
  for (const [path, type] of [['/styles.css', 'text/css'], ['/app.js', 'text/javascript'], ['/catalog-samples.png', 'image/png']]) {
    const response = await fetch(base + path, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith(type));
  }
  assert.equal(await (await fetch(base + '/healthz')).text(), 'ok');
  assert.equal((await fetch(base + '/db/001-initial.sql')).status, 404);
  assert.equal((await fetch(base + '/%2e%2e%2fpackage.json')).status, 404);
  assert.equal((await fetch(base, { method: 'POST' })).status, 405);
});
