/// <reference path="./native-worker/.cloudflare/types/index.d.ts" />
import { DurableObject } from 'cloudflare:workers';
import app from 'vinext/server/fetch-handler';
import { mkdirSync } from 'node:fs';
import { workerContexts, invalidateWorkerCaches, type WorkerSqlContext } from '../lib/workers/context';
import { nativeConnection } from '../lib/workers/sqlite';
import { APP_META_SCHEMA, APP_JOURNAL_SCHEMA, TRACKING_VERSION, quote, decode, installTracking, reconcileWorkspace, digest, type TableShape } from '../lib/workers/commit';
import type { D1Binding } from '../lib/db-driver/d1';
import { rowChecksum } from '../lib/workers/checksum';
import { NativeTransactions } from '../lib/workers/transactions';
import { scopedResponseBody } from '../lib/workers/response';
import { installOutbox, outboxActive, stageOutbox, replicateOne, replicationStatus } from '../lib/workers/outbox';

interface AppEnv {
  APPLICATION: DurableObjectNamespace<NativeFlowplan>;
  DB: D1Binding;
  UPLOADS: R2Bucket;
  ASSETS: Fetcher;
  APP_ENV_JSON: string;
  CONTROL_TOKEN: string;
  SOURCE: string;
}
type Manifest = { format: number; sourceSHA256: string; schemaVersion: number; tables: TableShape[]; schema: string[]; indexes: string[]; triggers: string[]; parts: { key: string; sha256: string }[]; };

