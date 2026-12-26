'use strict';
// Local composition only. The hosted handler does not instantiate this module.
const { consumeTrialAttempt } = require('./shared-budget.cjs');
const { createStagingAlertBinding } = require('./alert-binding.cjs');
const { createSyntheticAlertMail } = require('../synthetic-alert-mail.cjs');

function createTrialBindings({ pool, env, verifyCompleteness, fetchImpl = fetch }) {
  if (!pool || typeof pool.query !== 'function' || typeof verifyCompleteness !== 'function' ||
      env?.PROTOTYPE_SYNTHETIC_ONLY !== 'true' || env.RESEND_FROM !== 'declarations@new-radicals.projectarbroath.scot' ||
      typeof env.SYNTHETIC_CONTROLLER_TEST_TO !== 'string' ||
      !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(env.SYNTHETIC_CONTROLLER_TEST_TO) ||
      env.RESEND_TEST_ALLOWLIST !== env.SYNTHETIC_CONTROLLER_TEST_TO) throw Error('Synthetic trial bindings unavailable');
  const consumeAttempt = kind => consumeTrialAttempt(pool, 'snr-website-integration-v1', kind);
  const sender = createSyntheticAlertMail({syntheticOnly:true,apiKey:env.RESEND_API_KEY,from:env.RESEND_FROM,
    recipient:env.SYNTHETIC_CONTROLLER_TEST_TO,allowedRecipients:[env.SYNTHETIC_CONTROLLER_TEST_TO],
    domainId:env.RESEND_DOMAIN_ID,fetchImpl,beforeAttempt:consumeAttempt});
  return Object.freeze({verifyCompleteness,consumeAttempt,alert:createStagingAlertBinding({syntheticOnly:true,sender})});
}
module.exports = { createTrialBindings };
