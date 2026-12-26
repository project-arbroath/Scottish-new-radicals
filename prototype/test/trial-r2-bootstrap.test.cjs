'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');const fs=require('node:fs');
const {createTrialR2Bootstrap}=require('../staging/trial-r2-bootstrap.cjs');
test('synthetic bootstrap confines writes to trial prefix and reads back without exposing credentials',async()=>{
 const objects=new Map(),seen=[],secret='B'.repeat(32);
 const spawnImpl=(command,args)=>{assert.equal(command,'curl');const c=new EventEmitter();c.stdout=new EventEmitter();c.stdout.setEncoding=()=>{};c.stdin=new EventEmitter();c.kill=()=>{};
  c.stdin.end=config=>{seen.push({args,config});queueMicrotask(()=>{const url=args.at(-1),out=args[args.indexOf('--output')+1],up=args.indexOf('--upload-file');let status='200';
   if(up>=0){if(objects.has(url))status='412';else objects.set(url,fs.readFileSync(args[up+1]));}
   else if(args.includes('--head'))status=url.endsWith('/433392582330')||objects.has(url)?'200':'404';
   else if(url.includes('?list-type=2')){const keys=[...objects.keys()].map(x=>x.split('/snr-synthetic-numbers/')[1]);fs.writeFileSync(out,`<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>${keys.length}</KeyCount>${keys.map(k=>`<Contents><Key>${k}</Key></Contents>`).join('')}</ListBucketResult>`);}
   else if(objects.has(url))fs.writeFileSync(out,objects.get(url));else status='404';
   c.stdout.emit('data',status);c.emit('close',0)});};return c;};
 const pair={accessKey:'A'.repeat(20),secretKey:secret};const r=createTrialR2Bootstrap({account:'a'.repeat(32),numbers:pair,backups:pair,spawnImpl});
 assert.equal(await r.legacyExists('433392582330'),true);assert.equal(await r.reserveOnce('000000000001'),'created');assert.equal(await r.markerExists('000000000001'),true);
 assert.equal(await r.putManifestOnce(Buffer.from('{}')),'created');assert.equal((await r.readManifest()).toString(),'{}');
 assert.deepEqual((await r.listTrialKeys()).sort(),['baseline.json','issued/000000000001']);
 assert(seen.every(x=>!x.args.join(' ').includes(secret)));assert(seen.every(x=>x.config.includes(secret)));
 await assert.rejects(r.legacyExists('000000000000'),/Invalid/);
});
