import { openMarketplace } from './open.mjs';

const db = openMarketplace(process.argv[2]);
db.close();
console.log('Marketplace database ready (schema v1).');
