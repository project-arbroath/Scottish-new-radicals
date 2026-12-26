'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {readdir,readFile}=require('node:fs/promises');
const path=require('node:path');
const {Pool}=require('pg');
const {MockMail}=require('../mock-mail.cjs');
const {VERSION,seedFixtures}=require('../fixtures.cjs');
const {createDemoServer}=require('../demo.cjs');
const {createSyntheticPreparedRuntime}=require('../synthetic-prepared-runtime.cjs');
const {createStagingRuntime}=require('../staging/runtime.cjs');
const socket=process.env.SNR_THREE_LAYER_SOCKET;
if(!/^\/private\/tmp\/snr-three-layer-[A-Za-z0-9]+\/socket$/.test(socket||''))throw Error('Isolated synthetic socket required');
const pool=new Pool({host:socket,port:55483,user:'synthetic',database:'prepared_routes_synthetic_test'});
const mail=new MockMail(), numbers=new Set(), markers=new Map(), sent=new Set(), alerts=[];
let server,origin,runtime,clock=new Date('2026-12-22T12:00:00Z'),markerFailure=false; const calls=[];
mail.sendSyntheticControllerNotification=async m=>{sent.add(m.idempotencyKey);return {accepted:true}};
const credentials={account:'a'.repeat(32),accessKey:'A'.repeat(20),secretKey:'B'.repeat(32)};
const numberR2={...credentials,requestImpl:async ({method,number})=>{calls.push(`number-${method}`);if(method==='HEAD')return {code:0,status:numbers.has(number)?'200':'404'};if(numbers.has(number))return {code:0,status:'412'};numbers.add(number);return {code:0,status:'200'}}};
const withdrawalR2={...credentials,requestImpl:async ({method,number,body})=>{calls.push(`withdrawal-${method}`);if(markerFailure)throw Error('simulated outage');if(method==='PUT'){if(markers.has(number))return {code:0,status:'412'};markers.set(number,Buffer.from(body));return {code:0,status:'200'}}return {code:0,status:markers.has(number)?'200':'404',body:markers.get(number)}}};
let post;const messages=()=>[...mail.messages.values()], token=m=>new URL(m.url).hash.slice(1).split('.').at(-1);
const input={name:'Prepared Synthetic',email:'prepared@example.test',affirmation:true,consent:true,declarationVersion:VERSION,consentVersion:VERSION};
const keys={encryptionKey:randomBytes(32),lookupKey:randomBytes(32)};
function create(verifyCompleteness,validateTrialIdentity){return createSyntheticPreparedRuntime({syntheticOnly:true,pool,mail,origin,...keys,numberR2,withdrawalR2,verifyCompleteness,validateTrialIdentity,alert:async e=>alerts.push(e.action),now:()=>clock,enforceEmailAbuse:false})}
before(async()=>{
 for(const f of (await readdir(path.join(__dirname,'../migrations'))).filter(x=>/^(00[1-9]|010)_.*\.up\.sql$/.test(x)).sort())await pool.query(await readFile(path.join(__dirname,'../migrations',f),'utf8'));
 await seedFixtures(pool);
 server=createDemoServer({service:new Proxy({}, {get(_t,k){return (...a)=>runtime.service[k](...a);}}),mail});await new Promise(r=>server.listen(0,'127.0.0.1',r));origin=`http://127.0.0.1:${server.address().port}`;
 post=(route,data,cookie)=>fetch(`${origin}/api/${route}`,{method:'POST',headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(data)});
});
after(async()=>{if(server)await new Promise(r=>server.close(r));await pool.end()});
test('missing independent completeness evidence blocks issuance before any R2 operation',async()=>{
 runtime=create();assert.equal((await post('register',input)).status,202);
 assert.equal((await post('confirm',{token:token(messages()[0]),confirm:true})).status,503);
 assert.deepEqual(calls,[]);assert.equal((await pool.query('SELECT count(*)::int AS n FROM declaration_private.declarations')).rows[0].n,0);
 assert.throws(()=>createStagingRuntime(),/not yet authorised or ready/);
});
test('identity restrictions apply to registration and previously queued confirmations',async()=>{
 runtime=create(async()=>true,()=>false);
 assert.equal((await post('register',input)).status,400);
 assert.equal((await post('confirm',{token:token(messages()[0]),confirm:true})).status,503);
 assert.deepEqual(calls,[]);assert.equal((await pool.query('SELECT count(*)::int AS n FROM declaration_private.declarations')).rows[0].n,0);
});
test('normal routes call the R2 adapters and controller worker with simulated providers',async()=>{
 // Known empty fake inventory in this test fixture only; not a recovery proof.
 runtime=create(async()=>true);
 const res=await post('confirm',{token:token(messages()[0]),confirm:true});assert.equal(res.status,200);
 const cookie=res.headers.get('set-cookie').split(';')[0];const card=await (await post('card',{},cookie)).json();
 assert(numbers.has(card.publicReference));assert(calls.includes('number-PUT'));
 assert.equal((await post('request-action',{email:input.email,purpose:'withdrawal'})).status,202);
 markerFailure=true;const withdrawal=await post('redeem-action',{token:token(messages().at(-1)),purpose:'withdrawal',confirm:true});
 assert.equal(withdrawal.status,200);assert.equal((await withdrawal.json()).status,'withdrawn');
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM declaration_private.declarations')).rows[0].n,0);
 assert.deepEqual(alerts,['marker']);assert.equal(sent.size,1);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM declaration_private.synthetic_withdrawal_tasks')).rows[0].n,1);
 markerFailure=false;clock=new Date(+clock+61000);assert.equal((await runtime.processOne()).status,'completed');
 assert.equal(markers.get(card.publicReference).toString(),'withdrawn\n');assert.equal(sent.size,1);
 assert.deepEqual(calls.slice(-2),['withdrawal-PUT','withdrawal-GET']);
});
