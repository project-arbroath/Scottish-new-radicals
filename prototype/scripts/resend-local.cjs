'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createMail } = require('../resend-mail.cjs');
const resendFields = ['RESEND_API_KEY', 'RESEND_DOMAIN_ID', 'RESEND_FROM', 'RESEND_REPLY_TO', 'RESEND_TEST_TO', 'RESEND_TEST_ALLOWLIST', 'RESEND_TRANSPORT_ID', 'RESEND_ALLOW_TEST_INBOX'];
function readPrivate(file, allowed) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || (stat.mode & 0o077) || stat.uid !== process.getuid()) throw new Error('private_configuration');
  const source = JSON.parse(fs.readFileSync(file, 'utf8'));
  const result = {};
  for (const name of allowed) if (typeof source[name] === 'string') result[name] = source[name];
  return result;
}
async function main() {
  const command = process.argv[2];
  if (!['check', 'start'].includes(command) || process.env.CONTEXT || process.env.AWS_LAMBDA_FUNCTION_NAME) throw new Error('local_only');
  const root = path.resolve(__dirname, '..');
  const env = { ...process.env, MAIL_PROVIDER: 'resend-test', PROTOTYPE_SYNTHETIC_ONLY: 'true' };
  for (const field of resendFields) delete env[field];
  Object.assign(env, readPrivate(path.join(root, '.local/resend.json'), resendFields));
  const mail = createMail(env);
  await mail.assertAvailable();
  if (command === 'check') { process.stdout.write('Verified sending domain; open and click tracking disabled. No email sent.\n'); return; }
  if (env.PROTOTYPE_SECRET_FILE) Object.assign(env, readPrivate(path.resolve(root, env.PROTOTYPE_SECRET_FILE), ['DETAILS_ENCRYPTION_KEY', 'EMAIL_LOOKUP_HMAC_KEY']));
  const result = spawnSync(process.execPath, [path.join(root, 'demo.cjs')], { env, stdio: 'inherit', cwd: root });
  process.exitCode = result.status || (result.error ? 1 : 0);
}
if (require.main === module) main().catch(() => { process.stderr.write('Resend setup unavailable. Check private file permissions, verified domain, tracking settings and dedicated API key. No provider response or secrets logged.\n'); process.exitCode = 1; });
module.exports = { readPrivate, resendFields };
