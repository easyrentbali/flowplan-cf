import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {FakeD1} from './helpers/d1';
import {APP_META_SCHEMA,APP_JOURNAL_SCHEMA,installTracking} from '../lib/workers/commit';
import {installOutbox,outboxActive,stageOutbox,replicationStatus,replicateOne} from '../lib/workers/outbox';
import {NativeTransactions} from '../lib/workers/transactions';
import type {NativeSql} from '../lib/workers/sqlite';

function fixture(t:{after(fn:()=>void):void}) {
 const db=new DatabaseSync(':memory:'),remote=new FakeD1();t.after(()=>{db.close();remote.db.close()});
 let failAck=false,failAlarm=false,alarms=0,depth=0;
 const sql:NativeSql={exec<T extends Record<string,any>>(query:string,...params:any[]){
  if(failAck&&query.startsWith('DELETE FROM _flowplan_cf_outbox_parts')){failAck=false;throw Error('local acknowledgement lost')}
  if(!params.length&&/^(CREATE|DROP|PRAGMA)/i.test(query)){db.exec(query);return{toArray:()=>[],columnNames:[],rowsRead:0,rowsWritten:0}}
  const rows=db.prepare(query).all(...params.map(v=>v instanceof ArrayBuffer?new Uint8Array(v):v));return{toArray:()=>rows as T[],columnNames:rows.length?Object.keys(rows[0]):[],rowsRead:rows.length,rowsWritten:0};
 }};
 for(const d of [db,remote.db]){d.exec(APP_META_SCHEMA);d.exec(APP_JOURNAL_SCHEMA);d.exec('INSERT INTO _flowplan_cf_app_head VALUES(1,0,NULL,NULL)');d.exec("CREATE TABLE records(id TEXT PRIMARY KEY,value BLOB);INSERT INTO records VALUES('one','original')")}
 const shapes=[{name:'records',columns:['id','value']}];installTracking(sql,shapes);installOutbox(sql);
 const storage={transaction:async<T>(fn:()=>Promise<T>)=>{const nested=depth++>0,name='sp'+depth;db.exec(nested?'SAVEPOINT '+name:'BEGIN');try{const result=await fn();db.exec(nested?'RELEASE '+name:'COMMIT');return result}catch(e){db.exec(nested?'ROLLBACK TO '+name:'ROLLBACK');if(nested)db.exec('RELEASE '+name);throw e}finally{depth--}}};
 const tx=new NativeTransactions(storage,()=>stageOutbox(sql,shapes,async()=>{if(failAlarm)throw Error('alarm unavailable');alarms++}));
 const objects=new Map<string,Uint8Array>();let puts=0,gets=0;
 const bucket={put:async(key:string,data:Uint8Array)=>{puts++;if(objects.has(key))return null;objects.set(key,Uint8Array.from(data));return{}},get:async(key:string)=>{gets++;const d=objects.get(key);return d?{arrayBuffer:async()=>Uint8Array.from(d).buffer}:null}};
 const write=(value:any)=>tx.transaction(async()=>{db.prepare('UPDATE records SET value=? WHERE id=?').run(value,'one')});
 const flush=()=>replicateOne(remote,bucket,sql,shapes,tx);
 const value=()=>db.prepare('SELECT value FROM records').get()!.value;
 return{db,remote,sql,shapes,tx,storage,bucket,objects,write,flush,value,status:()=>replicationStatus(sql),failAck:()=>{failAck=true},failAlarm:()=>{failAlarm=true},alarms:()=>alarms,puts:()=>puts,gets:()=>gets};
}

