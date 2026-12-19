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
