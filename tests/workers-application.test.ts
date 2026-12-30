import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeConnection} from '../lib/workers/sqlite';
import {workerContexts,type WorkerSqlContext} from '../lib/workers/context';
import {NativeTransactions} from '../lib/workers/transactions';
process.env.FLOWPLAN_DATA_DIR=mkdtempSync(join(tmpdir(),'flowplan-native-app-'));
const {db:connection,id,run}=await import('../lib/db');
const {command,bootstrap}=await import('../lib/api');
const {createWorkspace}=await import('../lib/seed');
const user={id:id(),name:'Synthetic native owner',email:'native@example.test',groups:[],isAdmin:true,disabled:0,created_at:''};
await run('INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)',user.id,user.id,user.name,user.email);
const wid=await createWorkspace(user.id,'Synthetic native workspace');
const sid=(await bootstrap(user,wid)).spaces[0].id;

test('native SQLite request creates, reads and trashes real application pages',async()=>{
  const d=connection();let depth=0;
  const sql={exec<T extends Record<string,any>>(query:string,...params:any[]){const stmt=d.prepare(query);const rows=stmt.all(...params.map(x=>x instanceof ArrayBuffer?Buffer.from(x):x));return{toArray:()=>rows as T[],columnNames:stmt.columns().map(x=>x.name),rowsRead:rows.length,rowsWritten:0};}};
  const storage={transaction:async<T>(callback:()=>Promise<T>)=>{const n=depth++,name='test_'+n;d.exec(n?'SAVEPOINT '+name:'BEGIN');try{const value=await callback();d.exec(n?'RELEASE '+name:'COMMIT');return value;}catch(e){d.exec(n?'ROLLBACK TO '+name:'ROLLBACK');if(n)d.exec('RELEASE '+name);throw e;}finally{depth--;}}};
  let commits=0;const tx=new NativeTransactions(storage,async()=>{commits++;});
  const scope:WorkerSqlContext={connection:nativeConnection(sql),transaction:f=>tx.transaction(f),read:f=>tx.read(f),ended:false,after:[],uploads:{get:async()=>null,head:async()=>null,put:async()=>null}};
  await workerContexts.run(scope,async()=>{
    const page=id();const created=await command(user,{action:'page.create',pageId:page,workspaceId:wid,spaceId:sid,title:'Native synthetic document',kind:'document'});
    assert.equal((created as {id:string}).id,page);
    assert.ok((await bootstrap(user,wid)).pages.some(p=>p.id===page));
    await command(user,{action:'page.delete',pageId:page});
    assert.ok(commits>0);
  });
});

test('native original registration rechecks permissions, preserves ownership and retries once',async()=>{
  const {originalUploadsFor}=await import('../lib/workers/original-upload-app');
  const {createHash}=await import('node:crypto');
  const {one}=await import('../lib/db');
  const d=connection();let depth=0;
  const sql={exec<T extends Record<string,any>>(query:string,...params:any[]){const stmt=d.prepare(query);const rows=stmt.all(...params.map(x=>x instanceof ArrayBuffer?Buffer.from(x):x));return{toArray:()=>rows as T[],columnNames:stmt.columns().map(x=>x.name),rowsRead:rows.length,rowsWritten:0};}};
  const storage={transaction:async<T>(callback:()=>Promise<T>)=>{const n=depth++,name='original_'+n;d.exec(n?'SAVEPOINT '+name:'BEGIN');try{const value=await callback();d.exec(n?'RELEASE '+name:'COMMIT');return value;}catch(e){d.exec(n?'ROLLBACK TO '+name:'ROLLBACK');if(n)d.exec('RELEASE '+name);throw e;}finally{depth--;}}};
  const tx=new NativeTransactions(storage,async()=>{}),objects=new Map<string,{data:Buffer;metadata?:Record<string,string>}>(),parts=new Map<string,{key:string;metadata:Record<string,string>;data?:Buffer}>();
  const uploads={
    get:async(key:string)=>{const o=objects.get(key);return o?{size:o.data.length,customMetadata:o.metadata,text:async()=>o.data.toString(),body:new Response(Uint8Array.from(o.data).buffer).body}:null;},
    head:async(key:string)=>{const o=objects.get(key);return o?{size:o.data.length,customMetadata:o.metadata}:null;},
    put:async(key:string,data:string)=>{objects.set(key,{data:Buffer.from(data)});},delete:async(key:string)=>{objects.delete(key);},
    list:async({prefix}:{prefix:string})=>({objects:[...objects.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key})),truncated:false}),
    createMultipartUpload:async(key:string,options:any)=>{const uploadId=id();parts.set(uploadId,{key,metadata:options.customMetadata});return{uploadId};},
    resumeMultipartUpload:(_key:string,uploadId:string)=>({uploadPart:async(partNumber:number,data:Uint8Array)=>{parts.get(uploadId)!.data=Buffer.from(data);return{partNumber,etag:'verified'};},complete:async()=>{const p=parts.get(uploadId)!;objects.set(p.key,{data:p.data!,metadata:p.metadata});},abort:async()=>{parts.delete(uploadId);}}),
  };
  const scope:WorkerSqlContext={connection:nativeConnection(sql),transaction:f=>tx.transaction(f),read:f=>tx.read(f),ended:false,after:[],uploads};
  await workerContexts.run(scope,async()=>{
    const page=id();await command(user,{action:'page.create',pageId:page,workspaceId:wid,spaceId:sid,title:'Native original target',kind:'document'});
    const data=Buffer.from('%PDF-1.7\noriginal'),sha256=createHash('sha256').update(data).digest('hex');
    const input={pageId:page,name:'original.pdf',type:'application/pdf',size:data.length,sha256};
    await assert.rejects(originalUploadsFor({...user,apiScope:'read'}).start(input,1000),/cannot upload/);
    await assert.rejects(originalUploadsFor({...user,id:id(),isAdmin:false}).start(input,1000));
    await assert.rejects(originalUploadsFor(user).start({...input,type:'image/png'},1000),/photo upload/);
    const originals=originalUploadsFor(user),session=await originals.start(input,1000);
    await originals.part(session.id,0,new Response(data).body);
    const answer=await originals.complete(session.id,data.length) as {id:string};
    assert.equal(answer.id,session.fileId);
    await originals.complete(session.id,data.length);
    assert.equal((await one<{n:number}>('SELECT COUNT(*) n FROM files WHERE id=?',session.fileId))?.n,1);
    assert.equal((await one<{sha256:string}>('SELECT sha256 FROM files WHERE id=?',session.fileId))?.sha256,sha256);
    assert.ok(await one('SELECT key FROM storage_sealed WHERE key=?',session.fileId));
  });
});
