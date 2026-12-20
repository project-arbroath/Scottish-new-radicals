'use strict';
// Verification credentials stay in memory; never in history, local storage or SW.
let credential = '', revision = 0, controller, timer;
const result = document.getElementById('result');
const checked = document.getElementById('checked');
function readFragment() {
  credential = location.hash.slice(1);
  if (location.hash) history.replaceState(null, '', location.pathname);
}
function invalidate(message = 'Current validity has not been checked. Reconnect and check again.') {
  revision++; controller?.abort(); clearTimeout(timer);
  result.textContent = message; checked.textContent = '';
}
async function check() {
  invalidate('Checking current validity…');
  const current = revision;
  if (!/^[A-Za-z0-9_-]{43}$/.test(credential)) { result.textContent = 'Verification unavailable. Scan the QR again.'; return; }
  if (navigator.onLine === false || document.hidden) { result.textContent = 'Current validity cannot be checked. Reconnect and check again.'; return; }
  const requestController = new AbortController(); controller = requestController;
  const timeout = setTimeout(() => requestController.abort(), 10000);
  try {
    const response = await fetch('/api/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }), credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer', signal: requestController.signal });
    if (!response.ok) throw new Error('Unavailable');
    const data = await response.json();
    if (current !== revision) return;
    if (data.status === 'valid' && typeof data.publicReference === 'string' && /^\d{12}$/.test(data.publicReference)) result.textContent = `Active declaration ${data.publicReference.match(/.{4}/g).join(' ')}.`;
    else if (data.status === 'unavailable') result.textContent = 'Verification unavailable. This QR does not currently verify an active declaration.';
    else throw new Error('Invalid result');
    checked.textContent = `Checked online at ${new Date().toLocaleTimeString()}.`;
  } catch {
    if (current === revision) { result.textContent = 'Current validity cannot be checked. Reconnect and check again.'; checked.textContent = ''; }
  } finally {
    clearTimeout(timeout);
    if (current === revision && !document.hidden) timer = setTimeout(check, 30000);
  }
}
readFragment();
document.getElementById('refresh-verification').addEventListener('click', check);
window.addEventListener('pageshow', event => { if (event.persisted) check(); });
window.addEventListener('pagehide', () => invalidate());
window.addEventListener('focus', check);
window.addEventListener('online', check);
window.addEventListener('offline', () => invalidate('Current validity cannot be checked while offline.'));
window.addEventListener('hashchange', () => { readFragment(); check(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) invalidate(); else check(); });
check();
