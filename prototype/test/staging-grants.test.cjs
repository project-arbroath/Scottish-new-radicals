'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFile,readdir}=require('node:fs/promises');
const path=require('node:path');
const {Pool}=require('pg');
const socket=process.env.SNR_THREE_LAYER_SOCKET;
if(!/^\/private\/tmp\/snr-three-layer-[A-Za-z0-9]+\/socket$/.test(socket||''))throw Error('Isolated synthetic socket required');
test('restricted staging role can maintain withdrawal tasks and delete declarations without schema ownership',async()=>{
 const pool=new Pool({host:socket,port:55483,user:'synthetic',database:'staging_grants_synthetic_test'});
 const c=await pool.connect();
 try {
  for(const f of (await readdir(path.join(__dirname,'../migrations'))).filter(x=>/^(00[1-9]|010)_.*\.up\.sql$/.test(x)).sort()) await c.query(await readFile(path.join(__dirname,'../migrations',f),'utf8'));
  await c.query('CREATE ROLE declaration_trial_runtime NOLOGIN');
  await c.query(await readFile(path.join(__dirname,'../staging/grants.sql'),'utf8'));
  await c.query(await readFile(path.join(__dirname,'../staging/shared-budget.sql'),'utf8'));
  const setup=await readFile(path.join(__dirname,'../staging/trial-permissions-and-budget.sql'),'utf8');
  await c.query(setup);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM public.synthetic_trial_request_budget')).rows[0].n,6);
  await assert.rejects(c.query(setup), e=>e.code==='23505');
  await c.query('ROLLBACK');
  await c.query('SET ROLE declaration_trial_runtime');
  const id='11111111-1111-4111-8111-111111111111';
  await c.query("INSERT INTO declaration_private.synthetic_withdrawal_tasks(event_id,public_reference,requested_at) VALUES($1,'000000000001',now())",[id]);
  assert.equal((await c.query('UPDATE declaration_private.synthetic_withdrawal_tasks SET attempts=1 WHERE event_id=$1',[id])).rowCount,1);
  assert.equal((await c.query('DELETE FROM declaration_private.synthetic_withdrawal_tasks WHERE event_id=$1',[id])).rowCount,1);
  await c.query('DELETE FROM declaration_private.declarations WHERE false');
  assert.equal((await c.query("SELECT public.consume_synthetic_trial_attempt('snr-website-integration-v1','r2_put') AS n")).rows[0].n,1);
  await assert.rejects(c.query('UPDATE public.synthetic_trial_request_budget SET used=0'),e=>e.code==='42501');
  await assert.rejects(c.query('ALTER TABLE declaration_private.synthetic_withdrawal_tasks ADD COLUMN forbidden text'),e=>e.code==='42501');
 } finally {await c.query('RESET ROLE');c.release();await pool.end();}
});
