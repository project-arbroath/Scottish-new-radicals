'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createDemoServer } = require('../demo.cjs');
const { SessionError, TokenError, DeliveryError } = require('../errors.cjs');
const { Resvg } = require('@resvg/resvg-js');
const jsQR = require('jsqr');

module.exports = function registerLifecycleTests(h) {
  const { query, total, input, messages, tokenFrom } = h;
  async function signup() {
    await h.service().register(input());
    const token = tokenFrom(messages().at(-1));
    const receipt = await h.service().confirm(token, { issueSession: true });
    return { ...receipt, confirmationToken: token, card: await h.service().readCard(receipt.sessionToken) };
  }
  async function action(purpose, email = input().email) {
    await h.service().requestAction({ email, purpose });
    const message = messages().filter(m => new URL(m.url).hash.startsWith(`#${purpose}.`)).at(-1);
    assert(message, 'Expected synthetic action email');
    return new URL(message.url).hash.slice(1).split('.')[1];
  }
  const credential = card => new URL(card.verificationUrl).hash.slice(1);
  test('confirmation creates personalised card and actual SVG QR decodes to private-data-free verifier', async () => {
    const issued = await signup(), card = issued.card;
    assert.equal(card.name, input().name);
    assert.equal(card.statement, 'I am a Scottish new radical.');
    assert.equal(card.publicReference, issued.publicReference);
    assert.deepEqual(Object.keys(card).sort(), ['name', 'statement', 'publicReference', 'verificationUrl', 'qrSvg'].sort());
    const url = new URL(card.verificationUrl);
    assert.equal(url.pathname, '/verify'); assert.equal(url.search, '');
    assert.notEqual(credential(card), issued.sessionToken);
    assert.notEqual(credential(card), issued.confirmationToken);
    assert(!card.qrSvg.includes(card.name)); assert(!card.qrSvg.includes(input().email));
    const rendered = new Resvg(card.qrSvg, { fitTo: { mode: 'width', value: 512 } }).render();
    const decoded = jsQR(new Uint8ClampedArray(rendered.pixels), rendered.width, rendered.height);
    assert.equal(decoded.data, card.verificationUrl);
    const { rows: [material] } = await query('SELECT encrypted_material FROM declaration_private.card_material');
    assert(!JSON.stringify(material).includes(credential(card)));
    await assert.rejects(h.service().readCard(credential(card)), SessionError);
    await assert.rejects(h.service().readCard(issued.publicReference), SessionError);
    const replay = await h.service().confirm(issued.confirmationToken, { issueSession: true });
    assert(!Object.hasOwn(replay, 'sessionToken'));
  });
  test('public valid/copied/unknown/malformed QR results reveal only validity and public reference', async () => {
    const { card } = await signup();
    const expected = { status: 'valid', publicReference: card.publicReference };
    assert.deepEqual(await h.service().verify(credential(card)), expected);
    assert.deepEqual(await h.service().verify(credential(card)), expected); // static copy is also valid
    for (const value of ['A'.repeat(43), card.publicReference, '', null, {}, input().email]) assert.deepEqual(await h.service().verify(value), { status: 'unavailable' });
    assert.equal(await total(), 1);
  });
  test('recovery is neutral, email-verified, independent of original device and retains number/QR/count', async () => {
    const first = await signup();
    const known = await h.service().requestAction({ email: input().email, purpose: 'recovery' });
    const unknown = await h.service().requestAction({ email: 'unknown@example.test', purpose: 'recovery' });
    assert.deepEqual(known, unknown);
    assert.equal(messages().length, 2);
    const token = await action('recovery');
    const freshBrowserService = h.makeService();
    const result = await freshBrowserService.redeemAction({ token, purpose: 'recovery', confirm: true });
    const recovered = await freshBrowserService.readCard(result.sessionToken);
    assert.deepEqual(recovered, first.card);
    assert.equal(result.publicReference, first.publicReference);
    assert.equal(await total(), 1);
    await assert.rejects(freshBrowserService.redeemAction({ token, purpose: 'recovery', confirm: true }), TokenError);
    assert.equal((await query('SELECT count(*) FROM declaration_private.card_credentials WHERE revoked_at IS NULL')).rows[0].count, '1');
  });
  test('recovery → replacement → recovery preserves original 0000 0000 0321 and one declaration', async () => {
    const service = h.makeService({ makeReference: () => '000000000321' });
    await service.register(input());
    const first = await service.confirm(tokenFrom(messages()[0]), { issueSession: true });
    const firstCard = await service.readCard(first.sessionToken);
    const recovered = await service.redeemAction({ token: await action('recovery'), purpose: 'recovery', confirm: true });
    const recoveredCard = await service.readCard(recovered.sessionToken);
    const replaced = await service.redeemAction({ token: await action('replacement'), purpose: 'replacement', confirm: true });
    const replacementCard = await service.readCard(replaced.sessionToken);
    const recoveredAgain = await service.redeemAction({ token: await action('recovery'), purpose: 'recovery', confirm: true });
    const finalCard = await service.readCard(recoveredAgain.sessionToken);
    for (const value of [first, firstCard, recovered, recoveredCard, replaced, replacementCard, recoveredAgain, finalCard]) assert.equal(value.publicReference, '000000000321');
    assert.equal(firstCard.verificationUrl, recoveredCard.verificationUrl);
    assert.notEqual(firstCard.verificationUrl, replacementCard.verificationUrl);
    assert.equal(replacementCard.verificationUrl, finalCard.verificationUrl);
    assert.equal((await service.verify(credential(firstCard))).status, 'unavailable');
    assert.equal((await service.verify(credential(finalCard))).status, 'valid');
    await assert.rejects(service.readCard(first.sessionToken), SessionError);
    await assert.rejects(service.readCard(recovered.sessionToken), SessionError);
    assert.equal(await total(), 1);
    for (const table of ['declarations', 'reference_reservations', 'confidential_details']) assert.equal((await query(`SELECT count(*) FROM declaration_private.${table}`)).rows[0].count, '1');
  });
  test('installation uses an existing session, carries offline preference, and transfers once without email', async () => {
    const first = await signup();
    assert.deepEqual(await h.service().installationPreference(first.sessionToken), { saveOnDevice: false });
    await assert.rejects(h.service().prepareInstallation(first.sessionToken, { confirm: false }));
    await assert.rejects(h.service().prepareInstallation(credential(first.card), { confirm: true }), SessionError);
    const setup = await h.service().prepareInstallation(first.sessionToken, { confirm: true });
    assert.match(setup.setupCode, /^install\.[A-Za-z0-9_-]{43}$/);
    assert.equal(setup.expiresInSeconds, 900);
    // Cookie copied to a new Home Screen context: same private session, independent store.
    assert.deepEqual(await h.makeService().installationPreference(first.sessionToken), { saveOnDevice: true });
    assert.equal((await h.makeService().readCard(first.sessionToken)).publicReference, first.publicReference);
    const token = setup.setupCode.slice(8);
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => h.service().redeemInstallation({ token, confirm: true })));
    const completed = results.filter(r => r.status === 'fulfilled');
    assert.equal(completed.length, 1);
    assert(results.filter(r => r.status === 'rejected').every(r => r.reason instanceof TokenError));
    const installed = completed[0].value;
    assert.deepEqual(await h.service().readCard(installed.sessionToken), first.card);
    assert.deepEqual(await h.service().installationPreference(installed.sessionToken), { saveOnDevice: true });
    assert.equal(await total(), 1); assert.equal(messages().length, 1);
    const transfers = await query('SELECT token_digest FROM declaration_private.installation_transfers');
    assert(!JSON.stringify(transfers.rows).includes(token));
  });
  test('setup codes are purpose-scoped, expire, rotate and are invalid after logout/replacement/withdrawal', async () => {
    const first = await signup();
    const tokenOf = setup => setup.setupCode.slice(8);
    const old = await h.service().prepareInstallation(first.sessionToken, { confirm: true });
    const current = await h.service().prepareInstallation(first.sessionToken, { confirm: true });
    await assert.rejects(h.service().redeemInstallation({ token: tokenOf(old), confirm: true }), TokenError);
    await assert.rejects(h.service().redeemInstallation({ token: tokenOf(current), confirm: false }), TokenError);
    await assert.rejects(h.service().redeemAction({ token: tokenOf(current), purpose: 'recovery', confirm: true }), TokenError);
    await assert.rejects(h.service().redeemInstallation({ token: credential(first.card), confirm: true }), TokenError);
    h.setNow(new Date(+h.now() + 15 * 60000));
    await assert.rejects(h.service().redeemInstallation({ token: tokenOf(current), confirm: true }), TokenError);
    const loggedOut = await h.service().prepareInstallation(first.sessionToken, { confirm: true });
    await h.service().logout(first.sessionToken);
    await assert.rejects(h.service().redeemInstallation({ token: tokenOf(loggedOut), confirm: true }));
    const recovered = await h.service().redeemAction({ token: await action('recovery'), purpose: 'recovery', confirm: true });
    const replacedSetup = await h.service().prepareInstallation(recovered.sessionToken, { confirm: true });
    const replaced = await h.service().redeemAction({ token: await action('replacement'), purpose: 'replacement', confirm: true });
    await assert.rejects(h.service().redeemInstallation({ token: tokenOf(replacedSetup), confirm: true }));
    const withdrawnSetup = await h.service().prepareInstallation(replaced.sessionToken, { confirm: true });
    await h.service().redeemAction({ token: await action('withdrawal'), purpose: 'withdrawal', confirm: true });
    await assert.rejects(h.service().redeemInstallation({ token: tokenOf(withdrawnSetup), confirm: true }), TokenError);
  });
  test('24 concurrent recovery requests send once; racing redemptions grant exactly one session', async () => {
    await signup();
    await Promise.all(Array.from({ length: 24 }, () => h.service().requestAction({ email: input().email, purpose: 'recovery' })));
    assert.equal(messages().length, 2);
    const token = await action('recovery');
    const results = await Promise.allSettled(Array.from({ length: 24 }, () => h.service().redeemAction({ token, purpose: 'recovery', confirm: true })));
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.filter(r => r.status === 'rejected' && r.reason instanceof TokenError).length, 23);
    assert.equal(await total(), 1);
  });
  test('purpose binding, explicit confirmation, expiry, unknown and replay cannot mutate lifecycle', async () => {
    const issued = await signup(); const token = await action('withdrawal');
    for (const payload of [{ token, purpose: 'recovery', confirm: true }, { token, purpose: 'withdrawal', confirm: false }, { token: 'A'.repeat(43), purpose: 'withdrawal', confirm: true }]) await assert.rejects(h.service().redeemAction(payload), TokenError);
    assert.equal(await total(), 1);
    assert.deepEqual(await h.service().verify(credential(issued.card)), { status: 'valid', publicReference: issued.publicReference });
    h.setNow(new Date(+h.now() + 15 * 60000));
    await assert.rejects(h.service().redeemAction({ token, purpose: 'withdrawal', confirm: true }), TokenError);
    const replacementToken = await action('withdrawal');
    assert.notEqual(replacementToken, token);
    assert.equal(await total(), 1);
  });
  test('replacement rotates credential, revokes old sessions/links, preserves original number and totals', async () => {
    const first = await signup();
    const recoveryToken = await action('recovery'); const token = await action('replacement');
    const result = await h.service().redeemAction({ token, purpose: 'replacement', confirm: true });
    const newCard = await h.service().readCard(result.sessionToken);
    assert.equal(newCard.name, first.card.name); assert.equal(newCard.publicReference, first.publicReference);
    assert.notEqual(credential(newCard), credential(first.card));
    assert.deepEqual(await h.service().verify(credential(first.card)), { status: 'unavailable' });
    assert.deepEqual(await h.service().verify(credential(newCard)), { status: 'valid', publicReference: first.publicReference });
    await assert.rejects(h.service().readCard(first.sessionToken), SessionError);
    await assert.rejects(h.service().redeemAction({ token: recoveryToken, purpose: 'recovery', confirm: true }), TokenError);
    await assert.rejects(h.service().redeemAction({ token, purpose: 'replacement', confirm: true }), TokenError);
    assert.equal(await total(), 1);
    assert.equal((await query('SELECT count(*) FROM declaration_private.reference_reservations')).rows[0].count, '1');
    const withdrawal = await action('withdrawal');
    await h.service().redeemAction({ token: withdrawal, purpose: 'withdrawal', confirm: true });
    assert.deepEqual(await h.service().verify(credential(first.card)), { status: 'unavailable' });
    assert.deepEqual(await h.service().verify(credential(newCard)), { status: 'unavailable' });
  });
  test('withdrawal atomically invalidates QR/sessions/actions, removes live PII and reduces total once', async () => {
    const first = await signup();
    const recoveryToken = await action('recovery'); const token = await action('withdrawal');
    const result = await h.service().redeemAction({ token, purpose: 'withdrawal', confirm: true });
    assert.deepEqual(result, { status: 'withdrawn' });
    assert.equal(await total(), 0);
    assert.deepEqual(await h.service().verify(credential(first.card)), { status: 'unavailable' });
    await assert.rejects(h.service().readCard(first.sessionToken), SessionError);
    await assert.rejects(h.service().confirm(first.confirmationToken), TokenError);
    await assert.rejects(h.service().redeemAction({ token: recoveryToken, purpose: 'recovery', confirm: true }), TokenError);
    for (const table of ['declarations', 'confidential_details', 'pending_requests', 'card_material', 'card_credentials', 'card_sessions', 'action_tokens']) assert.equal((await query(`SELECT count(*) FROM declaration_private.${table}`)).rows[0].count, '0');
    assert.equal((await query("SELECT count(*) FROM declaration_private.lifecycle_outbox WHERE encrypted_message IS NOT NULL")).rows[0].count, '0');
    assert.equal((await query('SELECT public_reference FROM declaration_private.reference_reservations')).rows[0].public_reference, first.publicReference);
    assert.equal((await query("SELECT count(*) FROM declaration_private.audit_events WHERE action='withdrawal'")).rows[0].count, '1');
    const neutral = await h.service().requestAction({ email: input().email, purpose: 'recovery' });
    assert.deepEqual(neutral, await h.service().requestAction({ email: 'unknown@example.test', purpose: 'recovery' }));
  });
  test('a withdrawn person can make a new synthetic declaration with a different number', async () => {
    const first = await signup();
    const token = await action('withdrawal');
    await h.service().redeemAction({ token, purpose: 'withdrawal', confirm: true });
    const second = await signup();
    assert.notEqual(second.publicReference, first.publicReference);
    assert.deepEqual(await h.service().verify(credential(first.card)), { status: 'unavailable' });
    assert.equal((await h.service().verify(credential(second.card))).status, 'valid');
  });
  test('synthetic withdrawal writes minimal local reconciliation evidence in the deletion transaction', async () => {
    const first = await signup();
    const token = await action('withdrawal');
    const experimental = h.makeService({ syntheticWithdrawalOutbox: true });
    assert.deepEqual(await experimental.redeemAction({ token, purpose: 'withdrawal', confirm: true }), { status: 'withdrawn' });
    const { rows } = await query('SELECT * FROM declaration_private.synthetic_withdrawal_outbox');
    assert.equal(rows.length, 1);
    assert.deepEqual(Object.keys(rows[0]).sort(), ['created_at', 'declaration_id', 'encrypted_evidence', 'event_id', 'exported_at']);
    assert.equal(rows[0].exported_at, null);
    assert(!JSON.stringify(rows).includes(input().email));
    assert.equal((await experimental.verify(credential(first.card))).status, 'unavailable');
    assert.equal(await total(), 0);
  });
  test('synthetic reconciliation evidence rolls back if deletion fails', async () => {
    await signup(); const token = await action('withdrawal');
    const experimental = h.makeService({ syntheticWithdrawalOutbox: true });
    await query("CREATE FUNCTION declaration_private.reject_guard_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic deletion fault'; END $$");
    await query('CREATE TRIGGER guard_fault BEFORE DELETE ON declaration_private.declarations FOR EACH ROW EXECUTE FUNCTION declaration_private.reject_guard_test()');
    try {
      await assert.rejects(experimental.redeemAction({ token, purpose: 'withdrawal', confirm: true }), /synthetic deletion fault/);
      assert.equal((await query('SELECT count(*) FROM declaration_private.synthetic_withdrawal_outbox')).rows[0].count, '0');
      assert.equal(await total(), 1);
    } finally {
      await query('DROP TRIGGER guard_fault ON declaration_private.declarations');
      await query('DROP FUNCTION declaration_private.reject_guard_test()');
    }
  });
  test('replacement racing withdrawal cannot resurrect a withdrawn record or leak active credentials', async () => {
    const first = await signup();
    const replace = await action('replacement'), withdraw = await action('withdrawal');
    const results = await Promise.allSettled([
      h.service().redeemAction({ token: replace, purpose: 'replacement', confirm: true }),
      h.service().redeemAction({ token: withdraw, purpose: 'withdrawal', confirm: true })
    ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const { rows: [declaration] } = await query('SELECT status FROM declaration_private.declarations');
    assert.deepEqual(await h.service().verify(credential(first.card)), { status: 'unavailable' });
    assert.equal(await total(), declaration?.status === 'active' ? 1 : 0);
    if (declaration?.status === 'active') {
      // Replacement won and invalidated pre-existing actions; reverify withdrawal.
      const fresh = await action('withdrawal');
      await h.service().redeemAction({ token: fresh, purpose: 'withdrawal', confirm: true });
    }
    assert.equal(await total(), 0);
    assert.equal((await query('SELECT count(*) FROM declaration_private.valid_credentials')).rows[0].count, '0');
  });
  test('mid-withdrawal database failure rolls back status, revocation, deletion, token and audit', async () => {
    const first = await signup(), token = await action('withdrawal');
    await query("CREATE FUNCTION declaration_private.reject_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic withdrawal fault'; END $$");
    await query('CREATE TRIGGER withdrawal_fault BEFORE DELETE ON declaration_private.confidential_details FOR EACH ROW EXECUTE FUNCTION declaration_private.reject_withdrawal()');
    try {
      await assert.rejects(h.service().redeemAction({ token, purpose: 'withdrawal', confirm: true }), /synthetic withdrawal fault/);
      assert.equal(await total(), 1);
      assert.equal((await h.service().readCard(first.sessionToken)).publicReference, first.publicReference);
      assert.equal((await h.service().verify(credential(first.card))).status, 'valid');
    } finally {
      await query('DROP TRIGGER withdrawal_fault ON declaration_private.confidential_details');
      await query('DROP FUNCTION declaration_private.reject_withdrawal()');
    }
    await h.service().redeemAction({ token, purpose: 'withdrawal', confirm: true }); assert.equal(await total(), 0);
  });
  test('action mail failures remain neutral and retryable, and system outage is uniformly unavailable', async () => {
    await signup(); h.mail().failures = 1;
    const known = await h.service().requestAction({ email: input().email, purpose: 'recovery' });
    assert.deepEqual(known, await h.service().requestAction({ email: 'unknown@example.test', purpose: 'recovery' }));
    assert.equal(messages().length, 1);
    const { rows: [job] } = await query('SELECT * FROM declaration_private.lifecycle_outbox');
    assert.equal(job.status, 'queued'); assert(!JSON.stringify(job).includes(input().email));
    await Promise.all([h.service().retryQueued(), h.service().retryQueued()]);
    assert.equal(messages().length, 2);
    h.mail().available = false;
    for (const email of [input().email, 'unknown@example.test']) await assert.rejects(h.service().requestAction({ email, purpose: 'recovery' }), DeliveryError);
  });
  test('expired session and logout cannot retrieve private card; public QR remains valid', async () => {
    const first = await signup(); await h.service().logout(first.sessionToken);
    await assert.rejects(h.service().readCard(first.sessionToken), SessionError);
    assert.equal(await total(), 1);
    assert.equal((await query('SELECT status FROM declaration_private.declarations')).rows[0].status, 'active');
    assert.equal((await query('SELECT count(*) FROM declaration_private.confidential_details')).rows[0].count, '1');
    assert.equal((await h.service().verify(credential(first.card))).status, 'valid');
    const token = await action('recovery');
    const second = await h.service().redeemAction({ token, purpose: 'recovery', confirm: true });
    h.setNow(new Date(+h.now() + 7 * 86400000));
    await assert.rejects(h.service().readCard(second.sessionToken), SessionError);
    assert.equal((await h.service().verify(credential(first.card))).status, 'valid');
  });
  test('HTTP lifecycle uses HttpOnly cookies, blocks cross-site/GET actions and never returns session secrets', async () => {
    let service = h.service();
    const server = createDemoServer({ service: new Proxy({}, { get: (_, key) => service[key] }), mail: h.mail() });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`; service = h.makeService({ origin });
    const post = (route, body = {}, cookie = '') => fetch(`${origin}/api/${route}`, { method: 'POST', headers: { origin, 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    const cookieFrom = response => (response.headers.get('set-cookie') || '').split(';')[0];
    try {
      await post('register', input());
      const confirmation = await post('confirm', { token: tokenFrom(messages()[0]), confirm: true });
      const cookie = cookieFrom(confirmation);
      assert.match(confirmation.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
      assert(!(await confirmation.text()).includes(cookie.split('=')[1]));
      assert.equal((await post('card')).status, 401);
      const card = await (await post('card', {}, cookie)).json();
      assert.equal(card.name, input().name);
      const setup = await post('prepare-installation', { confirm: true }, cookie);
      assert.equal(setup.status, 200); assert.equal(setup.headers.get('cache-control'), 'no-store');
      const setupBody = await setup.json();
      assert.deepEqual(await (await post('installation-preference', {}, cookie)).json(), { saveOnDevice: true });
      const installed = await post('redeem-installation', { token: setupBody.setupCode.slice(8), confirm: true });
      assert.equal(installed.status, 200); assert(cookieFrom(installed));
      assert.deepEqual(await (await post('card', {}, cookieFrom(installed))).json(), card);
      assert.equal((await post('redeem-installation', { token: setupBody.setupCode.slice(8), confirm: true })).status, 410);
      assert.equal(messages().length, 1); assert.equal(await total(), 1);
      const publicResponse = await post('verify', { credential: credential(card) });
      assert.deepEqual(await publicResponse.json(), { status: 'valid', publicReference: card.publicReference });
      assert.equal(publicResponse.headers.get('cache-control'), 'no-store');
      await post('request-action', { email: input().email, purpose: 'recovery' });
      const recoveryMessage = messages().at(-1), code = new URL(recoveryMessage.url).hash.slice(1).split('.')[1];
      assert.equal((await fetch(recoveryMessage.url)).status, 200); // scanner visit does nothing
      const recovered = await post('redeem-action', { token: code, purpose: 'recovery', confirm: true });
      assert.equal(recovered.status, 200); assert(cookieFrom(recovered));
      assert.equal((await post('redeem-action', { token: code, purpose: 'recovery', confirm: true })).status, 410);
      for (const route of ['card', 'redeem-action', 'logout', 'prepare-installation', 'installation-preference', 'redeem-installation']) {
        assert.equal((await fetch(`${origin}/api/${route}`)).status, 405);
        assert.equal((await fetch(`${origin}/api/${route}`, { method: 'POST', headers: { origin: 'https://evil.test', 'content-type': 'application/json' }, body: '{}' })).status, 403);
      }
      const cookie2 = cookieFrom(recovered);
      await post('request-action', { email: input().email, purpose: 'withdrawal' });
      const withdrawal = new URL(messages().at(-1).url).hash.slice(1).split('.')[1];
      const withdrawn = await post('redeem-action', { token: withdrawal, purpose: 'withdrawal', confirm: true }, cookie2);
      assert.match(withdrawn.headers.get('set-cookie'), /Max-Age=0/);
      assert.equal((await post('card', {}, cookie)).status, 401);
      assert.deepEqual(await (await post('verify', { credential: credential(card) })).json(), { status: 'unavailable' });
    } finally { await new Promise(resolve => server.close(resolve)); }
  });
};
