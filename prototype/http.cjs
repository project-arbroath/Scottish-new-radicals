'use strict';
const { InputError, DeliveryError, TokenError, SessionError, RateLimitError } = require('./errors.cjs');
const COOKIE = 'prototype_card_session';
const headers = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'"
});
// Netlify's supported Lambda-compatible CJS interface. Dependency injection makes
// the exact event/response adapter testable without connecting a deployed site.
function createHandler({ service, origin, enabled = false, onUnexpectedError = () => {}, beforeRequest = null }) {
  const secure = new URL(origin).protocol === 'https:';
  const cookie = (token, maxAge = 7 * 86400) => `${COOKIE}=${token}; Path=/api/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  return async event => {
    const reply = (statusCode, body, extra = {}) => ({ statusCode, headers: { ...headers, ...extra }, body: JSON.stringify(body) });
    if (!enabled) return reply(503, { error: 'Prototype disabled.' });
    if (beforeRequest) { try { await beforeRequest(); } catch { return reply(503, { error: 'Service unavailable; retry later.' }, { 'Retry-After': '60' }); } }
    if (event.httpMethod !== 'POST') return reply(405, { error: 'Use deliberate POST confirmation.' }, { Allow: 'POST' });
    const h = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    if (h.origin !== origin || (h['sec-fetch-site'] && !['same-origin', 'none'].includes(h['sec-fetch-site']))) return reply(403, { error: 'Request unavailable.' });
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type'] || '')) return reply(415, { error: 'JSON required.' });
    if (event.isBase64Encoded || typeof event.body !== 'string' || Buffer.byteLength(event.body) > 4096) return reply(413, { error: 'Request too large or unsupported.' });
    let input;
    try { input = JSON.parse(event.body); } catch { return reply(400, { error: 'Invalid request.' }); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return reply(400, { error: 'Invalid request.' });
    try {
      const sessionToken = (h.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
      const sessionReply = result => {
        const { sessionToken: issued, ...body } = result;
        const extra = issued ? { 'Set-Cookie': cookie(issued) } : result.status === 'withdrawn' ? { 'Set-Cookie': cookie('', 0) } : {};
        return reply(200, { ...body, cardAccess: Boolean(issued) }, extra);
      };
      if (event.path === '/api/register') return reply(202, await service.register(input, event.clientIP));
      if (event.path === '/api/confirm') {
        if (input.confirm !== true) return reply(400, { error: 'Explicit confirmation required.' });
        return sessionReply(await service.confirm(input.token, { issueSession: true }));
      }
      if (event.path === '/api/card') return reply(200, await service.readCard(sessionToken));
      if (event.path === '/api/verify') return reply(200, await service.verify(input.credential));
      if (event.path === '/api/request-action') return reply(202, await service.requestAction(input, event.clientIP));
      if (event.path === '/api/redeem-action') return sessionReply(await service.redeemAction(input));
      if (event.path === '/api/prepare-installation') return reply(200, await service.prepareInstallation(sessionToken, input));
      if (event.path === '/api/installation-preference') return reply(200, await service.installationPreference(sessionToken));
      if (event.path === '/api/redeem-installation') return sessionReply(await service.redeemInstallation(input));
      if (event.path === '/api/logout') {
        const result = await service.logout(sessionToken);
        return reply(200, result, { 'Set-Cookie': cookie('', 0) });
      }
      return reply(404, { error: 'Unavailable.' });
    } catch (error) {
      if (error instanceof RateLimitError) return reply(429, { error: 'Too many requests. Try again later.' }, { 'Retry-After': '900' });
      if (error instanceof InputError) return reply(400, { error: error.message });
      if (error instanceof TokenError) return reply(410, { error: 'Link unavailable or expired.' });
      if (error instanceof SessionError) return reply(401, { error: 'Sign in to retrieve your card.' });
      if (error instanceof DeliveryError) return reply(503, { error: error.message }, { 'Retry-After': '60' });
      // The optional diagnostic receives only an explicitly allowlisted error code.
      const safeCodes = new Set(['42P01', '42703', '42501', '23502', '23503', '23505', '23514', '28P01', '08006', '57P01', '53300', 'ECONNRESET', 'ETIMEDOUT']);
      onUnexpectedError(safeCodes.has(error?.code) ? error.code : 'other');
      return reply(503, { error: 'Service unavailable; retry later.' }, { 'Retry-After': '60' });
    }
  };
}
module.exports = { createHandler };
