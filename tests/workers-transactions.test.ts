import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { NativeTransactions } from '../lib/workers/transactions';

function setup(t: { after(fn: () => void): void }) {
  const d = new DatabaseSync(':memory:');t.after(() => d.close());d.exec('CREATE TABLE sample(id INTEGER PRIMARY KEY,value INTEGER)');d.exec('INSERT INTO sample VALUES(1,0)');
  let depth = 0, commits = 0, failCommit = false;
  const storage = { transaction: async <T>(fn: () => Promise<T>) => {
    const nested = depth++ > 0, name = 'sp' + depth;d.exec(nested ? 'SAVEPOINT ' + name : 'BEGIN');
    try { const value = await fn();d.exec(nested ? 'RELEASE ' + name : 'COMMIT');return value; }
    catch (error) { d.exec(nested ? 'ROLLBACK TO ' + name : 'ROLLBACK');if (nested) d.exec('RELEASE ' + name);throw error; }
    finally { depth--; }
  } };
  const tx = new NativeTransactions(storage, async () => { if (failCommit) throw Error('D1 unavailable');commits++; });
  return { d, tx, commits: () => commits, fail: () => { failCommit = true; }, value: () => Number(d.prepare('SELECT value FROM sample').get()!.value) };
}

test('nested callbacks keep native rollback and acknowledge only one canonical commit', async t => {
  const f = setup(t);let calls = 0;
  await f.tx.transaction(async () => {
    calls++;f.d.exec('UPDATE sample SET value=1');
    await assert.rejects(() => f.tx.transaction(async () => { f.d.exec('UPDATE sample SET value=2');await Promise.resolve();throw Error('inner'); }), /inner/);
    assert.equal(await f.tx.read(f.value), 1);
  });
  assert.equal(calls, 1);assert.equal(f.commits(), 1);assert.equal(f.value(), 1);
});

test('concurrent root writes serialize and an unrelated read cannot see uncommitted state', async t => {
  const f = setup(t);let release!: () => void;const gate = new Promise<void>(r => { release = r; });
  const first = f.tx.transaction(async () => { f.d.exec('UPDATE sample SET value=1');await gate; });
  await Promise.resolve();await Promise.resolve();
  let saw = false;const read = f.tx.read(() => { saw = true;return f.value(); });
  const second = f.tx.transaction(async () => { assert.equal(f.value(), 1);f.d.exec('UPDATE sample SET value=2'); });
  await Promise.resolve();assert.equal(saw, false);release();
  await Promise.all([first, second]);assert.equal(await read, 2);assert.equal(f.commits(), 2);
});

test('canonical failure rolls back local SQL and never replays the callback', async t => {
  const f = setup(t);f.fail();let calls = 0;
  await assert.rejects(() => f.tx.transaction(async () => { calls++;f.d.exec('UPDATE sample SET value=3'); }), /D1 unavailable/);
  assert.equal(calls, 1);assert.equal(f.value(), 0);assert.equal(await f.tx.read(f.value), 0);
});
