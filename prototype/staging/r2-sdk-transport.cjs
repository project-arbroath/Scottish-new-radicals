'use strict';
// Fixed synthetic R2 buckets and trial prefixes; no automatic SDK retries.
const {S3Client,PutObjectCommand,HeadObjectCommand,GetObjectCommand}=require('@aws-sdk/client-s3');
const PREFIX='trials/snr-website-integration-v1/';
async function readBounded(stream,limit){
 if(!stream||typeof stream[Symbol.asyncIterator]!=='function')throw Error('Synthetic R2 response unavailable');
 const chunks=[];let size=0;for await(const chunk of stream){const part=Buffer.from(chunk);size+=part.length;if(size>limit){stream.destroy?.();throw Error('Synthetic R2 response too large')}chunks.push(part)}return Buffer.concat(chunks);
}
function createR2SdkTransport({account,numbers,backups,beforeAttempt,clientFactory}){
 if(!/^[a-f0-9]{32}$/.test(account||'')||typeof beforeAttempt!=='function')throw Error('Synthetic R2 configuration unavailable');
 for(const p of [numbers,backups])if(!/^[A-Za-z0-9]{16,128}$/.test(p?.accessKey||'')||!/^[A-Za-z0-9/+=]{16,256}$/.test(p?.secretKey||''))throw Error('Synthetic R2 credentials unavailable');
 const make=p=>clientFactory?clientFactory(p):new S3Client({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,forcePathStyle:true,maxAttempts:1,credentials:{accessKeyId:p.accessKey,secretAccessKey:p.secretKey},requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'});
 const clients={numbers:make(numbers),backups:make(backups)};
 async function send(which,command,signal){return clients[which].send(command,{abortSignal:signal?AbortSignal.any([signal,AbortSignal.timeout(5000)]):AbortSignal.timeout(5000)});}
 async function request(which,method,key,body,signal){
  const Bucket=which==='numbers'?'snr-synthetic-numbers':'snr-synthetic-backups';
  try {
   let result;
   if(method==='PUT')result=await send(which,new PutObjectCommand({Bucket,Key:key,Body:body||Buffer.alloc(0),IfNoneMatch:'*'}),signal);
   else if(method==='HEAD')result=await send(which,new HeadObjectCommand({Bucket,Key:key}),signal);
   else if(method==='GET')result=await send(which,new GetObjectCommand({Bucket,Key:key}),signal);
   else throw Error('Unsupported synthetic request');
   const bytes=method==='GET'?await readBounded(result.Body,key.endsWith('baseline.json')?16000:32):Buffer.alloc(0);
   return {code:0,status:String(result.$metadata?.httpStatusCode||200),body:bytes};
  } catch(e){const status=e?.$metadata?.httpStatusCode;return {code:status?0:1,status:status?String(status):'000',body:Buffer.alloc(0)};}
 }
 const numberRequest=({method,number,signal})=>{if(!/^\d{12}$/.test(number||'')||!['PUT','HEAD'].includes(method))throw Error('Invalid synthetic number request');return request('numbers',method,`${PREFIX}issued/${number}`,undefined,signal)};
 const withdrawalRequest=({method,number,body,signal})=>{if(!/^\d{12}$/.test(number||'')||!['PUT','GET'].includes(method))throw Error('Invalid synthetic withdrawal request');return request('backups',method,`${PREFIX}withdrawn/${number}`,body,signal)};
 async function readManifest(){await beforeAttempt('r2_read');const r=await request('numbers','GET',`${PREFIX}baseline.json`);if(r.code!==0||r.status!=='200')throw Error('Synthetic baseline unavailable');return r.body;}
 async function markerExists(number){await beforeAttempt('r2_read');const r=await numberRequest({method:'HEAD',number});return r.code===0&&r.status==='200';}
 return {numberRequest,withdrawalRequest,readManifest,markerExists};
}
module.exports={createR2SdkTransport,readBounded};
