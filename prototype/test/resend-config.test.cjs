'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readPrivate } = require('../scripts/resend-local.cjs');
test('private configuration refuses permissive/symlink files and loads only whitelisted strings', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'resend-config-'));
  try {
    const file = path.join(folder, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ RESEND_API_KEY: 'fake-key', OTHER: 'never-load', NUMBER: 123 }), { mode: 0o600 });
    assert.deepEqual(readPrivate(file, ['RESEND_API_KEY','NUMBER']), { RESEND_API_KEY: 'fake-key' });
    fs.chmodSync(file, 0o644);
    assert.throws(() => readPrivate(file, ['RESEND_API_KEY']), /private_configuration/);
    fs.chmodSync(file, 0o600);
    const link = path.join(folder, 'link.json'); fs.symlinkSync(file, link);
    assert.throws(() => readPrivate(link, ['RESEND_API_KEY']), /private_configuration/);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
