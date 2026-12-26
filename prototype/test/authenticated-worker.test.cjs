'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {createAuthenticatedWorker}=require('../staging/authenticated-worker.cjs');
test('manual worker requires authentication and a shared attempt before processing',async()=>{
 let count=0,budget=0;const secret='a'.repeat(64);
 const worker=createAuthenticatedWorker({secret,consumeAttempt:async kind=>{assert.equal(kind,'worker_request');if(++budget>1)throw Error('exhausted');},processOne:async()=>{count++;return {status:'completed'}},inspectHealth:async()=>({pending:0,exhausted:0,overdue:0})});
 const request=token=>new Request('https://example.test/',{method:'POST',headers:{authorization:`Bearer ${token}`}});
 assert.equal((await worker(request('b'.repeat(64)))).status,401);assert.equal(count,0);assert.equal(budget,0);
 assert.equal((await worker(request(secret))).status,200);assert.equal(count,1);
 assert.equal((await worker(request(secret))).status,503);assert.equal(count,1);
 assert.equal((await worker(new Request('https://example.test/'))).status,405);
});
