import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openMarketplace } from './open.mjs';

function temporaryFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'marketplace-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'test.sqlite');
}

function snapshot(db) {
  return ['members', 'listings', 'listing_photos', 'comments'].map(
    table => db.prepare('SELECT * FROM ' + table + ' ORDER BY id').all(),
  );
}

test('fresh database and reopen preserve data and configure each connection', t => {
  const file = temporaryFile(t);
  const check = db => {
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout, 5000);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
  };
  const db = openMarketplace(file);
  let before;
  try {
    check(db);
    db.exec(`
      INSERT INTO members(identity_key, display_name, can_sell) VALUES ('demo','عضو',1);
      INSERT INTO listings(seller_id,title,category,description,price_toman,stock,contact_ref)
        VALUES (1,'نان','food','خانگی',1,0,'demo');
      INSERT INTO listing_photos(listing_id,position,image) VALUES (1,1,x'0123');
      INSERT INTO comments(listing_id,author_id,body) VALUES (1,1,'تست');
    `);
    before = snapshot(db);
    db.exec('ANALYZE');
  } finally { db.close(); }
  const next = openMarketplace(file);
  t.after(() => next.close());
  check(next);
  assert.deepEqual(snapshot(next), before);
  assert.equal(next.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(next.prepare('PRAGMA foreign_key_check').all(), []);
});

for (const version of [0, 1, 2]) {
  test('refuse incompatible file without overwriting it, version ' + version, t => {
    const file = temporaryFile(t);
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE members(id INTEGER); PRAGMA user_version = ' + version);
    db.close();
    const before = readFileSync(file);
    assert.throws(() => openMarketplace(file), /schema|version/i);
    assert.deepEqual(readFileSync(file), before);
  });
}

test('require an explicit persistent path outside public', () => {
  for (const file of [undefined, '', ':memory:', fileURLToPath(new URL('../public/test.sqlite', import.meta.url))]) {
    assert.throws(() => openMarketplace(file), /path|public/i);
  }
});

test('interrupted migration leaves an empty, retryable file', async t => {
  const file = temporaryFile(t);
  const moduleUrl = new URL("./db/open.mjs", pathToFileURL(file));
  mkdirSync(new URL(".", moduleUrl));
  mkdirSync(new URL("../public/", moduleUrl));
  copyFileSync(new URL('./open.mjs', import.meta.url), moduleUrl);
  const sql = readFileSync(new URL('./001-initial.sql', import.meta.url), 'utf8');
  writeFileSync(new URL('./001-initial.sql', moduleUrl), sql.replace('COMMIT;', 'INSERT INTO missing VALUES (1); COMMIT;'));
  const broken = await import(moduleUrl.href);
  assert.throws(() => broken.openMarketplace(file), /no such table: missing/);
  const db = new DatabaseSync(file);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);
  assert.deepEqual(db.prepare('SELECT name FROM sqlite_schema').all(), []);
  db.close();
  openMarketplace(file).close();
});
