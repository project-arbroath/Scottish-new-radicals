'use strict';
// Capture in memory, then remove from the address bar/history. No storage or GET.
const confirmationToken = location.hash.slice(1);
if (location.hash) history.replaceState(null, '', location.pathname);
const status = document.getElementById('status');
async function post(route, body) {
  let response;
  try { response = await fetch(`/api/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', credentials: 'same-origin', referrerPolicy: 'no-referrer' }); }
  catch { throw new Error('The local test service is unavailable. Check that the preview is running, then try again.'); }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request unavailable.');
  return result;
}
const registration = document.getElementById('registration');
if (registration) {
  let version, consentVersion, mock = true;
  fetch('/fixture', { cache: 'no-store' }).then(r => r.json()).then(fixture => {
    version = fixture.version;
    consentVersion = fixture.consentVersion;
    mock = fixture.mailMode !== 'resend-test';
    document.getElementById('mock-inbox').hidden = !mock;
    document.getElementById('mail-notice').textContent = mock ? 'Mock mode: no real email is sent.' : 'Resend test mode: check the configured test inbox. Declaration addresses remain synthetic.';
    if (fixture.routesToEnteredAddress) {
      document.getElementById('test-identity').textContent = 'Use an invented name and an approved test inbox. This is a test of the declaration and synthetic consent.';
      document.getElementById('mail-notice').textContent = 'Resend sends test email to the approved address you enter.';
      registration.elements.email.value = '';
    }
    document.getElementById('submit').textContent = mock ? 'Send mock confirmation' : 'Send test confirmation';
    document.getElementById('declaration').textContent = fixture.declaration;
    document.getElementById('consent-text').textContent = fixture.consent;
    document.getElementById('submit').disabled = false;
  }).catch(() => { status.textContent = 'Test text could not load. Please retry.'; });
  registration.addEventListener('submit', async event => {
    event.preventDefault();
    const button = document.getElementById('submit'); button.disabled = true;
    try {
      const result = await post('register', { name: registration.elements.name.value, email: registration.elements.email.value, affirmation: document.getElementById('affirmation').checked, consent: document.getElementById('consent').checked, declarationVersion: version, consentVersion });
      status.textContent = result.message; if (mock) await refreshInbox();
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
  document.getElementById('refresh').addEventListener('click', () => refreshInbox().catch(() => { status.textContent = 'Mock inbox unavailable.'; }));
}
async function refreshInbox() {
  const response = await fetch('/mock-inbox', { cache: 'no-store' });
  const inbox = document.getElementById('inbox'); inbox.replaceChildren();
  for (const message of await response.json()) {
    const li = document.createElement('li'), link = document.createElement('a');
    link.href = message.url; link.textContent = `Open confirmation for ${message.to}`;
    link.referrerPolicy = 'no-referrer'; li.append(link); inbox.append(li);
  }
}
const confirmation = document.getElementById('confirmation');
if (confirmation) {
  const button = document.getElementById('confirm');
  if (!/^[A-Za-z0-9_-]{43}$/.test(confirmationToken)) { button.disabled = true; status.textContent = 'Open a fresh test confirmation link from the test inbox.'; }
  confirmation.addEventListener('submit', async event => {
    event.preventDefault(); button.disabled = true;
    try {
      const result = await post('confirm', { token: confirmationToken, confirm: true });
      if (result.cardAccess) {
        try {
          const { createCardStore } = await import('/pwa/store.mjs');
          const store = createCardStore(indexedDB, location.origin);
          await store.clear(); await store.setBlocked(false); await store.setDisposition(null);
        } catch { /* Card access still works online if device storage is unavailable. */ }
        location.assign('/pwa/'); return;
      }
      status.textContent = `Test declaration confirmed. Reference: ${result.publicReference.match(/.{4}/g).join(' ')}. This verifies an email address, not a person’s identity.`;
      const link = document.createElement('a'); link.href = '/pwa/'; link.textContent = ' Recover your personal card'; status.append(link);
    } catch (error) { status.textContent = error.message; button.disabled = false; }
  });
}
