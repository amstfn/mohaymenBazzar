import { AccountError, digest, hashPassword, randomToken, validPassword } from './accounts.mjs';

const invalid = () => new AccountError(422, 'کد بازیابی یا رمز عبور معتبر نیست.');

function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function lookup(db, username) {
  if (typeof username !== 'string' || !/^[a-z0-9_]{3,32}$/i.test(username)) throw invalid();
  const row = db.prepare(`SELECT m.id, m.active, m.can_sell, c.username FROM members m
    JOIN credentials c ON c.member_id=m.id WHERE c.username=?`).get(username.toLowerCase());
  if (!row) throw new Error('عضو پیدا نشد.');
  return row;
}

// These functions are used by the local operator CLI. Database access is the authority.
export function listMembers(db) {
  return db.prepare(`SELECT m.id, c.username, m.display_name, m.active, m.can_sell
    FROM members m JOIN credentials c ON c.member_id=m.id ORDER BY m.id`).all()
    .map(row => ({id:row.id, username:row.username, displayName:row.display_name,
      active:Boolean(row.active), canSell:Boolean(row.can_sell)}));
}

export function changeMember(db, username, changes) {
  const keys = Object.keys(changes);
  if (!keys.length || keys.some(k => !['active','canSell'].includes(k) || typeof changes[k] !== 'boolean')) {
    throw invalid();
  }
  return transaction(db, () => {
    const row = lookup(db, username);
    const active = changes.active ?? Boolean(row.active);
    const canSell = changes.canSell ?? Boolean(row.can_sell);
    db.prepare('UPDATE members SET active=?, can_sell=? WHERE id=?').run(+active,+canSell,row.id);
    // Revoke even on an idempotent operation, so the operator can explicitly sign out a member.
    db.prepare('DELETE FROM sessions WHERE member_id=?').run(row.id);
    db.prepare('DELETE FROM password_resets WHERE member_id=?').run(row.id);
  });
}

export function revokeMemberSessions(db, username) {
  return transaction(db, () => {
    const row = lookup(db, username);
    db.prepare('DELETE FROM sessions WHERE member_id=?').run(row.id);
    db.prepare('DELETE FROM password_resets WHERE member_id=?').run(row.id);
  });
}

export function issueReset(db, username) {
  return transaction(db, () => {
    const row = lookup(db, username);
    if (!row.active) throw new Error('حساب غیرفعال است.');
    const token = randomToken();
    db.prepare('INSERT OR REPLACE INTO password_resets VALUES (?,?,?)')
      .run(row.id, digest(token), Date.now() + 15 * 60 * 1000);
    return token;
  });
}

export async function resetPassword(db, token, password) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) || !validPassword(password)) throw invalid();
  const hashOfToken = digest(token);
  const find = () => db.prepare(`SELECT r.member_id FROM password_resets r
    JOIN members m ON m.id=r.member_id WHERE r.digest=? AND r.expires>? AND m.active=1`)
    .get(hashOfToken, Date.now());
  if (!find()) throw invalid();
  const salt = randomToken();
  const hash = await hashPassword(password, salt);
  transaction(db, () => {
    const row = find();
    if (!row) throw invalid();
    const result = db.prepare('UPDATE credentials SET salt=?, hash=? WHERE member_id=?')
      .run(salt,hash.toString('hex'),row.member_id);
    if (!result.changes) throw invalid();
    db.prepare('DELETE FROM password_resets WHERE member_id=?').run(row.member_id);
    db.prepare('DELETE FROM sessions WHERE member_id=?').run(row.member_id);
  });
}
