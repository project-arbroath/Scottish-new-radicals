'use strict';
// Synthetic wiring only; never started by the application or a scheduler.
const { createSyntheticR2WithdrawalNumberStore } = require('./synthetic-r2-withdrawal-number-store.cjs');
const { createSyntheticIntegrationProcessor } = require('./synthetic-integration-tasks.cjs');
function createSyntheticIntegrationWorker({ syntheticOnly, pool, r2, mail, alert, now, timeoutMs, maxAttempts }) {
  if (syntheticOnly !== true || !mail || typeof mail.sendSyntheticControllerNotification !== 'function') throw new Error('Synthetic opt-in and configured test mail required');
  const markerStore=createSyntheticR2WithdrawalNumberStore({...r2,syntheticOnly:true});
  return createSyntheticIntegrationProcessor({pool,markerStore,notifyController:message=>mail.sendSyntheticControllerNotification(message),alert,now,timeoutMs,maxAttempts});
}
async function inspectSyntheticTaskHealth({pool, now = () => new Date(), overdueMs = 15*60000, maxAttempts = 5}) {
  if(!pool || !Number.isInteger(overdueMs) || overdueMs<1000 || !Number.isInteger(maxAttempts) || maxAttempts<1 || maxAttempts>5) throw Error('Invalid synthetic health configuration');
  const {rows:[row]}=await pool.query(`SELECT count(*)::int AS pending,
    count(*) FILTER (WHERE attempts >= $1)::int AS exhausted,
    count(*) FILTER (WHERE requested_at <= $2)::int AS overdue
    FROM declaration_private.synthetic_withdrawal_tasks`,[maxAttempts,new Date(+now()-overdueMs)]);
  return {...row,healthy:row.exhausted===0 && row.overdue===0};
}
module.exports={createSyntheticIntegrationWorker,inspectSyntheticTaskHealth};
