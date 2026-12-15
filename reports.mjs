import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { userInfo } from 'node:os';
import { openMarketplace } from './db/open.mjs';
import { listReports, resolveReport } from './moderation.mjs';

const [command, id, ...extra] = process.argv.slice(2);
if (!['list','hide','dismiss'].includes(command) || extra.length ||
    (command === 'list' ? id !== undefined : !/^[1-9]\d*$/.test(id ?? '') || !Number.isSafeInteger(Number(id)))) {
  throw new Error('Use npm run reports -- list|hide ID|dismiss ID');
}
const file = process.env.MARKETPLACE_DB;
if (!file || !isAbsolute(file) || !existsSync(file)) {
  throw new Error('MARKETPLACE_DB must point to an existing absolute database path');
}
const db = openMarketplace(file);
try {
  if (command === 'list') console.log(JSON.stringify(listReports(db),null,2));
  else {
    resolveReport(db,Number(id),command,userInfo().username);
    console.log('Report resolved');
  }
} finally { db.close(); }
