'use strict';
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const { createService } = require('../service.cjs');
const { MockMail } = require('../mock-mail.cjs');
const { seedFixtures, VERSION } = require('../fixtures.cjs');
const { createSyntheticTaskProcessor, createSyntheticWithdrawalNumberStore } = require('../synthetic-three-layer-tasks.cjs');
const { reconcileKnownNumbers } = require('../synthetic-number-recovery.cjs');
const { planSyntheticRetention } = require('../synthetic-retention-policy.cjs');

const socket = process.env.SNR_THREE_LAYER_SOCKET;
if (!/^\/private\/tmp\/snr-three-layer-[A-Za-z0-9]+\/socket$/.test(socket || '')) throw new Error('Refusing non-isolated synthetic socket');
const pool = new Pool({host:socket,port:55483,user:'synthetic',database:'three_layer_synthetic_test'});
const adapter = {options:{connectionString:'postgresql://localhost:55483/three_layer_synthetic_test'},connect:()=>pool.connect()};
let mail, service;
const messages = () => [...mail.messages.values()];
const token = m => new URL(m.url).hash.slice(1).split('.').at(-1);
const input = {name:'Fabricated Test',email:'fabricated@example.test',affirmation:true,consent:true,declarationVersion:VERSION,consentVersion:VERSION};

before(async()=>{
 const {rows:[r]}=await pool.query('SELECT inet_server_addr() AS address,current_database() AS db');
 assert.equal(r.address,null); assert.equal(r.db,'three_layer_synthetic_test');
 for(const file of (await fs.readdir(path.join(__dirname,'../migrations'))).filter(x=>/^00[1-9]_.*\.up\.sql$/.test(x)).sort()) await pool.query(await fs.readFile(path.join(__dirname,'../migrations',file),'utf8'));
 await seedFixtures(pool);
});
beforeEach(async()=>{
 await pool.query('DROP TABLE IF EXISTS public.snr_synthetic_recovery_guard');
 await pool.query('TRUNCATE declaration_private.declarations,declaration_private.reference_reservations,declaration_private.pending_requests,declaration_private.audit_events,declaration_private.synthetic_withdrawal_tasks CASCADE');
 mail=new MockMail();
 const reserved=new Set(); const syntheticNumberRegister={isComplete:async()=>true,reserve:async n=>{if(reserved.has(n))return 'exists';reserved.add(n);return 'reserved';}};
 service=createService({pool,mail,encryptionKey:randomBytes(32),lookupKey:randomBytes(32),origin:'http://localhost:3099',syntheticOnly:true,syntheticThreeLayerTasks:true,syntheticNumberRegister});
});
after(async()=>pool.end());
async function signupAndToken(details=input){
 await service.register(details); const receipt=await service.confirm(token(messages().at(-1)),{issueSession:true});
 const card=await service.readCard(receipt.sessionToken); await service.requestAction({email:details.email,purpose:'withdrawal'});
 return {receipt,card,withdrawalToken:token(messages().at(-1))};
}
function fakeMarker(){
 const map=new Map(); let unavailable=false;
 return {map,setUnavailable(v){unavailable=v;},async putIfAbsent(n,v){if(unavailable)throw Error('offline');if(map.has(n))throw Error('exists');map.set(n,v);},async get(n){if(unavailable)throw Error('offline');return map.get(n);}};
}

