'use strict';
// Read-only trial evidence; fixed bucket and prefix. Credentials go to curl's
// stdin and no provider responses or identifiers are logged.
const {spawn}=require('node:child_process');const {mkdtemp,readFile,rm}=require('node:fs/promises');
const {createHash}=require('node:crypto');const os=require('node:os');const path=require('node:path');
function createTrialR2Evidence({account,accessKey,secretKey,beforeAttempt,spawnImpl=spawn}) {
 if(!/^[a-f0-9]{32}$/.test(account||'')||!/^[A-Za-z0-9]{16,128}$/.test(accessKey||'')||!/^[A-Za-z0-9/+=]{16,256}$/.test(secretKey||'')||typeof beforeAttempt!=='function')throw Error('Trial evidence unavailable');
 const config=`user = "${accessKey}:${secretKey}"\naws-sigv4 = "aws:amz:auto:s3"\n`;
 async function request(key,head){
  await beforeAttempt('r2_read');
  const dir=await mkdtemp(path.join(os.tmpdir(),'snr-trial-evidence-'));
  try {
   const output=head?'/dev/null':path.join(dir,'body');
   const url=`https://${account}.r2.cloudflarestorage.com/snr-synthetic-numbers/trials/snr-website-integration-v1/${key}`;
   const args=['-q','--config','-','--silent','--show-error','--connect-timeout','2','--max-time','3','--max-filesize','16000','--header',`x-amz-content-sha256: ${createHash('sha256').update('').digest('hex')}`,'--output',output,'--write-out','%{http_code}'];
   if(head)args.push('--head');args.push(url);
   const result=await new Promise((resolve,reject)=>{
    const child=spawnImpl('curl',args,{stdio:['pipe','pipe','ignore']});let status='';const timer=setTimeout(()=>child.kill('SIGKILL'),3500);
    child.stdout.setEncoding('utf8');child.stdout.on('data',s=>{status+=s;if(status.length>8)child.kill('SIGKILL')});
    child.once('error',e=>{clearTimeout(timer);reject(e)});child.once('close',code=>{clearTimeout(timer);resolve({code,status})});
    child.stdin.on('error',()=>{});child.stdin.end(config);
   });
   if(result.code!==0||result.status!=='200')throw Error('Trial evidence unavailable');
   if(head)return true;
   const bytes=await readFile(output);if(bytes.length>16000)throw Error('Trial evidence unavailable');return bytes;
  } finally {await rm(dir,{recursive:true,force:true});}
 }
 return {readManifest:()=>request('baseline.json',false),markerExists:number=>{
  if(!/^\d{12}$/.test(number||''))throw Error('Invalid synthetic reference');return request(`issued/${number}`,true);
 }};
}
module.exports={createTrialR2Evidence};
