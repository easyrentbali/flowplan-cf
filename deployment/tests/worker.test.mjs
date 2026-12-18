import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const source=readFileSync(new URL('../worker/src/index.ts',import.meta.url),'utf8');
const js=stripTypeScriptTypes(source).replace("import { DurableObject } from 'cloudflare:workers';",'class DurableObject {constructor(ctx,env){this.ctx=ctx;this.env=env}}');
const generated=new URL('../worker/.cloudflare/test-runtime/',import.meta.url);mkdirSync(generated,{recursive:true});
const runtime=new URL('runtime.mjs',generated);writeFileSync(runtime,js);
const {Flowplan,default:worker}=await import(runtime.href);
function fixture(deadline=Date.now()+60000){
 let stopped=0,started=0,forwarded;
 const container={running:false,images:{base:'image'},start(options){started++;this.running=true;assert.equal(options.instance,'standard-1')},async destroy(){stopped++;this.running=false},async setInactivityTimeout(ms){assert.equal(ms,300000)},monitor(){return new Promise(()=>{})},getTcpPort(port){assert.equal(port,3000);return {fetch:async(req)=>{if(typeof req==='string')return new Response('ready');forwarded=req;return new Response('application')}}}};
 const ctx={container,storage:{setAlarm:async(ms)=>assert.equal(ms,deadline)},waitUntil(){}};
 const env={TRIAL_DEADLINE:String(deadline),CONTAINER_ENV_JSON:'{}',CONTROL_TOKEN:'control',DEPLOYMENT_SOURCE:'source'};
 const obj=new Flowplan(ctx,env);env.FLOWPLAN={getByName(name){assert.equal(name,'flowplan-cf-singleton');return obj}};
 return {obj,env,container,get stopped(){return stopped},get started(){return started},get forwarded(){return forwarded}};
}
test('trial public provenance is sanitized and host restricted',async()=>{
 const f=fixture();let r=await worker.fetch(new Request('https://other.test/'),f.env);assert.equal(r.status,404);
 r=await worker.fetch(new Request('https://plan-cf.intra.easyrentbali.com/__trial/status'),f.env);const d=await r.json();assert.equal(d.source,'source');assert.equal(d.expired,false);assert.equal(f.started,0);assert.ok(!JSON.stringify(d).includes('control'));assert.equal(r.headers.get('cache-control'),'no-store');
});
test('expiration blocks startup, destroys running container and alarm stops it',async()=>{
 const f=fixture(Date.now()-1000);f.container.running=true;
 assert.equal((await f.obj.fetch(new Request('https://plan-cf.intra.easyrentbali.com/'))).status,503);assert.equal(f.started,0);assert.equal(f.stopped,1);
 f.container.running=true;await f.obj.alarm();assert.equal(f.stopped,2);
 const active=fixture();active.container.running=true;await active.obj.alarm();assert.equal(active.stopped,0);
});
test('recreation needs bearer authorization and preserves external storage',async()=>{
 const f=fixture();f.container.running=true;
 let r=await f.obj.fetch(new Request('https://plan-cf.intra.easyrentbali.com/__trial/recreate'));assert.equal(r.status,401);assert.equal(f.stopped,0);
 r=await f.obj.fetch(new Request('https://plan-cf.intra.easyrentbali.com/__trial/recreate',{method:'POST',headers:{Authorization:'Bearer control'}}));assert.equal((await r.json()).stopped,true);assert.equal(f.stopped,1);
});
test('requests start one container and forward trusted canonical headers',async()=>{
 const f=fixture();const request=()=>new Request('https://plan-cf.intra.easyrentbali.com/test',{headers:{'CF-Connecting-IP':'203.0.113.12','X-Forwarded-For':'attacker'}});
 await Promise.all([f.obj.fetch(request()),f.obj.fetch(request())]);assert.equal(f.started,1);
 assert.equal(f.forwarded.url,'http://container/test');assert.equal(f.forwarded.headers.get('X-Forwarded-Host'),'plan-cf.intra.easyrentbali.com');assert.equal(f.forwarded.headers.get('X-Forwarded-Proto'),'https');assert.equal(f.forwarded.headers.get('X-Forwarded-For'),'203.0.113.12');
 await f.obj.fetch(request());assert.equal(f.started,1);
});
test('runtime failures give a bounded retry response without internals',async()=>{
 const f=fixture();f.env.FLOWPLAN={getByName(){return {fetch(){throw Error('private credentials')}}}};
 const r=await worker.fetch(new Request('https://plan-cf.intra.easyrentbali.com/'),f.env);assert.equal(r.status,503);assert.equal(r.headers.get('retry-after'),'10');assert.ok(!(await r.text()).includes('credentials'));
});

test('unready ports fail without forwarding an application request',async()=>{
 const fast=js.replace('await new Promise(r=>setTimeout(r,500))','await Promise.resolve()');
 const fastPath=new URL('fast.mjs',generated);writeFileSync(fastPath,fast);
 const {Flowplan:Fast}=await import(fastPath.href);
 const f=fixture();let probes=0;
 const ctx={container:{...f.container,monitor:()=>Promise.resolve(),getTcpPort(){return{fetch:async()=>{probes++;throw Error('not listening')}}}},storage:{setAlarm:async()=>{}},waitUntil(){}};
 const obj=new Fast(ctx,f.env);await assert.rejects(()=>obj.fetch(new Request('https://plan-cf.intra.easyrentbali.com/')),/startup did not become ready/);assert.equal(probes,120);
});

test('retired container mode stops the instance and rejects startup',async()=>{
 const f=fixture();f.env.CONTAINERS_DISABLED='true';f.container.running=true;
 const r=await f.obj.fetch(new Request('https://plan-cf.intra.easyrentbali.com/'));
 assert.equal(r.status,503);assert.equal(f.stopped,1);assert.equal(f.started,0);assert.equal(r.headers.get('Cache-Control'),'no-store');
 const status=await worker.fetch(new Request('https://plan-cf.intra.easyrentbali.com/__trial/status'),f.env);assert.equal((await status.json()).containersDisabled,true);
});
