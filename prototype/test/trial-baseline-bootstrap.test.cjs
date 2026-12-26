'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {bootstrapTrialBaseline}=require('../staging/trial-baseline-bootstrap.cjs');
const db=['000000000001','000000000002','000000000003','000000000004','000000000005'];
function fake(){const markers=new Set();let manifest,allow=true,clean=true;
 return {markers,setAllow(v){allow=v},setClean(v){clean=v},args:{assertQuiesced:async()=>allow,readReservations:async()=>db,legacyExists:async()=>true,
 listTrialKeys:async()=>clean?[...markers].map(n=>`issued/${n}`):['unrelated'],reserveOnce:async n=>{const s=markers.has(n)?'exists':'created';markers.add(n);return s},markerExists:async n=>markers.has(n),
 putManifestOnce:async bytes=>{if(manifest)return 'exists';manifest=Buffer.from(bytes);return 'created'},readManifest:async()=>manifest}};}
test('trial bootstrap copies observed synthetic history once and verifies an immutable manifest',async()=>{
 const f=fake(),a=await bootstrapTrialBaseline(f.args);assert.equal(a.seedCount,11);assert.equal(f.markers.size,11);
 const b=await bootstrapTrialBaseline(f.args);assert.equal(a.digest,b.digest);assert.equal(f.markers.size,11);
});
test('trial bootstrap fails before seeding if writers or prefix are uncertain',async()=>{
 const f=fake();f.setAllow(false);await assert.rejects(bootstrapTrialBaseline(f.args),/not quiesced/);assert.equal(f.markers.size,0);
 f.setAllow(true);f.setClean(false);await assert.rejects(bootstrapTrialBaseline(f.args),/not clean/);assert.equal(f.markers.size,0);
});
