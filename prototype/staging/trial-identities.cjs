'use strict';
// Two invented names and exactly one explicitly configured, controlled mailbox.
const names = new Set(['Synthetic Trial One', 'Synthetic Trial Two']);
function createTrialIdentityValidator(recipient) {
 if(typeof recipient!=='string'||recipient!==recipient.trim()||!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(recipient))throw Error('Synthetic trial mailbox unavailable');
 return details=>typeof details?.name==='string'&&names.has(details.name)&&details.email===recipient;
}
module.exports={createTrialIdentityValidator};
