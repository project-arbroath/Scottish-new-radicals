'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stagingOrigin, createStagingRuntime } = require('../staging/runtime.cjs');
const { stagingDatabase } = require('../staging/database.cjs');
const { rootCertificates } = require('node:tls');

const siteName = 'scottish-new-radicals';
const origin = `https://deploy-preview-42--${siteName}.netlify.app`;
const reference = 'abcdefghijklmnopqrst';
const pooler = 'aws-0-eu-west-1.pooler.supabase.com';
const env = {
  PROTOTYPE_STAGING_ENABLED: 'true', PROTOTYPE_SYNTHETIC_ONLY: 'true',
  PROTOTYPE_STAGING_SITE_ID: 'staging-id', PROTOTYPE_APP_ORIGIN: origin,
  PROTOTYPE_SUPABASE_PROJECT_REF: reference, PROTOTYPE_SUPABASE_POOLER_HOST: pooler,
  PROTOTYPE_SUPABASE_CA_CERT: rootCertificates[0],
  PROTOTYPE_DATABASE_URL: `postgresql://declaration_trial_runtime.${reference}:test-password@${pooler}:6543/postgres?sslmode=require`,
  PROTOTYPE_STAGING_MIGRATION_URL: `postgresql://postgres.${reference}:test-password@${pooler}:5432/postgres?sslmode=verify-full`,
  MAIL_PROVIDER: 'resend-test', RESEND_TEST_ALLOWLIST: 'one@example.org,two@example.org',
};
const context = { site: { id: 'staging-id', name: siteName, url: `https://${siteName}.netlify.app` },
  deploy: { context: 'deploy-preview', published: false } };

test('staging accepts the exact protected preview origin and rejects production and unrelated sites', () => {
  assert.equal(stagingOrigin(env, context), origin);
  const branchOrigin = `https://declaration-test--${siteName}.netlify.app`;
  assert.equal(stagingOrigin({ ...env, PROTOTYPE_APP_ORIGIN: branchOrigin },
    { ...context, deploy: { context: 'branch-deploy', published: false } }), branchOrigin);
  for (const change of [
    { PROTOTYPE_STAGING_ENABLED: undefined }, { PROTOTYPE_SYNTHETIC_ONLY: undefined },
    { PROTOTYPE_STAGING_SITE_ID: 'other-project' }, { PROTOTYPE_APP_ORIGIN: origin + '/' },
    { PROTOTYPE_APP_ORIGIN: `https://${siteName}.netlify.app` },
    { PROTOTYPE_APP_ORIGIN: 'https://deploy-preview-42--other-site.netlify.app' },
    { PROTOTYPE_APP_ORIGIN: `https://deploy-preview-42--${siteName}.netlify.app.evil.example` },
    { PROTOTYPE_APP_ORIGIN: `http://deploy-preview-42--${siteName}.netlify.app` },
    { RESEND_TEST_ALLOWLIST: undefined }, { MAIL_PROVIDER: 'mock' },
  ]) assert.throws(() => stagingOrigin({ ...env, ...change }, context));
  assert.throws(() => stagingOrigin(env, { ...context, deploy: { context: 'production', published: true } }));
  assert.throws(() => stagingOrigin(env, { ...context, deploy: { context: 'deploy-preview', published: true } }));
  assert.throws(() => stagingOrigin(env, { ...context, deploy: undefined }));
});

