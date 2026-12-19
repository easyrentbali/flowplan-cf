import {test}from'node:test';
import assert from'node:assert/strict';
import {singleFlight}from'../lib/single-flight';
test('slow polling reads coalesce without discarding their completed answer',async()=>{
  const load=singleFlight<number>();let release!:(n:number)=>void,calls=0;
  const read=()=>{calls++;return new Promise<number>(r=>release=r);};
  const first=load('view',read);await Promise.resolve();
  const second=load('view',read),third=load('view',read);assert.equal(first,second);assert.equal(second,third);assert.equal(calls,1);
  release(42);assert.deepEqual(await Promise.all([first,second,third]),[42,42,42]);
  assert.equal(await load('view',async()=>43),43);
});
test('resource switches and failed reads release only their own pending request',async()=>{
  const load=singleFlight<number>();let old!:(n:number)=>void,next!:(n:number)=>void;
  const first=load('old',()=>new Promise(r=>old=r));await Promise.resolve();
  const second=load('new',()=>new Promise(r=>next=r));await Promise.resolve();old(1);await first;
  assert.equal(load('new',async()=>99),second);next(2);assert.equal(await second,2);
  await assert.rejects(()=>load('new',async()=>{throw Error('offline');}),/offline/);
  assert.equal(await load('new',async()=>3),3);
});
