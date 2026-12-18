// Private operational state larger than D1's row limit. Upload and verify the
// immutable object first, then include the returned guarded statement in the
// SAME atomic plan as the operation that changes its logical reference.
// This is not the file-upload API: large user attachments must be streamed.
import type { D1Statement, createD1Client } from './d1';

export const LARGE_STATE_MAX_BYTES = 8 * 1024 * 1024;
export const LARGE_STATE_SCHEMA = `CREATE TABLE IF NOT EXISTS _flowplan_cf_large_state(
  key TEXT PRIMARY KEY, object_key TEXT NOT NULL, sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK(bytes>=0 AND bytes<=8388608),
  version INTEGER NOT NULL CHECK(version>=1)
)`;
const prefix = 'flowplan-cf/native-state/sha256/';
export type LargeStateReference = {
  key: string; object_key: string; sha256: string; bytes: number; version: number;
};
export interface StateObject {
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export interface StateBucket {
  get(key: string): Promise<StateObject | null>;
  put(key: string, value: Uint8Array, options: {
    onlyIf: { etagDoesNotMatch: string };
    customMetadata: { sha256: string; purpose: string };
  }): Promise<unknown>;
}
type Reader = Pick<ReturnType<typeof createD1Client>, 'one'>;
function identity(key: string) {
  if (typeof key !== 'string' || !key.length || new TextEncoder().encode(key).length > 512 || /[\u0000-\u001f]/.test(key))
    throw new TypeError('Invalid large-state key.');
}
async function digest(data: Uint8Array) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(data))))
    .map(n => n.toString(16).padStart(2, '0')).join('');
}
function reference(ref: LargeStateReference) {
  identity(ref.key);
  if (!/^[a-f0-9]{64}$/.test(ref.sha256) || ref.object_key !== prefix + ref.sha256 ||
      !Number.isSafeInteger(ref.bytes) || ref.bytes < 0 || ref.bytes > LARGE_STATE_MAX_BYTES ||
      !Number.isSafeInteger(ref.version) || ref.version < 1)
    throw new Error('Invalid large-state reference.');
}
async function verified(bucket: StateBucket, ref: LargeStateReference): Promise<Uint8Array<ArrayBuffer>> {
  reference(ref);
  const object = await bucket.get(ref.object_key);
  if (!object || object.size !== ref.bytes) throw new Error('Large-state object missing or length mismatch.');
  const data = new Uint8Array(await object.arrayBuffer());
  if (data.byteLength !== ref.bytes || await digest(data) !== ref.sha256)
    throw new Error('Large-state object integrity mismatch.');
  return data;
}

export async function prepareLargeState(bucket: StateBucket, key: string, input: Uint8Array, expectedVersion: number): Promise<{
  reference: LargeStateReference; statement: D1Statement;
}> {
  identity(key);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion >= Number.MAX_SAFE_INTEGER)
    throw new RangeError('Invalid expected large-state version.');
  if (!(input instanceof Uint8Array) || input.byteLength > LARGE_STATE_MAX_BYTES)
    throw new RangeError('Operational state exceeds its bounded R2 budget.');
  // Copy before any await: a caller changing its buffer cannot change the
  // bytes that were hashed and published. Subarray offsets are preserved.
  const data = Uint8Array.from(input);
  const sha256 = await digest(data);
  const ref = { key, object_key: prefix + sha256, sha256, bytes: data.byteLength, version: expectedVersion + 1 };
  const existing = await bucket.get(ref.object_key);
  if (!existing) {
    // A lost/conditional PUT response must be reconciled by object readback
    // before preparing SQL. Never overwrite an existing immutable object.
    try {
      await bucket.put(ref.object_key, data, { onlyIf: { etagDoesNotMatch: '*' }, customMetadata: { sha256, purpose: 'flowplan-operational-state' } });
    } catch {
      // verified() below either proves the exact object or fails closed.
    }
  }
  await verified(bucket, ref);
  const statement: D1Statement = expectedVersion === 0 ? {
    sql: 'INSERT INTO _flowplan_cf_large_state(key,object_key,sha256,bytes,version) VALUES(?,?,?,?,?)',
    params: [key, ref.object_key, sha256, ref.bytes, ref.version], expectChanges: 1,
  } : {
    sql: 'UPDATE _flowplan_cf_large_state SET object_key=?,sha256=?,bytes=?,version=? WHERE key=? AND version=?',
    params: [ref.object_key, sha256, ref.bytes, ref.version, key, expectedVersion], expectChanges: 1,
  };
  return { reference: ref, statement };
}

// Call only after the caller's normal authorization checks. SQL holds a
// typed reference in a separate table, never a sentinel in an existing value.
export async function readLargeState(db: Reader, bucket: StateBucket, key: string): Promise<{
  reference: LargeStateReference; data: Uint8Array<ArrayBuffer>;
} | undefined> {
  identity(key);
  const ref = await db.one<LargeStateReference>('SELECT key,object_key,sha256,bytes,version FROM _flowplan_cf_large_state WHERE key=?', key);
  if (!ref) return undefined;
  if (ref.key !== key) throw new Error('Large-state identity mismatch.');
  return { reference: ref, data: await verified(bucket, ref) };
}
