const DATABASE = 'prototype-personal-card-v1';
const STORE = 'display';
const FIELDS = ['name', 'statement', 'publicReference', 'verificationUrl', 'qrSvg'];
function cleanCard(input, origin) {
  if (!input || typeof input.name !== 'string' || !input.name.length || input.name.length > 120 || input.statement !== 'I am a Scottish new radical.' || typeof input.publicReference !== 'string' || !/^\d{12}$/.test(input.publicReference) || typeof input.qrSvg !== 'string' || input.qrSvg.length > 100000) throw new Error('Invalid saved card');
  const url = new URL(input.verificationUrl);
  if (url.origin !== origin || url.pathname !== '/verify' || url.search || !/^#[A-Za-z0-9_-]{43}$/.test(url.hash)) throw new Error('Invalid verification URL');
  return Object.fromEntries(FIELDS.map(field => [field, input[field]]));
}
export function createCardStore(indexedDB, origin) {
  async function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('Device storage unavailable'));
      request.onblocked = () => reject(new Error('Close other card windows and retry'));
    });
  }
  async function run(mode, operation) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = operation(transaction.objectStore(STORE));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = transaction.onabort = () => reject(new Error('Device storage unavailable'));
      });
    } finally { db.close(); }
  }
  return {
    save: card => run('readwrite', store => store.put(cleanCard(card, origin), 'card')),
    load: async () => { const card = await run('readonly', store => store.get('card')); return card ? cleanCard(card, origin) : null; },
    clear: () => run('readwrite', store => store.delete('card')),
    setBlocked: value => run('readwrite', store => store.put(Boolean(value), 'autoLoadBlocked')),
    isBlocked: async () => Boolean(await run('readonly', store => store.get('autoLoadBlocked'))),
    setDisposition: value => run('readwrite', store => store.put(['removed', 'withdrawn'].includes(value) ? value : null, 'disposition')),
    getDisposition: async () => { const value = await run('readonly', store => store.get('disposition')); return ['removed', 'withdrawn'].includes(value) ? value : null; }
  };
}
