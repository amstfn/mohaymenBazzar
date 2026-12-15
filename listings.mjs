import { randomInt } from 'node:crypto';
import { AccountError } from './accounts.mjs';
import { contactDomain, publicContact } from './contact.mjs';

const categories = new Set(['food', 'handmade', 'personal']);
const fields = ['title', 'description', 'category', 'price_toman', 'stock', 'contact_ref'];
const missing = () => new AccountError(404, 'آگهی پیدا نشد.');
function invalid(message = 'اطلاعات آگهی معتبر نیست.') {
  throw new AccountError(422, message);
}

function normalized(text) {
  return text.trim().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/‌/g, ' ').toLowerCase();
}

function values(input, partial, domain) {
  const keys = Object.keys(input);
  if (!keys.length || keys.some(key => !fields.includes(key))) invalid();
  const result = {};
  for (const key of fields) {
    if (partial && !Object.hasOwn(input, key)) continue;
    const value = input[key];
    if (key === 'contact_ref') {
      const email = publicContact(value, domain);
      if (!email) invalid('ایمیل سازمانی معتبر با دامنهٔ ' + domain + ' وارد کنید.');
      result[key] = email;
    } else if (key === 'title' || key === 'description') {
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
  l.seller_id = ? AS mine, l.archived_at IS NOT NULL AS archived,
  (SELECT json_group_array(id ORDER BY position) FROM listing_photos WHERE listing_id=l.id) AS photoIds`;
const source = 'FROM listings l JOIN members m ON m.id=l.seller_id AND m.active=1';
function present(row) {
  return {...row, photoIds: JSON.parse(row.photoIds), mine: Boolean(row.mine), archived: Boolean(row.archived)};
}

export function listingService(db, options = {}) {
  const domain = contactDomain(options.contactDomain ?? 'example.test');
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
    // Never expose legacy login handles as public contact details.
    const row = db.prepare(`SELECT ${summary}, l.description,
      CASE WHEN l.contact_confirmed=1 THEN l.contact_ref ELSE NULL END AS contact_ref
      ${source}
      WHERE l.id=? AND (l.archived_at IS NULL OR l.seller_id=?)`).get(user.id,id,user.id);
    if (!row) throw missing();
    return present(row);
  }

  function create(user, input) {
    const item = values(input, false, domain);
    const result = db.prepare(`INSERT INTO listings
      (seller_id,title,description,category,price_toman,stock,contact_ref,contact_confirmed)
      SELECT m.id,?,?,?,?,?,?,1 FROM members m
      WHERE m.id=? AND m.active=1 AND m.can_sell=1`)
      .run(item.title,item.description,item.category,item.price_toman,item.stock,item.contact_ref,user.id);
    if (!result.changes) throw new AccountError(403, 'ثبت آگهی برای این حساب مجاز نیست.');
    return detail(user,result.lastInsertRowid);
  }

  function update(user, id, input) {
    const archive = Object.keys(input).length === 1 && input.archived === true;
    const patch = archive ? {} : values(input, true, domain);
    // Only keys from the fixed field list can reach the assignment clause.
    const assignments = archive ? 'archived_at=CURRENT_TIMESTAMP' :
      Object.keys(patch).map(key => key + '=?').join(',') +
      (Object.hasOwn(patch, 'contact_ref') ? ',contact_confirmed=1' : '');
    const result = db.prepare(`UPDATE listings SET ${assignments}
      WHERE id=? AND seller_id=? AND archived_at IS NULL
      AND EXISTS (SELECT 1 FROM members WHERE id=seller_id AND active=1 AND can_sell=1)`)
      .run(...Object.values(patch), id, user.id);
    if (!result.changes) throw missing();
    return detail(user,id);
  }
  function photo(user, id, photoId) {
    const row = db.prepare(`SELECT p.image FROM listing_photos p
      JOIN listings l ON l.id=p.listing_id JOIN members m ON m.id=l.seller_id
      WHERE p.id=? AND l.id=? AND m.active=1 AND (l.archived_at IS NULL OR l.seller_id=?)`)
      .get(photoId,id,user.id);
    if (!row) throw missing();
    return row.image;
  }

  function requireOwner(user, id) {
    const allowed = db.prepare(`SELECT 1 FROM listings l JOIN members m ON m.id=l.seller_id
      WHERE l.id=? AND l.seller_id=? AND l.archived_at IS NULL AND m.active=1 AND m.can_sell=1`)
      .get(id,user.id);
    if (!allowed) throw missing();
  }

  function savePhotos(user, id, input, photos, keep) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (id == null) {
        id = create(user,input).id;
      } else {
        requireOwner(user,id);
        if (input) update(user,id,input);
      }
      const read = db.prepare('SELECT image FROM listing_photos WHERE listing_id=? AND id=?');
      const retained = keep.map(photoId => {
        const row = read.get(id,photoId);
        if (!row) invalid('عکس قبلی پیدا نشد. آگهی را دوباره باز کنید.');
        return row.image;
      });
      db.prepare(`DELETE FROM listing_photos WHERE listing_id=? AND EXISTS
        (SELECT 1 FROM listings WHERE id=? AND seller_id=? AND archived_at IS NULL)`)
        .run(id,id,user.id);
      const insert = db.prepare('INSERT INTO listing_photos(id,listing_id,position,image) VALUES (?,?,?,?)');
      retained.forEach((bytes,index) => insert.run(keep[index],id,index+1,bytes));
      photos.forEach((bytes,index) => insert.run(randomInt(1,2**48),id,keep.length+index+1,bytes));
      const saved = detail(user,id);
      db.exec('COMMIT');
      return saved;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {list,detail,create,update,photo,requireOwner,savePhotos};
}
