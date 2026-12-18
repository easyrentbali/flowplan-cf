import { DatabaseSync } from 'node:sqlite';
import { D1_OPERATION_SCHEMA, type D1Binding, type D1Prepared, type D1Result } from '../../lib/db-driver/d1';

// Execute the same SQL on real SQLite, with D1's wire BLOBs and atomic batch
// contract. Hosted tests exercise the native Cloudflare binding separately.
export class FakeD1 implements D1Binding {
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
