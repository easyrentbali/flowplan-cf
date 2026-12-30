import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeConnection} from '../lib/workers/sqlite';
import {workerContexts,type WorkerSqlContext} from '../lib/workers/context';
import {NativeTransactions} from '../lib/workers/transactions';
import {installTracking,APP_META_SCHEMA,APP_JOURNAL_SCHEMA} from '../lib/workers/commit';
import {installOutbox,stageOutbox} from '../lib/workers/outbox';
process.env.FLOWPLAN_DATA_DIR=mkdtempSync(join(tmpdir(),'flowplan-native-schema-'));
const {db:connection,id,run,one}=await import('../lib/db');
const {command,bootstrap}=await import('../lib/api');
const {createWorkspace}=await import('../lib/seed');
const user={id:id(),name:'Native schema fixture',email:'native-schema@example.test',groups:[],isAdmin:true,disabled:0,created_at:''};
await run('INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)',user.id,user.id,user.name,user.email);
const wid=await createWorkspace(user.id,'Native schema fixture'),sid=(await bootstrap(user,wid)).spaces[0].id;
const page=id();await command(user,{action:'page.create',pageId:page,workspaceId:wid,spaceId:sid,title:'Schema fixture',kind:'database',databaseKind:'empty'});
const before=(await import('../lib/api')).database;
const old=await before(page);
for(let i=0;i<282;i++)await run('INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)',id(),page,JSON.stringify({title:'Retained '+i}),i,user.id,user.id);
await run('DELETE FROM row_activity_queue');
await run('DELETE FROM search_dirty');
await run('DELETE FROM ai_embed_dirty');
const d=connection();let depth=0;
const sql={exec<T extends Record<string,any>>(query:string,...params:any[]){const stmt=d.prepare(query),rows=stmt.all(...params.map(x=>x instanceof ArrayBuffer?Buffer.from(x):x));return{toArray:()=>rows as T[],columnNames:stmt.columns().map(x=>x.name),rowsRead:rows.length,rowsWritten:0};}};
const shapes=d.prepare('PRAGMA table_list').all().filter((t:any)=>t.type==='table'&&!t.name.startsWith('sqlite_')&&!t.name.startsWith('_flowplan_cf_')&&!t.wr).map((t:any)=>({name:t.name,columns:d.prepare('PRAGMA table_info("'+t.name.replaceAll('"','""')+'")').all().map((c:any)=>c.name)}));
sql.exec(APP_META_SCHEMA);sql.exec(APP_JOURNAL_SCHEMA);sql.exec('INSERT INTO _flowplan_cf_app_head VALUES(1,0,NULL,NULL)');installOutbox(sql);installTracking(sql,shapes);
const storage={transaction:async<T>(callback:()=>Promise<T>)=>{const n=depth++,name='schema_'+n;d.exec(n?'SAVEPOINT '+name:'BEGIN');try{const value=await callback();d.exec(n?'RELEASE '+name:'COMMIT');return value;}catch(e){d.exec(n?'ROLLBACK TO '+name:'ROLLBACK');if(n)d.exec('RELEASE '+name);throw e;}finally{depth--;}}};
const tx=new NativeTransactions(storage,async()=>{await stageOutbox(sql,shapes,async()=>{});});
const scope:WorkerSqlContext={connection:nativeConnection(sql),transaction:f=>tx.transaction(f),read:f=>tx.read(f),ended:false,after:[],uploads:{get:async()=>null,head:async()=>null,put:async()=>null}};
const {searchSchemaRefresh}=await import('../lib/search-schema-refresh');
test('native refresh retains permission, removal, computed and restored-value invalidation',async()=>{
 const base=[{id:'title',name:'Title',type:'text' as const}];
 const date={id:'source.date[0]',name:'Source date',type:'date' as const};
 assert.equal(await searchSchemaRefresh(page,base,[...base,date]),true,'ordinary SQLite behavior is unchanged');
 await workerContexts.run(scope,async()=>{
  assert.equal(await searchSchemaRefresh(page,base,base),false);
  assert.equal(await searchSchemaRefresh(page,base,[...base,date],true),true);
  assert.equal(await searchSchemaRefresh(page,base,[...base,date]),false);
  assert.equal(await searchSchemaRefresh(page,base,[{...base[0],searchable:false},date]),true);
  assert.equal(await searchSchemaRefresh(page,base,[{...base[0],access:{read:{groups:['owners']}}} as any,date]),true);
  assert.equal(await searchSchemaRefresh(page,[...base,date],base),true);
  for(const type of ['formula','rollup','created_at','updated_at','created_by','updated_by','id','progress','time','relation','sla'])
   assert.equal(await searchSchemaRefresh(page,base,[...base,{...date,type} as any]),true,type);
  await run('UPDATE rows SET cells=? WHERE id=(SELECT id FROM rows WHERE page_id=? LIMIT 1)',JSON.stringify({title:'Retained','source.date[0]':null}),page);
  assert.equal(await searchSchemaRefresh(page,base,[...base,date]),true,'literal restored cell keys must reindex even when null');
  await run('UPDATE rows SET cells=? WHERE cells LIKE ?',JSON.stringify({title:'Retained'}),'%source.date%');
 });
 // These fixture-only writes are outside a native transaction. Reset tracking
 // before exercising the real command/outbox admission below.
 sql.exec('DELETE FROM _flowplan_cf_delta');
 await run('DELETE FROM row_activity_queue');
 await run('DELETE FROM search_dirty');
 await run('DELETE FROM ai_embed_dirty');
 sql.exec('DELETE FROM _flowplan_cf_delta');
});
test('adding empty stored fields to 282 native records stays inside real outbox admission',async()=>{
 await workerContexts.run(scope,async()=>{
  const initialDirty=await one<{n:number}>('SELECT COUNT(*) n FROM search_dirty WHERE page_id=?',page);
  const fields=[...old.fields,{id:'source_created',name:'Source created at',type:'date'},{id:'source_edited',name:'Source edited at',type:'date'}];
  await command(user,{action:'database.update',pageId:page,version:old.version,fields,views:old.views});
  assert.equal((await before(page)).fields.length,old.fields.length+2);
  assert.equal((await one<{n:number}>('SELECT COUNT(*) n FROM rows WHERE page_id=?',page))?.n,282);
  const rows=await one<{n:number}>("SELECT COUNT(*) n FROM search_dirty WHERE page_id=?",page);
  assert.equal(rows?.n,initialDirty?.n);
 });
});

