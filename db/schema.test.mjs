import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const migration = readFileSync(new URL('./001-initial.sql', import.meta.url), 'utf8');

test('initial migration enforces catalog integrity', (context) => {
    const database = new DatabaseSync(':memory:');
    context.after(() => database.close());
    database.exec(migration);
    assert.equal(database.prepare('PRAGMA user_version').get().user_version, 1);
    database.prepare('INSERT INTO members (id, identity_key, display_name, can_sell) VALUES (1, ?, ?, 1)')
        .run('company:1', 'فروشنده');

    const insertListing = database.prepare(
        'INSERT INTO listings (seller_id, title, category, description, price_toman, stock, contact_ref) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    const createListing = (seller, price, stock, category = 'food') =>
        insertListing.run(seller, 'نان', category, 'خانگی', price, stock, 'company:1');
    assert.throws(() => createListing(2, 30000, 0), /FOREIGN KEY/);
    assert.throws(() => createListing(1, 0, 0), /CHECK constraint/);
    assert.throws(() => createListing(1, 30000, -1), /CHECK constraint/);
    assert.throws(() => createListing(1, 30000, 0, 'unknown'), /CHECK constraint/);
    assert.equal(createListing(1, 30000, 0).changes, 1);

    const insertPhoto = database.prepare('INSERT INTO listing_photos (listing_id, position, image) VALUES (1, ?, ?)');
    assert.throws(() => insertPhoto.run(4, Buffer.from([1])), /CHECK constraint/);
    assert.throws(() => insertPhoto.run(1, Buffer.alloc(1048577)), /CHECK constraint/);
    insertPhoto.run(1, Buffer.from([1]));
    assert.throws(() => insertPhoto.run(1, Buffer.from([1])), /UNIQUE constraint/);

    const insertComment = database.prepare('INSERT INTO comments (listing_id, author_id, body) VALUES (1, ?, ?)');
    assert.throws(() => insertComment.run(2, 'نظر'), /FOREIGN KEY/);
    assert.throws(() => insertComment.run(1, ' '), /CHECK constraint/);
    insertComment.run(1, 'نظر');
    database.exec('DELETE FROM listings WHERE id = 1');
    assert.equal(database.prepare('SELECT count(*) AS total FROM listing_photos').get().total, 0);
    assert.equal(database.prepare('SELECT count(*) AS total FROM comments').get().total, 0);
});
