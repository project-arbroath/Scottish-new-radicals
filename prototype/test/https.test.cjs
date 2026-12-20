'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { createDemoServer } = require('../demo.cjs');

test('local HTTPS mode serves installable assets and sets secure private-session cookies', async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'synthetic-pwa-tls-'));
  let server;
  try {
    // Ephemeral synthetic test certificate, never committed or OS-trusted.
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(temporary, 'key.pem'), '-out', path.join(temporary, 'cert.pem'), '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
    const tls = { key: await readFile(path.join(temporary, 'key.pem')), cert: await readFile(path.join(temporary, 'cert.pem')) };
    server = createDemoServer({ tls, service: { confirm: async () => ({ status: 'confirmed', publicReference: '000000000123', sessionToken: 'S'.repeat(43) }) }, mail: { messages: new Map() } });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `https://127.0.0.1:${server.address().port}`;
    const request = (pathname, body) => new Promise((resolve, reject) => {
      const req = https.request(`${origin}${pathname}`, { ca: tls.cert, method: body ? 'POST' : 'GET', headers: body ? { origin, 'content-type': 'application/json' } : {} }, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      });
      req.on('error', reject); req.end(body ? JSON.stringify(body) : undefined);
    });
    const manifest = await request('/pwa/manifest.webmanifest');
    assert.equal(manifest.status, 200); assert.equal(JSON.parse(manifest.body).display, 'standalone');
    const response = await request('/api/confirm', { token: 'test', confirm: true });
    assert.equal(response.status, 200); assert.match(response.headers['set-cookie'][0], /; Secure$/);
    assert(!response.body.includes('S'.repeat(43)));
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(temporary, { recursive: true, force: true });
  }
});
