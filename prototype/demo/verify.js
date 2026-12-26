'use strict';
// The QR credential stays in memory, never in history, storage or the service worker.
let credential = '', revision = 0, controller, timer;
const title = document.getElementById('result-title');
const result = document.getElementById('result');
const reference = document.getElementById('reference');
function display(state, number) {
  const messages = {
    checking: ['Checking declaration', 'Checking…'],
    valid: ['Active declaration', 'This Scottish new radicals declaration is valid.'],
    notFound: ['Declaration not found', 'No active declaration was found for this QR code.'],
    unavailable: ['Verification unavailable', 'This declaration could not be verified.'],
  };
  [title.textContent, result.textContent] = messages[state];
  reference.hidden = state !== 'valid';
  reference.textContent = state === 'valid' ? `Declaration number: ${number.match(/.{4}/g).join(' ')}` : '';
}
function readFragment() {
  credential = location.hash.slice(1);
  if (location.hash) history.replaceState(null, '', location.pathname);
}
function invalidate(state = 'unavailable') {
  revision++; controller?.abort(); clearTimeout(timer); display(state);
}
async function check() {
  invalidate('checking');
  const current = revision;
  if (!/^[A-Za-z0-9_-]{43}$/.test(credential) || navigator.onLine === false || document.hidden) { display('unavailable'); return; }
  const requestController = new AbortController(); controller = requestController;
  const timeout = setTimeout(() => requestController.abort(), 10000);
  try {
    const response = await fetch('/api/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }), credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer', signal: requestController.signal });
    if (!response.ok) throw new Error('Unavailable');
    const data = await response.json();
    if (current !== revision) return;
    if (data.status === 'valid' && typeof data.publicReference === 'string' && /^\d{12}$/.test(data.publicReference)) display('valid', data.publicReference);
    else if (data.status === 'unavailable') display('notFound');
    else display('unavailable');
  } catch {
    if (current === revision) display('unavailable');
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
window.addEventListener('offline', () => invalidate());
window.addEventListener('hashchange', () => { readFragment(); check(); });
 document.addEventListener('visibilitychange', () => { if (document.hidden) invalidate(); else check(); });
check();
