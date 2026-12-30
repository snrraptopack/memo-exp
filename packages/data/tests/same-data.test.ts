/** Readers of an answer's data run again when that data changed, and not for all else that is told of the request. */
import { describe, expect, it } from 'bun:test';
import { createComputation } from '@auwla/runtime';
import { waitFor, type FetchStub } from '../../../test-support/helpers';
import { $fetch, $track, createDataRuntime, runWithDataRuntime, type ResolvedValue } from '../src';
import { enableSyncFetchTransport } from '../src/plugins';
import { createFetchResource, FetchStore, type StreamDelivery } from '../src/resource';
import { keepEqual } from '../src/same-data';
import { notifyResolvedValueMutation, readResolvedValue } from '../src/transparent';

// The stream of `liveChat` opens as it is asked for, with no part of the package to load first.
enableSyncFetchTransport();

interface Chat {
  title: string;
  messages: { id: number; text: string }[];
}

const chat = (): Chat => ({ title: 'Ama', messages: [{ id: 1, text: 'Hi' }, { id: 2, text: 'Hello' }] });

/** How often a reader of `value`'s data was told to run again. */
function reader<T>(value: ResolvedValue<T>): { readonly runs: number } {
  const state = { runs: 0 };
  const computation = createComputation(() => {
    state.runs++;
    read();
  });
  const read = (): void => {
    computation.begin();
    readResolvedValue(value);
    computation.end();
  };

  read();
  return state;
}

/** A live read whose stream the test plays the server of. */
function liveChat(): { value: ResolvedValue<Chat>; server: StreamDelivery } {
  let server: StreamDelivery | undefined;
  const environment = {
    stream: (_descriptor: unknown, _signal: AbortSignal, delivery: StreamDelivery) => {
      server = delivery;
      return new Promise<unknown>(() => {});
    },
    fetch: () => () => Promise.reject(new Error('not used')),
    baseURL: 'http://localhost/',
  } as unknown as ConstructorParameters<typeof FetchStore>[0];
  const store = new FetchStore(environment);
  const value = createFetchResource<Chat>(store, environment, '/chat', { stream: 'live' } as never);

  return { value: value as unknown as ResolvedValue<Chat>, server: server! };
}

describe('readers of the data', () => {
  it('do not run again as a live connection opens again and says nothing new', () => {
    const { value, server } = liveChat();

    server.value(chat());
    server.state(true);
    const page = reader(value);

    server.state(true);
    server.state(true);
    expect(page.runs).toBe(0);

    server.state(false);
    server.state(true);
    expect(page.runs).toBe(0);
  });

  it('do not run again for an answer equal to the one they have, and keep its objects', () => {
    const { value, server } = liveChat();

    server.value(chat());
    const page = reader(value);
    const before = readResolvedValue(value);

    server.value(chat());
    expect(page.runs).toBe(0);
    expect(readResolvedValue(value)).toBe(before);

    server.value({ ...chat(), title: 'Ama M.' });
    expect(page.runs).toBe(1);
    expect(readResolvedValue(value).title).toBe('Ama M.');
  });

  it('do run again as the app edits the data in place', () => {
    const { value, server } = liveChat();

    server.value(chat());
    server.state(true);
    const page = reader(value);

    readResolvedValue(value).messages.push({ id: 3, text: 'New' });
    notifyResolvedValueMutation(value);
    expect(page.runs).toBe(1);

    // And as the server then says the message is not there: its answer is the first one, and differs from the edited data.
    server.value(chat());
    expect(page.runs).toBe(2);
    expect(readResolvedValue(value).messages).toHaveLength(2);
  });

  it('do run again as a stream hands over the same object once more, which it may have changed', () => {
    const { value, server } = liveChat();
    const growing = chat();

    server.value(growing);
    const page = reader(value);

    growing.messages.push({ id: 3, text: 'New' });
    server.value(growing);
    expect(page.runs).toBe(1);
  });

  it('do not run again as a refresh gives the same, with `$fetch` and with `$read`', async () => {
    let title = 'Ama';
    const answer = () => ({ ...chat(), title });
    const fetcher = (async () => new Response(JSON.stringify(answer()), { headers: { 'content-type': 'application/json' } })) as FetchStub;
    const runtime = createDataRuntime({ fetch: fetcher, baseURL: 'http://localhost/' });

    const load = () => Promise.resolve(answer());

    const starts: readonly (() => unknown)[] = [() => $fetch<Chat>('/chat'), () => runtime.$read(load(), load)];

    for (const start of starts) {
      title = 'Ama';
      const value = runWithDataRuntime(runtime, start) as unknown as ResolvedValue<Chat>;
      const tracked = $track(value);

      await waitFor(() => expect(tracked.pending).toBe(false));
      const page = reader(value);
      const before = readResolvedValue(value);

      await tracked.refresh();
      expect(page.runs).toBe(0);
      expect(readResolvedValue(value)).toBe(before);

      title = 'Kofi';
      await tracked.refresh();
      expect(page.runs).toBe(1);
      expect(readResolvedValue(value).title).toBe('Kofi');
    }
  });

  it('do not run again as a refresh gives the same text, number or nothing', async () => {
    for (const answer of [1, 'word', null, true]) {
      const { value, page, refresh } = await loaded<unknown>(() => answer);

      await refresh();
      expect(page.runs).toBe(0);
      expect(readResolvedValue(value)).toBe(answer);
    }
  });

  it('get an answer whose getter throws, which is never called', async () => {
    let called = 0;
    const answers = () => ({
      get value(): number {
        called++;
        throw new Error('unexpected read');
      },
    });
    const { value, page, refresh, tracked } = await loaded(answers);
    const before = readResolvedValue(value);

    await refresh();
    expect(tracked.refreshing).toBe(false);
    expect(tracked.error).toBe(null);
    expect(readResolvedValue(value)).not.toBe(before);
    expect(page.runs).toBe(1);
    expect(called).toBe(0);
  });
});

