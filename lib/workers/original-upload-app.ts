import { HttpError } from '../auth';
import { audit, one, run, transaction } from '../db';
import { enforceQuota } from '../instance-ops';
import { uploadTarget, checkUploadStart } from '../upload-request';
import { sanitizeFileName, uploadMime } from '../upload-safety';
import { enforceUserStorage } from '../user-limits';
import type { Identity } from '../types';
import { workerContext } from './context';
import { OriginalUploads, type OriginalBucket, type OriginalMeta } from './original-upload';

export function originalUploadsFor(user: Identity) {
  const context = workerContext();
  if (!context) throw new HttpError(501, 'Native original uploads require the native Workers runtime.');
  const fieldsFor = (meta: OriginalMeta) => new Map([['pageId', meta.pageId]]);
  const mimeFor = (meta: OriginalMeta) => meta.head ? uploadMime(meta.type, meta.name, Buffer.from(meta.head, 'base64')) : meta.type;
  const check = async (meta: OriginalMeta) => {
    if (user.apiScope === 'read' || user.apiScope === 'clipper') throw new HttpError(403, 'This token cannot upload originals.');
    const { p, encrypted } = await uploadTarget(user, fieldsFor(meta));
    if (encrypted) throw new HttpError(409, 'Use the encrypted upload workflow for this space.');
    const mime = mimeFor(meta);
    if (mime === 'image/jpeg' || mime === 'image/png') throw new HttpError(400, 'Use the photo upload workflow to preserve location sanitization.');
    const existing = await one<{ page_id: string; created_by: string; size: number; sha256: string }>('SELECT page_id,created_by,size,sha256 FROM files WHERE id=?', meta.fileId);
    if (existing) {
      if (existing.page_id !== p.id || existing.created_by !== user.id || existing.sha256 !== meta.sha256 || existing.size !== meta.size) throw new HttpError(409, 'Original identity mismatch.');
    } else await checkUploadStart(user, fieldsFor(meta), { size: meta.size, type: mime });
    return p;
  };
  return new OriginalUploads(context.uploads as unknown as OriginalBucket, user.id, async meta => { await check(meta); }, async meta => {
    const p = await check(meta), name = sanitizeFileName(meta.name), mime = mimeFor(meta);
    return await transaction(async () => {
      const existing = await one<{ sha256: string; size: number; page_id: string; created_by: string }>('SELECT sha256,size,page_id,created_by FROM files WHERE id=?', meta.fileId);
      if (existing) {
        if (existing.sha256 !== meta.sha256 || existing.size !== meta.size || existing.page_id !== p.id || existing.created_by !== user.id) throw new HttpError(409, 'Original identity mismatch.');
      } else {
        // Permissions and storage are authoritative again inside the same
        // transaction as registration. R2 I/O/hash verification is outside it.
        const target = await uploadTarget(user, fieldsFor(meta));
        if (target.encrypted) throw new HttpError(409, 'Encrypted target.');
        await enforceQuota(p.workspace_id, meta.size);
        await enforceUserStorage(user, meta.size);
        await run('INSERT INTO files(id,page_id,name,mime,size,created_by,sha256) VALUES(?,?,?,?,?,?,?)', meta.fileId, p.id, name, mime, meta.size, user.id, meta.sha256);
        await run('INSERT INTO storage_sealed(key,key_id) VALUES(?,?)', meta.fileId, '');
        await audit(user.id, 'file.upload', p.id, name);
      }
      return { id: meta.fileId, url: '/api/files/' + meta.fileId, name, mime, size: meta.size, sha256: meta.sha256 };
    }, user);
  });
}
