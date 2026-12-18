import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createD1Client, D1_OPERATION_SCHEMA, D1OperationConflict, D1PendingOperation, D1UnknownOutcome,
  type D1Binding, type D1Prepared, type D1Result } from '../lib/db-driver/d1';

// Execute the same SQL on real SQLite, with D1's wire BLOBs and atomic batch
// contract. Hosted tests exercise the native Cloudflare binding separately.
class FakeD1 implements D1Binding {
  db = new DatabaseSync(':memory:');
  batches = 0;
  sessions: string[] = [];
  loseBatchResponse = false;
  loseReservationResponse = false;
  failBatch = false;
  constructor() {
    D1_OPERATION_SCHEMA.forEach(sql => this.db.exec(sql));
    this.db.exec('CREATE TABLE accounts(id TEXT PRIMARY KEY,balance INTEGER NOT NULL CHECK(balance>=0)); CREATE TABLE entries(id TEXT PRIMARY KEY,amount INTEGER NOT NULL);');
    this.db.prepare('INSERT INTO accounts VALUES(?,?)').run('account', 20);
  }
  withSession(bookmark: string) { this.sessions.push(bookmark); return this; }
  getBookmark() { return 'verified-bookmark'; }
  prepare(sql: string): D1Prepared {
    const prepared = (params: unknown[]): D1Prepared => ({
      bind: (...values) => prepared(values),
      all: async <T>() => {
        const result = this.db.prepare(sql).all(...params.map(v => Array.isArray(v) ? Uint8Array.from(v) : v) as never[]);
        if (this.loseReservationResponse && sql.startsWith('INSERT OR IGNORE INTO _flowplan_cf_operations')) {
          this.loseReservationResponse = false;
          throw new Error('lost reservation response');
        }
        return { success: true, results: result.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? Array.from(v) : v]))) as T[],
          meta: { changes: Number(this.db.prepare('SELECT changes() AS n').get()!.n) } };
      },
      run: async <T>() => prepared(params).all<T>(),
    });
    return prepared([]);
  }
  async batch<T>(statements: D1Prepared[]): Promise<D1Result<T>[]> {
    this.batches++;
    if (this.failBatch) throw new Error('transport failed before execution');
    this.db.exec('BEGIN IMMEDIATE');
    const results: D1Result<T>[] = [];
    try {
      for (const stmt of statements) results.push(await stmt.all<T>());
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    if (this.loseBatchResponse) { this.loseBatchResponse = false; throw new Error('lost committed response'); }
    return results;
  }
}
const debit = (amount: number) => [
  { sql: 'UPDATE accounts SET balance=balance-? WHERE id=? AND balance>=?', params: [amount, 'account', amount], expectChanges: 1 },
  { sql: 'INSERT INTO entries VALUES(?,?)', params: ['entry', amount], expectChanges: 1 },
];

test('D1 atomic command commits writes and receipt together, and duplicate identity replays only the receipt', async () => {
  const binding = new FakeD1(), d = createD1Client(binding);
  assert.deepEqual(await d.atomic('debit:1', debit(7), { accepted: true }), { value: { accepted: true }, replayed: false });
  assert.equal((await d.one<{ balance: number }>('SELECT balance FROM accounts WHERE id=?', 'account'))!.balance, 13);
  assert.equal((await d.one<{ n: number }>('SELECT count(*) AS n FROM entries'))!.n, 1);
  assert.deepEqual(await d.atomic('debit:1', debit(7), { accepted: true }), { value: { accepted: true }, replayed: true });
  assert.equal(binding.batches, 1);
  assert.deepEqual(binding.sessions, ['first-primary']);
  assert.equal(d.bookmark(), 'verified-bookmark');
});

test('a later failure rolls back earlier business writes and leaves the operation pending for reconciliation', async () => {
  const binding = new FakeD1(), d = createD1Client(binding);
  const plans = [...debit(7), { sql: 'INSERT INTO entries VALUES(?,?)', params: ['entry', 2] }];
  await assert.rejects(() => d.atomic('failure:1', plans, null), D1UnknownOutcome);
  assert.equal((await d.one<{ balance: number }>('SELECT balance FROM accounts'))!.balance, 20);
  assert.equal((await d.one<{ n: number }>('SELECT count(*) AS n FROM entries'))!.n, 0);
  assert.deepEqual(await d.reconcile('failure:1'), { state: 'pending' });
  await assert.rejects(() => d.atomic('failure:1', plans, null), D1PendingOperation);
  assert.equal(binding.batches, 1);
});

