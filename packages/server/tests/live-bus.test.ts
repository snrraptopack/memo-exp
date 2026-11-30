/**
 * The live bus (`live-bus.ts`, FINALIZE L7): one app as two instances, each with its own definition
 * and hub as two processes have, sharing a bus. A change on one reaches a reader on the other.
 */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { createDefine, memoryBus, postgresBus, redisBus, serve, type LiveBus } from '../src/index';
import { createServerFunctionRoutes } from '../src/http-router';
import { LIVE_BUS_MESSAGE_LIMIT, liveBusMessages } from '../src/live-bus';

const decoder = new TextDecoder();
const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];

afterEach(async () => {
  for (const reader of readers.splice(0)) await reader.cancel().catch(() => {});
});

/** The next frame's value, or 'none' when nothing arrives in time. */
async function next(reader: ReadableStreamDefaultReader<Uint8Array>, timeout = 1000): Promise<unknown> {
  const timer = new Promise<'none'>((resolve) => setTimeout(() => resolve('none'), timeout));
  const read = reader.read().then((chunk) => {
    if (chunk.done) throw new Error('The stream ended');
    const text = decoder.decode(chunk.value);
    return (JSON.parse(text.split('\n')[1]!.slice(6)) as { value: unknown }).value;
  });
  return Promise.race([read, timer]);
}

/** The next frame, value and stamp. */
async function nextFrame(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<{ value: unknown; stamp: { epoch: string; covers?: Record<string, number> } }> {
  const chunk = await reader.read();
  if (chunk.done) throw new Error('The stream ended');
  return JSON.parse(decoder.decode(chunk.value).split('\n')[1]!.slice(6));
}

/** One instance of the app: the data is shared, as a database is; definition and hub are its own. */
function instance(store: { count: number; reads: number }, bus?: LiveBus) {
  const define = createDefine();
  const app = serve({ define, ...(bus === undefined ? {} : { bus }) });
  (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
    { id: 'count', method: 'GET', path: '/_fn/count', parameters: [], live: () => ['counter'],
      handler() { store.reads++; return store.count; } },
    { id: 'add', method: 'POST', path: '/_fn/add', parameters: [], updates: () => ['counter'],
      handler() { store.count++; return store.count; } },
  ]));
  app.post('/webhook', () => {
    store.count += 10;
    define.invalidate(['counter']);
    return new Response(null, { status: 204 });
  });
  return app;
}

async function liveReader(app: ReturnType<typeof instance>) {
  const response = await app.fetch(new Request('https://app.test/_fn/count', { headers: { 'x-aw-stream': 'live' } }));
  const reader = response.body!.getReader();
  readers.push(reader);
  return reader;
}

const add = (app: ReturnType<typeof instance>) => app.fetch(new Request('https://app.test/_fn/add', { method: 'POST', headers: { origin: 'https://app.test' } }));

