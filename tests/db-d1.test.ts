import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1Client, D1OperationConflict, D1PendingOperation, D1UnknownOutcome } from '../lib/db-driver/d1';

import { FakeD1 } from './helpers/d1';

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
