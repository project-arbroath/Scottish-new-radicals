'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ResendTestMail, createMail } = require('../resend-mail.cjs');
const { MailFailure } = require('../mail-errors.cjs');
const domainId = '11111111-1111-4111-8111-111111111111';
const transportId = '22222222-2222-4222-8222-222222222222';
const requestId = '33333333-3333-4333-8333-333333333333';
const emailId = '44444444-4444-4444-8444-444444444444';
const origin = 'https://synthetic.test';
const key = 're_not_a_real_key_for_testing';
const domain = { id: domainId, name: 'mailer.example.org', status: 'verified', open_tracking: false, click_tracking: false, capabilities: { sending: 'enabled' } };
const message = { to: 'synthetic@example.test', name: 'Synthetic Secret Name', subject: 'Personal political subject 1234', text: 'Do not forward arbitrary private text', url: `${origin}/confirm#${'T'.repeat(43)}` };
const config = extra => ({ apiKey: key, from: 'test@mailer.example.org', domainId, transportId, origin, syntheticOnly: true, requestIntervalMs: 0, ...extra });
const response = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers });

test('mock remains the default and Resend cannot be activated with incomplete/unsafe configuration', () => {
  assert.equal(createMail({}).mode, 'mock');
  assert.throws(() => createMail({ MAIL_PROVIDER: 'resend' }));
  assert.throws(() => new ResendTestMail(config({ syntheticOnly: false })));
  assert.throws(() => new ResendTestMail(config({ testRecipient: 'unapproved@example.com' })));
  assert.throws(() => new ResendTestMail(config({ apiKey: '' })));
  assert.equal(new ResendTestMail(config({ testRecipient: 'owned-test@example.com', allowTestInbox: true })).mode, 'resend-test');
});
test('neutral plaintext only, fixed test recipient, private key, stable idempotency, no names/identity/card data', async () => {
  const calls = [];
  const adapter = new ResendTestMail(config({ fetchImpl: async (url, options) => { calls.push({ url, options }); return response(url.includes('/domains/') ? domain : { id: emailId }); } }));
  await adapter.send(message, requestId); await adapter.send(message, requestId);
  const sends = calls.filter(call => call.url.endsWith('/emails'));
  assert.equal(sends.length, 2); assert.equal(sends[0].options.body, sends[1].options.body);
  assert.equal(sends[0].options.headers['Idempotency-Key'], `declaration-test/${requestId}`);
  assert.equal(sends[0].options.headers.Authorization, `Bearer ${key}`);
  assert.equal(sends[0].options.redirect, 'error'); assert(sends[0].options.signal);
  const payload = JSON.parse(sends[0].options.body);
  assert.deepEqual(Object.keys(payload).sort(), ['from','to','subject','text'].sort());
  assert.deepEqual(payload.to, ['delivered@resend.dev']); assert(payload.text.includes(message.url));
  for (const privateValue of [message.to, message.name, message.subject, message.text, key, 'Scottish', '1234']) assert(!JSON.stringify(payload).includes(privateValue));
  assert(!JSON.stringify(adapter).includes(key));
  assert.equal(calls.filter(call => call.url.includes('/domains/')).length, 2);
});
test('configured reply-to is sent separately from the one approved inbox', async () => {
  const payloads = [];
  const adapter = createMail({
    MAIL_PROVIDER: 'resend-test',
    PROTOTYPE_SYNTHETIC_ONLY: 'true',
    PROTOTYPE_APP_ORIGIN: origin,
    RESEND_API_KEY: key,
    RESEND_DOMAIN_ID: domainId,
    RESEND_TRANSPORT_ID: transportId,
    RESEND_FROM: 'test@mailer.example.org',
    RESEND_REPLY_TO: 'replies@example.org',
    RESEND_TEST_TO: 'owned-test@example.com',
    RESEND_ALLOW_TEST_INBOX: 'true',
  }, {
    requestIntervalMs: 0,
    fetchImpl: async (url, options) => {
      if (url.includes('/domains/')) return response(domain);
      payloads.push(JSON.parse(options.body));
      return response({ id: emailId });
    },
  });
  await adapter.send(message, requestId);
  assert.equal(payloads[0].from, 'test@mailer.example.org');
  assert.equal(payloads[0].reply_to, 'replies@example.org');
  assert.deepEqual(payloads[0].to, ['owned-test@example.com']);
  assert.throws(() => new ResendTestMail(config({ replyTo: 'bad address' })), MailFailure);
});
test('tracking on, unknown flags, wrong domain or unverified sending prevent any email POST', async () => {
  for (const change of [{ open_tracking: true }, { click_tracking: true }, { open_tracking: undefined }, { click_tracking: undefined }, { name: 'wrong.example.org' }, { status: 'pending' }, { capabilities: { sending: 'disabled' } }]) {
    let sends = 0;
    const adapter = new ResendTestMail(config({ fetchImpl: async url => { if (url.endsWith('/emails')) sends++; return response({ ...domain, ...change }); } }));
    await assert.rejects(adapter.send(message, requestId), error => error instanceof MailFailure && error.code === 'tracking_or_domain');
    assert.equal(sends, 0);
  }
});
test('real identities, third-party action URLs, query tokens and public QR links are refused before provider calls', async () => {
  let calls = 0;
  const adapter = new ResendTestMail(config({ fetchImpl: async () => { calls++; return response(domain); } }));
  for (const change of [{ to: 'real@example.com' }, { url: 'https://other.test/confirm#' + 'T'.repeat(43) }, { url: origin + '/confirm?token=secret#' + 'T'.repeat(43) }, { url: origin + '/verify#' + 'T'.repeat(43) }]) await assert.rejects(adapter.send({ ...message, ...change }, requestId), MailFailure);
  assert.equal(calls, 0);
});
test('provider retry classification honours Retry-After and redacts raw response text', async () => {
  for (const [status, name, kind, code] of [[500,'application_error','transient','provider_unavailable'],[409,'concurrent_idempotent_requests','transient','provider_unavailable'],[409,'invalid_idempotent_request','permanent','idempotency_conflict'],[422,'validation_error','permanent','provider_rejected'],[401,'validation_error','permanent','provider_auth']]) {
    const adapter = new ResendTestMail(config({ fetchImpl: async url => response(url.includes('/domains/') ? domain : { name, message: 'secret raw provider body' }, url.includes('/domains/') ? 200 : status, { 'retry-after': '7' }) }));
    await assert.rejects(adapter.send(message, requestId), error => error instanceof MailFailure && error.kind === kind && error.code === code && !JSON.stringify(error).includes('secret raw'));
  }
  for (const name of ['rate_limit_exceeded','daily_quota_exceeded','monthly_quota_exceeded']) {
    const adapter = new ResendTestMail(config({ fetchImpl: async () => response({ name }, 429, { 'retry-after': '17' }) }));
    await assert.rejects(adapter.assertAvailable(), error => error.retryAfterMs >= 17000 && error.code === (name.includes('quota') ? 'quota' : 'rate_limited'));
  }
});
test('network failures and malformed acknowledgements are retryable; delivery lookup ignores content/tracking', async () => {
  const network = new ResendTestMail(config({ fetchImpl: async () => { throw new Error('private transport diagnostic'); } }));
  await assert.rejects(network.send(message, requestId), error => error.kind === 'transient' && error.code === 'network' && !error.message.includes('private'));
  for (const [event, expected] of [['delivered','delivered'],['bounced','bounced'],['complained','complained'],['suppressed','suppressed'],['delivery_delayed','delayed'],['opened','unknown'],['clicked','unknown']]) {
    const adapter = new ResendTestMail(config({ fetchImpl: async () => response({ last_event: event, text: 'secret body', to: ['private@example.com'] }) }));
    assert.equal(await adapter.deliveryStatus(emailId), expected);
  }
});

test('monthly quota honours a longer Retry-After and generic 429 still throttles without JSON', async () => {
  const now = () => Date.parse('2026-11-21T12:00:00Z');
  let calls = 0;
  const monthly = new ResendTestMail(config({ now, fetchImpl: async () => {
    calls++;
    return response({ name: 'monthly_quota_exceeded' }, 429, { 'retry-after': '172800' });
  } }));
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(monthly.assertAvailable(), error => error.code === 'quota' && error.retryAfterMs === 172800000);
  }
  assert.equal(calls, 1);
  const nonJson = new ResendTestMail(config({ now, fetchImpl: async () => new Response('Unavailable', { status: 429, headers: { 'retry-after': '8' } }) }));
  await assert.rejects(nonJson.assertAvailable(), error => error.code === 'rate_limited' && error.retryAfterMs === 8000);
});
