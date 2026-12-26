'use strict';
const http = require('node:http');
const https = require('node:https');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const { createLocalSyntheticIntegration } = require('./local-synthetic-integration.cjs');
const { createHandler } = require('./http.cjs');
const { createMail } = require('./resend-mail.cjs');
const { seedFixtures, VERSION, DECLARATION, CONSENT, ALLOWLIST_CONSENT_VERSION, ALLOWLIST_CONSENT } = require('./fixtures.cjs');
const pageHeaders = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; worker-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
};
function createDemoServer({ service, mail, origin, tls }) {
  const listener = async (req, res) => {
    const actualOrigin = origin || `${tls ? 'https' : 'http'}://127.0.0.1:${server.address().port}`;
    const handler = createHandler({ service, origin: actualOrigin, enabled: true });
    const send = (code, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(code, { ...pageHeaders, 'Content-Type': type });
      res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    // Do not permit DNS-rebinding hosts or an origin chosen by the request.
    if (req.headers.host !== new URL(actualOrigin).host) return send(403, { error: 'Local host required.' });
    const route = new URL(req.url, actualOrigin).pathname;
    if (req.method === 'GET') {
      if (route === '/pwa') { res.writeHead(308, { ...pageHeaders, Location: '/pwa/' }); return res.end(); }
      if (route === '/mock-inbox') return mail.messages instanceof Map ? send(200, [...mail.messages.values()]) : send(404, { error: 'Mock inbox is disabled.' });
      if (route === '/fixture') return send(200, {
        version: VERSION, declaration: DECLARATION,
        consentVersion: mail.routesToEnteredAddress ? ALLOWLIST_CONSENT_VERSION : VERSION,
        consent: mail.routesToEnteredAddress ? ALLOWLIST_CONSENT : CONSENT,
        mailMode: mail.mode || 'mock', routesToEnteredAddress: mail.routesToEnteredAddress === true,
      });
      const files = {
        '/declaration': ['demo', 'index.html'], '/confirm': ['demo', 'confirm.html'], '/app.js': ['demo', 'app.js'], '/demo.css': ['demo', 'demo.css'],
        '/verify': ['demo', 'verify.html'], '/verify.js': ['demo', 'verify.js'],
        '/pwa/': ['pwa', 'index.html'], '/pwa/action': ['pwa', 'index.html'], '/pwa/app.mjs': ['pwa', 'app.mjs'],
        '/pwa/store.mjs': ['pwa', 'store.mjs'], '/pwa/style.css': ['pwa', 'style.css'], '/pwa/sw.js': ['pwa', 'sw.js'],
        '/pwa/manifest.webmanifest': ['pwa', 'manifest.webmanifest'], '/pwa/icon-192.png': ['pwa', 'icon-192.png'],
        '/pwa/icon-512.png': ['pwa', 'icon-512.png'], '/pwa/icon-180.png': ['pwa', 'icon-180.png']
      };
      // Serve the built website on this same local origin as the synthetic API.
      // Resolve paths beneath the generated site only; never serve arbitrary files.
      if (!files[route]) {
        const siteRoot = path.resolve(__dirname, '..', '_site');
        const requested = route === '/' ? 'index.html' : route.slice(1);
        const candidate = path.resolve(siteRoot, requested.endsWith('/') ? requested + 'index.html' : requested);
        if (candidate.startsWith(siteRoot + path.sep)) {
          try {
            const data = await readFile(candidate);
            const type = candidate.endsWith('.css') ? 'text/css; charset=utf-8' : candidate.endsWith('.js') ? 'text/javascript; charset=utf-8' : candidate.endsWith('.svg') ? 'image/svg+xml' : candidate.endsWith('.png') ? 'image/png' : candidate.endsWith('.woff2') ? 'font/woff2' : 'text/html; charset=utf-8';
            return send(200, data, type);
          } catch { /* Fall through to 404. */ }
        }
      }
      const file = files[route];
      if (file) {
        try {
          const data = await readFile(path.join(__dirname, ...file));
          const name = file[1];
          const type = /\.m?js$/.test(name) ? 'text/javascript; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : name.endsWith('.png') ? 'image/png' : name.endsWith('.webmanifest') ? 'application/manifest+json' : 'text/html; charset=utf-8';
          return send(200, data, type);
        } catch { return send(503, { error: 'Local demo unavailable.' }); }
      }
    }
    if (['/api/register', '/api/confirm', '/api/card', '/api/verify', '/api/request-action', '/api/redeem-action', '/api/logout', '/api/prepare-installation', '/api/installation-preference', '/api/redeem-installation'].includes(route)) {
      const chunks = []; let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) return send(413, { error: 'Request too large.' });
        chunks.push(chunk);
      }
      const response = await handler({ httpMethod: req.method, path: route, clientIP: req.socket.remoteAddress, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(response.statusCode, response.headers); return res.end(response.body);
    }
    send(404, { error: 'Unavailable.' });
  };
  const server = tls ? https.createServer(tls, listener) : http.createServer(listener);
  return server;
}
async function main() {
  if (process.env.PROTOTYPE_SYNTHETIC_ONLY !== 'true' || process.env.CONTEXT || process.env.AWS_LAMBDA_FUNCTION_NAME) throw new Error('Demo requires local synthetic-only execution.');
  const databaseUrl = new URL(process.env.PROTOTYPE_DATABASE_URL);
  if (databaseUrl.pathname !== '/declaration_demo_synthetic' || !/^\/private\/tmp\/snr-(?:website|mobile)-preview-[A-Za-z0-9]+\/socket$/.test(databaseUrl.searchParams.get('host') || '')) throw new Error('Demo requires a dedicated local declaration_demo_synthetic database.');
  function key(name) {
    const value = process.env[name];
    if (!/^[0-9a-f]{64}$/i.test(value || '')) throw new Error(`Set ${name} to a private 32-byte hex key.`);
    return Buffer.from(value, 'hex');
  }
  const pool = new Pool({ connectionString: databaseUrl.toString(), max: 5 });
  await seedFixtures(pool);
  const origin = process.env.PROTOTYPE_APP_ORIGIN || 'http://127.0.0.1:3099';
  if (process.env.MAIL_PROVIDER && process.env.MAIL_PROVIDER !== 'mock') throw new Error('Integrated local preview requires mock mail.');
  const mail = createMail({ ...process.env, MAIL_PROVIDER: 'mock' });
  await mail.assertAvailable();
  const app = new URL(origin);
  const lanTest = process.env.PROTOTYPE_LAN_TEST === 'true';
  if (app.origin !== origin || !['http:', 'https:'].includes(app.protocol) || app.username || app.password || (lanTest && app.protocol !== 'https:') || (!lanTest && !['127.0.0.1', 'localhost'].includes(app.hostname))) throw new Error('LAN testing requires explicit opt-in and HTTPS.');
  const tls = app.protocol === 'https:' ? { cert: await readFile(process.env.PROTOTYPE_TLS_CERT_FILE), key: await readFile(process.env.PROTOTYPE_TLS_KEY_FILE) } : undefined;
  const local = await createLocalSyntheticIntegration({ pool, mail, origin, encryptionKey: key('DETAILS_ENCRYPTION_KEY'), lookupKey: key('EMAIL_LOOKUP_HMAC_KEY') });
  const service = local.service;
  const server = createDemoServer({ service, mail, origin, tls });
  // LAN access is opt-in, HTTPS-only and for synthetic device tests. No deployment.
  server.listen(Number(app.port) || (tls ? 443 : 80), lanTest ? '0.0.0.0' : '127.0.0.1', () => process.stdout.write(`Synthetic-only demo: ${origin}\n`));
  let retryRunning = false;
  const retry = setInterval(async () => { if (retryRunning) return; retryRunning = true; try { await service.retryQueued(); await local.processor.processOne(); } catch { process.stderr.write('Local synthetic retry unavailable.\n'); } finally { retryRunning = false; } }, 10000);
  retry.unref();
  const stop = () => { local.close(); clearInterval(retry); server.close(async () => { await pool.end(); }); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
if (require.main === module) main().catch(() => { process.stderr.write('Demo unavailable. Check local database, migrations, synthetic opt-in and private key configuration.\n'); process.exitCode = 1; });
module.exports = { createDemoServer };
