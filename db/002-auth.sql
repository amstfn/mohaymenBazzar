BEGIN IMMEDIATE;

CREATE TABLE credentials (
    member_id INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    username TEXT NOT NULL UNIQUE CHECK (length(username) BETWEEN 3 AND 32 AND username NOT GLOB '*[^a-z0-9_]*'),
    salt TEXT NOT NULL,
    hash TEXT NOT NULL
) STRICT;

CREATE TABLE invites (
    digest TEXT PRIMARY KEY,
    can_sell INTEGER NOT NULL CHECK (can_sell IN (0, 1)),
    expires INTEGER NOT NULL CHECK (expires > 0)
) STRICT;

CREATE TABLE sessions (
    digest TEXT PRIMARY KEY,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL CHECK (expires > 0)
) STRICT;

CREATE INDEX sessions_by_member ON sessions(member_id);

PRAGMA user_version = 2;
COMMIT;
