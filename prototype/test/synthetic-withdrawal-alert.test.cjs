'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createSyntheticWithdrawalAlert}=require('../synthetic-withdrawal-alert.cjs');
test('withdrawal alert sends fixed generic code only and propagates provider failures',async()=>{
 const calls=[];let fail=false;
 const alert=createSyntheticWithdrawalAlert({syntheticOnly:true,sender:{send:async(code,id)=>{calls.push({code,id});if(fail)throw Error('offline');return {status:'accepted'}}}});
 await alert({type:'synthetic_withdrawal_action_failed',action:'marker',publicReference:'000000000001'});
 assert.equal(calls[0].code,'withdrawal_failed');assert.match(calls[0].id,/^[0-9a-f-]{36}$/);assert(!JSON.stringify(calls).includes('000000000001'));
 fail=true;await assert.rejects(alert({type:'synthetic_withdrawal_processor_failed'}),/offline/);
 await assert.rejects(alert({type:'unknown'}),/Invalid/);
 assert.throws(()=>createSyntheticWithdrawalAlert({syntheticOnly:false,sender:{send(){}}}));
});
