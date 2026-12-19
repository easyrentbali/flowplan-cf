import {test,mock} from 'node:test';
import assert from 'node:assert/strict';

test('optional Node CPU instrumentation cannot interrupt Workers request or AI spans',async()=>{
  const prior=process.env.FLOWPLAN_RUNTIME;process.env.FLOWPLAN_RUNTIME='workers';
  const call=mock.method(process,'cpuUsage',()=>{throw Error('Unsupported process API');});
  try{
    const {enterArea,shiftArea,inArea,noteStream}=await import('../lib/server-metrics');
    enterArea('ai')();shiftArea('api','ai')();noteStream(1);noteStream(-1);
    assert.equal(await inArea('search',async()=>42),42);
    await assert.rejects(()=>inArea('ai',async()=>{throw Error('original error');}),/original error/);
    assert.equal(call.mock.callCount(),0);
  }finally{call.mock.restore();if(prior===undefined)delete process.env.FLOWPLAN_RUNTIME;else process.env.FLOWPLAN_RUNTIME=prior;}
});
