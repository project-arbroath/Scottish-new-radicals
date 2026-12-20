'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { createDemoServer } = require('../demo.cjs');
const { Pool } = require('pg');
const { createService, InputError, DeliveryError, TokenError, ACCEPTED } = require('../service.cjs');
const { MockMail } = require('../mock-mail.cjs');
const { createHandler } = require('../http.cjs');
const { seedFixtures, VERSION } = require('../fixtures.cjs');
const { decryptDetails, digest } = require('../crypto.cjs');

// This suite is intentionally destructive, and cannot target a remote or ordinary DB.
const connectionString = process.env.PROTOTYPE_TEST_DATABASE_URL;
if (!connectionString) throw new Error('Set PROTOTYPE_TEST_DATABASE_URL to a disposable local *_synthetic_test database.');
const target = new URL(connectionString);
const socket = target.searchParams.get('host');
if (!/^\/[a-z0-9_]+_synthetic_test$/.test(target.pathname) || !(socket === '/private/tmp' || ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))) throw new Error('Refusing non-local or non-test database');
const pool = new Pool({ connectionString, max: 24, connectionTimeoutMillis: 3000 });
let mail, service, encryptionKey, lookupKey, clock;
const origin = 'http://localhost:3099';
const input = (email = 'person@example.test') => ({ name: 'Synthetic Example', email, consent: true, declarationVersion: VERSION, consentVersion: VERSION });
const tokenFrom = message => new URL(message.url).hash.slice(1);
const messages = () => [...mail.messages.values()];
const query = (sql, args) => pool.query(sql, args);
const total = async () => Number((await query('SELECT active_declarations FROM declaration_private.active_total')).rows[0].active_declarations);
function makeService(extra = {}) {
  return createService({ pool, mail, encryptionKey, lookupKey, origin, syntheticOnly: true, now: () => clock, ...extra });
}
before(async () => {
  await query('DROP SCHEMA IF EXISTS declaration_private CASCADE');
  for (const file of ['001_register.up.sql', '002_mock_delivery.up.sql', '003_card_lifecycle.up.sql', '004_installation.up.sql', '005_email_delivery.up.sql', '006_email_abuse.up.sql', '007_card_revocation_reason.up.sql']) await query(await readFile(path.join(__dirname, '../migrations', file), 'utf8'));
  await seedFixtures(pool);
});
beforeEach(async () => {
  await query('TRUNCATE declaration_private.declarations, declaration_private.reference_reservations, declaration_private.pending_requests, declaration_private.audit_events, declaration_private.email_abuse_windows, declaration_private.mail_transport_cooldowns CASCADE');
  encryptionKey = randomBytes(32); lookupKey = randomBytes(32);
  mail = new MockMail(); clock = new Date('2026-11-15T12:00:00Z'); service = makeService();
});
after(async () => { await pool.end(); });

