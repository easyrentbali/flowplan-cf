import { D1OperationConflict, D1UnknownOutcome, D1PendingOperation, type createD1Client } from '../../../lib/db-driver/d1';
import { LARGE_STATE_MAX_BYTES, prepareLargeState, readLargeState, type StateBucket } from '../../../lib/db-driver/d1-large-state';

async function boundedBytes(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LARGE_STATE_MAX_BYTES) {
        await reader.cancel();
        throw new RangeError('State body budget exceeded.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  return data;
}

// Mounted only after the native Worker's bearer authorization. This endpoint
// is maintenance tooling, not a replacement for Flowplan's user permissions.
export async function largeState(request: Request, db: ReturnType<typeof createD1Client>, bucket: StateBucket): Promise<Response> {
  const headers = { 'Cache-Control': 'no-store' };
  const key = new URL(request.url).searchParams.get('key') ?? '';
  try {
    if (request.method === 'GET') {
      const saved = await readLargeState(db, bucket, key);
      if (!saved) return new Response('Not found', { status: 404, headers });
      return new Response(saved.data, { headers: { ...headers, 'Content-Type': 'application/octet-stream', ETag: '"' + saved.reference.version + '"', 'X-Content-SHA256': saved.reference.sha256 } });
    }
    if (request.method !== 'PUT') return new Response('Method not allowed', { status: 405, headers });
    const match = /^"(0|[1-9][0-9]*)"$/.exec(request.headers.get('If-Match') ?? '');
    const operation = request.headers.get('X-Flowplan-Operation') ?? '';
    if (!match || !Number.isSafeInteger(Number(match[1])) || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(operation))
      return new Response('Explicit version and operation identity required', { status: 400, headers });
    if (request.headers.get('Content-Type') !== 'application/octet-stream') return new Response('Binary state required', { status: 415, headers });
    const length = request.headers.get('Content-Length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > LARGE_STATE_MAX_BYTES))
      return new Response('Too large', { status: 413, headers });
    const prepared = await prepareLargeState(bucket, key, await boundedBytes(request), Number(match[1]));
    const result = await db.atomic(operation, [prepared.statement], prepared.reference);
    return Response.json({ ...result, applicationReady: false }, { headers });
  } catch (error) {
    const status = error instanceof TypeError ? 400 : error instanceof RangeError ? 413 : error instanceof D1OperationConflict ? 409 : 503;
    return Response.json({ error: status === 400 ? 'INVALID_STATE_REQUEST' : status === 413 ? 'STATE_BUDGET_EXCEEDED' : status === 409 ? 'OPERATION_IDENTITY_CONFLICT' : 'STATE_UNAVAILABLE',
      operationIdentityRetained: error instanceof D1UnknownOutcome || error instanceof D1PendingOperation, applicationReady: false }, { status, headers });
  }
}
