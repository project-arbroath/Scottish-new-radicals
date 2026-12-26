'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { readPrivate, resendFields } = require('./resend-local.cjs');
const { createMail } = require('../resend-mail.cjs');

function main() {
  const addresses = process.argv.slice(2);
  if (addresses.length < 1 || addresses.length > 5 || addresses.some(address => address.includes(','))) {
    throw new Error('Expected one to five exact inbox addresses.');
  }
  const file = path.join(__dirname, '../.local/resend.json');
  const config = readPrivate(file, resendFields);
  const allowlist = addresses.join(',');
  if (allowlist !== config.RESEND_TEST_ALLOWLIST) config.RESEND_TRANSPORT_ID = randomUUID();
  config.RESEND_TEST_ALLOWLIST = allowlist;
  createMail({ ...config, MAIL_PROVIDER: 'resend-test', PROTOTYPE_SYNTHETIC_ONLY: 'true' });
  const temporary = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(config) + '\n', { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
  process.stdout.write('Saved local test inbox allowlist. Restart Resend mode to apply.\n');
}

try { main(); } catch {
  process.stderr.write('Allowlist not saved. Run mail:configure first and provide one to five exact inbox addresses you control.\n');
  process.exitCode = 1;
}
