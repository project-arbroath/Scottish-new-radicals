'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { ResendTestMail } = require('../resend-mail.cjs');
const { createHandler } = require('../http.cjs');
const { DeliveryError } = require('../errors.cjs');

module.exports = function registerResendIntegrationTests(h) {
  function provider(allowedRecipients, options = {}) {
    const domainId = randomUUID(), transportId = randomUUID(), accepted = new Map();
    const state = { fault: null, timeoutAfterAccept: false, posts: [], event: 'delivered', accepted };
    const adapter = new ResendTestMail({ apiKey: 're_synthetic_key_not_live', from: 'test@mailer.example.org', domainId, transportId,
      origin: h.origin, allowedRecipients, syntheticOnly: true, now: () => +h.now(), requestIntervalMs: 0,
      fetchImpl: async (url, options) => {
        if (url.includes('/domains/') && state.preflightFault) {
          state.preflightCalls = (state.preflightCalls || 0) + 1;
          return new Response(JSON.stringify({ name: state.preflightFault }), { status: 429 });
        }
        if (url.includes('/domains/')) return new Response(JSON.stringify({ id: domainId, name: 'mailer.example.org', status: 'verified', open_tracking: false, click_tracking: false }));
        if (url.endsWith('/emails')) {
          const payload = JSON.parse(options.body), key = options.headers['Idempotency-Key'];
          state.posts.push({ payload, key });
          if (state.fault) return new Response(JSON.stringify({ name: state.fault.name, message: 'Raw response with personal information must never persist' }), { status: state.fault.status, headers: { 'retry-after': '5' } });
          if (!accepted.has(key)) accepted.set(key, { id: randomUUID(), payload });
          assert.deepEqual(accepted.get(key).payload, payload);
          if (state.timeoutAfterAccept) { state.timeoutAfterAccept = false; throw new Error('Synthetic acknowledgement lost'); }
          return new Response(JSON.stringify({ id: accepted.get(key).id }));
        }
        return new Response(JSON.stringify({ last_event: state.event, text: 'Ignored provider body', to: ['ignored@example.com'] }));
      }
    });
    return { adapter, state, service: h.makeService({ mail: adapter, ...options }) };
  }
  const latestUrl = state => new URL([...state.accepted.values()].at(-1).payload.text.split('\n').find(line => line.startsWith(h.origin + '/')));
  async function signup(p) {
    await p.service.register(h.input());
    const token = latestUrl(p.state).hash.slice(1);
    return p.service.confirm(token, { issueSession: true });
  }
  test('Resend HTTP contract covers test signup, recovery and withdrawal without personal information or counting pending', async () => {
    const p = provider();
    await p.service.register(h.input()); assert.equal(await h.total(), 0);
    const confirmed = await p.service.confirm(latestUrl(p.state).hash.slice(1), { issueSession: true });
    const card = await p.service.readCard(confirmed.sessionToken);
    await p.service.requestAction({ email: h.input().email, purpose: 'recovery' });
    const recovered = await p.service.redeemAction({ token: latestUrl(p.state).hash.slice(1).split('.')[1], purpose: 'recovery', confirm: true });
    assert.equal(recovered.publicReference, confirmed.publicReference); assert.equal(await h.total(), 1);
    await p.service.requestAction({ email: h.input().email, purpose: 'withdrawal' });
    await p.service.redeemAction({ token: latestUrl(p.state).hash.slice(1).split('.')[1], purpose: 'withdrawal', confirm: true });
    assert.equal(await h.total(), 0);
    assert.deepEqual(await p.service.verify(new URL(card.verificationUrl).hash.slice(1)), { status: 'unavailable' });
    assert.equal((await h.query('SELECT count(*) FROM declaration_private.confidential_details')).rows[0].count, '0');
    assert.equal(p.state.accepted.size, 3);
    for (const { payload } of p.state.accepted.values()) {
      assert.deepEqual(payload.to, ['delivered@resend.dev']);
      for (const secret of [h.input().name, h.input().email, confirmed.publicReference]) assert(!JSON.stringify(payload).includes(secret));
    }
  });
  test('local allowlist delivers signup, recovery and withdrawal to the registered test inbox only', async () => {
    const address = 'owned@example.org';
    const p = provider('other@example.org,' + address);
    await assert.rejects(p.service.register(h.input('outside@example.org')), /approved test inbox/);
    await assert.rejects(p.service.requestAction({ email: 'outside@example.org', purpose: 'withdrawal' }), /approved test inbox/);
    await assert.rejects(p.adapter.send({ to: 'outside@example.org' }, randomUUID()));
    assert.equal(p.state.posts.length, 0);
    await p.service.register(h.input(address));
    const confirmed = await p.service.confirm(latestUrl(p.state).hash.slice(1), { issueSession: true });
    for (const purpose of ['recovery', 'withdrawal']) {
      await p.service.requestAction({ email: address, purpose });
      const result = await p.service.redeemAction({ token: latestUrl(p.state).hash.slice(1).split('.')[1], purpose, confirm: true });
      if (purpose === 'recovery') assert.equal(result.publicReference, confirmed.publicReference);
      else assert.equal(result.status, 'withdrawn');
    }
    assert.deepEqual(p.state.posts.map(({ payload }) => payload.to), [[address], [address], [address]]);
    assert.equal(await h.total(), 0);
  });
  test('IP and address limits and resend cooldown are shared across instances', async () => {
    const address = 'first@example.org', other = 'second@example.org';
    const p = provider(`${address},${other}`, { enforceEmailAbuse: true });
    const peer = h.makeService({ mail: p.adapter, enforceEmailAbuse: true });
    const ip = '192.0.2.1';
    await p.service.register(h.input(address), ip);
    const receipt = await p.service.confirm(latestUrl(p.state).hash.slice(1));
    assert(receipt.publicReference);
    const recovery = { email: address, purpose: 'recovery' };
    await p.service.requestAction(recovery, ip);
    await Promise.all(Array.from({ length: 6 }, () => peer.requestAction(recovery, '::ffff:192.0.2.1')));
    assert.equal(p.state.posts.length, 2);
    const replacement = { email: address, purpose: 'replacement' };
    assert.equal((await peer.requestAction(replacement, '192.0.2.2')).status, 'check_email');
    assert.equal(p.state.posts.length, 2);
    await peer.register(h.input(other), ip);
    assert.equal(p.state.posts.length, 3);
    // Twenty-one further requests bring this IP to 30 (including IPv4-mapped attempts).
    const handler = createHandler({ service: peer, origin: h.origin, enabled: true });
    const event = { httpMethod: 'POST', path: '/api/register', clientIP: ip,
      headers: { origin: h.origin, 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.99' },
      body: JSON.stringify(h.input(other)) };
    const burst = await Promise.all(Array.from({ length: 22 }, () => handler(event)));
    assert.equal(burst.filter(response => response.statusCode === 429).length, 1);
    assert.equal(burst.find(response => response.statusCode === 429).headers['Retry-After'], '900');
    assert.equal((await handler({ ...event, clientIP: undefined })).statusCode, 503);
    h.setNow(new Date(+h.now() + 3600000));
    await peer.requestAction(replacement, ip);
    assert.equal(p.state.posts.length, 4);
    await peer.retryQueued();
    assert.equal((await h.query("SELECT count(*) FROM declaration_private.email_abuse_windows WHERE expires_at <= $1", [h.now()])).rows[0].count, '0');
  });
  test('a failed send cannot be retriggered through the form during the cooldown; the worker can retry', async () => {
    const p = provider(undefined, { enforceEmailAbuse: true });
    p.state.fault = { status: 500, name: 'application_error' };
    await assert.rejects(p.service.register(h.input(), '192.0.2.1'), DeliveryError);
    p.state.fault = null;
    h.setNow(new Date(+h.now() + 6000));
    assert.equal((await p.service.register(h.input(), '192.0.2.2')).status, 'check_email');
    assert.equal(p.state.posts.length, 1);
    await p.service.retryQueued();
    assert.equal(p.state.posts.length, 2);
    assert.equal(p.state.posts[0].key, p.state.posts[1].key);
    h.setNow(new Date(+h.now() + 60000));
    await p.service.register(h.input(), '192.0.2.2');
    assert.equal(p.state.posts.length, 2);
  });
  test('daily quota persists from preflight across instances, expires queued content, and resets at UTC midnight', async () => {
    const p = provider();
    p.state.timeoutAfterAccept = true;
    await assert.rejects(p.service.register(h.input()), DeliveryError);
    p.state.preflightFault = 'daily_quota_exceeded';
    await assert.rejects(p.service.register(h.input('new@example.test')), DeliveryError);
    const row = (await h.query('SELECT * FROM declaration_private.mail_transport_cooldowns')).rows[0];
    assert.equal(row.reason, 'quota');
    assert.equal(row.blocked_until.toISOString(), '2026-11-16T00:00:00.000Z');
    const fresh = h.makeService({ mail: { mode: 'resend-test', transportId: 'new-routing', cooldownScope: p.adapter.cooldownScope,
      assertAvailable: async () => assert.fail('blocked preflight contacted provider') } });
    await assert.rejects(fresh.register(h.input('new@example.test')), DeliveryError);
    h.setNow(new Date(+h.now() + 31 * 60000));
    await p.service.retryQueued();
    assert.deepEqual((await h.query('SELECT status,encrypted_message FROM declaration_private.email_outbox')).rows[0],
      { status: 'expired', encrypted_message: null });
    assert.equal(p.state.preflightCalls, 1);
    p.state.preflightFault = null;
    h.setNow(row.blocked_until);
    await p.service.register(h.input('new@example.test'));
    assert.equal(p.state.posts.length, 2);
  });
  test('lost provider acknowledgement retries identical payload/key after backoff and sends once', async () => {
    const p = provider(); p.state.timeoutAfterAccept = true;
    await assert.rejects(p.service.register(h.input()), DeliveryError);
    assert.equal(p.state.accepted.size, 1); assert.equal(await h.total(), 0);
    await p.service.retryQueued(); assert.equal(p.state.posts.length, 1); // not due yet
    h.setNow(new Date(+h.now() + 2000)); await p.service.retryQueued();
    assert.equal(p.state.posts.length, 2); assert.equal(p.state.accepted.size, 1);
    assert.deepEqual(p.state.posts[0], p.state.posts[1]);
    const { rows: [job] } = await h.query('SELECT * FROM declaration_private.email_outbox');
    assert.equal(job.status, 'sent'); assert.equal(job.attempts, 2); assert.equal(job.encrypted_message, null);
    assert.equal(job.delivery_state, 'accepted'); assert(job.provider_message_id);
  });
  test('permanent provider rejection stops retry and erases queued message; rate limits persist cooldown', async () => {
    const p = provider(); p.state.fault = { status: 422, name: 'validation_error' };
    await assert.rejects(p.service.register(h.input()), DeliveryError);
    let job = (await h.query('SELECT * FROM declaration_private.email_outbox')).rows[0];
    assert.equal(job.status, 'failed'); assert.equal(job.encrypted_message, null);
    assert.equal(job.last_failure, 'provider_rejected'); assert(!JSON.stringify(job).includes('personal information'));
    await p.service.retryQueued(); assert.equal(p.state.posts.length, 1);
    const limited = provider(); limited.state.fault = { status: 429, name: 'rate_limit_exceeded' };
    await assert.rejects(limited.service.register(h.input('limited@example.test')), DeliveryError);
    const cooldown = (await h.query('SELECT * FROM declaration_private.mail_transport_cooldowns')).rows[0];
    assert.equal(cooldown.reason, 'rate_limited');
    await assert.rejects(limited.service.register(h.input('another@example.test')), DeliveryError);
    assert.equal(limited.state.posts.length, 1);
  });
  test('accepted is not delivered; polled bounce stops further sends and never activates a declaration', async () => {
    const p = provider(); await p.service.register(h.input());
    assert.equal((await h.query('SELECT delivery_state FROM declaration_private.email_outbox')).rows[0].delivery_state, 'accepted');
    p.state.event = 'bounced'; h.setNow(new Date(+h.now() + 30000)); await p.service.retryQueued();
    assert.equal((await h.query('SELECT delivery_state FROM declaration_private.email_outbox')).rows[0].delivery_state, 'bounced');
    assert.equal(await h.total(), 0); assert.equal(p.state.posts.length, 1);
    await assert.rejects(p.service.register(h.input('other@example.test')), DeliveryError);
    assert.equal(p.state.posts.length, 1);
  });
  test('provider work holds no row lock and a live lease prevents concurrent duplicate sends', async () => {
    let finish, sending = 0;
    const gate = new Promise(resolve => { finish = resolve; });
    const mail = { mode: 'resend-test', transportId: 'resend-test:' + randomUUID(), assertAvailable: async () => {}, send: async () => { sending++; await gate; return { accepted: true, messageId: randomUUID() }; } };
    const service = h.makeService({ mail }); const first = service.register(h.input());
    try {
      for (let n = 0; n < 100 && !sending; n++) { await h.query('SELECT 1'); await new Promise(resolve => setImmediate(resolve)); }
      assert.equal(sending, 1);
      await h.query('DO $$ BEGIN PERFORM 1 FROM declaration_private.email_outbox FOR UPDATE NOWAIT; END $$;');
      await service.retryQueued(); assert.equal(sending, 1);
    } finally { finish(); await first; }
    assert.equal((await h.query('SELECT attempts FROM declaration_private.email_outbox')).rows[0].attempts, 1);
  });
  test('queued mock mail is never silently routed through Resend after a mode switch', async () => {
    const mock = h.makeService();
    // Force a durable queued item without creating real email.
    const failing = { mode: 'mock', transportId: 'mock', assertAvailable: async () => {}, send: async () => { throw new Error('Synthetic unavailable'); } };
    await assert.rejects(h.makeService({ mail: failing }).register(h.input()), DeliveryError);
    const p = provider(); await p.service.retryQueued();
    assert.equal(p.state.posts.length, 0);
    await assert.rejects(p.service.register(h.input()), DeliveryError);
    assert.equal(p.state.posts.length, 0);
  });
};
