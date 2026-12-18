import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1Client, D1OperationConflict, D1UnknownOutcome } from '../lib/db-driver/d1';
import { LARGE_STATE_MAX_BYTES, LARGE_STATE_SCHEMA, prepareLargeState, readLargeState, type StateBucket } from '../lib/db-driver/d1-large-state';
import { FakeD1 } from './helpers/d1';
import { largeState } from '../deployment/native-worker/src/large-state';

class Bucket implements StateBucket {
  objects = new Map<string, Uint8Array>();
  writes = 0;
  failPut = false;
  losePutResponse = false;
  async get(key: string) {
    const data = this.objects.get(key);
    return data ? { size: data.byteLength, arrayBuffer: async () => Uint8Array.from(data).buffer } : null;
  }
  async put(key: string, value: Uint8Array, options: Parameters<StateBucket['put']>[2]) {
    this.writes++;
    assert.equal(options.onlyIf.etagDoesNotMatch, '*');
    if (this.failPut) throw Error('Upload unavailable');
    if (!this.objects.has(key)) this.objects.set(key, Uint8Array.from(value));
    if (this.losePutResponse) throw Error('Lost successful upload response');
    return {};
  }
}
function setup(t: { after(fn: () => void): void }) {
  const binding = new FakeD1();
  t.after(() => binding.db.close());
  binding.db.exec(LARGE_STATE_SCHEMA);
  return { binding, db: createD1Client(binding), bucket: new Bucket() };
}

test('oversized state keeps every byte in R2 and commits only a verified reference in D1', async t => {
  const { db, bucket, binding } = setup(t);
  const input = new Uint8Array(4_968_046);
  for (let i = 0; i < input.length; i++) input[i] = i % 251;
  const prepared = await prepareLargeState(bucket, 'notion-sync-v2:synthetic', input, 0);
  assert.equal(await readLargeState(db, bucket, prepared.reference.key), undefined, 'Preparation must not publish a SQL pointer');
  await db.atomic('state:1', [prepared.statement], prepared.reference);
  const saved = await readLargeState(db, bucket, prepared.reference.key);
  assert.deepEqual(saved?.data, input);
  assert.equal(saved?.reference.version, 1);
  assert.ok(JSON.stringify(binding.db.prepare('SELECT * FROM _flowplan_cf_large_state').get()).length < 512);
  assert.equal((await db.atomic('state:1', [prepared.statement], prepared.reference)).replayed, true);
});

test('a later SQL failure rolls back both pointer and business writes, retaining verified R2 bytes', async t => {
  const { db, bucket, binding } = setup(t);
  const p = await prepareLargeState(bucket, 'state', Uint8Array.from([0, 255, 128]), 0);
  await assert.rejects(() => db.atomic('state:rollback', [
    p.statement,
    { sql: "UPDATE accounts SET balance=balance-1 WHERE id='account'", expectChanges: 1 },
    { sql: "INSERT INTO accounts(id,balance) VALUES('account',1)" },
  ], p.reference), D1UnknownOutcome);
  assert.equal(await readLargeState(db, bucket, 'state'), undefined);
  assert.equal((await db.one<{ balance: number }>('SELECT balance FROM accounts'))?.balance, 20);
  assert.equal(bucket.objects.size, 1, 'An unreferenced immutable object stays available for recovery');
  assert.equal(binding.batches, 1);
});

test('concurrent stale versions cannot replace a newer reference or commit accompanying writes', async t => {
  const { db, bucket } = setup(t);
  const first = await prepareLargeState(bucket, 'state', new Uint8Array([1]), 0);
  await db.atomic('state:first', [first.statement], first.reference);
  const a = await prepareLargeState(bucket, 'state', new Uint8Array([2]), 1);
  const b = await prepareLargeState(bucket, 'state', new Uint8Array([3]), 1);
  await db.atomic('state:a', [a.statement], a.reference);
  await assert.rejects(() => db.atomic('state:b', [
    { sql: "UPDATE accounts SET balance=1 WHERE id='account'", expectChanges: 1 }, b.statement,
  ], b.reference), D1UnknownOutcome);
  assert.deepEqual((await readLargeState(db, bucket, 'state'))?.data, new Uint8Array([2]));
  assert.equal((await db.one<{ balance: number }>('SELECT balance FROM accounts'))?.balance, 20);
  assert.equal((await readLargeState(db, bucket, 'state'))?.reference.version, 2);
});

test('first publication refuses an existing identity and changed content cannot reuse a receipt', async t => {
  const { db, bucket } = setup(t);
  const p = await prepareLargeState(bucket, 'state', new Uint8Array([1]), 0);
  await db.atomic('state:first', [p.statement], p.reference);
  const changed = await prepareLargeState(bucket, 'state', new Uint8Array([2]), 0);
  await assert.rejects(() => db.atomic('state:first', [changed.statement], changed.reference), D1OperationConflict);
  await assert.rejects(() => db.atomic('state:duplicate-key', [changed.statement], changed.reference), D1UnknownOutcome);
  assert.deepEqual((await readLargeState(db, bucket, 'state'))?.data, new Uint8Array([1]));
});

