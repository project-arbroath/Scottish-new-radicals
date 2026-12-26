'use strict';
const { randomUUID } = require('node:crypto');
const QRCode = require('qrcode');
const c = require('./crypto.cjs');
const { InputError, TokenError, SessionError } = require('./errors.cjs');
const PURPOSES = new Set(['recovery', 'replacement', 'withdrawal']);
const isToken = token => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
const UNAVAILABLE = Object.freeze({ status: 'unavailable' });

function createLifecycle({ pool, transaction, encode, decode, stamp, lock, mail, ensureMail, origin, accepted, lookupEmail, testEmail, allowAddress, delivery, syntheticWithdrawalOutbox, syntheticThreeLayerTasks }) {
  async function audit(client, action) {
    await client.query("INSERT INTO declaration_private.audit_events VALUES ($1,$2,$3,'declarant','success')", [randomUUID(), stamp(), action]);
  }
  async function lockActive(client, id, ErrorType = TokenError) {
    const { rows: [lookup] } = await client.query('SELECT email_lookup FROM declaration_private.confidential_details WHERE declaration_id=$1', [id]);
    if (!lookup) throw new ErrorType('Unavailable.');
    // Same lock order as registration/confirmation: email, declaration, token.
    await lock(client, lookup.email_lookup);
    const { rows: [declaration] } = await client.query("SELECT * FROM declaration_private.declarations WHERE id=$1 AND status='active' FOR UPDATE", [id]);
    if (!declaration) throw new ErrorType('Unavailable.');
    return declaration;
  }
  async function issueCard(client, id, replace = false) {
    const existing = await client.query('SELECT 1 FROM declaration_private.card_material WHERE declaration_id=$1', [id]);
    if (existing.rowCount && !replace) return;
    const verificationToken = c.token();
    await client.query("UPDATE declaration_private.card_credentials SET revoked_at=$2, revocation_reason='replacement' WHERE declaration_id=$1 AND revoked_at IS NULL", [id, stamp()]);
    await client.query('INSERT INTO declaration_private.card_credentials (credential_digest, declaration_id, created_at, revoked_at) VALUES ($1,$2,$3,NULL)', [c.digest(verificationToken), id, stamp()]);
    await client.query(`INSERT INTO declaration_private.card_material VALUES ($1,$2)
      ON CONFLICT (declaration_id) DO UPDATE SET encrypted_material=EXCLUDED.encrypted_material`, [id, encode({ verificationToken }, `card:${id}`)]);
  }
  async function issueSession(client, id, { offline = false } = {}) {
    const sessionToken = c.token(), created = stamp();
    await client.query(`INSERT INTO declaration_private.card_sessions
      (session_digest,declaration_id,created_at,expires_at,revoked_at,offline_opt_in)
      VALUES ($1,$2,$3,$4,NULL,$5)`, [c.digest(sessionToken), id, created, new Date(+created + 7 * 86400000), offline]);
    return sessionToken;
  }
  async function authenticatedSession(client, sessionToken) {
    if (!isToken(sessionToken)) throw new SessionError('Sign in to retrieve your card.');
    const digest = c.digest(sessionToken);
    const { rows: [found] } = await client.query('SELECT declaration_id FROM declaration_private.card_sessions WHERE session_digest=$1', [digest]);
    if (!found) throw new SessionError('Sign in to retrieve your card.');
    const declaration = await lockActive(client, found.declaration_id, SessionError);
    const { rows: [session] } = await client.query('SELECT * FROM declaration_private.card_sessions WHERE session_digest=$1 AND revoked_at IS NULL AND expires_at>$2 FOR UPDATE', [digest, stamp()]);
    if (!session) throw new SessionError('Sign in to retrieve your card.');
    return { declaration, session };
  }
  async function prepareInstallation(sessionToken, { confirm } = {}) {
    if (confirm !== true) throw new InputError('Explicit consent to saving this card is required.');
    return transaction(async client => {
      const { declaration, session } = await authenticatedSession(client, sessionToken);
      const created = stamp(), token = c.token();
      await client.query('UPDATE declaration_private.card_sessions SET offline_opt_in=true WHERE session_digest=$1', [session.session_digest]);
      await client.query('UPDATE declaration_private.installation_transfers SET consumed_at=$2 WHERE source_session_digest=$1 AND consumed_at IS NULL', [session.session_digest, created]);
      await client.query('INSERT INTO declaration_private.installation_transfers VALUES ($1,$2,$3,$4,$5,NULL)', [c.digest(token), session.session_digest, declaration.id, created, new Date(+created + 15 * 60000)]);
      return { status: 'installation_ready', setupCode: `install.${token}`, expiresInSeconds: 900 };
    });
  }
  async function installationPreference(sessionToken) {
    return transaction(async client => {
      const { session } = await authenticatedSession(client, sessionToken);
      return { saveOnDevice: session.offline_opt_in };
    });
  }
  async function redeemInstallation({ token, confirm } = {}) {
    if (!isToken(token) || confirm !== true) throw new TokenError('Setup code unavailable or expired.');
    return transaction(async client => {
      const digest = c.digest(token);
      const { rows: [found] } = await client.query('SELECT * FROM declaration_private.installation_transfers WHERE token_digest=$1', [digest]);
      if (!found) throw new TokenError('Setup code unavailable or expired.');
      const declaration = await lockActive(client, found.declaration_id);
      const { rows: [source] } = await client.query('SELECT 1 FROM declaration_private.card_sessions WHERE session_digest=$1 AND declaration_id=$2 AND revoked_at IS NULL AND expires_at>$3 AND offline_opt_in=true FOR UPDATE', [found.source_session_digest, declaration.id, stamp()]);
      const { rows: [transfer] } = await client.query('SELECT * FROM declaration_private.installation_transfers WHERE token_digest=$1 FOR UPDATE', [digest]);
      if (!source || !transfer || transfer.consumed_at || new Date(transfer.expires_at) <= stamp()) throw new TokenError('Setup code unavailable or expired.');
      await client.query('UPDATE declaration_private.installation_transfers SET consumed_at=$2 WHERE token_digest=$1', [digest, stamp()]);
      return { status: 'card_ready', publicReference: declaration.public_reference, sessionToken: await issueSession(client, declaration.id, { offline: true }) };
    });
  }
  async function readCard(sessionToken) {
    if (!isToken(sessionToken)) throw new SessionError('Sign in to retrieve your card.');
    const data = await transaction(async client => {
      const { rows: [found] } = await client.query('SELECT declaration_id FROM declaration_private.card_sessions WHERE session_digest=$1', [c.digest(sessionToken)]);
      if (!found) throw new SessionError('Sign in to retrieve your card.');
      const declaration = await lockActive(client, found.declaration_id, SessionError);
      const { rowCount } = await client.query('SELECT 1 FROM declaration_private.card_sessions WHERE session_digest=$1 AND revoked_at IS NULL AND expires_at>$2', [c.digest(sessionToken), stamp()]);
      if (!rowCount) throw new SessionError('Sign in to retrieve your card.');
      const { rows: [details] } = await client.query('SELECT encrypted_details FROM declaration_private.confidential_details WHERE declaration_id=$1', [declaration.id]);
      // Upgrade existing synthetic confirmations without changing their reference.
      await issueCard(client, declaration.id);
      const { rows: [material] } = await client.query('SELECT encrypted_material FROM declaration_private.card_material WHERE declaration_id=$1', [declaration.id]);
      const { name } = decode(details.encrypted_details, declaration.id);
      const { verificationToken } = decode(material.encrypted_material, `card:${declaration.id}`);
      return { name, statement: 'I am a Scottish new radical.', publicReference: declaration.public_reference, verificationUrl: `${origin}/verify#${verificationToken}` };
    });
    const qrSvg = await QRCode.toString(data.verificationUrl, { type: 'svg', errorCorrectionLevel: 'M', margin: 4, width: 256 });
    return { ...data, qrSvg };
  }
  async function verify(credential) {
    if (!isToken(credential)) return { ...UNAVAILABLE };
    const { rows: [record] } = await pool.query(`SELECT d.status, d.public_reference, c.revoked_at, c.revocation_reason
      FROM declaration_private.card_credentials c JOIN declaration_private.declarations d ON d.id=c.declaration_id
      WHERE c.credential_digest=$1`, [c.digest(credential)]);
    if (record?.status === 'active' && !record.revoked_at) return { status: 'valid', publicReference: record.public_reference };
    return { ...UNAVAILABLE };
  }
  const dispatchAction = id => delivery.dispatch('lifecycle', id);
  async function requestForLookup(lookup, email, purpose) {
    const id = await transaction(async client => {
      await lock(client, lookup);
      const { rows: [details] } = await client.query('SELECT declaration_id FROM declaration_private.confidential_details WHERE email_lookup=$1', [lookup]);
      if (!details) return null;
      await lockActive(client, details.declaration_id);
      const { rows: [existing] } = await client.query(`SELECT t.*, o.request_id FROM declaration_private.action_tokens t
        JOIN declaration_private.lifecycle_outbox o USING (token_digest)
        WHERE declaration_id=$1 AND purpose=$2 AND consumed_at IS NULL FOR UPDATE OF t`, [details.declaration_id, purpose]);
      const created = stamp();
      if (existing && new Date(existing.expires_at) > created) return existing.request_id;
      if (existing) {
        await client.query('UPDATE declaration_private.action_tokens SET consumed_at=$2 WHERE token_digest=$1', [existing.token_digest, created]);
        await client.query("UPDATE declaration_private.lifecycle_outbox SET status='expired',encrypted_message=NULL WHERE request_id=$1", [existing.request_id]);
      }
      const token = c.token(), digest = c.digest(token), requestId = randomUUID();
      await client.query('INSERT INTO declaration_private.action_tokens VALUES ($1,$2,$3,$4,$5,NULL)', [digest, details.declaration_id, purpose, created, new Date(+created + 15 * 60000)]);
      await client.query('INSERT INTO declaration_private.lifecycle_outbox (request_id,token_digest,encrypted_message,transport_id) VALUES ($1,$2,$3,$4)', [requestId, digest, encode({ to: email, subject: 'Complete your request', text: 'Open the link and explicitly confirm the requested action. The code can also be entered inside your installed app.', url: `${origin}/pwa/action#${purpose}.${token}` }, `action-mail:${requestId}`), delivery.transportId]);
      return requestId;
    });
    // Per-address delivery results must not enumerate registered addresses.
    // Uniform acceptance already warns of delayed delivery; failures stay queued.
    if (id) await dispatchAction(id);
    return { ...accepted };
  }
  async function redeemAction({ token, purpose, confirm } = {}) {
    if (!isToken(token) || !PURPOSES.has(purpose) || confirm !== true) throw new TokenError('Link unavailable or expired.');
    return transaction(async client => {
      const tokenDigest = c.digest(token);
      const { rows: [found] } = await client.query('SELECT declaration_id FROM declaration_private.action_tokens WHERE token_digest=$1', [tokenDigest]);
      if (!found) throw new TokenError('Link unavailable or expired.');
      const declaration = await lockActive(client, found.declaration_id);
      const { rows: [action] } = await client.query('SELECT * FROM declaration_private.action_tokens WHERE token_digest=$1 FOR UPDATE', [tokenDigest]);
      if (!action || action.purpose !== purpose || action.consumed_at || new Date(action.expires_at) <= stamp()) throw new TokenError('Link unavailable or expired.');
      await client.query('UPDATE declaration_private.action_tokens SET consumed_at=$2 WHERE token_digest=$1', [tokenDigest, stamp()]);
      await client.query("UPDATE declaration_private.lifecycle_outbox SET status='expired',encrypted_message=NULL WHERE token_digest=$1 AND status='queued'", [tokenDigest]);
      if (purpose === 'withdrawal' || purpose === 'replacement') {
        await client.query('UPDATE declaration_private.card_sessions SET revoked_at=$2 WHERE declaration_id=$1 AND revoked_at IS NULL', [declaration.id, stamp()]);
        await client.query('UPDATE declaration_private.action_tokens SET consumed_at=$2 WHERE declaration_id=$1 AND consumed_at IS NULL', [declaration.id, stamp()]);
        await client.query(`UPDATE declaration_private.lifecycle_outbox o SET status='expired',encrypted_message=NULL
          FROM declaration_private.action_tokens t WHERE o.token_digest=t.token_digest AND t.declaration_id=$1 AND o.status='queued'`, [declaration.id]);
      }
      if (purpose === 'withdrawal') {
        if (syntheticWithdrawalOutbox) await client.query('INSERT INTO declaration_private.synthetic_withdrawal_outbox (event_id,declaration_id,created_at) VALUES ($1,$2,$3)', [randomUUID(), declaration.id, stamp()]);
        if (syntheticThreeLayerTasks) await client.query('INSERT INTO declaration_private.synthetic_withdrawal_tasks (event_id,public_reference,requested_at) VALUES ($1,$2,$3)', [randomUUID(), declaration.public_reference, stamp()]);
        await client.query('DELETE FROM declaration_private.pending_requests WHERE declaration_id=$1', [declaration.id]);
        // Referencing card credentials, sessions, actions, transfers and encrypted
        // lifecycle mail are removed by ON DELETE CASCADE in the same transaction.
        await client.query('DELETE FROM declaration_private.declarations WHERE id=$1', [declaration.id]);
        await audit(client, 'withdrawal');
        return { status: 'withdrawn' };
      }
      await issueCard(client, declaration.id, purpose === 'replacement');
      const sessionToken = await issueSession(client, declaration.id);
      await audit(client, purpose);
      return { status: 'card_ready', publicReference: declaration.public_reference, sessionToken };
    });
  }
  const retryActionMail = () => delivery.retry('lifecycle');
  async function logout(sessionToken) {
    if (isToken(sessionToken)) await pool.query('UPDATE declaration_private.card_sessions SET revoked_at=$2 WHERE session_digest=$1 AND revoked_at IS NULL', [c.digest(sessionToken), stamp()]);
    return { status: 'signed_out' };
  }
  return { issueCard, issueSession, readCard, verify, redeemAction, retryActionMail, logout, prepareInstallation, installationPreference, redeemInstallation,
    // This wrapper keeps the HMAC key private to createService.
    requestAction: async input => {
      if (!input || !PURPOSES.has(input.purpose)) throw new InputError('Choose recovery, replacement or withdrawal.');
      const email = testEmail(input.email);
      if (!await allowAddress(email, input.purpose)) return { ...accepted };
      await ensureMail();
      return requestForLookup(lookupEmail(email), email, input.purpose);
    }
  };
}
module.exports = { createLifecycle };
