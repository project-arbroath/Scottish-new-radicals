'use strict';
// Verifies only the explicitly bounded synthetic trial, never historical recovery.
// The independent manifest must be created after quiescing old writers and
// checking every known marker; it must reside in the locked synthetic bucket.
const {createHash}=require('node:crypto');
const LEGACY=Object.freeze(['433392582330','664054099001','546494423042','766618639521','271357998054','497869474422']);
function createTrialBaselineVerifier({readManifest,readReservations,markerExists,guardClear,expectedDigest}) {
 if(typeof readManifest!=='function'||typeof readReservations!=='function'||typeof markerExists!=='function'||typeof guardClear!=='function'||!/^[a-f0-9]{64}$/.test(expectedDigest||'')) throw Error('Synthetic trial baseline unavailable');
 return async()=>{
  try {
   if(await guardClear()!==true)return false;
   const bytes=await readManifest();
   if(!Buffer.isBuffer(bytes)||bytes.length>16000||createHash('sha256').update(bytes).digest('hex')!==expectedDigest)return false;
   const data=JSON.parse(bytes.toString('utf8'));
   if(data?.version!==1||data?.scope!=='snr-website-integration-v1'||!Array.isArray(data.numbers)||data.numbers.length<LEGACY.length||data.numbers.length>100||data.numbers.some(n=>typeof n!=='string'||!/^\d{12}$/.test(n))||new Set(data.numbers).size!==data.numbers.length)return false;
   const baseline=new Set(data.numbers);
   if(LEGACY.some(n=>!baseline.has(n)))return false;
   const reservations=await readReservations();
   if(!Array.isArray(reservations)||reservations.length>100||reservations.some(n=>typeof n!=='string'||!/^\d{12}$/.test(n)))return false;
   for(const number of new Set([...baseline,...reservations])) if(await markerExists(number)!==true)return false;
   return true;
  } catch { return false; }
 };
}
module.exports={createTrialBaselineVerifier,LEGACY};
