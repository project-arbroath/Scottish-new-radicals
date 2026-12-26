'use strict';
// Interactive, read-only R2 preflight. Secrets remain in this process's memory.
const readline = require('node:readline');
const { createTrialR2Bootstrap } = require('../prototype/staging/trial-r2-bootstrap.cjs');
const ACCOUNT = 'c1c9a562468ec4726fad271dedde1096';
let stage = 'local configuration';
function secret(prompt) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY || !process.stderr.isTTY) return reject(new Error('Interactive terminal required'));
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    rl._writeToOutput = () => {};
    process.stderr.write(prompt + ' ');
    rl.once('SIGINT', () => { rl.close(); reject(new Error('Cancelled')); });
    rl.question('', answer => { rl.close(); process.stderr.write('\n'); if (!answer) return reject(new Error('Empty input')); process.stderr.write('Entry received.\n'); resolve(answer); });
  });
}
(async () => {
  stage = 'R2 credential prompts';
  const numbers = { accessKey: await secret('1 of 4 — NUMBERS bucket access key ID (hidden):'), secretKey: await secret('2 of 4 — NUMBERS bucket secret access key (hidden):') };
  const backups = { accessKey: await secret('3 of 4 — BACKUPS bucket access key ID (hidden):'), secretKey: await secret('4 of 4 — BACKUPS bucket secret access key (hidden):') };
  stage = 'R2 read check';
  const r2 = createTrialR2Bootstrap({ account: ACCOUNT, numbers, backups });
  for (const [i, n] of ['433392582330','664054099001','546494423042','766618639521','271357998054','497869474422'].entries()) { stage = i < 2 ? 'R2 numbers bucket read' : 'R2 backups bucket read'; if (await r2.legacyExists(n) !== true) throw Error('Known synthetic marker not found'); }
  console.log('R2 credentials: read access verified against six known synthetic markers.');
  console.log('No data changed. Credentials were not saved.');
})().catch(error => { const message = String(error?.message || ''); const safe = /^(?:Synthetic bootstrap request unavailable \(curl exit [0-9]+\)|Synthetic evidence unavailable \(HTTP [0-9]+(?:; (?:AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|RequestTimeTooSkewed|ExpiredToken))?\)|Known synthetic marker not found|Synthetic bootstrap credentials unavailable)$/.test(message) ? ' ' + message + '.' : ''; console.error('\nCredential check stopped during ' + stage + '.' + safe + ' No data changed.'); process.exitCode = 1; });
