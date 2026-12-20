import { createCardStore } from './store.mjs';

const fragment = location.hash.slice(1);
if (location.hash) history.replaceState(null, '', location.pathname);
const $ = id => document.getElementById(id);
const store = createCardStore(indexedDB, location.origin);
let card = null, saved = false, blocked = false, disposition = null, revision = 0, installPrompt, workerReady = false;
let saveOnReady = false, preferenceChecked = false, setupCode = '', setupExpiresAt = 0;
let settingsOpen = false, statusTimer;
const installed = Boolean(window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone);
const WITHDRAWN = 'Declaration withdrawn. Your declaration and QR are invalid, and live personal data has been erased. Copies on other offline devices may remain.';
const REMOVED = 'Card removed from this device only. This action does not withdraw your declaration or invalidate its QR. Recover below to open your card again.';
function blockedMessage() {
  return disposition === 'withdrawn' ? WITHDRAWN : disposition === 'removed' ? REMOVED : 'No card is saved on this device. Local removal does not withdraw a declaration. Any separately completed withdrawal remains in effect.';
}
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('prototype-card-updates') : null;
function showWithdrawn(focus = true) {
  settingsOpen = false;
  $('toolbar').hidden = true; $('footer').hidden = true;
  $('card-view').hidden = true; $('settings-view').hidden = true;
  $('withdrawn-view').hidden = false;
  if (focus) $('withdrawn-title').focus();
}
function showSettings(focus = true) {
  settingsOpen = true; $('card-view').hidden = true; $('settings-view').hidden = false;
  $('menu').setAttribute('aria-expanded', 'true');
  if (focus) $('settings-title').focus();
  fetch('/fixture', { cache: 'no-store', credentials: 'same-origin' }).then(response => response.json()).then(fixture => { $('mock-inbox-controls').hidden = fixture.mailMode === 'resend-test'; }).catch(() => {});
}
function showCard(focus = true) {
  settingsOpen = false; $('settings-view').hidden = true; $('card-view').hidden = false;
  $('menu').setAttribute('aria-expanded', 'false');
  if (focus) $('menu').focus();
}
function updateInstallationView() {
  $('installation-instructions').hidden = installed && saved;
}
function setStatus(message, previewSignIn = false) {
  $('status').textContent = message;
  $('empty-message').textContent = message;
  for (const id of ['card-preview-signin', 'empty-preview-signin', 'settings-preview-signin']) $(id).hidden = !previewSignIn;
  const warning = Boolean(card) && (previewSignIn || /offline|cannot be checked|unknown|unavailable/i.test(message));
  $('card-notice').textContent = warning ? message : '';
  $('card-notice').hidden = !warning;
}
function scheduleStatusCheck() {
  clearTimeout(statusTimer);
  if (!document.hidden && navigator.onLine && card && !blocked) statusTimer = setTimeout(() => { sync().catch(() => { setStatus('Current validity cannot be checked.'); }).finally(scheduleStatusCheck); }, 30000);
}
$('menu').addEventListener('click', () => settingsOpen ? showCard() : showSettings());
$('open-settings').addEventListener('click', () => showSettings());
$('close-settings').addEventListener('click', () => showCard());
window.addEventListener('keydown', event => { if (event.key === 'Escape' && settingsOpen) showCard(); });
window.addEventListener('pagehide', () => clearTimeout(statusTimer));
window.addEventListener('pageshow', event => { if (event.persisted) sync().catch(() => {}).finally(scheduleStatusCheck); });
async function post(route, body = {}) {
  const response = await fetch(`/api/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer' });
  let result;
  try { result = await response.json(); }
  catch {
    const error = new Error(response.status === 401
      ? 'Your private preview sign-in may have expired. Open the preview and sign in to Netlify, then return to your card.'
      : 'Service unavailable. Reconnect or retry.');
    error.status = response.status; error.previewSignIn = response.status === 401;
    throw error;
  }
  if (!response.ok) { const error = new Error(result.error || 'Request unavailable.'); error.status = response.status; throw error; }
  return result;
}
function render(value) {
  card = value;
  $('card').hidden = !card; $('save').hidden = !card;
  $('empty-card').hidden = Boolean(card);
  updateInstallationView(); scheduleStatusCheck();
  $('open-installation').hidden = Boolean(card);
  $('save').disabled = !workerReady;
  $('save').textContent = installed ? 'Save card for offline use' : 'Save card & set up installation';
  if (!card) { $('card-notice').hidden = true; $('card-name').textContent = ''; $('card-reference').textContent = ''; $('qr').removeAttribute('src'); return; }
  $('card-name').textContent = card.name;
  $('card-statement').textContent = card.statement;
  $('card-reference').textContent = card.publicReference.match(/.{4}/g).join(' ');
  // SVG is displayed as an image, never interpreted as page HTML.
  $('qr').src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(card.qrSvg)}`;
}
async function clearDevice(preventAutoLoad = false, nextDisposition = null) {
  revision++; saved = false; blocked = preventAutoLoad; disposition = nextDisposition;
  saveOnReady = false; preferenceChecked = false; setupCode = ''; $('setup-code').value = ''; $('setup-transfer').hidden = true;
  render(null);
  await store.clear(); await store.setBlocked(preventAutoLoad); await store.setDisposition(disposition);
  $('saved').textContent = 'Saved personal card removed from this device.';
  channel?.postMessage({ type: 'clear', disposition });
}
channel?.addEventListener('message', event => {
  if (event.data?.type === 'clear') {
    revision++; render(null); saved = false;
    store.isBlocked().then(value => { blocked = value; });
    disposition = ['removed', 'withdrawn'].includes(event.data.disposition) ? event.data.disposition : null;
    setStatus(disposition ? blockedMessage() : 'Card changed or removed in another window. Recover or refresh while online.');
    if (disposition === 'withdrawn') showWithdrawn();
  }
});
async function sync() {
  const current = ++revision;
  if (blocked) {
    if (navigator.onLine) post('logout').catch(() => {});
    setStatus(blockedMessage()); return;
  }
  if (!navigator.onLine) { setStatus(card ? 'Offline — showing a local card. Current validity cannot be checked.' : 'Offline — no card is saved here. Connect to recover it.'); return; }
  try {
    const value = await post('card');
    if (current !== revision) return;
    render(value);
    setStatus('Active record checked online. This does not verify the bearer’s identity.');
    if (!saved && !preferenceChecked) {
      preferenceChecked = true;
      try {
        const preference = await post('installation-preference');
        if (current !== revision) return;
        if (preference.saveOnDevice === true) { saveOnReady = true; await saveIfReady(); }
      } catch { /* A loaded card can still be saved manually. No recovery email is required. */ }
    }
    if (saved) {
      try { await store.save(value); } catch { saved = false; $('saved').textContent = 'Device storage failed. Save again before going offline.'; }
    }
  } catch (error) {
    if (current !== revision) return;
    if (error.previewSignIn) { setStatus(error.message, true); return; }
    if (card) {
      try {
        const result = await post('verify', { credential: new URL(card.verificationUrl).hash.slice(1) });
        if (current !== revision) return;
        if (result.status !== 'valid' || result.publicReference !== card.publicReference) {
          try { await clearDevice(); }
          catch { $('saved').textContent = 'The invalid card could not be erased from device storage. Remove this site’s data in your browser settings.'; }
          setStatus('Saved card is unavailable. It may have been replaced or withdrawn. Open card settings to continue.'); return;
        }
        setStatus('Saved card is currently valid. Recover below to renew private access to this device.');
      } catch (verificationError) { if (current === revision) verificationError.previewSignIn ? setStatus(verificationError.message, true) : setStatus('Showing a saved card. The service cannot be reached; current validity is unknown.'); }
    } else setStatus(error.status === 401 ? 'Open your card with the setup code from Safari below. Email recovery is available if you no longer have a signed-in browser.' : 'Service unavailable. Reconnect or retry.');
  }
}
$('refresh').addEventListener('click', () => sync().catch(() => { setStatus('Refresh unavailable. Retry while online.'); }).finally(scheduleStatusCheck));
window.addEventListener('online', () => sync().catch(() => {}).finally(scheduleStatusCheck));
window.addEventListener('offline', () => { revision++; clearTimeout(statusTimer); setStatus(blocked ? blockedMessage() : card ? 'Offline — showing a local card. Current validity cannot be checked.' : 'Offline — no card is loaded.'); });
document.addEventListener('visibilitychange', () => { clearTimeout(statusTimer); if (!document.hidden) sync().catch(() => {}).finally(scheduleStatusCheck); });
async function saveIfReady() {
  if (!saveOnReady || !workerReady || !card || blocked) return;
  try {
    await store.save(card); saved = true; saveOnReady = false;
    updateInstallationView();
    $('saved').textContent = 'Saved on this device for offline display. You can close the app and test it in airplane mode.';
  } catch { saveOnReady = false; $('saved').textContent = 'Unable to save offline. Check device storage, then tap Save card again.'; }
}
$('save').addEventListener('click', async () => {
  try {
    if (!card) return;
    if (!isSecureContext || !('serviceWorker' in navigator)) throw new Error('Use trusted HTTPS or localhost to enable offline display.');
    if (!workerReady) throw new Error('Offline setup is not ready. Reload while online and check the installation status below.');
    await store.save(card); saved = true;
    updateInstallationView();
    if (!installed) $('installation-instructions').open = true;
    $('saved').textContent = 'Saved on this device. Add My card to your Home Screen, then open its icon once while online.';
    if (navigator.onLine && !installed) {
      try {
        const setup = await post('prepare-installation', { confirm: true });
        if (!/^install\.[A-Za-z0-9_-]{43}$/.test(setup.setupCode)) throw new Error('Setup unavailable');
        setupCode = setup.setupCode; setupExpiresAt = Date.now() + setup.expiresInSeconds * 1000;
        $('setup-code').value = setupCode; $('setup-transfer').hidden = false;
        $('saved').textContent = 'Saved on this device. Add My card to your Home Screen and open it online; your card will save there automatically when its login is carried over.';
      } catch { $('saved').textContent = 'Saved on this device. Installation setup could not complete; retry Save card while online. Your existing card remains available.'; }
    }
  } catch (error) { $('saved').textContent = error.message || 'Unable to save. Check device storage.'; }
});
$('copy-setup').addEventListener('click', async () => {
  if (!setupCode || Date.now() >= setupExpiresAt) { $('setup-status').textContent = 'Setup code expired. Tap Save card & set up installation for a fresh code.'; return; }
  try { await navigator.clipboard.writeText(setupCode); $('setup-status').textContent = 'Copied. Paste this only into your installed My card app if its card is missing.'; }
  catch { $('setup-code').focus(); $('setup-code').select?.(); $('setup-status').textContent = 'Select and copy this code, then paste it into your installed My card app.'; }
});
$('open-installation').addEventListener('submit', async event => {
  event.preventDefault();
  const code = $('installation-code').value.trim().replace(/^install\./, '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) { $('setup-status').textContent = 'Paste the setup code from your signed-in Safari page.'; return; }
  const button = $('open-installation').querySelector('button'); button.disabled = true; revision++;
  try {
    await post('redeem-installation', { token: code, confirm: true });
    $('installation-code').value = '';
    await clearDevice(false); await sync();
    saveOnReady = true; await saveIfReady();
    $('setup-status').textContent = 'Card opened with your original declaration number. No recovery email was needed.';
    if (card) showCard(false);
  } catch (error) { $('setup-status').textContent = `${error.message} Return to the signed-in Safari page for a fresh setup code, or use email recovery.`; }
  finally { button.disabled = false; }
});
$('forget').addEventListener('click', async () => {
  try {
    await clearDevice(true, disposition === 'withdrawn' ? 'withdrawn' : 'removed');
    try { await post('logout'); setStatus(blockedMessage()); }
    catch { setStatus(`${blockedMessage()} This device will sign out when it reconnects.`); }
  } catch { setStatus('Storage could not be cleared. Remove this site’s data in your browser settings.'); }
});
function describeAction() {
  const purpose = $('purpose').value;
  $('action-description').textContent = { recovery: 'Recovery opens the same declaration card on this device.', replacement: 'Replacement invalidates old QR copies and sessions. Your declaration number stays the same.', withdrawal: 'Withdrawal removes your active declaration and live identifying details. Saved offline copies cannot be remotely erased.' }[purpose];
  $('action-confirm-text').textContent = { recovery: 'I explicitly confirm recovery of my card on this device.', replacement: 'I explicitly confirm replacement and invalidation of the old card.', withdrawal: 'I explicitly confirm withdrawal of my declaration and invalidation of my card.' }[purpose];
  $('action-consent').checked = false;
  $('redeem').textContent = { recovery: 'Recover my card', replacement: 'Replace my card', withdrawal: 'Withdraw my declaration' }[purpose];
  $('request-action').querySelector('button').textContent = `Send ${purpose} verification email`;
}
$('purpose').addEventListener('change', describeAction);
$('withdraw-start').addEventListener('click', () => { $('purpose').value = 'withdrawal'; describeAction(); $('email').focus(); });
function parseCode(value) { return value.trim().match(/^(?:(recovery|replacement|withdrawal)\.)?([A-Za-z0-9_-]{43})$/); }
const incoming = parseCode(fragment);
if (incoming) {
  if (incoming[1]) $('purpose').value = incoming[1];
  $('code').value = incoming[2];
}
describeAction();
if (incoming) showSettings(false);
$('request-action').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter || event.currentTarget.querySelector('button'); button.disabled = true;
  try { const result = await post('request-action', { email: $('email').value, purpose: $('purpose').value }); setStatus(result.message); }
  catch (error) { setStatus(error.message, error.previewSignIn); }
  finally { button.disabled = false; }
});
$('redeem-action').addEventListener('submit', async event => {
  event.preventDefault();
  const code = parseCode($('code').value);
  if (!code || (code[1] && code[1] !== $('purpose').value)) { setStatus('Enter the verification code for the selected action.'); return; }
  const button = $('redeem'); button.disabled = true;
  revision++;
  try {
    const result = await post('redeem-action', { token: code[2], purpose: $('purpose').value, confirm: $('action-consent').checked });
    $('code').value = ''; $('action-consent').checked = false;
    if (result.status === 'withdrawn') {
      try { await clearDevice(true, 'withdrawn'); }
      catch { $('saved').textContent = 'Withdrawal completed, but device storage could not be cleared. Remove this site’s data in your browser settings.'; }
      setStatus(WITHDRAWN);
      showWithdrawn();
    } else {
      // A newly verified action can retrieve its card independently of other browsers.
      await clearDevice(false); await sync();
      $('saved').textContent = 'Card opened on this device. Save it again for offline display.';
      if (card) showCard(false);
    }
  } catch (error) { setStatus(error.message, error.previewSignIn); }
  finally { button.disabled = false; }
});
$('mock-refresh').addEventListener('click', async () => {
  try {
    const response = await fetch('/mock-inbox', { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error();
    $('inbox').replaceChildren();
    for (const message of await response.json()) {
      const code = new URL(message.url).hash.slice(1);
      const li = document.createElement('li'), link = document.createElement('a'), text = document.createElement('code');
      link.href = message.url; link.textContent = `Open test message for ${message.to}`; link.referrerPolicy = 'no-referrer';
      text.textContent = code; text.className = 'mock-code';
      li.append(link, text); $('inbox').append(li);
    }
  } catch { setStatus('Mock inbox unavailable while offline.'); }
});
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; $('install').hidden = false; });
$('install').addEventListener('click', async () => {
  if (installPrompt) { await installPrompt.prompt(); installPrompt = null; $('install').hidden = true; }
});
if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('/pwa/sw.js', { scope: '/pwa/' }).then(() => navigator.serviceWorker.ready).then(async () => { workerReady = true; $('save').disabled = !card; $('worker-status').textContent = 'Offline app is ready. Save and install once; open the installed app online before going offline.'; await saveIfReady(); }).catch(() => { $('worker-status').textContent = 'Offline setup failed. Check HTTPS and reload while online.'; });
} else $('worker-status').textContent = 'Offline setup requires a trusted HTTPS address or localhost.';
try {
  blocked = await store.isBlocked();
  disposition = await store.getDisposition();
  if (disposition === 'withdrawn' && blocked) showWithdrawn(false);
  const value = await store.load();
  if (value && !blocked) { saved = true; render(value); $('saved').textContent = 'A personal card is saved on this device.'; }
} catch { $('saved').textContent = 'Device storage is unavailable. Offline display cannot be guaranteed.'; }
if (!card) render(null);
await sync();
if (!card) render(null);
updateInstallationView(); scheduleStatusCheck();
