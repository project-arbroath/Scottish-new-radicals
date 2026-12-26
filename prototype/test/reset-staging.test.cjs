'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');const {readFile,readdir}=require('node:fs/promises');const path=require('node:path');const {Pool}=require('pg');
const socket=process.env.SNR_THREE_LAYER_SOCKET;
if(!/^\/private\/tmp\/snr-three-layer-[A-Za-z0-9]+\/socket$/.test(socket||'')) throw Error('Disposable local synthetic socket required');
test('candidate reset clears only the observed synthetic records, preserves reservations, and rejects unexpected data',async()=>{
 const pool=new Pool({host:socket,port:55483,user:'synthetic',database:'reset_synthetic_test'});const c=await pool.connect();
 try {
  await c.query('CREATE ROLE declaration_staging_runtime NOLOGIN');
  const dir=path.join(__dirname,'../migrations');
  for(const f of (await readdir(dir)).filter(x=>/^00[1-7]_.*\.up\.sql$/.test(x)).sort()) await c.query(await readFile(path.join(dir,f),'utf8'));
  for(const table of ['declaration_versions','consent_versions'])await c.query(`INSERT INTO declaration_private.${table} VALUES('synthetic-v1','test',$1)`,[randomBytes(32)]);
  const ids=[],sessions=[];
  for(let i=0;i<5;i++){
   const id=randomUUID(),ref=String(i+1).padStart(12,'0');ids.push(id);
   await c.query('INSERT INTO declaration_private.reference_reservations VALUES($1)',[ref]);
   await c.query("INSERT INTO declaration_private.declarations VALUES($1,$2,now(),'email','withdrawn','synthetic-v1','synthetic-v1','explicit_checkbox_and_confirmation',now())",[id,ref]);
   await c.query('INSERT INTO declaration_private.card_credentials(credential_digest,declaration_id,created_at) VALUES($1,$2,now())',[randomBytes(32),id]);
  }
  for(let i=0;i<8;i++){
   const id=ids[i%5],session=randomBytes(32),action=randomBytes(32);sessions.push(session);
   await c.query("INSERT INTO declaration_private.card_sessions(session_digest,declaration_id,created_at,expires_at) VALUES($1,$2,now(),now()+interval '1 hour')",[session,id]);
   await c.query("INSERT INTO declaration_private.action_tokens(token_digest,declaration_id,purpose,created_at,expires_at,consumed_at) VALUES($1,$2,'withdrawal',now(),now()+interval '1 hour',now())",[action,id]);
   await c.query("INSERT INTO declaration_private.lifecycle_outbox(request_id,token_digest,encrypted_message,status) VALUES($1,$2,NULL,'sent')",[randomUUID(),action]);
  }
  for(let i=0;i<3;i++)await c.query("INSERT INTO declaration_private.installation_transfers VALUES($1,$2,$3,now(),now()+interval '1 hour',NULL)",[randomBytes(32),sessions[i],ids[i]]);
  await c.query("INSERT INTO declaration_private.audit_events VALUES($1,now(),'withdrawal','service','success')",[randomUUID()]);
  const reset=await readFile(path.join(__dirname,'../staging/reset-observed-synthetic.sql'),'utf8');
  await c.query('ALTER ROLE declaration_staging_runtime LOGIN');
  await assert.rejects(c.query(reset),/writer is not fenced/);await c.query('ROLLBACK');
  await c.query('ALTER ROLE declaration_staging_runtime NOLOGIN');
  await c.query(reset);await c.query(reset);
  for(const table of ['declarations','card_credentials','card_sessions','action_tokens','installation_transfers','lifecycle_outbox'])assert.equal((await c.query(`SELECT count(*)::int n FROM declaration_private.${table}`)).rows[0].n,0);
  assert.equal((await c.query('SELECT count(*)::int n FROM declaration_private.reference_reservations')).rows[0].n,5);
  assert.equal((await c.query('SELECT count(*)::int n FROM declaration_private.audit_events')).rows[0].n,1);
  await c.query("INSERT INTO declaration_private.declarations VALUES($1,'000000000001',now(),'email','active','synthetic-v1','synthetic-v1','explicit_checkbox_and_confirmation',now())",[randomUUID()]);
  await assert.rejects(c.query(reset),/inventory changed/);await c.query('ROLLBACK');
  assert.equal((await c.query('SELECT count(*)::int n FROM declaration_private.declarations')).rows[0].n,1);
  await c.query('DELETE FROM declaration_private.declarations');
  await c.query('CREATE TABLE public.snr_synthetic_recovery_guard (blocked boolean)');
  await assert.rejects(c.query(reset),/Recovery guard is present/);await c.query('ROLLBACK');
  await c.query('DROP TABLE public.snr_synthetic_recovery_guard');
  await c.query('CREATE TABLE declaration_private.synthetic_withdrawal_tasks (event_id uuid)');
  await assert.rejects(c.query(reset),/withdrawal-evidence table exists/);await c.query('ROLLBACK');
 } finally {c.release();await pool.end();}
});