describe('the live bus', () => {
  it("brings a mutation made on one instance to a reader on another", async () => {
    const store = { count: 0, reads: 0 };
    const bus = memoryBus();
    const first = instance(store, bus);
    const second = instance(store, bus);
    const reader = await liveReader(second);
    expect(await next(reader)).toBe(0);

    expect((await add(first)).status).toBe(200);
    expect(await next(reader)).toBe(1);
  });

  it("says in the other instance's next value that it includes the mutation, by the mutation's stamp", async () => {
    const store = { count: 0, reads: 0 };
    const bus = memoryBus();
    const first = instance(store, bus);
    const second = instance(store, bus);
    const reader = await liveReader(second);
    const initial = await nextFrame(reader);
    expect(initial.stamp.covers).toEqual({});

    const answer = await add(first);
    const [stamp] = JSON.parse(answer.headers.get('x-aw-updates')!) as { epoch: string; revision: number }[];
    const frame = await nextFrame(reader);
    expect(frame.value).toBe(1);
    expect(frame.stamp.epoch).not.toBe(stamp!.epoch);
    expect(frame.stamp.covers).toEqual({ [stamp!.epoch]: stamp!.revision });
  });

  it('brings define.invalidate made on one instance to a reader on another', async () => {
    const store = { count: 0, reads: 0 };
    const bus = memoryBus();
    const first = instance(store, bus);
    const second = instance(store, bus);
    const reader = await liveReader(second);
    expect(await next(reader)).toBe(0);

    expect((await first.fetch(new Request('https://app.test/webhook', { method: 'POST' }))).status).toBe(204);
    expect(await next(reader)).toBe(10);
  });

  it('without a bus, a reader on another instance hears nothing', async () => {
    const store = { count: 0, reads: 0 };
    const first = instance(store);
    const second = instance(store);
    const reader = await liveReader(second);
    expect(await next(reader)).toBe(0);
    await add(first);
    expect(await next(reader, 200)).toBe('none');
  });

  it("reads once for a change made on the reader's own instance, though the bus echoes it", async () => {
    const store = { count: 0, reads: 0 };
    const bus = memoryBus();
    const first = instance(store, bus);
    instance(store, bus);
    const reader = await liveReader(first);
    expect(await next(reader)).toBe(0);
    const before = store.reads;
    await add(first);
    expect(await next(reader)).toBe(1);
    // Nothing more arrives: the instance ignores its own message.
    expect(await next(reader, 200)).toBe('none');
    expect(store.reads - before).toBe(1);
  });

  it('ignores messages that are not its own kind on a shared channel', async () => {
    const store = { count: 0, reads: 0 };
    const bus = memoryBus();
    const app = instance(store, bus);
    const reader = await liveReader(app);
    expect(await next(reader)).toBe(0);
    for (const message of ['not json', '{"aw":2,"origin":"x","keys":[["counter"]]}', '{"aw":1,"origin":"x","keys":[[{}]]}']) bus.publish(message);
    expect(await next(reader, 200)).toBe('none');
  });
});

describe('bus messages', () => {
  it('splits many keys into messages under the limit, and keeps every key', () => {
    const keys = Array.from({ length: 2000 }, (_, index) => ['orders', `customer-${index}`]);
    const messages = liveBusMessages('origin', keys.map((key, index) => ({ key, ...(index % 2 === 0 ? { stamp: { epoch: 'e', revision: index } } : {}) })));
    expect(messages.length).toBeGreaterThan(1);
    for (const message of messages) expect(new TextEncoder().encode(message).length).toBeLessThan(LIVE_BUS_MESSAGE_LIMIT);
    const parsed = messages.map((message) => JSON.parse(message) as { keys: unknown[]; stamps: unknown[] });
    expect(parsed.flatMap((message) => message.keys)).toEqual(keys);
    // Each key keeps its own stamp, across the split.
    expect(parsed.flatMap((message) => message.stamps)).toEqual(keys.map((_, index) => index % 2 === 0 ? { epoch: 'e', revision: index } : null));
  });

  it('leaves out a key too long for one message, and says so', () => {
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      const messages = liveBusMessages('origin', [{ key: ['a'] }, { key: ['x'.repeat(LIVE_BUS_MESSAGE_LIMIT)] }, { key: ['b'] }]);
      expect(messages.flatMap((message) => (JSON.parse(message) as { keys: unknown[] }).keys)).toEqual([['a'], ['b']]);
      expect(String(logged.mock.calls[0]?.[0])).toContain('too long');
    } finally {
      logged.mockRestore();
    }
  });
});

describe('bus adapters', () => {
  it('uses a Redis publisher and a second, subscribed connection', () => {
    const calls: unknown[] = [];
    let listener: ((message: string, channel: string) => void) | undefined;
    const bus = redisBus({
      publisher: { publish: (channel, message) => calls.push(['publish', channel, message]), subscribe: () => {} },
      subscriber: { publish: () => {}, subscribe: (channel, receive) => { calls.push(['subscribe', channel]); listener = receive; } },
    });
    const received: string[] = [];
    bus.subscribe((message) => received.push(message));
    bus.publish('hello');
    listener!('from another', 'auwla:live');
    expect(calls).toEqual([['subscribe', 'auwla:live'], ['publish', 'auwla:live', 'hello']]);
    expect(received).toEqual(['from another']);
  });

  it('uses Postgres LISTEN and NOTIFY through postgres.js', () => {
    const calls: unknown[] = [];
    const bus = postgresBus({
      listen: (channel) => calls.push(['listen', channel]),
      notify: (channel, payload) => calls.push(['notify', channel, payload]),
    }, { channel: 'shop_live' });
    bus.subscribe(() => {});
    bus.publish('hello');
    expect(calls).toEqual([['listen', 'shop_live'], ['notify', 'shop_live', 'hello']]);
  });
});
