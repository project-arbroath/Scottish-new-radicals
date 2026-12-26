'use strict';
// Synthetic-only, fixed bucket and prefix. No retention/lock configuration.
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const BODY = Buffer.from('withdrawn\n');
function createSyntheticR2WithdrawalNumberStore({ account, accessKey, secretKey, syntheticOnly, prefix = 'ledger-synthetic/withdrawn-numbers/', requestImpl, spawnImpl = spawn, beforeAttempt = async () => {} }) {
  if (typeof beforeAttempt !== 'function') throw new Error('Invalid synthetic attempt guard');
  if (syntheticOnly !== true || !/^[a-f0-9]{32}$/.test(account) || !/^[A-Za-z0-9]{16,128}$/.test(accessKey) || !/^[A-Za-z0-9/+=]{16,256}$/.test(secretKey)) throw new Error('Invalid synthetic R2 configuration');
  if (typeof prefix !== 'string' || !/^(?:ledger-synthetic\/withdrawn-numbers\/|trials\/[a-z0-9][a-z0-9-]{0,63}\/withdrawn\/)$/.test(prefix)) throw new Error('Invalid synthetic withdrawal prefix');
  const config = `user = "${accessKey}:${secretKey}"\naws-sigv4 = "aws:amz:auto:s3"\n`;
  async function curlRequest({ method, number, signal }) {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'snr-synthetic-withdrawal-'));
    try {
      const output=path.join(folder,'response'), source=path.join(folder,'marker');
      const body=method==='PUT'?BODY:Buffer.alloc(0);
      if(method==='PUT') await writeFile(source,body,{mode:0o600});
      const url=`https://${account}.r2.cloudflarestorage.com/snr-synthetic-backups/${prefix}${number}`;
      const args=['-q','--config','-','--silent','--show-error','--connect-timeout','3','--max-time','5','--header',`x-amz-content-sha256: ${createHash('sha256').update(body).digest('hex')}`,'--output',output,'--write-out','%{http_code}'];
      if(method==='PUT') args.push('--header','If-None-Match: *','--upload-file',source);
      args.push(url);
      const result=await new Promise((resolve,reject)=>{
        const child=spawnImpl('curl',args,{stdio:['pipe','pipe','ignore']});let status='';
        const abort=()=>child.kill('SIGTERM');
        if(signal?.aborted) abort(); else signal?.addEventListener('abort',abort,{once:true});
        child.stdout.setEncoding('utf8');child.stdout.on('data',part=>{status+=part;});
        child.once('error',reject);child.once('close',code=>{signal?.removeEventListener('abort',abort);resolve({code,status});});
        child.stdin.on('error',()=>{});child.stdin.end(config);
      });
      let returned=Buffer.alloc(0);try{returned=await readFile(output);}catch{}
      return {...result,body:returned};
    } finally { await rm(folder,{recursive:true,force:true}); }
  }
  const request=requestImpl || curlRequest;
  return { async putAndVerify(number,{signal}={}) {
    if(typeof number!=='string'||!/^\d{12}$/.test(number))throw new Error('Invalid synthetic withdrawal number');
    let put;
    await beforeAttempt('r2_put');
    try{put=await request({method:'PUT',number,prefix,body:BODY,ifNoneMatch:'*',signal});}
    catch{put={code:1,status:'000'};}
    if(!['200','201','204','409','412','000'].includes(put.status))throw new Error('Synthetic withdrawal marker write rejected');
    if(signal?.aborted)throw new Error('Synthetic withdrawal marker timed out');
    await beforeAttempt('r2_read');
    const read=await request({method:'GET',number,prefix,signal});
    if(read.code!==0||read.status!=='200'||!Buffer.isBuffer(read.body)||!read.body.equals(BODY))throw new Error('Synthetic withdrawal marker readback failed');
    return {verified:true,created:put.code===0 && ['200','201','204'].includes(put.status)};
  } };
}
module.exports={createSyntheticR2WithdrawalNumberStore};
