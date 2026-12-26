'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {createHash}=require('node:crypto');
const {createTrialBaselineVerifier,LEGACY}=require('../staging/trial-baseline-verifier.cjs');
test('trial-scope baseline requires pinned manifest, old numbers, current reservations and recovery guard',async()=>{
 const numbers=[...LEGACY,'000000000001'];let data=Buffer.from(JSON.stringify({version:1,scope:'snr-website-integration-v1',numbers}));
 const digest=createHash('sha256').update(data).digest('hex');let available=new Set(numbers),clear=true,reservations=['000000000001'];
 const verify=createTrialBaselineVerifier({expectedDigest:digest,readManifest:async()=>data,readReservations:async()=>reservations,markerExists:async n=>available.has(n),guardClear:async()=>clear});
 assert.equal(await verify(),true);
 available.delete(LEGACY[0]);assert.equal(await verify(),false);available.add(LEGACY[0]);
 reservations=['000000000002'];assert.equal(await verify(),false);available.add('000000000002');assert.equal(await verify(),true);
 clear=false;assert.equal(await verify(),false);clear=true;data=Buffer.from('{}');assert.equal(await verify(),false);
});
test('trial baseline rejects missing authority and unavailable evidence',async()=>{
 assert.throws(()=>createTrialBaselineVerifier({}),/unavailable/);
 const verify=createTrialBaselineVerifier({expectedDigest:'a'.repeat(64),readManifest:async()=>{throw Error('offline')},readReservations:async()=>[],markerExists:async()=>true,guardClear:async()=>true});
 assert.equal(await verify(),false);
});
