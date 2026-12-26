'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {createHandler}=require('../http.cjs');
test('a failed shared route budget blocks all requests before any service operation',async()=>{
 let calls=0,checks=0;const h=createHandler({origin:'https://example.test',enabled:true,service:{register:async()=>{calls++}},beforeRequest:async()=>{checks++;throw Error('budget unavailable')}});
 for(const path of ['/api/register','/api/confirm','/api/card','/api/verify','/api/request-action','/api/redeem-action','/api/logout']) {
  const r=await h({path,httpMethod:'POST',headers:{origin:'https://example.test','content-type':'application/json'},body:'{}'});assert.equal(r.statusCode,503);
 }
 assert.equal(checks,7);assert.equal(calls,0);
});
