import { describe, expect, it } from 'bun:test';
import { $track, createDataRuntime, runWithDataRuntime, type FetchResource } from '@auwla/data';
import { createStreamingSource } from '@auwla/data/internal';
import { createDefine, memoryBus, pgBus, redisBus, serve } from '../src';
import {
  cloudflareBus,
  cloudflareLiveHost,
  forwardLiveRequest,
  isLiveRequest,
  liveHostName,
  resolveLiveShards,
} from '../src/live-cloudflare';
import { attachBunSockets } from '../src/websocket/ws-bun';
import { socketHost } from '../src/websocket/host';
import { cloudflareSocketHostName, forwardCloudflareSocket } from '../src/websocket/ws-cloudflare';
import { createServerFunctionRoutes } from '../src/http-router';
import type { LiveBus } from '../src/live-bus';

function makeApp(options: {
  bus?: LiveBus;
  partition?: (request: Request) => string | undefined;
  shards?: number;
  initialCount?: number;
} = {}) {
  const define = createDefine();
  let count = options.initialCount ?? 1;
  let calls = 0;

  const app = serve({
    define,
    ...(options.bus === undefined ? {} : { bus: options.bus }),
    ...(options.partition !== undefined || options.shards !== undefined
      ? {
        live: {
          ...(options.partition === undefined ? {} : { partition: options.partition }),
          ...(options.shards === undefined ? {} : { shards: options.shards }),
        },
      }
      : {}),
  });

  (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
    {
      id: 'getCount',
      path: '/_fn/count',
      method: 'GET',
      parameters: [],
      live: () => ['count'],
      handler() {
        calls++;
        return { count };
      },
    },
    {
      id: 'getDouble',
      path: '/_fn/double',
      method: 'GET',
      parameters: [],
      live: () => ['count'],
      handler() {
        return { double: count * 2 };
      },
    },
    {
      id: 'bump',
      path: '/_fn/bump',
      method: 'POST',
      parameters: [],
      updates: () => ['count'],
      handler() {
        count++;
        return { count };
      },
    },
  ]));

  return {
    define,
    app,
    getCount: () => count,
    setCount: (n: number) => { count = n; },
    getCalls: () => calls,
  };
}

async function readEvent(reader: ReadableStreamDefaultReader<Uint8Array>, expectedEvent: string | readonly string[], timeoutMs = 2000): Promise<Record<string, unknown>> {
  const accepted = Array.isArray(expectedEvent) ? expectedEvent : [expectedEvent];
  const decoder = new TextDecoder();
  let buffer = '';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const remaining = Math.max(10, deadline - Date.now());
    const next = await Promise.race([
      reader.read(),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), remaining)),
    ]);
    if (next === 'timeout') throw new Error(`Timed out waiting for event '${accepted.join('|')}'`);
    if (next.done) throw new Error(`Stream closed before event '${accepted.join('|')}'`);
    buffer += decoder.decode(next.value, { stream: true });
    let split = buffer.indexOf('\n\n');
    while (split !== -1) {
      const block = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      let event = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (accepted.includes(event)) {
        return JSON.parse(data) as Record<string, unknown>;
      }
      split = buffer.indexOf('\n\n');
    }
  }
  throw new Error(`Timed out waiting for event '${accepted.join('|')}'`);
}

