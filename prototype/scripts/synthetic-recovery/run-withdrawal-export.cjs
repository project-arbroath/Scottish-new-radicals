'use strict';
// Called only by the synthetic interactive launcher; credentials come via stdin.
const { Pool } = require('pg');
const { createSyntheticWithdrawalExporter } = require('../../synthetic-withdrawal-export.cjs');
const { createSyntheticR2WithdrawalStore } = require('../../synthetic-r2-withdrawal-store.cjs');
const { createSyntheticEvidenceEncryptor } = require('../../synthetic-evidence-encryption.cjs');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; if (input.length > 4096) process.stdin.destroy(); });
process.stdin.on('end', async () => {
  let pool;
  try {
    const { account, accessKey, secretKey } = JSON.parse(input);
    input = '';
    const store = createSyntheticR2WithdrawalStore({ account, accessKey, secretKey });
    const encrypt = createSyntheticEvidenceEncryptor({ fingerprint: '85106B6009A2ACA843B99EA39393C83DE963786F', gnupgHome: '/private/tmp/snr-synthetic-gpg' });
    pool = new Pool({ connectionString: 'postgresql://localhost:55440/safeguards_synthetic_test', connectionTimeoutMillis: 3000 });
    const exporter = createSyntheticWithdrawalExporter({ pool, encrypt, store });
    const result = await exporter.exportOne();
    console.log(`Synthetic withdrawal export: ${result.status}.`);
    console.log('Journal completeness and restore safety are not established.');
    if (result.status !== 'exported') process.exitCode = 1;
  } catch (error) {
    console.error(`Synthetic withdrawal export failed: ${error.message}`);
    process.exitCode = 1;
  } finally { if (pool) await pool.end(); }
});
