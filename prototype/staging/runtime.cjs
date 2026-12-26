'use strict';
const pg = require('pg');
const { createSyntheticPreparedRuntime } = require('../synthetic-prepared-runtime.cjs');
const { createMail } = require('../resend-mail.cjs');
const { ALLOWLIST_CONSENT_VERSION } = require('../fixtures.cjs');
const { stagingDatabase } = require('./database.cjs');
const { createTrialIdentityValidator } = require('./trial-identities.cjs');
const { inspectSyntheticTaskHealth } = require('../synthetic-integration-worker.cjs');

function stagingOrigin(env, context) {
  if (env.PROTOTYPE_STAGING_ENABLED !== 'true' || env.PROTOTYPE_SYNTHETIC_ONLY !== 'true' ||
      !env.PROTOTYPE_STAGING_SITE_ID || env.PROTOTYPE_STAGING_SITE_ID !== context?.site?.id ||
      env.MAIL_PROVIDER !== 'resend-test' || !env.RESEND_TEST_ALLOWLIST) throw new Error('Staging disabled');
  const origin = new URL(env.PROTOTYPE_APP_ORIGIN);
  const siteName = context.site.name;
  const contextName = context.deploy?.context;
  const prefix = origin.hostname.endsWith(`--${siteName}.netlify.app`)
    ? origin.hostname.slice(0, -(`--${siteName}.netlify.app`.length)) : '';
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(siteName || '') ||
      !['branch-deploy', 'deploy-preview'].includes(contextName) ||
      context.deploy?.published !== false || origin.protocol !== 'https:' ||
      origin.origin !== env.PROTOTYPE_APP_ORIGIN || origin.port || origin.username || origin.password ||
      !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(prefix) ||
      (contextName === 'deploy-preview' && !/^deploy-preview-[0-9]+$/.test(prefix))) {
    throw new Error('Staging origin mismatch');
  }
  return origin.origin;
}

function createStagingRuntime(env, origin, bindings) {
  // The hosted API supplies no bindings. A reviewed, independently justified
  // verifier and alert route must be explicitly integrated before activation;
  // environment flags, inventory counts and R2 readback are not a verifier.
  if (!bindings || typeof bindings.verifyCompleteness !== 'function' || typeof bindings.alert !== 'function' || typeof bindings.consumeAttempt !== 'function' || typeof bindings.numberRequest !== 'function' || typeof bindings.withdrawalRequest !== 'function') throw new Error('Synthetic staging integration is not yet authorised or ready');
  if (env?.PROTOTYPE_STAGING_ENABLED !== 'true' || env.PROTOTYPE_SYNTHETIC_ONLY !== 'true' || env.MAIL_PROVIDER !== 'resend-test' || !env.SYNTHETIC_CONTROLLER_TEST_TO || origin !== env.PROTOTYPE_APP_ORIGIN) throw new Error('Synthetic staging disabled');
  const database = stagingDatabase(env, 'runtime');
  function key(name) {
    if (!/^[0-9a-f]{64}$/i.test(env[name] || '')) throw new Error('Staging key missing');
    return Buffer.from(env[name], 'hex');
  }
  const encryptionKey=key('DETAILS_ENCRYPTION_KEY'), lookupKey=key('EMAIL_LOOKUP_HMAC_KEY');
  const guardedFetch=async (url,options={})=>{
    if (url === 'https://api.resend.com/emails' && options.method === 'POST') await bindings.consumeAttempt('email_send');
    return fetch(url,options);
  };
  const mail=createMail(env,{fetchImpl:guardedFetch}), pool=new pg.Pool({...database,max:2});
  pool.on('error',()=>{});
  const account=env.SYNTHETIC_R2_ACCOUNT_ID;
  const prepared=createSyntheticPreparedRuntime({syntheticOnly:true,pool,mail,origin,encryptionKey,lookupKey,
    consentVersion:ALLOWLIST_CONSENT_VERSION,
    numberR2:{account,prefix:'trials/snr-website-integration-v1/issued/',accessKey:env.SYNTHETIC_NUMBERS_ACCESS_KEY_ID,secretKey:env.SYNTHETIC_NUMBERS_SECRET_ACCESS_KEY,beforeAttempt:bindings.consumeAttempt,requestImpl:bindings.numberRequest},
    withdrawalR2:{account,prefix:'trials/snr-website-integration-v1/withdrawn/',accessKey:env.SYNTHETIC_WITHDRAWAL_ACCESS_KEY_ID,secretKey:env.SYNTHETIC_WITHDRAWAL_SECRET_ACCESS_KEY,beforeAttempt:bindings.consumeAttempt,requestImpl:bindings.withdrawalRequest},
    verifyCompleteness:bindings.verifyCompleteness,alert:bindings.alert,validateTrialIdentity:createTrialIdentityValidator(env.SYNTHETIC_CONTROLLER_TEST_TO)});
  async function processOne() {
    const result=await pool.query("SELECT to_regclass('public.snr_synthetic_recovery_guard') AS guard");
    if(result.rows.length!==1||result.rows[0].guard!==null) throw Error('Synthetic recovery remains blocked');
    return prepared.processOne();
  }
  return {...prepared.service,consumeApiAttempt:()=>bindings.consumeAttempt('api_request'),processOne,
    inspectHealth:()=>inspectSyntheticTaskHealth({pool}),async retryQueued() {
    const mailResult=await prepared.service.retryQueued();
    const withdrawalResult=await processOne();
    return {mail:mailResult,withdrawal:withdrawalResult};
  }};
}

module.exports = { stagingOrigin, createStagingRuntime };
