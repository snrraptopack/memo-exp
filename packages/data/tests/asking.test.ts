/** Whoever asks for the same thing again gets the request it has already, whichever data runtime makes it. */
import { describe, expect, it } from 'bun:test';
import type { FetchStub } from '../../../test-support/helpers';
import { createDataRuntime } from '../src';
import { askingFor } from '../src/asking';
import { createServerDataRuntime } from '../src/client';
import { disposeFetchResource } from '../src/resource';
import type { DataRuntime, DataRuntimeOptions, FetchResource } from '../src/types';

const kinds: [string, (options: DataRuntimeOptions) => DataRuntime][] = [
  ['a browser', createDataRuntime],
  ['a server\'s request', createServerDataRuntime],
];

describe.each(kinds)('the data runtime of %s', (_name, create) => {
  const promise = Promise.resolve('Ama');
  const asks: [string, (data: DataRuntime) => FetchResource<unknown>][] = [
    ['an address', (data) => data.$fetch('/user')],
    ['a promise', (data) => data.$read(promise)],
  ];

  function runtime(): DataRuntime {
    return create({ fetch: (async () => Response.json('Ama')) as unknown as FetchStub, baseURL: 'http://localhost/' });
  }

  it.each(asks)('gives who asks for %s again the request it has', (_what, ask) => {
    const data = runtime();
    const [ama, kofi] = [{}, {}];
    const first = askingFor(ama, () => ask(data));

    expect(askingFor(ama, () => ask(data))).toBe(first);
    expect(askingFor(kofi, () => ask(data))).not.toBe(first);
    // Nobody keeps what no one asked for.
    expect(ask(data)).not.toBe(ask(data));
    data.clear();
  });

  it.each(asks)('makes another one for %s once the one it had is over', (_what, ask) => {
    const data = runtime();
    const ama = {};
    const first = askingFor(ama, () => ask(data));

    disposeFetchResource(first);

    expect(askingFor(ama, () => ask(data))).not.toBe(first);
    data.clear();
  });
});