export class NativeFlowplan extends DurableObject<AppEnv> {
  private ready?: Promise<Manifest>;
  private flushing?: Promise<void>;
  private manifest?: Manifest;
  private configured = false;
  private transactions?: NativeTransactions;
  private connection?: WorkerSqlContext["connection"];
  private activation?: string;
  private async schedule(delay = 2000) {
    const due = Date.now() + delay, old = await this.ctx.storage.getAlarm();
    if (old === null || old > due) await this.ctx.storage.setAlarm(due);
  }
  private prepare() {
    return this.ready ??= this.initialize().catch(error => { this.ready = undefined;throw error; });
  }
  private async initialize() {
    this.configure();
    this.activation = crypto.randomUUID();
    const key = await this.ctx.storage.get<string>('manifestKey');
    if (!key) throw Error('Native data migration in progress');
    const manifest = this.manifest ?? await this.loadManifest(key);
    if (await this.ctx.storage.get('trackingVersion') !== TRACKING_VERSION) {
      await this.ctx.storage.transaction(async () => {
        installTracking(this.ctx.storage.sql, manifest.tables);
        await this.ctx.storage.put('trackingVersion', TRACKING_VERSION);
      });
    }
    if (!outboxActive(this.ctx.storage.sql)) {
      // Transition from the old synchronous mirror only once. Thereafter a
      // lagging D1 replica must NEVER overwrite acknowledged native data.
      await this.ctx.storage.transaction(async () => {
        if (await reconcileWorkspace(this.env.DB, this.env.UPLOADS, this.ctx.storage.sql, manifest.tables)) invalidateWorkerCaches();
        installOutbox(this.ctx.storage.sql);
      });
    }
    this.transactions = new NativeTransactions(this.ctx.storage, () => stageOutbox(this.ctx.storage.sql, manifest.tables, () => this.schedule()));
    this.connection = nativeConnection(this.ctx.storage.sql);
    return manifest;
  }
  private drain() {
    if (this.flushing) return this.flushing;
    const run = async () => {
      const manifest = await this.prepare(), transactions = this.transactions!;
      const deadline = Date.now() + 10000;
      for (let count = 0; count < 16 && Date.now() < deadline; count++) {
        if (!await replicateOne(this.env.DB, this.env.UPLOADS, this.ctx.storage.sql, manifest.tables, transactions)) break;
      }
      await transactions.transaction(async () => {
        if (replicationStatus(this.ctx.storage.sql).pendingJournals) await this.ctx.storage.setAlarm(Date.now() + 1000);
        else await this.ctx.storage.deleteAlarm();
      });
    };
    this.flushing = run().finally(() => { this.flushing = undefined; });
    return this.flushing;
  }
  async alarm() {
    try { await this.drain(); }
    catch (error) {
      await this.ctx.storage.put('lastReplicaFailure', { message: error instanceof Error ? error.message : 'unknown', at: new Date().toISOString() });
      await this.ctx.storage.setAlarm(Date.now() + 30000);
    }
  }
  private configure() {
    if (this.configured) return;
    const values = JSON.parse(this.env.APP_ENV_JSON) as Record<string, string>;
    for (const [key, value] of Object.entries(values)) {
      if (typeof value !== 'string' || key === 'NODE_OPTIONS') throw Error('Invalid native environment');
      process.env[key] = value;
    }
    delete process.env.DATABASE_URL;
    delete process.env.DATABASE_SESSION_URL;
    delete process.env.REDIS_URL;
    process.env.FLOWPLAN_RUNTIME = 'workers';
    process.env.FLOWPLAN_CLUSTER = '0';
    process.env.FLOWPLAN_WORKERS = '0';
    process.env.FLOWPLAN_DATA_DIR = '/tmp/flowplan';
    process.env.FLOWPLAN_COMMIT = this.env.SOURCE;
    mkdirSync('/tmp/flowplan/uploads', { recursive: true });
    this.configured = true;
  }
  private async loadManifest(key: string) {
    if (!/^flowplan-cf\/native-imports\/[a-f0-9]{64}\/manifest.json$/.test(key)) throw Error('Invalid native manifest key');
    const object = await this.env.UPLOADS.get(key);
    if (!object) throw Error('Native import manifest missing');
    const manifest = await object.json<Manifest>();
    if (manifest.format !== 1 || manifest.schemaVersion !== 212 || manifest.parts.length > 400 || manifest.tables.length > 400) throw Error('Native import manifest rejected');
    this.manifest = manifest;
    return manifest;
  }
  private async importSource(request: Request) {
    if (!this.env.CONTROL_TOKEN || request.headers.get('Authorization') !== 'Bearer ' + this.env.CONTROL_TOKEN) return new Response('Unauthorized', { status: 401 });
    const { manifestKey } = await request.json() as { manifestKey: string };
    const old = await this.ctx.storage.get<string>('manifestKey');
    if (old) {
      if (old !== manifestKey) throw Error('Native import identity already occupied');
      return Response.json({ imported: true, replayed: true, source: this.env.SOURCE });
    }
    const manifest = await this.loadManifest(manifestKey);
    // The native transaction closes an input gate with a 30-second wall
    // limit. Do all remote I/O and source verification BEFORE opening it.
    // Keep compressed verified parts to bound isolate memory during preload.
    const prepared: Uint8Array<ArrayBuffer>[] = [];
    let compressedBytes = 0;
    for (const part of manifest.parts) {
      const object = await this.env.UPLOADS.get(part.key);
      if (!object) throw Error('Native source part missing');
      const bytes = new Uint8Array(await object.arrayBuffer());
      if (await digest(bytes) !== part.sha256) throw Error('Native source part hash mismatch');
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
      const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
      compressedBytes += compressed.byteLength;
      if (compressedBytes > 24 * 1024 * 1024) throw Error('Native import preload exceeds memory budget');
      prepared.push(compressed);
    }
    let importStage = 'schema';
    try {
    await this.ctx.storage.transaction(async () => {
      const sql = this.ctx.storage.sql;
      sql.exec('PRAGMA defer_foreign_keys=ON');
      for (const ddl of manifest.schema) sql.exec(ddl);
      for (const [index, part] of manifest.parts.entries()) {
        importStage = part.key;
        const stream = new Blob([prepared[index]]).stream().pipeThrough(new DecompressionStream('gzip'));
        const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
        const records = JSON.parse(new TextDecoder().decode(bytes)) as { table: string; columns: string[]; rowid: number; values: any[] }[];
        for (const row of records) {
          sql.exec(`INSERT INTO ${quote(row.table)}(rowid,${row.columns.map(quote).join(',')}) VALUES(${Array(row.values.length + 1).fill('?').join(',')})`, row.rowid, ...row.values.map(v => { const x = decode(v); return x instanceof Uint8Array ? Uint8Array.from(x).buffer : x; }));
        }
      }
      importStage = 'indexes';
      for (const ddl of manifest.indexes) sql.exec(ddl);
      importStage = 'triggers';
      for (const ddl of manifest.triggers) sql.exec(ddl);
      const violations = sql.exec('PRAGMA foreign_key_check').toArray();
      if (violations.length) throw Error('Native source foreign-key mismatch');
      sql.exec(APP_META_SCHEMA);sql.exec(APP_JOURNAL_SCHEMA);
      sql.exec('INSERT INTO _flowplan_cf_app_head VALUES(1,0,NULL,NULL)');
      importStage = 'tracking';installTracking(sql, manifest.tables);
      await this.ctx.storage.put('trackingVersion', TRACKING_VERSION);
      await this.ctx.storage.put('manifestKey', manifestKey);
    });
    } catch (error) {
      await this.ctx.storage.put('lastImportFailure', { stage: importStage, message: error instanceof Error ? error.message : 'unknown', at: new Date().toISOString() });
      throw error;
    }
    return Response.json({ imported: true, tables: manifest.tables.length, source: this.env.SOURCE });
  }
  async fetch(request: Request): Promise<Response> {
      const started = performance.now();
      try {
        const response = await this.handle(request);
        response.headers.append('Server-Timing', 'fp-app;dur=' + Math.round(performance.now() - started));
        return response;
      }
      catch (error) {
        await this.ctx.storage.put('lastRequestFailure', { message: error instanceof Error ? error.message : 'unknown', stack: error instanceof Error ? error.stack : undefined, at: new Date().toISOString() });
        throw error;
      }
  }
  private async handle(request: Request): Promise<Response> {
    this.configure();
    mkdirSync('/tmp/flowplan/uploads', { recursive: true });
    const path = new URL(request.url).pathname;
    if (path === '/__native/diagnostics') {
      if (!this.env.CONTROL_TOKEN || request.headers.get('Authorization') !== 'Bearer ' + this.env.CONTROL_TOKEN) return new Response('Unauthorized', { status: 401 });
      return Response.json({ source: this.env.SOURCE, imported: !!await this.ctx.storage.get('manifestKey'), bookmark: await this.ctx.storage.getCurrentBookmark(), failure: await this.ctx.storage.get('lastImportFailure'), requestFailure: await this.ctx.storage.get('lastRequestFailure'), handledFailure: await this.ctx.storage.get('lastHandledFailure'), replicaFailure: await this.ctx.storage.get('lastReplicaFailure'), tables: this.ctx.storage.sql.exec("SELECT name FROM sqlite_master WHERE type='table'").toArray().map(t => t.name) });
    }
    if (path === '/__native/import' && request.method === 'POST') return this.importSource(request);
    const manifest = await this.prepare();
    const transactions = this.transactions!;
    if (path === '/__native/restart') {
      if (request.method !== 'POST' || !this.env.CONTROL_TOKEN || request.headers.get('Authorization') !== 'Bearer ' + this.env.CONTROL_TOKEN) return new Response('Unauthorized', { status: 401 });
      // Restart only the in-memory object after acknowledged storage commits.
      // Native SQLite and its alarm/outbox are deliberately retained.
      await transactions.transaction(async () => {});
      await this.ctx.storage.sync();
      this.ctx.abort('Owned native persistence qualification');
      return new Response('Restarting', { status: 503 });
    }
    if (path === '/__native/flush') {
      if (!this.env.CONTROL_TOKEN || request.headers.get('Authorization') !== 'Bearer ' + this.env.CONTROL_TOKEN) return new Response('Unauthorized', { status: 401 });
      await this.drain();
      return Response.json(await transactions.read(() => replicationStatus(this.ctx.storage.sql)));
    }
    if (path === '/__native/verify') {
      if (!this.env.CONTROL_TOKEN || request.headers.get('Authorization') !== 'Bearer ' + this.env.CONTROL_TOKEN) return new Response('Unauthorized', { status: 401 });
      const result = await transactions.read(() => manifest.tables.map(shape => {
        const hash = rowChecksum();
        const rows = this.ctx.storage.sql.exec(`SELECT rowid AS _fp_rowid,${shape.columns.map(quote).join(',')} FROM ${quote(shape.name)} ORDER BY rowid`).toArray();
        for (const row of rows) hash.add([row._fp_rowid, ...shape.columns.map(c => row[c])]);
        return { table: shape.name, rows: rows.length, sha256: hash.finish() };
      }));
      return Response.json({ source: this.env.SOURCE, sourceSnapshotSHA256: manifest.sourceSHA256, tables: result });
    }
    if (path === '/__native/status') return Response.json({ source: this.env.SOURCE, activation: this.activation, repository: 'easyrentbali/flowplan-cf', applicationReady: true, runtime: 'Workers', database: 'durable SQLite', replica: 'D1', transactionWorkspace: 'native SQLite Durable Object', files: 'R2', containers: false, trialExpiry: null, tables: manifest.tables.length, replication: await transactions.read(() => replicationStatus(this.ctx.storage.sql)) });
    // The native connection contains no request data. Reusing it preserves
    // prepared/schema caches across reads of this same Durable Object.
    const connection = this.connection ??= nativeConnection(this.ctx.storage.sql);
    const scope: WorkerSqlContext = { connection, transaction: callback => transactions.transaction(callback), read: callback => transactions.read(callback), uploads: this.env.UPLOADS, after: [], ended: false };
    return workerContexts.run(scope, async () => {
        let streaming = false;
        const finish = async () => {
          try { for (const callback of scope.after.splice(0)) await workerContexts.run(scope, callback); }
          finally {
            if (scope.error !== undefined) {
              const error = scope.error;
              await this.ctx.storage.put('lastHandledFailure', { message: error instanceof Error ? error.message : 'unknown', stack: error instanceof Error ? error.stack : undefined, at: new Date().toISOString() });
            }
            scope.ended = true;
          }
        };
        try {
          let response = await app.fetch(request, this.env, this.ctx as unknown as ExecutionContext);
          response = new Response(response.body, response);
          if (response.body) {
            const type = response.headers.get('Content-Type') ?? '';
            const guarded = scopedResponseBody(response.body, finish, callback => workerContexts.run(scope, callback), type.includes('text/html') || type.includes('text/x-component') ? 16 * 1024 * 1024 : Infinity);
            streaming = true;this.ctx.waitUntil(guarded.done);
            response = new Response(guarded.stream, response);
          }
          response.headers.set('X-Flowplan-Source', this.env.SOURCE);
          return response;
        } finally { if (!streaming) await finish(); }
      });
  }
}

export default {
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/_next/static/') || path.startsWith('/assets/')) return env.ASSETS.fetch(request);
    try {
      const started = performance.now();
      const response = await env.APPLICATION.getByName('flowplan-cf-native-instance-v1').fetch(request);
      const forwarded = new Response(response.body, response);
      forwarded.headers.append('Server-Timing', 'fp-worker;dur=' + Math.round(performance.now() - started));
      return forwarded;
    }
    catch (error) {
      console.error('Native request failed', error instanceof Error ? error.stack : 'unknown');
      if (env.CONTROL_TOKEN && request.headers.get('Authorization') === 'Bearer ' + env.CONTROL_TOKEN)
        return Response.json({ error: error instanceof Error ? error.message : 'unknown', stack: error instanceof Error ? error.stack?.slice(0, 6000) : undefined, source: env.SOURCE }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
      return new Response('Flowplan is temporarily unavailable. Please retry.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  },
};
