import{test}from'node:test';import assert from'node:assert/strict';import{NativeRecovery}from'../lib/workers/recovery';
test('single-writer activation recovers once while guarded writes do not force read round trips',async()=>{
 const r=new NativeRecovery();let calls=0;const recover=async()=>{calls++;};
 await r.ensure(recover);await r.ensure(recover);assert.equal(calls,1);
 r.invalidate();await r.ensure(recover);await r.ensure(recover);assert.equal(calls,2);
});
test('failed or concurrently invalidated recovery must complete again before reads are admitted',async()=>{
 const r=new NativeRecovery();let calls=0;
 await assert.rejects(()=>r.ensure(async()=>{calls++;throw Error('journal unavailable');}),/unavailable/);
 await r.ensure(async()=>{calls++;r.invalidate();});await r.ensure(async()=>{calls++;});await r.ensure(async()=>{calls++;});assert.equal(calls,3);
});
