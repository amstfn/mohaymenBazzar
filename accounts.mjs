import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
export const validPassword = value => typeof value === 'string' && value.isWellFormed() &&
  [...value].length >= 15 && value.length <= 128;
export const hashPassword = (password, salt) =>
  derive(password, salt, 64, {N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024});
export const randomToken = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');
export const lifetime = 8 * 3600;

export class AccountError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function issueInvite(db, seller) {
  const invite = randomToken();
  db.prepare('DELETE FROM invites WHERE expires <= ?').run(Date.now());
  db.prepare('INSERT INTO invites VALUES (?, ?, ?)').run(digest(invite), seller ? 1 : 0, Date.now() + 86400000);
  return invite;
}

export function member(db, token) {
  return db.prepare(`SELECT m.id, m.display_name, m.can_sell FROM sessions s
    JOIN members m ON m.id=s.member_id WHERE s.digest=? AND s.expires>? AND m.active=1`)
    .get(digest(token), Date.now());
}

export function profile(row, token) {
  return { displayName: row.display_name, canSell: Boolean(row.can_sell), csrf: digest('csrf:' + token) };
}

const invalid = () => new AccountError(422, 'کد دعوت یا اطلاعات ثبت‌نام معتبر نیست. نام کاربری دیگری را هم بررسی کنید.');
const denied = () => new AccountError(401, 'نام کاربری یا رمز عبور درست نیست یا حساب غیرفعال است.');

function register(db, data, username, salt, hash) {
  const invite = db.prepare('DELETE FROM invites WHERE digest=? AND expires>? RETURNING can_sell')
    .get(digest(data.invite), Date.now());
  if (!invite || db.prepare('SELECT 1 FROM credentials WHERE username=?').get(username)) throw invalid();
  const result = db.prepare('INSERT INTO members(identity_key,display_name,can_sell) VALUES (?,?,?)')
    .run('local:' + randomToken(), data.displayName.trim(), invite.can_sell);
  db.prepare('INSERT INTO credentials VALUES (?,?,?,?)')
    .run(result.lastInsertRowid, username, salt, hash.toString('hex'));
  return result.lastInsertRowid;
}

export async function authenticate(db, data, signup, oldToken) {
  const {username, password, displayName, invite} = data;
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{3,32}$/.test(username) ||
      !validPassword(password)) {
    throw new AccountError(422, 'نام کاربری یا طول رمز عبور معتبر نیست.');
  }
  if (signup && (typeof displayName !== 'string' || !displayName.trim() || displayName.length > 100 ||
      /[\x00-\x1f]/.test(displayName) || typeof invite !== 'string' ||
      !db.prepare('SELECT 1 FROM invites WHERE digest=? AND expires>?').get(digest(invite), Date.now()))) {
    throw invalid();
  }
  const key = username.toLowerCase();
  const account = signup ? null : db.prepare('SELECT * FROM credentials WHERE username=?').get(key);
  const salt = account?.salt ?? randomToken();
  const hash = await hashPassword(password, salt);
  if (!signup && (!account || !timingSafeEqual(hash, Buffer.from(account.hash,'hex')))) throw denied();

  // No asynchronous work inside the transaction. Recheck invite and active state after scrypt.
  const token = randomToken();
  db.exec('BEGIN IMMEDIATE');
  try {
    // A password reset may have completed while scrypt was running.
    if (!signup && !db.prepare('SELECT 1 FROM credentials WHERE member_id=? AND salt=? AND hash=?')
      .get(account.member_id, account.salt, account.hash)) throw denied();
    const id = signup ? register(db, data, key, salt, hash) : account.member_id;
    db.prepare('DELETE FROM sessions WHERE expires<=? OR digest=?').run(Date.now(), digest(oldToken));
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), id, Date.now() + lifetime * 1000);
    const row = member(db, token);
    if (!row) throw denied();
    db.exec('COMMIT');
    return { token, data: profile(row, token) };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
