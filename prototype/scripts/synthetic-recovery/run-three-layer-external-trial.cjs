'use strict';
// Manually invoked, explicitly approved test only; no scheduler or cleanup.
// Two fabricated references, one controlled inbox, one R2 synthetic prefix.
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { Pool } = require('pg');
const base = path.resolve(__dirname,'../..');
const { createService } = require(path.join(base,'service.cjs'));
const { MockMail } = require(path.join(base,'mock-mail.cjs'));
const { seedFixtures, VERSION } = require(path.join(base,'fixtures.cjs'));
const { ResendTestMail } = require(path.join(base,'resend-mail.cjs'));
const { createSyntheticR2WithdrawalNumberStore } = require(path.join(base,'synthetic-r2-withdrawal-number-store.cjs'));
const { createSyntheticIntegrationProcessor } = require(path.join(base,'synthetic-integration-tasks.cjs'));
const references = ['497869474422','271357998054'];
const socket = process.env.SNR_TRIAL_SOCKET || '';
const simulated = process.env.SNR_TRIAL_MODE === 'simulation';
const mailbox = simulated ? 'synthetic-controller@example.com' : (process.env.SNR_TRIAL_MAILBOX || '');
const sender = simulated ? 'synthetic@mailer.example.org' : (process.env.SNR_TRIAL_SENDER || '');
let stage = 'configuration';
if ((!simulated && (process.env.SNR_TRIAL_MODE !== 'external' || process.env.SNR_EXTERNAL_TRIAL_APPROVED !== 'yes')) || !/^\/private\/tmp\/snr-external-trial-[A-Za-z0-9]+\/socket$/.test(socket) || !mailbox || !sender) throw Error('Explicit approval and isolated local test configuration required');

