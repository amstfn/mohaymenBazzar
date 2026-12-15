import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMarketplace } from './db/open.mjs';

test('backup and isolated restore preserve content and revoke restored credentials', t => {
  const dir = mkdtempSync(join(tmpdir(),'market-backup-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const source = join(dir,'source.sqlite'), copy = join(dir,'backup.sqlite'), restored = join(dir,'restore.sqlite');
  const db = openMarketplace(source);
  db.exec(`INSERT INTO members(id,identity_key,display_name) VALUES (1,'demo','Demo');
    INSERT INTO sessions VALUES ('session',1,9999999999999);
    INSERT INTO invites VALUES ('invite',0,9999999999999);
    INSERT INTO password_resets VALUES (1,'reset',9999999999999);`);
  const run = (...args) => execFileSync(process.execPath,['backup.mjs',...args],{
    env:{...process.env,MARKETPLACE_DB:source},stdio:'pipe',
  });
  run('create',copy);
  assert.equal(statSync(copy).mode & 0o777,0o600);
  assert.throws(() => run('create',copy));
  run('restore',copy,restored);
  const check = openMarketplace(restored);
  try {
    assert.equal(check.prepare('SELECT count(*) n FROM members').get().n,1);
    for (const table of ['sessions','invites','password_resets']) {
      assert.equal(check.prepare('SELECT count(*) n FROM '+table).get().n,0);
    }
    assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n,1);
  } finally { check.close(); db.close(); }
});
