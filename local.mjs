import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openMarketplace } from './db/open.mjs';
import { createAccountServer } from './auth.mjs';
import { issueInvite } from './accounts.mjs';

const [command, role] = process.argv.slice(2);
if (!['invite', 'serve', 'revoke'].includes(command) || (role && role !== 'seller')) {
  throw new Error('Use npm run account or npm run invite [-- seller]');
}
let file = process.env.MARKETPLACE_DB;
if (!file) {
  const dir = join(homedir(), 'marketplace-data');
  mkdirSync(dir, {recursive:true, mode:0o700});
  file = join(dir, 'marketplace.sqlite');
}
const db = openMarketplace(file);
if (command === 'revoke') {
  console.log('Revoked invitations:', db.prepare('DELETE FROM invites').run().changes);
  db.close();
} else if (command === 'invite') {
  console.log(issueInvite(db, role === 'seller'));
  db.close();
} else {
  const server = createAccountServer(db);
  server.on('close', () => db.close());
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => server.close());
  server.listen(3001, '127.0.0.1', () => console.log('http://127.0.0.1:3001'));
}
