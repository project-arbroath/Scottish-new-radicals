'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createTrialBindings } = require('../staging/bindings.cjs');
const env={PROTOTYPE_SYNTHETIC_ONLY:'true',RESEND_FROM:'declarations@new-radicals.projectarbroath.scot',
 SYNTHETIC_CONTROLLER_TEST_TO:'synthetic-controller@example.test',RESEND_TEST_ALLOWLIST:'synthetic-controller@example.test',
 RESEND_API_KEY:'re_synthetic_test_key',RESEND_DOMAIN_ID:'00000000-0000-4000-8000-000000000001'};
test('trial binding shares the database attempt guard with generic alerts and preserves verifier result',async()=>{
 const calls=[];let permitted=true;
 const pool={query:async (_sql,args)=>{calls.push(args);return {rowCount:1,rows:[{used:permitted?1:null}]}}};
 const fetchImpl=async (url,opts)=>{calls.push(opts.method||'GET');return {ok:true,json:async()=>url.endsWith('/emails')?{id:'00000000-0000-4000-8000-000000000002'}:{id:env.RESEND_DOMAIN_ID,name:'new-radicals.projectarbroath.scot',status:'verified',open_tracking:false,click_tracking:false}}};
 const b=createTrialBindings({pool,env,verifyCompleteness:async()=>false,fetchImpl});
 assert.equal(await b.verifyCompleteness(),false);
 await b.alert({type:'synthetic_withdrawal_action_failed'});
 assert.deepEqual(calls,['GET',['snr-website-integration-v1','email_send'],'POST']);
 permitted=false;await assert.rejects(b.alert({type:'synthetic_withdrawal_action_failed'}),/budget/);
 assert.equal(calls.filter(x=>x==='POST').length,1);
 assert.throws(()=>createTrialBindings({pool,env,fetchImpl}),/unavailable/);
 assert.throws(()=>createTrialBindings({pool,env:{...env,RESEND_TEST_ALLOWLIST:'other@example.com'},verifyCompleteness:async()=>true}),/unavailable/);
});
