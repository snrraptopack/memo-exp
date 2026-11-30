/**
 * Live reads against one app run as two instances behind a load balancer that alternates requests,
 * with nothing to keep a browser on one (FINALIZE L7, L8). The instances share a bus. A session
 * control that reaches the instance without the session moves the reads to streams of their own,
 * once, and every change reaches every read, wherever it was made.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { createDataRuntime, runWithDataRuntime } from '../src/index';
import { createStreamingSource } from '../src/streaming';
import { disposeFetchResource } from '../src/resource';
import type { FetchResource } from '../src/types';
import { createDefine, memoryBus, serve } from '../../server/src/index';
import { createServerFunctionRoutes } from '../../server/src/http-router';
import { waitFor } from '../../../test-support/helpers';

const runtimes: ReturnType<typeof createDataRuntime>[] = [];
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) runtime.clear();
  await Promise.resolve();
});

function instance(store: { count: number }, bus: ReturnType<typeof memoryBus>) {
  const app = serve({ define: createDefine(), bus });
  (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
    { id: 'value', method: 'GET', path: '/_fn/value', parameters: [{ name: 'id', optional: false, queryKind: 'string' }],
      live: () => ['value'], handler: (_context: unknown, id: unknown) => ({ id, count: store.count }) },
    { id: 'add', method: 'POST', path: '/_fn/add', parameters: [], updates: () => ['value'],
      handler: () => ++store.count },
  ]));
  return app;
}

describe('live reads on two instances behind a balancer', () => {
  it('moves the reads to their own streams once, and every change reaches every read', async () => {
    const store = { count: 0 };
    const bus = memoryBus();
    const instances = [instance(store, bus), instance(store, bus)];
    const requests: { instance: number; path: string; shared: boolean }[] = [];
    let turn = 0;
    // Each request goes to the next instance, as a balancer with no affinity may send it.
    const balancer = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const index = turn++ % instances.length;
      requests.push({ instance: index, path: new URL(request.url).pathname, shared: request.headers.get('x-aw-multiplex') === '1' });
      return instances[index]!.fetch(request);
    };
    const runtime = createDataRuntime({ baseURL: 'https://app.test', fetch: balancer });
    runtimes.push(runtime);
    const source = (id: string) => runWithDataRuntime(runtime, () => createStreamingSource<{ id: string; count: number }>('/_fn/value', { query: { id } }, 'live')) as unknown as FetchResource<{ id: string; count: number }>;

    const one = source('one');
    await runtime.settle();
    expect(one.data).toEqual({ id: 'one', count: 0 });

    // The second read's control reaches the other instance, which doesn't hold the session.
    const two = source('two');
    await waitFor(() => expect(two.data).toEqual({ id: 'two', count: 0 }));
    const third = source('three');
    await waitFor(() => expect(third.data).toEqual({ id: 'three', count: 0 }));

    // Two requests on the shared endpoint: the session, and the control refused elsewhere. No loop.
    expect(requests.filter((request) => request.shared)).toHaveLength(2);

    // A change made on either instance reaches all three reads, whichever instance holds each.
    for (const expected of [1, 2]) {
      await instances[expected % 2]!.fetch(new Request('https://app.test/_fn/add', { method: 'POST', headers: { origin: 'https://app.test' } }));
      await waitFor(() => {
        expect(one.data?.count).toBe(expected);
        expect(two.data?.count).toBe(expected);
        expect(third.data?.count).toBe(expected);
      });
    }
    for (const resource of [one, two, third]) disposeFetchResource(resource);
  });
});
