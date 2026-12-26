'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSyntheticNumberRegister } = require('../synthetic-number-register.cjs');
const { classifySyntheticReservation, createSyntheticR2NumberStore } = require('../synthetic-r2-number-store.cjs');
const {EventEmitter}=require('node:events');

test('synthetic number register refuses missing proof and ambiguous writes', async () => {
  let complete = false, status = 'created', calls = 0;
  const register = createSyntheticNumberRegister({ verifyCompleteness: async () => complete, store: { reserveOnce: async () => { calls++; return status; } } });
  assert.equal(await register.isComplete(), false);
  await assert.rejects(register.reserve('000000000001'), /completeness unknown/);
  assert.equal(calls, 0);
  complete = true;
  assert.equal(await register.reserve('000000000001'), 'reserved');
  status = 'exists'; assert.equal(await register.reserve('000000000001'), 'exists');
  status = 'unknown'; await assert.rejects(register.reserve('000000000002'), /uncertain/);
  await assert.rejects(register.reserve('../not-a-number'), /Invalid/);
});

test('completeness-verifier outage fails closed', async () => {
  const register = createSyntheticNumberRegister({ verifyCompleteness: async () => { throw new Error('offline'); }, store: { reserveOnce: async () => { throw new Error('must not be called'); } } });
  assert.equal(await register.isComplete(), false);
  await assert.rejects(register.reserve('000000000001'), /completeness unknown/);
});

test('locked-bucket 409 counts as a collision only if the marker can be read', async () => {
  assert.equal(await classifySyntheticReservation({ code: 0, status: '200' }, async () => true), 'created');
  await assert.rejects(classifySyntheticReservation({ code: 0, status: '200' }, async () => false), /readback unavailable/);
  assert.equal(await classifySyntheticReservation({ code: 22, status: '412' }, async () => false), 'exists');
  assert.equal(await classifySyntheticReservation({ code: 22, status: '409' }, async () => true), 'exists');
  await assert.rejects(classifySyntheticReservation({ code: 22, status: '409' }, async () => false), /uncertain/);
  await assert.rejects(classifySyntheticReservation({ code: 28, status: '000' }, async () => true), /uncertain/);
});

test('number store bounds curl request and never exposes keys in arguments',async()=>{
 let argsSeen,stdinSeen;const secret='B'.repeat(32);
 const spawnImpl=(_cmd,args)=>{if(!argsSeen)argsSeen=args;const c=new EventEmitter();c.stdout=new EventEmitter();c.stdout.setEncoding=()=>{};c.stdin=new EventEmitter();c.kill=()=>{};c.stdin.end=data=>{stdinSeen=data;queueMicrotask(()=>{c.stdout.emit('data','200');c.emit('close',0);});};return c;};
 const store=createSyntheticR2NumberStore({account:'a'.repeat(32),accessKey:'A'.repeat(20),secretKey:secret,spawnImpl});
 assert.equal(await store.reserveOnce('000000000001'),'created');
 assert.equal(argsSeen[argsSeen.indexOf('--max-time')+1],'3');assert(argsSeen.includes('If-None-Match: *'));
 assert(!argsSeen.join(' ').includes(secret));assert(stdinSeen.includes(secret));
});

test('synthetic staging number prefix is fixed to the isolated trial format',async()=>{
 const options={account:'a'.repeat(32),accessKey:'A'.repeat(20),secretKey:'B'.repeat(32)};
 assert.throws(()=>createSyntheticR2NumberStore({...options,prefix:'../other/'}),/prefix/);
 let key;
 const store=createSyntheticR2NumberStore({...options,prefix:'trials/snr-website-integration-v1/issued/',requestImpl:async request=>{key=request;return {code:0,status:'200'}}});
 assert.equal(await store.reserveOnce('000000000001'),'created');
 assert.equal(key.prefix,'trials/snr-website-integration-v1/issued/');
});

test('number reservation checks budget before each provider attempt',async()=>{
 const seen=[];let calls=0;
 const store=createSyntheticR2NumberStore({account:'a'.repeat(32),accessKey:'A'.repeat(20),secretKey:'B'.repeat(32),
  beforeAttempt:async kind=>{seen.push(kind);if(kind==='r2_read')throw Error('budget exhausted');},
  requestImpl:async()=>{calls++;return {code:22,status:'409'};}});
 await assert.rejects(store.reserveOnce('000000000001'),/budget exhausted/);
 assert.deepEqual(seen,['r2_put','r2_read']);assert.equal(calls,1);
});
