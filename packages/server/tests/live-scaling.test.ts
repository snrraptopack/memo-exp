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

  it('routes AuwlaWebSocketHost per partition, per room, or by custom key instead of forcing one singleton', async () => {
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

  it('routes Cloudflare per-room WebSockets by server live() room key so peers with different args share one DO', async () => {
    let handlerCalls = 0;
    const define = createDefine();
    const app = serve({
      define,
      live: { partition: (r) => r.headers.get('x-tenant') ?? undefined, socketHost: 'per-room' },
    });
    (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
      {
        id: 'chat:join',
        path: '/_fn/chat/join',
        method: 'WEBSOCKET',
        parameters: [
          { name: 'roomId', optional: false, queryKind: 'string' },
          { name: 'username', optional: false, queryKind: 'string' },
        ],
        live: (_ctx, roomId) => ['chat', roomId as string],
        handler() {
          handlerCalls++;
          return { message() {} };
        },
      },
    ]));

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
    const options = {
      partition: (r: Request) => r.headers.get('x-tenant') ?? undefined,
      socketHost: 'per-room' as const,
    };
    const dispatch = (req: Request) => app.fetch(req);

    const wsUrl = (roomId: string, username: string) =>
      `https://app.test/_fn/chat/join?args=${encodeURIComponent(JSON.stringify({ roomId, username }))}`;
    const alice = new Request(wsUrl('lobby', 'alice'), {
      headers: { upgrade: 'websocket', origin: 'https://app.test', 'x-tenant': 'acme' },
    });
    const bob = new Request(wsUrl('lobby', 'bob'), {
      headers: { upgrade: 'websocket', origin: 'https://app.test', 'x-tenant': 'acme' },
    });
    const carol = new Request(wsUrl('kitchen', 'carol'), {
      headers: { upgrade: 'websocket', origin: 'https://app.test', 'x-tenant': 'acme' },
    });
    const otherTenant = new Request(wsUrl('lobby', 'dave'), {
      headers: { upgrade: 'websocket', origin: 'https://app.test', 'x-tenant': 'globex' },
    });

    await forwardCloudflareSocket(alice, env, 'AUWLA_WEBSOCKETS', options, dispatch);
    await forwardCloudflareSocket(bob, env, 'AUWLA_WEBSOCKETS', options, dispatch);
    await forwardCloudflareSocket(carol, env, 'AUWLA_WEBSOCKETS', options, dispatch);
    await forwardCloudflareSocket(otherTenant, env, 'AUWLA_WEBSOCKETS', options, dispatch);

    // Alice and Bob share the same room key -> exact same Durable Object!
    expect(routed).toHaveLength(4);
    expect(routed[0]).toBe(routed[1]);
    // Different room (`kitchen`) and different tenant (`globex`) route to separate DOs.
    expect(routed[2]).not.toBe(routed[0]);
    expect(routed[3]).not.toBe(routed[0]);
    // Worker-side probe never ran the WebSocket session handler before forwarding to the DO.
    expect(handlerCalls).toBe(0);
  });

  it('falls back to the partition host when per-room live() reads middleware-populated context.state (no alias split)', async () => {
    let middlewareCalls = 0;
    const define = createDefine();
    const app = serve({
      define,
      live: { partition: (r) => r.headers.get('x-tenant') ?? undefined, socketHost: 'per-room' },
    });
    (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
      {
        id: 'chat:joinAlias',
        path: '/_fn/chat/joinAlias',
        method: 'WEBSOCKET',
        middleware: [async (ctx, next) => {
          middlewareCalls++;
          const raw = new URL(ctx.request.url).searchParams.get('args');
          const parsed = raw ? JSON.parse(raw) as { room?: string } : {};
          (ctx.state as Record<string, unknown>).canonicalRoom = parsed.room === 'main' ? 'lobby' : parsed.room;
          return next();
        }],
        parameters: [{ name: 'room', optional: false, queryKind: 'string' }],
        // Short-circuits for canonical `'lobby'` and only touches `ctx.state` for aliases: both
        // canonical and alias upgrades must still follow the exact same routing rule.
        live: (ctx, room) => [
          'chat',
          room === 'lobby'
            ? 'lobby'
            : (((ctx.state as Record<string, unknown>).canonicalRoom as string | undefined) ?? (room as string)),
        ],
        handler: () => ({ message() {} }),
      },
    ]));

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
    const options = {
      partition: (r: Request) => r.headers.get('x-tenant') ?? undefined,
      socketHost: 'per-room' as const,
    };
    const dispatch = (req: Request) => app.fetch(req);
    const wsUrl = (room: string) =>
      `https://app.test/_fn/chat/joinAlias?args=${encodeURIComponent(JSON.stringify({ room }))}`;

    await forwardCloudflareSocket(
      new Request(wsUrl('lobby'), { headers: { upgrade: 'websocket', origin: 'https://app.test', 'x-tenant': 'acme' } }),
      env, 'AUWLA_WEBSOCKETS', options, dispatch,
    );
    await forwardCloudflareSocket(
      new Request(wsUrl('main'), { headers: { upgrade: 'websocket', origin: 'https://app.test', 'x-tenant': 'acme' } }),
      env, 'AUWLA_WEBSOCKETS', options, dispatch,
    );

    // Both canonical `'lobby'` and alias `'main'` land on the exact same Durable Object (`p:acme`),
    // even when canonical arrives first, and middleware never ran on the Worker probe.
    expect(routed).toEqual(['p:acme', 'p:acme']);
    expect(middlewareCalls).toBe(0);

    // A `'chat://'` string literal inside `live()` must never be mistaken for a `//` line comment
    // hiding a `context.state` read later on the same line.
    const schemeApp = serve({
      define: createDefine(),
      live: { partition: (r) => r.headers.get('x-tenant') ?? undefined, socketHost: 'per-room' },
    });
    (schemeApp as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
      {
        id: 'chat:joinScheme',
        path: '/_fn/chat/joinScheme',
        method: 'WEBSOCKET',
        parameters: [{ name: 'room', optional: false, queryKind: 'string' }],
        live: (ctx, room) => ['chat', (room as string).startsWith('chat://') ? ((ctx.state as Record<string, unknown>).canonicalRoom as string) : (room as string)],
        handler: () => ({ message() {} }),
      },
    ]));
    routed.length = 0;
    const schemeUrl = (room: string) =>
      `https://app.test/_fn/chat/joinScheme?args=${encodeURIComponent(JSON.stringify({ room }))}`;
    await forwardCloudflareSocket(
      new Request(schemeUrl('lobby'), { headers: { upgrade: 'websocket', origin: 'https://app.test', 'x-tenant': 'acme' } }),
      env, 'AUWLA_WEBSOCKETS', options, (req) => schemeApp.fetch(req),
    );
    await forwardCloudflareSocket(
      new Request(schemeUrl('chat://main'), { headers: { upgrade: 'websocket', origin: 'https://app.test', 'x-tenant': 'acme' } }),
      env, 'AUWLA_WEBSOCKETS', options, (req) => schemeApp.fetch(req),
    );
    expect(routed).toEqual(['p:acme', 'p:acme']);
  });

  it('retains registration metadata if unregisterHost rejects and retries on the next global invalidation', async () => {
    const { app } = makeApp({ initialCount: 1 });
    const coordinatorStorage = new Map<string, unknown>();
    const hostStorage = new Map<string, unknown>();
    const pendingWaits: Promise<unknown>[] = [];
    const published: string[] = [];
    let failNextUnregister = true;

    class FakeSocket {
      attachment: unknown;
      send() {}
      close() {}
      accept() {}
      addEventListener() {}
      serializeAttachment(value: unknown) { this.attachment = value; }
      deserializeAttachment() { return this.attachment; }
    }

    const originalPair = Reflect.get(globalThis, 'WebSocketPair');
    const originalResponse = globalThis.Response;
    let acceptedSocket: FakeSocket | undefined;

    Reflect.set(globalThis, 'WebSocketPair', class {
      0 = new FakeSocket();
      1 = (acceptedSocket = new FakeSocket());
    });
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
      const coordinator = new HostClass({
        storage: {
          async get(key: string) { return coordinatorStorage.get(key); },
          async put(key: string, value: unknown) { coordinatorStorage.set(key, value); },
          async delete(key: string) { coordinatorStorage.delete(key); },
        },
      }, {}) as {
        registerHost(name: string): Promise<void>;
        unregisterHost(name: string): Promise<void>;
        activeHosts(): Promise<string[]>;
      };

      const accepted: FakeSocket[] = [];
      const makeHostState = () => ({
        acceptWebSocket(ws: FakeSocket) { accepted.push(ws); },
        getWebSockets() { return [...accepted]; },
        waitUntil(p: Promise<unknown>) { pendingWaits.push(p); },
        storage: {
          async get(key: string) { return hostStorage.get(key); },
          async put(key: string, value: unknown) { hostStorage.set(key, value); },
          async delete(key: string) { hostStorage.delete(key); },
        },
      });

      let wokenHost!: { webSocketClose(ws: FakeSocket): void; publish(message: string): void };
      const env = {
        AUWLA_LIVE: {
          getByName(host: string) {
            return {
              async fetch() { return new Response('ok'); },
              async publish(message: string) {
                published.push(host);
                if (host === 'p:acme:0') wokenHost.publish(message);
              },
              registerHost: host === 'application:0' ? (name: string) => coordinator.registerHost(name) : undefined,
              unregisterHost: host === 'application:0'
                ? async (name: string) => {
                  if (failNextUnregister) {
                    failNextUnregister = false;
                    throw new Error('transient coordinator failure');
                  }
                  await coordinator.unregisterHost(name);
                }
                : undefined,
              activeHosts: host === 'application:0' ? () => coordinator.activeHosts() : undefined,
            };
          },
        },
      };

      const warmHost = new HostClass(makeHostState(), env) as { fetch(req: Request): Promise<Response> };
      const res = await warmHost.fetch(new Request('https://app.test/_aw/live', {
        method: 'GET',
        headers: {
          upgrade: 'websocket',
          origin: 'https://app.test',
          'x-aw-live-host': 'p:acme:0',
          'x-aw-live-partition': 'acme',
          'x-aw-live-coordinator': 'application:0',
          'x-aw-live-binding': 'AUWLA_LIVE',
        },
      }));
      expect(res.status).toBe(101);
      expect(await coordinator.activeHosts()).toEqual(['p:acme:0']);

      // Simulate hibernation wake + last socket close when coordinator rejects the first unregister.
      accepted.length = 0;
      acceptedSocket!.attachment = undefined;
      wokenHost = new HostClass(makeHostState(), env) as { webSocketClose(ws: FakeSocket): void; publish(message: string): void };
      wokenHost.webSocketClose(acceptedSocket!);
      await Promise.all(pendingWaits.splice(0));

      // Registration metadata was preserved despite the failed unregister, so partition stays listed for now.
      expect(await coordinator.activeHosts()).toEqual(['p:acme:0']);

      // First global invalidation hits idle `p:acme:0`, which retries unregister and succeeds.
      const bus = cloudflareBus(env, 'AUWLA_LIVE', {
        shards: 2,
        partition: (r) => r.headers.get('x-tenant') ?? undefined,
      })!;
      await bus.publish('{"aw":1,"origin":"bg","keys":[["count"]]}');
      await Promise.all(pendingWaits.splice(0));
      expect(await coordinator.activeHosts()).toEqual([]);

      // Second global invalidation must NOT contact departed `p:acme:0` anymore.
      published.length = 0;
      await bus.publish('{"aw":1,"origin":"bg","keys":[["count"]]}');
      expect(published.sort()).toEqual(['application:0', 'application:1']);
    } finally {
      Reflect.set(globalThis, 'WebSocketPair', originalPair);
      globalThis.Response = originalResponse;
    }
  });

  it('re-registers cleanly when a new reader reconnects while unregistration is still in flight', async () => {
    const { app } = makeApp({ initialCount: 1 });
    const coordinatorStorage = new Map<string, unknown>();
    const hostStorage = new Map<string, unknown>();
    const pendingWaits: Promise<unknown>[] = [];
    const published: string[] = [];
    const unregisterStarted = Promise.withResolvers<void>();
    const allowUnregisterToFinish = Promise.withResolvers<void>();

    class FakeSocket {
      attachment: unknown;
      send() {}
      close() {}
      accept() {}
      addEventListener() {}
      serializeAttachment(value: unknown) { this.attachment = value; }
      deserializeAttachment() { return this.attachment; }
    }

    const originalPair = Reflect.get(globalThis, 'WebSocketPair');
    const originalResponse = globalThis.Response;
    const sockets: FakeSocket[] = [];

    Reflect.set(globalThis, 'WebSocketPair', class {
      0 = new FakeSocket();
      1 = (() => { const s = new FakeSocket(); sockets.push(s); return s; })();
    });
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
      const coordinator = new HostClass({
        storage: {
          async get(key: string) { return coordinatorStorage.get(key); },
          async put(key: string, value: unknown) { coordinatorStorage.set(key, value); },
          async delete(key: string) { coordinatorStorage.delete(key); },
        },
      }, {}) as {
        registerHost(name: string): Promise<void>;
        unregisterHost(name: string): Promise<void>;
        activeHosts(): Promise<string[]>;
      };

      const env = {
        AUWLA_LIVE: {
          getByName(host: string) {
            return {
              async fetch() { return new Response('ok'); },
              async publish() { published.push(host); },
              registerHost: host === 'application:0' ? (name: string) => coordinator.registerHost(name) : undefined,
              unregisterHost: host === 'application:0'
                ? async (name: string) => {
                  unregisterStarted.resolve();
                  await allowUnregisterToFinish.promise;
                  await coordinator.unregisterHost(name);
                }
                : undefined,
              activeHosts: host === 'application:0' ? () => coordinator.activeHosts() : undefined,
            };
          },
        },
      };

      const accepted: FakeSocket[] = [];
      const host = new HostClass({
        acceptWebSocket(ws: FakeSocket) { accepted.push(ws); },
        getWebSockets() { return [...accepted]; },
        waitUntil(p: Promise<unknown>) { pendingWaits.push(p); },
        storage: {
          async get(key: string) { return hostStorage.get(key); },
          async put(key: string, value: unknown) { hostStorage.set(key, value); },
          async delete(key: string) { hostStorage.delete(key); },
        },
      }, env) as { fetch(req: Request): Promise<Response>; webSocketClose(ws: FakeSocket): void };

      const makeUpgrade = () => new Request('https://app.test/_aw/live', {
        method: 'GET',
        headers: {
          upgrade: 'websocket',
          origin: 'https://app.test',
          'x-aw-live-host': 'p:acme:0',
          'x-aw-live-partition': 'acme',
          'x-aw-live-coordinator': 'application:0',
          'x-aw-live-binding': 'AUWLA_LIVE',
        },
      });

      // 1. Reader 1 connects -> registered.
      expect((await host.fetch(makeUpgrade())).status).toBe(101);
      expect(await coordinator.activeHosts()).toEqual(['p:acme:0']);

      // 2. Reader 1 disconnects -> unregisterHost starts and pauses mid-flight.
      const firstSocket = sockets[0]!;
      accepted.splice(0, accepted.length);
      host.webSocketClose(firstSocket);
      await unregisterStarted.promise;

      // 3. Reader 2 reconnects BEFORE unregisterHost finishes.
      const reconnectPromise = host.fetch(makeUpgrade());
      await new Promise((r) => setTimeout(r, 10));

      // 4. Unregister now completes; serialized lifecycle must re-register `p:acme:0` for Reader 2!
      allowUnregisterToFinish.resolve();
      expect((await reconnectPromise).status).toBe(101);
      await Promise.all(pendingWaits.splice(0));

      expect(await coordinator.activeHosts()).toEqual(['p:acme:0']);

      // 5. Next global invalidation reaches the reconnected host.
      const bus = cloudflareBus(env, 'AUWLA_LIVE', {
        shards: 2,
        partition: (r) => r.headers.get('x-tenant') ?? undefined,
      })!;
      await bus.publish('{"aw":1,"origin":"bg","keys":[["count"]]}');
      expect(published.sort()).toEqual(['application:0', 'application:1', 'p:acme:0']);
    } finally {
      Reflect.set(globalThis, 'WebSocketPair', originalPair);
      globalThis.Response = originalResponse;
    }
  });

  it('retries transient registration failures and fails closed with 503 when registration persistently fails', async () => {
    const { app } = makeApp({ initialCount: 1 });
    const coordinatorStorage = new Map<string, unknown>();
    const hostStorage = new Map<string, unknown>();
    const published: string[] = [];
    let remainingRegisterFailures = 1;

    class FakeSocket {
      attachment: unknown;
      send() {}
      close() {}
      accept() {}
      addEventListener() {}
      serializeAttachment(value: unknown) { this.attachment = value; }
      deserializeAttachment() { return this.attachment; }
    }

    const originalPair = Reflect.get(globalThis, 'WebSocketPair');
    const originalResponse = globalThis.Response;
    Reflect.set(globalThis, 'WebSocketPair', class {
      0 = new FakeSocket();
      1 = new FakeSocket();
    });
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
      const coordinator = new HostClass({
        storage: {
          async get(key: string) { return coordinatorStorage.get(key); },
          async put(key: string, value: unknown) { coordinatorStorage.set(key, value); },
          async delete(key: string) { coordinatorStorage.delete(key); },
        },
      }, {}) as {
        registerHost(name: string): Promise<void>;
        unregisterHost(name: string): Promise<void>;
        activeHosts(): Promise<string[]>;
      };

      const env = {
        AUWLA_LIVE: {
          getByName(host: string) {
            return {
              async fetch() { return new Response('ok'); },
              async publish() { published.push(host); },
              registerHost: host === 'application:0'
                ? async (name: string) => {
                  if (remainingRegisterFailures > 0) {
                    remainingRegisterFailures--;
                    throw new Error('transient coordinator failure');
                  }
                  await coordinator.registerHost(name);
                }
                : undefined,
              unregisterHost: host === 'application:0' ? (name: string) => coordinator.unregisterHost(name) : undefined,
              activeHosts: host === 'application:0' ? () => coordinator.activeHosts() : undefined,
            };
          },
        },
      };

      const makeHost = () => {
        const accepted: FakeSocket[] = [];
        return new HostClass({
          acceptWebSocket(ws: FakeSocket) { accepted.push(ws); },
          getWebSockets() { return [...accepted]; },
          storage: {
            async get(key: string) { return hostStorage.get(key); },
            async put(key: string, value: unknown) { hostStorage.set(key, value); },
            async delete(key: string) { hostStorage.delete(key); },
          },
        }, env) as { fetch(req: Request): Promise<Response> };
      };

      const headers = {
        origin: 'https://app.test',
        'x-aw-live-host': 'p:acme:0',
        'x-aw-live-partition': 'acme',
        'x-aw-live-coordinator': 'application:0',
        'x-aw-live-binding': 'AUWLA_LIVE',
      };

      // 1. Single transient failure -> retry succeeds, host IS registered, global invalidation reaches it.
      const transientHost = makeHost();
      const okUpgrade = await transientHost.fetch(new Request('https://app.test/_aw/live', {
        method: 'GET',
        headers: { ...headers, upgrade: 'websocket' },
      }));
      expect(okUpgrade.status).toBe(101);
      expect(await coordinator.activeHosts()).toEqual(['p:acme:0']);

      const bus = cloudflareBus(env, 'AUWLA_LIVE', {
        shards: 2,
        partition: (r) => r.headers.get('x-tenant') ?? undefined,
      })!;
      await bus.publish('{"aw":1,"origin":"bg","keys":[["count"]]}');
      expect(published.sort()).toEqual(['application:0', 'application:1', 'p:acme:0']);

      // 2. Persistent registration failure -> fails closed with 503 on both WS upgrade and SSE stream
      // instead of silently opening an unregistered reader that misses global invalidations.
      remainingRegisterFailures = 10;
      const failingHost = makeHost();
      const wsFail = await failingHost.fetch(new Request('https://app.test/_aw/live', {
        method: 'GET',
        headers: { ...headers, upgrade: 'websocket' },
      }));
      expect(wsFail.status).toBe(503);

      const sseFail = await failingHost.fetch(new Request('https://app.test/_fn/count', {
        method: 'GET',
        headers: { ...headers, 'x-aw-stream': 'live' },
      }));
      expect(sseFail.status).toBe(503);
    } finally {
      Reflect.set(globalThis, 'WebSocketPair', originalPair);
      globalThis.Response = originalResponse;
    }
  });

  it('enforces maxLiveSessions across concurrent Cloudflare WebSocket upgrades waiting on registration', async () => {
    const define = createDefine();
    const app = serve({ define, maxLiveSessions: 1 });
    (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
      { id: 'getCount', path: '/_fn/count', method: 'GET', parameters: [], live: () => ['count'], handler: () => ({ count: 1 }) },
    ]));

    class FakeSocket {
      attachment: unknown;
      send() {}
      close() {}
      accept() {}
      addEventListener() {}
      serializeAttachment(value: unknown) { this.attachment = value; }
      deserializeAttachment() { return this.attachment; }
    }

    const originalPair = Reflect.get(globalThis, 'WebSocketPair');
    const originalResponse = globalThis.Response;
    Reflect.set(globalThis, 'WebSocketPair', class {
      0 = new FakeSocket();
      1 = new FakeSocket();
    });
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
      const registerStarted = Promise.withResolvers<void>();
      const allowRegister = Promise.withResolvers<void>();
      let failRegister = false;

      const env = {
        AUWLA_LIVE: {
          getByName() {
            return {
              async fetch() { return new Response('ok'); },
              async publish() {},
              async registerHost() {
                if (failRegister) throw new Error('coordinator unavailable');
                registerStarted.resolve();
                await allowRegister.promise;
              },
              async unregisterHost() {},
              async activeHosts() { return []; },
            };
          },
        },
      };

      const makeUpgrade = () => new Request('https://app.test/_aw/live', {
        method: 'GET',
        headers: {
          upgrade: 'websocket',
          origin: 'https://app.test',
          'x-aw-live-host': 'p:acme:0',
          'x-aw-live-partition': 'acme',
          'x-aw-live-coordinator': 'application:0',
          'x-aw-live-binding': 'AUWLA_LIVE',
        },
      });

      const host = new HostClass({ acceptWebSocket() {}, getWebSockets: () => [] }, env) as { fetch(req: Request): Promise<Response> };

      // 1. Upgrade 1 claims the sole slot and pauses inside coordinator.registerHost().
      const firstUpgrade = host.fetch(makeUpgrade());
      await registerStarted.promise;

      // 2. Concurrent Upgrade 2 arrives while Upgrade 1 is awaiting registration -> must get 429!
      const secondRes = await host.fetch(makeUpgrade());
      expect(secondRes.status).toBe(429);

      // 3. Upgrade 1 completes registration -> gets 101.
      allowRegister.resolve();
      const firstRes = await firstUpgrade;
      expect(firstRes.status).toBe(101);

      // 4. Separate app with maxLiveSessions: 1 — a failed registration (503) releases its
      // reserved slot so the next upgrade can succeed with 101.
      const define2 = createDefine();
      const app2 = serve({ define: define2, maxLiveSessions: 1 });
      (app2 as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
        { id: 'getCount', path: '/_fn/count', method: 'GET', parameters: [], live: () => ['count'], handler: () => ({ count: 1 }) },
      ]));
      const HostClass2 = cloudflareLiveHost(BaseDO as never, (req, platform) => app2.fetch(req, { platform }));
      const host2 = new HostClass2({ acceptWebSocket() {}, getWebSockets: () => [] }, env) as { fetch(req: Request): Promise<Response> };

      failRegister = true;
      expect((await host2.fetch(makeUpgrade())).status).toBe(503);
      failRegister = false;
      expect((await host2.fetch(makeUpgrade())).status).toBe(101);
    } finally {
      Reflect.set(globalThis, 'WebSocketPair', originalPair);
      globalThis.Response = originalResponse;
    }
  });

  it('unregisters a partitioned DO host when its last WebSocket closes after waking from hibernation', async () => {
    const { app } = makeApp({ initialCount: 1 });
    const coordinatorStorage = new Map<string, unknown>();
    const hostStorage = new Map<string, unknown>();
    const pendingWaits: Promise<unknown>[] = [];
    const published: string[] = [];

    class FakeSocket {
      attachment: unknown;
      sent: string[] = [];
      send(text: string) { this.sent.push(text); }
      close() {}
      accept() {}
      addEventListener() {}
      serializeAttachment(value: unknown) { this.attachment = value; }
      deserializeAttachment() { return this.attachment; }
    }

    const originalPair = Reflect.get(globalThis, 'WebSocketPair');
    const originalResponse = globalThis.Response;
    let acceptedSocket: FakeSocket | undefined;

    Reflect.set(globalThis, 'WebSocketPair', class {
      0 = new FakeSocket();
      1 = (acceptedSocket = new FakeSocket());
    });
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
      const coordinator = new HostClass({
        storage: {
          async get(key: string) { return coordinatorStorage.get(key); },
          async put(key: string, value: unknown) { coordinatorStorage.set(key, value); },
          async delete(key: string) { coordinatorStorage.delete(key); },
        },
      }, {}) as {
        registerHost(name: string): Promise<void>;
        unregisterHost(name: string): Promise<void>;
        activeHosts(): Promise<string[]>;
      };

      const env = {
        AUWLA_LIVE: {
          getByName(host: string) {
            return {
              async fetch() { return new Response('ok'); },
              async publish() { published.push(host); },
              registerHost: host === 'application:0' ? (name: string) => coordinator.registerHost(name) : undefined,
              unregisterHost: host === 'application:0' ? (name: string) => coordinator.unregisterHost(name) : undefined,
              activeHosts: host === 'application:0' ? () => coordinator.activeHosts() : undefined,
            };
          },
        },
      };

      const accepted: FakeSocket[] = [];
      const makeHostState = () => ({
        acceptWebSocket(ws: FakeSocket) { accepted.push(ws); },
        getWebSockets() { return [...accepted]; },
        waitUntil(p: Promise<unknown>) { pendingWaits.push(p); },
        storage: {
          async get(key: string) { return hostStorage.get(key); },
          async put(key: string, value: unknown) { hostStorage.set(key, value); },
          async delete(key: string) { hostStorage.delete(key); },
        },
      });

      // Warm DO accepts the WebSocket and registers `p:acme:0`.
      const warmHost = new HostClass(makeHostState(), env) as { fetch(req: Request): Promise<Response> };
      const upgradeRes = await warmHost.fetch(new Request('https://app.test/_aw/live', {
        method: 'GET',
        headers: {
          upgrade: 'websocket',
          origin: 'https://app.test',
          'x-aw-live-host': 'p:acme:0',
          'x-aw-live-partition': 'acme',
          'x-aw-live-coordinator': 'application:0',
          'x-aw-live-binding': 'AUWLA_LIVE',
        },
      }));
      expect(upgradeRes.status).toBe(101);
      expect(await coordinator.activeHosts()).toEqual(['p:acme:0']);

      // Simulate Cloudflare hibernation wake: brand-new DO instance with empty in-memory fields,
      // holding the hibernated socket (testing storage-only recovery even if attachment is absent).
      acceptedSocket!.attachment = undefined;
      const wokenHost = new HostClass(makeHostState(), env) as { webSocketClose(ws: FakeSocket): void };
      wokenHost.webSocketClose(acceptedSocket!);
      await Promise.all(pendingWaits);

      expect(await coordinator.activeHosts()).toEqual([]);

      // Next global invalidation must NOT contact departed `p:acme:0`.
      const bus = cloudflareBus(env, 'AUWLA_LIVE', {
        shards: 2,
        partition: (r) => r.headers.get('x-tenant') ?? undefined,
      })!;
      await bus.publish('{"aw":1,"origin":"bg","keys":[["count"]]}');
      expect(published.sort()).toEqual(['application:0', 'application:1']);
    } finally {
      Reflect.set(globalThis, 'WebSocketPair', originalPair);
      globalThis.Response = originalResponse;
    }
  });

  it('bounds partition-inference reads on POST /_aw/live to the 64 KiB control body limit', async () => {
    let bytesPulled = 0;
    const totalBytes = 70_053;
    let remaining = totalBytes;
    const chunkPayload = new Uint8Array(1000).fill(0x61); // 'a'
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (remaining <= 0) {
          controller.close();
          return;
        }
        const size = Math.min(1000, remaining);
        remaining -= size;
        bytesPulled += size;
        controller.enqueue(size === 1000 ? chunkPayload.slice() : chunkPayload.slice(0, size));
      },
    });

    const { app } = makeApp({
      initialCount: 1,
      partition: (r) => new URL(r.url).searchParams.get('tenant') ?? undefined,
    });
    const env = {
      AUWLA_LIVE: {
        getByName() {
          return {
            fetch: (req: Request) => app.fetch(req),
            async publish() {},
          };
        },
      },
    };

    const req = new Request('https://app.test/_aw/live', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-aw-multiplex': '1',
        origin: 'https://app.test',
      },
      body: stream,
    });
    const res = await forwardLiveRequest(req, env, 'AUWLA_LIVE', {
      partition: (r) => new URL(r.url).searchParams.get('tenant') ?? undefined,
    })!;
    expect(res.status).toBe(400);
    // Must stop right at the 64 KiB control limit rather than reading all 70,053 bytes.
    expect(bytesPulled).toBeLessThan(totalBytes);
    expect(bytesPulled).toBeLessThanOrEqual(66_536);
  });

  it('delivers global invalidations without a partition to active Cloudflare tenant partition DOs', async () => {
    const published: Array<{ host: string; message: string }> = [];
    const coordinatorStorage = new Map<string, unknown>();
    class BaseDO {}
    const HostClass = cloudflareLiveHost(BaseDO as never, async () => new Response('ok'));
    const coordinator = new HostClass({
      storage: {
        async get(key: string) { return coordinatorStorage.get(key); },
        async put(key: string, value: unknown) { coordinatorStorage.set(key, value); },
      },
    }, {}) as {
      registerHost(name: string): Promise<void>;
      activeHosts(): Promise<string[]>;
    };

    const makeNamespace = () => ({
      getByName(host: string) {
        return {
          async fetch() {
            return new Response('ok');
          },
          async publish(message: string) {
            published.push({ host, message });
          },
          registerHost: host === 'application:0' ? (name: string) => coordinator.registerHost(name) : undefined,
          activeHosts: host === 'application:0' ? () => coordinator.activeHosts() : undefined,
        };
      },
    });

    const partition = (req: Request) => new URL(req.url).searchParams.get('tenant') ?? undefined;
    // Isolate 1 opens a reader for tenant `acme` on shard 0 (`p:acme:0`).
    const envIsolate1 = { AUWLA_LIVE: makeNamespace() };
    await forwardLiveRequest(
      new Request('https://app.test/_aw/live?tenant=acme', { headers: { 'x-aw-session': 'aw0-s1' } }),
      envIsolate1,
      'AUWLA_LIVE',
      { shards: 2, partition },
    );

    // Isolate 2 (fresh namespace, has never seen `acme`) publishes a global invalidation with no partition.
    const envIsolate2 = { AUWLA_LIVE: makeNamespace() };
    const bus = cloudflareBus(envIsolate2, 'AUWLA_LIVE', { shards: 2, partition })!;
    await bus.publish('{"aw":1,"origin":"bg","keys":[["products"]]}');

    const targets = published.map((p) => p.host).sort();
    expect(targets).toEqual(['application:0', 'application:1', 'p:acme:0']);
  });

  it('acquires bus partition from a live read URL when /_aw/live itself has no tenant query', async () => {
    const bus = memoryBus();
    const partition = (req: Request) => new URL(req.url).searchParams.get('tenant') ?? undefined;
    let value = 1;
    const makeReplica = () => {
      const define = createDefine();
      const app = serve({ define, bus, live: { partition } });
      (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
        {
          id: 'test:count',
          path: '/_fn/count',
          method: 'GET',
          parameters: [{ name: 'tenant', optional: false, queryKind: 'string' }],
          live: () => ['count'],
          handler: () => ({ count: value }),
        },
        {
          id: 'test:bump',
          path: '/_fn/bump',
          method: 'POST',
          parameters: [],
          updates: () => ['count'],
          handler: () => {
            value++;
            return { count: value };
          },
        },
      ]));
      return app;
    };

    const replicaA = makeReplica();
    const replicaB = makeReplica();

    // Open multiplexed session at `/_aw/live` (NO `?tenant=acme`), subscribing to `/_fn/count?tenant=acme`.
    const sessionController = new AbortController();
    const streamRes = await replicaA.fetch(new Request('http://app.test/_aw/live', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aw-multiplex': '1', origin: 'http://app.test' },
      body: JSON.stringify({
        version: 1,
        revision: 1,
        subscribe: [{ id: 'q1', url: '/_fn/count?tenant=acme', page: false }],
        unsubscribe: [],
      }),
      signal: sessionController.signal,
    }));
    expect(streamRes.status).toBe(200);
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const waitForText = async (needle: string) => {
      const deadline = Date.now() + 2000;
      while (!buffer.includes(needle) && Date.now() < deadline) {
        const chunk = await Promise.race([
          reader.read(),
          new Promise<{ done: true; value: undefined }>((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), 50)),
        ]);
        if (chunk.value) buffer += decoder.decode(chunk.value, { stream: true });
      }
      expect(buffer).toContain(needle);
    };

    await waitForText('"count":1');

    // Write on replica B for tenant `acme` -> replica A must receive the update!
    const bumpRes = await replicaB.fetch(new Request('http://app.test/_fn/bump?tenant=acme', {
      method: 'POST',
      headers: { origin: 'http://app.test' },
    }));
    expect(bumpRes.status).toBe(200);
    await waitForText('"count":2');

    sessionController.abort();
    await reader.cancel().catch(() => {});
  });
});

