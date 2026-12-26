'use strict';
// Supervised bootstrap adapter for the two existing synthetic buckets only.
// No credentials are printed or placed in process arguments.
const {spawn}=require('node:child_process');const {mkdtemp,readFile,writeFile,rm}=require('node:fs/promises');
const {createHash}=require('node:crypto');const os=require('node:os');const path=require('node:path');
const ROOT='trials/snr-website-integration-v1/';
const LEGACY=new Map([
 ['433392582330',['numbers','433392582330']],['664054099001',['numbers','664054099001']],
 ['546494423042',['backups','ledger-synthetic/numbers/546494423042']],['766618639521',['backups','ledger-synthetic/numbers/766618639521']],
 ['271357998054',['backups','ledger-synthetic/withdrawn-numbers/271357998054']],['497869474422',['backups','ledger-synthetic/withdrawn-numbers/497869474422']]]);
function createTrialR2Bootstrap({account,numbers,backups,spawnImpl=spawn}){
 if(!/^[a-f0-9]{32}$/.test(account||''))throw Error('Synthetic bootstrap configuration unavailable');
 for(const pair of [numbers,backups])if(!/^[A-Za-z0-9]{16,128}$/.test(pair?.accessKey||'')||!/^[A-Za-z0-9/+=]{16,256}$/.test(pair?.secretKey||''))throw Error('Synthetic bootstrap credentials unavailable');
 const attempts={put:0,read:0,list:0};
 async function request(which,method,key,body){
  const category=method==='PUT'?'put':method==='LIST'?'list':'read';
  if(++attempts[category]>({put:12,read:60,list:2})[category])throw Error('Synthetic bootstrap operation limit');
  const credential=which==='numbers'?numbers:backups,bucket=which==='numbers'?'snr-synthetic-numbers':'snr-synthetic-backups';
  const dir=await mkdtemp(path.join(os.tmpdir(),'snr-bootstrap-'));
  try{
   const output=path.join(dir,'output'),input=path.join(dir,'input');
   const content=body||Buffer.alloc(0);if(method==='PUT')await writeFile(input,content,{mode:0o600});
   const base=`https://${account}.r2.cloudflarestorage.com/${bucket}`;
   const url=method==='LIST'?`${base}?list-type=2&prefix=${encodeURIComponent(ROOT)}`:`${base}/${key}`;
   const args=['-q','--config','-','--silent','--show-error','--connect-timeout','3','--max-time','5','--max-filesize','32000','--header',`x-amz-content-sha256: ${createHash('sha256').update(content).digest('hex')}`,'--output',method==='HEAD'?'/dev/null':output,'--write-out','%{http_code}'];
   if(method==='HEAD')args.push('--head');if(method==='PUT')args.push('--header','If-None-Match: *','--upload-file',input);args.push(url);
   const r=await new Promise((resolve,reject)=>{const child=spawnImpl('curl',args,{stdio:['pipe','pipe','ignore']});let status='';const timer=setTimeout(()=>child.kill('SIGKILL'),5500);
    child.stdout.setEncoding('utf8');child.stdout.on('data',s=>{status+=s;if(status.length>8)child.kill('SIGKILL')});child.once('error',e=>{clearTimeout(timer);reject(e)});child.once('close',code=>{clearTimeout(timer);resolve({code,status})});child.stdin.on('error',()=>{});
    child.stdin.end(`user = "${credential.accessKey}:${credential.secretKey}"\naws-sigv4 = "aws:amz:auto:s3"\n`)});
   if(r.code!==0)throw Error('Synthetic bootstrap request unavailable (curl exit '+Number(r.code)+')');
   let bytes=Buffer.alloc(0);if(!['HEAD','PUT'].includes(method)&&['200','403'].includes(r.status)){bytes=await readFile(output);if(bytes.length>32000)throw Error('Synthetic bootstrap response too large');}
   return {...r,bytes};
  }finally{await rm(dir,{recursive:true,force:true});}
 }
 async function exists(which,key){const r=await request(which,'HEAD',key);if(r.status==='200')return true;if(r.status==='404')return false;if(r.status==='403'){const detail=await request(which,'GET',key);const match=/<Code>(AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|RequestTimeTooSkewed|ExpiredToken)<\/Code>/.exec(detail.bytes.toString('utf8'));if(match)throw Error('Synthetic evidence unavailable (HTTP 403; '+match[1]+')');}throw Error('Synthetic evidence unavailable (HTTP '+String(r.status).replace(/[^0-9]/g,'')+')');}
 return {
  async legacyExists(number){const item=LEGACY.get(number);if(!item)throw Error('Invalid historical reference');return exists(...item)},
  markerExists(number){if(!/^\d{12}$/.test(number||''))throw Error('Invalid synthetic reference');return exists('numbers',`${ROOT}issued/${number}`)},
  async reserveOnce(number){if(!/^\d{12}$/.test(number||''))throw Error('Invalid synthetic reference');const r=await request('numbers','PUT',`${ROOT}issued/${number}`);if(['200','201','204'].includes(r.status))return 'created';if(['409','412'].includes(r.status))return 'exists';throw Error('Synthetic seed unavailable')},
  async putManifestOnce(bytes){if(!Buffer.isBuffer(bytes)||bytes.length>16000)throw Error('Invalid trial manifest');const r=await request('numbers','PUT',`${ROOT}baseline.json`,bytes);if(['200','201','204'].includes(r.status))return 'created';if(['409','412'].includes(r.status))return 'exists';throw Error('Synthetic baseline unavailable')},
  async readManifest(){const r=await request('numbers','GET',`${ROOT}baseline.json`);if(r.status!=='200')throw Error('Synthetic baseline unavailable');return r.bytes},
  async listTrialKeys(){const r=await request('numbers','LIST');if(r.status!=='200')throw Error('Synthetic inventory unavailable');const xml=r.bytes.toString('utf8');if(!/<IsTruncated>\s*false\s*<\/IsTruncated>/.test(xml))throw Error('Synthetic inventory incomplete');const count=/<KeyCount>(\d+)<\/KeyCount>/.exec(xml);const matches=[...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map(x=>x[1]);if(!count||Number(count[1])!==matches.length||matches.some(k=>!k.startsWith(ROOT)||k.includes('&')))throw Error('Synthetic inventory uncertain');return matches.map(k=>k.slice(ROOT.length));},
  attempts:()=>({...attempts})
 };
}
module.exports={createTrialR2Bootstrap};