test('acknowledged native write atomically retains its outbox and alarm without contacting D1 or R2',async t=>{
 const f=fixture(t);await f.write('saved');assert.equal(f.value(),'saved');assert.equal(f.remote.batches,0);assert.equal(f.puts(),0);assert.equal(f.alarms(),1);assert.equal(f.status().pendingJournals,1);assert.equal(f.status().localEpoch,1);assert.equal(f.status().replicatedEpoch,0);
 assert.equal(f.remote.db.prepare('SELECT value FROM records').get()!.value,'original');
 await f.flush();assert.equal(f.remote.db.prepare('SELECT value FROM records').get()!.value,'saved');assert.equal(f.status().pendingJournals,0);assert.equal(f.status().replicatedEpoch,1);assert.equal(f.gets(),0,'R2 checksum-validated publication needs no immediate readback');assert.equal(await f.flush(),false);
});
test('native rollback and failed alarm admission leave no acknowledged application change or outbox',async t=>{
 const f=fixture(t);await assert.rejects(()=>f.tx.transaction(async()=>{f.db.exec("UPDATE records SET value='unsafe'");throw Error('cancelled')}));assert.equal(f.value(),'original');assert.equal(f.status().pendingJournals,0);
 f.failAlarm();await assert.rejects(()=>f.write('unsafe'),/alarm unavailable/);assert.equal(f.value(),'original');assert.equal(f.status().localEpoch,0);assert.equal(f.status().pendingJournals,0);
});
test('nested callback rollback stages only the final outer changes and runs no callback twice',async t=>{
 const f=fixture(t);let calls=0;await f.tx.transaction(async()=>{calls++;f.db.exec("UPDATE records SET value='outer'");await assert.rejects(()=>f.tx.transaction(async()=>{f.db.exec("UPDATE records SET value='inner'");throw Error('inner')}))});assert.equal(calls,1);assert.equal(f.value(),'outer');assert.equal(f.status().pendingJournals,1);await f.flush();assert.equal(f.remote.db.prepare('SELECT value FROM records').get()!.value,'outer');
});
test('D1 outage preserves native durability and later ordered catch-up',async t=>{
 const f=fixture(t);f.remote.failBatch=true;await f.write('first');await assert.rejects(f.flush);assert.equal(f.value(),'first');assert.equal(f.status().pendingJournals,1);await f.write('second');assert.equal(await f.tx.read(f.value),'second');f.remote.failBatch=false;
 await f.flush();assert.equal(f.remote.db.prepare('SELECT value FROM records').get()!.value,'first');await f.flush();assert.equal(f.remote.db.prepare('SELECT value FROM records').get()!.value,'second');assert.equal(f.status().replicatedEpoch,2);assert.equal(f.status().pendingJournals,0);assert.equal(f.gets(),1,'retry reconciles the existing immutable journal');
});
test('an in-flight replica request does not block independent native reads or saves',async t=>{
 const f=fixture(t);await f.write('first');let entered!:()=>void,release!:()=>void;const started=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r),batch=f.remote.batch.bind(f.remote);f.remote.batch=async(...args)=>{entered();await gate;return batch(...args)};
 const pending=f.flush();await started;assert.equal(await f.tx.read(f.value),'first');await f.write('second');assert.equal(f.value(),'second');release();await pending;assert.equal(f.status().pendingJournals,1);await f.flush();assert.equal(f.status().replicatedEpoch,2);
});
test('restart reads durable pending entries and never reverses newer local state from D1',async t=>{
 const f=fixture(t);await f.write('survives');const restarted=new NativeTransactions(f.storage,()=>stageOutbox(f.sql,f.shapes,async()=>{}));assert.equal(outboxActive(f.sql),true);installOutbox(f.sql);assert.equal(f.status().replicatedEpoch,0);await replicateOne(f.remote,f.bucket,f.sql,f.shapes,restarted);assert.equal(f.value(),'survives');assert.equal(f.status().replicatedEpoch,1);
});
test('lost D1 commit response is reconciled through its exact immutable operation receipt',async t=>{
 const f=fixture(t);await f.write('saved');f.remote.loseBatchResponse=true;await f.flush();assert.equal(f.remote.batches,1);assert.equal(f.status().pendingJournals,0);
});
test('remote commit followed by local acknowledgement failure safely resumes without duplicate remote writes',async t=>{
 const f=fixture(t);await f.write('saved');f.failAck();await assert.rejects(f.flush,/acknowledgement lost/);assert.equal(f.status().replicatedEpoch,0);assert.equal(f.status().pendingJournals,1);assert.equal(f.remote.batches,1);await f.flush();assert.equal(f.remote.batches,1);assert.equal(f.status().pendingJournals,0);assert.equal(f.value(),'saved');
});
test('large BLOB journal chunks preserve exact bytes through native restart and D1 replication',async t=>{
 const f=fixture(t),bytes=Uint8Array.from({length:160003},(_,i)=>i%251);await f.write(bytes);assert.ok(Number(f.db.prepare('SELECT COUNT(*) AS n FROM _flowplan_cf_outbox_parts').get()!.n)>1);await f.flush();assert.deepEqual(f.remote.db.prepare('SELECT value FROM records').get()!.value,bytes);
});
test('corrupt local or pre-existing remote journals fail closed and retain the durable outbox',async t=>{
 const f=fixture(t);await f.write('saved');f.db.prepare('UPDATE _flowplan_cf_outbox_parts SET body=? WHERE part=0').run(new Uint8Array([1]));await assert.rejects(f.flush,/byte count/);assert.equal(f.status().pendingJournals,1);assert.equal(f.remote.batches,0);
});
test('bounded backlog rejects the next save atomically without dropping already durable entries',async t=>{
 const f=fixture(t);f.db.exec("INSERT INTO _flowplan_cf_outbox VALUES(99,'synthetic-limit','limit',67108864,1)");await assert.rejects(()=>f.write('blocked'),/backlog is full/);assert.equal(f.value(),'original');assert.equal(f.status().localEpoch,0);assert.equal(f.status().pendingJournals,1);
});
test('overwide application transactions roll back rather than exceeding replica admission',async t=>{
 const f=fixture(t);await assert.rejects(()=>f.tx.transaction(async()=>{const s=f.db.prepare('INSERT INTO records VALUES(?,?)');for(let i=0;i<191;i++)s.run('bulk'+i,'value')}),/row-image admission/);assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM records').get()!.n,1);assert.equal(f.status().pendingJournals,0);
});

