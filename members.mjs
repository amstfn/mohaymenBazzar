import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { openMarketplace } from './db/open.mjs';
import { changeMember, issueReset, listMembers, revokeMemberSessions } from './management.mjs';

const [command, username, ...extra] = process.argv.slice(2);
const commands = ['list','enable','disable','seller','viewer','signout','reset'];
if (!commands.includes(command) || extra.length || (command === 'list' ? username : !username)) {
  throw new Error('Use npm run members -- list|enable|disable|seller|viewer|signout|reset [username]');
}
const file = process.env.MARKETPLACE_DB;
if (!file || !isAbsolute(file) || !existsSync(file)) {
  throw new Error('MARKETPLACE_DB must point to an existing absolute database path');
}
const db = openMarketplace(file);
try {
  if (command === 'list') console.table(listMembers(db));
  else if (command === 'reset') console.log(issueReset(db,username));
  else if (command === 'signout') { revokeMemberSessions(db,username); console.log('Sessions revoked'); }
  else {
    const changes = command === 'enable' || command === 'disable'
      ? {active:command === 'enable'} : {canSell:command === 'seller'};
    changeMember(db,username,changes);
    console.log('Member updated; sessions revoked');
  }
} finally { db.close(); }
