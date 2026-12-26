'use strict';
const { spawn } = require('node:child_process');
// Encrypt only fabricated evidence with a local test public key.
function createSyntheticEvidenceEncryptor({ fingerprint, gnupgHome }) {
  if (!/^[a-fA-F0-9]{40,64}$/.test(fingerprint) || typeof gnupgHome !== 'string' || !gnupgHome.startsWith('/private/tmp/')) throw new Error('Expected local synthetic GnuPG configuration');
  return plaintext => new Promise((resolve, reject) => {
    if (!Buffer.isBuffer(plaintext) || plaintext.length > 1024) return reject(new Error('Invalid synthetic evidence'));
    const child = spawn('gpg', ['--batch', '--yes', '--no-auto-key-retrieve', '--auto-key-locate', 'clear', '--trust-model', 'always', '--recipient', fingerprint, '--encrypt'], { env: { ...process.env, GNUPGHOME: gnupgHome }, stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks = []; let size = 0;
    child.stdout.on('data', chunk => { size += chunk.length; if (size > 16384) child.kill(); else chunks.push(chunk); });
    child.once('error', reject); child.once('close', code => code === 0 && size > 0 && size <= 16384 ? resolve(Buffer.concat(chunks)) : reject(new Error('Synthetic evidence encryption failed')));
    child.stdin.on('error', () => {}); child.stdin.end(plaintext);
  });
}
module.exports = { createSyntheticEvidenceEncryptor };