test('checksum corruption with an unchanged byte count cannot reach the replica',async t=>{
 const f=fixture(t);await f.write('saved');const chunk=f.db.prepare('SELECT body FROM _flowplan_cf_outbox_parts WHERE part=0').get()!.body as Uint8Array;chunk[0]^=1;f.db.prepare('UPDATE _flowplan_cf_outbox_parts SET body=? WHERE part=0').run(chunk);await assert.rejects(f.flush,/checksum mismatch/);assert.equal(f.remote.batches,0);assert.equal(f.status().pendingJournals,1);
});
test('a conflicting existing remote object is not accepted as a durable journal',async t=>{
 const f=fixture(t);await f.write('saved');const h=f.db.prepare('SELECT journal_key FROM _flowplan_cf_app_head').get()!.journal_key as string;f.objects.set(h,new Uint8Array([1]));await assert.rejects(f.flush,/Existing replica journal checksum/);assert.equal(f.remote.batches,0);assert.equal(f.status().pendingJournals,1);
});
test('replica epoch gaps and missing journal chunks remain pending for explicit recovery',async t=>{
 const f=fixture(t);await f.write('saved');f.db.exec('UPDATE _flowplan_cf_replica SET epoch=4');await assert.rejects(f.flush,/epoch discontinuity/);f.db.exec('UPDATE _flowplan_cf_replica SET epoch=0');f.db.exec('DELETE FROM _flowplan_cf_outbox_parts');await assert.rejects(f.flush,/Incomplete durable outbox/);assert.equal(f.status().pendingJournals,1);
});
test('the total journal-byte admission bound rolls back oversized single writes',async t=>{
 const f=fixture(t);await assert.rejects(()=>f.write('x'.repeat(8*1024*1024)),/journal exceeds admission/);assert.equal(f.value(),'original');assert.equal(f.status().pendingJournals,0);
});
