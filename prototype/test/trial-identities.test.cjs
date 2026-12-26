'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {createTrialIdentityValidator}=require('../staging/trial-identities.cjs');
test('only two fixed synthetic names with the controlled mailbox pass',()=>{
 const validate=createTrialIdentityValidator('synthetic-controller@example.test');
 for(const name of ['Synthetic Trial One','Synthetic Trial Two']) assert.equal(validate({name,email:'synthetic-controller@example.test'}),true);
 for(const value of [{name:'Someone Else',email:'synthetic-controller@example.test'},{name:'Synthetic Trial One',email:'other@example.org'},null]) assert.equal(validate(value),false);
});
