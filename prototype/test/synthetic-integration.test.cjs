'use strict';
const { test, before, beforeEach, after }=require('node:test');
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {EventEmitter}=require('node:events');
const {writeFileSync,readFileSync}=require('node:fs');
const {Pool}=require('pg');
const {createSyntheticR2WithdrawalNumberStore}=require('../synthetic-r2-withdrawal-number-store.cjs');
const {createSyntheticIntegrationProcessor}=require('../synthetic-integration-tasks.cjs');
const {createSyntheticIntegrationWorker,inspectSyntheticTaskHealth}=require('../synthetic-integration-worker.cjs');
const {ResendTestMail}=require('../resend-mail.cjs');
const {planSyntheticRetention}=require('../synthetic-retention-policy.cjs');
const socket=process.env.SNR_THREE_LAYER_SOCKET;
if(!/^\/private\/tmp\/snr-three-layer-[A-Za-z0-9]+\/socket$/.test(socket||''))throw Error('Synthetic local socket required');
const pool=new Pool({host:socket,port:55483,user:'synthetic',database:'integration_synthetic_test'});
let clock, event;
const now=()=>new Date(clock);
before(async()=>{
 const r=await pool.query('SELECT inet_server_addr() AS addr,current_database() AS db');assert.equal(r.rows[0].addr,null);assert.equal(r.rows[0].db,'integration_synthetic_test');
 await pool.query('CREATE SCHEMA declaration_private');
 for(const name of ['009_synthetic_withdrawal_tasks.up.sql','010_synthetic_task_leases.up.sql'])await pool.query(await readFile(path.join(__dirname,'../migrations',name),'utf8'));
});
beforeEach(async()=>{await pool.query('TRUNCATE declaration_private.synthetic_withdrawal_tasks');clock=Date.parse('2026-12-01T00:00:00Z');event=randomUUID();await pool.query('INSERT INTO declaration_private.synthetic_withdrawal_tasks(event_id,public_reference,requested_at) VALUES($1,$2,$3)',[event,'000000000123',now()]);});
after(async()=>pool.end());
function fakeR2(){const items=new Map();let outage=false;return {items,setOutage(v){outage=v;},async request({method,number,body}){if(outage)return {code:7,status:'000',body:Buffer.alloc(0)};if(method==='PUT'){if(items.has(number))return {code:0,status:'412'};items.set(number,Buffer.from(body));return {code:0,status:'200'};}return items.has(number)?{code:0,status:'200',body:items.get(number)}:{code:0,status:'404',body:Buffer.alloc(0)};}};}
const config=requestImpl=>({account:'a'.repeat(32),accessKey:'A'.repeat(20),secretKey:'B'.repeat(32),syntheticOnly:true,requestImpl});

test('withdrawal marker checks budget before each provider call',async()=>{
 let calls=0;const seen=[];
 const store=createSyntheticR2WithdrawalNumberStore({...config(async()=>{calls++;return {code:0,status:'200'};}),beforeAttempt:async kind=>{seen.push(kind);if(kind==='r2_read')throw Error('budget exhausted');}});
 await assert.rejects(store.putAndVerify('000000000123'),/budget exhausted/);
 assert.deepEqual(seen,['r2_put','r2_read']);assert.equal(calls,1);
});

