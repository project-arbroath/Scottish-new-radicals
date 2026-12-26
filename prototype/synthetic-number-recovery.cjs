'use strict';
// Offline synthetic reconciliation. The caller must keep the service blocked.
// Matching inventories and operator review are not proof that unknown records exist.
const {assertSyntheticRecoveryGuard}=require('./synthetic-recovery-guard.cjs');
async function reconcileKnownNumbers({ pool, withdrawalNumbers, issuedNumbers, evidenceAvailable, issuanceAvailable }) {
  if (evidenceAvailable !== true || issuanceAvailable !== true || !Array.isArray(withdrawalNumbers) || !Array.isArray(issuedNumbers)) throw new Error('Recovery blocked: independent inventory unavailable or uncertain');
  for (const n of [...withdrawalNumbers, ...issuedNumbers]) if (typeof n !== 'string' || !/^\d{12}$/.test(n)) throw new Error('Recovery blocked: invalid synthetic number');
  let u; try { u = new URL(pool.options.connectionString); } catch { throw new Error('Recovery blocked: isolated synthetic database required'); }
  if (!['postgres:', 'postgresql:'].includes(u.protocol) || !['localhost','127.0.0.1','::1','[::1]'].includes(u.hostname) || !/^\/[a-z0-9_]+_synthetic_test$/.test(u.pathname) || u.search || u.hash) throw new Error('Recovery blocked: isolated synthetic database required');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await assertSyntheticRecoveryGuard(client);
    const issued = new Set(issuedNumbers);
    if (withdrawalNumbers.some(number => !issued.has(number))) throw new Error('Recovery blocked: withdrawal is missing from supplied number inventory');
    const {rows:[inventory]} = await client.query('SELECT EXISTS (SELECT 1 FROM declaration_private.reference_reservations WHERE NOT (public_reference = ANY($1::text[]))) AS missing', [issuedNumbers]);
    if (inventory.missing) throw new Error('Recovery blocked: supplied number inventory omits a known backup reservation');
    const targets = await client.query('SELECT id FROM declaration_private.declarations WHERE public_reference=ANY($1::text[])', [withdrawalNumbers]);
    if (targets.rows.length) {
      const ids = targets.rows.map(row => row.id);
      await client.query('DELETE FROM declaration_private.pending_requests WHERE declaration_id=ANY($1::uuid[])', [ids]);
      await client.query('DELETE FROM declaration_private.declarations WHERE id=ANY($1::uuid[])', [ids]);
    }
    for (const number of new Set(issuedNumbers)) await client.query('INSERT INTO declaration_private.reference_reservations VALUES ($1) ON CONFLICT DO NOTHING', [number]);
    await client.query('COMMIT');
    return { status: 'blocked', knownWithdrawnRemoved: targets.rowCount, uniqueNumbersSupplied: new Set(issuedNumbers).size, note: 'Manual review and independent completeness remain unresolved; do not enable.' };
  } catch (e) { try { await client.query('ROLLBACK'); } catch {} throw e; }
  finally { client.release(); }
}
module.exports = { reconcileKnownNumbers };
