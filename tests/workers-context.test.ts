import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { workerContexts, workerContext, type WorkerSqlContext } from '../lib/workers/context';
import { nativeFileResponse } from '../lib/workers/files';

test('native SQL contexts are isolated across awaits and ended scopes reject background access', async () => {
  const one = { ended: false } as WorkerSqlContext, two = { ended: false } as WorkerSqlContext;
  assert.equal(workerContext(), undefined);
  await Promise.all([one, two].map(scope => workerContexts.run(scope, async () => {
    assert.equal(workerContext(), scope);await Promise.resolve();assert.equal(workerContext(), scope);
  })));
  one.ended = true;
  assert.throws(() => workerContexts.run(one, () => workerContext()), /scope has ended/);
});

test('existing Db callbacks use native nested rollback and preserve outer read-after-write', async t => {
  const d = new DatabaseSync(':memory:');t.after(() => d.close());
  d.exec('CREATE TABLE sample(id TEXT PRIMARY KEY,value INTEGER)');d.exec("INSERT INTO sample VALUES('one',0)");
  const { createSqliteDb } = await import('../lib/db-driver/sqlite');
  const { dbContext, currentTx } = await import('../lib/db-driver/context');
  const previous = { ...dbContext.hooks };let before = 0, depth = 0;
  dbContext.hooks.beforeCommit = async () => { before++; };
  dbContext.hooks.afterCommit = async () => {};
  t.after(() => { dbContext.hooks = previous; });
  const scope = { connection: d, after: [], ended: false, transaction: async <T>(callback: () => Promise<T>) => {
    const nested = depth++ > 0, name = 'native_' + depth;
    d.exec(nested ? 'SAVEPOINT ' + name : 'BEGIN');
    try { const value = await callback();d.exec(nested ? 'RELEASE ' + name : 'COMMIT');return value; }
    catch (error) { d.exec(nested ? 'ROLLBACK TO ' + name : 'ROLLBACK');if (nested) d.exec('RELEASE ' + name);throw error; }
    finally { depth--; }
  } } as unknown as WorkerSqlContext;
  await workerContexts.run(scope, async () => {
    const db = createSqliteDb();
    await db.tx(async () => {
      assert.equal(currentTx()?.depth, 0);
      await db.run("UPDATE sample SET value=1 WHERE id='one'");
      await assert.rejects(() => db.tx(async () => {
        assert.equal(currentTx()?.depth, 1);
        await db.run("UPDATE sample SET value=2 WHERE id='one'");
        await Promise.resolve();throw Error('nested failure');
      }), /nested failure/);
      assert.equal((await db.one<{ value: number }>('SELECT value FROM sample'))?.value, 1);
    });
    assert.equal(before, 1);assert.equal(scope.after.length, 1);
    await assert.rejects(() => db.tx(async () => { await db.run("UPDATE sample SET value=3 WHERE id='one'");throw Error('outer failure'); }), /outer failure/);
    assert.equal((await db.one<{ value: number }>('SELECT value FROM sample'))?.value, 1);
  });
});

test('private R2 originals support ranges, HEAD and denial without buffering a large file', async () => {
  const calls: any[] = [];
  const uploads = { async head(key: string) { return key.endsWith('missing') ? null : { size: 218_000_000 }; }, async get(key: string, options: any) {
    calls.push({ key, options });
    return { body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2]));controller.close(); } }) };
  } };
  const scope = { ended: false, uploads } as unknown as WorkerSqlContext;
  const file = { id: 'owned-file', name: 'original.png', mime: 'image/png' };
  assert.equal(await nativeFileResponse(new Request('https://example.invalid'), file), null);
  await workerContexts.run(scope, async () => {
    const url = 'https://example.invalid/api/files/owned-file';
    const range = await nativeFileResponse(new Request(url, { headers: { Range: 'bytes=100-101' } }), file);
    assert.equal(range?.status, 206);assert.equal(range.headers.get('Content-Range'), 'bytes 100-101/218000000');
    assert.deepEqual(new Uint8Array(await range.arrayBuffer()), new Uint8Array([1, 2]));
    assert.deepEqual(calls[0].options.range, { offset: 100, length: 2 });
    const head = await nativeFileResponse(new Request(url, { method: 'HEAD' }), file);
    assert.equal(head?.headers.get('Content-Length'), '218000000');assert.equal(head?.body, null);
    assert.equal((await nativeFileResponse(new Request(url), { ...file, id: '../unsafe' }))?.status, 404);
    assert.equal((await nativeFileResponse(new Request(url), { ...file, id: 'missing' }))?.status, 404);
    for (const value of ['bytes=', 'bytes=-', 'bytes=999999999-', 'bytes=2-1', 'bytes=0-1,4-5'])
      assert.equal((await nativeFileResponse(new Request(url, { headers: { Range: value } }), file))?.status, 416);
    const suffix = await nativeFileResponse(new Request(url, { method: 'HEAD', headers: { Range: 'bytes=-2' } }), file);
    assert.equal(suffix?.headers.get('Content-Range'), 'bytes 217999998-217999999/218000000');
    assert.equal((await nativeFileResponse(new Request(url, { method: 'HEAD' }), { ...file, mime: 'text/html' }))?.headers.get('Content-Type'), 'application/octet-stream');
  });
});

