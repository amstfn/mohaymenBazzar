BEGIN IMMEDIATE;
ALTER TABLE comments ADD COLUMN hidden_at TEXT;
CREATE TABLE content_reports (
  id INTEGER PRIMARY KEY,
  reporter_id INTEGER NOT NULL REFERENCES members(id),
  listing_id INTEGER NOT NULL REFERENCES listings(id),
  comment_id INTEGER REFERENCES comments(id),
  reason TEXT NOT NULL CHECK (reason IN ('spam','inappropriate','other')),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','hidden')),
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT
) STRICT;
CREATE UNIQUE INDEX open_listing_report ON content_reports(reporter_id,listing_id)
  WHERE comment_id IS NULL AND status='open';
CREATE UNIQUE INDEX open_comment_report ON content_reports(reporter_id,comment_id)
  WHERE comment_id IS NOT NULL AND status='open';
CREATE INDEX reports_by_time ON content_reports(reporter_id,created_at);
PRAGMA user_version = 5;
COMMIT;
