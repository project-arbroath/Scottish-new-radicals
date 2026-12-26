'use strict';
// Dependency-injected synthetic runner. No HTTP route, scheduler or credentials.
// A caller must provide an already reviewed and authorised runtime and health
// inspection; this module itself neither enables staging nor contacts services.
async function runManualSyntheticBatch({syntheticOnly, processOne, inspectHealth, maxTasks=1}) {
 if(syntheticOnly!==true || typeof processOne!=='function' || typeof inspectHealth!=='function' || !Number.isInteger(maxTasks) || maxTasks<1 || maxTasks>5) throw Error('Bounded synthetic worker configuration required');
 let processed=0, last='idle';
 for(let i=0;i<maxTasks;i++) {
  const outcome=await processOne();
  if(!outcome || !['idle','completed','retry','exhausted'].includes(outcome.status)) throw Error('Synthetic worker outcome uncertain; stop');
  last=outcome.status;
  if(last==='idle')break;
  processed++;
  // Leave failed work for investigation; do not loop through retries blindly.
  if(last!=='completed')break;
 }
 const health=await inspectHealth();
 if(!health || !Number.isSafeInteger(health.pending) || !Number.isSafeInteger(health.exhausted) || !Number.isSafeInteger(health.overdue)) throw Error('Synthetic worker health unavailable; stop');
 return {processed,last,health:{pending:health.pending,exhausted:health.exhausted,overdue:health.overdue,healthy:health.pending===0 && health.exhausted===0 && health.overdue===0}};
}
module.exports={runManualSyntheticBatch};