describe('partitioned live bus (cross-runtime)', () => {
  it('isolates two tenants with identical live keys on the same single process', async () => {
    const partition = (request: Request) => request.headers.get('x-tenant') ?? undefined;
    const single = makeApp({ partition, initialCount: 1 });

    const abortAcme = new AbortController();
    const abortGlobex = new AbortController();

    const resAcme = await single.app.fetch(new Request('http://app.test/_aw/live', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1', 'x-tenant': 'acme' },
      body: JSON.stringify({ version: 1, revision: 1, subscribe: [{ id: 's1', url: '/_fn/count', page: false }], unsubscribe: [] }),
      signal: abortAcme.signal,
    }));
    const resGlobex = await single.app.fetch(new Request('http://app.test/_aw/live', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1', 'x-tenant': 'globex' },
      body: JSON.stringify({ version: 1, revision: 1, subscribe: [{ id: 's1', url: '/_fn/count', page: false }], unsubscribe: [] }),
      signal: abortGlobex.signal,
    }));

    const readerAcme = resAcme.body!.getReader();
    const readerGlobex = resGlobex.body!.getReader();
    await readEvent(readerAcme, 'value');
    await readEvent(readerGlobex, 'value');
    expect(single.getCalls()).toBe(2);

    // Mutation in 'acme' on this same process invalidates ONLY 'acme' (+1 call, not +2).
    const bumpRes = await single.app.fetch(new Request('http://app.test/_fn/bump', {
      method: 'POST',
      headers: { origin: 'http://app.test', 'x-tenant': 'acme' },
    }));
    expect(bumpRes.status).toBe(200);
    await readEvent(readerAcme, ['value', 'patch']);
    await new Promise((r) => setTimeout(r, 40));
    expect(single.getCalls()).toBe(3);

    // Explicit define.invalidate with partition invalidates ONLY 'globex' (+1 call).
    single.setCount(50);
    single.define.invalidate(['count'], { partition: 'globex' });
    await readEvent(readerGlobex, ['value', 'patch']);
    await new Promise((r) => setTimeout(r, 40));
    expect(single.getCalls()).toBe(4);

    // Global define.invalidate (no partition) notifies BOTH tenants (+2 calls).
    single.setCount(99);
    single.define.invalidate(['count']);
    await readEvent(readerAcme, ['value', 'patch']);
    await readEvent(readerGlobex, ['value', 'patch']);
    expect(single.getCalls()).toBe(6);

    abortAcme.abort();
    abortGlobex.abort();
    await readerAcme.cancel().catch(() => {});
    await readerGlobex.cancel().catch(() => {});
  });

  it('routes partitioned invalidations only to instances with active readers in that partition', async () => {
    const bus = memoryBus();
    const partition = (request: Request) => request.headers.get('x-tenant') ?? undefined;
    const replicaA = makeApp({ bus, partition, initialCount: 1 });
    const replicaB = makeApp({ bus, partition, initialCount: 10 });
    const replicaWriter = makeApp({ bus, partition, initialCount: 100 });

    const abortA = new AbortController();
    const abortB = new AbortController();

    const resA = await replicaA.app.fetch(new Request('http://app.test/_aw/live', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1', 'x-tenant': 'acme' },
      body: JSON.stringify({ version: 1, revision: 1, subscribe: [{ id: 's1', url: '/_fn/count', page: false }], unsubscribe: [] }),
      signal: abortA.signal,
    }));
    const resB = await replicaB.app.fetch(new Request('http://app.test/_aw/live', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1', 'x-tenant': 'globex' },
      body: JSON.stringify({ version: 1, revision: 1, subscribe: [{ id: 's1', url: '/_fn/count', page: false }], unsubscribe: [] }),
      signal: abortB.signal,
    }));

    const readerA = resA.body!.getReader();
    const readerB = resB.body!.getReader();
    await readEvent(readerA, 'value');
    await readEvent(readerB, 'value');
    expect(replicaA.getCalls()).toBe(1);
    expect(replicaB.getCalls()).toBe(1);

    // Mutation in tenant 'acme' on replicaWriter invalidates only replicaA, not replicaB.
    replicaA.setCount(2);
    replicaB.setCount(20);
    const bumpRes = await replicaWriter.app.fetch(new Request('http://app.test/_fn/bump', {
      method: 'POST',
      headers: { origin: 'http://app.test', 'x-tenant': 'acme' },
    }));
    expect(bumpRes.status).toBe(200);

    const updatedA = await readEvent(readerA, ['value', 'patch']);
    expect(updatedA.sub).toBe('s1');
    await new Promise((r) => setTimeout(r, 40));
    expect(replicaA.getCalls()).toBe(2);
    expect(replicaB.getCalls()).toBe(1);

    // Explicit define.invalidate with partition targets only 'globex'.
    replicaWriter.define.invalidate(['count'], { partition: 'globex' });
    const updatedB = await readEvent(readerB, ['value', 'patch']);
    expect(updatedB.sub).toBe('s1');
    expect(replicaB.getCalls()).toBe(2);
    expect(replicaA.getCalls()).toBe(2);

    // Global define.invalidate (no partition) reaches both replicas.
    replicaA.setCount(3);
    replicaB.setCount(30);
    replicaWriter.define.invalidate(['count']);
    await readEvent(readerA, ['value', 'patch']);
    await readEvent(readerB, ['value', 'patch']);
    expect(replicaA.getCalls()).toBe(3);
    expect(replicaB.getCalls()).toBe(3);

    abortA.abort();
    abortB.abort();
    await readerA.cancel().catch(() => {});
    await readerB.cancel().catch(() => {});
  });

  it('uses per-partition channels in redisBus and unsubscribes on release', async () => {
    const published: Array<{ channel: string; message: string }> = [];
    const subscriptions = new Map<string, Set<(msg: string, ch: string) => void>>();

    const bus = redisBus({
      channel: 'app:live',
      publisher: {
        publish(channel, message) {
          published.push({ channel, message });
          for (const fn of subscriptions.get(channel) ?? []) fn(message, channel);
        },
        subscribe() {},
      },
      subscriber: {
        publish() {},
        subscribe(channel, listener) {
          let set = subscriptions.get(channel);
          if (!set) { set = new Set(); subscriptions.set(channel, set); }
          set.add(listener);
        },
        unsubscribe(channel, listener) {
          const set = subscriptions.get(channel);
          if (!set) return;
          if (listener) set.delete(listener);
          else set.clear();
          if (set.size === 0) subscriptions.delete(channel);
        },
      },
    });

    const received: string[] = [];
    const stop = await bus.subscribePartition!('org:acme', (msg) => received.push(msg)) as () => void;
    expect(subscriptions.has('app:live:org:acme')).toBe(true);

    bus.publish('hello-acme', 'org:acme');
    bus.publish('hello-other', 'org:other');
    expect(published.map((p) => p.channel)).toEqual(['app:live:org:acme', 'app:live:org:other']);
    expect(received).toEqual(['hello-acme']);

    stop();
    expect(subscriptions.has('app:live:org:acme')).toBe(false);
  });

  it('supports per-partition LISTEN/UNLISTEN on pgBus over one listener client', async () => {
    const queries: string[] = [];
    const notified: Array<{ channel: string; payload: string }> = [];
    let onNotification: ((n: { channel: string; payload: string }) => void) | undefined;

    const bus = pgBus({
      channel: 'auwla_live',
      pool: {
        query(_sql, values) {
          const [channel, payload] = values as [string, string];
          notified.push({ channel, payload });
          onNotification?.({ channel, payload });
        },
      },
      listener: () => ({
        async connect() {},
        async query(sql) { queries.push(sql); },
        on(event, listener) {
          if (event === 'notification') onNotification = listener;
        },
        async end() {},
      }),
    });

    const globalMsgs: string[] = [];
    const tenantMsgs: string[] = [];
    await bus.subscribe((m) => globalMsgs.push(m));
    const stop = await bus.subscribePartition!('tenant_42', (m) => tenantMsgs.push(m)) as () => Promise<void>;

    expect(queries).toContain('LISTEN auwla_live');
    expect(queries).toContain('LISTEN auwla_live_tenant_42');

    bus.publish('p1', 'tenant_42');
    bus.publish('g1');
    expect(tenantMsgs).toEqual(['p1']);
    expect(globalMsgs).toEqual(['g1']);

    await stop();
    expect(queries).toContain('UNLISTEN auwla_live_tenant_42');
    await bus.close();
  });
});