test('Supabase connections require the configured project, restricted role and verified TLS', () => {
  const runtime = stagingDatabase(env, 'runtime');
  assert.equal(runtime.ssl.rejectUnauthorized, true);
  assert(!runtime.connectionString.includes('sslmode='));
  assert.equal(stagingDatabase(env, 'migration').ssl.rejectUnauthorized, true);
  assert.equal(stagingDatabase({ ...env, PROTOTYPE_STAGING_MIGRATION_URL:
    `postgresql://postgres:test-password@db.${reference}.supabase.co:5432/postgres` }, 'migration').ssl.rejectUnauthorized, true);
  for (const change of [
    { PROTOTYPE_SUPABASE_PROJECT_REF: 'wrong' },
    { PROTOTYPE_SUPABASE_CA_CERT: undefined },
    { PROTOTYPE_SUPABASE_CA_CERT: '-----BEGIN CERTIFICATE-----invalid-----END CERTIFICATE-----' },
    { PROTOTYPE_SUPABASE_POOLER_HOST: 'other.pooler.supabase.com' },
    { PROTOTYPE_DATABASE_URL: env.PROTOTYPE_DATABASE_URL.replace('declaration_trial_runtime.', 'postgres.') },
    { PROTOTYPE_DATABASE_URL: env.PROTOTYPE_DATABASE_URL.replace(reference, 'zzzzzzzzzzzzzzzzzzzz') },
    { PROTOTYPE_DATABASE_URL: env.PROTOTYPE_DATABASE_URL.replace(':6543/', ':5432/') },
    { PROTOTYPE_DATABASE_URL: env.PROTOTYPE_DATABASE_URL.replace('/postgres?', '/production?') },
    { PROTOTYPE_DATABASE_URL: env.PROTOTYPE_DATABASE_URL.replace('sslmode=require', 'sslmode=disable') },
    { PROTOTYPE_DATABASE_URL: env.PROTOTYPE_DATABASE_URL + '&options=bad' },
  ]) assert.throws(() => stagingDatabase({ ...env, ...change }, 'runtime'));
  assert.throws(() => stagingDatabase({ ...env, PROTOTYPE_STAGING_MIGRATION_URL: env.PROTOTYPE_DATABASE_URL }, 'migration'));
});

test('staging API and worker stay disabled without configuration', async () => {
  const { default: api, config: routing } = await import('../staging/functions/api.mjs');
  const { default: worker, config: schedule } = await import('../staging/functions/outbox.mjs');
  assert.equal(routing.path, '/api/:operation');
  assert.deepEqual(schedule, {path:'/internal/synthetic-worker'});
  const request = new Request(origin + '/api/register', { method: 'POST' });
  assert.equal((await api(request, {})).status, 503);
  assert.equal((await worker(null, {})).status, 503);
});

test('prepared staging wiring stays blocked without code-level verifier and alert bindings', () => {
 const settings={...env,DETAILS_ENCRYPTION_KEY:'a'.repeat(64),EMAIL_LOOKUP_HMAC_KEY:'b'.repeat(64),
  RESEND_API_KEY:'re_synthetic_key_123',RESEND_FROM:'sender@example.org',
  RESEND_DOMAIN_ID:'11111111-1111-4111-8111-111111111111',RESEND_TRANSPORT_ID:'22222222-2222-4222-8222-222222222222',
  SYNTHETIC_CONTROLLER_TEST_TO:'one@example.org',SYNTHETIC_R2_ACCOUNT_ID:'a'.repeat(32),
  SYNTHETIC_NUMBERS_ACCESS_KEY_ID:'A'.repeat(20),SYNTHETIC_NUMBERS_SECRET_ACCESS_KEY:'B'.repeat(32),
  SYNTHETIC_WITHDRAWAL_ACCESS_KEY_ID:'C'.repeat(20),SYNTHETIC_WITHDRAWAL_SECRET_ACCESS_KEY:'D'.repeat(32)};
 assert.throws(()=>createStagingRuntime(settings,origin),/not yet authorised or ready/);
 assert.throws(()=>createStagingRuntime(settings,origin,{verifyCompleteness:async()=>false}),/not yet authorised or ready/);
 assert.throws(()=>createStagingRuntime(settings,origin,{verifyCompleteness:async()=>false,alert:async()=>{}}),/not yet authorised or ready/);
 const bindings={verifyCompleteness:async()=>false,alert:async()=>{},consumeAttempt:async()=>{},numberRequest:async()=>{},withdrawalRequest:async()=>{}};
 assert.throws(()=>createStagingRuntime({...settings,SYNTHETIC_CONTROLLER_TEST_TO:'other@example.org'},origin,bindings));
 const service=createStagingRuntime(settings,origin,bindings);
 assert.equal(typeof service.register,'function');assert.equal(typeof service.retryQueued,'function');
});
