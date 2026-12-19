import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
import {aiFetch,AiError,AI_MESSAGES} from '../lib/ai/transport';
const url='https://provider.example.test/responses',key='synthetic-secret';

test('native AI transport streams trusted providers and bounds text without redirecting keys',async t=>{
  const old=process.env.FLOWPLAN_RUNTIME;process.env.FLOWPLAN_RUNTIME='workers';t.after(()=>{if(old===undefined)delete process.env.FLOWPLAN_RUNTIME;else process.env.FLOWPLAN_RUNTIME=old;});
  let calls=0,cancelled=0;
  const f=mock.method(globalThis,'fetch',async(_url:any,init:any)=>{calls++;assert.equal(init.redirect,'manual');assert.equal(init.headers.Authorization,'Bearer '+key);return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('English response'));},cancel(){cancelled++;}}),{headers:{'content-type':'text/plain'}});});
  t.after(()=>f.mock.restore());
  let result=await aiFetch(url,{trusted:true,headers:{Authorization:'Bearer '+key}});
  for await(const chunk of result.body){assert.equal(chunk.toString(),'English response');break;}
  assert.equal(cancelled,1);
  result=await aiFetch(url,{trusted:true,headers:{Authorization:'Bearer '+key}});
  await assert.rejects(()=>result.text(2),(e:any)=>e instanceof AiError&&e.message===AI_MESSAGES.tooLarge);
  assert.equal(cancelled,2);
  await assert.rejects(()=>aiFetch(url,{trusted:false}),/Personal AI providers/);assert.equal(calls,2);
  f.mock.mockImplementation(async()=>new Response('moved',{status:302,headers:{location:'https://other.example.test'}}));
  await assert.rejects(()=>aiFetch(url,{trusted:true}),(e:any)=>e.status===502&&e.message===AI_MESSAGES.redirect);
  f.mock.mockImplementation(async()=>new Response('done',{status:200}));
  assert.equal(await(await aiFetch(url,{trusted:true,method:'GET'})).text(),'done');
});

test('native AI transport handles pre-abort, headers/idle timeout and private network failures',async t=>{
  const old=process.env.FLOWPLAN_RUNTIME;process.env.FLOWPLAN_RUNTIME='workers';t.after(()=>{if(old===undefined)delete process.env.FLOWPLAN_RUNTIME;else process.env.FLOWPLAN_RUNTIME=old;});
  const f=mock.method(globalThis,'fetch',async(_url:any,init:any)=>new Promise<Response>((_resolve,reject)=>init.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true})));t.after(()=>f.mock.restore());
  const c=new AbortController();c.abort();await assert.rejects(()=>aiFetch(url,{trusted:true,signal:c.signal}),(e:any)=>e.status===499);
  await assert.rejects(()=>aiFetch(url,{trusted:true,headersTimeout:5}),(e:any)=>e.status===504);
  f.mock.mockImplementation(async(_url:any,init:any)=>new Response(new ReadableStream({start(controller){init.signal.addEventListener('abort',()=>controller.error(Error('aborted')),{once:true});}})));
  const r=await aiFetch(url,{trusted:true,idleTimeout:5});await assert.rejects(()=>r.text(),(e:any)=>e.status===504);
  const user=new AbortController();const stream=await aiFetch(url,{trusted:true,signal:user.signal});user.abort();await assert.rejects(()=>stream.text(),(e:any)=>e.status===499);
  f.mock.mockImplementation(async()=>{throw Error(key);});await assert.rejects(()=>aiFetch(url,{trusted:true}),(e:any)=>e.status===502&&!e.message.includes(key));
  f.mock.mockImplementation(async()=>new Response(null,{status:204}));assert.equal(await(await aiFetch(url,{trusted:true})).text(),'');
});

test('ordinary Node personal providers retain the DNS-pinned HTTP transport',async t=>{
  const previous=process.env.FLOWPLAN_RUNTIME;delete process.env.FLOWPLAN_RUNTIME;
  const {default:https}=await import('node:https');const {EventEmitter}=await import('node:events');const {Readable}=await import('node:stream');const {syncBuiltinESMExports}=await import('node:module');
  let checked=false;
  const call=mock.method(https,'request',((address:any,options:any,callback:any)=>{
    assert.equal(address.href,url);assert.equal(typeof options.lookup,'function');assert.equal(options.agent,false);checked=true;
    const req=new EventEmitter()as any;
    req.end=()=>queueMicrotask(()=>{const res=Readable.from([Buffer.from('Node transport intact')])as any;res.statusCode=200;res.headers={};res.setTimeout=()=>res;res.on('end',()=>req.emit('close'));callback(res);});
    req.destroy=(error:any)=>{if(error)req.emit('error',error);req.emit('close');};return req;
  })as any);syncBuiltinESMExports();
  try{assert.equal(await(await aiFetch(url,{trusted:false})).text(),'Node transport intact');assert.equal(checked,true);}
  finally{call.mock.restore();syncBuiltinESMExports();if(previous===undefined)delete process.env.FLOWPLAN_RUNTIME;else process.env.FLOWPLAN_RUNTIME=previous;}
});
