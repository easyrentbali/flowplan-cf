// Retain the request's SQL context until a lazy response producer has finished
// its usage/audit writes. Cancellation waits for the producer's own cleanup.
export function scopedResponseBody(body: ReadableStream<Uint8Array>, finish: () => Promise<void>, run: <T>(callback: () => T) => T = callback => callback(), maxBytes = Infinity) {
  const reader = body.getReader();
  let bytes = 0;
  let finished: Promise<void> | undefined;
  let resolve!: () => void;
  const done = new Promise<void>(r => { resolve = r; });
  const close = () => finished ??= run(finish).finally(resolve);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await run(() => reader.read());
        if (next.done) { await close();controller.close(); }
        else {
          bytes += next.value.byteLength;
          if (bytes > maxBytes) throw Error('Native render response exceeds admission budget');
          controller.enqueue(next.value);
        }
      } catch (error) {
        try { await run(() => reader.cancel(error)); } catch { /* Preserve the original producer/size error. */ }
        try { await close(); } finally { controller.error(error); }
      }
    },
    async cancel(reason) { try { await run(() => reader.cancel(reason)); } finally { await close(); } },
  });
  return { stream, done };
}
