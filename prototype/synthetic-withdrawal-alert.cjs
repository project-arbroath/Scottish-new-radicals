'use strict';
// A generic synthetic alert. This neither configures an inbox nor schedules work.
const {randomUUID}=require('node:crypto');
function createSyntheticWithdrawalAlert({sender,syntheticOnly}) {
 if(syntheticOnly!==true || typeof sender?.send!=='function')throw Error('Synthetic alert sender required');
 return async event=>{
  if(!event || !['synthetic_withdrawal_action_failed','synthetic_withdrawal_processor_failed'].includes(event.type))throw Error('Invalid synthetic withdrawal alert');
  const result=await sender.send('withdrawal_failed',randomUUID());
  if(result?.status!=='accepted')throw Error('Synthetic alert not accepted');
 };
}
module.exports={createSyntheticWithdrawalAlert};
