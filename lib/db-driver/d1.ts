// Native Workers D1 boundary. It deliberately does not pretend that D1's
// batch API implements the existing interactive Db.tx(callback) contract.
// Commands must supply their dependent writes as one bounded atomic plan.
export type D1Param = string | number | null | Uint8Array | ArrayBuffer;
export type D1Statement = { sql: string; params?: readonly D1Param[]; expectChanges?: number };
type WireParam = string | number | null | number[];
type WireRow = Record<string, unknown>;
export type D1Result<T = WireRow> = {
  success: boolean;
  results: T[];
  meta: { changes?: number; rows_read?: number; rows_written?: number; [key: string]: unknown };
};
export interface D1Prepared {
  bind(...params: WireParam[]): D1Prepared;
  all<T = WireRow>(): Promise<D1Result<T>>;
  run<T = WireRow>(): Promise<D1Result<T>>;
}
export interface D1Session {
  prepare(sql: string): D1Prepared;
  batch<T = WireRow>(statements: D1Prepared[]): Promise<D1Result<T>[]>;
  getBookmark?(): string | null;
}
export interface D1Binding extends D1Session {
  withSession?(bookmark: string): D1Session;
}
export const D1_OPERATION_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS _flowplan_cf_operations(
    id TEXT PRIMARY KEY, request_hash TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','complete')),
    result_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    committed_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS _flowplan_cf_assertions(
    operation_id TEXT NOT NULL, position INTEGER NOT NULL,
    ok INTEGER NOT NULL CHECK(ok=1), PRIMARY KEY(operation_id,position)
  )`,
] as const;

export class D1PendingOperation extends Error {
  readonly code = 'D1_OPERATION_PENDING';
  constructor(readonly operationId: string) {
    super('The operation has a pending reservation. Reconcile its receipt before admitting another write.');
  }
}
export class D1UnknownOutcome extends Error {
  readonly code = 'D1_OUTCOME_UNKNOWN';
  constructor(readonly operationId: string) {
    super('The write outcome is uncertain. Its operation identity is retained; reconcile without replaying writes.');
  }
}
export class D1OperationConflict extends Error {
  readonly code = 'D1_OPERATION_CONFLICT';
  constructor() { super('The operation identity was already used for different content.'); }
}

const bytes = (value: string) => new TextEncoder().encode(value).byteLength;
function wire(value: D1Param): WireParam {
  if (value === null) return null;
  if (typeof value === 'string') {
    if (bytes(value) > 1_900_000) throw new RangeError('Value exceeds the inline D1 budget; store its bytes in R2.');
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
      throw new TypeError('D1 numbers must be finite and preserve integer precision.');
    return value;
  }
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    const data = value instanceof Uint8Array ? value : new Uint8Array(value);
    if (data.byteLength > 1_900_000) throw new RangeError('BLOB exceeds the inline D1 budget; store its bytes in R2.');
    return Array.from(data);
  }
  throw new TypeError('Unsupported D1 parameter. Use explicit null for missing values.');
}
function normalized<T>(row: WireRow): T {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (!Array.isArray(value)) return [key, value];
    if (!value.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) throw new TypeError('Invalid D1 BLOB response.');
    return [key, Uint8Array.from(value)];
  })) as T;
}
function statement(plan: D1Statement) {
  if (!plan.sql.trim() || bytes(plan.sql) > 100_000) throw new RangeError('D1 SQL exceeds the statement budget.');
  const head = plan.sql.replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, '').trim();
  if (/^(?:BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(head))
    throw new Error('D1 transaction control is not supported. Supply an atomic statement plan.');
  if ((plan.params?.length ?? 0) > 100) throw new RangeError('D1 supports at most 100 bound parameters per statement.');
  if (plan.expectChanges !== undefined && (!Number.isSafeInteger(plan.expectChanges) || plan.expectChanges < 0))
    throw new RangeError('Invalid expected change count.');
  return { ...plan, params: (plan.params ?? []).map(wire) };
}
function prepare(session: D1Session, plan: ReturnType<typeof statement>) {
  return session.prepare(plan.sql).bind(...plan.params);
}
function successful(result: D1Result) {
  if (!result.success) throw new Error('D1 returned an unsuccessful result.');
}
const operationId = (id: string) => {
  if (!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(id)) throw new TypeError('Invalid operation identity.');
};
type ReceiptRow = { request_hash: string; state: 'pending' | 'complete'; result_json: string };
export type D1Receipt<T> = { state: 'missing' | 'pending' } | { state: 'complete'; value: T };

export function createD1Client(binding: D1Binding, options: { maxStatements?: number } = {}) {
  const maxStatements = options.maxStatements ?? 64;
  if (!Number.isSafeInteger(maxStatements) || maxStatements < 1 || maxStatements > 400) throw new RangeError('Invalid atomic statement admission limit.');
  // Match Payload/Mailflare's sequential-consistency pattern, without making
  // a session global across unrelated requests. Construct one client per request.
  const session = binding.withSession?.('first-primary') ?? binding;
  async function all<T = WireRow>(sql: string, ...params: D1Param[]): Promise<T[]> {
    const result = await prepare(session, statement({ sql, params })).all();
    successful(result);
    return result.results.map(row => normalized<T>(row));
  }
  async function one<T = WireRow>(sql: string, ...params: D1Param[]): Promise<T | undefined> {
    return (await all<T>(sql, ...params))[0];
  }
  async function row(id: string): Promise<ReceiptRow | undefined> {
    return one<ReceiptRow>('SELECT request_hash,state,result_json FROM _flowplan_cf_operations WHERE id=?', id);
  }
  async function reconcile<T>(id: string, requestHash?: string): Promise<D1Receipt<T>> {
    operationId(id);
    const found = await row(id);
    if (!found) return { state: 'missing' };
    if (requestHash && found.request_hash !== requestHash) throw new D1OperationConflict();
    return found.state === 'complete' ? { state: 'complete', value: JSON.parse(found.result_json) as T } : { state: 'pending' };
  }
  async function atomic<T>(id: string, plans: readonly D1Statement[], value: T, admission: { resumePending?: boolean } = {}): Promise<{ value: T; replayed: boolean }> {
    operationId(id);
    if (!plans.length || plans.length > maxStatements) throw new RangeError(`Atomic plans require 1–${maxStatements} statements.`);
    const validated = plans.map(statement);
    const resultJson = JSON.stringify(value);
    if (resultJson === undefined || bytes(resultJson) > 64_000) throw new RangeError('Operation receipt is not bounded JSON.');
    const payload = JSON.stringify({ plans: validated, result: resultJson });
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))))
      .map(n => n.toString(16).padStart(2, '0')).join('');
    let reserved: D1Result;
    try {
      reserved = await session.prepare('INSERT OR IGNORE INTO _flowplan_cf_operations(id,request_hash,state,result_json) VALUES(?,?,?,?) RETURNING id')
        .bind(id, hash, 'pending', resultJson).all();
      successful(reserved);
    } catch { throw new D1UnknownOutcome(id); }
    if (!reserved.results.length) {
      const existing = await reconcile<T>(id, hash);
      if (existing.state === 'complete') return { value: existing.value, replayed: true };
      if (existing.state !== 'pending' || !admission.resumePending) throw new D1PendingOperation(id);
    }
    const queries: D1Prepared[] = [];
    // An explicitly admitted durable outbox may resume the identical SQL plan
    // after reconciling a pending receipt. Claim it INSIDE the same batch so
    // concurrent/late executions cannot apply business statements twice.
    queries.push(session.prepare("UPDATE _flowplan_cf_operations SET state='pending' WHERE id=? AND request_hash=? AND state='pending'").bind(id, hash));
    queries.push(session.prepare('INSERT INTO _flowplan_cf_assertions(operation_id,position,ok) VALUES(?,?,changes()=1)').bind(id, -2));
    for (const [index, plan] of validated.entries()) {
      queries.push(prepare(session, plan));
      if (plan.expectChanges !== undefined)
        queries.push(session.prepare('INSERT INTO _flowplan_cf_assertions(operation_id,position,ok) VALUES(?,?,changes()=?)')
          .bind(id, index, plan.expectChanges));
    }
    queries.push(session.prepare('DELETE FROM _flowplan_cf_assertions WHERE operation_id=?').bind(id));
    queries.push(session.prepare("UPDATE _flowplan_cf_operations SET state='complete',committed_at=CURRENT_TIMESTAMP WHERE id=? AND request_hash=? AND state='pending'").bind(id, hash));
    queries.push(session.prepare('INSERT INTO _flowplan_cf_assertions(operation_id,position,ok) VALUES(?,?,changes()=1)').bind(id, -1));
    queries.push(session.prepare('DELETE FROM _flowplan_cf_assertions WHERE operation_id=?').bind(id));
    try {
      const results = await session.batch(queries);
      if (results.length !== queries.length) throw new Error('Incomplete batch response.');
      results.forEach(successful);
      return { value: JSON.parse(resultJson) as T, replayed: false };
    } catch {
      // No automatic write retry. A lost response may follow a committed
      // batch; the receipt, committed in that same batch, is authoritative.
      try {
        const receipt = await reconcile<T>(id, hash);
        if (receipt.state === 'complete') return { value: receipt.value, replayed: true };
      } catch (error) {
        if (error instanceof D1OperationConflict) throw error;
      }
      throw new D1UnknownOutcome(id);
    }
  }
  return {
    all, one, atomic, reconcile,
    bookmark: () => session.getBookmark?.() ?? null,
    tx(_callback: () => unknown): never {
      throw new Error('Interactive transactions are not implemented on D1. Port this command to an atomic plan.');
    },
  };
}
