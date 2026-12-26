'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { IDBFactory } = require('fake-indexeddb');
const { PNG } = require('pngjs');
const { createDemoServer } = require('../demo.cjs');
const { createHandler } = require('../http.cjs');
const origin = 'http://localhost:3099';
const card = () => ({ name: 'Synthetic Offline Example', statement: 'I am a Scottish new radical.', publicReference: '000000000123', verificationUrl: `${origin}/verify#${'A'.repeat(43)}`, qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });

test('offline card survives a new storage context, contains display fields only, and can be removed', async () => {
  const { createCardStore } = await import('../pwa/store.mjs');
  const db = new IDBFactory(), first = createCardStore(db, origin);
  await first.save({ ...card(), email: 'do-not-store@example.test', sessionToken: 'secret-session', recoveryToken: 'secret-recovery' });
  const newContext = createCardStore(db, origin);
  assert.deepEqual(await newContext.load(), card());
  assert(!JSON.stringify(await newContext.load()).includes('secret'));
  await newContext.clear(); await newContext.setBlocked(true);
  assert.equal(await first.load(), null);
  assert.equal(await first.isBlocked(), true);
  await first.setBlocked(false); assert.equal(await newContext.isBlocked(), false);
});
test('device storage rejects cross-origin credentials, public-number coercion and malformed cards', async () => {
  const { createCardStore } = await import('../pwa/store.mjs');
  const store = createCardStore(new IDBFactory(), origin);
  for (const change of [{ verificationUrl: 'https://evil.test/verify#' + 'A'.repeat(43) }, { verificationUrl: `${origin}/verify?token=secret#${'A'.repeat(43)}` }, { name: '' }, { publicReference: 123456789012 }, { publicReference: '123' }, { statement: 'other' }]) await assert.rejects(store.save({ ...card(), ...change }));
  assert.equal(await store.load(), null);
});

