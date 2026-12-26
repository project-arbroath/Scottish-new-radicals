'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { guardedTrialAttempt } = require('../staging/shared-budget.cjs');

test('shared local PostgreSQL budget bounds concurrent attempts and fails closed', async () => {
  const url = process.env.PROTOTYPE_TEST_DATABASE_URL;
  if (!url || !new URL(url).pathname.endsWith('_synthetic_test') || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw Error('Disposable local synthetic test database required');
  const pool = new Pool({ connectionString: url, max: 12 });
  try {
    await pool.query(readFileSync(join(__dirname, '../staging/shared-budget.sql'), 'utf8'));
    await pool.query("INSERT INTO synthetic_trial_request_budget(trial_id,kind) VALUES ('snr-website-integration-v1','r2_put')");
    await pool.query('CREATE ROLE synthetic_budget_test NOLOGIN');
    await pool.query('GRANT EXECUTE ON FUNCTION public.consume_synthetic_trial_attempt(text,text) TO synthetic_budget_test');
    const roleClient=await pool.connect();
    try {
      await roleClient.query('SET ROLE synthetic_budget_test');
      await assert.rejects(roleClient.query("UPDATE public.synthetic_trial_request_budget SET used=0"), /permission denied/);
      const permitted=await roleClient.query("SELECT public.consume_synthetic_trial_attempt('snr-website-integration-v1','r2_put') AS used");
      assert.equal(permitted.rows[0].used,1);
      await roleClient.query('RESET ROLE');
    } finally { roleClient.release(); }
    let calls = 0;
    const attempts = await Promise.allSettled(Array.from({ length: 20 }, () => guardedTrialAttempt(pool, 'snr-website-integration-v1', 'r2_put', async () => { calls++; })));
    assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 5);
    assert.equal(calls, 5);
    assert.equal((await pool.query("SELECT used FROM synthetic_trial_request_budget WHERE kind='r2_put'")).rows[0].used, 6);
    await assert.rejects(guardedTrialAttempt(pool, 'snr-website-integration-v1', 'email_send', () => { calls++; }), /budget exhausted or unavailable/);
    await assert.rejects(guardedTrialAttempt({query: async () => { throw Error('database unavailable'); }}, 'snr-website-integration-v1', 'r2_put', () => { calls++; }), /database unavailable/);
    assert.equal(calls, 5);
    await pool.query("INSERT INTO synthetic_trial_request_budget(trial_id,kind) VALUES ('snr-website-integration-v1','email_send')");
    await assert.rejects(guardedTrialAttempt(pool, 'snr-website-integration-v1', 'email_send', async () => { throw Error('provider outcome uncertain'); }), /outcome uncertain/);
    assert.equal((await pool.query("SELECT used FROM synthetic_trial_request_budget WHERE kind='email_send'")).rows[0].used, 1);
  } finally { await pool.end(); }
});
