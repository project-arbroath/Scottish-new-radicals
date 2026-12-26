'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {createHash}=require('node:crypto');
const {createHostedTrial}=require('../staging/hosted-trial.cjs');const {LEGACY}=require('../staging/trial-baseline-verifier.cjs');
test('hosted composition binds the scoped verifier, shared budget and authenticated worker',async()=>{
 const origin='https://deploy-preview-1--scottish-new-radicals.netlify.app',items=[...LEGACY,'000000000001'];
 const manifest=Buffer.from(JSON.stringify({version:1,scope:'snr-website-integration-v1',numbers:items}));const seen=[];
 const env={PROTOTYPE_STAGING_ENABLED:'true',PROTOTYPE_SYNTHETIC_ONLY:'true',PROTOTYPE_STAGING_SITE_ID:'site',PROTOTYPE_APP_ORIGIN:origin,
  MAIL_PROVIDER:'resend-test',RESEND_TEST_ALLOWLIST:'synthetic-controller@example.test',RESEND_FROM:'declarations@new-radicals.projectarbroath.scot',SYNTHETIC_CONTROLLER_TEST_TO:'synthetic-controller@example.test',
  PROTOTYPE_SUPABASE_PROJECT_REF:'lwqqbguupootiwhxxtns',SYNTHETIC_R2_ACCOUNT_ID:'c1c9a562468ec4726fad271dedde1096',
  RESEND_API_KEY:'re_synthetic_test_key',RESEND_DOMAIN_ID:'00000000-0000-4000-8000-000000000001',SYNTHETIC_WORKER_TOKEN:'a'.repeat(64),
  SYNTHETIC_TRIAL_BASELINE_SHA256:createHash('sha256').update(manifest).digest('hex')};
 const context={site:{id:'site',name:'scottish-new-radicals'},deploy:{context:'deploy-preview',published:false}};
 let bindings;const pool={query:async(sql,args)=>{if(sql.includes('consume_synthetic')){seen.push(args[1]);return {rowCount:1,rows:[{used:1}]}}if(sql.includes('to_regclass'))return {rows:[{guard:null}]};return {rows:[{public_reference:'000000000001'}]}}};
 const app=createHostedTrial(env,context,{pool,createEvidence:()=>({readManifest:async()=>manifest,markerExists:async()=>true,numberRequest:async()=>{},withdrawalRequest:async()=>{}}),
  createRuntime:(_env,_origin,b)=>{bindings=b;return {processOne:async()=>({status:'idle'}),inspectHealth:async()=>({pending:0,exhausted:0,overdue:0})}}});
 assert.equal(await bindings.verifyCompleteness(),true);
 assert.equal((await app.worker(new Request(origin+'/internal/synthetic-worker',{method:'POST',headers:{authorization:`Bearer ${env.SYNTHETIC_WORKER_TOKEN}`}}))).status,200);
 assert.deepEqual(seen,['worker_request']);
 assert.throws(()=>createHostedTrial({...env,PROTOTYPE_SUPABASE_PROJECT_REF:'aaaaaaaaaaaaaaaaaaaa'},context,{pool}),/target/);
});
