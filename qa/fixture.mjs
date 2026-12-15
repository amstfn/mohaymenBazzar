import { openMarketplace } from '../db/open.mjs';
import { createAccountServer } from '../auth.mjs';

if (!process.send) throw new Error('Run npm run acceptance');
const db = openMarketplace(process.argv[2]);
const server = createAccountServer(db);
server.listen(0, '127.0.0.1', () => process.send(server.address().port));
process.once('disconnect', () => {
  server.close(() => db.close());
  server.closeAllConnections();
});
