/**
 * Stopping a built server cleanly (FINALIZE P1): `createServerDrain` counts running requests until
 * their bodies end, ends live streams so browsers reconnect, refuses new requests while draining,
 * and gives up after the timeout.
 */
import { describe, expect, it } from 'bun:test';
import { createServerDrain } from '../src/graceful';

const live = new Request('https://app.test/_fn/notes', { headers: { 'x-aw-stream': 'live' } });
const plain = new Request('https://app.test/');

/** A body that sends one chunk, then stays open until `close` is called. */
function openBody() {
  let close = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: value\ndata: 1\n\n'));
      close = () => controller.close();
    },
  });
  return { body, close: () => close() };
}

describe('createServerDrain', () => {
  it('counts a request until its body ends', async () => {
    const drain = createServerDrain();
    const { body, close } = openBody();
    const response = await drain.track(plain, () => new Response(body));
    expect(drain.running).toBe(1);
    const text = response!.text();
    close();
    expect(await text).toBe('event: value\ndata: 1\n\n');
    expect(drain.running).toBe(0);
  });

  it('ends a live stream cleanly, waits for a running request, then refuses new ones', async () => {
    const drain = createServerDrain();
    const stream = openBody();
    const liveResponse = await drain.track(live, () => new Response(stream.body, { headers: { 'content-type': 'text/event-stream' } }));
    const slow = openBody();
    const slowResponse = await drain.track(plain, () => new Response(slow.body));
    const reader = liveResponse!.body!.getReader();
    await reader.read();

    let drained: boolean | undefined;
    const draining = drain.drain(5_000).then((value) => { drained = value; });
    // The live stream ends at once, with a clean end the browser reconnects after.
    expect((await reader.read()).done).toBe(true);
    expect(drain.draining).toBe(true);
    await Promise.resolve();
    expect(drained).toBeUndefined();

    const refused = await drain.track(plain, () => new Response('never'));
    expect(refused!.status).toBe(503);
    expect(refused!.headers.get('connection')).toBe('close');

    const text = slowResponse!.text();
    slow.close();
    await text;
    await draining;
    expect(drained).toBe(true);
    expect(drain.running).toBe(0);
  });

  it('keeps a finite event stream running: only live reads are ended', async () => {
    const drain = createServerDrain();
    const finite = openBody();
    const response = await drain.track(plain, () => new Response(finite.body, { headers: { 'content-type': 'text/event-stream' } }));
    void drain.drain(5_000);
    const text = response!.text();
    finite.close();
    expect(await text).toContain('data: 1');
  });

  it('gives up after the timeout', async () => {
    const drain = createServerDrain();
    await drain.track(plain, () => new Response(openBody().body));
    expect(await drain.drain(20)).toBe(false);
    expect(drain.running).toBe(1);
  });

  it('counts a handler that throws or answers nothing as finished', async () => {
    const drain = createServerDrain();
    await expect(drain.track(plain, () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await drain.track(plain, () => undefined)).toBeUndefined();
    expect(drain.running).toBe(0);
    expect(await drain.drain(1_000)).toBe(true);
  });

  // FINALIZE P4: `@auwla/server`'s `after()` keeps its work in this set on Bun and Node.
  it('waits for work after the response, and work it starts, within the timeout', async () => {
    const key = Symbol.for('auwla.after-work');
    const running = new Set<Promise<void>>();
    const previous = Reflect.get(globalThis, key);
    Reflect.set(globalThis, key, running);
    const log: string[] = [];
    const add = (work: Promise<void>) => { running.add(work); void work.then(() => running.delete(work)); };
    add(new Promise<void>((resolve) => setTimeout(() => {
      log.push('receipt');
      add(new Promise<void>((done) => setTimeout(() => { log.push('follow-up'); done(); }, 20)));
      resolve();
    }, 20)));
    expect(await createServerDrain().drain(1_000)).toBe(true);
    expect(log).toEqual(['receipt', 'follow-up']);
    add(new Promise<void>(() => {}));
    expect(await createServerDrain().drain(30)).toBe(false);
    Reflect.set(globalThis, key, previous);
  });
});