/** A `$read` that has its first answer, with a reader of it. */
async function loaded<T>(answer: () => T) {
  const load = () => Promise.resolve(answer());
  const runtime = createDataRuntime({ baseURL: 'http://localhost/' });
  const value = runWithDataRuntime(runtime, () => runtime.$read(load(), load)) as unknown as ResolvedValue<T>;
  const tracked = $track(value);

  await waitFor(() => expect(tracked.pending).toBe(false));
  return { value, tracked, page: reader(value), refresh: () => tracked.refresh() };
}

describe('keepEqual', () => {
  const kept = (current: unknown, next: unknown) => keepEqual(current, next) === current;

  it('keeps what is equal in all it holds', () => {
    expect(kept({ a: [1, { b: null }], c: undefined }, { a: [1, { b: null }], c: undefined })).toBe(true);
    expect(kept(new Date(5), new Date(5))).toBe(true);
    expect(kept(new Map([['a', { n: 1 }]]), new Map([['a', { n: 1 }]]))).toBe(true);
    expect(kept(new Set([1, 2]), new Set([1, 2]))).toBe(true);
    expect(kept({ n: NaN }, { n: NaN })).toBe(true);
  });

  it('takes what differs, in a value, in the order of the keys or in the kind of object', () => {
    expect(kept({ a: 1 }, { a: 2 })).toBe(false);
    expect(kept({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(kept({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
    expect(kept([1, 2], [1, 2, 3])).toBe(false);
    expect(kept([], {})).toBe(false);
    expect(kept({ at: new Date(5) }, { at: new Date(6) })).toBe(false);
    expect(kept(new Map([['a', 1], ['b', 2]]), new Map([['b', 2], ['a', 1]]))).toBe(false);
    expect(kept({ zero: 0 }, { zero: -0 })).toBe(false);
  });

  it('takes what differs in what a loop over it does not show', () => {
    const mark = Symbol('mark');
    expect(kept([undefined], new Array(1))).toBe(false);
    expect(kept({ [mark]: 1 }, { [mark]: 2 })).toBe(false);
    expect(kept({ [mark]: 1 }, {})).toBe(false);
    expect(kept(Object.assign([1], { total: 1 }), Object.assign([1], { total: 2 }))).toBe(false);
    expect(kept(Object.defineProperty({}, 'id', { value: 1 }), { id: 1 })).toBe(false);
  });

  it('takes what it cannot look into without running its code', () => {
    let ran = 0;
    const lazy = () => ({ get value() { ran++; return 1; } });
    const shy = () => new Proxy({}, { ownKeys() { throw new Error('no'); } });
    expect(kept(lazy(), lazy())).toBe(false);
    expect(kept({ inner: lazy() }, { inner: lazy() })).toBe(false);
    expect(ran).toBe(0);
    expect(kept(shy(), shy())).toBe(false);
  });

  it('takes an object it cannot look into', () => {
    class Money {
      constructor(readonly amount: number) {}
    }
    expect(kept(new Money(1), new Money(1))).toBe(false);
    expect(kept({ bytes: new Uint8Array([1]) }, { bytes: new Uint8Array([1]) })).toBe(false);
  });

  it('takes data in which other objects are one and the same, and ends for data that holds itself', () => {
    const one = { n: 1 };
    expect(kept([one, one], [{ n: 1 }, { n: 1 }])).toBe(false);
    expect(kept([{ n: 1 }, { n: 1 }], [one, one])).toBe(false);
    // Also where both sides hold it, or hold what it is in.
    expect(kept([one, one], [one, { n: 1 }])).toBe(false);
    const holder = { one };
    expect(kept([holder, one], [holder, { n: 1 }])).toBe(false);
    expect(kept([holder, one], [holder, one])).toBe(true);

    const ring = (): unknown[] => {
      const list: unknown[] = [];
      list.push(list);
      return list;
    };
    expect(kept(ring(), ring())).toBe(true);
  });
});