test('unavailable R2 prevents a reference plan; a lost successful PUT reconciles without upload replay', async t => {
  const { bucket } = setup(t);
  bucket.failPut = true;
  await assert.rejects(() => prepareLargeState(bucket, 'state', new Uint8Array([1]), 0), /missing/);
  bucket.failPut = false; bucket.losePutResponse = true;
  const p = await prepareLargeState(bucket, 'state', new Uint8Array([1]), 0);
  const writes = bucket.writes;
  assert.deepEqual(await prepareLargeState(bucket, 'state', new Uint8Array([1]), 0), p);
  assert.equal(bucket.writes, writes, 'An existing verified object is never overwritten');
});

test('missing, truncated and corrupt objects fail readback even when SQL metadata exists', async t => {
  const { db, bucket } = setup(t);
  const p = await prepareLargeState(bucket, 'state', new Uint8Array([1, 2]), 0);
  await db.atomic('state:first', [p.statement], p.reference);
  bucket.objects.delete(p.reference.object_key);
  await assert.rejects(() => readLargeState(db, bucket, 'state'), /missing/);
  bucket.objects.set(p.reference.object_key, new Uint8Array([1]));
  await assert.rejects(() => readLargeState(db, bucket, 'state'), /length/);
  bucket.objects.set(p.reference.object_key, new Uint8Array([2, 1]));
  await assert.rejects(() => readLargeState(db, bucket, 'state'), /integrity/);
  await assert.rejects(() => prepareLargeState(bucket, 'state', new Uint8Array([1, 2]), 0), /integrity/);
});

test('size, key and version budgets fail before object admission; empty values and subarrays stay exact', async t => {
  const { bucket, db } = setup(t);
  for (const key of ['', 'x\u0000', 'x'.repeat(513)])
    await assert.rejects(() => prepareLargeState(bucket, key, new Uint8Array(), 0), /key/);
  for (const version of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER])
    await assert.rejects(() => prepareLargeState(bucket, 'state', new Uint8Array(), version), /version/);
  await assert.rejects(() => prepareLargeState(bucket, 'state', new Uint8Array(LARGE_STATE_MAX_BYTES + 1), 0), /budget/);
  assert.equal(bucket.writes, 0);
  const input = new Uint8Array([9, 2, 3, 8]);
  const pending = prepareLargeState(bucket, 'subarray', input.subarray(1, 3), 0);
  input.fill(0);
  const p = await pending;
  await db.atomic('state:subarray', [p.statement], p.reference);
  assert.deepEqual((await readLargeState(db, bucket, 'subarray'))?.data, new Uint8Array([2, 3]));
  const empty = await prepareLargeState(bucket, 'empty', new Uint8Array(), 0);
  await db.atomic('state:empty', [empty.statement], empty.reference);
  assert.deepEqual((await readLargeState(db, bucket, 'empty'))?.data, new Uint8Array());
});

test('tampered reference metadata never fetches an arbitrary R2 key', async t => {
  const { db, bucket, binding } = setup(t);
  const p = await prepareLargeState(bucket, 'state', new Uint8Array([1]), 0);
  await db.atomic('state:first', [p.statement], p.reference);
  binding.db.exec("UPDATE _flowplan_cf_large_state SET object_key='flowplan-cf/uploads/private-file'");
  await assert.rejects(() => readLargeState(db, bucket, 'state'), /reference/);
});

test('maintenance state HTTP requires explicit version, content type and operation identity', async t => {
  const { db, bucket } = setup(t);
  const url = 'https://native.invalid/large-state?key=synthetic-http';
  const put = (headers: Record<string, string>, body = new Uint8Array([0, 128, 255])) => largeState(new Request(url, { method: 'PUT', headers, body }), db, bucket);
  assert.equal((await put({})).status, 400);
  const headers = { 'If-Match': '"0"', 'X-Flowplan-Operation': 'state:http' };
  assert.equal((await put(headers)).status, 415);
  assert.equal((await put({ ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': String(LARGE_STATE_MAX_BYTES + 1) })).status, 413);
  assert.equal(bucket.writes, 0);
  const first = await put({ ...headers, 'Content-Type': 'application/octet-stream' });
  assert.equal(first.status, 200);
  assert.equal((await first.json()).applicationReady, false);
  const get = await largeState(new Request(url), db, bucket);
  assert.equal(get.status, 200);
  assert.equal(get.headers.get('ETag'), '"1"');
  assert.equal(get.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(new Uint8Array(await get.arrayBuffer()), new Uint8Array([0, 128, 255]));
  assert.equal((await put({ ...headers, 'Content-Type': 'application/octet-stream' }, new Uint8Array([1]))).status, 409);
  assert.equal((await largeState(new Request(url, { method: 'DELETE' }), db, bucket)).status, 405);
});

test('maintenance HTTP caps streaming bodies independently of Content-Length and hides storage errors', async t => {
  const { db, bucket } = setup(t);
  const url = 'https://native.invalid/large-state?key=stream';
  const headers = { 'If-Match': '"0"', 'X-Flowplan-Operation': 'state:stream', 'Content-Type': 'application/octet-stream' };
  const tooLarge = new Request(url, { method: 'PUT', headers, body: new Uint8Array(LARGE_STATE_MAX_BYTES + 1) });
  assert.equal((await largeState(tooLarge, db, bucket)).status, 413);
  assert.equal(bucket.writes, 0);
  assert.equal((await largeState(new Request(url), db, bucket)).status, 404);
  assert.equal((await largeState(new Request('https://native.invalid/large-state'), db, bucket)).status, 400);
  bucket.failPut = true;
  const response = await largeState(new Request(url, { method: 'PUT', headers, body: new Uint8Array([1]) }), db, bucket);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'STATE_UNAVAILABLE');
});
