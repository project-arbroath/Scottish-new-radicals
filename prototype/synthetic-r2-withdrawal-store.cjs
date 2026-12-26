'use strict';
// Synthetic test adapter only. The selected bucket is not deletion-protected.
const { spawn } = require('node:child_process');
const { createHash, timingSafeEqual } = require('node:crypto');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

function createSyntheticR2WithdrawalStore({ account, accessKey, secretKey }) {
  if (!/^[a-f0-9]{32}$/.test(account) || !/^[A-Za-z0-9]{16,128}$/.test(accessKey) || !/^[A-Za-z0-9/+=]{16,256}$/.test(secretKey)) throw new Error('Invalid synthetic R2 configuration');
  const config = `user = "${accessKey}:${secretKey}"\naws-sigv4 = "aws:amz:auto:s3"\n`;
  async function request(eventId, inputFile, outputFile, digest) {
    const url = `https://${account}.r2.cloudflarestorage.com/snr-synthetic-backups/ledger-synthetic/encrypted-withdrawals/${eventId}.gpg`;
    const args = ['-q', '--config', '-', '--silent', '--show-error', '--fail', '--connect-timeout', '10', '--max-time', '30', '--header', `x-amz-content-sha256: ${digest}`, '--output', outputFile, '--write-out', '%{http_code}'];
    if (inputFile) args.push('--header', 'If-None-Match: *', '--upload-file', inputFile);
    args.push(url);
    return new Promise((resolve, reject) => {
      const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'ignore'] });
      let status = '';
      child.stdout.setEncoding('utf8'); child.stdout.on('data', part => { status += part; });
      child.once('error', reject); child.once('close', code => resolve({ code, status }));
      child.stdin.on('error', () => {}); child.stdin.end(config);
    });
  }
  async function putVerified(eventId, ciphertext) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(eventId) || !Buffer.isBuffer(ciphertext) || !ciphertext.length) throw new Error('Invalid synthetic encrypted evidence');
    const folder = await mkdtemp(path.join(os.tmpdir(), 'snr-withdrawal-test-'));
    try {
      const source = path.join(folder, 'evidence.gpg'), response = path.join(folder, 'response'), download = path.join(folder, 'readback.gpg');
      await writeFile(source, ciphertext, { mode: 0o600 });
      const upload = await request(eventId, source, response, createHash('sha256').update(ciphertext).digest('hex'));
      if (upload.code && !['000', '409', '412'].includes(upload.status)) throw new Error(`Synthetic evidence upload failed (HTTP ${upload.status}, curl ${upload.code})`);
      const fetched = await request(eventId, null, download, createHash('sha256').update('').digest('hex'));
      if (fetched.code) throw new Error(`Synthetic evidence readback failed (HTTP ${fetched.status}, curl ${fetched.code})`);
      const actual = await readFile(download);
      if (actual.length !== ciphertext.length || !timingSafeEqual(actual, ciphertext)) throw new Error('Synthetic evidence readback mismatch');
    } finally { await rm(folder, { recursive: true, force: true }); }
  }
  return { putVerified };
}
module.exports = { createSyntheticR2WithdrawalStore };
