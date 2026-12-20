'use strict';
// Test boundary only. A real provider needs its own verified idempotency policy.
class MockMail {
  constructor() { this.messages = new Map(); this.available = true; this.failures = 0; this.mode = 'mock'; this.transportId = 'mock'; }
  assertAvailable() { if (!this.available) throw new Error('Mock mail unavailable'); }
  async send(message, idempotencyKey) {
    this.assertAvailable();
    if (this.failures > 0) { this.failures--; throw new Error('Synthetic delivery failure'); }
    if (!this.messages.has(idempotencyKey)) this.messages.set(idempotencyKey, Object.freeze({ ...message }));
    return { accepted: true };
  }
}
module.exports = { MockMail };
