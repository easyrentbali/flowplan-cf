import {createD1Client, D1UnknownOutcome, D1OperationConflict, type D1Binding} from '../../../lib/db-driver/d1';
import {largeState} from './large-state';
import type {TransactionProbe} from './transactions';
export {TransactionProbe} from './transactions';
interface Env { DB:D1Binding; UPLOADS:R2Bucket; CONTROL_TOKEN:string; SOURCE:string; TRANSACTIONS:DurableObjectNamespace<TransactionProbe>; }
const sha = async (data: Uint8Array<ArrayBuffer>) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).map(n=>n.toString(16).padStart(2,'0')).join('');
export default {
 async fetch(request:Request,env:Env) {
  const url=new URL(request.url);
  const headers={'Cache-Control':'no-store'};
  if(url.pathname==='/status')return Response.json({repository:'easyrentbali/flowplan-cf',source:env.SOURCE,runtime:'Workers',database:'D1',files:'R2',containers:false,applicationReady:false,purpose:'Isolated native storage contract verification'}, {headers});
  if(!env.CONTROL_TOKEN||request.headers.get('Authorization')!=='Bearer '+env.CONTROL_TOKEN)return new Response('Unauthorized',{status:401,headers});
  if(url.pathname==='/transactions-check')return env.TRANSACTIONS.getByName('native-synthetic-transactions').fetch(request);
  if(url.pathname==='/large-state')return largeState(request,createD1Client(env.DB),env.UPLOADS);
  if(request.method==='GET'&&url.pathname==='/operation'){
   try{return Response.json(await createD1Client(env.DB).reconcile(url.searchParams.get('id')??''),{headers});}
   catch{return Response.json({error:'OPERATION_UNAVAILABLE'},{status:503,headers});}
  }
  if(request.method==='GET'&&url.pathname==='/runtime-check'){
   let sqlite:{supported:boolean;error?:string}={supported:false};
   try{const {DatabaseSync}=await import('node:sqlite');const d=new DatabaseSync(':memory:');d.close();sqlite={supported:true};}
   catch(error){sqlite={supported:false,error:error instanceof Error?error.message.slice(0,100):'Unavailable'};}
   let scrypt:{supported:boolean;error?:string}={supported:false};
   try{const crypto=await import('node:crypto');await new Promise<void>((resolve,reject)=>crypto.scrypt('synthetic-only','native-probe',16,{N:1024,r:8,p:1},(e)=>e?reject(e):resolve()));scrypt={supported:true};}
   catch(error){scrypt={supported:false,error:error instanceof Error?error.message.slice(0,100):'Unavailable'};}
   return Response.json({source:env.SOURCE,compatibilityDate:'2026-12-18',nodejsCompat:true,sqlite,scrypt,containers:false,applicationReady:false},{headers});
  }
  if(request.method!=='POST'||url.pathname!=='/verify')return new Response('Not found',{status:404,headers});
  if(Number(request.headers.get('Content-Length')||0)>512)return new Response('Too large',{status:413,headers});
  const body=await request.text();if(body.length>512)return new Response('Too large',{status:413,headers});
  let runId:string;
  try {runId=(JSON.parse(body)as{runId:string}).runId;if(!/^native-[a-z0-9-]{8,64}$/.test(runId))throw Error();}
  catch{return new Response('Invalid verification identity',{status:400,headers});}
  const db=createD1Client(env.DB);
  try {
   const account=runId+':account', entry=runId+':entry';
   await db.atomic(runId+':seed',[{sql:'INSERT INTO _flowplan_cf_probe_accounts(id,balance,version) VALUES(?,20,0)',params:[account],expectChanges:1}],{seeded:true});
   const debit=[
    {sql:'UPDATE _flowplan_cf_probe_accounts SET balance=balance-7,version=version+1 WHERE id=? AND version=0 AND balance>=7',params:[account],expectChanges:1},
    {sql:'INSERT INTO _flowplan_cf_probe_entries(id,account_id,amount) VALUES(?,?,7)',params:[entry,account],expectChanges:1},
   ];
   await db.atomic(runId+':debit',debit,{amount:7});
   const duplicate=await db.atomic(runId+':debit',debit,{amount:7});
   if(!duplicate.replayed)throw Error('Duplicate operation was executed again');
   let conflict=false;
   try{await db.atomic(runId+':debit',debit,{amount:8});}catch(error){conflict=error instanceof D1OperationConflict;}
   if(!conflict)throw Error('Operation identity accepted different content');
   const failureId=runId+':rollback';
   if((await db.reconcile(failureId)).state==='missing') {
    try{await db.atomic(failureId,[
     {sql:'UPDATE _flowplan_cf_probe_accounts SET balance=balance-5 WHERE id=?',params:[account],expectChanges:1},
     {sql:'INSERT INTO _flowplan_cf_probe_entries(id,account_id,amount) VALUES(?,?,5)',params:[entry,account]},
    ],null);throw Error('Expected constraint failure');}catch(error){if(!(error instanceof D1UnknownOutcome))throw error;}
   }
   const saved=await db.one<{balance:number;version:number}>('SELECT balance,version FROM _flowplan_cf_probe_accounts WHERE id=?',account);
   const count=await db.one<{n:number}>('SELECT count(*) AS n FROM _flowplan_cf_probe_entries WHERE account_id=?',account);
   if(saved?.balance!==13||saved.version!==1||count?.n!==1)throw Error('Atomic write/rollback mismatch');
   const binary=await db.one<{value:Uint8Array}>('SELECT ? AS value',Uint8Array.from([0,1,127,255]));
   if(!(binary?.value instanceof Uint8Array)||binary.value[3]!==255)throw Error('BLOB representation mismatch');
   // Demonstrate a value larger than D1's row limit using synthetic bytes.
   // No customer contents or file identifiers are used by this endpoint.
   const data=new Uint8Array(4_968_046);for(let i=0;i<data.length;i++)data[i]=i%251;
   const hash=await sha(data),key='flowplan-cf/native-contract/'+hash;
   const existing=await env.UPLOADS.head(key);
   if(existing&&(existing.size!==data.length||existing.customMetadata?.sha256!==hash))throw Error('Existing object metadata mismatch');
   if(!existing)await env.UPLOADS.put(key,data,{customMetadata:{sha256:hash,purpose:'synthetic-native-contract'},onlyIf:{etagDoesNotMatch:'*'}});
   const stored=await env.UPLOADS.get(key);if(!stored)throw Error('R2 object not present after write');
   if(await sha(new Uint8Array(await stored.arrayBuffer()))!==hash)throw Error('R2 object hash mismatch');
   await db.atomic(runId+':r2-pointer',[{sql:'INSERT INTO _flowplan_cf_probe_values(id,object_key,sha256,bytes) VALUES(?,?,?,?)',params:[runId,key,hash,data.length],expectChanges:1}],{bytes:data.length,sha256:hash});
   return Response.json({passed:true,source:env.SOURCE,runtime:'Workers',database:'D1',containers:false,applicationReady:false,
    cases:['atomic guarded writes','duplicate receipt replay without duplicate mutation','conflicting operation identity refused','failed later write rolls back earlier write','pending failure receipt retained','binary parameters and results','oversized synthetic R2 value with D1 reference'],
    finalBalance:saved.balance,entries:count.n,r2Bytes:data.length,r2SHA256:hash,bookmarkPresent:!!db.bookmark(),syntheticOnly:true},{headers});
  }catch(error){return Response.json({passed:false,error:error instanceof D1UnknownOutcome?error.code:'NATIVE_CONTRACT_FAILURE',operationIdentityRetained:true,applicationReady:false},{status:503,headers});}
 }
};
