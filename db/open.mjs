import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

function storagePath(file) {
  if (!file || !isAbsolute(file)) throw new Error('An absolute database path is required');
  const target = join(realpathSync(dirname(file)), basename(file));
  const publicDir = realpathSync(fileURLToPath(new URL('../public/', import.meta.url)));
  const fromPublic = relative(publicDir, target);
  if (!isAbsolute(fromPublic) && !fromPublic.startsWith('..' + sep)) {
    throw new Error('Database path must be outside public');
  }
  const stat = lstatSync(target, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Invalid database path');
  return target;
}

function schema(db) {
  return db.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY type, name').all();
}

// Compare the full DDL, including constraints and indexes, with the shipped migration.
function verifyVersion(objects, migrations) {
  const reference = new DatabaseSync(':memory:');
  try {
    for (const sql of migrations) reference.exec(sql);
    if (JSON.stringify(objects) !== JSON.stringify(schema(reference))) {
      throw new Error('Incompatible marketplace schema');
    }
  } finally {
    reference.close();
  }
}

export function openMarketplace(file) {
  const migrations = ['./001-initial.sql', './002-auth.sql', './003-public-contact.sql', './004-account-recovery.sql', './005-content-reports.sql'].map(
    name => readFileSync(new URL(name, import.meta.url), 'utf8'),
  );
  const db = new DatabaseSync(storagePath(file));
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    if (db.prepare('PRAGMA foreign_keys').get().foreign_keys !== 1 ||
        db.prepare('PRAGMA busy_timeout').get().timeout !== 5000) {
      throw new Error('SQLite connection configuration failed');
    }
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version === 0) {
      if (schema(db).length) throw new Error('Unexpected nonempty schema at version 0');
    } else if (version > 0 && version <= migrations.length) {
      const objects = schema(db).filter(row => !/^sqlite_stat[1-4]$/.test(row.name));
      verifyVersion(objects, migrations.slice(0, version));
    } else {
      throw new Error('Unsupported database version ' + version);
    }
    // Each migration owns its transaction. Closing rolls back an unfinished step.
    for (const sql of migrations.slice(version)) db.exec(sql);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
