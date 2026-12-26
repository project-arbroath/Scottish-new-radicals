'use strict';
// Planning only: does not delete, change a bucket, or claim inventory completeness.
const DAY = 24 * 60 * 60 * 1000;
function time(x) { const t = Date.parse(x); if (!Number.isFinite(t)) throw new Error('Invalid retention timestamp'); return t; }
function planSyntheticRetention({ now, backups, withdrawals, notifications, issuedNumbers, inventoryVerified, openIncident }) {
  if (inventoryVerified !== true || typeof openIncident !== 'boolean' || ![backups, withdrawals, notifications, issuedNumbers].every(Array.isArray)) throw new Error('Retention blocked: inventory or incident status uncertain');
  const current = time(now), retained = [], candidates = [];
  // Keep the newest known recoverable backup even if it is older than policy;
  // the caller must alert on staleness rather than plan to remove the last copy.
  const recoverable = backups.filter(b => b.recoverable === true).sort((a,b) => time(b.snapshotAt)-time(a.snapshotAt));
  const newestRecoverable = recoverable[0];
  for (const b of backups) {
    const created = time(b.snapshotAt);
    if (created > current || typeof b.recoverable !== 'boolean' || typeof b.exceptional !== 'boolean') throw new Error('Retention blocked: invalid backup inventory');
    // A candidate is not deleted by this planner. Existing objects remain recoverable until deletion is confirmed.
    if (current - created >= 7*DAY && !b.exceptional && b !== newestRecoverable) candidates.push({ kind: 'backup', id: b.id });
    else retained.push({ kind: 'backup', id: b.id });
  }
  for (const w of withdrawals) {
    const created = time(w.withdrawnAt);
    if (created > current) throw new Error('Retention blocked: future withdrawal');
    // Includes expired-but-not-yet-deleted backups, exceptional/manual copies and exact boundary.
    const mayNeed = backups.some(b => b.recoverable && time(b.snapshotAt) <= created);
    (current-created >= 14*DAY && !openIncident && !mayNeed ? candidates : retained).push({kind:'withdrawal',id:w.id});
  }
  for (const n of notifications) {
    const created=time(n.createdAt), withdrawal=time(n.withdrawnAt);
    if (created > current || withdrawal > current) throw new Error('Retention blocked: future notification');
    const mayNeed = backups.some(b => b.recoverable && time(b.snapshotAt) <= withdrawal);
    // Provider/mailbox rules are not controlled by this planner.
    (current-created >= 14*DAY && !openIncident && !mayNeed ? candidates : retained).push({kind:'notification',id:n.id});
  }
  for (const n of issuedNumbers) retained.push({kind:'issued_number',id:n});
  return { candidates, retained, mode: 'dry_run', warning: 'No deletion; independent inventory, provider retention, lifecycle delay, locks and operator review remain required.' };
}
module.exports = { planSyntheticRetention };