async function workerHarness() {
  const handlers = new Map(), stores = new Map(), network = [], deleted = [];
  let online = true;
  const body = await readFile(path.join(__dirname, '../pwa/sw.js'), 'utf8');
  const fetch = async request => {
    if (!online) throw new Error('Synthetic offline');
    const url = typeof request === 'string' ? new URL(request, origin) : new URL(request.url);
    network.push({ path: url.pathname, credentials: request.credentials });
    const file = url.pathname === '/pwa/' ? 'index.html' : url.pathname.slice('/pwa/'.length);
    return new Response(await readFile(path.join(__dirname, '../pwa', file)), { status: 200 });
  };
  class LocalRequest extends Request { constructor(url, options) { super(new URL(url, origin), options); } }
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async key => { deleted.push(key); return stores.delete(key); },
    open: async key => {
      if (!stores.has(key)) stores.set(key, new Map());
      const store = stores.get(key);
      return {
        addAll: async requests => { for (const request of requests) store.set(new URL(request.url).pathname, await fetch(request)); },
        match: async key => store.get(key)?.clone(),
        put: async (key, response) => store.set(key, response)
      };
    }
  };
  const self = { location: { origin }, addEventListener: (type, fn) => handlers.set(type, fn), skipWaiting: async () => {}, clients: { claim: async () => {} } };
  vm.runInNewContext(body, { self, caches, fetch, Request: LocalRequest, URL });
  async function lifecycle(type) { let wait; handlers.get(type)({ waitUntil: promise => { wait = promise; } }); await wait; }
  async function request(route, extra = {}) {
    let result;
    handlers.get('fetch')({ request: { method: 'GET', url: new URL(route, origin).toString(), mode: 'cors', headers: new Headers(), ...extra }, respondWith: promise => { result = promise; } });
    return result ? await result : null;
  }
  return { lifecycle, request, network, stores, deleted, offline: () => { online = false; } };
}
test('worker preloads only static shell through the preview gate and serves a cold navigation offline', async () => {
  const worker = await workerHarness(); await worker.lifecycle('install');
  assert.equal(worker.network.length, 8);
  assert(worker.network.every(row => row.path.startsWith('/pwa/') && row.credentials === 'same-origin'));
  assert(!worker.network.some(row => /api|inbox|verify/.test(row.path)));
  worker.offline();
  for (const route of ['/pwa/', '/pwa/action']) {
    const response = await worker.request(route, { mode: 'navigate' });
    assert.equal(response.status, 200); assert((await response.text()).includes('My declaration card'));
  }
  const script = await worker.request('/pwa/app.mjs');
  assert((await script.text()).includes('createCardStore'));
  assert.equal(worker.network.length, 8); // no network dependency for cold shell
});
test('worker never intercepts APIs, verification, tokens, mock inbox, cross-origin or authenticated resources', async () => {
  const worker = await workerHarness(); await worker.lifecycle('install'); worker.offline();
  for (const route of ['/api/card', '/api/verify', '/api/redeem-action', '/mock-inbox', '/verify', '/confirm', '/pwa/?token=secret', 'https://other.test/pwa/']) assert.equal(await worker.request(route), null);
  assert.equal(await worker.request('/pwa/', { headers: new Headers({ Authorization: 'Bearer secret' }) }), null);
  assert.equal(await worker.request('/pwa/', { method: 'POST' }), null);
  assert.equal(worker.network.length, 8);
});
test('worker updates only remove its own older app caches', async () => {
  const worker = await workerHarness();
  worker.stores.set('prototype-card-shell-old', new Map());
  worker.stores.set('another-application-cache', new Map());
  await worker.lifecycle('install'); await worker.lifecycle('activate');
  assert.deepEqual(worker.deleted, ['prototype-card-shell-old']);
  assert(worker.stores.has('another-application-cache'));
});
test('PWA HTTP resources provide manifest, correctly sized PNG icons, scoped worker and verifier shell', async () => {
  const server = createDemoServer({ service: {}, mail: { messages: new Map() } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const local = `http://127.0.0.1:${server.address().port}`;
  try {
    const manifestResponse = await fetch(`${local}/pwa/manifest.webmanifest`);
    assert.equal(manifestResponse.headers.get('content-type'), 'application/manifest+json');
    const manifest = await manifestResponse.json();
    assert.equal(manifest.scope, '/pwa/'); assert.equal(manifest.start_url, '/pwa/');
    assert.equal(manifest.display, 'standalone'); assert(!manifest.start_url.includes('?'));
    for (const size of [180,192,512]) {
      const response = await fetch(`${local}/pwa/icon-${size}.png`);
      assert.equal(response.headers.get('content-type'), 'image/png');
      const png = PNG.sync.read(Buffer.from(await response.arrayBuffer()));
      assert.equal(png.width, size); assert.equal(png.height, size);
    }
    for (const route of ['/pwa/', '/pwa/action', '/pwa/sw.js', '/pwa/app.mjs', '/pwa/store.mjs', '/pwa/style.css', '/verify', '/verify.js']) {
      const response = await fetch(`${local}${route}`);
      assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    }
    const page = await (await fetch(`${local}/pwa/`)).text();
    assert(page.includes('type="module"')); assert(page.includes('apple-touch-icon'));
    assert(!page.includes('Synthetic Offline Example')); // personal data is not in the cached shell
    assert.equal((await fetch(`${local}/pwa/../package.json`)).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
test('HTTPS API uses Secure HttpOnly session cookie and projects private token out of JSON', async () => {
  const secret = 'A'.repeat(43), secureOrigin = 'https://test.example.test';
  const handler = createHandler({ origin: secureOrigin, enabled: true, service: { confirm: async () => ({ status: 'confirmed', publicReference: '000000000123', sessionToken: secret }) } });
  const response = await handler({ httpMethod: 'POST', path: '/api/confirm', headers: { origin: secureOrigin, 'content-type': 'application/json' }, body: JSON.stringify({ token: 'test', confirm: true }) });
  assert.match(response.headers['Set-Cookie'], /HttpOnly; SameSite=Strict; Max-Age=604800; Secure$/);
  assert(!response.body.includes(secret));
  assert.equal(response.headers['Cache-Control'], 'no-store');
});
