'use strict';
// This guard only keeps a synthetic recovery blocked. It does not establish
// completeness, authenticate evidence, or provide a release mechanism.
async function assertSyntheticRecoveryGuard(client) {
 const {rows:[relation]}=await client.query("SELECT to_regclass('public.snr_synthetic_recovery_guard') IS NOT NULL AS present");
 if(!relation?.present)throw Error('Recovery blocked: guard missing');
 // Hold the table against DDL for the duration of reconciliation.
 await client.query('LOCK TABLE public.snr_synthetic_recovery_guard IN SHARE MODE');
 const {rows:[state]}=await client.query('SELECT count(*)::int AS total, count(*) FILTER (WHERE blocked IS NOT TRUE)::int AS invalid FROM public.snr_synthetic_recovery_guard');
 if(state?.total!==1 || state.invalid!==0)throw Error('Recovery blocked: guard inactive or uncertain');
}
module.exports={assertSyntheticRecoveryGuard};
