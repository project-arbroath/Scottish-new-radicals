'use strict';
// DOM emulation exercises the actual client module. It is not a mobile/browser
// installation test; those checks remain in the physical-device test guide.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { parseHTML } = require('linkedom');
const { IDBFactory } = require('fake-indexeddb');
const origin = 'https://synthetic.example.test';
const card = { name: 'Synthetic Offline Person', statement: 'I am a Scottish new radical.', publicReference: '000000000123', verificationUrl: `${origin}/verify#${'Q'.repeat(43)}`, qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' };
let sequence = 0;
async function waitFor(predicate) {
  for (let n = 0; n < 100; n++) {
    if (await predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  throw new Error('Client state did not settle');
}
async function page({ db = new IDBFactory(), online = true, fragment = '', respond, ready = Promise.resolve(), standalone = false } = {}) {
  const markup = await readFile(path.join(__dirname, '../pwa/index.html'), 'utf8');
  const { window } = parseHTML(markup), document = window.document;
  // Model the select.value setter supplied by real browsers.
  let selected = 'recovery';
  Object.defineProperty(document.getElementById('purpose'), 'value', { get: () => selected, set: value => { selected = value; } });
  const calls = [], replacements = [], timers = new Map(); let timerId = 0;
  const navigator = { onLine: online, standalone, serviceWorker: { ready, register: async () => ({}) } };
  const overrides = { window, document, navigator, indexedDB: db, isSecureContext: true, BroadcastChannel: undefined,
    setTimeout: (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; }, clearTimeout: id => timers.delete(id),
    location: { origin, hash: fragment ? `#${fragment}` : '', pathname: '/pwa/' },
    history: { replaceState: (...args) => replacements.push(args) },
    fetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : {};
      calls.push({ url, options, body });
      if (!navigator.onLine) throw new Error('Synthetic offline');
      const result = await respond?.(url, body);
      if (result instanceof Response) return result;
      const [status, value] = result || [401, { error: 'Sign in to retrieve your card.' }];
      return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    }
  };
  const previous = new Map(Object.keys(overrides).map(key => [key, Object.getOwnPropertyDescriptor(global, key)]));
  for (const [key, value] of Object.entries(overrides)) Object.defineProperty(global, key, { value, writable: true, configurable: true });
  const close = () => { for (const [key, descriptor] of previous) descriptor ? Object.defineProperty(global, key, descriptor) : delete global[key]; };
  try { await import(`${pathToFileURL(path.join(__dirname, '../pwa/app.mjs')).href}?client-test=${sequence++}`); }
  catch (error) { close(); throw error; }
  return { window, document, navigator, calls, replacements, close, db, timers,
    $: id => document.getElementById(id),
    click: id => document.getElementById(id).dispatchEvent(new window.Event('click')),
    submit: id => document.getElementById(id).dispatchEvent(new window.Event('submit', { cancelable: true }))
  };
}
test('expired preview sign-in gives a Netlify link without confusing an ordinary card session error', async () => {
  const expired = await page({ respond: async () => new Response('<html>Sign in</html>', { status: 401, headers: { 'content-type': 'text/html' } }) });
  try {
    assert(expired.$('empty-message').textContent.includes('sign in to Netlify'));
    assert.equal(expired.$('empty-preview-signin').hidden, false);
    assert.equal(expired.$('settings-preview-signin').hidden, false);
    assert.equal(expired.$('empty-preview-signin').querySelector('a').getAttribute('href'), '/');
  } finally { expired.close(); }
  const session = await page({ respond: async () => [401, { error: 'Sign in to retrieve your card.' }] });
  try {
    assert(session.$('empty-message').textContent.includes('Email recovery'));
    assert.equal(session.$('empty-preview-signin').hidden, true);
  } finally { session.close(); }
});
test('expired preview sign-in keeps an already saved card visible', async () => {
  const { createCardStore } = await import('../pwa/store.mjs');
  const db = new IDBFactory(), storage = createCardStore(db, origin); await storage.save(card);
  const client = await page({ db, respond: async () => new Response('Sign in', { status: 401 }) });
  try {
    assert.equal(client.$('card').hidden, false);
    assert(client.$('card-notice').textContent.includes('sign in to Netlify'));
    assert.equal(client.$('card-preview-signin').hidden, false);
    assert.deepEqual(await storage.load(), card);
  } finally { client.close(); }
});
test('client displays and saves a personalised card, then restores it in an offline cold context', async () => {
  const first = await page({ respond: async route => route === '/api/card' ? [200, card] : null });
  try {
    assert.equal(first.$('card-name').textContent, card.name);
    await waitFor(() => first.$('worker-status').textContent.includes('ready'));
    first.click('save'); await waitFor(() => first.$('saved').textContent.includes('Saved on this device'));
  } finally { first.close(); }
  const offline = await page({ db: first.db, online: false });
  try {
    assert.equal(offline.$('card').hidden, false);
    assert.equal(offline.$('settings-view').hidden, true);
    assert.equal(offline.$('card-notice').hidden, false);
    assert.equal(offline.$('card-reference').textContent, '0000 0000 0123');
    assert(offline.$('status').textContent.includes('Current validity cannot be checked'));
    assert(offline.$('qr').getAttribute('src').startsWith('data:image/svg+xml'));
    assert.equal(offline.calls.length, 0);
  } finally { offline.close(); }
});
test('client clears a remotely invalidated offline card on reconnection', async () => {
  const { createCardStore } = await import('../pwa/store.mjs');
  const db = new IDBFactory(), storage = createCardStore(db, origin); await storage.save(card);
  const client = await page({ db, online: false, respond: async route => route === '/api/verify' ? [200, { status: 'unavailable' }] : [401, { error: 'Sign in' }] });
  try {
    assert.equal(client.$('card').hidden, false);
    client.navigator.onLine = true; client.window.dispatchEvent(new client.window.Event('online'));
    await waitFor(() => client.$('status').textContent.includes('Saved card is unavailable'));
    assert.equal(client.$('card').hidden, true); assert.equal(await storage.load(), null);
    assert.equal(client.$('qr').getAttribute('src'), null);
  } finally { client.close(); }
});
test('installed-context recovery redeems typed code, clears token input and independently retrieves card', async () => {
  const token = 'R'.repeat(43); let access = false;
  const client = await page({ fragment: `recovery.${token}`, respond: async (route, body) => {
    if (route === '/api/redeem-action') { assert.equal(body.token, token); assert.equal(body.confirm, true); access = true; return [200, { status: 'card_ready', cardAccess: true }]; }
    if (route === '/api/card' && access) return [200, card];
    return [401, { error: 'Sign in' }];
  } });
  try {
    assert.equal(client.$('card').hidden, true);
    assert.equal(client.replacements.length, 1);
    assert.equal(client.$('code').value, token);
    client.$('action-consent').checked = true; client.submit('redeem-action');
    await waitFor(() => client.$('card').hidden === false && client.$('settings-view').hidden === true);
    assert.equal(client.$('card-name').textContent, card.name);
    assert.equal(client.$('code').value, '');
    const { createCardStore } = await import('../pwa/store.mjs');
    assert.equal(await createCardStore(client.db, origin).load(), null); // explicit Save still required
  } finally { client.close(); }
});
test('offline removal blocks automatic private card retrieval after next online reload', async () => {
  const { createCardStore } = await import('../pwa/store.mjs');
  const db = new IDBFactory(), storage = createCardStore(db, origin); await storage.save(card);
  const first = await page({ db, online: false });
  try { first.click('forget'); await waitFor(() => first.$('status').textContent.includes('Card removed from this device only.')); }
  finally { first.close(); }
  assert.equal(await storage.load(), null); assert.equal(await storage.isBlocked(), true);
  const next = await page({ db, respond: async route => route === '/api/card' ? [200, card] : [200, { status: 'signed_out' }] });
  try {
    assert.equal(next.$('card').hidden, true);
    assert(next.$('status').textContent.includes('does not withdraw your declaration'));
    assert(!next.calls.some(call => call.url === '/api/card'));
    assert(next.calls.some(call => call.url === '/api/logout'));
  } finally { next.close(); }
});
test('client withdrawal clears the card and shows only the withdrawal confirmation, including on reload', async () => {
  const { createCardStore } = await import('../pwa/store.mjs');
  const db = new IDBFactory(), storage = createCardStore(db, origin); await storage.save(card);
  const client = await page({ db, fragment: `withdrawal.${'W'.repeat(43)}`, respond: async route => route === '/api/redeem-action' ? [200, { status: 'withdrawn' }] : route === '/api/card' ? [200, card] : [200, {}] });
  try {
    assert.equal(client.$('purpose').value, 'withdrawal');
    client.$('action-consent').checked = true; client.submit('redeem-action');
    await waitFor(() => client.$('status').textContent.includes('Declaration withdrawn'));
    assert.equal(client.$('card').hidden, true); assert.equal(await storage.load(), null);
    assert.equal(client.$('withdrawn-view').hidden, false);
    assert.equal(client.$('withdrawn-title').textContent, 'Declaration withdrawn');
    assert(client.$('withdrawn-view').textContent.includes('Your declaration has been withdrawn.'));
    assert(client.$('withdrawn-view').textContent.includes('You are no longer recorded as a Scottish new radical.'));
    for (const id of ['toolbar', 'footer', 'settings-view', 'card-view']) assert.equal(client.$(id).hidden, true);
  } finally { client.close(); }
  assert.equal(await storage.getDisposition(), 'withdrawn');
  const reopened = await page({ db, online: false });
  try {
    assert(reopened.$('status').textContent.startsWith('Declaration withdrawn.'));
    assert.equal(reopened.$('withdrawn-view').hidden, false);
    for (const id of ['toolbar', 'footer', 'settings-view', 'card-view']) assert.equal(reopened.$(id).hidden, true);
    reopened.document.dispatchEvent(new reopened.window.Event('visibilitychange'));
    await waitFor(() => reopened.$('status').textContent.startsWith('Declaration withdrawn.'));
    assert(!reopened.$('status').textContent.includes('Recover below'));
  } finally { reopened.close(); }
});
test('withdrawal entry point selects an explicit verified withdrawal, without sending or deleting anything', async () => {
  const client = await page();
  try {
    client.click('withdraw-start');
    assert.equal(client.$('purpose').value, 'withdrawal');
    assert.equal(client.$('redeem').textContent, 'Withdraw my declaration');
    assert.equal(client.$('action-consent').checked, false);
    assert(client.$('withdraw-help').textContent.includes('erases live personal data'));
    assert(client.$('remove-help').textContent.includes('active declaration remains valid'));
    assert(!client.calls.some(call => ['/api/redeem-action', '/api/request-action', '/api/logout'].includes(call.url)));
  } finally { client.close(); }
});
test('completed server withdrawal stays explicit even if clearing device storage fails', async () => {
  const db = new IDBFactory();
  const client = await page({ db, fragment: `withdrawal.${'W'.repeat(43)}`, respond: async route => {
    if (route === '/api/redeem-action') { db.open = () => { throw new Error('Synthetic device storage failure'); }; return [200, { status: 'withdrawn' }]; }
    return [401, { error: 'Sign in' }];
  } });
  try {
    client.$('action-consent').checked = true; client.submit('redeem-action');
    await waitFor(() => client.$('status').textContent.startsWith('Declaration withdrawn.'));
    assert(client.$('saved').textContent.includes('device storage could not be cleared'));
    assert.equal(client.$('card').hidden, true);
  } finally { client.close(); }
});
test('server outage preserves the saved card with unknown-validity wording', async () => {
  const { createCardStore } = await import('../pwa/store.mjs');
  const db = new IDBFactory(), storage = createCardStore(db, origin); await storage.save(card);
  const client = await page({ db, respond: async () => [503, { error: 'Unavailable' }] });
  try {
    assert.equal(client.$('card').hidden, false);
    assert(client.$('status').textContent.includes('current validity is unknown'));
    assert.deepEqual(await storage.load(), card);
  } finally { client.close(); }
});
test('Save and setup sends explicit consent, keeps private setup code out of offline storage', async () => {
  const { createCardStore } = await import('../pwa/store.mjs');
  const setupCode = 'install.' + 'S'.repeat(43);
  const client = await page({ respond: async (route, body) => {
    if (route === '/api/card') return [200, card];
    if (route === '/api/prepare-installation') { assert.equal(body.confirm, true); return [200, { setupCode, expiresInSeconds: 900 }]; }
    return [200, { saveOnDevice: false }];
  } });
  try {
    await waitFor(() => client.$('save').disabled === false); client.click('save');
    await waitFor(() => client.$('setup-code').value === setupCode);
    const stored = await createCardStore(client.db, origin).load();
    assert.deepEqual(stored, card); assert(!JSON.stringify(stored).includes(setupCode));
    assert.equal(client.$('setup-transfer').hidden, false);
    assert(!client.calls.some(call => call.url === '/api/request-action'));
  } finally { client.close(); }
});
test('fresh installed context with copied cookie auto-saves after worker readiness, without recovery', async () => {
  let ready;
  const worker = new Promise(resolve => { ready = resolve; });
  const client = await page({ standalone: true, ready: worker, respond: async route => route === '/api/card' ? [200, card] : [200, { saveOnDevice: true }] });
  const { createCardStore } = await import('../pwa/store.mjs');
  const storage = createCardStore(client.db, origin);
  try {
    assert.equal(client.$('card').hidden, false);
    assert.equal(await storage.load(), null); // static shell not ready yet
    ready(); await waitFor(() => client.$('saved').textContent.includes('Saved on this device'));
    assert.deepEqual(await storage.load(), card);
    assert.equal(client.$('installation-instructions').hidden, true);
    assert(!client.calls.some(call => call.url === '/api/request-action'));
  } finally { client.close(); }
});
test('isolated installed context opens and saves with a setup code instead of email recovery', async () => {
  let access = false; const token = 'I'.repeat(43);
  const client = await page({ standalone: true, respond: async (route, body) => {
    if (route === '/api/redeem-installation') { assert.equal(body.token, token); assert.equal(body.confirm, true); access = true; return [200, { cardAccess: true }]; }
    if (route === '/api/card') return access ? [200, card] : [401, { error: 'Sign in' }];
    return [200, { saveOnDevice: true }];
  } });
  try {
    client.click('menu');
    client.$('installation-code').value = `install.${token}`; client.submit('open-installation');
    await waitFor(() => client.$('setup-status').textContent.includes('No recovery email was needed'));
    const { createCardStore } = await import('../pwa/store.mjs');
    assert.deepEqual(await createCardStore(client.db, origin).load(), card);
    assert.equal(client.$('installation-code').value, '');
    assert.equal(client.$('settings-view').hidden, true);
    assert(!client.calls.some(call => call.url === '/api/request-action'));
  } finally { client.close(); }
});
test('installed launch shows the card, discreet menu and website; management stays in settings', async () => {
  const { createCardStore } = await import('../pwa/store.mjs');
  const db = new IDBFactory(); await createCardStore(db, origin).save(card);
  const client = await page({ db, standalone: true, respond: async route => route === '/api/card' ? [200, card] : [200, {}] });
  try {
    assert.equal(client.$('card-view').hidden, false);
    assert.equal(client.$('settings-view').hidden, true);
    assert.equal(client.$('card').hidden, false);
    assert.equal(client.$('empty-card').hidden, true);
    assert.equal(client.$('card-notice').hidden, true);
    assert.equal(client.$('menu').getAttribute('aria-expanded'), 'false');
    const website = client.document.querySelector('.app-footer a');
    assert.equal(website.getAttribute('href'), 'https://scottish-new-radicals.netlify.app/');
    assert.equal(website.getAttribute('referrerpolicy'), 'no-referrer');
    for (const id of ['forget', 'withdraw-start', 'request-action', 'redeem-action', 'open-installation', 'save', 'refresh']) assert(client.$('settings-view').contains(client.$(id)));
    assert.equal(client.$('installation-instructions').hidden, true);
  } finally { client.close(); }
});
test('menu, back and Escape switch views without performing a card-management action', async () => {
  const client = await page({ standalone: true, respond: async route => route === '/api/card' ? [200, card] : [200, {}] });
  try {
    client.click('menu'); assert.equal(client.$('settings-view').hidden, false); assert.equal(client.$('card-view').hidden, true);
    assert.equal(client.$('menu').getAttribute('aria-expanded'), 'true');
    client.click('close-settings'); assert.equal(client.$('settings-view').hidden, true);
    client.click('menu');
    const escape = new client.window.Event('keydown'); escape.key = 'Escape'; client.window.dispatchEvent(escape);
    assert.equal(client.$('settings-view').hidden, true); assert.equal(client.$('card-view').hidden, false);
    assert(!client.calls.some(call => ['/api/logout', '/api/request-action', '/api/redeem-action', '/api/prepare-installation'].includes(call.url)));
  } finally { client.close(); }
});
test('saved card is rendered before the first network request completes', async () => {
  const { createCardStore } = await import('../pwa/store.mjs');
  const db = new IDBFactory(); await createCardStore(db, origin).save(card);
  let sawSavedCard = false;
  const client = await page({ db, standalone: true, respond: async route => {
    if (route === '/api/card') {
      assert.equal(global.document.getElementById('card').hidden, false);
      assert.equal(global.document.getElementById('card-name').textContent, card.name);
      assert.equal(global.document.getElementById('settings-view').hidden, true);
      assert.equal(global.document.getElementById('installation-instructions').hidden, true);
      sawSavedCard = true; return [503, { error: 'Unavailable' }];
    }
    return [503, { error: 'Unavailable' }];
  } });
  try { assert(sawSavedCard); assert.equal(client.$('card').hidden, false); }
  finally { client.close(); }
});
test('automatic status check clears a remotely invalidated card without opening settings or tapping refresh', async () => {
  let active = true;
  const { createCardStore } = await import('../pwa/store.mjs');
  const db = new IDBFactory(), storage = createCardStore(db, origin); await storage.save(card);
  const client = await page({ db, standalone: true, respond: async route => route === '/api/card' ? active ? [200, card] : [401, { error: 'Unavailable' }] : [200, { status: 'unavailable' }] });
  try {
    assert.equal(client.$('card').hidden, false);
    active = false;
    const periodic = [...client.timers.values()].find(timer => timer.delay === 30000); assert(periodic);
    periodic.fn(); await waitFor(() => client.$('empty-message').textContent.includes('Saved card is unavailable'));
    assert.equal(await storage.load(), null);
    assert.equal(client.$('empty-card').hidden, false);
    assert(client.$('empty-message').textContent.includes('Saved card is unavailable'));
    assert.equal(client.$('settings-view').hidden, true);
  } finally { client.close(); }
});
test('verified withdrawal link opens management deliberately; ordinary relaunch returns to the card', async () => {
  const client = await page({ fragment: `withdrawal.${'W'.repeat(43)}` });
  try {
    assert.equal(client.$('settings-view').hidden, false);
    assert.equal(client.$('purpose').value, 'withdrawal');
    assert.equal(client.$('action-consent').checked, false);
    assert(!client.calls.some(call => call.url === '/api/redeem-action'));
  } finally { client.close(); }
  const reopened = await page({ db: client.db });
  try { assert.equal(reopened.$('card-view').hidden, false); assert.equal(reopened.$('settings-view').hidden, true); }
  finally { reopened.close(); }
});
