'use strict';
// One local fabricated lifecycle with R2 synthetic markers. No hosted DB.
const { randomBytes, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { createService } = require('../../service.cjs');
const { MockMail } = require('../../mock-mail.cjs');
const { VERSION, seedFixtures } = require('../../fixtures.cjs');
const { createSyntheticNumberRegister } = require('../../synthetic-number-register.cjs');
const { createSyntheticR2NumberStore } = require('../../synthetic-r2-number-store.cjs');
const { createSyntheticWithdrawalExporter } = require('../../synthetic-withdrawal-export.cjs');
const { createSyntheticR2WithdrawalStore } = require('../../synthetic-r2-withdrawal-store.cjs');
const { createSyntheticEvidenceEncryptor } = require('../../synthetic-evidence-encryption.cjs');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; if (input.length > 4096) process.stdin.destroy(); });
process.stdin.on('end', async () => {
  let pool;
  try {
    const credentials = JSON.parse(input); input = '';
    const store = createSyntheticR2NumberStore({ account: credentials.account, accessKey: credentials.numberAccessKey, secretKey: credentials.numberSecretKey });
    // Deliberately fake completeness for this fabricated test. No production
    // readiness or restore-safety assertion follows from a successful run.
    const numberRegister = createSyntheticNumberRegister({ store, verifyCompleteness: async () => true });
    const withdrawalStore = createSyntheticR2WithdrawalStore({ account: credentials.account, accessKey: credentials.backupAccessKey, secretKey: credentials.backupSecretKey });
    const encrypt = createSyntheticEvidenceEncryptor({ fingerprint: '85106B6009A2ACA843B99EA39393C83DE963786F', gnupgHome: '/private/tmp/snr-synthetic-gpg' });
    pool = new Pool({ connectionString: 'postgresql://localhost:55440/safeguards_synthetic_test', connectionTimeoutMillis: 3000 });
    await seedFixtures(pool);
    const mail = new MockMail(), email = `synthetic-${randomUUID()}@example.test`;
    const service = createService({ pool, mail, encryptionKey: randomBytes(32), lookupKey: randomBytes(32), origin: 'http://localhost:3099', syntheticOnly: true, syntheticNumberRegister: numberRegister, syntheticWithdrawalOutbox: true });
    await service.register({ name: 'Fabricated Test', email, affirmation: true, consent: true, declarationVersion: VERSION, consentVersion: VERSION });
    const initial = [...mail.messages.values()].at(-1);
    if (!initial) throw new Error('Synthetic confirmation message missing');
    const confirmation = new URL(initial.url).hash.slice(1);
    const receipt = await service.confirm(confirmation, { issueSession: true });
    if (await store.reserveOnce(receipt.publicReference) !== 'exists') throw new Error('Locked synthetic number was not recognised as already reserved');
    const card = await service.readCard(receipt.sessionToken);
    const qrToken = new URL(card.verificationUrl).hash.slice(1);
    if ((await service.verify(qrToken)).status !== 'valid') throw new Error('Synthetic card did not verify');
    await service.requestAction({ email, purpose: 'withdrawal' });
    const action = [...mail.messages.values()].at(-1);
    const match = new URL(action.url).hash.match(/^#withdrawal\.([A-Za-z0-9_-]{43})$/);
    if (!match) throw new Error('Synthetic withdrawal message missing');
    const withdrawn = await service.redeemAction({ token: match[1], purpose: 'withdrawal', confirm: true });
    if (withdrawn.status !== 'withdrawn' || (await service.verify(qrToken)).status !== 'unavailable') throw new Error('Synthetic withdrawal check failed');
    const result = await createSyntheticWithdrawalExporter({ pool, encrypt, store: withdrawalStore }).exportOne();
    if (result.status !== 'exported') throw new Error('Synthetic withdrawal evidence not exported');
    console.log('Synthetic registration, locked R2 number reservation and collision check, withdrawal and encrypted evidence export passed.');
    console.log('Completeness was simulated; this test does not establish a protected register or safe recovery.');
  } catch (error) {
    console.error(`Synthetic R2 lifecycle failed: ${error.message}`);
    process.exitCode = 1;
  } finally { if (pool) await pool.end(); }
});
