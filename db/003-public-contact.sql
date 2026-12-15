BEGIN IMMEDIATE;
-- Legacy contact_ref values were login handles. Never publish them implicitly.
ALTER TABLE listings ADD COLUMN contact_confirmed INTEGER NOT NULL DEFAULT 0
  CHECK (contact_confirmed IN (0, 1));
PRAGMA user_version = 3;
COMMIT;