test('synthetic register → mock email → deliberate confirmation → receipt; data encrypted', async () => {
  assert.deepEqual(await service.register(input()), ACCEPTED);
  assert.equal(await total(), 0);
  assert.equal(messages().length, 1);
  const message = messages()[0];
  assert.equal(new URL(message.url).search, '');
  assert.equal(new URL(message.url).pathname, '/confirm');
  const token = tokenFrom(message);
  const { rows: [pending] } = await query('SELECT * FROM declaration_private.pending_requests');
  assert(pending.confirmation_digest.equals(digest(token)));
  assert(!JSON.stringify(pending).includes('Synthetic Example'));
  const receipt = await service.confirm(token);
  assert.equal(receipt.status, 'confirmed');
  assert.match(receipt.publicReference, /^\d{12}$/);
  assert.equal(await total(), 1);
  const { rows: [stored] } = await query('SELECT * FROM declaration_private.confidential_details');
  assert.deepEqual(decryptDetails(stored.encrypted_details, encryptionKey, stored.declaration_id), { name: input().name, email: input().email });
  assert(!JSON.stringify(stored).includes(input().email));
  const { rows: [evidence] } = await query('SELECT * FROM declaration_private.declarations');
  assert.equal(evidence.declaration_version, VERSION);
  assert.equal(evidence.consent_version, VERSION);
  assert.equal(evidence.consent_action, 'explicit_checkbox_and_confirmation');
  assert.equal(evidence.verification_type, 'email');
  assert.equal((await query("SELECT count(*) FROM declaration_private.email_outbox WHERE encrypted_message IS NOT NULL")).rows[0].count, '0');
});
test('24 concurrent registrations create one pending request and one mock email', async () => {
  const result = await Promise.all(Array.from({ length: 24 }, () => service.register(input())));
  assert(result.every(r => JSON.stringify(r) === JSON.stringify(ACCEPTED)));
  assert.equal(messages().length, 1);
  assert.equal((await query('SELECT count(*) FROM declaration_private.pending_requests')).rows[0].count, '1');
  assert.equal(await total(), 0);
});
test('24 concurrent confirmations and later replay return one receipt and one declaration', async () => {
  await service.register(input());
  const token = tokenFrom(messages()[0]);
  const receipts = await Promise.all(Array.from({ length: 24 }, () => service.confirm(token)));
  assert(receipts.every(r => r.publicReference === receipts[0].publicReference));
  assert.deepEqual(await service.confirm(token), receipts[0]);
  assert.equal(await total(), 1);
  for (const table of ['reference_reservations', 'confidential_details', 'audit_events']) assert.equal((await query(`SELECT count(*) FROM declaration_private.${table}`)).rows[0].count, '1');
  assert.deepEqual(Object.keys(receipts[0]).sort(), ['publicReference', 'status']);
});
test('registration racing confirmation neither deadlocks nor counts twice', async () => {
  await service.register(input());
  const token = tokenFrom(messages()[0]);
  await Promise.all(Array.from({ length: 20 }, (_, n) => n % 2 ? service.register(input()) : service.confirm(token)));
  assert.equal(await total(), 1); assert.equal(messages().length, 1);
});
test('distinct concurrent emails get distinct references; domain case deduplicates', async () => {
  await Promise.all(Array.from({ length: 16 }, (_, n) => service.register(input(`person${n}@example.test`))));
  const receipts = await Promise.all(messages().map(m => service.confirm(tokenFrom(m))));
  assert.equal(new Set(receipts.map(r => r.publicReference)).size, 16);
  assert.equal(await total(), 16);
  assert.deepEqual(await service.register(input('person0@EXAMPLE.test')), ACCEPTED);
  assert.equal(messages().length, 16);
});
test('repeat signup does not replace name, consent or unexpired token', async () => {
  await service.register(input());
  await service.register({ ...input(), name: 'Other Synthetic Name' });
  assert.equal(messages().length, 1);
  await service.confirm(tokenFrom(messages()[0]));
  const { rows: [stored] } = await query('SELECT * FROM declaration_private.confidential_details');
  assert.equal(decryptDetails(stored.encrypted_details, encryptionKey, stored.declaration_id).name, input().name);
  assert.deepEqual(await service.register(input()), ACCEPTED); assert.equal(messages().length, 1);
});
test('expired, unknown and malformed tokens cannot activate; expired signup can be replaced', async () => {
  await service.register(input());
  const oldToken = tokenFrom(messages()[0]);
  clock = new Date(+clock + 30 * 60 * 1000);
  for (const token of [oldToken, 'A'.repeat(43), 'bad']) await assert.rejects(service.confirm(token), TokenError);
  assert.equal(await total(), 0);
  await service.register(input());
  assert.equal(messages().length, 2);
  await assert.rejects(service.confirm(oldToken), TokenError);
  await service.confirm(tokenFrom(messages()[1])); assert.equal(await total(), 1);
});
test('replay after withdrawal or expiry provides no receipt and no reactivation', async () => {
  await service.register(input()); const token = tokenFrom(messages()[0]);
  await service.confirm(token);
  await query("UPDATE declaration_private.declarations SET status='withdrawn'");
  await assert.rejects(service.confirm(token), TokenError);
  assert.equal(await total(), 0);
  clock = new Date(+clock + 31 * 60 * 1000);
  await assert.rejects(service.confirm(token), TokenError);
});
test('reference collision retries preserve leading zeroes and roll back on exhaustion', async () => {
  await query("INSERT INTO declaration_private.reference_reservations VALUES ('000000000001')");
  let n = 0; service = makeService({ makeReference: () => ++n < 3 ? '000000000001' : '000000000002' });
  await service.register(input());
  const token = tokenFrom(messages()[0]);
  assert.equal((await service.confirm(token)).publicReference, '000000000002');
  service = makeService({ makeReference: () => '000000000001' });
  await service.register(input('second@example.test'));
  await assert.rejects(service.confirm(tokenFrom(messages()[1])), /allocation exhausted/);
  assert.equal(await total(), 1);
  assert.equal((await query('SELECT count(*) FROM declaration_private.pending_requests WHERE consumed_at IS NULL')).rows[0].count, '1');
});
test('failure halfway through confirmation rolls back reservation, record, consumption and audit', async () => {
  await service.register(input());
  await query(`CREATE FUNCTION declaration_private.reject_synthetic_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic fault'; END $$`);
  await query('CREATE TRIGGER fault BEFORE INSERT ON declaration_private.confidential_details FOR EACH ROW EXECUTE FUNCTION declaration_private.reject_synthetic_insert()');
  const token = tokenFrom(messages()[0]);
  try {
    await assert.rejects(service.confirm(token), /synthetic fault/);
    assert.equal(await total(), 0);
    assert.equal((await query('SELECT count(*) FROM declaration_private.reference_reservations')).rows[0].count, '0');
    assert.equal((await query('SELECT count(*) FROM declaration_private.audit_events')).rows[0].count, '0');
    assert.equal((await query('SELECT consumed_at FROM declaration_private.pending_requests')).rows[0].consumed_at, null);
  } finally {
    await query('DROP TRIGGER fault ON declaration_private.confidential_details');
    await query('DROP FUNCTION declaration_private.reject_synthetic_insert()');
  }
  await service.confirm(token); assert.equal(await total(), 1);
});
test('failed mail is visible, durable, retryable and idempotent under concurrent retry', async () => {
  mail.failures = 1;
  await assert.rejects(service.register(input()), DeliveryError);
  assert.equal(messages().length, 0); assert.equal(await total(), 0);
  const { rows: [job] } = await query('SELECT * FROM declaration_private.email_outbox');
  assert.equal(job.status, 'queued'); assert.equal(job.attempts, 1);
  assert(!JSON.stringify(job).includes(input().email));
  await Promise.all([service.retryQueued(), service.retryQueued(), service.register(input())]);
  assert.equal(messages().length, 1);
  assert.equal((await query('SELECT attempts FROM declaration_private.email_outbox')).rows[0].attempts, 2);
  await service.confirm(tokenFrom(messages()[0])); assert.equal(await total(), 1);
});
test('service-wide email outage returns same failure for new and confirmed addresses', async () => {
  await service.register(input()); await service.confirm(tokenFrom(messages()[0]));
  mail.available = false;
  await assert.rejects(service.register(input()), DeliveryError);
  await assert.rejects(service.register(input('new@example.test')), DeliveryError);
  assert.equal((await query('SELECT count(*) FROM declaration_private.pending_requests')).rows[0].count, '1');
});
test('queued expired email is erased without sending', async () => {
  mail.failures = 1; await assert.rejects(service.register(input()), DeliveryError);
  clock = new Date(+clock + 31 * 60 * 1000); await service.retryQueued();
  assert.equal(messages().length, 0);
  const { rows: [job] } = await query('SELECT * FROM declaration_private.email_outbox');
  assert.equal(job.status, 'expired'); assert.equal(job.encrypted_message, null);
});
test('invalid consent, text version, real email and names are rejected before writes', async () => {
  for (const change of [{ consent: false }, { consent: 'true' }, { declarationVersion: 'other' }, { consentVersion: 'other' }, { email: 'someone@example.com' }, { name: '' }, { name: 'A\nB' }, { name: 'x'.repeat(121) }]) await assert.rejects(service.register({ ...input(), ...change }), InputError);
  assert.equal((await query('SELECT count(*) FROM declaration_private.pending_requests')).rows[0].count, '0');
  assert.equal(messages().length, 0);
  assert.throws(() => makeService({ syntheticOnly: false }));
  assert.throws(() => makeService({ lookupKey: encryptionKey }));
});

