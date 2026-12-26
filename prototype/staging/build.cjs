'use strict';
const { copyFile, mkdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { VERSION, DECLARATION, ALLOWLIST_CONSENT_VERSION, ALLOWLIST_CONSENT } = require('../fixtures.cjs');

async function build() {
  const base = path.resolve(__dirname, '..');
  const publish = path.join(base, 'staging-dist');
  await mkdir(path.join(publish, 'pwa'), { recursive: true });
  await Promise.all([
    ...['confirm.html', 'verify.html', 'verify.js', 'app.js', 'demo.css'].map(file =>
      copyFile(path.join(base, 'demo', file), path.join(publish, file))),
    ...['index.html', 'app.mjs', 'store.mjs', 'style.css', 'sw.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'].map(file =>
      copyFile(path.join(base, 'pwa', file), path.join(publish, 'pwa', file))),
    readFile(path.join(base, 'demo', 'index.html'), 'utf8').then(html =>
      writeFile(path.join(publish, 'index.html'), html.replace('LOCAL PROTOTYPE · SYNTHETIC DATA ONLY', 'PRIVATE STAGING · SYNTHETIC DATA ONLY'))),
    writeFile(path.join(publish, 'fixture'), JSON.stringify({
      version: VERSION, declaration: DECLARATION, consentVersion: ALLOWLIST_CONSENT_VERSION,
      consent: ALLOWLIST_CONSENT, mailMode: 'resend-test', routesToEnteredAddress: true,
    })),
  ]);
}
build().catch(() => { process.stderr.write('Could not build the staging static assets.\n'); process.exitCode = 1; });
