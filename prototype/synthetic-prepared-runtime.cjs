'use strict';
// Dependency-injected synthetic integration. Construction does not call a
// provider, start a scheduler or authorise recovery. Not production-ready.
const {createService} = require('./service.cjs');
const {createSyntheticNumberRegister} = require('./synthetic-number-register.cjs');
const {createSyntheticR2NumberStore} = require('./synthetic-r2-number-store.cjs');
const {createSyntheticIntegrationWorker} = require('./synthetic-integration-worker.cjs');

function createSyntheticPreparedRuntime({syntheticOnly, pool, mail, origin, encryptionKey, lookupKey,
  numberR2, withdrawalR2, verifyCompleteness, alert, now, enforceEmailAbuse = true, consentVersion, validateTrialIdentity}) {
  if (syntheticOnly !== true || typeof alert !== 'function' || !pool || !mail) throw Error('Synthetic integration configuration required');
  // Absence or failure of a verifier always blocks issuance. A configuration
  // flag, successful R2 HEAD, or a count of known numbers is not a verifier.
  const completeness = typeof verifyCompleteness === 'function' ? verifyCompleteness : async () => false;
  const store = createSyntheticR2NumberStore(numberR2 || {});
  const syntheticNumberRegister = createSyntheticNumberRegister({store,verifyCompleteness:completeness});
  const worker = createSyntheticIntegrationWorker({syntheticOnly:true,pool,r2:withdrawalR2,mail,alert,now});
  const base = createService({pool,mail,origin,encryptionKey,lookupKey,syntheticOnly:true,enforceEmailAbuse,
    syntheticNumberRegister,syntheticThreeLayerTasks:true,validateTrialIdentity,...(now?{now}:{}),...(consentVersion?{consentVersion}:{})});
  const service = {...base,async redeemAction(input) {
    const result = await base.redeemAction(input);
    // The task is durable before any external call. A failed processor cannot
    // undo or misreport the completed local deletion; health remains pending.
    if (result.status === 'withdrawn') {
      try { await worker.processOne(); } catch { try { await alert({type:'synthetic_withdrawal_processor_failed',action:'processor'}); } catch {} }
    }
    return result;
  }};
  return {service, processOne:()=>worker.processOne()};
}
module.exports = {createSyntheticPreparedRuntime};
