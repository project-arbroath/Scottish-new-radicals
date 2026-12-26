'use strict';
// Dependency-injected trial-only handler. No scheduler or hosted activation.
const { timingSafeEqual } = require('node:crypto');
const { runManualSyntheticBatch } = require('./manual-worker.cjs');
function createAuthenticatedWorker({ secret, consumeAttempt, processOne, inspectHealth }) {
 if(typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret)||typeof consumeAttempt!=='function'||typeof processOne!=='function'||typeof inspectHealth!=='function') throw Error('Manual worker unavailable');
 const expected=Buffer.from(secret,'hex');
 return async request=>{
  const headers={'Cache-Control':'no-store'};
  if(request.method!=='POST') return new Response(null,{status:405,headers});
  const supplied=request.headers.get('authorization')||'';
  const match=/^Bearer ([a-f0-9]{64})$/.exec(supplied);
  if(!match||!timingSafeEqual(expected,Buffer.from(match[1],'hex'))) return new Response(null,{status:401,headers});
  try {
   await consumeAttempt('worker_request');
   const result=await runManualSyntheticBatch({syntheticOnly:true,processOne,inspectHealth,maxTasks:1});
   return Response.json(result,{status:200,headers});
  } catch { return Response.json({error:'Manual processing unavailable; stop.'},{status:503,headers}); }
 };
}
module.exports={createAuthenticatedWorker};
