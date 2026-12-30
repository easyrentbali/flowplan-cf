import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { OriginalUploads, ORIGINAL_PART_BYTES, originalKey, type OriginalBucket } from '../lib/workers/original-upload';
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const stream = (data: Buffer) => new ReadableStream<Uint8Array>({ start(c) { for (let at = 0; at < data.length; at += 32768) c.enqueue(data.subarray(at, at + 32768)); c.close(); } });
class Bucket {
  objects = new Map<string, { data: Buffer; metadata?: Record<string,string> }>();
  parts = new Map<string, { key: string; values: Map<number,Buffer>; metadata: Record<string,string> }>();
  completions = 0;
  async get(key: string) { const o = this.objects.get(key); return o ? { size: o.data.length, customMetadata: o.metadata, body: stream(o.data), text: async () => o.data.toString() } : null; }
  async head(key: string) { const o = this.objects.get(key); return o ? { size: o.data.length, customMetadata: o.metadata } : null; }
  async put(key: string, data: string) { this.objects.set(key, { data: Buffer.from(data) }); }
  async delete(key: string) { this.objects.delete(key); }
  async list(options: { prefix: string }) { return { objects: [...this.objects.keys()].filter(key => key.startsWith(options.prefix)).map(key => ({ key })), truncated: false }; }
  async createMultipartUpload(key: string, options: any) { const uploadId = randomUUID(); this.parts.set(uploadId, { key, values: new Map(), metadata: options.customMetadata }); return { uploadId }; }
  resumeMultipartUpload(key: string, uploadId: string) {
    const p = this.parts.get(uploadId)!;
    return {
      uploadPart: async (number: number, data: Uint8Array) => { p.values.set(number, Buffer.from(data)); return { partNumber: number, etag: sha(Buffer.from(data)) }; },
      complete: async (parts: {partNumber:number}[]) => { this.completions++; this.objects.set(key, { data: Buffer.concat(parts.map(part => p.values.get(part.partNumber)!)), metadata: p.metadata }); },
      abort: async () => { this.parts.delete(uploadId); },
    };
  }
}
function fixture(data: Buffer) {
  const bucket = new Bucket(), owner = randomUUID();
  let commits = 0, denied = false;
  const uploader = new OriginalUploads(bucket as OriginalBucket, owner, async () => { if (denied) throw Error('permission changed'); }, async meta => { commits++; return { id: meta.fileId }; });
  const input = { pageId: randomUUID(), name: 'original.pdf', type: 'application/pdf', size: data.length, sha256: sha(data) };
  return { bucket, owner, uploader, input, deny: () => { denied = true; }, commits: () => commits };
}
test('multipart originals survive repeated parts, completion and owner isolation', async () => {
  const data = Buffer.alloc(ORIGINAL_PART_BYTES + 17, 42), f = fixture(data), session = await f.uploader.start(f.input, 100_000_000);
  await assert.rejects(new OriginalUploads(f.bucket as OriginalBucket, 'another-owner', async () => {}, async () => {}).status(session.id), /not found/);
  const first = data.subarray(0, ORIGINAL_PART_BYTES);
  await f.uploader.part(session.id, 0, stream(first));
  await f.uploader.part(session.id, 0, stream(first));
  await assert.rejects(f.uploader.part(session.id, 0, stream(Buffer.alloc(first.length, 43))), /different part/);
  await assert.rejects(f.uploader.complete(session.id, data.length), /incomplete/);
  await f.uploader.part(session.id, ORIGINAL_PART_BYTES, stream(data.subarray(ORIGINAL_PART_BYTES)));
  assert.deepEqual(await f.uploader.complete(session.id, data.length), { id: session.fileId });
  assert.deepEqual(await f.uploader.complete(session.id, data.length), { id: session.fileId });
  assert.equal(f.bucket.completions, 1);
  assert.equal((await f.uploader.status(session.id)).completed, true);
  assert.equal(sha(f.bucket.objects.get(originalKey(session.fileId))!.data), f.input.sha256);
});
test('part byte bound and final digest are enforced before registration', async () => {
  const data = Buffer.alloc(19, 42), f = fixture(data), session = await f.uploader.start(f.input, 1000);
  await assert.rejects(f.uploader.part(session.id, 0, stream(Buffer.alloc(20))), /byte limit/);
  assert.equal((await f.uploader.status(session.id)).received, 0);
  await f.uploader.part(session.id, 0, stream(Buffer.alloc(19, 43)));
  await assert.rejects(f.uploader.complete(session.id, data.length), /digest mismatch/);
  assert.equal(f.commits(), 0);
});
test('permission loss blocks continued upload and completion', async () => {
  const data = Buffer.alloc(19), f = fixture(data), session = await f.uploader.start(f.input, 1000);
  await f.uploader.part(session.id, 0, stream(data)); f.deny();
  await assert.rejects(f.uploader.complete(session.id, data.length), /permission changed/);
  await assert.rejects(f.uploader.part(session.id, 0, stream(data)), /permission changed/);
  assert.equal(f.bucket.completions, 0); assert.equal(f.commits(), 0);
});
test('unfinished session count and aggregate size are bounded', async () => {
  const f = fixture(Buffer.alloc(10)); await f.uploader.start(f.input, 20);
  await assert.rejects(f.uploader.start({ ...f.input, size: 11 }, 20), /Too many/);
  await f.uploader.start(f.input, 1000); await f.uploader.start(f.input, 1000);
  await assert.rejects(f.uploader.start(f.input, 1000), /Too many/);
});
