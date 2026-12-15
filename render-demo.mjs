import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { renderDemoConfig, seedDemoInvites } from './render-demo-config.mjs';
import { openMarketplace } from './db/open.mjs';
import { createAccountServer } from './auth.mjs';

const config = renderDemoConfig(process.env);
const dir = join(tmpdir(), 'marketplace-render-demo');
mkdirSync(dir, {recursive:true, mode:0o700});
const db = openMarketplace(join(dir, 'demo.sqlite'));
try {
  seedDemoInvites(db, config);
} catch (error) {
  db.close();
  throw error;
}
const server = createAccountServer(db, {origin:config.origin});
server.on('close', () => db.close());
server.on('error', error => {
  db.close();
  console.error('Demo listener failed:', error.code);
  process.exitCode = 1;
});
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => server.close());
server.listen(config.port, '0.0.0.0', () => console.log('Render test service ready'));
