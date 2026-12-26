'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {runManualSyntheticBatch}=require('../staging/manual-worker.cjs');
const health=async()=>({pending:0,exhausted:0,overdue:0});
test('manual synthetic worker is explicitly bounded and stops on first failure',async()=>{
 let calls=0;const one=async()=>({status:++calls===1?'completed':'retry'});
 const result=await runManualSyntheticBatch({syntheticOnly:true,processOne:one,inspectHealth:async()=>({pending:1,exhausted:0,overdue:0}),maxTasks:5});
 assert.equal(calls,2);assert.equal(result.last,'retry');assert.equal(result.health.healthy,false);
 await assert.rejects(runManualSyntheticBatch({syntheticOnly:false,processOne:one,inspectHealth:health}),/configuration/);
 await assert.rejects(runManualSyntheticBatch({syntheticOnly:true,processOne:one,inspectHealth:health,maxTasks:6}),/configuration/);
});
test('manual worker fails closed on unknown outcomes or unavailable health',async()=>{
 await assert.rejects(runManualSyntheticBatch({syntheticOnly:true,processOne:async()=>({status:'unknown'}),inspectHealth:health}),/uncertain/);
 await assert.rejects(runManualSyntheticBatch({syntheticOnly:true,processOne:async()=>({status:'idle'}),inspectHealth:async()=>null}),/health unavailable/);
});
