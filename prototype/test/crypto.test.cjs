const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const c = require('../crypto.cjs');
test('normalisation preserves distinct local parts and strips surrounding whitespace', () => {
  assert.equal(c.normalizeEmail(' Test+tag@EXAMPLE.test '), 'Test+tag@example.test');
  assert.notEqual(c.normalizeEmail('Test@example.test'), c.normalizeEmail('test@example.test'));
  for (const email of ['a..b@example.test', 'a@-example.test', 'a@foo..test', 'a\n@example.test']) assert.throws(() => c.normalizeEmail(email));
});
test('lookup requires keyed, independent secrets', () => {
  const key = randomBytes(32);
  assert.deepEqual(c.emailLookup('test@EXAMPLE.test', key), c.emailLookup('test@example.test', key));
  assert.notDeepEqual(c.emailLookup('test@example.test', key), c.emailLookup('test@example.test', randomBytes(32)));
  assert.throws(() => c.emailLookup('test@example.test', Buffer.alloc(0)));
});
test('AEAD authenticates record, key version and ciphertext', () => {
  const key = randomBytes(32), details = { name: 'Synthetic Example', email: 'test@example.test' };
  const envelope = c.encryptDetails(details, key, 'test-key', 'record-1');
  assert.deepEqual(c.decryptDetails(envelope, key, 'record-1'), details);
  assert.throws(() => c.decryptDetails(envelope, key, 'record-2'));
  assert.throws(() => c.decryptDetails({ ...envelope, keyVersion: 'other' }, key, 'record-1'));
  assert.throws(() => c.decryptDetails({ ...envelope, ciphertext: Buffer.alloc(20).toString('base64') }, key, 'record-1'));
  assert.notEqual(c.encryptDetails(details, key, 'test-key', 'record-1').nonce, envelope.nonce);
});
test('public references are strings; credentials are separate high-entropy tokens', () => {
  assert.match(c.publicReference(), /^\d{12}$/);
  assert.match(c.token(), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(c.digest(c.token()).length, 32);
});
