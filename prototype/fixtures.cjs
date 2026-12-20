'use strict';
const { digest } = require('./crypto.cjs');
const VERSION = 'synthetic-v1';
const DECLARATION = 'SYNTHETIC TEST DECLARATION. This is not the approved political declaration.';
const CONSENT = 'SYNTHETIC TEST ONLY: I explicitly consent to processing this invented name and example.test address for this test declaration.';
const ALLOWLIST_CONSENT_VERSION = 'synthetic-allowlist-v1';
const ALLOWLIST_CONSENT = 'SYNTHETIC TEST ONLY: I explicitly consent to processing this invented name and approved test inbox address for this test declaration.';
async function seedFixtures(pool) {
  for (const [table, version, text] of [
    ['declaration_versions', VERSION, DECLARATION],
    ['consent_versions', VERSION, CONSENT],
    ['consent_versions', ALLOWLIST_CONSENT_VERSION, ALLOWLIST_CONSENT],
  ]) {
    await pool.query(`INSERT INTO declaration_private.${table} (version,fixed_text,text_sha256) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [version, text, digest(text)]);
    const { rows: [stored] } = await pool.query(`SELECT fixed_text,text_sha256 FROM declaration_private.${table} WHERE version=$1`, [version]);
    if (stored.fixed_text !== text || !stored.text_sha256.equals(digest(text))) throw new Error('Immutable fixture version mismatch');
  }
}
module.exports = { VERSION, DECLARATION, CONSENT, ALLOWLIST_CONSENT_VERSION, ALLOWLIST_CONSENT, seedFixtures };
