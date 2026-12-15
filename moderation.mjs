import { AccountError } from './accounts.mjs';

const invalid = () => new AccountError(422,'اطلاعات گزارش معتبر نیست.');
const missing = () => new AccountError(404,'محتوا یا گزارش پیدا نشد.');
const idValid = id => Number.isSafeInteger(id) && id > 0;
const reasons = new Set(['spam','inappropriate','other']);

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

export function reportContent(db, user, input) {
  if (!input || Object.keys(input).some(k => !['listingId','commentId','reason','note'].includes(k)) ||
      !idValid(input.listingId) || (input.commentId != null && !idValid(input.commentId)) ||
      !reasons.has(input.reason) || (input.note != null && typeof input.note !== 'string')) throw invalid();
  const note = (input.note ?? '').trim();
  if (!note.isWellFormed() || note.includes('\0') || [...note].length > 500) throw invalid();
  const commentId = input.commentId ?? null;
  return transaction(db, () => {
    const listing = db.prepare(`SELECT l.seller_id FROM listings l JOIN members m ON m.id=l.seller_id
      WHERE l.id=? AND l.archived_at IS NULL AND m.active=1`).get(input.listingId);
    if (!listing || !db.prepare('SELECT 1 FROM members WHERE id=? AND active=1').get(user.id)) throw missing();
    const target = commentId == null ? listing : db.prepare(
      'SELECT author_id AS seller_id FROM comments WHERE id=? AND listing_id=? AND hidden_at IS NULL',
    ).get(commentId,input.listingId);
    if (!target) throw missing();
    if (target.seller_id === user.id) throw new AccountError(403,'گزارش محتوای خودتان مجاز نیست.');
    const duplicate = db.prepare(`SELECT 1 FROM content_reports WHERE reporter_id=? AND listing_id=?
      AND comment_id IS ? AND status='open'`).get(user.id,input.listingId,commentId);
    if (duplicate) throw new AccountError(409,'گزارش این محتوا در انتظار رسیدگی است.');
    const count = db.prepare('SELECT count(*) n FROM content_reports WHERE reporter_id=? AND created_at>?')
      .get(user.id,Date.now()-3600000).n;
    if (count >= 10) throw new AccountError(429,'تعداد گزارش‌ها بیش از حد مجاز است.');
    const result = db.prepare(`INSERT INTO content_reports(reporter_id,listing_id,comment_id,reason,note,created_at)
      VALUES (?,?,?,?,?,?)`).run(user.id,input.listingId,commentId,input.reason,note,Date.now());
    return {id:result.lastInsertRowid};
  });
}

// Operator-only functions. Never expose these through member HTTP routes.
export function listReports(db) {
  return db.prepare(`SELECT r.id,r.listing_id AS listingId,r.comment_id AS commentId,r.reason,r.note,
    r.status,r.created_at AS createdAt,r.resolved_at AS resolvedAt,r.resolved_by AS resolvedBy,
    r.reporter_id AS reporterId,l.title,c.body AS commentBody
    FROM content_reports r JOIN listings l ON l.id=r.listing_id
    LEFT JOIN comments c ON c.id=r.comment_id ORDER BY (r.status='open') DESC, r.id DESC LIMIT 100`).all();
}

export function resolveReport(db, id, action, operator) {
  if (!idValid(id) || !['hide','dismiss'].includes(action) || typeof operator !== 'string' ||
      !operator.trim() || operator.length > 100) throw invalid();
  return transaction(db, () => {
    const report = db.prepare("SELECT * FROM content_reports WHERE id=? AND status='open'").get(id);
    if (!report) throw missing();
    if (action === 'hide') {
      if (report.comment_id == null) {
        db.prepare('UPDATE listings SET archived_at=coalesce(archived_at,CURRENT_TIMESTAMP) WHERE id=?')
          .run(report.listing_id);
      } else {
        db.prepare('UPDATE comments SET hidden_at=coalesce(hidden_at,CURRENT_TIMESTAMP) WHERE id=? AND listing_id=?')
          .run(report.comment_id,report.listing_id);
      }
    }
    db.prepare('UPDATE content_reports SET status=?,resolved_at=?,resolved_by=? WHERE id=?')
      .run(action === 'hide' ? 'hidden' : 'dismissed',Date.now(),operator,id);
  });
}