test('withdrawal commits deletion and task despite marker outage; successful retry removes task',async()=>{
 const {receipt,card,withdrawalToken}=await signupAndToken();
 assert.equal((await service.redeemAction({token:withdrawalToken,purpose:'withdrawal',confirm:true})).status,'withdrawn');
 for(const table of ['declarations','confidential_details','card_credentials','card_sessions','card_material']) assert.equal(Number((await pool.query(`SELECT count(*) FROM declaration_private.${table}`)).rows[0].count),0);
 assert.equal((await service.verify(new URL(card.verificationUrl).hash.slice(1))).status,'unavailable');
 const transport=fakeMarker(); transport.setUnavailable(true); const notifications=[],alerts=[];
 const processor=createSyntheticTaskProcessor({pool,markerStore:createSyntheticWithdrawalNumberStore(transport),notifyController:async m=>{notifications.push(m);return {accepted:true};},alert:async a=>alerts.push(a)});
 assert.equal((await processor.processOne()).status,'retry');
 const row=(await pool.query('SELECT * FROM declaration_private.synthetic_withdrawal_tasks')).rows[0];
 assert.equal(row.public_reference,receipt.publicReference);assert.equal(row.last_error,'marker');assert(row.notification_accepted_at);assert.equal(notifications.length,1);assert.equal(alerts.length,1);
 transport.setUnavailable(false);assert.equal((await processor.processOne()).status,'completed');
 assert.equal(transport.map.get(receipt.publicReference),'withdrawn'); assert.equal(notifications.length,1);
 assert.equal(Number((await pool.query('SELECT count(*) FROM declaration_private.synthetic_withdrawal_tasks')).rows[0].count),0);
});
test('mail failure retries without duplicating a successful marker',async()=>{
 const {withdrawalToken}=await signupAndToken();await service.redeemAction({token:withdrawalToken,purpose:'withdrawal',confirm:true});
 const transport=fakeMarker();let fails=true;const processor=createSyntheticTaskProcessor({pool,markerStore:createSyntheticWithdrawalNumberStore(transport),notifyController:async()=>{if(fails)throw Error('offline');return {accepted:true};},alert:async()=>{}});
 assert.equal((await processor.processOne()).failure,'notification');assert.equal(transport.map.size,1);
 fails=false;assert.equal((await processor.processOne()).status,'completed');assert.equal(transport.map.size,1);
});
test('database deletion failure rolls back task and preserves active record even if external marker exists',async()=>{
 const {receipt,withdrawalToken}=await signupAndToken();const marker=fakeMarker();await createSyntheticWithdrawalNumberStore(marker).putAndVerify(receipt.publicReference);
 await pool.query("CREATE FUNCTION public.synthetic_block_delete() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'synthetic deletion failure'; END$$; CREATE TRIGGER synthetic_block_delete BEFORE DELETE ON declaration_private.declarations FOR EACH ROW EXECUTE FUNCTION public.synthetic_block_delete()");
 try {await assert.rejects(service.redeemAction({token:withdrawalToken,purpose:'withdrawal',confirm:true}),/synthetic deletion failure/);}
 finally {await pool.query('DROP TRIGGER synthetic_block_delete ON declaration_private.declarations; DROP FUNCTION public.synthetic_block_delete()');}
 assert.equal(Number((await pool.query('SELECT count(*) FROM declaration_private.declarations')).rows[0].count),1);
 assert.equal(Number((await pool.query('SELECT count(*) FROM declaration_private.synthetic_withdrawal_tasks')).rows[0].count),0);
 assert.equal(marker.map.get(receipt.publicReference),'withdrawn');
});
test('known withdrawal numbers reconcile only with guard and explicit available inventories, and stay blocked',async()=>{
 await signupAndToken(); const record=(await pool.query('SELECT id,public_reference FROM declaration_private.declarations')).rows[0];
 await pool.query('CREATE TABLE public.snr_synthetic_recovery_guard(blocked boolean NOT NULL DEFAULT true CHECK(blocked)); INSERT INTO public.snr_synthetic_recovery_guard DEFAULT VALUES');
 await assert.rejects(reconcileKnownNumbers({pool:adapter,withdrawalNumbers:[record.public_reference],issuedNumbers:[],evidenceAvailable:false,issuanceAvailable:true}),/blocked/i);
 await assert.rejects(reconcileKnownNumbers({pool:adapter,withdrawalNumbers:[record.public_reference],issuedNumbers:[],evidenceAvailable:true,issuanceAvailable:false}),/blocked/i);
 assert.equal(Number((await pool.query('SELECT count(*) FROM declaration_private.declarations')).rows[0].count),1);
 await assert.rejects(reconcileKnownNumbers({pool:adapter,withdrawalNumbers:[record.public_reference],issuedNumbers:[],evidenceAvailable:true,issuanceAvailable:true}),/missing from supplied number inventory/);
 assert.equal(Number((await pool.query('SELECT count(*) FROM declaration_private.declarations')).rows[0].count),1);
 const interrupted={options:adapter.options,connect:async()=>{const client=await pool.connect();return {query:async(sql,args)=>{if(sql.startsWith('INSERT INTO declaration_private.reference_reservations'))throw Error('synthetic interrupted write');return client.query(sql,args);},release:()=>client.release()};}};
 await assert.rejects(reconcileKnownNumbers({pool:interrupted,withdrawalNumbers:[record.public_reference],issuedNumbers:[record.public_reference,'000000000099'],evidenceAvailable:true,issuanceAvailable:true}),/interrupted write/);
 assert.equal(Number((await pool.query('SELECT count(*) FROM declaration_private.declarations')).rows[0].count),1);
 const result=await reconcileKnownNumbers({pool:adapter,withdrawalNumbers:[record.public_reference],issuedNumbers:[record.public_reference,'000000000099'],evidenceAvailable:true,issuanceAvailable:true});
 assert.equal(result.status,'blocked');assert.equal(result.knownWithdrawnRemoved,1);
 for(const table of ['declarations','confidential_details','card_credentials','card_sessions']) assert.equal(Number((await pool.query(`SELECT count(*) FROM declaration_private.${table}`)).rows[0].count),0);
 await assert.rejects(pool.query('INSERT INTO declaration_private.reference_reservations VALUES ($1)',['000000000099']),e=>e.code==='23505');
 assert.equal(Number((await pool.query('SELECT count(*) FROM public.snr_synthetic_recovery_guard WHERE blocked')).rows[0].count),1);
});
test('encrypted older backup reconciles later withdrawal and post-backup number in an isolated database',async()=>{
 const first=await signupAndToken();const second=await signupAndToken({...input,email:'second@example.test'});
 const tmp=await fs.mkdtemp(path.join(path.dirname(socket),'archive-'));const home=path.join(tmp,'gpg');await fs.mkdir(home,{mode:0o700});
 const dump=path.join(tmp,'synthetic.dump'), encrypted=path.join(tmp,'synthetic.dump.gpg');
 const pass=randomBytes(32).toString('hex')+'\n';const pg='/opt/homebrew/opt/postgresql@17/bin';
 const env={...process.env,PGHOST:socket,PGPORT:'55483',PGUSER:'synthetic'};
 function run(command,args,options={}){const r=spawnSync(command,args,{...options,encoding:null});if(r.status!==0)throw Error(`${path.basename(command)} failed: ${(r.stderr||'').toString().slice(0,300)}`);return r.stdout;}
 run(`${pg}/pg_dump`,['--format=custom','--no-owner','--no-privileges','--file',dump,'three_layer_synthetic_test'],{env});
 run('gpg',['--homedir',home,'--batch','--yes','--pinentry-mode','loopback','--passphrase-fd','0','--symmetric','--output',encrypted,dump],{input:pass});
 await fs.unlink(dump);
 await service.redeemAction({token:first.withdrawalToken,purpose:'withdrawal',confirm:true});
 const third=await signupAndToken({...input,email:'third@example.test'});
 const db=`recovery_${randomBytes(4).toString('hex')}_synthetic_test`;
 run(`${pg}/createdb`,[db],{env});
 const restored=new Pool({host:socket,port:55483,user:'synthetic',database:db});
 try {
  const plain=run('gpg',['--homedir',home,'--batch','--pinentry-mode','loopback','--passphrase-fd','0','--decrypt',encrypted],{input:pass});
  run(`${pg}/pg_restore`,['--single-transaction','--exit-on-error','--no-owner','--no-privileges',`--dbname=${db}`],{env,input:plain});
  await restored.query('CREATE TABLE public.snr_synthetic_recovery_guard(blocked boolean NOT NULL DEFAULT true CHECK(blocked)); INSERT INTO public.snr_synthetic_recovery_guard DEFAULT VALUES');
  const result=await reconcileKnownNumbers({pool:{options:{connectionString:`postgresql://localhost:55483/${db}`},connect:()=>restored.connect()},withdrawalNumbers:[first.receipt.publicReference],issuedNumbers:[first.receipt.publicReference,second.receipt.publicReference,third.receipt.publicReference],evidenceAvailable:true,issuanceAvailable:true});
  assert.equal(result.status,'blocked');
  const active=(await restored.query('SELECT public_reference FROM declaration_private.declarations')).rows.map(x=>x.public_reference);
  assert.deepEqual(active,[second.receipt.publicReference]);
  for(const table of ['confidential_details','card_credentials','card_sessions','card_material']) assert.equal(Number((await restored.query(`SELECT count(*) FROM declaration_private.${table}`)).rows[0].count),1);
  const numbers=(await restored.query('SELECT public_reference FROM declaration_private.reference_reservations')).rows.map(x=>x.public_reference);
  assert(numbers.includes(third.receipt.publicReference)); assert.equal(numbers.length,3);
  await assert.rejects(restored.query('INSERT INTO declaration_private.reference_reservations VALUES ($1)',[third.receipt.publicReference]),e=>e.code==='23505');
 } finally {await restored.end();}
});
test('loss before external withdrawal evidence never permits restored service to reopen',async()=>{
 const first=await signupAndToken();
 const pg='/opt/homebrew/opt/postgresql@17/bin';
 const env={...process.env,PGHOST:socket,PGPORT:'55483',PGUSER:'synthetic'};
 const run=(program,args,opts={})=>{const r=spawnSync(program,args,{...opts,env,encoding:null});if(r.status!==0)throw Error(`${path.basename(program)} failed`);return r.stdout;};
 const backup=run(`${pg}/pg_dump`,['--format=custom','--no-owner','--no-privileges','three_layer_synthetic_test']);
 await service.redeemAction({token:first.withdrawalToken,purpose:'withdrawal',confirm:true});
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM declaration_private.synthetic_withdrawal_tasks')).rows[0].n,1);
 // Simulate loss of the database before its task reached either independent sink.
 const db=`lost_evidence_${randomBytes(4).toString('hex')}_synthetic_test`;
 run(`${pg}/createdb`,[db]);
 run(`${pg}/pg_restore`,['--single-transaction','--exit-on-error','--no-owner','--no-privileges',`--dbname=${db}`],{input:backup});
 const restored=new Pool({host:socket,port:55483,user:'synthetic',database:db});
 try {
  await restored.query('CREATE TABLE public.snr_synthetic_recovery_guard(blocked boolean NOT NULL DEFAULT true CHECK(blocked)); INSERT INTO public.snr_synthetic_recovery_guard DEFAULT VALUES');
  const adapter={options:{connectionString:`postgresql://localhost:55483/${db}`},connect:()=>restored.connect()};
  const outcome=await reconcileKnownNumbers({pool:adapter,withdrawalNumbers:[],issuedNumbers:[first.receipt.publicReference],evidenceAvailable:true,issuanceAvailable:true});
  assert.equal(outcome.status,'blocked');
  assert.equal((await restored.query('SELECT count(*)::int AS n FROM declaration_private.declarations')).rows[0].n,1);
  const app=createService({pool:restored,mail:new MockMail(),encryptionKey:randomBytes(32),lookupKey:randomBytes(32),origin:'http://localhost:3099',syntheticOnly:true});
  await assert.rejects(app.verify(new URL(first.card.verificationUrl).hash.slice(1)),/Synthetic recovery remains blocked/);
  await assert.rejects(app.register(input),/Synthetic recovery remains blocked/);
 } finally {await restored.end();}
});
test('create-once marker handles lost acknowledgements only after readback',async()=>{
 const map=new Map(); const store=createSyntheticWithdrawalNumberStore({putIfAbsent:async(n,v)=>{map.set(n,v);throw Error('lost acknowledgement');},get:async n=>map.get(n)});
 await store.putAndVerify('000000000001');
 const absent=createSyntheticWithdrawalNumberStore({putIfAbsent:async()=>{throw Error('offline');},get:async()=>undefined});
 await assert.rejects(absent.putAndVerify('000000000001'),/uncertain/);
});
test('an unaccepted notification remains pending and emits an alert',async()=>{
 const {withdrawalToken}=await signupAndToken();await service.redeemAction({token:withdrawalToken,purpose:'withdrawal',confirm:true});
 const alerts=[];const processor=createSyntheticTaskProcessor({pool,markerStore:createSyntheticWithdrawalNumberStore(fakeMarker()),notifyController:async()=>({accepted:false}),alert:async a=>alerts.push(a)});
 assert.equal((await processor.processOne()).failure,'notification');
 const row=(await pool.query('SELECT * FROM declaration_private.synthetic_withdrawal_tasks')).rows[0];assert.equal(row.notification_accepted_at,null);assert.equal(alerts.length,1);
});
test('retention keeps evidence while an old or exceptional recoverable backup remains',()=>{
 const common={now:'2026-12-31T00:00:00Z',withdrawals:[{id:'w',withdrawnAt:'2026-12-15T00:00:00Z'}],notifications:[{id:'n',createdAt:'2026-12-15T00:00:00Z',withdrawnAt:'2026-12-15T00:00:00Z'}],issuedNumbers:['000000000001'],inventoryVerified:true,openIncident:false};
 let plan=planSyntheticRetention({...common,backups:[{id:'manual',snapshotAt:'2026-12-14T00:00:00Z',recoverable:true,exceptional:true}]});
 assert(!plan.candidates.some(x=>x.kind==='withdrawal'||x.kind==='notification'||x.kind==='issued_number'));
 plan=planSyntheticRetention({...common,backups:[{id:'old',snapshotAt:'2026-12-14T00:00:00Z',recoverable:true,exceptional:false},{id:'recent',snapshotAt:'2026-12-30T00:00:00Z',recoverable:true,exceptional:false}]});
 assert(plan.candidates.some(x=>x.kind==='backup'));assert(!plan.candidates.some(x=>x.kind==='withdrawal'));
 plan=planSyntheticRetention({...common,backups:[]});assert(plan.candidates.some(x=>x.kind==='withdrawal'));assert(plan.candidates.some(x=>x.kind==='notification'));assert(plan.retained.some(x=>x.kind==='issued_number'));
 assert(!planSyntheticRetention({...common,backups:[],openIncident:true}).candidates.length);
 assert.throws(()=>planSyntheticRetention({...common,backups:[],inventoryVerified:false}),/blocked/i);
});
