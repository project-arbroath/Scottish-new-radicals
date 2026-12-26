'use strict';
// Composition for this synthetic preview only. A real, pinned independent
// trial baseline is mandatory; absence or uncertainty never enables issuance.
const pg=require('pg');
const {stagingOrigin,createStagingRuntime}=require('./runtime.cjs');
const {stagingDatabase}=require('./database.cjs');
const {consumeTrialAttempt}=require('./shared-budget.cjs');
const {createTrialBindings}=require('./bindings.cjs');
const {createR2SdkTransport}=require('./r2-sdk-transport.cjs');
const {createTrialBaselineVerifier}=require('./trial-baseline-verifier.cjs');
const {createAuthenticatedWorker}=require('./authenticated-worker.cjs');
let cached;
function createHostedTrial(env,context,testing) {
 const origin=stagingOrigin(env,context);
 if(context?.site?.name!=='scottish-new-radicals'||env.PROTOTYPE_SUPABASE_PROJECT_REF!=='lwqqbguupootiwhxxtns'||
    env.SYNTHETIC_R2_ACCOUNT_ID!=='c1c9a562468ec4726fad271dedde1096')throw Error('Trial target unavailable');
 if(!testing&&cached){if(cached.origin!==origin)throw Error('Trial origin changed');return cached;}
 const budgetPool=testing?.pool||new pg.Pool({...stagingDatabase(env,'runtime'),max:2});budgetPool.on?.('error',()=>{});
 const consumeAttempt=kind=>consumeTrialAttempt(budgetPool,'snr-website-integration-v1',kind);
 const evidence=(testing?.createEvidence||createR2SdkTransport)({account:env.SYNTHETIC_R2_ACCOUNT_ID,numbers:{accessKey:env.SYNTHETIC_NUMBERS_ACCESS_KEY_ID,secretKey:env.SYNTHETIC_NUMBERS_SECRET_ACCESS_KEY},
  backups:{accessKey:env.SYNTHETIC_WITHDRAWAL_ACCESS_KEY_ID,secretKey:env.SYNTHETIC_WITHDRAWAL_SECRET_ACCESS_KEY},beforeAttempt:consumeAttempt});
 const verifyCompleteness=createTrialBaselineVerifier({...evidence,expectedDigest:env.SYNTHETIC_TRIAL_BASELINE_SHA256,
  guardClear:async()=>{const r=await budgetPool.query("SELECT to_regclass('public.snr_synthetic_recovery_guard') AS guard");return r.rows.length===1&&r.rows[0].guard===null},
  readReservations:async()=>{const r=await budgetPool.query('SELECT public_reference FROM declaration_private.reference_reservations LIMIT 101');return r.rows.map(x=>x.public_reference)}});
 const bindings={...createTrialBindings({pool:budgetPool,env,verifyCompleteness}),numberRequest:evidence.numberRequest,withdrawalRequest:evidence.withdrawalRequest};
 const service=(testing?.createRuntime||createStagingRuntime)(env,origin,bindings);
 const worker=createAuthenticatedWorker({secret:env.SYNTHETIC_WORKER_TOKEN,consumeAttempt:bindings.consumeAttempt,
  processOne:service.processOne,inspectHealth:service.inspectHealth});
 const result={origin,service,worker};if(!testing)cached=result;return result;
}
module.exports={createHostedTrial};
