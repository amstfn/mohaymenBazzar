import { DatabaseSync, backup } from 'node:sqlite';
import { closeSync, existsSync, lstatSync, openSync, realpathSync, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openMarketplace } from './db/open.mjs';

const [command, first, second, ...extra] = process.argv.slice(2);
if (extra.length || !['create','restore'].includes(command) ||
    (command === 'create' ? !first || second !== undefined : !first || !second)) {
  throw new Error('Use npm run backup -- create DEST or restore SOURCE DEST');
}
const source = command === 'create' ? process.env.MARKETPLACE_DB : first;
const dest = command === 'create' ? first : second;
function privatePath(file, existing) {
  if (!file || !isAbsolute(file)) throw new Error('Absolute paths are required');
  const path = join(realpathSync(dirname(file)),basename(file));
  const publicDir = realpathSync(fileURLToPath(new URL('./public/',import.meta.url)));
  const rel = relative(publicDir,path);
  if (!isAbsolute(rel) && !rel.startsWith('..'+sep)) throw new Error('Path must be outside public');
  if (existing) {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Invalid source file');
  }
  return path;
}
function verify(db) {
  const result = db.prepare('PRAGMA integrity_check').all();
  if (result.length !== 1 || result[0].integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Database integrity check failed');
}
const from = privatePath(source,true);
const to = privatePath(dest,false);
if (from === to || existsSync(to)) throw new Error('Destination must be a new file');
const db = new DatabaseSync(from,{readOnly:true});
let created = false;
try {
  verify(db);
  closeSync(openSync(to,'wx',0o600));
  created = true;
  await backup(db,to);
  if (command === 'restore') {
    // Restore only to a new file. Migrate and invalidate all restored access tokens.
    const restored = openMarketplace(to);
    try {
      restored.exec('BEGIN IMMEDIATE; DELETE FROM sessions; DELETE FROM invites; DELETE FROM password_resets; COMMIT;');
      verify(restored);
    } finally { restored.close(); }
  } else {
    const copy = new DatabaseSync(to,{readOnly:true});
    try { verify(copy); } finally { copy.close(); }
  }
  console.log(command === 'create' ? 'Backup created and verified' : 'Isolated restore created and verified');
} catch (error) {
  if (created) unlinkSync(to);
  throw error;
} finally { db.close(); }
