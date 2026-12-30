// Native originals never enter the isolate's /tmp filesystem. Multipart
// sessions are private, owner-bound and resumable; publication is admitted
// only after the full streamed digest and the application's final checks.
import { createHash, randomUUID } from 'node:crypto';

export const ORIGINAL_PART_BYTES = 5 * 1024 * 1024;
const KEEP_MS = 6 * 3600_000;
type Part = { partNumber: number; etag: string; sha256: string; size: number };
export type OriginalMeta = {
  id: string; fileId: string; owner: string; pageId: string; name: string; type: string;
  size: number; sha256: string; created: number; uploadId: string; parts: Part[];
  head?: string; completed?: boolean;
};
type ObjectValue = { size: number; customMetadata?: Record<string, string>; body: ReadableStream<Uint8Array>; text(): Promise<string> };
export type OriginalBucket = {
  get(key: string): Promise<ObjectValue | null>;
  head(key: string): Promise<{ size: number; customMetadata?: Record<string, string> } | null>;
  put(key: string, body: string): Promise<unknown>;
  delete(key: string): Promise<unknown>;
  list(options: { prefix: string; limit: number }): Promise<{ objects: { key: string }[]; truncated: boolean }>;
  createMultipartUpload(key: string, options: unknown): Promise<{ uploadId: string }>;
  resumeMultipartUpload(key: string, uploadId: string): {
    uploadPart(number: number, data: Uint8Array): Promise<{ partNumber: number; etag: string }>;
    complete(parts: { partNumber: number; etag: string }[]): Promise<unknown>;
    abort(): Promise<unknown>;
  };
};
export class OriginalUploadError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const busy = new Set<string>();
const digest = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
export const originalKey = (id: string) => 'flowplan-cf/uploads/' + id;
const prefix = (owner: string) => 'flowplan-cf/tmp/native-originals/' + digest(owner) + '/';
const sessionKey = (owner: string, id: string) => prefix(owner) + id + '.json';
async function exclusive<T>(owner: string, work: () => Promise<T>) {
  if (busy.has(owner)) throw new OriginalUploadError(409, 'Another original upload operation is in progress.');
  busy.add(owner);
  try { return await work(); } finally { busy.delete(owner); }
}
export class OriginalUploads {
  constructor(private bucket: OriginalBucket, private owner: string, private authorize: (meta: OriginalMeta) => Promise<void>, private commit: (meta: OriginalMeta) => Promise<unknown>) {}
  private async read(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new OriginalUploadError(404, 'Upload not found.');
    const object = await this.bucket.get(sessionKey(this.owner, id));
    if (!object) throw new OriginalUploadError(404, 'Upload not found.');
    if (object.size > 100_000) throw new OriginalUploadError(409, 'Upload metadata exceeds its limit.');
    const meta = JSON.parse(await object.text()) as OriginalMeta;
    if (meta.owner !== this.owner || meta.id !== id || Date.now() - meta.created > KEEP_MS) throw new OriginalUploadError(404, 'Upload expired or not found.');
    return meta;
  }
  private save(meta: OriginalMeta) { return this.bucket.put(sessionKey(this.owner, meta.id), JSON.stringify(meta)); }
  async start(input: Pick<OriginalMeta, 'pageId' | 'name' | 'type' | 'size' | 'sha256'>, maxOpenBytes: number) {
    return exclusive(this.owner, async () => {
      if (!Number.isSafeInteger(input.size) || input.size <= 0 || !/^[a-f0-9]{64}$/.test(input.sha256)) throw new OriginalUploadError(400, 'Invalid original size or digest.');
      const listing = await this.bucket.list({ prefix: prefix(this.owner), limit: 1000 });
      if (listing.truncated) throw new OriginalUploadError(409, 'Upload session inventory needs reconciliation.');
      let count = 0, bytes = 0;
      for (const item of listing.objects) {
        const object = await this.bucket.get(item.key);
        if (!object || object.size > 100_000) continue;
        const old = JSON.parse(await object.text()) as OriginalMeta;
        if (old.owner !== this.owner) throw new OriginalUploadError(409, 'Upload owner mismatch.');
        if (Date.now() - old.created > KEEP_MS) {
          if (!old.completed) {
            if (await this.bucket.head(originalKey(old.fileId))) throw new OriginalUploadError(409, 'Expired original publication needs reconciliation; session retained.');
            await this.bucket.resumeMultipartUpload(originalKey(old.fileId), old.uploadId).abort();
          }
          await this.bucket.delete(item.key);
        } else if (!old.completed) { count++; bytes += old.size; }
      }
      if (count >= 3 || bytes + input.size > maxOpenBytes) throw new OriginalUploadError(429, 'Too many unfinished original uploads.');
      const meta: OriginalMeta = { ...input, id: randomUUID(), fileId: randomUUID(), owner: this.owner, created: Date.now(), uploadId: '', parts: [] };
      await this.authorize(meta);
      if (await this.bucket.head(originalKey(meta.fileId))) throw new OriginalUploadError(409, 'Original identity is occupied.');
      const upload = await this.bucket.createMultipartUpload(originalKey(meta.fileId), { customMetadata: { sha256: meta.sha256 } });
      meta.uploadId = upload.uploadId;
      await this.save(meta);
      return { id: meta.id, fileId: meta.fileId, partSize: ORIGINAL_PART_BYTES, received: 0, size: meta.size, nativeOriginal: true };
    });
  }
  async status(id: string) {
    const meta = await this.read(id);
    return { id, fileId: meta.fileId, partSize: ORIGINAL_PART_BYTES, received: meta.parts.reduce((n,p) => n + p.size, 0), size: meta.size, nativeOriginal: true, completed: !!meta.completed };
  }
  async part(id: string, offset: number, body: ReadableStream<Uint8Array> | null) {
    return exclusive(this.owner, async () => {
      const meta = await this.read(id);
      if (meta.completed || !Number.isSafeInteger(offset) || offset < 0 || offset % ORIGINAL_PART_BYTES || offset >= meta.size || !body) throw new OriginalUploadError(409, 'Invalid original upload offset.');
      await this.authorize(meta);
      const index = offset / ORIGINAL_PART_BYTES;
      if (index > meta.parts.length) throw new OriginalUploadError(409, 'Original parts must arrive in order.');
      const expected = Math.min(ORIGINAL_PART_BYTES, meta.size - offset);
      const reader = body.getReader(), chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          length += next.value.byteLength;
          if (length > expected) { await reader.cancel(); throw new OriginalUploadError(413, 'Original part exceeds its byte limit.'); }
          chunks.push(next.value);
        }
      } finally { reader.releaseLock(); }
      if (length !== expected) throw new OriginalUploadError(400, 'Incomplete original part.');
      const data = Buffer.concat(chunks, length), sha256 = digest(data);
      const prior = meta.parts[index];
      if (prior) {
        if (prior.sha256 !== sha256 || prior.size !== length) throw new OriginalUploadError(409, 'A different part already occupies this offset.');
      } else {
        const part = await this.bucket.resumeMultipartUpload(originalKey(meta.fileId), meta.uploadId).uploadPart(index + 1, data);
        meta.parts.push({ ...part, sha256, size: length });
        if (!index) meta.head = data.subarray(0, 4096).toString('base64');
        await this.save(meta);
      }
      return { received: meta.parts.reduce((n,p) => n + p.size, 0), size: meta.size };
    });
  }
  async complete(id: string, size: number) {
    return exclusive(this.owner, async () => {
      const meta = await this.read(id);
      if (size !== meta.size || meta.parts.reduce((n,p) => n + p.size, 0) !== size) throw new OriginalUploadError(409, 'Original upload is incomplete.');
      await this.authorize(meta);
      if (meta.completed) return await this.commit(meta);
      const key = originalKey(meta.fileId);
      // A lost completion answer is reconciled against this session's exact
      // object, never another object's name or an automatically repeated PUT.
      if (!(await this.bucket.head(key))) await this.bucket.resumeMultipartUpload(key, meta.uploadId).complete(meta.parts);
      const object = await this.bucket.get(key);
      if (!object || object.size !== meta.size || object.customMetadata?.sha256 !== meta.sha256) throw new OriginalUploadError(409, 'Original publication is unconfirmed.');
      const hash = createHash('sha256'), reader = object.body.getReader();
      try { for (;;) { const next = await reader.read(); if (next.done) break; hash.update(next.value); } }
      finally { reader.releaseLock(); }
      if (hash.digest('hex') !== meta.sha256) throw new OriginalUploadError(409, 'Original digest mismatch; session retained for reconciliation.');
      const answer = await this.commit(meta);
      meta.completed = true;
      await this.save(meta);
      return answer;
    });
  }
}
