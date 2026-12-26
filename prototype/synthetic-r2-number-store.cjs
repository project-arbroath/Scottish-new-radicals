'use strict';
// Synthetic-only R2 markers in the separately locked test bucket.
// Completeness and disaster recovery are NOT established.
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function classifySyntheticReservation(result, verifyExists) {
  if (result.code === 0 && ['200', '201'].includes(result.status)) {
    if (await verifyExists()) return 'created';
    throw new Error('Synthetic reservation readback unavailable');
  }
  if (result.status === '412') return 'exists';
  if (result.status === '409' && await verifyExists()) return 'exists';
  throw new Error(`Synthetic reservation uncertain (HTTP ${result.status}, curl ${result.code})`);
}

function createSyntheticR2NumberStore({ account, accessKey, secretKey, prefix = '', requestImpl, spawnImpl = spawn, beforeAttempt = async () => {} }) {
  if (typeof beforeAttempt !== 'function') throw new Error('Invalid synthetic attempt guard');
  if (!/^[a-f0-9]{32}$/.test(account) || !/^[A-Za-z0-9]{16,128}$/.test(accessKey) || !/^[A-Za-z0-9/+=]{16,256}$/.test(secretKey)) throw new Error('Invalid synthetic R2 configuration');
  if (typeof prefix !== 'string' || !/^(?:|trials\/[a-z0-9][a-z0-9-]{0,63}\/issued\/)$/.test(prefix)) throw new Error('Invalid synthetic number prefix');
  const config = `user = "${accessKey}:${secretKey}"\naws-sigv4 = "aws:amz:auto:s3"\n`;
  async function reserveOnce(number) {
    if (typeof number !== 'string' || !/^\d{12}$/.test(number)) throw new Error('Invalid synthetic number');
    if (requestImpl) {
      await beforeAttempt('r2_put');
      const result = await requestImpl({ method: 'PUT', number, prefix, ifNoneMatch: '*' });
      return classifySyntheticReservation(result, async () => {
        await beforeAttempt('r2_read');
        const head = await requestImpl({ method: 'HEAD', number, prefix });
        return head.code === 0 && head.status === '200';
      });
    }
    const folder = await mkdtemp(path.join(os.tmpdir(), 'snr-number-test-'));
    try {
      const source = path.join(folder, 'empty'), response = path.join(folder, 'response');
      await writeFile(source, '', { mode: 0o600 });
      const url = `https://${account}.r2.cloudflarestorage.com/snr-synthetic-numbers/${prefix}${number}`;
      const args = ['-q', '--config', '-', '--silent', '--show-error', '--fail', '--connect-timeout', '2', '--max-time', '3', '--header', `x-amz-content-sha256: ${createHash('sha256').update('').digest('hex')}`, '--header', 'If-None-Match: *', '--upload-file', source, '--output', response, '--write-out', '%{http_code}', url];
      const request = options => new Promise((resolve, reject) => {
        const child = spawnImpl('curl', options, { stdio: ['pipe', 'pipe', 'ignore'] });
        let status = ''; child.stdout.setEncoding('utf8'); child.stdout.on('data', part => { status += part; });
        // Bound the subprocess as well as curl's own network timeout. Any
        // uncertain outcome remains unavailable and cannot issue a number.
        const timer = setTimeout(() => child.kill('SIGKILL'), 3500);
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.once('close', code => { clearTimeout(timer); resolve({ code, status }); });
        child.stdin.on('error', () => {}); child.stdin.end(config);
      });
      await beforeAttempt('r2_put');
      const result = await request(args);
      return await classifySyntheticReservation(result, async () => {
        // A bucket lock can return 409 before evaluating If-None-Match. Only
        // treat it as an existing reservation after a successful HEAD check.
        await beforeAttempt('r2_read');
        const head = await request(['-q', '--config', '-', '--silent', '--show-error', '--fail', '--connect-timeout', '2', '--max-time', '3', '--header', `x-amz-content-sha256: ${createHash('sha256').update('').digest('hex')}`, '--head', '--output', response, '--write-out', '%{http_code}', url]);
        return head.code === 0 && head.status === '200';
      });
    } finally { await rm(folder, { recursive: true, force: true }); }
  }
  return { reserveOnce };
}
module.exports = { createSyntheticR2NumberStore, classifySyntheticReservation };
