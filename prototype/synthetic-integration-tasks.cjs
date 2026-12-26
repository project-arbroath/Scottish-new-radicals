'use strict';
// Synthetic-only. Requires separately approved scheduler and scoped adapters.
const { randomUUID } = require('node:crypto');
function createSyntheticIntegrationProcessor({ pool, markerStore, notifyController, alert, now = () => new Date(), timeoutMs = 5000, maxAttempts = 5 }) {
  if (!pool || typeof markerStore?.putAndVerify !== 'function' || typeof notifyController !== 'function' || typeof alert !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs<10 || timeoutMs>5000 || !Number.isInteger(maxAttempts) || maxAttempts<1 || maxAttempts>5) throw new Error('Invalid synthetic processor configuration');
  async function bounded(fn) {
    const controller=new AbortController();let timer;
    try { return await Promise.race([Promise.resolve().then(()=>fn(controller.signal)),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('synthetic action timeout'));},timeoutMs);})]); }
    finally {clearTimeout(timer);}
  }
  async function processOne() {
    const client=await pool.connect(), lease=randomUUID(); let task;
    try {
      await client.query('BEGIN');
      const stamp=now();
      const {rows:[row]}=await client.query(`SELECT * FROM declaration_private.synthetic_withdrawal_tasks
        WHERE attempts<$1 AND (next_attempt_at IS NULL OR next_attempt_at<=$2) AND (lease_until IS NULL OR lease_until<=$2)
        ORDER BY requested_at,event_id FOR UPDATE SKIP LOCKED LIMIT 1`,[maxAttempts,stamp]);
      if(!row){await client.query('COMMIT');return {status:'idle'};}
      const {rows:[claimed]}=await client.query(`UPDATE declaration_private.synthetic_withdrawal_tasks SET lease_token=$2,lease_until=$3,attempts=attempts+1 WHERE event_id=$1 RETURNING *`,[row.event_id,lease,new Date(+stamp+30000)]);
      task=claimed;await client.query('COMMIT');
    }catch(e){try{await client.query('ROLLBACK');}catch{}throw e;}finally{client.release();}
    let markerDone=Boolean(task.marker_recorded_at),mailDone=Boolean(task.notification_accepted_at), failure=null;
    if(!markerDone){try{await bounded(signal=>markerStore.putAndVerify(task.public_reference,{signal}));markerDone=true;}catch{failure='marker';}}
    if(!mailDone){try{const r=await bounded(signal=>notifyController({publicReference:task.public_reference,requestedAt:task.requested_at,outcome:'live_deleted',idempotencyKey:task.event_id,signal}));if(r?.accepted!==true)throw Error('not accepted');mailDone=true;}catch{failure=failure?'marker_and_notification':'notification';}}
    const stamp=now();let result;
    if(markerDone&&mailDone){
      result=await pool.query('DELETE FROM declaration_private.synthetic_withdrawal_tasks WHERE event_id=$1 AND lease_token=$2 RETURNING event_id',[task.event_id,lease]);
    }else{
      const delay=Math.min(15*60000,60000*2**(task.attempts-1));
      result=await pool.query(`UPDATE declaration_private.synthetic_withdrawal_tasks SET
        marker_recorded_at=CASE WHEN $3 THEN COALESCE(marker_recorded_at,$5) ELSE marker_recorded_at END,
        notification_accepted_at=CASE WHEN $4 THEN COALESCE(notification_accepted_at,$5) ELSE notification_accepted_at END,
        last_error=$6,next_attempt_at=$7,lease_token=NULL,lease_until=NULL
        WHERE event_id=$1 AND lease_token=$2 RETURNING event_id`,[task.event_id,lease,markerDone,mailDone,stamp,failure,new Date(+stamp+delay)]);
    }
    if(!result.rowCount)throw new Error('Synthetic task lease lost; outcome uncertain');
    let alertDelivered=null;
    if(failure){try{await bounded(signal=>alert({type:'synthetic_withdrawal_action_failed',action:failure,exhausted:task.attempts>=maxAttempts,signal}));alertDelivered=true;}catch{alertDelivered=false;}}
    return {status:failure?(task.attempts>=maxAttempts?'exhausted':'retry'):'completed',failure,alertDelivered};
  }
  return {processOne};
}
module.exports={createSyntheticIntegrationProcessor};
