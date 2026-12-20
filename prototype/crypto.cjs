'use strict';
const { createCipheriv, createDecipheriv, createHmac, createHash, randomBytes, randomInt } = require('node:crypto');

// Conservative policy: preserve local-part case and all dots/plus suffixes.
// Domain is case-insensitive. Do not collapse potentially different mailboxes.
function normalizeEmail(input) {
  if (typeof input !== 'string') throw new TypeError('Invalid email');
  const email = input.trim();
  if (email.length > 254 || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(email)) throw new TypeError('Invalid email');
  const at = email.lastIndexOf('@');
  const domain = email.slice(at + 1).toLowerCase();
  if (email.slice(0, at).length > 64 || email.startsWith('.') || email.slice(0, at).endsWith('.') || email.slice(0, at).includes('..') || !domain.includes('.') || domain.split('.').some(label => !label || label.length > 63 || label.startsWith('-') || label.endsWith('-'))) throw new TypeError('Invalid email');
  return email.slice(0, at) + '@' + domain;
}
function key32(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new TypeError('Expected independent 32-byte key');
  return key;
}
function emailLookup(email, key) {
  return createHmac('sha256', key32(key)).update(normalizeEmail(email)).digest();
}
function encryptDetails(details, key, keyVersion, recordId) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key32(key), nonce);
  cipher.setAAD(Buffer.from(`details:v1:${recordId}:${keyVersion}`));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(details), 'utf8'), cipher.final()]);
  return { version: 1, keyVersion, nonce: nonce.toString('base64'), ciphertext: ciphertext.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}
function decryptDetails(envelope, key, recordId) {
  if (envelope.version !== 1) throw new TypeError('Unsupported envelope');
  const decipher = createDecipheriv('aes-256-gcm', key32(key), Buffer.from(envelope.nonce, 'base64'));
  decipher.setAAD(Buffer.from(`details:v1:${recordId}:${envelope.keyVersion}`));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]).toString('utf8'));
}
const token = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest();
const publicReference = () => Array.from({ length: 12 }, () => randomInt(10)).join('');
module.exports = { normalizeEmail, emailLookup, encryptDetails, decryptDetails, token, digest, publicReference };
