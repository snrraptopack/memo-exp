import { describe, expect, it, vi } from 'bun:test';
import { createDefine, serve } from '../src/index';
import { createServerFunctionRoutes, createServerRouter } from '../src/http-router';
import { liveHub, type LiveHub } from '../src/live';

const flush = async () => { for (let index = 0; index < 40; index++) await Promise.resolve(); };
const decode = (chunk: ReadableStreamReadResult<Uint8Array>) => new TextDecoder().decode(chunk.value);

describe('live heartbeat policy', () => {
  for (const multiplex of [false, true]) {
    it.each([undefined, 30_000])(`uses an idle timer without polling or per-subscription pings (multiplex=${multiplex}, interval=%s)`, async configured => {
      vi.useFakeTimers();
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      let hub: LiveHub | undefined;
      let calls = 0, value = 0;
      try {
        // Generated routes can be loaded from a different server module copy.
        const makeRoutes = configured === undefined ? createServerFunctionRoutes
          : (await import('../src/http-router.ts?heartbeat-route-copy')).createServerFunctionRoutes;
        // The timers counted below are the live stream's; the request limit has one of its own.
        const app = serve({ define: createDefine(), liveHeartbeatInterval: configured, requestTimeout: 0 });
        (app as unknown as { installServerFunctions: (routes: ReturnType<typeof createServerFunctionRoutes>) => void })
          .installServerFunctions(makeRoutes([{
            id: 'heartbeat', path: '/_fn/heartbeat', method: 'GET', parameters: [], live: () => ['heartbeat'],
            handler({ services }) { hub = liveHub(services); calls++; return value; },
          }]));
        const response = await app.fetch(multiplex
          ? new Request('https://app.test/_aw/live', {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1' },
            body: JSON.stringify({ version: 1, revision: 1, unsubscribe: [],
              subscribe: ['one', 'two'].map(id => ({ id, url: '/_fn/heartbeat', page: false })) }),
          })
          : new Request('https://app.test/_fn/heartbeat', { headers: { 'x-aw-stream': 'live' } }));
        reader = response.body!.getReader();
        const subscriptions = multiplex ? 2 : 1;
        if (multiplex) expect(decode(await reader.read())).toStartWith('event: session');
        for (let index = 0; index < subscriptions; index++) expect(decode(await reader.read())).toStartWith('event: value');
        await flush();
        expect(calls).toBe(subscriptions);
        expect(vi.getTimerCount()).toBe(1);

        const interval = configured ?? 15_000;
        let received = false;
        const firstHeartbeat = reader.read().then(chunk => { received = true; return decode(chunk); });
        vi.advanceTimersByTime(interval - 1); await flush();
        expect(received).toBe(false);
        vi.advanceTimersByTime(1); await flush();
        expect(await firstHeartbeat).toBe(': heartbeat\n\n');
        expect(calls).toBe(subscriptions);

        // Real data interrupts the idle wait and starts a full new interval.
        vi.advanceTimersByTime(interval - 1); await flush();
        value = 1; hub!.invalidate(['heartbeat']);
        for (let index = 0; index < subscriptions; index++) expect(decode(await reader.read())).toContain('"value":1');
        await flush();
        received = false;
        const nextHeartbeat = reader.read().then(chunk => { received = true; return decode(chunk); });
        vi.advanceTimersByTime(interval - 1); await flush();
        expect(received).toBe(false);
        vi.advanceTimersByTime(1); await flush();
        expect(await nextHeartbeat).toBe(': heartbeat\n\n');
        // Equal readers share the read after the change.
        expect(calls).toBe(subscriptions + 1);
        expect(vi.getTimerCount()).toBe(1);
      } finally {
        try {
          await reader?.cancel(); await flush();
          expect(vi.getTimerCount()).toBe(0);
        } finally { vi.useRealTimers(); }
      }
    });
  }

  it.each([false, true])('tells the browser how long the stream may stay quiet (multiplex=%s)', async (multiplex) => {
    const router = createServerRouter({ liveHeartbeatInterval: 20_000, routes: createServerFunctionRoutes([{
      id: 'quiet', path: '/_fn/quiet', method: 'GET', parameters: [], live: () => ['quiet'], handler: () => 1,
    }]) });
    const response = await router.fetch(multiplex
      ? new Request('https://app.test/_aw/live', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1' },
        body: JSON.stringify({ version: 1, revision: 1, unsubscribe: [], subscribe: [{ id: 'one', url: '/_fn/quiet', page: false }] }),
      })
      : new Request('https://app.test/_fn/quiet', { headers: { 'x-aw-stream': 'live' } }));
    expect(response.headers.get('x-aw-heartbeat')).toBe('20000');
    await response.body?.cancel();
  });

  // Bun cuts a connection that is quiet for its idle timeout, 10 seconds unless the default export says otherwise.
  it.each([undefined, 1_000, 30_000, 99_000, 100_000, 3_600_000])('leaves Bun no time to cut a live connection between heartbeats: %s', interval => {
    const app = serve({ define: createDefine(), liveHeartbeatInterval: interval });
    const seconds = (interval ?? 15_000) / 1000;
    expect(app.idleTimeout === 0 || app.idleTimeout > seconds).toBe(true);
    expect(app.idleTimeout).toBeLessThanOrEqual(255);
  });

  it('keeps the idle timeout an application sets for itself', () => {
    expect(Object.assign(serve({ define: createDefine() }), { idleTimeout: 30 }).idleTimeout).toBe(30);
  });

  it.each([0, -1, 1.5, NaN, Infinity, 2_147_483_648])('rejects invalid intervals at configuration time: %s', value => {
    expect(() => serve({ define: createDefine(), liveHeartbeatInterval: value })).toThrow('liveHeartbeatInterval');
    expect(() => createServerRouter({ routes: [], liveHeartbeatInterval: value })).toThrow('liveHeartbeatInterval');
  });
});
