'use strict';
const { normalizeEmail } = require('./crypto.cjs');
const { MailFailure } = require('./mail-errors.cjs');
const API = 'https://api.resend.com';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SIMULATOR = /^(delivered|bounced|complained|suppressed)(?:\+[A-Za-z0-9_-]+)?@resend\.dev$/;
const EVENTS = { sent: 'accepted', queued: 'accepted', delivered: 'delivered', bounced: 'bounced', complained: 'complained', suppressed: 'suppressed', failed: 'failed', delivery_delayed: 'delayed' };
function retryDelay(headers, now) {
  const value = headers.get('retry-after');
  if (!value) return 0;
  const delay = /^\d+(?:\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(delay) ? Math.max(0, Math.min(32 * 86400000, delay)) : 0;
}
class ResendTestMail {
  #key; #fetch; #from; #replyTo; #recipient; #allowed; #controller; #domainId; #origin; #now; #last = 0; #blockedUntil = 0; #blockedCode; #interval; #chain = Promise.resolve();
  constructor({ apiKey, from, replyTo, testRecipient = 'delivered@resend.dev', allowedRecipients, domainId, transportId,
    origin, syntheticOnly = false, allowTestInbox = false, controllerTestRecipient, fetchImpl = fetch, now = Date.now, requestIntervalMs = 600 }) {
    if (!syntheticOnly || typeof apiKey !== 'string' || !/^re_[A-Za-z0-9_-]{8,}$/.test(apiKey) || !UUID.test(domainId) || !UUID.test(transportId)) throw new MailFailure('permanent', 'configuration');
    try {
      this.#from = normalizeEmail(from);
      this.#replyTo = replyTo === undefined ? undefined : normalizeEmail(replyTo);
      this.#recipient = normalizeEmail(testRecipient);
      this.#controller = controllerTestRecipient === undefined ? undefined : normalizeEmail(controllerTestRecipient);
      if (allowedRecipients !== undefined) {
        const addresses = allowedRecipients.split(',').map(normalizeEmail);
        if (addresses.length > 5 || addresses.some(address => /\.(test|invalid|localhost|example)$|@resend\.dev$/.test(address))) throw new Error('Invalid test inbox');
        this.#allowed = new Set(addresses);
      }
    } catch { throw new MailFailure('permanent', 'configuration'); }
    if (!this.#allowed && !SIMULATOR.test(this.#recipient) && allowTestInbox !== true) throw new MailFailure('permanent', 'recipient_not_allowed');
    if (this.#controller && !(this.#allowed?.has(this.#controller) || (!this.#allowed && this.#controller === this.#recipient && (SIMULATOR.test(this.#recipient) || allowTestInbox === true)))) throw new MailFailure('permanent', 'recipient_not_allowed');
    const app = new URL(origin);
    if (!['http:', 'https:'].includes(app.protocol) || app.origin !== origin || app.username || app.password) throw new MailFailure('permanent', 'configuration');
    this.#key = apiKey; this.#domainId = domainId; this.#origin = origin;
    this.#fetch = fetchImpl; this.#now = now; this.#interval = requestIntervalMs;
    this.cooldownScope = `resend-domain:${domainId}`;
    this.mode = 'resend-test'; this.transportId = `resend-test:${transportId}`;
  }
  get fixedRecipient() { return this.#allowed ? undefined : this.#recipient; }
  get routesToEnteredAddress() { return this.#allowed !== undefined; }
  acceptsTestAddress(email) {
    return this.#allowed ? this.#allowed.has(email) : email.endsWith('@example.test');
  }
  async #request(path, options = {}) {
    // Serialise this adapter's calls; provider 429 remains authoritative across processes.
    let release;
    const before = this.#chain; this.#chain = new Promise(resolve => { release = resolve; });
    await before;
    try {
      if (this.#now() < this.#blockedUntil) throw new MailFailure('transient', this.#blockedCode, this.#blockedUntil - this.#now());
      const delay = Math.max(0, this.#last + this.#interval - this.#now());
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      this.#last = this.#now();
      let response;
      try {
        response = await this.#fetch(API + path, { ...options, headers: { Authorization: `Bearer ${this.#key}`, 'Content-Type': 'application/json', ...options.headers }, signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(4000)]) : AbortSignal.timeout(4000), redirect: 'error' });
      } catch { throw new MailFailure('transient', 'network'); }
      let data;
      try { data = await response.json(); } catch {
        if (response.status !== 429) throw new MailFailure('transient', 'provider_response');
      }
      if (!response.ok) {
        const name = data?.name;
        const retryAfter = retryDelay(response.headers, this.#now());
        if (response.status === 429) {
          const quota = name === 'daily_quota_exceeded' || name === 'monthly_quota_exceeded';
          const midnight = new Date(this.#now());
          midnight.setUTCHours(24, 0, 0, 0);
          const fallback = name === 'daily_quota_exceeded' ? +midnight - this.#now()
            : name === 'monthly_quota_exceeded' ? 86400000 : 2000;
          const wait = Math.max(retryAfter, fallback, 2000);
          this.#blockedUntil = this.#now() + wait;
          this.#blockedCode = quota ? 'quota' : 'rate_limited';
          throw new MailFailure('transient', this.#blockedCode, wait);
        }
        if (response.status >= 500 || response.status === 408 || (response.status === 409 && name === 'concurrent_idempotent_requests')) throw new MailFailure('transient', 'provider_unavailable', retryAfter);
        throw new MailFailure('permanent', response.status === 401 || response.status === 403 ? 'provider_auth' : response.status === 409 ? 'idempotency_conflict' : 'provider_rejected');
      }
      return data;
    } finally { release(); }
  }
  async assertAvailable(signal) {
    const domain = await this.#request(`/domains/${this.#domainId}`, { signal });
    if (domain.id !== this.#domainId || domain.name !== this.#from.split('@')[1] || domain.status !== 'verified' || domain.open_tracking !== false || domain.click_tracking !== false || domain.capabilities?.sending === 'disabled') throw new MailFailure('permanent', 'tracking_or_domain');
  }
  async send(message, idempotencyKey) {
    let identity;
    try { identity = normalizeEmail(message?.to); } catch { throw new MailFailure('permanent', 'synthetic_only'); }
    if (!this.acceptsTestAddress(identity) || !UUID.test(idempotencyKey)) throw new MailFailure('permanent', 'synthetic_only');
    let url;
    try { url = new URL(message.url); } catch { throw new MailFailure('permanent', 'message_invalid'); }
    const signup = url.pathname === '/confirm' && /^#[A-Za-z0-9_-]{43}$/.test(url.hash);
    const action = url.pathname === '/pwa/action' && /^#(recovery|replacement|withdrawal)\.[A-Za-z0-9_-]{43}$/.test(url.hash);
    if (url.origin !== this.#origin || url.search || (!signup && !action)) throw new MailFailure('permanent', 'message_invalid');
    await this.assertAvailable(); // fail closed immediately before each POST, never rely on a toggle/attestation
    const text = `This is a synthetic test request.\n\nOpen this link and explicitly confirm the requested action:\n${url.href}\n\nCode for the test app: ${url.hash.slice(1)}\n\nThis link expires after ${signup ? '30' : '15'} minutes. Visiting it alone does not complete the request. If you did not request this test, ignore this email.`;
    // Whitelisted fields only: never forward names, synthetic address, card number,
    // arbitrary message bodies, HTML, images, tags, contacts or tracking parameters.
    const data = await this.#request('/emails', { method: 'POST', headers: { 'Idempotency-Key': `declaration-test/${idempotencyKey}` }, body: JSON.stringify({ from: this.#from, to: [this.#allowed ? identity : this.#recipient], reply_to: this.#replyTo, subject: '[TEST] Confirm your request', text }) });
    if (!UUID.test(data.id)) throw new MailFailure('transient', 'provider_response');
    return { accepted: true, messageId: data.id };
  }
  async deliveryStatus(id) {
    if (!UUID.test(id)) throw new MailFailure('permanent', 'message_invalid');
    const data = await this.#request(`/emails/${id}`);
    // Ignore message contents and open/click events. Only delivery outcomes persist.
    return EVENTS[data.last_event] || 'unknown';
  }
  async sendSyntheticControllerNotification({ publicReference, requestedAt, outcome, idempotencyKey, signal }) {
    const when = new Date(requestedAt);
    if (!this.#controller || typeof publicReference !== 'string' || !/^\d{12}$/.test(publicReference) || !Number.isFinite(+when) || outcome !== 'live_deleted' || !UUID.test(idempotencyKey)) throw new MailFailure('permanent', 'message_invalid');
    await this.assertAvailable(signal);
    const text = `Synthetic test withdrawal\nDeclaration number: ${publicReference}\nRequest time: ${when.toISOString()}\nLive deletion: completed`;
    const data = await this.#request('/emails', { method:'POST', signal, headers:{'Idempotency-Key':`synthetic-controller/${idempotencyKey}`}, body:JSON.stringify({from:this.#from,to:[this.#controller],reply_to:this.#replyTo,subject:'[TEST] Withdrawal notification',text}) });
    if (!UUID.test(data.id)) throw new MailFailure('transient', 'provider_response');
    return {accepted:true,messageId:data.id};
  }
}
function createMail(env = process.env, options = {}) {
  const provider = env.MAIL_PROVIDER || 'mock';
  if (provider === 'mock') { const { MockMail } = require('./mock-mail.cjs'); return new MockMail(); }
  if (provider !== 'resend-test' || env.PROTOTYPE_SYNTHETIC_ONLY !== 'true') throw new MailFailure('permanent', 'configuration');
  return new ResendTestMail({ ...options, apiKey: env.RESEND_API_KEY, from: env.RESEND_FROM, replyTo: env.RESEND_REPLY_TO,
    allowedRecipients: env.RESEND_TEST_ALLOWLIST, testRecipient: env.RESEND_TEST_TO || 'delivered@resend.dev', domainId: env.RESEND_DOMAIN_ID,
    transportId: env.RESEND_TRANSPORT_ID, origin: env.PROTOTYPE_APP_ORIGIN || 'http://127.0.0.1:3099',
    syntheticOnly: true, allowTestInbox: env.RESEND_ALLOW_TEST_INBOX === 'true', controllerTestRecipient: env.SYNTHETIC_CONTROLLER_TEST_TO });
}
module.exports = { ResendTestMail, createMail, retryDelay };
