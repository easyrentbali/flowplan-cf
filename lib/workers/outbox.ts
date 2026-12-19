import { createD1Client, type D1Binding } from '../db-driver/d1';
import { changes, digest, rowStatements, type JournalBucket, type RowChange, type TableShape } from './commit';
import type { NativeSql } from './sqlite';
import type { NativeTransactions } from './transactions';

const CHUNK = 64 * 1024;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PENDING_BYTES = 64 * 1024 * 1024;
const MAX_PENDING = 256;
export const OUTBOX_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS _flowplan_cf_replica(id INTEGER PRIMARY KEY CHECK(id=1),format INTEGER NOT NULL CHECK(format=1),epoch INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS _flowplan_cf_outbox(epoch INTEGER PRIMARY KEY,operation TEXT NOT NULL UNIQUE,sha256 TEXT NOT NULL,bytes INTEGER NOT NULL,parts INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS _flowplan_cf_outbox_parts(epoch INTEGER NOT NULL,part INTEGER NOT NULL,body BLOB NOT NULL,PRIMARY KEY(epoch,part))',
];
export function outboxActive(sql: NativeSql) {
  if (!sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='_flowplan_cf_replica'").toArray().length) return false;
  const marker = sql.exec<{ format: number }>('SELECT format FROM _flowplan_cf_replica WHERE id=1').toArray()[0];
  if (marker && marker.format !== 1) throw Error('Unsupported native authority format');
  return !!marker;
}
// Call once, atomically, only after reconciling the previous synchronous head.
export function installOutbox(sql: NativeSql) {
  for (const ddl of OUTBOX_SCHEMA) sql.exec(ddl);
  sql.exec('INSERT INTO _flowplan_cf_replica SELECT 1,1,epoch FROM _flowplan_cf_app_head WHERE id=1 AND NOT EXISTS(SELECT 1 FROM _flowplan_cf_replica WHERE id=1)');
}
export function replicationStatus(sql: NativeSql) {
  const head = sql.exec<{ epoch: number }>('SELECT epoch FROM _flowplan_cf_app_head WHERE id=1').toArray()[0];
  const replica = sql.exec<{ epoch: number }>('SELECT epoch FROM _flowplan_cf_replica WHERE id=1').toArray()[0];
  const pending = sql.exec<{ n: number; bytes: number }>('SELECT COUNT(*) AS n,COALESCE(SUM(bytes),0) AS bytes FROM _flowplan_cf_outbox').toArray()[0];
  if (!head || !replica || !pending) throw Error('Native authority is not initialized');
  return { authority: 'durable SQLite', replica: 'D1', localEpoch: head.epoch, replicatedEpoch: replica.epoch, pendingJournals: pending.n, pendingBytes: pending.bytes };
}
// Runs INSIDE the application's native storage transaction. There is no remote
// I/O: application rows, epoch, complete journal and alarm commit together.
export async function stageOutbox(sql: NativeSql, shapes: TableShape[], schedule: () => Promise<void>) {
  const rows = changes(sql, shapes);
  if (!rows.length) return { changed: false };
  if (rows.length > 190) throw Error('Transaction exceeds native row-image admission budget');
  const status = replicationStatus(sql), epoch = status.localEpoch + 1;
  const data = new TextEncoder().encode(JSON.stringify({ format: 1, epoch, previous: status.localEpoch, rows }));
  if (data.byteLength > MAX_BYTES) throw Error('Transaction journal exceeds admission budget');
  if (status.pendingJournals >= MAX_PENDING || status.pendingBytes + data.byteLength > MAX_PENDING_BYTES) throw Error('Durable replication backlog is full; wait for recovery before saving');
  const hash = await digest(data), key = 'flowplan-cf/native-journals/' + epoch + '/' + hash;
  sql.exec('INSERT INTO _flowplan_cf_outbox VALUES(?,?,?,?,?)', epoch, 'replica:' + epoch + ':' + hash, hash, data.byteLength, Math.ceil(data.byteLength / CHUNK));
  for (let offset = 0, part = 0; offset < data.byteLength; offset += CHUNK, part++) {
    sql.exec('INSERT INTO _flowplan_cf_outbox_parts VALUES(?,?,?)', epoch, part, data.slice(offset, offset + CHUNK).buffer);
  }
  sql.exec('UPDATE _flowplan_cf_app_head SET epoch=?,journal_key=?,journal_sha256=? WHERE id=1', epoch, key, hash);
  sql.exec('DELETE FROM _flowplan_cf_delta');
  await schedule();
  return { changed: true, epoch };
}

type Journal = { epoch: number; operation: string; sha256: string; bytes: number; parts: number };
// Snapshot immutable outbox bytes only after local writers finish. Awaiting D1
// below never holds the native transaction or prevents unrelated page reads.
export async function replicateOne(binding: D1Binding, bucket: JournalBucket, sql: NativeSql, shapes: TableShape[], transactions: NativeTransactions) {
  const next = await transactions.read(() => {
    const item = sql.exec<Journal>('SELECT * FROM _flowplan_cf_outbox ORDER BY epoch LIMIT 1').toArray()[0];
    if (!item) return undefined;
    const status = replicationStatus(sql);
    if (item.epoch !== status.replicatedEpoch + 1 || item.epoch > status.localEpoch) throw Error('Outbox epoch discontinuity');
    const chunks = sql.exec<{ part: number; body: ArrayBuffer | Uint8Array }>('SELECT part,body FROM _flowplan_cf_outbox_parts WHERE epoch=? ORDER BY part', item.epoch).toArray();
    if (chunks.length !== item.parts || item.bytes > MAX_BYTES) throw Error('Incomplete durable outbox');
    const data = new Uint8Array(item.bytes);let offset = 0;
    for (const [index, chunk] of chunks.entries()) {
      if (chunk.part !== index) throw Error('Outbox chunk discontinuity');
      const bytes = new Uint8Array(chunk.body);data.set(bytes, offset);offset += bytes.byteLength;
    }
    if (offset !== data.byteLength) throw Error('Outbox byte count mismatch');
    return { item, data };
  });
  if (!next) return false;
  const { item, data } = next;
  if (await digest(data) !== item.sha256) throw Error('Outbox checksum mismatch');
  const journal = JSON.parse(new TextDecoder().decode(data)) as { format: number; epoch: number; previous: number; rows: RowChange[] };
  if (journal.format !== 1 || journal.epoch !== item.epoch || journal.previous !== item.epoch - 1) throw Error('Outbox journal identity mismatch');
  const key = 'flowplan-cf/native-journals/' + item.epoch + '/' + item.sha256;
  const stored = await bucket.put(key, data, { onlyIf: { etagDoesNotMatch: '*' }, sha256: item.sha256, customMetadata: { sha256: item.sha256, purpose: 'native-d1-row-journal' } });
  // R2 validates the supplied checksum on publication. A conditional retry
  // verifies existing bytes rather than overwriting an uncertain operation.
  if (stored === null) {
    const existing = await bucket.get(key);
    if (!existing || await digest(new Uint8Array(await existing.arrayBuffer())) !== item.sha256) throw Error('Existing replica journal checksum mismatch');
  }
  const db = createD1Client(binding, { maxStatements: 400 });
  await db.atomic(item.operation, [
    { sql: 'UPDATE _flowplan_cf_app_head SET epoch=?,journal_key=?,journal_sha256=? WHERE id=1 AND epoch=?', params: [item.epoch, key, item.sha256, item.epoch - 1], expectChanges: 1 },
    ...rowStatements(journal.rows, shapes),
    { sql: 'INSERT INTO _flowplan_cf_app_journals(epoch,object_key,sha256) VALUES(?,?,?)', params: [item.epoch, key, item.sha256], expectChanges: 1 },
  ], { epoch: item.epoch, journalKey: key, sha256: item.sha256 }, { resumePending: true });
  await transactions.transaction(async () => {
    const status = replicationStatus(sql);
    if (status.replicatedEpoch !== item.epoch - 1) throw Error('Replica acknowledgement epoch changed');
    sql.exec('UPDATE _flowplan_cf_replica SET epoch=? WHERE id=1', item.epoch);
    sql.exec('DELETE FROM _flowplan_cf_outbox_parts WHERE epoch=?', item.epoch);
    sql.exec('DELETE FROM _flowplan_cf_outbox WHERE epoch=? AND sha256=?', item.epoch, item.sha256);
  });
  return true;
}
