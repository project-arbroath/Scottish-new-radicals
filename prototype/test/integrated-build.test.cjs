'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFile,access,rm}=require('node:fs/promises');
const path=require('node:path');
const {build}=require('../staging/build-integrated-review.cjs');
test('review build includes homepage and declaration app on one origin without admin',async()=>{
 const out=await build();
 try {
  const home=await readFile(path.join(out,'index.html'),'utf8');
  const app=await readFile(path.join(out,'declaration/index.html'),'utf8');
  assert.match(home,/href="\/declaration"/);assert.match(home,/PRIVATE SYNTHETIC PREVIEW/);assert.doesNotMatch(home,/no real email is sent/);assert.match(app,/id="registration"/);assert.doesNotMatch(app,/Mock mode: no real email is sent/);
  assert.match(app,/PRIVATE SYNTHETIC PREVIEW/);
  for(const p of ['css/home.css','css/style.css','js/site.js','app.js','confirm.html','verify.js','pwa/sw.js','pwa/manifest.webmanifest'])await access(path.join(out,p));
  const fixture=JSON.parse(await readFile(path.join(out,'fixture'),'utf8'));assert.equal(fixture.routesToEnteredAddress,true);
  await assert.rejects(access(path.join(out,'admin/index.html')));
  await assert.rejects(access(path.join(out,'src/admin/index.html')));
  await assert.rejects(access(path.join(out,'src/admin/config.yml')));
 } finally {await rm(out,{recursive:true,force:true});}
});
