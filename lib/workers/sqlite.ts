import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

export interface NativeSql {
  exec<T extends Record<string, any> = Record<string, any>>(sql: string, ...params: any[]): {
    toArray(): T[]; columnNames: string[]; rowsRead: number; rowsWritten: number;
  };
}
const input = (v: SQLInputValue) => v instanceof Uint8Array ? Uint8Array.from(v).buffer : typeof v === 'bigint' ? Number(v) : v;
function output(row: Record<string, any>) {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof ArrayBuffer ? Buffer.from(v) : v]));
}
// Preserve native SQLite evaluation, including defaults, triggers and query
// results. The platform transaction API supplies BEGIN/nested rollback.
export function nativeConnection(sql: NativeSql): DatabaseSync {
  return {
    exec(statement: string) { sql.exec(statement).toArray(); },
    prepare(statement: string) {
      const query = (params: SQLInputValue[]) => sql.exec(statement, ...params.map(input));
      return {
        all(...params: SQLInputValue[]) { return query(params).toArray().map(output); },
        get(...params: SQLInputValue[]) { const row = query(params).toArray()[0]; return row === undefined ? undefined : output(row); },
        *iterate(...params: SQLInputValue[]) { yield* query(params).toArray().map(output); },
        run(...params: SQLInputValue[]) {
          query(params).toArray();
          const row = sql.exec<{ n: number; id: number }>('SELECT changes() AS n,last_insert_rowid() AS id').toArray()[0];
          return { changes: row.n, lastInsertRowid: row.id };
        },
      };
    },
    close() {},
    get isTransaction() { return true; },
    get isOpen() { return true; },
  } as unknown as DatabaseSync;
}

