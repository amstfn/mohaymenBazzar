import { AccountError } from './accounts.mjs';

const categories = new Set(['food', 'handmade', 'personal']);
const fields = ['title', 'description', 'category', 'price_toman', 'stock'];
const missing = () => new AccountError(404, 'آگهی پیدا نشد.');
function invalid(message = 'اطلاعات آگهی معتبر نیست.') {
  throw new AccountError(422, message);
}

function normalized(text) {
  return text.trim().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/‌/g, ' ').toLowerCase();
}

function values(input, partial) {
  const keys = Object.keys(input);
  if (!keys.length || keys.some(key => !fields.includes(key))) invalid();
  const result = {};
  for (const key of fields) {
    if (partial && !Object.hasOwn(input, key)) continue;
    const value = input[key];
    if (key === 'title' || key === 'description') {
      const limit = key === 'title' ? 100 : 2000;
      if (typeof value !== 'string' || !value.trim() || value.includes('\0') ||
          !value.isWellFormed() || [...value.trim()].length > limit) {
        invalid(key === 'title' ? 'عنوان باید بین ۱ تا ۱۰۰ نویسه باشد.' : 'توضیحات باید بین ۱ تا ۲۰۰۰ نویسه باشد.');
      }
      result[key] = value.trim();
    } else {
      if (key === 'category' && !categories.has(value)) invalid('دسته‌بندی معتبر نیست.');
      if (key === 'stock' && (!Number.isInteger(value) || value < 0 || value > 10000)) invalid('موجودی باید بین صفر و ۱۰٬۰۰۰ باشد.');
      if (key === 'price_toman' && (!Number.isInteger(value) || value < 1 || value > 1e9)) invalid('قیمت باید بین ۱ و یک میلیارد تومان باشد.');
      result[key] = value;
    }
  }
  return result;
}

const summary = `l.id, l.title, l.category, l.price_toman, l.stock, m.display_name AS seller,
  l.seller_id = ? AS mine, l.archived_at IS NOT NULL AS archived`;
const source = 'FROM listings l JOIN members m ON m.id=l.seller_id AND m.active=1';
function present(row) {
  return {...row, mine: Boolean(row.mine), archived: Boolean(row.archived)};
}

export function listingService(db) {
  db.function('market_normalize', {deterministic:true}, normalized);

  function list(user, params, mine) {
    const category = params.get('category');
    const cursor = params.get('cursor');
    const term = params.get('q') ?? '';
    if (term.length > 200 || term.includes('\0') ||
        (category !== null && !categories.has(category)) ||
        (cursor !== null && (!/^[1-9]\d*$/.test(cursor) || !Number.isSafeInteger(Number(cursor))))) {
      invalid('فیلتر یا شمارهٔ صفحه معتبر نیست.');
    }
    const where = [mine ? 'l.seller_id=?' : 'l.archived_at IS NULL'];
    const args = [user.id];
    if (mine) args.push(user.id);
    if (category) { where.push('l.category=?'); args.push(category); }
    if (cursor) { where.push('l.id<?'); args.push(Number(cursor)); }
    if (term.trim()) { where.push('instr(market_normalize(l.title), ?) > 0'); args.push(normalized(term)); }
    const rows = db.prepare(`SELECT ${summary} ${source}
      WHERE ${where.join(' AND ')} ORDER BY l.id DESC LIMIT 21`).all(...args);
    return {items: rows.slice(0,20).map(present), nextCursor: rows.length > 20 ? rows[19].id : null};
  }

  function detail(user, id) {
    // A legacy contact_ref can contain non-local data. Expose only account handles.
    const row = db.prepare(`SELECT ${summary}, l.description, c.username AS contact_ref
      ${source} LEFT JOIN credentials c ON c.member_id=l.seller_id
      WHERE l.id=? AND (l.archived_at IS NULL OR l.seller_id=?)`).get(user.id,id,user.id);
    if (!row) throw missing();
    return present(row);
  }

  function create(user, input) {
    const item = values(input, false);
    const result = db.prepare(`INSERT INTO listings
      (seller_id,title,description,category,price_toman,stock,contact_ref)
      SELECT m.id,?,?,?,?,?,c.username FROM members m JOIN credentials c ON c.member_id=m.id
      WHERE m.id=? AND m.active=1 AND m.can_sell=1`)
      .run(item.title,item.description,item.category,item.price_toman,item.stock,user.id);
    if (!result.changes) throw new AccountError(403, 'ثبت آگهی برای این حساب مجاز نیست.');
    return detail(user,result.lastInsertRowid);
  }

  function update(user, id, input) {
    const archive = Object.keys(input).length === 1 && input.archived === true;
    const patch = archive ? {} : values(input, true);
    // Only keys from the fixed field list can reach the assignment clause.
    const assignments = archive ? 'archived_at=CURRENT_TIMESTAMP' :
      Object.keys(patch).map(key => key + '=?').join(',');
    const result = db.prepare(`UPDATE listings SET ${assignments}
      WHERE id=? AND seller_id=? AND archived_at IS NULL
      AND EXISTS (SELECT 1 FROM members WHERE id=seller_id AND active=1 AND can_sell=1)`)
      .run(...Object.values(patch), id, user.id);
    if (!result.changes) throw missing();
    return detail(user,id);
  }
  return {list,detail,create,update};
}
