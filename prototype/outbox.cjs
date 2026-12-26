'use strict';
const { randomUUID } = require('node:crypto');
const { MailFailure } = require('./mail-errors.cjs');
const SPECS = Object.freeze({
  confirmation: { table: 'email_outbox', binding: 'mail', select: `SELECT o.*,p.expires_at,p.consumed_at,'active' AS declaration_status FROM declaration_private.email_outbox o JOIN declaration_private.pending_requests p ON p.id=o.request_id` },
  lifecycle: { table: 'lifecycle_outbox', binding: 'action-mail', select: `SELECT o.*,t.expires_at,t.consumed_at,d.status AS declaration_status FROM declaration_private.lifecycle_outbox o JOIN declaration_private.action_tokens t ON t.token_digest=o.token_digest JOIN declaration_private.declarations d ON d.id=t.declaration_id` }
});
const SAFE_CODES = new Set(['network','provider_response','rate_limited','quota','provider_unavailable','provider_auth','idempotency_conflict','provider_rejected','tracking_or_domain','synthetic_only','message_invalid','configuration','recipient_not_allowed']);
const BAD_DELIVERY = new Set(['bounced','complained','suppressed','failed']);
function createOutbox({ pool, transaction, decode, stamp, mail }) {
  const transport = mail.transportId || 'mock';
  const providerScope = mail.cooldownScope || transport;
  async function isBlocked(client = pool) {
    const { rowCount } = await client.query(
      'SELECT 1 FROM declaration_private.mail_transport_cooldowns WHERE transport_id IN ($1,$2) AND blocked_until>$3',
      [transport, providerScope, stamp()]);
    return rowCount > 0;
  }
  async function rememberThrottle(error) {
    if (!(error instanceof MailFailure) || !['quota', 'rate_limited'].includes(error.code)) return false;
    await pool.query(`INSERT INTO declaration_private.mail_transport_cooldowns VALUES ($1,$2,$3)
      ON CONFLICT(transport_id) DO UPDATE SET blocked_until=EXCLUDED.blocked_until,reason=EXCLUDED.reason
      WHERE mail_transport_cooldowns.blocked_until < EXCLUDED.blocked_until`,
    [providerScope, new Date(+stamp() + Math.max(2000, error.retryAfterMs || 0)), error.code]);
    return true;
  }
  const mock = (mail.mode || 'mock') === 'mock';
  function isExpired(row) { return row.consumed_at || row.declaration_status !== 'active' || new Date(row.expires_at) <= stamp(); }
  async function dispatch(kind, id) {
    const spec = SPECS[kind];
    if (!spec) throw new Error('Unknown outbox');
    const table = `declaration_private.${spec.table}`;
    const claimed = await transaction(async client => {
      const { rows: [job] } = await client.query(`${spec.select} WHERE o.request_id=$1 FOR UPDATE OF o`, [id]);
      if (!job) return {};
      if (job.status === 'failed' || BAD_DELIVERY.has(job.delivery_state)) return { failed: true };
      if (job.status !== 'queued') return {};
      if (isExpired(job)) {
        await client.query(`UPDATE ${table} SET status='expired',encrypted_message=NULL,lease_token=NULL,lease_until=NULL WHERE request_id=$1`, [id]);
        return {};
      }
      if (job.transport_id !== transport) return { failed: true };
      if (job.lease_until && new Date(job.lease_until) > stamp()) return { inFlight: true };
      if (await isBlocked(client) || new Date(job.next_attempt_at) > stamp()) return { failed: true };
      if (job.attempts >= 8) {
        await client.query(`UPDATE ${table} SET status='failed',encrypted_message=NULL,last_failure='attempt_limit',lease_token=NULL,lease_until=NULL WHERE request_id=$1`, [id]);
        return { failed: true };
      }
      const lease = randomUUID();
      await client.query(`UPDATE ${table} SET attempts=attempts+1,lease_token=$2,lease_until=$3 WHERE request_id=$1`, [id, lease, new Date(+stamp() + 30000)]);
      return { job, lease };
    });
    if (!claimed.job) return claimed;
    let receipt, failure;
    // No network request runs while holding a database transaction or row lock.
    try {
      receipt = await mail.send(decode(claimed.job.encrypted_message, `${spec.binding}:${id}`), id);
      if (receipt?.accepted !== true) throw new MailFailure('transient', 'provider_response');
    } catch (error) {
      await rememberThrottle(error);
      failure = error instanceof MailFailure ? error : new MailFailure('transient', 'network');
    }
    return transaction(async client => {
      const { rows: [job] } = await client.query(`${spec.select} WHERE o.request_id=$1 FOR UPDATE OF o`, [id]);
      if (!job || job.status !== 'queued' || job.lease_token !== claimed.lease) return {};
      if (isExpired(job)) {
        await client.query(`UPDATE ${table} SET status='expired',encrypted_message=NULL,lease_token=NULL,lease_until=NULL WHERE request_id=$1`, [id]);
        return {};
      }
      if (!failure) {
        await client.query(`UPDATE ${table} SET status='sent',encrypted_message=NULL,lease_token=NULL,lease_until=NULL,last_failure=NULL,provider_message_id=$2,delivery_state='accepted',next_check_at=$3 WHERE request_id=$1`, [id, receipt.messageId || null, receipt.messageId ? new Date(+stamp() + 30000) : 'infinity']);
        return {};
      }
      const code = SAFE_CODES.has(failure.code) ? failure.code : 'provider_unavailable';
      if (failure.kind === 'permanent') {
        await client.query(`UPDATE ${table} SET status='failed',encrypted_message=NULL,lease_token=NULL,lease_until=NULL,last_failure=$2 WHERE request_id=$1`, [id, code]);
      } else {
        const delay = mock ? 0 : Math.max(2000 * 2 ** (job.attempts - 1), failure.retryAfterMs || 0);
        const next = new Date(+stamp() + delay);
        await client.query(`UPDATE ${table} SET lease_token=NULL,lease_until=NULL,last_failure=$2,next_attempt_at=$3 WHERE request_id=$1`, [id, code, next]);
      }
      return { failed: true };
    });
  }
  async function retry(kind) {
    const spec = SPECS[kind];
    // Clear expired payloads even while the active transport is in cooldown.
    const { rows: expired } = await pool.query(`${spec.select} WHERE o.status='queued' AND expires_at<=$1 ORDER BY expires_at LIMIT 50`, [stamp()]);
    for (const row of expired) await dispatch(kind, row.request_id);
    if (await isBlocked()) return { processed: expired.length, failed: 0 };
    const { rows } = await pool.query(`${spec.select} WHERE o.status='queued' AND o.transport_id=$1 AND ((o.next_attempt_at<=$2 AND (o.lease_until IS NULL OR o.lease_until<=$2)) OR expires_at<=$2) ORDER BY o.request_id LIMIT 10`, [transport, stamp()]);
    let failed = 0;
    for (const row of rows) if ((await dispatch(kind, row.request_id))?.failed) failed++;
    return { processed: rows.length + expired.length, failed };
  }
  async function refreshDelivery(kind) {
    if (typeof mail.deliveryStatus !== 'function' || await isBlocked()) return;
    const spec = SPECS[kind], table = `declaration_private.${spec.table}`;
    const jobs = await transaction(async client => {
      const { rows } = await client.query(`${spec.select} WHERE o.status='sent' AND o.transport_id=$1 AND o.provider_message_id IS NOT NULL AND o.next_check_at<=$2 ORDER BY o.request_id LIMIT 5 FOR UPDATE OF o SKIP LOCKED`, [transport, stamp()]);
      for (const row of rows) await client.query(`UPDATE ${table} SET next_check_at=$2 WHERE request_id=$1`, [row.request_id, new Date(+stamp() + 60000)]);
      return rows;
    });
    for (const job of jobs) {
      if (new Date(job.expires_at) <= stamp()) {
        await pool.query(`UPDATE ${table} SET next_check_at='infinity' WHERE request_id=$1`, [job.request_id]); continue;
      }
      let state;
      try { state = await mail.deliveryStatus(job.provider_message_id); } catch (error) {
        if (await rememberThrottle(error)) break;
        continue;
      }
      if (!['accepted','delivered','delayed','unknown',...BAD_DELIVERY].includes(state)) state = 'unknown';
      await pool.query(`UPDATE ${table} SET delivery_state=$2,next_check_at=$3 WHERE request_id=$1 AND provider_message_id=$4`, [job.request_id, state, state === 'delivered' || BAD_DELIVERY.has(state) ? 'infinity' : new Date(+stamp() + 60000), job.provider_message_id]);
      if (BAD_DELIVERY.has(state)) await pool.query(`INSERT INTO declaration_private.mail_transport_cooldowns VALUES ($1,$2,$3) ON CONFLICT(transport_id) DO UPDATE SET blocked_until=GREATEST(mail_transport_cooldowns.blocked_until,EXCLUDED.blocked_until),reason=EXCLUDED.reason`, [transport, new Date(+stamp() + 86400000), state]);
    }
  }
  return { dispatch, retry, refreshDelivery, isBlocked, rememberThrottle, transportId: transport };
}
module.exports = { createOutbox };
