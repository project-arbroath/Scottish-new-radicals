'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { parseHTML } = require('linkedom');
const valid = { status: 'valid', publicReference: '000000000123' };
const unavailable = { status: 'unavailable' };
async function settle(predicate) {
  for (let n = 0; n < 100; n++) { if (predicate()) return; await new Promise(resolve => setImmediate(resolve)); }
  throw new Error('Verification client did not settle');
}
async function verifier({ respond = async () => valid, token = 'A'.repeat(43) } = {}) {
  const html = await readFile(path.join(__dirname, '../demo/verify.html'), 'utf8');
  const source = await readFile(path.join(__dirname, '../demo/verify.js'), 'utf8');
  const { window } = parseHTML(html), document = window.document;
  const navigator = { onLine: true }, location = { hash: `#${token}`, pathname: '/verify' };
  const calls = [], timers = new Map(); let nextId = 0, hidden = false;
  Object.defineProperty(document, 'hidden', { get: () => hidden });
  const history = { replaceState: () => { location.hash = ''; } };
  const fetch = async (url, options) => {
    const call = { url, options, credential: JSON.parse(options.body).credential }; calls.push(call);
    const value = await respond(call, calls.length);
    return new Response(JSON.stringify(value), { status: 200 });
  };
  vm.runInNewContext(source, { document, window, navigator, location, history, fetch, AbortController,
    setTimeout: (fn, delay) => { const id = ++nextId; timers.set(id, { fn, delay }); return id; }, clearTimeout: id => timers.delete(id) });
  return { window, document, navigator, location, calls, timers, result: () => document.getElementById('result-title').textContent,
    hidden: value => { hidden = value; document.dispatchEvent(new window.Event('visibilitychange')); },
    event: (name, extra = {}) => { const event = new window.Event(name); Object.assign(event, extra); window.dispatchEvent(event); }
  };
}
test('restored verifier discards Active text and obtains unavailable after withdrawal, without caching', async () => {
  let active = true;
  const page = await verifier({ respond: async () => active ? valid : unavailable });
  await settle(() => page.result().startsWith('Active declaration'));
  assert.equal(page.document.getElementById('result').textContent, 'This Scottish new radicals declaration is valid.');
  assert.equal(page.document.getElementById('reference').textContent, 'Declaration number: 0000 0000 0123');
  assert.equal(page.location.hash, '');
  page.event('pagehide'); assert(!page.result().includes('Active declaration'));
  active = false; page.event('pageshow', { persisted: true });
  await settle(() => page.result().startsWith('Verification unavailable'));
  assert.equal(page.document.getElementById('result').textContent, 'This declaration could not be verified.');
  assert.equal(page.document.getElementById('reference').hidden, true);
  assert.equal(page.calls.length, 2);
  assert(page.calls.every(call => call.options.cache === 'no-store' && call.options.credentials === 'same-origin' && call.options.method === 'POST'));
});
test('hidden/offline verifier never presents old Active status; reconnect and foreground recheck', async () => {
  let reachable = true;
  const page = await verifier({ respond: async () => { if (!reachable) throw new Error('Offline'); return valid; } });
  await settle(() => page.result().startsWith('Active declaration'));
  page.hidden(true); assert(!page.result().includes('Active declaration'));
  page.hidden(false); await settle(() => page.result().startsWith('Active declaration'));
  reachable = false; page.navigator.onLine = false; page.event('offline');
  assert.equal(page.result(), 'Verification unavailable'); assert(!page.result().includes('Active declaration'));
  page.navigator.onLine = true; page.event('online');
  await settle(() => page.result() === 'Verification unavailable');
  assert.equal(page.document.getElementById('reference').textContent, '');
});
test('fresh QR hash, focus, periodic and manual checks all revalidate the current credential', async () => {
  const page = await verifier(); await settle(() => page.result().startsWith('Active declaration'));
  page.location.hash = '#' + 'B'.repeat(43); page.event('hashchange');
  await settle(() => page.calls.length === 2 && page.result().startsWith('Active declaration'));
  assert.equal(page.calls[1].credential, 'B'.repeat(43)); assert.equal(page.location.hash, '');
  page.event('focus'); await settle(() => page.calls.length === 3 && page.result().startsWith('Active declaration'));
  page.document.getElementById('refresh-verification').dispatchEvent(new page.window.Event('click'));
  await settle(() => page.calls.length === 4 && page.result().startsWith('Active declaration'));
  const periodic = [...page.timers.values()].find(timer => timer.delay === 30000); assert(periodic);
  periodic.fn(); await settle(() => page.calls.length === 5 && page.result().startsWith('Active declaration'));
});
test('a delayed pre-withdrawal result cannot overwrite a newer unavailable result', async () => {
  let finish;
  const page = await verifier({ respond: (_, n) => n === 1 ? new Promise(resolve => { finish = resolve; }) : unavailable });
  page.event('focus'); await settle(() => page.result().startsWith('Verification unavailable'));
  finish(valid); await new Promise(resolve => setImmediate(resolve));
  assert(page.result().startsWith('Verification unavailable'));
});

test('confirmed withdrawal has distinct wording and no declaration number', async () => {
  const page = await verifier({ respond: async () => ({ status: 'withdrawn' }) });
  await settle(() => page.result() === 'Declaration withdrawn');
  assert.equal(page.document.getElementById('result').textContent, 'This declaration is no longer valid.');
  assert.equal(page.document.getElementById('reference').hidden, true);
});
