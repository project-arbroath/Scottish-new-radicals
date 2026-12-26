'use strict';
const { randomUUID, timingSafeEqual } = require('node:crypto');
const c = require('./crypto.cjs');
const { InputError, DeliveryError, TokenError, SessionError } = require('./errors.cjs');
const { createLifecycle } = require('./lifecycle.cjs');
const { createEmailAbuse } = require('./email-abuse.cjs');
const { createOutbox } = require('./outbox.cjs');
const { VERSION } = require('./fixtures.cjs');

const ACCEPTED = Object.freeze({ status: 'check_email', message: 'If this request can proceed, check your email. Delivery may be delayed; retry if no message arrives.' });

function createService({ pool, mail, encryptionKey, lookupKey, keyVersion = 'synthetic-v1', origin,
  declarationVersion = VERSION, consentVersion = VERSION,
  syntheticOnly = false, enforceEmailAbuse = false, confirmationLifetimeMs = 30 * 60 * 1000, now = () => new Date(), makeReference = c.publicReference, syntheticNumberRegister = null, syntheticWithdrawalOutbox = false, syntheticThreeLayerTasks = false, syntheticRecoveryBlocked = false, validateTrialIdentity = null }) {
  if (syntheticOnly !== true) throw new Error('Synthetic-only opt-in required');
  if (syntheticThreeLayerTasks && (typeof syntheticNumberRegister?.reserve !== 'function' || typeof syntheticNumberRegister?.isComplete !== 'function')) throw new Error('Synthetic three-layer mode requires an independent number register');
  if (typeof syntheticRecoveryBlocked !== 'boolean') throw new Error('Synthetic recovery mode must be explicit');
  if (!Number.isSafeInteger(confirmationLifetimeMs) || confirmationLifetimeMs < 60000 || confirmationLifetimeMs > 30 * 60 * 1000) throw new Error('Invalid confirmation lifetime');
  if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32 || !Buffer.isBuffer(lookupKey) || lookupKey.length !== 32 || timingSafeEqual(encryptionKey, lookupKey)) throw new Error('Independent 32-byte keys required');
  const app = new URL(origin);
  if (!['http:', 'https:'].includes(app.protocol) || app.username || app.password || app.origin !== origin) throw new Error('Expected exact application origin');
  const stamp = () => new Date(now());
  const abuse = enforceEmailAbuse ? createEmailAbuse({ pool, stamp, lookupKey }) : null;
  const allowAddress = (email, purpose) => abuse?.allowAddress(email, purpose, mail.fixedRecipient) ?? true;
  const encode = (details, id) => c.encryptDetails(details, encryptionKey, keyVersion, id);
  const decode = (envelope, id) => c.decryptDetails(envelope, encryptionKey, id);
  // HMAC bytes supply a consistent transaction lock key without storing addresses.
  const lock = (client, lookup) => client.query('SELECT pg_advisory_xact_lock($1::bigint)', [lookup.readBigInt64BE(0).toString()]);
  async function transaction(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("SET LOCAL statement_timeout = '8s'");
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  async function ensureMail() {
    if (await delivery.isBlocked()) throw new DeliveryError('Confirmation delivery unavailable; retry later.');
    try { await mail.assertAvailable(); } catch (error) {
      await delivery.rememberThrottle(error);
      throw new DeliveryError('Confirmation delivery unavailable; retry later.');
    }
  }
  const delivery = createOutbox({ pool, transaction, decode, stamp, mail });
  function testEmail(input) {
    let email;
    try { email = c.normalizeEmail(input); } catch { throw new InputError('Check email.'); }
    const allowed = mail.acceptsTestAddress?.(email) ?? email.endsWith('@example.test');
    if (!allowed) throw new InputError(mail.routesToEnteredAddress ? 'Use an approved test inbox.' : 'Only synthetic @example.test addresses are accepted.');
    return email;
  }
  const lifecycle = createLifecycle({ pool, transaction, encode, decode, stamp, lock, mail, ensureMail, delivery,
    origin, testEmail, allowAddress, accepted: ACCEPTED, lookupEmail: email => c.emailLookup(email, lookupKey), syntheticWithdrawalOutbox, syntheticThreeLayerTasks });
  const dispatch = requestId => delivery.dispatch('confirmation', requestId);
  async function register(input, clientIP) {
    await abuse?.checkIP(clientIP);
    if (!input || typeof input.name !== 'string' || input.name.trim().length < 1 || input.name.trim().length > 120 || /[\p{Cc}\p{Cf}]/u.test(input.name) || input.affirmation !== true || input.consent !== true || input.declarationVersion !== declarationVersion || input.consentVersion !== consentVersion) throw new InputError('Check name, declaration affirmation, versions and explicit consent.');
    const email = testEmail(input.email);
    if (validateTrialIdentity && validateTrialIdentity({name:input.name.trim(),email}) !== true) throw new InputError('Use an approved synthetic test identity.');
    if (!await allowAddress(email, 'registration')) return { ...ACCEPTED };
    await ensureMail(); // uniform service outage response, even for existing records
    const lookup = c.emailLookup(email, lookupKey);
    const requestId = await transaction(async client => {
      await lock(client, lookup);
      const existing = await client.query('SELECT 1 FROM declaration_private.confidential_details WHERE email_lookup=$1', [lookup]);
      if (existing.rowCount) return null;
      const { rows: [pending] } = await client.query('SELECT id, expires_at, consumed_at FROM declaration_private.pending_requests WHERE email_lookup=$1 FOR UPDATE', [lookup]);
      const createdAt = stamp();
      if (pending && new Date(pending.expires_at) > createdAt) return pending.id;
      if (pending) await client.query('DELETE FROM declaration_private.pending_requests WHERE id=$1', [pending.id]);
      const id = randomUUID(), token = c.token(), expiresAt = new Date(+createdAt + confirmationLifetimeMs);
      await client.query(`INSERT INTO declaration_private.pending_requests
        (id,email_lookup,encrypted_details,confirmation_digest,declaration_version,consent_version,consented_at,created_at,expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8)`, [id, lookup, encode({ name: input.name.trim(), email }, id), c.digest(token), declarationVersion, consentVersion, createdAt, expiresAt]);
      await client.query('INSERT INTO declaration_private.email_outbox (request_id,encrypted_message,transport_id) VALUES ($1,$2,$3)', [id, encode({ to: email, subject: 'Confirm your request', text: 'Open the link and choose Confirm. Visiting the link alone does not confirm your request.', url: `${origin}/confirm#${token}` }, `mail:${id}`), delivery.transportId]);
      return id;
    });
    if (requestId && (await dispatch(requestId))?.failed) throw new DeliveryError('Confirmation delivery delayed; retry later.');
    return { ...ACCEPTED };
  }
  async function confirm(rawToken, { issueSession = false } = {}) {
    if (typeof rawToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) throw new TokenError('Link unavailable or expired.');
    return transaction(async client => {
      // Read then lock email before locking pending, consistent with register.
      const { rows: [found] } = await client.query('SELECT email_lookup FROM declaration_private.pending_requests WHERE confirmation_digest=$1', [c.digest(rawToken)]);
      if (!found) throw new TokenError('Link unavailable or expired.');
      await lock(client, found.email_lookup);
      const { rows: [pending] } = await client.query('SELECT * FROM declaration_private.pending_requests WHERE confirmation_digest=$1 FOR UPDATE', [c.digest(rawToken)]);
      const affirmedAt = stamp();
      if (!pending || new Date(pending.expires_at) <= affirmedAt) throw new TokenError('Link unavailable or expired.');
      if (pending.consumed_at) {
        const { rows: [result] } = await client.query("SELECT public_reference FROM declaration_private.declarations WHERE id=$1 AND status='active'", [pending.declaration_id]);
        if (!result) throw new TokenError('Link unavailable or expired.');
        // Idempotent receipt only. Never grant a session/card credential on replay.
        return { status: 'confirmed', publicReference: result.public_reference };
      }
      const trialDetails = validateTrialIdentity ? decode(pending.encrypted_details, pending.id) : null;
      if (validateTrialIdentity && validateTrialIdentity(trialDetails) !== true) throw new Error('Synthetic identity unavailable');
      const { rows: [duplicate] } = await client.query('SELECT declaration_id FROM declaration_private.confidential_details WHERE email_lookup=$1', [pending.email_lookup]);
      let declarationId = duplicate?.declaration_id;
      if (!declarationId) {
        const details = trialDetails || decode(pending.encrypted_details, pending.id);
        // Synthetic integration only. Remote readiness must be established by a
        // trusted provider implementation; an indeterminate result fails closed.
        if (syntheticNumberRegister && await syntheticNumberRegister.isComplete() !== true) throw new Error('Independent number register unavailable or incomplete');
        let reference;
        for (let attempt = 0; attempt < 10; attempt++) {
          const candidate = makeReference();
          if (typeof candidate !== 'string' || !/^\d{12}$/.test(candidate)) throw new Error('Invalid reference generator');
          if (syntheticNumberRegister) {
            const status = await syntheticNumberRegister.reserve(candidate);
            if (status === 'exists') continue;
            if (status !== 'reserved') throw new Error('Independent number reservation unavailable or uncertain');
          }
          const reserved = await client.query('INSERT INTO declaration_private.reference_reservations VALUES ($1) ON CONFLICT DO NOTHING RETURNING public_reference', [candidate]);
          if (reserved.rowCount) { reference = candidate; break; }
        }
        if (!reference) throw new Error('Reference allocation exhausted');
        declarationId = randomUUID();
        await client.query(`INSERT INTO declaration_private.declarations
          (id,public_reference,affirmed_at,verification_type,status,declaration_version,consent_version,consent_action,consented_at)
          VALUES ($1,$2,$3,'email','active',$4,$5,'explicit_checkbox_and_confirmation',$6)`, [declarationId, reference, affirmedAt, pending.declaration_version, pending.consent_version, pending.consented_at]);
        await client.query('INSERT INTO declaration_private.confidential_details VALUES ($1,$2,$3)', [declarationId, pending.email_lookup, encode(details, declarationId)]);
        await client.query("INSERT INTO declaration_private.audit_events VALUES ($1,$2,'confirmation','declarant','success')", [randomUUID(), affirmedAt]);
      }
      await client.query('UPDATE declaration_private.pending_requests SET consumed_at=$2,declaration_id=$3 WHERE id=$1', [pending.id, affirmedAt, declarationId]);
      const { rows: [result] } = await client.query("SELECT public_reference FROM declaration_private.declarations WHERE id=$1 AND status='active'", [declarationId]);
      if (!result) throw new TokenError('Link unavailable or expired.');
      await lifecycle.issueCard(client, declarationId);
      const receipt = { status: 'confirmed', publicReference: result.public_reference };
      if (issueSession) receipt.sessionToken = await lifecycle.issueSession(client, declarationId);
      return receipt;
    });
  }
  async function retryQueued() {
    await abuse?.purge();
    const confirmation = await delivery.retry('confirmation');
    const actions = await delivery.retry('lifecycle');
    await delivery.refreshDelivery('confirmation'); await delivery.refreshDelivery('lifecycle');
    return { processed: confirmation.processed + actions.processed, failed: confirmation.failed + actions.failed };
  }
  const service = { register, confirm, retryQueued, readCard: lifecycle.readCard, verify: lifecycle.verify,
    requestAction: async (input, clientIP) => {
      await abuse?.checkIP(clientIP);
      return lifecycle.requestAction(input);
    }, redeemAction: lifecycle.redeemAction, logout: lifecycle.logout,
    prepareInstallation: lifecycle.prepareInstallation, installationPreference: lifecycle.installationPreference, redeemInstallation: lifecycle.redeemInstallation };
  if (syntheticRecoveryBlocked === true) {
    // Explicit synthetic restore mode: no API can run until an independently
    // verified release mechanism exists. This flag is not a production gate.
    return Object.fromEntries(Object.keys(service).map(name => [name, async () => { throw new Error('Synthetic recovery remains blocked'); }]));
  }
  // Synthetic restore script creates this sentinel before loading a backup.
  // No in-app release mechanism exists; missing access to the DB fails closed.
  // This is not a production gate and cannot prevent manual sentinel removal.
  return Object.fromEntries(Object.entries(service).map(([name, operation]) => [name, async (...args) => {
    const result = await pool.query("SELECT to_regclass('public.snr_synthetic_recovery_guard') AS guard");
    if (result.rows.length !== 1 || result.rows[0].guard !== null) throw new Error('Synthetic recovery remains blocked');
    return operation(...args);
  }]));
}
module.exports = { createService, InputError, DeliveryError, TokenError, SessionError, ACCEPTED };
