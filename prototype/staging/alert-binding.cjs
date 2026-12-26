'use strict';
// Local preparation: this binding is not enabled by the hosted handler.
const { randomUUID } = require('node:crypto');
const ALLOWED = new Set(['synthetic_withdrawal_action_failed', 'synthetic_withdrawal_processor_failed']);
function createStagingAlertBinding({ syntheticOnly, sender, newId = randomUUID }) {
  if (syntheticOnly !== true || typeof sender?.send !== 'function' || typeof newId !== 'function') throw Error('Synthetic alert binding unavailable');
  return async event => {
    if (!ALLOWED.has(event?.type) || event.signal?.aborted) throw Error('Synthetic alert unavailable');
    // The fixed message contains no declaration number, address or error detail.
    return sender.send('withdrawal_failed', newId());
  };
}
module.exports = { createStagingAlertBinding };