describe('WebSocket /_aw/live transport end-to-end on Bun (with SSE fallback)', () => {
  function withTestLocation<T>(origin: string, run: () => Promise<T>): Promise<T> {
    const happyDOM = (globalThis as { happyDOM?: { setURL?(url: string): void } }).happyDOM;
    const previous = typeof location !== 'undefined' ? location.href : undefined;
    if (happyDOM?.setURL !== undefined) happyDOM.setURL(`${origin}/`);
    return run().finally(() => {
      if (happyDOM?.setURL !== undefined && previous !== undefined) happyDOM.setURL(previous);
    });
  }

  it('multiplexes live reads and dynamic subscriptions over one WebSocket with zero control POSTs', async () => {
    const { app } = makeApp({ initialCount: 1 });
    const livePosts: string[] = [];
    let wsUpgrades = 0;
    const attached = attachBunSockets(app, []);

    const server = Bun.serve({
      port: 0,
      fetch(request, srv) {
        if (request.method === 'POST' && new URL(request.url).pathname === '/_aw/live') {
          livePosts.push(request.url);
        }
        if (request.headers.get('upgrade')?.toLowerCase() === 'websocket' && new URL(request.url).pathname === '/_aw/live') {
          wsUpgrades++;
        }
        return attached.fetch(request, srv);
      },
      websocket: attached.websocket,
    });

    try {
      const origin = server.url.origin;
      await withTestLocation(origin, async () => {
        const runtime = createDataRuntime({
          baseURL: origin,
          fetch: globalThis.fetch,
          webSocket: WebSocket,
        });

        const one = runWithDataRuntime(runtime, () => createStreamingSource<{ count: number }>('/_fn/count', {}, 'live')) as unknown as FetchResource<{ count: number }>;
        await runtime.settle();
        expect(one.data?.count).toBe(1);
        expect(wsUpgrades).toBeGreaterThanOrEqual(1);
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
      });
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
      await withTestLocation(origin, async () => {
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
      });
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

  it('releases the reserved live-session slot when a Node WebSocket upgrade aborts before open', async () => {
    const define = createDefine();
    const app = serve({ define, maxLiveSessions: 1 });
    (app as unknown as { installServerFunctions(routes: readonly unknown[]): void }).installServerFunctions(createServerFunctionRoutes([
      { id: 'getCount', path: '/_fn/count', method: 'GET', parameters: [], live: () => ['count'], handler: () => ({ count: 1 }) },
    ]));
    const host = socketHost((req, platform) => app.fetch(req, { platform }));

    // 1. Upgrade 1 prepares (reserving the sole slot), then disconnects before open() ever runs.
    const interruptedReq = new Request('http://app.test/_aw/live', {
      method: 'GET',
      headers: { upgrade: 'websocket', origin: 'http://app.test' },
    });
    await host.hooks.upgrade!(interruptedReq as never);

    // While reserved and not yet cancelled, a concurrent upgrade is properly rejected with 429.
    const blockedReq = new Request('http://app.test/_aw/live', {
      method: 'GET',
      headers: { upgrade: 'websocket', origin: 'http://app.test' },
    });
    let rejectedStatus: number | undefined;
    try {
      await host.hooks.upgrade!(blockedReq as never);
    } catch (error) {
      if (error instanceof Response) rejectedStatus = error.status;
    }
    expect(rejectedStatus).toBe(429);

    // Node adapter cleans up pending upgrade when socket closes/fails before open().
    await host.cancelPending(interruptedReq);

    // 2. Next valid client succeeds instead of getting 429.
    const validReq = new Request('http://app.test/_aw/live', {
      method: 'GET',
      headers: { upgrade: 'websocket', origin: 'http://app.test' },
    });
    const upgraded = await host.hooks.upgrade!(validReq as never) as { context: Record<string, unknown> };
    const sent: string[] = [];
    const peer = { context: { ...upgraded.context }, send(t: string) { sent.push(t); }, close() {} };
    host.hooks.open!(peer as never);
    // Calling cancelPending after open() must be a no-op and keep the live session active.
    await host.cancelPending(validReq);
    expect(JSON.parse(sent[0]!).event).toBe('session');
    host.hooks.message!(peer as never, { rawData: '{"event":"ping"}' } as never);
    expect(JSON.parse(sent[1]!).event).toBe('pong');
    host.hooks.close!(peer as never, {} as never);

    // 3. Aborting request.signal before open() also releases the reservation automatically.
    const abortController = new AbortController();
    const abortedReq = new Request('http://app.test/_aw/live', {
      method: 'GET',
      headers: { upgrade: 'websocket', origin: 'http://app.test' },
      signal: abortController.signal,
    });
    await host.hooks.upgrade!(abortedReq as never);
    abortController.abort();

    const afterAbortReq = new Request('http://app.test/_aw/live', {
      method: 'GET',
      headers: { upgrade: 'websocket', origin: 'http://app.test' },
    });
    const afterAbort = await host.hooks.upgrade!(afterAbortReq as never) as { context: Record<string, unknown> };
    const afterPeer = { context: afterAbort.context, send() {}, close() {} };
    host.hooks.open!(afterPeer as never);
    host.hooks.close!(afterPeer as never, {} as never);
  });
});
