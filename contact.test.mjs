import test from 'node:test';
import assert from 'node:assert/strict';
import { contactDomain, publicContact } from './contact.mjs';

test('contact domain and exact organizational email are validated', () => {
  assert.equal(contactDomain('Example.TEST'), 'example.test');
  for (const value of [undefined, '', 'localhost', 'example.test/path', '*.example.test', '-bad.test']) {
    assert.throws(() => contactDomain(value));
  }
  assert.equal(publicContact(' Team@EXAMPLE.TEST ', 'example.test'), 'Team@example.test');
  for (const value of [null, '', 'team@evil.test', 'team@sub.example.test',
    'team@example.test.evil.test', 'a..b@example.test', 'a@example.test\n', 'x'.repeat(65)+'@example.test']) {
    assert.equal(publicContact(value, 'example.test'), null);
  }
});
