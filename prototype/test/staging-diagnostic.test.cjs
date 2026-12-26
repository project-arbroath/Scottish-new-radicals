'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../http.cjs');

test('unexpected errors expose only allowlisted categories to the diagnostic', async () => {
  const codes = [];
  let code = '42501';
  const handler = createHandler({ origin: 'https://synthetic.example', enabled: true,
    onUnexpectedError: value => codes.push(value),
    service: { readCard: async () => { throw Object.assign(new Error('private detail'), { code }); } } });
  const event = { path: '/api/card', httpMethod: 'POST', headers: { origin: 'https://synthetic.example', 'content-type': 'application/json' }, body: '{}' };
  assert.equal((await handler(event)).statusCode, 503);
  code = 'private detail';
  assert.equal((await handler(event)).statusCode, 503);
  assert.deepEqual(codes, ['42501', 'other']);
});
