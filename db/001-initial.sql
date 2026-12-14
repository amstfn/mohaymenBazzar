PRAGMA foreign_keys = ON;
BEGIN;

CREATE TABLE members (
    id INTEGER PRIMARY KEY,
    identity_key TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 100),
    can_sell INTEGER NOT NULL DEFAULT 0 CHECK (can_sell IN (0, 1)),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;

CREATE TABLE listings (
    id INTEGER PRIMARY KEY,
    seller_id INTEGER NOT NULL REFERENCES members(id),
    title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 100),
    category TEXT NOT NULL CHECK (category IN ('food', 'handmade', 'personal')),
    description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 2000),
    price_toman INTEGER NOT NULL CHECK (price_toman BETWEEN 1 AND 1000000000),
    stock INTEGER NOT NULL CHECK (stock BETWEEN 0 AND 10000),
    contact_ref TEXT NOT NULL CHECK (length(trim(contact_ref)) BETWEEN 1 AND 120),
    archived_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE listing_photos (
    id INTEGER PRIMARY KEY,
    listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 3),
    image BLOB NOT NULL CHECK (length(image) BETWEEN 1 AND 1048576),
    UNIQUE (listing_id, position)
) STRICT;

CREATE TABLE comments (
    id INTEGER PRIMARY KEY,
    listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    author_id INTEGER NOT NULL REFERENCES members(id),
    body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 500),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX listings_by_seller ON listings (seller_id, id DESC);
CREATE INDEX active_listings ON listings (id DESC) WHERE archived_at IS NULL;
CREATE INDEX comments_by_listing ON comments (listing_id, id DESC);

PRAGMA user_version = 1;
COMMIT;
