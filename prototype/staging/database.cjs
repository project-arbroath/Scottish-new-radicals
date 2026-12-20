'use strict';
const { X509Certificate } = require('node:crypto');

function stagingDatabase(env, kind) {
  const reference = env.PROTOTYPE_SUPABASE_PROJECT_REF;
  if (!/^[a-z0-9]{20}$/.test(reference || '')) throw new Error('Staging project reference required');
  const isRuntime = kind === 'runtime';
  if (!isRuntime && kind !== 'migration') throw new Error('Invalid connection purpose');
  const url = new URL(isRuntime ? env.PROTOTYPE_DATABASE_URL : env.PROTOTYPE_STAGING_MIGRATION_URL);
  const sharedPooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname);
  const direct = url.hostname === `db.${reference}.supabase.co`;
  const username = isRuntime ? `declaration_staging_runtime.${reference}`
    : sharedPooler ? `postgres.${reference}` : 'postgres';
  const expectedHost = env.PROTOTYPE_SUPABASE_POOLER_HOST;
  const ca = env.PROTOTYPE_SUPABASE_CA_CERT;
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname !== '/postgres' ||
      url.username !== username || !url.password || url.hash ||
      typeof ca !== 'string' || !ca.includes('-----BEGIN CERTIFICATE-----') ||
      [...url.searchParams.keys()].some(key => !['sslmode', 'channel_binding'].includes(key)) ||
      ![null, 'require', 'verify-full'].includes(url.searchParams.get('sslmode')) ||
      ![null, 'prefer', 'require'].includes(url.searchParams.get('channel_binding')) ||
      (isRuntime && (!sharedPooler || url.hostname !== expectedHost || url.port !== '6543')) ||
      (!isRuntime && !(direct && (!url.port || url.port === '5432')) &&
        !(sharedPooler && url.hostname === expectedHost && url.port === '5432'))) {
    throw new Error('Dedicated Supabase staging connection required');
  }
  new X509Certificate(ca);
  // TLS is configured explicitly, so URL options cannot weaken verification.
  url.searchParams.delete('sslmode');
  return { connectionString: url.toString(), ssl: { rejectUnauthorized: true, ca },
    enableChannelBinding: true, connectionTimeoutMillis: 3000 };
}

module.exports = { stagingDatabase };
