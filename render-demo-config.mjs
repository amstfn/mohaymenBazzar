import { digest } from './accounts.mjs';
import { canonicalOrigin } from './deployment.mjs';

export function renderDemoConfig(env) {
  if (env.RENDER !== 'true') throw new Error('Render demo must run on Render');
  const origin = canonicalOrigin(env.RENDER_EXTERNAL_URL);
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const viewer = env.DEMO_VIEWER_INVITE;
  const seller = env.DEMO_SELLER_INVITE;
  const valid = value => typeof value === 'string' && /^[A-Za-z0-9+/_=-]{32,128}$/.test(value);
  if (!valid(viewer) || !valid(seller) || viewer === seller) {
    throw new Error('Two distinct random demo invite secrets are required');
  }
  return { origin, port, viewer, seller };
}

// Demo only. Bootstrap a fresh database once. Never reissue a shared
// privilege-bearing secret after any member has registered.
export function seedDemoInvites(db, {viewer, seller}, now = Date.now()) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM invites WHERE expires <= ?').run(now);
    const hasMembers = db.prepare('SELECT 1 FROM members LIMIT 1').get();
    if (!hasMembers) {
      for (const [secret, canSell] of [[viewer, 0], [seller, 1]]) {
        db.prepare('INSERT OR IGNORE INTO invites VALUES (?, ?, ?)')
          .run(digest(secret), canSell, now + 86400000);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
