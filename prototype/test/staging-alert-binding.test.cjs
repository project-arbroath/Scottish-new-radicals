'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStagingAlertBinding } = require('../staging/alert-binding.cjs');
test('staging alert binding passes only the fixed generic message to its sender', async () => {
  const calls=[];
  const alert=createStagingAlertBinding({syntheticOnly:true,sender:{send:async (...args)=>calls.push(args)},newId:()=> '00000000-0000-4000-8000-000000000001'});
  await alert({type:'synthetic_withdrawal_action_failed',action:'marker',publicReference:'123456789012'});
  assert.deepEqual(calls,[['withdrawal_failed','00000000-0000-4000-8000-000000000001']]);
  await assert.rejects(alert({type:'unexpected'}),/unavailable/);
  assert.throws(()=>createStagingAlertBinding({syntheticOnly:false,sender:{send(){}}}),/unavailable/);
});