test('native backlink refresh drains more than190 sources with real outbox admission',async()=>{
 const {drainTextLinks}=await import('../lib/text-links');
 const links=Array.from({length:36},(_,i)=>'<a href="/#page=target_'+i+'">target</a>').join('');
 await run('UPDATE rows SET content=? WHERE page_id=?',links,page);
 await run('DELETE FROM row_activity_queue');
 sql.exec('DELETE FROM _flowplan_cf_delta');
 await workerContexts.run(scope,async()=>{
  await drainTextLinks();
  assert.equal((await one<{n:number}>('SELECT COUNT(*) n FROM text_link_dirty'))?.n,0);
  assert.equal((await one<{n:number}>('SELECT COUNT(*) n FROM text_links WHERE row_id IN (SELECT id FROM rows WHERE page_id=?)',page))?.n,282*36);
 });
 await run("INSERT INTO text_link_dirty(page_id,row_id) SELECT '',id FROM rows WHERE page_id=? ON CONFLICT DO NOTHING",page);
 sql.exec('DELETE FROM _flowplan_cf_delta');
 await workerContexts.run(scope,async()=>{
  await drainTextLinks();
  assert.equal((await one<{n:number}>('SELECT COUNT(*) n FROM text_link_dirty'))?.n,0);
  assert.equal((await one<{n:number}>('SELECT COUNT(*) n FROM text_links WHERE row_id IN (SELECT id FROM rows WHERE page_id=?)',page))?.n,282*36);
 });
});

test('native record preview refresh fits the real outbox for a large database',async()=>{
 const {recordPreviews}=await import('../lib/record-previews');
 const {rows}=await import('../lib/api');
 await workerContexts.run(scope,async()=>{
  const records=await rows(page);
  const result=await recordPreviews(page,records);
  assert.equal(result.previews.size,282);
  assert.equal((await one<{n:number}>('SELECT COUNT(*) n FROM row_preview_dirty WHERE row_id IN (SELECT id FROM rows WHERE page_id=?)',page))?.n,0);
 });
});

test('same-space parent moves do not rewrite descendant spaces and exceed native admission',async()=>{
 const parent=id();await command(user,{action:'page.create',pageId:parent,workspaceId:wid,spaceId:sid,title:'Destination',kind:'document'});
 for(let i=0;i<92;i++)await run('INSERT INTO pages(id,workspace_id,space_id,parent_id,title,kind,created_by) VALUES(?,?,?,?,?,?,?)',id(),wid,sid,page,'Child '+i,'document',user.id);
 await run('DELETE FROM search_dirty');await run('DELETE FROM ai_embed_dirty');await run('DELETE FROM row_activity_queue');
 sql.exec('DELETE FROM _flowplan_cf_delta');
 await workerContexts.run(scope,async()=>{
  await command(user,{action:'page.move',pageId:page,parentId:parent});
  assert.equal((await one<{parent_id:string}>('SELECT parent_id FROM pages WHERE id=?',page))?.parent_id,parent);
  assert.equal((await one<{n:number}>('SELECT COUNT(*) n FROM pages WHERE parent_id=? AND space_id=?',page,sid))?.n,92);
 });
});
