'use strict';
const pg = require('pg');
const { createService } = require('../service.cjs');
const { createMail } = require('../resend-mail.cjs');
const { ALLOWLIST_CONSENT_VERSION } = require('../fixtures.cjs');
const { stagingDatabase } = require('./database.cjs');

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

function createStagingRuntime(env, origin) {
  const database = stagingDatabase(env, 'runtime');
  function key(name) {
    if (!/^[0-9a-f]{64}$/i.test(env[name] || '')) throw new Error('Staging key missing');
    return Buffer.from(env[name], 'hex');
  }
  const mail = createMail(env);
  const pool = new pg.Pool({ ...database, max: 2 });
  pool.on('error', () => {});
  return createService({ pool, mail, origin, syntheticOnly: true, enforceEmailAbuse: true,
    consentVersion: ALLOWLIST_CONSENT_VERSION, confirmationLifetimeMs: 5 * 60 * 1000, encryptionKey: key('DETAILS_ENCRYPTION_KEY'),
    lookupKey: key('EMAIL_LOOKUP_HMAC_KEY') });
}

module.exports = { stagingOrigin, createStagingRuntime };
