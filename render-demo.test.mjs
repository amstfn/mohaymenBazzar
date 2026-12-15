import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderDemoConfig, seedDemoInvites } from './render-demo-config.mjs';
import { openMarketplace } from './db/open.mjs';
import { digest } from './accounts.mjs';

const env = {RENDER:'true', RENDER_EXTERNAL_URL:'https://demo.onrender.com', PORT:'10000',
  DEMO_VIEWER_INVITE:'a'.repeat(43), DEMO_SELLER_INVITE:'b'.repeat(43)};

test('Render demo requires platform origin, port and separate secrets', () => {
  assert.equal(renderDemoConfig(env).port, 10000);
  for (const override of [{RENDER:'false'}, {PORT:'0'}, {RENDER_EXTERNAL_URL:'http://demo.example'},
    {DEMO_SELLER_INVITE:env.DEMO_VIEWER_INVITE}, {DEMO_VIEWER_INVITE:'short'}]) {
    assert.throws(() => renderDemoConfig({...env,...override}));
  }
});

test('demo invitations are hashed, role-specific and not reissued after registration', t => {
  const dir = mkdtempSync(join(tmpdir(), 'render-demo-test-'));
  const db = openMarketplace(join(dir, 'test.sqlite'));
  t.after(() => { db.close(); rmSync(dir,{recursive:true,force:true}); });
  const config = renderDemoConfig(env);
  seedDemoInvites(db, config, 1000);
  assert.equal(db.prepare('SELECT can_sell FROM invites WHERE digest=?').get(digest(config.viewer)).can_sell, 0);
  assert.equal(db.prepare('SELECT can_sell FROM invites WHERE digest=?').get(digest(config.seller)).can_sell, 1);
  db.prepare('INSERT INTO members(identity_key,display_name,can_sell) VALUES (?,?,?)').run('demo:1','Seller',1);
  db.prepare('DELETE FROM invites WHERE digest=?').run(digest(config.seller));
  db.exec('UPDATE members SET can_sell=0');
  seedDemoInvites(db, config, 2000);
  assert.equal(db.prepare('SELECT 1 FROM invites WHERE digest=?').get(digest(config.seller)), undefined);
});
