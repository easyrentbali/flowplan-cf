import { createD1Client, type D1Binding, type D1Statement, type D1Param } from '../db-driver/d1';
import type { NativeSql } from './sqlite';

export type TableShape = { name: string; columns: string[] };
type Cell = string | number | null | { blob: string };
export type RowChange = { table: string; rowid: number; values: Cell[] | null };
export interface JournalBucket {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, data: Uint8Array, options?: any): Promise<any>;
}
export const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
export const encode = (value: any): Cell => value instanceof ArrayBuffer || value instanceof Uint8Array
  ? { blob: Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : value).toString('base64') } : value;
export const decode = (value: Cell): D1Param => typeof value === 'object' && value !== null ? Uint8Array.from(Buffer.from(value.blob, 'base64')) : value;
export const digest = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes)))).map(n => n.toString(16).padStart(2, '0')).join('');
export const APP_META_SCHEMA = `CREATE TABLE IF NOT EXISTS _flowplan_cf_app_head(id INTEGER PRIMARY KEY CHECK(id=1),epoch INTEGER NOT NULL,journal_key TEXT,journal_sha256 TEXT)`;
export const APP_JOURNAL_SCHEMA = `CREATE TABLE IF NOT EXISTS _flowplan_cf_app_journals(epoch INTEGER PRIMARY KEY,object_key TEXT NOT NULL,sha256 TEXT NOT NULL)`;
export const DELTA_SCHEMA = `CREATE TABLE IF NOT EXISTS _flowplan_cf_delta(table_name TEXT NOT NULL,row_id INTEGER NOT NULL,PRIMARY KEY(table_name,row_id))`;

export const TRACKING_VERSION = 2;
export function installTracking(sql: NativeSql, shapes: TableShape[]) {
  sql.exec(DELTA_SCHEMA);
  for (const shape of shapes) {
    const table = quote(shape.name), literal = "'" + shape.name.replaceAll("'", "''") + "'";
    const record = (row: 'OLD' | 'NEW') => `INSERT INTO _flowplan_cf_delta(table_name,row_id) SELECT ${literal},${row}.rowid WHERE NOT EXISTS(SELECT 1 FROM _flowplan_cf_delta WHERE table_name=${literal} AND row_id=${row}.rowid);`;
    for (const [event, row] of [['INSERT', 'NEW'], ['UPDATE', 'NEW'], ['DELETE', 'OLD']] as const) {
      const name = quote('_flowplan_cf_track_' + shape.name + '_' + event);
      sql.exec('DROP TRIGGER IF EXISTS ' + name);
      // An outer UPSERT can override a trigger's OR IGNORE conflict policy.
      // Avoid inserting a duplicate at all, under the same SQL transaction.
      sql.exec(`CREATE TRIGGER ${name} AFTER ${event} ON ${table} BEGIN ${event === 'UPDATE' ? record('OLD') : ''} ${record(row)} END`);
    }
  }
}
export function changes(sql: NativeSql, shapes: TableShape[]): RowChange[] {
  const shapeMap = new Map(shapes.map(s => [s.name, s]));
  return sql.exec<{ table_name: string; row_id: number }>('SELECT table_name,row_id FROM _flowplan_cf_delta ORDER BY table_name,row_id').toArray().map(entry => {
    const shape = shapeMap.get(entry.table_name);
    if (!shape || !Number.isSafeInteger(entry.row_id)) throw Error('Invalid transaction delta identity');
    const row = sql.exec(`SELECT ${shape.columns.map(quote).join(',')} FROM ${quote(shape.name)} WHERE rowid=?`, entry.row_id).toArray()[0];
    return { table: shape.name, rowid: entry.row_id, values: row ? shape.columns.map(c => encode(row[c])) : null };
  });
}
export function rowStatements(rows: RowChange[], shapes: TableShape[]): D1Statement[] {
  const shapeMap = new Map(shapes.map(s => [s.name, s]));
  const plans: D1Statement[] = [];
  // D1 mirror tables intentionally have no application triggers: the native
  // transaction already evaluated constraints/defaults/triggers exactly once.
  for (const row of rows) {
    if (!shapeMap.has(row.table)) throw Error('Unrecognized row-image table');
    plans.push({ sql: `DELETE FROM ${quote(row.table)} WHERE rowid=?`, params: [row.rowid] });
  }
  for (const row of rows) {
    if (row.values === null) continue;
    const shape = shapeMap.get(row.table)!;
    if (row.values.length !== shape.columns.length) throw Error('Row-image column mismatch');
    plans.push({ sql: `INSERT INTO ${quote(row.table)}(rowid,${shape.columns.map(quote).join(',')}) VALUES(${Array(row.values.length + 1).fill('?').join(',')})`, params: [row.rowid, ...row.values.map(decode)] });
  }
  return plans;
}
export async function commitChanges(binding: D1Binding, bucket: JournalBucket, sql: NativeSql, shapes: TableShape[], operation: string) {
  const rows = changes(sql, shapes);
  if (!rows.length) return { changed: false };
  if (rows.length > 190) throw Error('Transaction exceeds native row-image admission budget');
  const head = sql.exec<{ epoch: number }>('SELECT epoch FROM _flowplan_cf_app_head WHERE id=1').toArray()[0];
  if (!head) throw Error('Application migration not initialized');
  const epoch = head.epoch + 1;
  const data = new TextEncoder().encode(JSON.stringify({ format: 1, epoch, previous: head.epoch, rows }));
  if (data.byteLength > 8 * 1024 * 1024) throw Error('Transaction journal exceeds admission budget');
  const hash = await digest(data), key = 'flowplan-cf/native-journals/' + epoch + '/' + hash;
  await bucket.put(key, data, { onlyIf: { etagDoesNotMatch: '*' }, customMetadata: { sha256: hash, purpose: 'native-d1-row-journal' } });
  const stored = await bucket.get(key);
  if (!stored || await digest(new Uint8Array(await stored.arrayBuffer())) !== hash) throw Error('Transaction journal not durable');
  const db = createD1Client(binding, { maxStatements: 400 });
  await db.atomic(operation, [
    { sql: 'UPDATE _flowplan_cf_app_head SET epoch=?,journal_key=?,journal_sha256=? WHERE id=1 AND epoch=?', params: [epoch, key, hash, head.epoch], expectChanges: 1 },
    ...rowStatements(rows, shapes),
    { sql: 'INSERT INTO _flowplan_cf_app_journals(epoch,object_key,sha256) VALUES(?,?,?)', params: [epoch, key, hash], expectChanges: 1 },
  ], { epoch, journalKey: key, sha256: hash });
  sql.exec('UPDATE _flowplan_cf_app_head SET epoch=?,journal_key=?,journal_sha256=? WHERE id=1', epoch, key, hash);
  sql.exec('DELETE FROM _flowplan_cf_delta');
  return { changed: true, epoch };
}

