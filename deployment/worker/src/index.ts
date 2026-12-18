import { DurableObject } from 'cloudflare:workers';
interface Env {
 FLOWPLAN: DurableObjectNamespace<Flowplan>;
 CONTAINER_ENV_JSON:string;
 TRIAL_DEADLINE:string;
 CONTROL_TOKEN:string;
 DEPLOYMENT_SOURCE:string;
 CONTAINERS_DISABLED?:string;
}
export class Flowplan extends DurableObject<Env> {
 private starting:Promise<void>|undefined;
 private monitoring:Promise<void>|undefined;
 private async stop(){if(this.ctx.container?.running)await this.ctx.container.destroy();}
 async alarm(){if(Date.now()>=Number(this.env.TRIAL_DEADLINE))await this.stop();}
 private async ready(){
  const c=this.ctx.container!;
  if(!c.running)c.start({image:c.images.base,instance:'standard-1',enableInternet:true,env:JSON.parse(this.env.CONTAINER_ENV_JSON)});
  await c.setInactivityTimeout(5*60*1000);
  await this.ctx.storage.setAlarm(Number(this.env.TRIAL_DEADLINE));
  if(!this.monitoring){this.monitoring=c.monitor().catch(()=>{}).finally(()=>{this.monitoring=undefined});this.ctx.waitUntil(this.monitoring);}
  for(let attempt=0;attempt<120;attempt++){
   try{const r=await c.getTcpPort(3000).fetch('http://container/api/health/ready',{signal:AbortSignal.timeout(2000)});await r.body?.cancel();if(r.ok)return;}catch{}
   await new Promise(r=>setTimeout(r,500));
  }
  throw Error('Flowplan startup did not become ready');
 }
 async fetch(request:Request){
  const u=new URL(request.url);
  if(u.pathname==='/__trial/recreate'){
   if(request.headers.get('Authorization')!=='Bearer '+this.env.CONTROL_TOKEN)return new Response('Unauthorized',{status:401});
   await this.stop();return Response.json({stopped:true,durableData:'PostgreSQL and R2 retained'});
  }
  if(this.env.CONTAINERS_DISABLED==='true'){await this.stop();return new Response('The Cloudflare instance is being migrated to Workers and D1. The existing instance remains available at https://plan-test.intra.easyrentbali.com.',{status:503,headers:{'Cache-Control':'no-store'}});}
  if(Date.now()>=Number(this.env.TRIAL_DEADLINE)){await this.stop();return new Response('This bounded hosting trial has ended. Durable data is retained; continued hosting requires a budget decision.',{status:503});}
  this.starting??=this.ready().finally(()=>{this.starting=undefined});await this.starting;
  u.protocol='http:';u.host='container';
  const r=new Request(u,request);r.headers.set('X-Forwarded-Proto','https');r.headers.set('X-Forwarded-Host','plan-cf.intra.easyrentbali.com');r.headers.set('X-Forwarded-For',request.headers.get('CF-Connecting-IP')||'');r.headers.delete('host');
  return this.ctx.container!.getTcpPort(3000).fetch(r);
 }
}
export default {
 async fetch(request:Request,env:Env):Promise<Response>{
  const u=new URL(request.url);
  if(u.hostname!=='plan-cf.intra.easyrentbali.com')return new Response('Not found',{status:404});
  if(u.pathname==='/__trial/status')return Response.json({host:u.hostname,repository:'easyrentbali/flowplan-cf',source:env.DEPLOYMENT_SOURCE,appBase:'1cc5db6c08ff18940bdced5be5de9b732da18d66',database:'PostgreSQL; isolated trial project',files:'R2 private bucket',expiresAt:new Date(Number(env.TRIAL_DEADLINE)).toISOString(),expired:Date.now()>=Number(env.TRIAL_DEADLINE),containersDisabled:env.CONTAINERS_DISABLED==='true'},{headers:{'Cache-Control':'no-store'}});
  try{return await env.FLOWPLAN.getByName('flowplan-cf-singleton').fetch(request);}catch{return new Response('Flowplan is starting or temporarily unavailable. Please retry shortly.',{status:503,headers:{'Retry-After':'10','Cache-Control':'no-store'}});}
 }
};
