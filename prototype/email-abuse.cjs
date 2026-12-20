'use strict';
const { createHmac } = require('node:crypto');
const { isIP } = require('node:net');
const { RateLimitError } = require('./errors.cjs');

function createEmailAbuse({ pool, stamp, lookupKey }) {
  async function take(bucket, identity, maximum, seconds) {
    const now = stamp();
    const digest = createHmac('sha256', lookupKey).update('email-abuse\0').update(bucket).update('\0').update(identity).digest();
    const { rowCount } = await pool.query(`
      INSERT INTO declaration_private.email_abuse_windows AS w VALUES ($1,$2,$3,1)
      ON CONFLICT (bucket,identity_digest) DO UPDATE
      SET requests=CASE WHEN w.expires_at <= $4 THEN 1 ELSE w.requests + 1 END,
          expires_at=CASE WHEN w.expires_at <= $4 THEN EXCLUDED.expires_at ELSE w.expires_at END
      WHERE w.expires_at <= $4 OR w.requests < $5
      RETURNING requests`, [bucket, digest, new Date(+now + seconds * 1000), now, maximum]);
    return rowCount === 1;
  }
  return {
    async checkIP(ip) {
      if (typeof ip !== 'string' || !isIP(ip) || ip.includes('%')) throw new Error('Trusted client address required');
      // The URL parser canonicalises expanded and compressed IPv6 spellings.
      let identity = isIP(ip) === 6 ? new URL(`http://[${ip}]`).hostname : ip;
      const mapped = /^\[::ffff:([0-9a-f]+):([0-9a-f]+)\]$/.exec(identity);
      if (mapped) {
        const high = parseInt(mapped[1], 16), low = parseInt(mapped[2], 16);
        identity = [high >> 8, high & 255, low >> 8, low & 255].join('.');
      }
      if (!await take('ip', identity, 30, 900)) throw new RateLimitError();
    },
    async allowAddress(email, purpose, fixedRecipient) {
      return await take('address', email, 8, 3600)
        && await take(`resend:${purpose}`, email, 1, 60)
        && (!fixedRecipient || await take('fixed-inbox', fixedRecipient, 8, 3600));
    },
    purge: () => pool.query('DELETE FROM declaration_private.email_abuse_windows WHERE expires_at <= $1', [stamp()]),
  };
}
module.exports = { createEmailAbuse };
