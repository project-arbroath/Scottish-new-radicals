'use strict';
// Review-only local build. Never deploys or changes hosted configuration.
const {mkdtemp,mkdir,readFile,writeFile,copyFile,rm,cp} = require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const Eleventy=require('@11ty/eleventy');
const {VERSION,DECLARATION,ALLOWLIST_CONSENT_VERSION,ALLOWLIST_CONSENT}=require('../fixtures.cjs');
async function build(options = {}) {
 const root=path.resolve(__dirname,'../..'), base=path.join(root,'prototype');
 const out=options.stageOutput ? path.join(base,'staging-integrated-dist') : await mkdtemp(path.join(os.tmpdir(),'snr-integrated-review-'));
 // Only create a new staging output; never overwrite an existing directory.
 if(options.stageOutput) await mkdir(out);
 const site=new Eleventy(path.join(root,'src'),out,{configPath:path.join(root,'.eleventy.js')});
 await site.write();
 const indexPath=path.join(out,'index.html');
 const home=await readFile(indexPath,'utf8');
 await writeFile(indexPath,home.replace('LOCAL SYNTHETIC PREVIEW — invented details only; no real email is sent.','PRIVATE SYNTHETIC PREVIEW — invented details and approved test inboxes only.').replace('This local demonstration accepts invented details only.','This private synthetic preview accepts invented details only.'));
 // Eleventy's passthrough paths are relative to the invocation directory.
 // Copy explicitly so the review build works when invoked from prototype/.
 await cp(path.join(root,'src','css'),path.join(out,'css'),{recursive:true});
 await cp(path.join(root,'src','js'),path.join(out,'js'),{recursive:true});
 // Admin is outside the synthetic visitor preview, and must not be exposed.
 await rm(path.join(out,'admin'),{recursive:true,force:true});
 // Absolute-input Eleventy builds can also copy passthrough files under /src.
 await rm(path.join(out,'src'),{recursive:true,force:true});
 await mkdir(path.join(out,'declaration'),{recursive:true});await mkdir(path.join(out,'pwa'),{recursive:true});
 for(const name of ['confirm.html','verify.html','verify.js','app.js','demo.css'])await copyFile(path.join(base,'demo',name),path.join(out,name));
 for(const name of ['index.html','app.mjs','store.mjs','style.css','sw.js','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png'])await copyFile(path.join(base,'pwa',name),path.join(out,'pwa',name));
 const html=await readFile(path.join(base,'demo','index.html'),'utf8');
 await writeFile(path.join(out,'declaration','index.html'),html.replace('LOCAL PROTOTYPE · SYNTHETIC DATA ONLY','PRIVATE SYNTHETIC PREVIEW').replace('Mock mode: no real email is sent.','Checking test email settings…'));
 await writeFile(path.join(out,'fixture'),JSON.stringify({version:VERSION,declaration:DECLARATION,consentVersion:ALLOWLIST_CONSENT_VERSION,consent:ALLOWLIST_CONSENT,mailMode:'resend-test',routesToEnteredAddress:true}));
 return out;
}
if(require.main===module)build({stageOutput:process.argv.includes('--stage-output')}).then(out=>process.stdout.write(`Review-only build: ${out}\n`)).catch(()=>{process.stderr.write('Review-only build failed.\n');process.exitCode=1;});
module.exports={build};
