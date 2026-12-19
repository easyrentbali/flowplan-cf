import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scopedResponseBody } from '../lib/workers/response';

test('a lazy response producer retains its scope until final usage writes finish', async () => {
  const events: string[] = [];let sent = false;
  const source = new ReadableStream<Uint8Array>({ async pull(controller) {
    if (!sent) { sent = true;controller.enqueue(new Uint8Array([1,2]));return; }
    await Promise.resolve();events.push('usage');controller.close();
  } });
  const guarded = scopedResponseBody(source, async () => { events.push('scope closed'); });
  assert.deepEqual(new Uint8Array(await new Response(guarded.stream).arrayBuffer()), new Uint8Array([1,2]));
  await guarded.done;assert.deepEqual(events, ['usage','scope closed']);
});

test('cancelling a stream waits for producer cleanup and closes the scope exactly once', async () => {
  const events: string[] = [];
  const source = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array([1])); }, async cancel() { await Promise.resolve();events.push('usage cancelled'); } });
  const guarded = scopedResponseBody(source, async () => { events.push('scope closed'); });
  const reader = guarded.stream.getReader();await reader.read();await reader.cancel();await guarded.done;
  assert.deepEqual(events,['usage cancelled','scope closed']);
});

test('producer errors still close its SQL scope and reach the client', async () => {
  let closed = 0;
  const source = new ReadableStream<Uint8Array>({ pull() { throw Error('producer failed'); } });
  const guarded = scopedResponseBody(source, async () => { closed++; });
  await assert.rejects(() => new Response(guarded.stream).arrayBuffer(), /producer failed/);
  await guarded.done;assert.equal(closed,1);
});
