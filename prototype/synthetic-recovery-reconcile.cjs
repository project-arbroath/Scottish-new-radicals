'use strict';
// Synthetic, isolated recovery experiment. No result authorises service startup.
const {assertSyntheticRecoveryGuard}=require('./synthetic-recovery-guard.cjs');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function reconcileSyntheticRecovery({ pool, evidence, reservedNumbers }) {
  if (!pool || !Array.isArray(evidence) || !Array.isArray(reservedNumbers)) throw new Error('Synthetic reconciliation input unavailable');
  let target;
  try { target = new URL(pool.options.connectionString); } catch { throw new Error('Only an isolated synthetic database is permitted'); }
  if (!['postgres:', 'postgresql:'].includes(target.protocol) || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(target.hostname) || !/^\/[a-z0-9_]+_synthetic_test$/.test(target.pathname) || target.search || target.hash) throw new Error('Only an isolated synthetic database is permitted');
  const seen = new Map();
  for (const entry of evidence) {
    if (!entry || !UUID.test(entry.eventId) || !UUID.test(entry.declarationId)) throw new Error('Invalid synthetic withdrawal evidence');
    if (seen.has(entry.eventId) && seen.get(entry.eventId) !== entry.declarationId) throw new Error('Conflicting synthetic withdrawal evidence');
    seen.set(entry.eventId, entry.declarationId);
  }
  for (const number of reservedNumbers) if (typeof number !== 'string' || !/^\d{12}$/.test(number)) throw new Error('Invalid synthetic reservation inventory');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await assertSyntheticRecoveryGuard(client);
    const {rows:[inventory]} = await client.query('SELECT EXISTS (SELECT 1 FROM declaration_private.reference_reservations WHERE NOT (public_reference = ANY($1::text[]))) AS missing', [reservedNumbers]);
    if (inventory.missing) throw new Error('Recovery blocked: supplied number inventory omits a known backup reservation');
    for (const declarationId of new Set(seen.values())) {
      await client.query('DELETE FROM declaration_private.pending_requests WHERE declaration_id=$1', [declarationId]);
      await client.query('DELETE FROM declaration_private.declarations WHERE id=$1', [declarationId]);
    }
    for (const number of new Set(reservedNumbers)) {
      await client.query('INSERT INTO declaration_private.reference_reservations VALUES ($1) ON CONFLICT DO NOTHING', [number]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
  // No external completeness authority is implemented. Keep the entire
  // restored system offline, including registration and QR verification.
  return Object.freeze({ status: 'blocked', reason: 'independent completeness not established' });
}
module.exports = { reconcileSyntheticRecovery };