describe('Cloudflare live sharding, partitioning, and hibernatable WebSockets', () => {
  it('shards sessions across N Durable Objects, routes SSE controls by x-aw-session, and fans out publish()', async () => {
    expect(resolveLiveShards(undefined)).toBe(1);
    expect(liveHostName(undefined, 0, 1)).toBe('application');
    expect(liveHostName(undefined, 2, 4)).toBe('application:2');
    expect(liveHostName('acme', 0, 1)).toBe('p:acme');
    expect(liveHostName('acme', 1, 4)).toBe('p:acme:1');

    const fetchedHosts: string[] = [];
    const publishedHosts: string[] = [];
    const shardApps = new Map<string, ReturnType<typeof makeApp>>();

    const env = {
      AUWLA_LIVE: {
        getByName(name: string) {
          return {
            async fetch(request: Request) {
              fetchedHosts.push(name);
              let entry = shardApps.get(name);
              if (!entry) {
                entry = makeApp();
                shardApps.set(name, entry);
              }
              return entry.app.fetch(request);
            },
            async publish(_message: string) {
              publishedHosts.push(name);
            },
          };
        },
      },
    };

    const opts = { shards: 4 };
    const abort = new AbortController();
    const open = await forwardLiveRequest(
      new Request('https://app.test/_aw/live', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1' },
        body: JSON.stringify({ version: 1, revision: 1, subscribe: [{ id: 'q1', url: '/_fn/count', page: false }], unsubscribe: [] }),
        signal: abort.signal,
      }),
      env,
      'AUWLA_LIVE',
      opts,
    )!;
    expect(open.status).toBe(200);
    const assignedHost = fetchedHosts[0]!;
    expect(assignedHost).toMatch(/^application:[0-3]$/);

    const reader = open.body!.getReader();
    const sessionFrame = await readEvent(reader, 'session');
    const sessionId = sessionFrame.session as string;
    expect(sessionId).toMatch(/^aw[0-3]-/);

    // Follow-up control request routes to the exact same shard via x-aw-session without touching body.
    const controlRes = await forwardLiveRequest(
      new Request('https://app.test/_aw/live', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1', 'x-aw-session': sessionId },
        body: JSON.stringify({ version: 1, session: sessionId, revision: 2, subscribe: [{ id: 'q2', url: '/_fn/double', page: false }], unsubscribe: [] }),
      }),
      env,
      'AUWLA_LIVE',
      opts,
    )!;
    expect(controlRes.status).toBe(204);
    expect(fetchedHosts[1]).toBe(assignedHost);

    // cloudflareBus fans out publish() across all 4 shards.
    const bus = cloudflareBus(env, 'AUWLA_LIVE', opts)!;
    await bus.publish('{"aw":1,"origin":"o","keys":[["count"]]}');
    expect(publishedHosts.sort()).toEqual(['application:0', 'application:1', 'application:2', 'application:3']);

    // Partitioned publish targets only that partition's 4 shards.
    publishedHosts.length = 0;
    await bus.publish('{"aw":1,"origin":"o","keys":[["count"]]}', 'acme');
    expect(publishedHosts.sort()).toEqual(['p:acme:0', 'p:acme:1', 'p:acme:2', 'p:acme:3']);

    abort.abort();
    await reader.cancel().catch(() => {});
  });

  it('accepts hibernatable WebSockets in AuwlaLiveHost and wakes hibernated sockets with reconnect frame', async () => {
    expect(isLiveRequest(new Request('https://app.test/_aw/live', { headers: { upgrade: 'websocket' } }))).toBe(true);

    const { app } = makeApp({ initialCount: 7 });
    const accepted: Array<{ ws: FakeSocket; tags: readonly string[] }> = [];

    class FakeSocket {
      sent: string[] = [];
      closed: Array<{ code?: number; reason?: string }> = [];
      send(text: string) { this.sent.push(text); }
      close(code?: number, reason?: string) { this.closed.push({ code, reason }); }
      accept() {}
      addEventListener() {}
    }

    const originalPair = Reflect.get(globalThis, 'WebSocketPair');
    const originalAutoPair = Reflect.get(globalThis, 'WebSocketRequestResponsePair');
    const originalSetInterval = globalThis.setInterval;
    const originalResponse = globalThis.Response;
    let lastServerSocket: FakeSocket | undefined;
    let autoResponsePair: { request: string; response: string } | undefined;
    let intervalCount = 0;

    Reflect.set(globalThis, 'WebSocketPair', class {
      0 = new FakeSocket();
      1 = (lastServerSocket = new FakeSocket());
    });
    Reflect.set(globalThis, 'WebSocketRequestResponsePair', class {
      constructor(readonly request: string, readonly response: string) {}
    });
    (globalThis as Record<string, unknown>).setInterval = ((...args: Parameters<typeof setInterval>) => {
      intervalCount++;
      return originalSetInterval(...args);
    }) as typeof setInterval;
    // Node/Bun's Response rejects status 101; stub minimally to capture status & webSocket.
    (globalThis as Record<string, unknown>).Response = class extends originalResponse {
      readonly webSocket?: unknown;
      constructor(body: BodyInit | null, init?: ResponseInit & { webSocket?: unknown }) {
        if (init?.status === 101) {
          super(null, { status: 200 });
          Object.defineProperty(this, 'status', { value: 101 });
          this.webSocket = init.webSocket;
          return;
        }
        super(body, init);
      }
    };

    try {
      class BaseDO {}
      const HostClass = cloudflareLiveHost(BaseDO as never, (req, platform) => app.fetch(req, { platform }));
      const hibernatedSocket = new FakeSocket();
      const state = {
        setWebSocketAutoResponse(pair: { request: string; response: string }) {
          autoResponsePair = pair;
        },
        acceptWebSocket(ws: FakeSocket, tags: readonly string[] = []) {
          accepted.push({ ws, tags });
        },
        getWebSockets(tag?: string) {
          return tag === 'auwla-live' ? [...accepted.map((a) => a.ws), hibernatedSocket] : [];
        },
      };
      const host = new HostClass(state, {}) as {
        fetch(req: Request): Promise<Response>;
        webSocketMessage(ws: FakeSocket, message: string): void;
        webSocketClose(ws: FakeSocket): void;
        publish(message: string): void;
      };

      // Cloudflare edge auto-response is registered so pings don't wake a hibernated DO.
      expect(autoResponsePair).toEqual({ request: '{"event":"ping"}', response: '{"event":"pong"}' });

      const upgradeRes = await host.fetch(new Request('https://app.test/_aw/live', {
        method: 'GET',
        headers: { upgrade: 'websocket', origin: 'https://app.test' },
      }));
      expect(upgradeRes.status).toBe(101);
      expect(accepted).toHaveLength(1);
      expect(accepted[0]!.tags).toEqual(['auwla-live']);
      // Zero server-side setInterval heartbeat timers created inside a hibernatable DO.
      expect(intervalCount).toBe(0);
      const sessionMsg = JSON.parse(lastServerSocket!.sent[0]!) as { event: string; data: Record<string, unknown> };
      expect(sessionMsg.event).toBe('session');
      expect(sessionMsg.data.clientPing).toBe(true);

      // Ping handled cleanly when awake too.
      host.webSocketMessage(lastServerSocket!, '{"event":"ping"}');
      expect(lastServerSocket!.sent.at(-1)).toBe('{"event":"pong"}');

      // Subscribe over WebSocket control message and receive live value.
      host.webSocketMessage(lastServerSocket!, JSON.stringify({
        version: 1,
        revision: 1,
        subscribe: [{ id: 'q1', url: '/_fn/count', page: false }],
        unsubscribe: [],
      }));
      await new Promise((r) => setTimeout(r, 30));
      const events = lastServerSocket!.sent.map((raw) => JSON.parse(raw) as { event: string; data: Record<string, unknown> });
      expect(events.some((e) => e.event === 'ack' && e.data.revision === 1)).toBe(true);
      expect(events.some((e) => e.event === 'value' && (e.data.value as { count: number }).count === 7)).toBe(true);

      // Publishing wakes any hibernated socket (not in in-memory WeakMap) with a reconnect frame.
      host.publish('{"aw":1,"origin":"other","keys":[["count"]]}');
      expect(hibernatedSocket.sent).toEqual(['{"event":"reconnect","data":{}}']);
      expect(hibernatedSocket.closed[0]?.code).toBe(1012);

      // Sending a message on a hibernated socket also asks the client to reconnect cleanly.
      const coldSocket = new FakeSocket();
      host.webSocketMessage(coldSocket, '{}');
      expect(coldSocket.sent).toEqual(['{"event":"reconnect","data":{}}']);

      host.webSocketClose(lastServerSocket!);
    } finally {
      Reflect.set(globalThis, 'WebSocketPair', originalPair);
      Reflect.set(globalThis, 'WebSocketRequestResponsePair', originalAutoPair);
      globalThis.setInterval = originalSetInterval;
      globalThis.Response = originalResponse;
    }
  });

  it('routes MemoizedWebSocketHost per partition, per room, or by custom key instead of forcing one singleton', async () => {
    const reqA = new Request('https://app.test/_fn/chat?b=2&a=1', { headers: { 'x-tenant': 'acme' } });
    const reqASame = new Request('https://app.test/_fn/chat?a=1&b=2', { headers: { 'x-tenant': 'acme' } });
    const reqB = new Request('https://app.test/_fn/chat?a=9&b=2', { headers: { 'x-tenant': 'globex' } });
    const partition = (r: Request) => r.headers.get('x-tenant') ?? undefined;

    expect(cloudflareSocketHostName(reqA)).toBe('application');
    expect(cloudflareSocketHostName(reqA, { partition })).toBe('p:acme');
    expect(cloudflareSocketHostName(reqB, { partition })).toBe('p:globex');
    expect(cloudflareSocketHostName(reqA, { socketHost: 'per-room' })).toBe('ws:/_fn/chat?a=1&b=2');
    expect(cloudflareSocketHostName(reqASame, { socketHost: 'per-room' })).toBe('ws:/_fn/chat?a=1&b=2');
    expect(cloudflareSocketHostName(reqA, { partition, socketHost: 'per-room' })).toBe('ws:acme:/_fn/chat?a=1&b=2');
    expect(cloudflareSocketHostName(reqB, { socketHost: (r) => new URL(r.url).searchParams.get('a') ?? undefined })).toBe('ws:9');

    const routed: string[] = [];
    const env = {
      AUWLA_WEBSOCKETS: {
        getByName(name: string) {
          return {
            async fetch() {
              routed.push(name);
              return new Response('ok');
            },
          };
        },
      },
    };
    await forwardCloudflareSocket(reqA, env, 'AUWLA_WEBSOCKETS', { partition, socketHost: 'per-room' });
    await forwardCloudflareSocket(reqB, env, 'AUWLA_WEBSOCKETS', { partition, socketHost: 'per-room' });
    expect(routed).toEqual(['ws:acme:/_fn/chat?a=1&b=2', 'ws:globex:/_fn/chat?a=9&b=2']);
  });
});

