'use strict';
// Supervised one-time synthetic bootstrap. It proves only this fresh trial's
// scoped baseline; it does not claim historical recovery completeness.
const {createHash}=require('node:crypto');
const {LEGACY}=require('./trial-baseline-verifier.cjs');
async function bootstrapTrialBaseline({assertQuiesced,readReservations,legacyExists,listTrialKeys,reserveOnce,markerExists,putManifestOnce,readManifest}) {
 for(const fn of [assertQuiesced,readReservations,legacyExists,listTrialKeys,reserveOnce,markerExists,putManifestOnce,readManifest])if(typeof fn!=='function')throw Error('Trial bootstrap unavailable');
 async function inventory(){
  if(await assertQuiesced()!==true)throw Error('Trial writers not quiesced');
  const db=await readReservations();
  if(!Array.isArray(db)||db.length!==5||new Set(db).size!==5||db.some(n=>typeof n!=='string'||!/^\d{12}$/.test(n)))throw Error('Trial reservations changed');
  for(const n of LEGACY)if(await legacyExists(n)!==true)throw Error('Historical evidence unavailable');
  const numbers=[...new Set([...db,...LEGACY])].sort();
  if(numbers.length!==11)throw Error('Historical inventory changed');
  return numbers;
 }
 const numbers=await inventory();
 const keys=await listTrialKeys();
 const allowed=new Set(['baseline.json',...numbers.map(n=>`issued/${n}`)]);
 if(!Array.isArray(keys)||keys.length>12||keys.some(k=>!allowed.has(k))||new Set(keys).size!==keys.length)throw Error('Trial prefix is not clean');
 for(const n of numbers){const status=await reserveOnce(n);if(!['created','exists'].includes(status)||await markerExists(n)!==true)throw Error('Trial seed unavailable');}
 if(JSON.stringify(await inventory())!==JSON.stringify(numbers))throw Error('Historical inventory changed');
 const bytes=Buffer.from(JSON.stringify({version:1,scope:'snr-website-integration-v1',numbers}));
 const status=await putManifestOnce(bytes);
 if(!['created','exists'].includes(status))throw Error('Trial baseline write unavailable');
 const stored=await readManifest();
 if(!Buffer.isBuffer(stored)||!stored.equals(bytes))throw Error('Trial baseline readback mismatch');
 return {digest:createHash('sha256').update(bytes).digest('hex'),seedCount:numbers.length};
}
module.exports={bootstrapTrialBaseline};