test('optimistic precondition failure rolls back the entire batch', async () => {
  const binding = new FakeD1(), d = createD1Client(binding);
  await assert.rejects(() => d.atomic('too-large', debit(21), null), D1UnknownOutcome);
  assert.equal((await d.one<{ balance: number }>('SELECT balance FROM accounts'))!.balance, 20);
  assert.equal((await d.all('SELECT * FROM entries')).length, 0);
});

test('a lost committed response is resolved by its receipt without sending the writes again', async () => {
  const binding = new FakeD1(), d = createD1Client(binding); binding.loseBatchResponse = true;
  assert.deepEqual(await d.atomic('lost-response', debit(5), { amount: 5 }), { value: { amount: 5 }, replayed: true });
  assert.equal(binding.batches, 1);
  assert.deepEqual(await d.reconcile('lost-response'), { state: 'complete', value: { amount: 5 } });
});

test('an uncertain reservation never admits business writes, including on a later request', async () => {
  const binding = new FakeD1(), d = createD1Client(binding); binding.loseReservationResponse = true;
  await assert.rejects(() => d.atomic('reservation-lost', debit(5), true), D1UnknownOutcome);
  await assert.rejects(() => createD1Client(binding).atomic('reservation-lost', debit(5), true), D1PendingOperation);
  assert.equal(binding.batches, 0);
});

test('identical concurrent operation identities execute the mutation once; conflicting content is refused', async () => {
  const binding = new FakeD1(), a = createD1Client(binding), b = createD1Client(binding);
  const results = await Promise.allSettled([a.atomic('concurrent', debit(2), 'ok'), b.atomic('concurrent', debit(2), 'ok')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length >= 1, true);
  assert.equal(binding.batches, 1);
  await assert.rejects(() => b.atomic('concurrent', debit(3), 'changed'), D1OperationConflict);
  assert.equal((await a.one<{ balance: number }>('SELECT balance FROM accounts'))!.balance, 18);
});

test('binary values preserve byte offsets and BLOB responses normalize to Uint8Array', async () => {
  const binding = new FakeD1(), d = createD1Client(binding);
  const bytes = Uint8Array.from([9, 1, 2, 8]).subarray(1, 3);
  assert.deepEqual((await d.one<{ value: Uint8Array }>('SELECT ? AS value', bytes))!.value, Uint8Array.from([1, 2]));
  assert.deepEqual((await d.one<{ value: Uint8Array }>('SELECT ? AS value', Uint8Array.from([3, 4]).buffer))!.value, Uint8Array.from([3, 4]));
  assert.equal(await d.one('SELECT * FROM accounts WHERE id=?', "' OR 1=1 --"), undefined);
});

test('unsupported transaction callbacks fail before executing any application code', () => {
  const d = createD1Client(new FakeD1()); let executed = false;
  assert.throws(() => d.tx(() => { executed = true; }), /Interactive transactions are not implemented/);
  assert.equal(executed, false);
});

test('D1 input budgets and explicit transaction control fail before remote admission', async () => {
  const binding = new FakeD1(), d = createD1Client(binding);
  for (const sql of ['BEGIN', ' -- comment\nCOMMIT', '/* comment */ SAVEPOINT nested', 'ROLLBACK TO nested'])
    await assert.rejects(() => d.all(sql), /transaction control/);
  await assert.rejects(() => d.all(''), /statement budget/);
  await assert.rejects(() => d.all('SELECT 1'.repeat(15000)), /statement budget/);
  await assert.rejects(() => d.all('SELECT ?', ...Array(101).fill(null)), /100 bound/);
  for (const value of [NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) await assert.rejects(() => d.all('SELECT ?', value), /precision/);
  await assert.rejects(() => d.all('SELECT ?', undefined as never), /explicit null/);
  await assert.rejects(() => d.all('SELECT ?', 'x'.repeat(1_900_001)), /inline D1/);
  await assert.rejects(() => d.all('SELECT ?', new Uint8Array(1_900_001)), /inline D1/);
  await assert.rejects(() => d.atomic('invalid id', debit(1), null), /identity/);
  await assert.rejects(() => d.atomic('empty', [], null), /1–64/);
  await assert.rejects(() => d.atomic('big', Array(65).fill(debit(1)[0]), null), /1–64/);
  await assert.rejects(() => d.atomic('receipt', debit(1), 'x'.repeat(64001)), /bounded JSON/);
  await assert.rejects(() => d.atomic('changes', [{ sql: 'SELECT 1', expectChanges: -1 }], null), /expected change/);
  assert.equal(binding.batches, 0);
  assert.deepEqual(await d.reconcile('missing'), { state: 'missing' });
});