export async function reconcileWorkspace(binding: D1Binding, bucket: JournalBucket, sql: NativeSql, shapes: TableShape[]) {
  const local = sql.exec<{ epoch: number }>('SELECT epoch FROM _flowplan_cf_app_head WHERE id=1').toArray()[0];
  const db = createD1Client(binding);
  const remote = await db.one<{ epoch: number }>('SELECT epoch FROM _flowplan_cf_app_head WHERE id=1');
  if (!local || !remote || local.epoch > remote.epoch) throw Error('Native/D1 epoch identity mismatch');
  if (local.epoch === remote.epoch) return false;
  const journals = await db.all<{ epoch: number; object_key: string; sha256: string }>('SELECT epoch,object_key,sha256 FROM _flowplan_cf_app_journals WHERE epoch>? AND epoch<=? ORDER BY epoch LIMIT 100', local.epoch, remote.epoch);
  if (journals.length !== remote.epoch - local.epoch) throw Error('Native recovery journal coverage incomplete');
  const triggers = sql.exec<{ name: string; sql: string }>("SELECT name,sql FROM sqlite_master WHERE type='trigger'").toArray();
  for (const trigger of triggers) sql.exec('DROP TRIGGER ' + quote(trigger.name));
  sql.exec('PRAGMA defer_foreign_keys=ON');
  const shapeMap = new Map(shapes.map(s => [s.name, s]));
  for (const journal of journals) {
    const object = await bucket.get(journal.object_key);
    if (!object) throw Error('Native recovery journal missing');
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (await digest(bytes) !== journal.sha256) throw Error('Native recovery journal corrupt');
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { epoch: number; previous: number; rows: RowChange[] };
    if (parsed.epoch !== journal.epoch || parsed.previous !== journal.epoch - 1 || parsed.rows.length > 190) throw Error('Native recovery journal identity mismatch');
    for (const row of parsed.rows) if (row.values === null) {
      if (!shapeMap.has(row.table)) throw Error('Native recovery table mismatch');
      sql.exec(`DELETE FROM ${quote(row.table)} WHERE rowid=?`, row.rowid);
    }
    for (const row of parsed.rows) {
      if (row.values === null) continue;
      const shape = shapeMap.get(row.table);
      if (!shape || shape.columns.length !== row.values.length) throw Error('Native recovery row mismatch');
      sql.exec(`INSERT INTO ${quote(row.table)}(rowid,${shape.columns.map(quote).join(',')}) VALUES(${Array(row.values.length + 1).fill('?').join(',')}) ON CONFLICT(rowid) DO UPDATE SET ${shape.columns.map(c => `${quote(c)}=excluded.${quote(c)}`).join(',')}`, row.rowid, ...row.values.map(v => {
        const value = decode(v); return value instanceof Uint8Array ? Uint8Array.from(value).buffer : value;
      }));
    }
    sql.exec('UPDATE _flowplan_cf_app_head SET epoch=?,journal_key=?,journal_sha256=? WHERE id=1', journal.epoch, journal.object_key, journal.sha256);
  }
  for (const trigger of triggers) sql.exec(trigger.sql);
  sql.exec('DELETE FROM _flowplan_cf_delta');
  return true;
}