async function secret(prompt) {
  if (!process.stdin.isTTY) throw Error('An interactive local terminal is required');
  process.stdout.write(prompt); const stdin=process.stdin, wasRaw=stdin.isRaw;
  stdin.setRawMode(true); stdin.resume(); let value='';
  return new Promise((resolve,reject)=>{
    const finish=(err)=>{stdin.removeListener('data',onData);stdin.setRawMode(Boolean(wasRaw));stdin.pause();process.stdout.write('\n');err?reject(err):resolve(value);};
    function onData(buf){for(const ch of buf.toString('utf8')){if(ch==='\u0003'){finish(Error('cancelled'));return;}if(ch==='\r'||ch==='\n'){finish();return;}if(ch==='\u007f'||ch==='\b')value=value.slice(0,-1);else value+=ch;}}
    stdin.on('data',onData);
  });
}
async function main(){
 const stored=simulated ? {RESEND_TEST_ALLOWLIST:mailbox,RESEND_FROM:sender,RESEND_API_KEY:'re_'+('x'.repeat(20)),RESEND_DOMAIN_ID:'11111111-1111-4111-8111-111111111111',RESEND_TRANSPORT_ID:'22222222-2222-4222-8222-222222222222'} : JSON.parse(await readFile('/Users/david/Documents/new-radicals-site/.worktrees/declaration-prototype/prototype/.local/resend.json','utf8'));
 const allowed=(stored.RESEND_TEST_ALLOWLIST||'').split(',').map(s=>s.trim().toLowerCase());
 if(sender!==stored.RESEND_FROM||!allowed.includes(mailbox.toLowerCase()))throw Error('Approved sender or mailbox does not match existing synthetic configuration');
 stage='credential entry';
 const account=simulated?'a'.repeat(32):(await secret('Cloudflare account ID (hidden): ')).trim();
 const accessKey=simulated?'A'.repeat(20):(await secret('Synthetic backup-bucket access key ID (hidden): ')).trim();
 const secretKey=simulated?'B'.repeat(32):(await secret('Synthetic backup-bucket secret access key (hidden): ')).trim();
 const pool=new Pool({host:socket,port:55484,user:'synthetic',database:'external_trial_synthetic_test'});
 try {
  stage='isolated database preparation';
  const {rows:[check]}=await pool.query('SELECT inet_server_addr() AS addr,current_database() AS db');
  if(check.addr!==null||check.db!=='external_trial_synthetic_test')throw Error('Database is not isolated');
  for(const file of (await require('node:fs/promises').readdir(path.join(base,'migrations'))).filter(n=>/^(00[1-9]|010)_.*\.up\.sql$/.test(n)).sort())await pool.query(await readFile(path.join(base,'migrations',file),'utf8'));
  await seedFixtures(pool);
  const fakeMail=new MockMail(), allocated=new Set();let index=0, clock=Date.now();
  const register={isComplete:async()=>true,reserve:async n=>{if(allocated.has(n))return 'exists';allocated.add(n);return 'reserved';}};
  const service=createService({pool,mail:fakeMail,encryptionKey:randomBytes(32),lookupKey:randomBytes(32),origin:'http://localhost:3099',syntheticOnly:true,syntheticThreeLayerTasks:true,syntheticNumberRegister:register,makeReference:()=>references[index++],now:()=>new Date(clock)});
  const messages=()=>[...fakeMail.messages.values()];const token=m=>new URL(m.url).hash.slice(1).split('.').at(-1);
  for(let i=0;i<2;i++){
   const email=`fabricated${i+1}@example.test`;
   await service.register({name:`Fabricated Trial ${i+1}`,email,affirmation:true,consent:true,declarationVersion:VERSION,consentVersion:VERSION});
   const receipt=await service.confirm(token(messages().at(-1)),{issueSession:true});
   if(receipt.publicReference!==references[i])throw Error('Unexpected synthetic reference');
   await service.requestAction({email,purpose:'withdrawal'});
   await service.redeemAction({token:token(messages().at(-1)),purpose:'withdrawal',confirm:true});
   clock+=1000; // local fabricated event clock only
  }
  await pool.query('CREATE TABLE public.snr_synthetic_recovery_guard(blocked boolean NOT NULL DEFAULT true CHECK(blocked)); INSERT INTO public.snr_synthetic_recovery_guard DEFAULT VALUES');
  const fakeObjects=new Map();
  const fakeRequest=async({method,number,body})=>{if(method==='PUT'){if(fakeObjects.has(number))return {code:0,status:'412'};fakeObjects.set(number,Buffer.from(body));return {code:0,status:'200'};}return fakeObjects.has(number)?{code:0,status:'200',body:fakeObjects.get(number)}:{code:0,status:'404',body:Buffer.alloc(0)};};
  const fakeFetch=async(url)=>Response.json(url.includes('/domains/')?{id:stored.RESEND_DOMAIN_ID,name:'mailer.example.org',status:'verified',open_tracking:false,click_tracking:false,capabilities:{sending:'enabled'}}:{id:'44444444-4444-4444-8444-444444444444'});
  const mail=new ResendTestMail({apiKey:stored.RESEND_API_KEY,from:sender,replyTo:stored.RESEND_REPLY_TO,domainId:stored.RESEND_DOMAIN_ID,transportId:stored.RESEND_TRANSPORT_ID,origin:'http://localhost:3099',syntheticOnly:true,allowedRecipients:mailbox,controllerTestRecipient:mailbox,...(simulated?{fetchImpl:fakeFetch,requestIntervalMs:0}:{})});
  const realStore=createSyntheticR2WithdrawalNumberStore({account,accessKey,secretKey,syntheticOnly:true,...(simulated?{requestImpl:fakeRequest}:{})});
  let faultInjected=false, firstCreated=false, secondCreated=false, notices=0;
  const alertEvents=[];
  const markerStore={putAndVerify:async(n,options)=>{
    if(n===references[1]&&!faultInjected){faultInjected=true;throw Error('deliberate simulated R2 outage');}
    const r=await realStore.putAndVerify(n,options);
    if(n===references[0])firstCreated=r.created;
    if(n===references[1])secondCreated=r.created;
    if(!r.created)throw Error('A planned new synthetic marker already exists or its outcome is uncertain');
    return r;
  }};
  const processor=createSyntheticIntegrationProcessor({pool,markerStore,notifyController:async m=>{const out=await mail.sendSyntheticControllerNotification(m);notices++;return out;},alert:async a=>{alertEvents.push({type:a.type,action:a.action,exhausted:a.exhausted});console.log('Synthetic failure alert observed locally:',a.action);},now:()=>new Date(clock)});
  stage='first marker and controller notification';
  let r=await processor.processOne();if(r.status!=='completed'||!firstCreated)throw Error('First synthetic marker or notification did not complete');
  console.log(`First synthetic withdrawal: ${simulated?'simulated':'real'} marker created, read back, and notification accepted.`);
  stage='create-once collision and readback';
  const collision=await realStore.putAndVerify(references[0]);if(collision.created!==false||collision.verified!==true)throw Error('Create-once collision was not verified');
  console.log(`${simulated?'Simulated':'Real'} R2 create-once collision and readback verified.`);
  stage='deliberate failure and second notification';
  r=await processor.processOne();if(r.status!=='retry'||r.failure!=='marker'||alertEvents.length!==1)throw Error('Simulated failure was not recorded and alerted');
  const pending=(await pool.query('SELECT last_error,notification_accepted_at FROM declaration_private.synthetic_withdrawal_tasks')).rows;
  if(pending.length!==1||pending[0].last_error!=='marker'||!pending[0].notification_accepted_at)throw Error('Simulated failure was not retained correctly');
  clock+=61000; // advance only the test clock; no real scheduler or one-minute wait.
  stage='bounded retry and recovery guard';
  r=await processor.processOne();if(r.status!=='completed'||!secondCreated||notices!==2)throw Error('Retry or notification result unexpected');
  const {rows:[summary]}=await pool.query('SELECT (SELECT count(*)::int FROM declaration_private.synthetic_withdrawal_tasks) AS pending,(SELECT count(*)::int FROM public.snr_synthetic_recovery_guard WHERE blocked) AS blocked,(SELECT count(*)::int FROM declaration_private.declarations) AS declarations');
  if(summary.pending!==0||summary.blocked!==1||summary.declarations!==0)throw Error('Synthetic cleanup or recovery guard check failed');
  console.log(`Simulated first R2 failure recorded; one bounded retry succeeded using ${simulated?'simulated':'real'} R2.`);
  console.log(`${simulated?'Simulated':'Two synthetic'} notifications accepted; inbox delivery must be checked separately.`);
  console.log('Recovery guard remains present; retention remains dry-run.');
 } finally { await pool.end(); }
}
main().catch(e=>{console.error(simulated ? `Local simulated trial stopped: ${e.message}` : `Synthetic trial stopped during ${stage}. No credentials or provider responses are displayed.`);process.exitCode=1;});