const event = (route, body, extra = {}) => ({ httpMethod: 'POST', path: `/api/${route}`, headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body), ...extra });
test('Lambda-compatible adapter enforces deliberate action, origin, JSON, size and no-store', async () => {
  const handler = createHandler({ service, origin, enabled: true });
  assert.equal((await createHandler({ service, origin })(event('register', input()))).statusCode, 503);
  assert.equal((await handler(event('register', input()))).statusCode, 202);
  const token = tokenFrom(messages()[0]);
  for (const method of ['GET', 'HEAD', 'OPTIONS']) assert.equal((await handler(event('confirm', { token }, { httpMethod: method }))).statusCode, 405);
  assert.equal(await total(), 0);
  assert.equal((await handler(event('confirm', { token }))).statusCode, 400);
  assert.equal((await handler(event('confirm', { token, confirm: true }, { headers: { origin: 'https://evil.test', 'content-type': 'application/json' } }))).statusCode, 403);
  assert.equal((await handler(event('confirm', { token, confirm: true }, { headers: { origin, 'content-type': 'text/plain' } }))).statusCode, 415);
  assert.equal((await handler(event('confirm', {}, { body: 'x'.repeat(4097) }))).statusCode, 413);
  assert.equal((await handler(event('confirm', {}, { body: '{' }))).statusCode, 400);
  assert.equal((await handler(event('confirm', {}, { isBase64Encoded: true }))).statusCode, 413);
  const response = await handler(event('confirm', { token, confirm: true }));
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(response.headers['Referrer-Policy'], 'no-referrer');
  assert(!response.body.includes(token)); assert(!response.body.includes(input().email));
  assert.equal(await total(), 1);
});
test('HTTP end-to-end through actual socket, mock inbox and confirmation adapter', async () => {
  let localOrigin;
  const server = createDemoServer({ service: { register: (...args) => service.register(...args), confirm: (...args) => service.confirm(...args) }, mail });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  localOrigin = `http://127.0.0.1:${server.address().port}`;
  service = makeService({ origin: localOrigin });
  const post = (route, body) => fetch(`${localOrigin}/api/${route}`, { method: 'POST', headers: { origin: localOrigin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const page = await fetch(localOrigin);
    assert.equal(page.status, 200);
    assert((await page.text()).includes('id="registration"'));
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.equal((await post('register', input())).status, 202);
    assert.equal(await total(), 0);
    const inbox = await (await fetch(`${localOrigin}/mock-inbox`)).json();
    assert.equal(inbox.length, 1);
    const linkVisit = await fetch(inbox[0].url);
    assert.equal(linkVisit.status, 200);
    assert((await linkVisit.text()).includes('id="confirmation"'));
    assert.equal(await total(), 0);
    const response = await post('confirm', { token: tokenFrom(inbox[0]), confirm: true });
    assert.equal(response.status, 200); assert.match((await response.json()).publicReference, /^\d{12}$/);
    assert.equal(await total(), 1);
    assert.equal((await fetch(`${localOrigin}/fixture`)).status, 200);
    assert.equal((await fetch(`${localOrigin}/app.js`)).status, 200);
    assert.equal((await fetch(`${localOrigin}/demo.css`)).status, 200);
    assert.equal((await fetch(`${localOrigin}/api/confirm`)).status, 405);
    assert.equal((await fetch(`${localOrigin}/api/confirm`, { method: 'POST', headers: { origin: localOrigin, 'content-type': 'application/json' }, body: 'x'.repeat(5000) })).status, 413);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
test('migrations and SQL invariants survive full rollback and reapplication', async () => {
  for (const file of ['007_card_revocation_reason.down.sql', '006_email_abuse.down.sql', '005_email_delivery.down.sql', '004_installation.down.sql', '003_card_lifecycle.down.sql', '002_mock_delivery.down.sql', '001_register.down.sql', '001_register.up.sql', '002_mock_delivery.up.sql', '003_card_lifecycle.up.sql', '004_installation.up.sql', '005_email_delivery.up.sql', '006_email_abuse.up.sql', '007_card_revocation_reason.up.sql']) await query(await readFile(path.join(__dirname, '../migrations', file), 'utf8'));
  await query(await readFile(path.join(__dirname, 'schema.sql'), 'utf8').then(sql => sql.replace(/^\\set.*\n/m, '')));
  await seedFixtures(pool);
  await service.register(input()); await service.confirm(tokenFrom(messages()[0]));
  assert.equal(await total(), 1);
});
require('./lifecycle-cases.cjs')({ query, total, input, tokenFrom, messages, makeService,
  service: () => service, mail: () => mail, now: () => clock, setNow: value => { clock = value; },
  encryptionKey: () => encryptionKey, origin });
require('./resend-integration-cases.cjs')({ query, total, input, makeService,
  now: () => clock, setNow: value => { clock = value; }, origin });
