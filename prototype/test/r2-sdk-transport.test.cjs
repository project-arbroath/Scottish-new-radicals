'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {Readable}=require('node:stream');
const {createR2SdkTransport}=require('../staging/r2-sdk-transport.cjs');
test('S3 transport uses fixed synthetic buckets, conditional writes, bounded reads and charges evidence',async()=>{
 const calls=[];let attempts=0;
 const clientFactory=()=>({send:async(command,options)=>{calls.push({kind:command.constructor.name,input:command.input,signal:options.abortSignal});
  if(command.constructor.name==='GetObjectCommand')return {$metadata:{httpStatusCode:200},Body:Readable.from([Buffer.from(command.input.Key.endsWith('baseline.json')?'{}':'withdrawn\n')])};
  return {$metadata:{httpStatusCode:200}}}});
 const pair={accessKey:'A'.repeat(20),secretKey:'B'.repeat(32)};
 const r=createR2SdkTransport({account:'a'.repeat(32),numbers:pair,backups:pair,beforeAttempt:async kind=>{assert.equal(kind,'r2_read');attempts++},clientFactory});
 assert.equal((await r.numberRequest({method:'PUT',number:'000000000001'})).status,'200');
 assert.equal(calls[0].input.IfNoneMatch,'*');assert.equal(calls[0].input.Bucket,'snr-synthetic-numbers');
 assert.equal((await r.withdrawalRequest({method:'GET',number:'000000000001'})).body.toString(),'withdrawn\n');
 assert.equal(calls[1].input.Bucket,'snr-synthetic-backups');
 assert.equal((await r.readManifest()).toString(),'{}');assert.equal(await r.markerExists('000000000001'),true);assert.equal(attempts,2);
 assert(calls.every(c=>c.signal instanceof AbortSignal));assert.throws(()=>r.numberRequest({method:'PUT',number:'../x'}),/Invalid/);
});
test('S3 provider failures remain uncertain and cannot authorise a marker',async()=>{
 const pair={accessKey:'A'.repeat(20),secretKey:'B'.repeat(32)};
 const r=createR2SdkTransport({account:'a'.repeat(32),numbers:pair,backups:pair,beforeAttempt:async()=>{},clientFactory:()=>({send:async()=>{throw Error('offline')}})});
 assert.deepEqual(await r.numberRequest({method:'PUT',number:'000000000001'}),{code:1,status:'000',body:Buffer.alloc(0)});
 assert.equal(await r.markerExists('000000000001'),false);await assert.rejects(r.readManifest(),/unavailable/);
});
