'use strict';
class MailFailure extends Error {
  constructor(kind = 'transient', code = 'unavailable', retryAfterMs = 0) {
    super('Transactional test email unavailable.');
    this.name = 'MailFailure'; this.kind = kind; this.code = code; this.retryAfterMs = retryAfterMs;
  }
}
module.exports = { MailFailure };
