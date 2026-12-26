'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');const fs=require('node:fs');
const {createTrialR2Evidence}=require('../staging/trial-r2-evidence.cjs');
test('trial evidence reads fixed R2 paths with scoped credentials on stdin and charged reads',async()=>{
 const seen=[],secret='B'.repeat(32);let attempts=0;
 const spawnImpl=(command,args)=>{assert.equal(command,'curl');const c=new EventEmitter();c.stdout=new EventEmitter();c.stdout.setEncoding=()=>{};c.stdin=new EventEmitter();c.kill=()=>{};
  c.stdin.end=text=>{seen.push({args,text});queueMicrotask(()=>{const output=args[args.indexOf('--output')+1];if(output!=='/dev/null')fs.writeFileSync(output,'{}');c.stdout.emit('data','200');c.emit('close',0)})};return c;};
 const r=createTrialR2Evidence({account:'a'.repeat(32),accessKey:'A'.repeat(20),secretKey:secret,beforeAttempt:async kind=>{assert.equal(kind,'r2_read');attempts++},spawnImpl});
 assert.equal((await r.readManifest()).toString(),'{}');assert.equal(await r.markerExists('000000000001'),true);assert.equal(attempts,2);
 assert(seen[0].args.at(-1).endsWith('/trials/snr-website-integration-v1/baseline.json'));assert(!seen[0].args.join(' ').includes(secret));assert(seen[0].text.includes(secret));
 assert.throws(()=>r.markerExists('../other'),/Invalid/);
});