test('standalone native Db writes commit separately while business callbacks remain one atomic unit', async t => {
  const d = new DatabaseSync(':memory:');t.after(() => d.close());d.exec('CREATE TABLE sample(id INTEGER PRIMARY KEY,value INTEGER)');d.exec('INSERT INTO sample VALUES(1,0)');
  const { NativeTransactions } = await import('../lib/workers/transactions');
  const { createSqliteDb } = await import('../lib/db-driver/sqlite');
  const { dbContext } = await import('../lib/db-driver/context');
  const previous={...dbContext.hooks};dbContext.hooks.beforeCommit=async()=>{};dbContext.hooks.afterCommit=async()=>{};t.after(()=>{dbContext.hooks=previous;});
  let depth=0,commits=0;
  const storage={transaction:async<T>(fn:()=>Promise<T>)=>{const nested=depth++>0,name='s'+depth;d.exec(nested?'SAVEPOINT '+name:'BEGIN');try{const v=await fn();d.exec(nested?'RELEASE '+name:'COMMIT');return v;}catch(e){d.exec(nested?'ROLLBACK TO '+name:'ROLLBACK');if(nested)d.exec('RELEASE '+name);throw e;}finally{depth--;}}};
  const tx=new NativeTransactions(storage,async()=>{commits++;});
  const scope={connection:d,ended:false,after:[],transaction:<T>(fn:()=>Promise<T>)=>tx.transaction(fn),read:<T>(fn:()=>T)=>tx.read(fn)}as unknown as WorkerSqlContext;
  await workerContexts.run(scope,async()=>{
    const db=createSqliteDb();await db.run('UPDATE sample SET value=1');assert.equal(commits,1);
    await db.tx(async()=>{await db.run('UPDATE sample SET value=2');await db.run('UPDATE sample SET value=3');assert.equal((await db.one<{value:number}>('SELECT value FROM sample'))?.value,3);});
    assert.equal(commits,2);
    await assert.rejects(()=>db.tx(async()=>{await db.run('UPDATE sample SET value=4');throw Error('refused');}),/refused/);
    assert.equal((await db.one<{value:number}>('SELECT value FROM sample'))?.value,3);assert.equal(commits,2);
    const row=await db.one<{value:number}>('UPDATE sample SET value=5 RETURNING value');assert.equal(row?.value,5);assert.equal(commits,3);
  });
});

test('application write introspection leaves reserved native SQLite metadata untouched', async t => {
  const d=new DatabaseSync(':memory:');t.after(()=>d.close());
  d.exec('CREATE TABLE sample(id TEXT PRIMARY KEY);CREATE TABLE _cf_KV(k TEXT);CREATE TABLE __cf_kv(k TEXT);CREATE TABLE _flowplan_cf_delta(k TEXT)');
  const {nativeConnection}=await import('../lib/workers/sqlite');
  const seen:string[]=[];
  const native=nativeConnection({exec<T extends Record<string,any>>(statement:string,...params:any[]){
    seen.push(statement);
    if(/^PRAGMA foreign_key_list\("_(cf_|_cf_|flowplan_cf_)/i.test(statement))throw Error('not authorized: SQLITE_AUTH');
    const stmt=d.prepare(statement);const rows=stmt.all(...params);return{toArray:()=>rows as unknown as T[],columnNames:[],rowsRead:rows.length,rowsWritten:0};
  }});
  const {sqliteRun}=await import('../lib/db');
  await workerContexts.run({connection:native,ended:false,after:[],transaction:async callback=>callback(),uploads:{get:async()=>null,head:async()=>null,put:async()=>null}}as WorkerSqlContext,async()=>{
    sqliteRun('INSERT INTO sample VALUES(?)','synthetic');
  });
  assert.deepEqual(d.prepare('SELECT * FROM sample').all().map(r=>r.id),['synthetic']);
  assert.ok(seen.includes('PRAGMA foreign_key_list("sample")'));
  assert.ok(!seen.some(s=>/^PRAGMA foreign_key_list\("_/i.test(s)));
});


test('handled request errors remain in their native private context, with first error preserved', async () => {
  const {serverError}=await import('../lib/request-context');
  const scope={ended:false} as WorkerSqlContext;
  const error=new Error('synthetic failure');
  await workerContexts.run(scope,async()=>{assert.equal(serverError(error),500);serverError(new Error('later'));assert.equal(scope.error,error);});
  assert.equal(workerContext(),undefined);
});
