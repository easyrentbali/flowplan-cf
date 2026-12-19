// Retain the request's SQL context until a lazy response producer has finished
// its usage/audit writes. Cancellation waits for the producer's own cleanup.
export function scopedResponseBody(body: ReadableStream<Uint8Array>, finish: () => Promise<void>) {
  const reader = body.getReader();
  let finished: Promise<void> | undefined;
  let resolve!: () => void;
  const done = new Promise<void>(r => { resolve = r; });
  const close = () => finished ??= finish().finally(resolve);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done) { await close();controller.close(); }
        else controller.enqueue(next.value);
      } catch (error) { try { await close(); } finally { controller.error(error); } }
    },
    async cancel(reason) { try { await reader.cancel(reason); } finally { await close(); } },
  });
  return { stream, done };
}
