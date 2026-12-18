import { workerContext } from './context';

// The caller has already resolved the file through the existing page/share
// authorization path. Original bytes are streamed from private R2, never
// collected in the isolate's filesystem or returned by a public bucket URL.
export async function nativeFileResponse(request: Request, file: { id: string; name: string; mime: string }): Promise<Response | null> {
  const native = workerContext();
  if (!native) return null;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(file.id)) return new Response('Not found', { status: 404 });
  const key = 'flowplan-cf/uploads/' + file.id;
  const object = await native.uploads.head(key);
  if (!object) return new Response('Not found', { status: 404 });
  const size = object.size as number;
  const inline = /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm)|audio\/(mpeg|ogg|wav|mp4|webm))$/.test(file.mime);
  const headers: Record<string, string> = {
    'Content-Type': inline ? file.mime : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin', 'Accept-Ranges': 'bytes',
  };
  let start = 0, end = size - 1, status = 200;
  const range = request.headers.get('Range');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const invalid = () => new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
    if (!match || (!match[1] && !match[2]) || !size) return invalid();
    if (!match[1]) start = Math.max(0, size - Number(match[2]));
    else { start = Number(match[1]); if (match[2]) end = Math.min(Number(match[2]), end); }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return invalid();
    status = 206;headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(Math.max(0, end - start + 1));
  if (request.method === 'HEAD' || !size) return new Response(null, { status, headers });
  const body = await native.uploads.get(key, { range: { offset: start, length: end - start + 1 } });
  if (!body) return new Response('Not found', { status: 404 });
  return new Response(body.body, { status, headers });
}