describe('WebSocket /_aw/live transport end-to-end on Bun (with SSE fallback)', () => {
  it('multiplexes live reads and dynamic subscriptions over one WebSocket with zero control POSTs', async () => {
    const { app } = makeApp({ initialCount: 1 });
    const livePosts: string[] = [];
    const attached = attachBunSockets(app, []);

    const server = Bun.serve({
      port: 0,
      fetch(request, srv) {
        if (request.method === 'POST' && new URL(request.url).pathname === '/_aw/live') {
          livePosts.push(request.url);
        }
        return attached.fetch(request, srv);
      },
      websocket: attached.websocket,
    });

    try {
      const origin = server.url.origin;
      const runtime = createDataRuntime({
        baseURL: origin,
        fetch: globalThis.fetch,
        webSocket: WebSocket,
      });

      const one = runWithDataRuntime(runtime, () => createStreamingSource<{ count: number }>('/_fn/count', {}, 'live')) as unknown as FetchResource<{ count: number }>;
      await runtime.settle();
      expect(one.data?.count).toBe(1);
      expect(livePosts).toHaveLength(0);

      // Dynamically add a second live read over the exact same WebSocket (still 0 POSTs!).
      const two = runWithDataRuntime(runtime, () => createStreamingSource<{ double: number }>('/_fn/double', {}, 'live')) as unknown as FetchResource<{ double: number }>;
      await runtime.settle();
      expect(two.data?.double).toBe(2);
      expect(livePosts).toHaveLength(0);
      expect($track(two).streaming).toBe(true);

      // Trigger a mutation and verify both live reads update over the WebSocket.
      const bumpRes = await fetch(`${origin}/_fn/bump`, { method: 'POST', headers: { origin } });
      expect(bumpRes.status).toBe(200);
      const deadline = Date.now() + 2000;
      while ((one.data?.count !== 2 || two.data?.double !== 4) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(one.data?.count).toBe(2);
      expect(two.data?.double).toBe(4);
      expect(livePosts).toHaveLength(0);

      runtime.clear();
      await attached.closeSockets();
    } finally {
      server.stop(true);
    }
  });

  it('falls back seamlessly to SSE POST /_aw/live when WebSocket upgrade is unavailable', async () => {
    const { app } = makeApp({ initialCount: 5 });
    const livePosts: string[] = [];

    // Plain HTTP server without WebSocket upgrade handler (simulates a proxy/server blocking WS).
    const server = Bun.serve({
      port: 0,
      fetch(request) {
        if (request.method === 'POST' && new URL(request.url).pathname === '/_aw/live') {
          livePosts.push(request.url);
        }
        return app.fetch(request);
      },
    });

    try {
      const origin = server.url.origin;
      const runtime = createDataRuntime({
        baseURL: origin,
        fetch: globalThis.fetch,
        webSocket: WebSocket,
      });

      const one = runWithDataRuntime(runtime, () => createStreamingSource<{ count: number }>('/_fn/count', {}, 'live')) as unknown as FetchResource<{ count: number }>;
      await runtime.settle();
      expect(one.data?.count).toBe(5);
      expect(livePosts.length).toBeGreaterThanOrEqual(1);

      runtime.clear();
    } finally {
      server.stop(true);
    }
  });

  it('drives /_aw/live WebSocket upgrades through the crossws Node socketHost hooks', async () => {
    const { app } = makeApp({ initialCount: 11 });
    const host = socketHost((req, platform) => app.fetch(req, { platform }));
    const upgradeReq = new Request('http://app.test/_aw/live', {
      method: 'GET',
      headers: { upgrade: 'websocket', origin: 'http://app.test' },
    });
    const upgraded = await host.hooks.upgrade!(upgradeReq as never) as { context: Record<string, unknown> };
    const sent: string[] = [];
    const peer = {
      context: upgraded.context,
      send(text: string) { sent.push(text); },
      close() {},
    };
    host.hooks.open!(peer as never);
    expect(JSON.parse(sent[0]!).event).toBe('session');

    host.hooks.message!(peer as never, {
      rawData: JSON.stringify({
        version: 1,
        revision: 1,
        subscribe: [{ id: 'q1', url: '/_fn/count', page: false }],
        unsubscribe: [],
      }),
    } as never);
    await new Promise((r) => setTimeout(r, 30));
    const events = sent.map((raw) => JSON.parse(raw) as { event: string; data: Record<string, unknown> });
    expect(events.some((e) => e.event === 'value' && (e.data.value as { count: number }).count === 11)).toBe(true);

    const bumpRes = await app.fetch(new Request('http://app.test/_fn/bump', {
      method: 'POST',
      headers: { origin: 'http://app.test' },
    }));
    expect(bumpRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 30));
    const updated = sent.map((raw) => JSON.parse(raw) as { event: string; data: Record<string, unknown> });
    expect(updated.some((e) => e.event === 'value' && (e.data.value as { count: number }).count === 12)).toBe(true);

    host.hooks.close!(peer as never, {} as never);
  });
});
