// Framework request wrappers can implement Request without the platform's
// native brand. Rebuild from its URL and standard metadata when replacing a
// body, rather than relying on native Request(inputRequest) recognition.
export function requestWithBody(req: Request, body: ReadableStream<Uint8Array>): Request {
  return new Request(req.url, {
    method: req.method,
    headers: req.headers,
    signal: req.signal,
    redirect: req.redirect,
    credentials: req.credentials,
    cache: req.cache,
    mode: req.mode,
    referrer: req.referrer,
    referrerPolicy: req.referrerPolicy,
    integrity: req.integrity,
    keepalive: req.keepalive,
    body,
    duplex: 'half',
  } as RequestInit);
}
