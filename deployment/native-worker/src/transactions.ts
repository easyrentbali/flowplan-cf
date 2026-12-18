import { DurableObject } from 'cloudflare:workers';

export class TransactionProbe extends DurableObject {
  async fetch(): Promise<Response> {
    const sql = this.ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS sample(id TEXT PRIMARY KEY,value INTEGER NOT NULL)');
    sql.exec("INSERT INTO sample VALUES('one',0) ON CONFLICT(id) DO UPDATE SET value=0");
    let nestedRollback = false;
    await this.ctx.storage.transaction(async () => {
      sql.exec("UPDATE sample SET value=1 WHERE id='one'");
      await Promise.resolve();
      try {
        await this.ctx.storage.transaction(async () => {
          sql.exec("UPDATE sample SET value=2 WHERE id='one'");
          await Promise.resolve();
          throw Error('synthetic nested rollback');
        });
      } catch { nestedRollback = sql.exec<{ value: number }>("SELECT value FROM sample WHERE id='one'").one().value === 1; }
    });
    const afterNested = sql.exec<{ value: number }>("SELECT value FROM sample WHERE id='one'").one().value;
    try {
      await this.ctx.storage.transaction(async () => {
        sql.exec("UPDATE sample SET value=3 WHERE id='one'");
        await Promise.resolve();
        throw Error('synthetic outer rollback');
      });
    } catch {}
    const afterOuter = sql.exec<{ value: number }>("SELECT value FROM sample WHERE id='one'").one().value;
    return Response.json({ asyncSqlTransaction: afterOuter === 1, nestedRollback, afterNested, afterOuter, containers: false, applicationReady: false });
  }
}
