import { AccountError } from './accounts.mjs';

const missing = () => new AccountError(404, 'آگهی فعال پیدا نشد.');
const activeListing = `FROM listings l JOIN members seller ON seller.id=l.seller_id
  WHERE l.id=? AND l.archived_at IS NULL AND seller.active=1`;
const selectComments = `SELECT c.id, c.body, c.created_at, c.author_id,
  author.display_name AS author FROM comments c JOIN members author ON author.id=c.author_id`;

function present(row, user, sellerId) {
  return {
    id: row.id, body: row.body, author: row.author,
    createdAt: new Date(row.created_at.replace(' ', 'T') + 'Z').toISOString(),
    mine: row.author_id === user.id, isSeller: row.author_id === sellerId,
  };
}

export function commentService(db) {
  const listing = db.prepare('SELECT l.seller_id ' + activeListing);
  const insert = db.prepare(`INSERT INTO comments (listing_id, author_id, body)
    SELECT l.id, ?, ? ${activeListing} AND EXISTS (SELECT 1 FROM members WHERE id=? AND active=1)`);
  const one = db.prepare(selectComments + ' WHERE c.id=?');

  function list(user, id, params) {
    const item = listing.get(id);
    if (!item) throw missing();
    const cursor = params.get('cursor');
    if (cursor !== null && (!/^[1-9]\d*$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))) {
      throw new AccountError(422, 'شناسهٔ صفحهٔ نظرها معتبر نیست.');
    }
    const before = cursor === null ? '' : ' AND c.id < ?';
    const rows = db.prepare(selectComments + ' WHERE c.listing_id=? AND c.hidden_at IS NULL' + before + ' ORDER BY c.id DESC LIMIT 21')
      .all(id, ...(cursor === null ? [] : [Number(cursor)]));
    return {
      items: rows.slice(0,20).map(row => present(row,user,item.seller_id)),
      nextCursor: rows.length > 20 ? rows[19].id : null,
    };
  }

  function post(user, id, input) {
    const item = listing.get(id);
    if (!item) throw missing();
    const body = typeof input.body === 'string' ? input.body.trim() : '';
    if (Object.keys(input).length !== 1 || !body || !body.isWellFormed() ||
        body.includes('\0') || [...body].length > 500) {
      throw new AccountError(422, 'نظر باید بین ۱ تا ۵۰۰ نویسه باشد.');
    }
    const result = insert.run(user.id,body,id,user.id);
    if (!result.changes) throw missing();
    return present(one.get(result.lastInsertRowid),user,item.seller_id);
  }
  return {list,post};
}
