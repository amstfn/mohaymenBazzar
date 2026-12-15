import { deploymentConfig } from './deployment.mjs';
import { openMarketplace } from './db/open.mjs';
import { createAccountServer } from './auth.mjs';
import { contactDomain } from './contact.mjs';

const {origin,file} = deploymentConfig(process.env);
const domain = contactDomain(process.env.MARKETPLACE_CONTACT_DOMAIN);
const db = openMarketplace(file);
const server = createAccountServer(db,{origin, contactDomain:domain});
server.on('close', () => db.close());
server.on('error', error => {
  db.close();
  console.error('Marketplace listener failed:', error.code);
  process.exitCode = 1;
});
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => server.close());
server.listen(3001,'127.0.0.1',() => console.log('Marketplace upstream ready on 127.0.0.1:3001'));