test('R2 synthetic adapter creates once and verifies readback including a collision',async()=>{
 const r2=fakeR2(),store=createSyntheticR2WithdrawalNumberStore(config(r2.request));
 assert.deepEqual(await store.putAndVerify('000000000123'),{verified:true,created:true});assert.deepEqual(await store.putAndVerify('000000000123'),{verified:true,created:false});assert.equal(r2.items.size,1);
 await assert.rejects(store.putAndVerify('bad'),/Invalid/);assert.throws(()=>createSyntheticR2WithdrawalNumberStore({...config(r2.request),syntheticOnly:false}));
 const mismatch=createSyntheticR2WithdrawalNumberStore(config(async({method})=>method==='PUT'?{code:0,status:'412'}:{code:0,status:'200',body:Buffer.from('wrong')}));
 await assert.rejects(mismatch.putAndVerify('000000000123'),/readback/);
});
test('ambiguous write accepted only if verified and rejected write is not retried blindly',async()=>{
 let count=0;const store=createSyntheticR2WithdrawalNumberStore(config(async({method})=>{count++;return method==='PUT'?{code:7,status:'000'}:{code:0,status:'200',body:Buffer.from('withdrawn\n')};}));
 await store.putAndVerify('000000000123');assert.equal(count,2);
 count=0;const rejected=createSyntheticR2WithdrawalNumberStore(config(async()=>{count++;return {code:0,status:'403'};}));
 await assert.rejects(rejected.putAndVerify('000000000123'),/rejected/);assert.equal(count,1);
});
test('R2 curl transport sends credentials only via stdin and sets create-once and time limits',async()=>{
 const calls=[];let stored;
 function fakeSpawn(command,args){
  assert.equal(command,'curl');const child=new EventEmitter();child.stdout=new EventEmitter();child.stdout.setEncoding=()=>{};child.stdin=new EventEmitter();child.kill=()=>{};
  child.stdin.end=configText=>{calls.push({args,configText});queueMicrotask(()=>{
   const output=args[args.indexOf('--output')+1];const at=args.indexOf('--upload-file');
   if(at!==-1){assert(args.includes('If-None-Match: *'));stored=readFileSync(args[at+1]);writeFileSync(output,'');}
   else writeFileSync(output,stored);
   child.stdout.emit('data','200');child.emit('close',0);
  });};return child;
 }
 const c=config(undefined);delete c.requestImpl;c.spawnImpl=fakeSpawn;
 await createSyntheticR2WithdrawalNumberStore(c).putAndVerify('000000000123');assert.equal(calls.length,2);
 for(const call of calls){assert(call.args.includes('--max-time'));assert(call.args.includes('--config'));assert(!call.args.join(' ').includes(c.secretKey));assert(call.configText.includes(c.secretKey));}
});
test('controller notification uses existing email adapter with minimal synthetic content and configured recipient',async()=>{
 const sent=[];const domainId='11111111-1111-4111-8111-111111111111';
 const m=new ResendTestMail({apiKey:'re_'+('x'.repeat(20)),from:'test@mailer.example.org',domainId,transportId:'22222222-2222-4222-8222-222222222222',origin:'https://synthetic.test',syntheticOnly:true,controllerTestRecipient:'delivered@resend.dev',requestIntervalMs:0,fetchImpl:async(url,opt)=>{if(url.includes('/domains/'))return Response.json({id:domainId,name:'mailer.example.org',status:'verified',open_tracking:false,click_tracking:false,capabilities:{sending:'enabled'}});sent.push({body:JSON.parse(opt.body),headers:opt.headers});return Response.json({id:'44444444-4444-4444-8444-444444444444'});}});
 const v={publicReference:'000000000123',requestedAt:now(),outcome:'live_deleted',idempotencyKey:event};assert.equal((await m.sendSyntheticControllerNotification(v)).accepted,true);
 assert.deepEqual(sent[0].body.to,['delivered@resend.dev']);assert.match(sent[0].body.text,/000000000123/);assert(!sent[0].body.text.includes('fabricated@example.test'));assert.equal(sent[0].headers['Idempotency-Key'],`synthetic-controller/${event}`);
 await assert.rejects(m.sendSyntheticControllerNotification({...v,outcome:'unknown'}));
 assert.throws(()=>new ResendTestMail({apiKey:'re_'+('x'.repeat(20)),from:'test@mailer.example.org',domainId,transportId:'22222222-2222-4222-8222-222222222222',origin:'https://synthetic.test',syntheticOnly:true,controllerTestRecipient:'unapproved@example.com'}));
});
test('bounded retry records marker failure, sends alert and later completes without duplicate email',async()=>{
 const r2=fakeR2();r2.setOutage(true);let sends=0;const alerts=[];
 const worker=createSyntheticIntegrationProcessor({pool,markerStore:createSyntheticR2WithdrawalNumberStore(config(r2.request)),notifyController:async()=>{sends++;return {accepted:true};},alert:async a=>alerts.push(a),now,timeoutMs:100});
 const first=await worker.processOne();assert.equal(first.status,'retry');assert.equal(first.failure,'marker');assert.equal(first.alertDelivered,true);assert.equal(sends,1);
 assert.equal((await worker.processOne()).status,'idle');clock+=60000;r2.setOutage(false);assert.equal((await worker.processOne()).status,'completed');assert.equal(sends,1);assert.equal(alerts.length,1);
 assert.equal(Number((await pool.query('SELECT count(*) FROM declaration_private.synthetic_withdrawal_tasks')).rows[0].count),0);
});
test('email failure retries after backoff without repeating verified marker write',async()=>{
 let markers=0,sends=0;const worker=createSyntheticIntegrationProcessor({pool,markerStore:{putAndVerify:async()=>{markers++;}},notifyController:async()=>{sends++;if(sends===1)throw Error('synthetic email outage');return {accepted:true};},alert:async()=>{},now,timeoutMs:100});
 assert.equal((await worker.processOne()).failure,'notification');assert.equal(markers,1);clock+=60000;
 assert.equal((await worker.processOne()).status,'completed');assert.equal(markers,1);assert.equal(sends,2);
});
test('an interrupted lease is not reclaimed until expiry',async()=>{
 await pool.query('UPDATE declaration_private.synthetic_withdrawal_tasks SET lease_token=$1,lease_until=$2,attempts=1 WHERE event_id=$3',[randomUUID(),new Date(clock+30000),event]);
 const worker=createSyntheticIntegrationProcessor({pool,markerStore:{putAndVerify:async()=>{}},notifyController:async()=>({accepted:true}),alert:async()=>{},now,timeoutMs:100});
 assert.equal((await worker.processOne()).status,'idle');clock+=30000;assert.equal((await worker.processOne()).status,'completed');
});
test('timeouts and alert failures remain visible, with capped retry exhaustion',async()=>{
 const worker=createSyntheticIntegrationProcessor({pool,markerStore:{putAndVerify:async()=>new Promise(()=>{})},notifyController:async()=>({accepted:false}),alert:async()=>{throw Error('unavailable');},now,timeoutMs:20,maxAttempts:2});
 const first=await worker.processOne();assert.equal(first.status,'retry');assert.equal(first.failure,'marker_and_notification');assert.equal(first.alertDelivered,false);
 clock+=60000;const last=await worker.processOne();assert.equal(last.status,'exhausted');
 clock+=86400000;assert.equal((await worker.processOne()).status,'idle');const row=(await pool.query('SELECT * FROM declaration_private.synthetic_withdrawal_tasks')).rows[0];assert.equal(row.attempts,2);assert.equal(row.last_error,'marker_and_notification');
});
test('two processors cannot claim the same live lease',async()=>{
 let release;const blocker=new Promise(r=>{release=r;});let entered;const started=new Promise(r=>{entered=r;});
 const worker=createSyntheticIntegrationProcessor({pool,markerStore:{putAndVerify:async()=>{entered();await blocker;}},notifyController:async()=>({accepted:true}),alert:async()=>{},now,timeoutMs:1000});
 const first=worker.processOne();await started;assert.equal((await worker.processOne()).status,'idle');release();assert.equal((await first).status,'completed');
});
test('synthetic worker wires the marker and configured controller adapter without cloud access',async()=>{
 const r2=fakeR2(), notices=[];const worker=createSyntheticIntegrationWorker({syntheticOnly:true,pool,r2:config(r2.request),mail:{sendSyntheticControllerNotification:async m=>{notices.push(m);return {accepted:true};}},alert:async()=>{},now,timeoutMs:100});
 assert.equal((await worker.processOne()).status,'completed');assert.equal(r2.items.size,1);assert.equal(notices[0].outcome,'live_deleted');
 assert.throws(()=>createSyntheticIntegrationWorker({syntheticOnly:false,pool,r2:config(r2.request),mail:{},alert:async()=>{}}));
});
test('health summary exposes overdue and exhausted counts without declaration numbers',async()=>{
 let health=await inspectSyntheticTaskHealth({pool,now,overdueMs:1000,maxAttempts:2});assert.equal(health.healthy,true);
 clock+=2000;health=await inspectSyntheticTaskHealth({pool,now,overdueMs:1000,maxAttempts:2});assert.equal(health.overdue,1);assert.equal(health.healthy,false);assert(!JSON.stringify(health).includes('000000000123'));
 await pool.query('UPDATE declaration_private.synthetic_withdrawal_tasks SET attempts=2');health=await inspectSyntheticTaskHealth({pool,now,overdueMs:1000,maxAttempts:2});assert.equal(health.exhausted,1);
});
test('retention remains dry-run and preserves old evidence when a backup or incident is uncertain',()=>{
 const x={now:'2026-12-31T00:00:00Z',backups:[{id:'old',snapshotAt:'2026-12-01T00:00:00Z',recoverable:true,exceptional:true}],withdrawals:[{id:'w',withdrawnAt:'2026-12-10T00:00:00Z'}],notifications:[{id:'n',createdAt:'2026-12-10T00:00:00Z',withdrawnAt:'2026-12-10T00:00:00Z'}],issuedNumbers:['000000000123'],inventoryVerified:true,openIncident:false};
 const p=planSyntheticRetention(x);assert.equal(p.mode,'dry_run');assert.equal(p.candidates.length,0);assert.throws(()=>planSyntheticRetention({...x,inventoryVerified:false}),/blocked/i);
});

test('withdrawal adapter confines synthetic staging markers to the isolated trial prefix',async()=>{
 const requests=[];const options=config(async req=>{requests.push(req);return req.method==='PUT'?{code:0,status:'200'}:{code:0,status:'200',body:Buffer.from('withdrawn\n')}});
 assert.throws(()=>createSyntheticR2WithdrawalNumberStore({...options,prefix:'../other/'}),/prefix/);
 const prefix='trials/snr-website-integration-v1/withdrawn/';
 await createSyntheticR2WithdrawalNumberStore({...options,prefix}).putAndVerify('000000000001');
 assert.deepEqual(requests.map(x=>x.prefix),[prefix,prefix]);
});
