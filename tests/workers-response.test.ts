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

test('streaming delivers the first HTML bytes before a slow producer finishes', async () => {
  let release!: () => void;const gate = new Promise<void>(r => { release = r; });let pulls = 0, closed = false;
  const source = new ReadableStream<Uint8Array>({ async pull(c) {
    if (pulls++ === 0) { c.enqueue(new TextEncoder().encode('<html>'));return; }
    await gate;c.enqueue(new TextEncoder().encode('</html>'));c.close();
  } });
  const guarded = scopedResponseBody(source, async () => { closed = true; });
  const reader = guarded.stream.getReader();assert.equal(new TextDecoder().decode((await reader.read()).value), '<html>');assert.equal(closed,false);
  release();assert.equal(new TextDecoder().decode((await reader.read()).value), '</html>');await reader.read();await guarded.done;assert.equal(closed,true);
});

test('lazy stream read, cancellation and finalizer run inside the originating async context', async () => {
  const {AsyncLocalStorage} = await import('node:async_hooks');const context = new AsyncLocalStorage<string>();let finalized = false,cancelled = false;
  const source = new ReadableStream<Uint8Array>({ pull(c) { assert.equal(context.getStore(),'request');c.enqueue(new Uint8Array([1])); }, cancel() { assert.equal(context.getStore(),'request');cancelled=true; } },{highWaterMark:0});
  const guarded=scopedResponseBody(source,async()=>{assert.equal(context.getStore(),'request');finalized=true},callback=>context.run('request',callback));
  const reader=guarded.stream.getReader();await reader.read();assert.equal(context.getStore(),undefined);await reader.cancel();await guarded.done;assert.equal(cancelled,true);assert.equal(finalized,true);
});

test('streaming enforces its existing render admission bound without buffering all bytes', async () => {
  let cancelled=false,finished=0;const source=new ReadableStream<Uint8Array>({pull(c){c.enqueue(new Uint8Array(10))},cancel(){cancelled=true}});
  const guarded=scopedResponseBody(source,async()=>{finished++},callback=>callback(),15);
  await assert.rejects(()=>new Response(guarded.stream).arrayBuffer(),/admission budget/);await guarded.done;assert.equal(cancelled,true);assert.equal(finished,1);
});
