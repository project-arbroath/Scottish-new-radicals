'use strict';
// Synthetic test orchestration; no scheduling, recipient or live provider is configured.
async function checkSyntheticBackupAndAlert({ check, sender, eventId }) {
  if (typeof check !== 'function' || typeof sender?.send !== 'function') throw new Error('Synthetic alert monitor dependencies required');
  let healthy;
  try { healthy = await check(); }
  catch { healthy = false; }
  if (healthy === true) return { status: 'healthy' };
  // Always use a fixed generic message; no token, URL, email or backup data.
  const result = await sender.send('backup_failed', eventId);
  if (result?.status !== 'accepted') throw new Error('Synthetic alert delivery was not accepted');
  return { status: 'alert_accepted' };
}
module.exports = { checkSyntheticBackupAndAlert };
