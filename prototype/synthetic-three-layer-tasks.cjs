'use strict';
// Synthetic-only orchestration. Remote stores/mail and durable scheduling are injected.
function createSyntheticTaskProcessor({ pool, markerStore, notifyController, alert, now = () => new Date() }) {
  if (!pool || typeof markerStore?.putAndVerify !== 'function' || typeof notifyController !== 'function' || typeof alert !== 'function') throw new Error('Synthetic task dependencies required');
  async function processOne() {
    const client = await pool.connect(); let failure = null;
    try {
      await client.query('BEGIN');
      const { rows: [task] } = await client.query(`SELECT * FROM declaration_private.synthetic_withdrawal_tasks
        ORDER BY requested_at,event_id FOR UPDATE SKIP LOCKED LIMIT 1`);
      if (!task) { await client.query('COMMIT'); return { status: 'empty' }; }
      let markerDone = Boolean(task.marker_recorded_at), notificationDone = Boolean(task.notification_accepted_at);
      if (!markerDone) {
        try { await markerStore.putAndVerify(task.public_reference); markerDone = true; }
        catch { failure = 'marker'; }
      }
      if (!notificationDone) {
        try {
          const receipt = await notifyController({ publicReference: task.public_reference, requestedAt: task.requested_at, outcome: 'live_deleted', idempotencyKey: task.event_id });
          if (receipt?.accepted !== true) throw new Error('Synthetic notification was not accepted');
          notificationDone = true;
        } catch { failure = failure ? 'marker_and_notification' : 'notification'; }
      }
      if (markerDone && notificationDone) {
        await client.query('DELETE FROM declaration_private.synthetic_withdrawal_tasks WHERE event_id=$1', [task.event_id]);
      } else {
        const stamp = now();
        await client.query(`UPDATE declaration_private.synthetic_withdrawal_tasks SET
          marker_recorded_at=CASE WHEN $2 THEN COALESCE(marker_recorded_at,$4) ELSE marker_recorded_at END,
          notification_accepted_at=CASE WHEN $3 THEN COALESCE(notification_accepted_at,$4) ELSE notification_accepted_at END,
          attempts=attempts+1,last_error=$5 WHERE event_id=$1`, [task.event_id, markerDone, notificationDone, stamp, failure]);
      }
      await client.query('COMMIT');
      if (failure) { try { await alert({ type: 'synthetic_withdrawal_action_failed', action: failure }); } catch { /* missing monitor is itself an operational gap */ } }
      return { status: failure ? 'retry' : 'completed', failure };
    } catch (e) { try { await client.query('ROLLBACK'); } catch {} throw e; }
    finally { client.release(); }
  }
  return { processOne };
}

// Create-once semantics are supplied by an injected transport; an existing or
// ambiguous result is accepted only after a successful readback. Never deploy
// this without a scoped synthetic R2 transport and separate retention review.
function createSyntheticWithdrawalNumberStore(transport) {
  if (typeof transport?.putIfAbsent !== 'function' || typeof transport?.get !== 'function') throw new Error('Synthetic marker transport required');
  return { async putAndVerify(number) {
    if (typeof number !== 'string' || !/^\d{12}$/.test(number)) throw new Error('Invalid synthetic withdrawal number');
    try { await transport.putIfAbsent(number, 'withdrawn'); } catch { /* readback decides whether a write took effect */ }
    if (await transport.get(number) !== 'withdrawn') throw new Error('Synthetic withdrawal marker unavailable or uncertain');
  } };
}
module.exports = { createSyntheticTaskProcessor, createSyntheticWithdrawalNumberStore };
