'use strict';
// Synthetic-only adapter. A production completeness authority is NOT implemented.
// The store must use an atomic conditional create and protect existing markers.
function createSyntheticNumberRegister({ store, verifyCompleteness }) {
  if (typeof store?.reserveOnce !== 'function' || typeof verifyCompleteness !== 'function') throw new Error('Synthetic register requires a store and completeness verifier');
  async function isComplete() {
    try { return await verifyCompleteness() === true; } catch { return false; }
  }
  async function reserve(number) {
    if (typeof number !== 'string' || !/^\d{12}$/.test(number)) throw new Error('Invalid synthetic number');
    if (!await isComplete()) throw new Error('Synthetic number register completeness unknown');
    const outcome = await store.reserveOnce(number);
    if (outcome === 'created') return 'reserved';
    if (outcome === 'exists') return 'exists';
    // Timeouts and any other uncertain responses never authorise issuance.
    throw new Error('Synthetic number reservation uncertain');
  }
  return { isComplete, reserve };
}
module.exports = { createSyntheticNumberRegister };
