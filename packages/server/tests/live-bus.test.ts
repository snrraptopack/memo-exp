/**
 * The live bus (`live-bus.ts`, FINALIZE L7): one app as two instances, each with its own definition
 * and hub as two processes have, sharing a bus. A change on one reaches a reader on the other.
 */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { createDefine, memoryBus, pgBus, postgresBus, redisBus, serve, type LiveBus } from '../src/index';
import { createServerFunctionRoutes } from '../src/http-router';
import { LIVE_BUS_MESSAGE_LIMIT, liveBusMessages } from '../src/live-bus';
import { BEFORE_ANSWER_LIMIT } from '../src/application-handler';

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

describe('sending before the answer', () => {
  /** A bus that takes `delay` ms to send, or never sends; it records when each send ends. */
  function slowBus(delay: number | 'never') {
    const events: string[] = [];
    const bus: LiveBus = {
      publish: () => delay === 'never'
        ? new Promise(() => {})
        : new Promise<void>((resolve) => setTimeout(() => { events.push('sent'); resolve(); }, delay)),
      subscribe: () => {},
    };
    return { bus, events };
  }

  // A host that freezes an instance once it has answered (Vercel) would cut a send still running.
  it("answers a mutation only once its change is sent to the other instances", async () => {
    const { bus, events } = slowBus(150);
    const app = instance({ count: 0, reads: 0 }, bus);
    const answer = await add(app);
    events.push('answered');
    expect(answer.status).toBe(200);
    expect(events).toEqual(['sent', 'answered']);
  });

  it('holds a route that calls define.invalidate the same way', async () => {
    const { bus, events } = slowBus(150);
    const app = instance({ count: 0, reads: 0 }, bus);
    const answer = await app.fetch(new Request('https://app.test/webhook', { method: 'POST' }));
    events.push('answered');
    expect(answer.status).toBe(204);
    expect(events).toEqual(['sent', 'answered']);
  });

  it('answers after BEFORE_ANSWER_LIMIT when the bus never sends', async () => {
    const { bus } = slowBus('never');
    const app = instance({ count: 0, reads: 0 }, bus);
    const started = Date.now();
    expect((await add(app)).status).toBe(200);
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(BEFORE_ANSWER_LIMIT - 50);
    expect(waited).toBeLessThan(BEFORE_ANSWER_LIMIT + 1000);
  }, BEFORE_ANSWER_LIMIT + 5000);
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
    const logged = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const messages = liveBusMessages('origin', [{ key: ['a'] }, { key: ['x'.repeat(LIVE_BUS_MESSAGE_LIMIT)] }, { key: ['b'] }]);
      expect(messages.flatMap((message) => (JSON.parse(message) as { keys: unknown[] }).keys)).toEqual([['a'], ['b']]);
      const warning = String(logged.mock.calls[0]?.[0]);
      expect(warning).toStartWith(`auwla: warning: The live key ["${'x'.repeat(78)}… is over 7,500 bytes, so its change reached only this instance\n\nWhy: `);
      expect(warning).toEndWith('[AW-W007] docs-next/reference/errors.md#aw-w007');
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

describe('pgBus', () => {
  /** A node-postgres `Client` as far as pgBus uses it: it records queries and emits events. */
  function fakeClient(calls: unknown[], options: { failConnect?: boolean } = {}) {
    const listeners = new Map<string, ((...args: any[]) => void)[]>();
    return {
      emit(event: string, ...args: unknown[]) {
        for (const listener of listeners.get(event) ?? []) listener(...args);
      },
      connect: async () => {
        calls.push('connect');
        if (options.failConnect === true) throw new Error('refused');
      },
      query: async (text: string) => { calls.push(text); },
      on(event: string, listener: (...args: any[]) => void) {
        listeners.set(event, [...listeners.get(event) ?? [], listener]);
      },
      end: async () => { calls.push('end'); },
    };
  }

  it("listens on one client and sends with pg_notify on the pool", async () => {
    const calls: unknown[] = [];
    const client = fakeClient(calls);
    const bus = pgBus({
      pool: { query: (text, values) => calls.push([text, values]) },
      listener: () => client,
      channel: 'shop_live',
    });
    const received: string[] = [];
    await bus.subscribe((message) => received.push(message));
    await bus.publish('hello');
    client.emit('notification', { channel: 'shop_live', payload: 'from another' });
    client.emit('notification', { channel: 'other', payload: 'not ours' });
    expect(calls).toEqual(['connect', 'LISTEN shop_live', ['SELECT pg_notify($1, $2)', ['shop_live', 'hello']]]);
    expect(received).toEqual(['from another']);
  });

  it('makes a new client and listens again when the connection drops', async () => {
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      const calls: unknown[] = [];
      const clients = [fakeClient(calls), fakeClient(calls)];
      let made = 0;
      const bus = pgBus({ pool: { query: () => {} }, listener: () => clients[made++]! });
      const received: string[] = [];
      await bus.subscribe((message) => received.push(message));
      clients[0]!.emit('error', new Error('connection reset'));
      expect(String(logged.mock.calls[0]?.[0])).toContain('Connecting again in 1 s');
      await new Promise((resolve) => setTimeout(resolve, 1200));
      expect(made).toBe(2);
      expect(calls).toEqual(['connect', 'LISTEN auwla_live', 'end', 'connect', 'LISTEN auwla_live']);
      clients[1]!.emit('notification', { channel: 'auwla_live', payload: 'after' });
      expect(received).toEqual(['after']);
    } finally {
      logged.mockRestore();
    }
  });

  it('closes without connecting again', async () => {
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      const calls: unknown[] = [];
      let made = 0;
      const client = fakeClient(calls);
      const bus = pgBus({ pool: { query: () => {} }, listener: () => { made++; return client; } });
      await bus.subscribe(() => {});
      await bus.close();
      // Ending the client emits 'end', as pg's does: that is not a dropped connection.
      client.emit('end');
      await new Promise((resolve) => setTimeout(resolve, 1200));
      expect(made).toBe(1);
      expect(calls).toEqual(['connect', 'LISTEN auwla_live', 'end']);
      expect(logged).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it('fails to subscribe when the first connection fails, so the app subscribes again later', async () => {
    const calls: unknown[] = [];
    const bus = pgBus({ pool: { query: () => {} }, listener: () => fakeClient(calls, { failConnect: true }) });
    await expect(Promise.resolve(bus.subscribe(() => {}))).rejects.toThrow('refused');
    expect(calls).toEqual(['connect', 'end']);
  });

  it("refuses a channel name LISTEN can't take as written", () => {
    for (const channel of ['Shop', 'shop-live', 'x; DROP TABLE notes', '9live', 'a'.repeat(64)]) {
      expect(() => pgBus({ pool: { query: () => {} }, listener: () => fakeClient([]), channel })).toThrow('lowercase letters, digits and underscores');
    }
  });
});

describe('subscribing again', () => {
  it('subscribes again after a bus that was down at start comes back', async () => {
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      const shared = memoryBus();
      let attempts = 0;
      const flaky: LiveBus = {
        publish: (message) => shared.publish(message),
        subscribe(receive) {
          attempts++;
          if (attempts === 1) throw new Error('bus down');
          return shared.subscribe(receive);
        },
      };
      const store = { count: 0, reads: 0 };
      const first = instance(store, shared);
      const second = instance(store, flaky);
      const reader = await liveReader(second);
      expect(await next(reader)).toBe(0);
      expect(String(logged.mock.calls[0]?.[0])).toContain('Trying again in 1 s');

      await new Promise((resolve) => setTimeout(resolve, 1200));
      expect(attempts).toBe(2);
      await add(first);
      expect(await next(reader)).toBe(1);
    } finally {
      logged.mockRestore();
    }
  });
});
