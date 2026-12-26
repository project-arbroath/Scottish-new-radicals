'use strict';
// Synthetic experiment only. Successful export is NOT proof of completeness.
// The injected store must atomically create and verify exact ciphertext bytes.
function createSyntheticWithdrawalExporter({ pool, encrypt, store, now = () => new Date() }) {
  if (!pool || typeof encrypt !== 'function' || typeof store?.putVerified !== 'function') throw new Error('Synthetic exporter dependencies required');
  async function exportOne() {
    const { rows: [event] } = await pool.query(`SELECT event_id, declaration_id, encrypted_evidence
      FROM declaration_private.synthetic_withdrawal_outbox WHERE exported_at IS NULL ORDER BY created_at, event_id LIMIT 1`);
    if (!event) return { status: 'empty' };
    let ciphertext = event.encrypted_evidence;
    if (!ciphertext) {
      const plaintext = Buffer.from(JSON.stringify({ eventId: event.event_id, declarationId: event.declaration_id }));
      const created = await encrypt(plaintext);
      if (!Buffer.isBuffer(created) || !created.length) throw new Error('Synthetic evidence encryption failed');
      // Persist exact ciphertext before any remote write, so retry after a lost
      // acknowledgement sends the same bytes. Parallel workers use the winner.
      const update = await pool.query(`UPDATE declaration_private.synthetic_withdrawal_outbox SET encrypted_evidence=$2
        WHERE event_id=$1 AND encrypted_evidence IS NULL AND exported_at IS NULL RETURNING encrypted_evidence`, [event.event_id, created]);
      if (update.rowCount) ciphertext = update.rows[0].encrypted_evidence;
      else {
        const current = await pool.query('SELECT encrypted_evidence, exported_at FROM declaration_private.synthetic_withdrawal_outbox WHERE event_id=$1', [event.event_id]);
        if (!current.rowCount || current.rows[0].exported_at) return { status: 'already_exported' };
        ciphertext = current.rows[0].encrypted_evidence;
      }
    }
    if (!Buffer.isBuffer(ciphertext) || !ciphertext.length) throw new Error('Synthetic evidence missing');
    await store.putVerified(event.event_id, ciphertext);
    const completed = await pool.query(`UPDATE declaration_private.synthetic_withdrawal_outbox SET exported_at=$3
      WHERE event_id=$1 AND encrypted_evidence=$2 AND exported_at IS NULL RETURNING event_id`, [event.event_id, ciphertext, now()]);
    return { status: completed.rowCount ? 'exported' : 'already_exported' };
  }
  return { exportOne };
}
module.exports = { createSyntheticWithdrawalExporter };
