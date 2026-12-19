import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { APP_META_SCHEMA, APP_JOURNAL_SCHEMA, installTracking, changes, commitChanges, reconcileWorkspace } from '../lib/workers/commit';
import { nativeConnection, type NativeSql } from '../lib/workers/sqlite';
import { FakeD1 } from './helpers/d1';

function fixture(t: { after(fn: () => void): void }) {
  const d = new DatabaseSync(':memory:'), binding = new FakeD1();
  t.after(() => { d.close(); binding.db.close(); });
  const sql: NativeSql = {
    exec(query: string, ...params: any[]) {
      if (!params.length && /^(CREATE|DROP|PRAGMA)/i.test(query)) { d.exec(query); return { toArray: () => [], columnNames: [], rowsRead: 0, rowsWritten: 0 }; }
      const stmt = d.prepare(query);
      const rows = stmt.all(...params.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v));
      return { toArray: () => rows, columnNames: rows.length ? Object.keys(rows[0]) : [], rowsRead: rows.length, rowsWritten: 0 } as any;
    },
  };
  for (const db of [d, binding.db]) {
    db.exec(APP_META_SCHEMA); db.exec(APP_JOURNAL_SCHEMA);
    db.exec("INSERT INTO _flowplan_cf_app_head VALUES(1,0,NULL,NULL)");
    db.exec('CREATE TABLE records(id TEXT PRIMARY KEY,value BLOB,version INTEGER DEFAULT 1)');
    db.prepare('INSERT INTO records(rowid,id,value) VALUES(?,?,?)').run(1, 'record', new Uint8Array([1, 2]));
  }
  const shapes = [{ name: 'records', columns: ['id', 'value', 'version'] }];
  installTracking(sql, shapes);
  assert.ok(d.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all().every(row => !String(row.name).toLowerCase().startsWith('_cf_')), 'Native platform reserves the _cf_ prefix');
  const objects = new Map<string, Uint8Array>();
  const bucket = { async put(key: string, data: Uint8Array) { objects.set(key, Uint8Array.from(data)); }, async get(key: string) {
    const data = objects.get(key); return data ? { arrayBuffer: async () => Uint8Array.from(data).buffer } : null;
  } };
  return { d, binding, sql, shapes, bucket, objects };
}

test('native SQLite connection preserves BLOBs, SQL changes, row IDs and read-after-write', t => {
  const { sql } = fixture(t), db = nativeConnection(sql);
  const result = db.prepare('UPDATE records SET value=? WHERE id=?').run(new Uint8Array([255, 128]), 'record');
  assert.equal(result.changes, 1);
  assert.deepEqual((db.prepare('SELECT value FROM records WHERE id=?').get('record') as any).value, new Uint8Array([255, 128]));
  assert.equal(db.prepare('SELECT id FROM records WHERE id=?').get('missing'), undefined);
  assert.equal([...db.prepare('SELECT * FROM records').iterate()].length, 1);
  assert.equal(db.isOpen, true);
});

test('native trigger/default results commit as exact row images with D1 epoch and receipt', async t => {
  const { d, binding, sql, shapes, bucket } = fixture(t);
  sql.exec("CREATE TRIGGER bump AFTER UPDATE OF value ON records BEGIN UPDATE records SET version=version+1 WHERE rowid=NEW.rowid; END");
  d.prepare('UPDATE records SET value=? WHERE id=?').run(new Uint8Array([4, 5, 6]), 'record');
  assert.equal(changes(sql, shapes).length, 1);
  await commitChanges(binding, bucket, sql, shapes, 'request:one');
  assert.deepEqual(binding.db.prepare('SELECT * FROM records').get(), d.prepare('SELECT * FROM records').get());
  assert.equal((binding.db.prepare('SELECT epoch FROM _flowplan_cf_app_head').get() as any).epoch, 1);
  assert.equal(changes(sql, shapes).length, 0);
  assert.equal((await commitChanges(binding, bucket, sql, shapes, 'request:read')).changed, false);
});

test('stale D1 epoch aborts all remote mutations without replaying an application callback', async t => {
  const { d, binding, sql, shapes, bucket } = fixture(t);
  d.exec("UPDATE records SET value='changed'");
  binding.db.exec('UPDATE _flowplan_cf_app_head SET epoch=1');
  await assert.rejects(() => commitChanges(binding, bucket, sql, shapes, 'request:stale'));
  assert.deepEqual((binding.db.prepare('SELECT value FROM records').get() as any).value, new Uint8Array([1, 2]));
  assert.equal((d.prepare('SELECT epoch FROM _flowplan_cf_app_head').get() as any).epoch, 0);
});

test('lost D1 commit response reconciles through its exact receipt', async t => {
  const { d, binding, sql, shapes, bucket } = fixture(t);
  d.exec("INSERT INTO records(id,value) VALUES('second','saved')"); binding.loseBatchResponse = true;
  await commitChanges(binding, bucket, sql, shapes, 'request:lost-response');
  assert.equal(binding.batches, 1);
  assert.equal((binding.db.prepare('SELECT count(*) AS n FROM records').get() as any).n, 2);
});

test('D1-committed/local-rolled-back state recovers exact rows from immutable journals', async t => {
  const { d, binding, sql, shapes, bucket } = fixture(t);
  d.exec('BEGIN');
  d.exec("UPDATE records SET value='committed',version=3 WHERE id='record'");
  await commitChanges(binding, bucket, sql, shapes, 'request:commit-then-local-crash');
  d.exec('ROLLBACK');
  assert.equal((d.prepare('SELECT epoch FROM _flowplan_cf_app_head').get() as any).epoch, 0);
  d.exec('BEGIN');
  await reconcileWorkspace(binding, bucket, sql, shapes);
  d.exec('COMMIT');
  assert.deepEqual(binding.db.prepare('SELECT * FROM records').get(), d.prepare('SELECT * FROM records').get());
  assert.equal((d.prepare('SELECT epoch FROM _flowplan_cf_app_head').get() as any).epoch, 1);
});

test('journal corruption prevents recovered state from being accepted', async t => {
  const { d, binding, sql, shapes, bucket, objects } = fixture(t);
  d.exec('BEGIN');d.exec("UPDATE records SET value='commit'");
  await commitChanges(binding, bucket, sql, shapes, 'request:corruption');d.exec('ROLLBACK');
  for (const key of objects.keys()) objects.set(key, new Uint8Array([0]));
  d.exec('BEGIN');
  await assert.rejects(() => reconcileWorkspace(binding, bucket, sql, shapes), /corrupt/);
  d.exec('ROLLBACK');
  assert.equal((d.prepare('SELECT epoch FROM _flowplan_cf_app_head').get() as any).epoch, 0);
});

test('outer UPSERT conflict policies do not override transaction-delta deduplication',async t=>{
  const {d,binding,sql,shapes,bucket}=fixture(t);
  const upsert=d.prepare('INSERT INTO records(id,value) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value');
  upsert.run('record','first');upsert.run('record','last');
  assert.equal(changes(sql,shapes).length,1);
  await commitChanges(binding,bucket,sql,shapes,'request:upsert');
  assert.deepEqual(binding.db.prepare('SELECT * FROM records').get(),d.prepare('SELECT * FROM records').get());
});
