'use strict';
// Synthetic-only alert adapter. No messages are sent unless a caller invokes it.
const { normalizeEmail } = require('./crypto.cjs');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MESSAGES = Object.freeze({
  backup_failed: 'The synthetic backup job failed. Check its status and recovery points.',
  backup_stale: 'A recent verified synthetic backup was not found. Check the scheduler.',
  recovery_blocked: 'Synthetic recovery remains blocked. Check the independent safety records.',
  withdrawal_failed: 'Synthetic withdrawal processing needs attention. Check pending tasks and worker health.',
});
function createSyntheticAlertMail({ apiKey, from, recipient, allowedRecipients, domainId, fetchImpl = fetch, syntheticOnly = false, beforeAttempt = async () => {} }) {
  if (syntheticOnly !== true || typeof apiKey !== 'string' || !/^re_[A-Za-z0-9_-]{8,}$/.test(apiKey) || !UUID.test(domainId) || !Array.isArray(allowedRecipients) || typeof fetchImpl !== 'function' || typeof beforeAttempt !== 'function') throw new Error('Invalid synthetic alert configuration');
  let fromAddress, to, allowed;
  try { fromAddress = normalizeEmail(from); to = normalizeEmail(recipient); allowed = new Set(allowedRecipients.map(normalizeEmail)); }
  catch { throw new Error('Invalid synthetic alert configuration'); }
  if (!allowed.has(to) || allowed.size === 0 || allowed.size > 5) throw new Error('Synthetic alert recipient not allowed');
  async function request(endpoint, options = {}) {
    let response;
    try {
      response = await fetchImpl(`https://api.resend.com${endpoint}`, { ...options,
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...options.headers },
        redirect: 'error', signal: AbortSignal.timeout(4000) });
    } catch { throw new Error('Synthetic alert provider unavailable'); }
    if (!response.ok) throw new Error('Synthetic alert provider rejected request');
    try { return await response.json(); } catch { throw new Error('Invalid synthetic alert provider response'); }
  }
  return Object.freeze({
    async send(code, eventId) {
      if (!Object.hasOwn(MESSAGES, code) || !UUID.test(eventId)) throw new Error('Invalid synthetic alert');
      const domain = await request(`/domains/${domainId}`);
      if (domain.id !== domainId || domain.name !== fromAddress.split('@')[1] || domain.status !== 'verified' || domain.open_tracking !== false || domain.click_tracking !== false || domain.capabilities?.sending === 'disabled') throw new Error('Synthetic alert domain unavailable');
      await beforeAttempt('email_send');
      const result = await request('/emails', { method: 'POST', headers: { 'Idempotency-Key': `synthetic-alert/${eventId}` }, body: JSON.stringify({ from: fromAddress, to: [to], subject: '[TEST] Synthetic backup alert', text: MESSAGES[code] }) });
      if (!UUID.test(result.id)) throw new Error('Invalid synthetic alert acknowledgement');
      return { status: 'accepted' };
    }
  });
}
module.exports = { createSyntheticAlertMail };
