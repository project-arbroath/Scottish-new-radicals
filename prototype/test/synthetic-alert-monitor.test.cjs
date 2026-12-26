'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkSyntheticBackupAndAlert } = require('../synthetic-alert-monitor.cjs');

test('healthy backup sends no alert; failure triggers a fixed synthetic alert', async () => {
  const calls = [], sender = { send: async (...args) => { calls.push(args); return { status: 'accepted' }; } };
  assert.deepEqual(await checkSyntheticBackupAndAlert({ check: async () => true, sender, eventId: 'synthetic-event' }), { status: 'healthy' });
  assert.equal(calls.length, 0);
  assert.deepEqual(await checkSyntheticBackupAndAlert({ check: async () => { throw new Error('synthetic outage'); }, sender, eventId: 'synthetic-event' }), { status: 'alert_accepted' });
  assert.deepEqual(calls, [['backup_failed', 'synthetic-event']]);
});

test('unaccepted alert returns an error instead of declaring success', async () => {
  await assert.rejects(checkSyntheticBackupAndAlert({ check: async () => false, sender: { send: async () => ({ status: 'unknown' }) }, eventId: 'synthetic-event' }), /not accepted/);
});
