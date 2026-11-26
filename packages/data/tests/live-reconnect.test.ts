/** When a live connection comes back (`live-reconnect.ts`), and the transports that use it. */
import { afterEach, describe, expect, it } from 'bun:test';
import { createDataRuntime, runWithDataRuntime } from '../src/index';
import { createStreamingSource } from '../src/streaming';
import { disposeFetchResource } from '../src/resource';
import { reconnectDelay, retryField, waitToReconnect } from '../src/live-reconnect';
import type { FetchResource } from '../src/types';
import { stubGlobal, unstubAllGlobals, waitFor } from '../../../test-support/helpers';

const runtimes: ReturnType<typeof createDataRuntime>[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.clear();
  unstubAllGlobals();
});

describe('the wait before reconnecting', () => {
  it('doubles from 1 s to 30 s, and waits a random part of it', () => {
    const samples = (failures: number) => Array.from({ length: 200 }, () => reconnectDelay(failures));
    for (const [failures, longest] of [[0, 1000], [1, 2000], [4, 16_000], [5, 30_000], [40, 30_000]] as const) {
      const waits = samples(failures);
      expect(Math.min(...waits)).toBeGreaterThanOrEqual(longest / 2);
      expect(Math.max(...waits)).toBeLessThanOrEqual(longest);
      // Tabs that dropped together don't come back together.
      expect(new Set(waits).size).toBeGreaterThan(150);
    }
  });

  it("is never less than the server's retry", () => {
    expect(reconnectDelay(0, 10_000)).toBe(10_000);
    expect(reconnectDelay(5, 10_000)).toBeGreaterThanOrEqual(15_000);
    expect(retryField('retry: 2500')).toBe(2500);
    expect(retryField('retry:99999999')).toBe(3_600_000);
    for (const line of ['retry: soon', 'retry: -1', 'retry: 1.5', 'data: 1', ': heartbeat']) expect(retryField(line)).toBeUndefined();
  });

  it('ends at once when the browser is back online or the tab is shown again', async () => {
    const page = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
    stubGlobal('document', page);
    const lifetime = new AbortController();

    const online = waitToReconnect(60_000, lifetime.signal);
    globalThis.dispatchEvent(new Event('online'));
    await online;

    const shown = waitToReconnect(60_000, lifetime.signal);
    // Hidden again is not shown.
    page.dispatchEvent(new Event('visibilitychange'));
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    await shown;

    const aborted = waitToReconnect(60_000, lifetime.signal);
    lifetime.abort(new Error('gone'));
    expect(await aborted.then(() => 'waited', (error: Error) => error.message)).toBe('gone');
  });
});

describe('a connection that goes quiet without closing', () => {
  // The network lost it: no bytes and no close, like a laptop's after sleep.
  function quietServer(shared: boolean) {
    const opened: { url: string; heartbeat: string }[] = [];
    const runtime = createDataRuntime({ baseURL: 'https://app.test', fetch: async (input, init) => {
      const url = String(input);
      if (url.endsWith('/_memoized/live') && !shared) return new Response(null, { status: 404 });
      const body = url.endsWith('/_memoized/live') ? JSON.parse(String(init?.body)) : undefined;
      if (body?.session) return new Response(null, { status: 204 });
      opened.push({ url, heartbeat: '30' });
      const count = opened.length;
      const lines = body === undefined
        ? `event: value\ndata: ${JSON.stringify({ value: { count }, stamp: { epoch: 'e', key: '["q"]', revision: count } })}\n\n`
        : `event: session\ndata: ${JSON.stringify({ version: 1, session: 's' + count })}\n\n`
          + `event: value\ndata: ${JSON.stringify({ sub: body.subscribe[0].id, value: { count }, seq: 1, stamp: { epoch: 'e', key: '["q"]', revision: count } })}\n\n`;
      return new Response(new ReadableStream<Uint8Array>({ start(controller) {
        controller.enqueue(new TextEncoder().encode(lines));
      } }), { headers: { 'content-type': 'text/event-stream', 'x-mmd-heartbeat': '30', ...(body === undefined ? {} : { 'x-mmd-multiplex': '1' }) } });
    } });
    runtimes.push(runtime);
    const read = runWithDataRuntime(runtime, () => createStreamingSource<{ count: number }>('/_fn/q', {}, 'live')) as unknown as FetchResource<{ count: number }>;
    return { read, opened };
  }

  it.each([true, false])('is closed after three heartbeats and opened again (shared stream: %s)', async (shared) => {
    const { read, opened } = quietServer(shared);
    await waitFor(() => expect(read.data?.count).toBe(1));
    // 90 ms of silence, then the usual wait of up to 1 s.
    await waitFor(() => expect(read.data?.count).toBe(2), 3_000);
    expect(opened.length).toBe(2);
    disposeFetchResource(read);
  });
});
