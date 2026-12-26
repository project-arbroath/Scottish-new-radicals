'use strict';
// Local preparation only: no hosted caller is wired to this budget yet.
// Each attempt consumes a token before the provider call; uncertain outcomes
// never refund tokens. The table must be initialised once for a single trial.
const LIMITS = Object.freeze({ r2_put: 6, r2_read: 120, r2_list: 2, email_send: 8, api_request: 120, worker_request: 4 });
async function consumeTrialAttempt(pool, trialId, kind) {
  if (!pool || typeof pool.query !== 'function' || trialId !== 'snr-website-integration-v1' || !Object.hasOwn(LIMITS, kind)) throw Error('Synthetic trial budget unavailable');
  const result = await pool.query(
    'SELECT public.consume_synthetic_trial_attempt($1, $2) AS used', [trialId, kind]);
  if (result.rowCount !== 1 || !Number.isSafeInteger(result.rows[0]?.used)) throw Error('Synthetic trial budget exhausted or unavailable');
}
async function guardedTrialAttempt(pool, trialId, kind, operation) {
  if (typeof operation !== 'function') throw Error('Synthetic trial operation required');
  await consumeTrialAttempt(pool, trialId, kind);
  return operation();
}
module.exports = { LIMITS, consumeTrialAttempt, guardedTrialAttempt };
