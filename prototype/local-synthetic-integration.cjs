'use strict';
// Disposable, single-process model only. Its in-memory inventories are not
// independent evidence and never authorise recovery or a hosted deployment.
const { createSyntheticPreparedRuntime } = require('./synthetic-prepared-runtime.cjs');

async function createLocalSyntheticIntegration({ pool, mail, encryptionKey, lookupKey, origin, now = () => new Date(), enforceEmailAbuse = true }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [state] } = await client.query(`SELECT inet_server_addr() AS address, current_database() AS name,
      to_regclass('public.snr_synthetic_recovery_guard') AS guard,
      to_regclass('public.snr_local_synthetic_session') AS prior,
      (SELECT count(*)::int FROM declaration_private.reference_reservations) AS numbers,
      (SELECT count(*)::int FROM declaration_private.synthetic_withdrawal_tasks) AS tasks`);
    if (state.address !== null || !['declaration_demo_synthetic', 'integrated_routes_synthetic_test'].includes(state.name) || state.guard !== null || state.prior !== null || state.numbers !== 0 || state.tasks !== 0) throw Error('A new, empty local synthetic database is required; recovery remains blocked.');
    // Never remove this marker: restart cannot silently replace lost inventories.
    await client.query('CREATE TABLE public.snr_local_synthetic_session (single boolean PRIMARY KEY DEFAULT true CHECK(single))');
    await client.query('INSERT INTO public.snr_local_synthetic_session DEFAULT VALUES');
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  let live = true, failReservations = false, failMarkers = false, failNotifications = false;
  const reservations = new Set(), markers = new Map(), notifications = new Map(), alerts = [];
  // Provider transports are fakes. No Cloudflare or email request is sent.
  const credentials = {account:'a'.repeat(32),accessKey:'A'.repeat(20),secretKey:'B'.repeat(32)};
  const numberR2 = {...credentials,requestImpl:async ({method,number}) => {
    if (!live || failReservations) throw Error('Synthetic reservation unavailable or uncertain');
    if (method === 'HEAD') return {code:0,status:reservations.has(number)?'200':'404'};
    if (reservations.has(number)) return {code:0,status:'412'};
    reservations.add(number); return {code:0,status:'200'};
  }};
  const withdrawalR2 = {...credentials,requestImpl:async ({method,number,body}) => {
    if (!live || failMarkers) throw Error('Synthetic marker unavailable');
    if (method === 'PUT') {
      if (markers.has(number)) return {code:0,status:'412'};
      markers.set(number, 'withdrawn'); return {code:0,status:'200'};
    }
    return {code:0,status:markers.has(number)?'200':'404',body:markers.has(number)?Buffer.from('withdrawn\n'):Buffer.alloc(0)};
  }};
  mail.sendSyntheticControllerNotification = async message => {
    if (!live || failNotifications) throw Error('Synthetic notification unavailable');
    notifications.set(message.idempotencyKey, {publicReference:message.publicReference,requestedAt:message.requestedAt,outcome:message.outcome});
    return {accepted:true};
  };
  // True means only this running test model began from its known empty fixture.
  // It is not independent evidence and must never release a recovered database.
  const runtime = createSyntheticPreparedRuntime({syntheticOnly:true,pool,mail,origin,encryptionKey,lookupKey,now,enforceEmailAbuse,
    numberR2,withdrawalR2,verifyCompleteness:async()=>live,
    alert:async event=>{alerts.push(event.action);process.stderr.write(`Local synthetic withdrawal alert: ${event.action}\n`);}});
  const service=runtime.service,processor={processOne:runtime.processOne};
  return { service, processor, reservations, markers, notifications, alerts,
    setFailures(values) { if ('reservation' in values) failReservations = values.reservation; if ('marker' in values) failMarkers = values.marker; if ('notification' in values) failNotifications = values.notification; },
    close() { live = false; },
  };
}
module.exports = { createLocalSyntheticIntegration };
