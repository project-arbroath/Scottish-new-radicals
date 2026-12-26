'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSyntheticAlertMail } = require('../synthetic-alert-mail.cjs');
const DOMAIN = '00000000-0000-4000-8000-000000000001';
const EVENT = '00000000-0000-4000-8000-000000000002';
const options = { apiKey: 're_synthetic_test_key', from: 'alerts@example.test', recipient: 'operator@example.test', allowedRecipients: ['operator@example.test'], domainId: DOMAIN, syntheticOnly: true };

test('synthetic alert sends only an allowlisted fixed message through mocked Resend', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith(`/domains/${DOMAIN}`)) return { ok: true, json: async () => ({ id: DOMAIN, name: 'example.test', status: 'verified', open_tracking: false, click_tracking: false }) };
    return { ok: true, json: async () => ({ id: EVENT }) };
  };
  const sender = createSyntheticAlertMail({ ...options, fetchImpl });
  assert.deepEqual(await sender.send('backup_failed', EVENT), { status: 'accepted' });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'https://api.resend.com/emails');
  const payload = JSON.parse(calls[1].init.body);
  assert.deepEqual(payload.to, ['operator@example.test']);
  assert.equal(payload.text, 'The synthetic backup job failed. Check its status and recovery points.');
  assert.equal(calls[1].init.headers['Idempotency-Key'], `synthetic-alert/${EVENT}`);
  assert(!calls[1].init.body.includes(options.apiKey));
});

test('synthetic alert fails closed for recipient, unknown message and unverified domain', async () => {
  assert.throws(() => createSyntheticAlertMail({ ...options, allowedRecipients: [] }), /configuration|allowed/);
  let sends = 0;
  const sender = createSyntheticAlertMail({ ...options, fetchImpl: async () => { sends++; return { ok: true, json: async () => ({ status: 'unverified' }) }; } });
  await assert.rejects(sender.send('custom content', EVENT), /Invalid synthetic alert/);
  assert.equal(sends, 0);
  await assert.rejects(sender.send('backup_stale', EVENT), /domain unavailable/);
  assert.equal(sends, 1);
});

test('synthetic alert does not send when its attempt budget is unavailable', async () => {
 let calls=0;
 const sender=createSyntheticAlertMail({...options,beforeAttempt:async()=>{throw Error('budget unavailable');},fetchImpl:async()=>{calls++;return {ok:true,json:async()=>({id:DOMAIN,name:'example.test',status:'verified',open_tracking:false,click_tracking:false})}}});
 await assert.rejects(sender.send('withdrawal_failed',EVENT),/budget unavailable/);
 assert.equal(calls,1); // Domain check only; no message POST.
});
