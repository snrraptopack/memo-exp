/**
 * The live bus on Cloudflare Workers (FINALIZE L6, with L7's bus).
 *
 * Workers run an app in many isolates, and any request can reach any of them. On a process host each
 * instance holds its own readers and subscribes to the bus (`live-bus.ts`). A Worker can't: what a
 * request opens (a subscription, a stream) belongs to that request, and a change heard on one
 * request's subscription can't be written to another request's stream. A Durable Object can, which
 * is how WebSocket rooms already work (`websocket/ws-cloudflare.ts`). So:
 *
 * - The Worker sends every live request (`isLiveRequest`) to `AuwlaLiveHost`, which runs the same
 *   app: every live reader in that shard/partition is there.
 * - By default, one object (`'application'`) handles the app with zero configuration. Apps can scale
 *   horizontally with `serve({ live: { shards: N } })` (fanning invalidations across `N` shards in
 *   parallel) and/or isolate tenants with `serve({ live: { partition: (req) => ... } })`.
 * - Live `/_aw/live` WebSocket connections use Cloudflare's Hibernatable WebSockets API when
 *   available (`state.acceptWebSocket`), allowing idle Durable Objects to hibernate between updates.
 * - The app's bus is `cloudflareBus`: an isolate that changes data publishes by Durable Object RPC,
 *   which no HTTP request can call, and the live host hands the message to the app's hub as any bus
 *   delivers it, stamps included, so a page confirms its own change (`LiveHub.covers`).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { resolveLivePartition, type LiveBus } from './live-bus';
import {
  isLiveSocketUpgrade,
  LIVE_SHARD_HEADER,
  prepareLiveSocket,
  type LiveSocketController,
} from './live-session';
import { warn } from './warning';

/** The default single live host of an app: every isolate reaches the same object by this name. */
export const LIVE_HOST_NAME = 'application';

export interface CloudflareLiveOptions {
  /** Number of `AuwlaLiveHost` Durable Object shards per partition (default `1`). */
  readonly shards?: number;
  /** Optional tenant/workspace partition derived from each incoming request. */
  readonly partition?: (request: Request) => string | undefined;
}

/** Validate `shards` (positive whole number; defaults to `1`). */
export function resolveLiveShards(value: number = 1): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > 1024) {
    throw new RangeError('auwla: live.shards must be a whole number between 1 and 1024');
  }
  return value;
}

/** Stable Durable Object name for a `(partition, shard, shards)` tuple. */
export function liveHostName(partition: string | undefined, shard: number, shards: number): string {
  if (partition === undefined) {
    return shards === 1 ? LIVE_HOST_NAME : `${LIVE_HOST_NAME}:${shard}`;
  }
  return shards === 1 ? `p:${partition}` : `p:${partition}:${shard}`;
}

/** Parse the shard index stamped into a sharded live session id (`aw<shard>-<uuid>`). */
function shardFromSessionHeader(token: string | null, shards: number): number | undefined {
  if (token === null) return undefined;
  const match = /^aw(\d{1,4})-/.exec(token);
  if (match === null) return undefined;
  const shard = Number(match[1]);
  return Number.isSafeInteger(shard) && shard >= 0 && shard < shards ? shard : undefined;
}

interface LiveHostStub {
  fetch(request: Request): Promise<Response>;
  publish(message: string): Promise<void>;
  registerHost?(hostName: string): Promise<void>;
  unregisterHost?(hostName: string): Promise<void>;
  activeHosts?(): Promise<string[]>;
}

interface LiveNamespace {
  getByName(name: string): LiveHostStub;
}

/**
 * Partitioned host names seen by this isolate per Durable Object namespace. Avoids redundant
 * coordinator RPCs on repeated requests and supports simulated bindings without storage RPCs.
 */
const knownPartitionedHosts = new WeakMap<LiveNamespace, Set<string>>();

function recordPartitionedHost(namespace: LiveNamespace, hostName: string): boolean {
  let set = knownPartitionedHosts.get(namespace);
  if (set === undefined) knownPartitionedHosts.set(namespace, set = new Set());
  if (set.has(hostName)) return false;
  set.add(hostName);
  return true;
}

/** The binding's namespace. Making a stub (`getByName`) is only allowed inside a request. */
function namespaceOf(env: unknown, binding: string): LiveNamespace | undefined {
  const namespace = (env as Record<string, LiveNamespace | undefined> | undefined)?.[binding];
  return typeof namespace?.getByName === 'function' ? namespace : undefined;
}

/** The bus subscribers in this isolate: the live host hands them what other isolates publish. */
const receivers = new Set<(message: string) => void>();

/**
 * Set while a live host DO is executing: holds that DO's name (when known) or `true`,
 * so it skips RPC back to itself while still publishing to peer shards.
 */
const insideLiveHost = new AsyncLocalStorage<string | true>();

/** Round-robin cursor for distributing new sharded live sessions across shards. */
let nextShard = 0;

/**
 * A request the live host must answer: the shared session's stream, WebSocket upgrade, and control
 * requests (`/_aw/live`, below the app's base path too), and a read the browser streams live
 * (`x-aw-stream: live`).
 */
export function isLiveRequest(request: Request): boolean {
  return request.headers.get('x-aw-stream') === 'live' || new URL(request.url).pathname.endsWith('/_aw/live');
}

/**
 * Sends a live request to the appropriate live host shard/partition; returns null without the
 * binding, in which case the current isolate answers it directly.
 */
export function forwardLiveRequest(
  request: Request,
  env: unknown,
  binding: string,
  options?: CloudflareLiveOptions,
): Promise<Response> | null {
  const namespace = namespaceOf(env, binding);
  if (namespace === undefined) return null;
  const shards = resolveLiveShards(options?.shards);
  const partition = resolveLivePartition(options?.partition?.(request));
  let shard = 0;
  let forwarded = request;
  if (shards > 1) {
    const existing = shardFromSessionHeader(request.headers.get('x-aw-session'), shards);
    shard = existing ?? (nextShard++ % shards);
    if (existing === undefined) {
      const headers = new Headers(request.headers);
      headers.set(LIVE_SHARD_HEADER, String(shard));
      forwarded = new Request(request, { headers });
    }
  }
  const hostName = liveHostName(partition, shard, shards);
  const headers = new Headers(forwarded.headers);
  headers.set('x-aw-live-host', hostName);
  const target = shards === 1 && partition === undefined ? forwarded : new Request(forwarded, { headers });
  const response = namespace.getByName(hostName).fetch(target);
  if (partition !== undefined && recordPartitionedHost(namespace, hostName)) {
    const coordinator = namespace.getByName(liveHostName(undefined, 0, shards));
    if (typeof coordinator.registerHost === 'function') {
      const registered = Promise.resolve(coordinator.registerHost(hostName)).catch(() => {});
      return Promise.all([response, registered]).then(([res]) => res);
    }
  }
  return response;
}

let warnedMissing = false;

/**
 * The app's bus on Workers, through its live host(s). Undefined without the binding (a `wrangler.json`
 * written by hand): a live reader then hears only of changes made in its own isolate.
 */
export function cloudflareBus(
  env: unknown,
  binding: string,
  options?: CloudflareLiveOptions,
): LiveBus | undefined {
  // `serve()` runs at the Worker's global scope: only look for the binding here.
  if (namespaceOf(env, binding) === undefined) {
    if (!warnedMissing) {
      warnedMissing = true;
      warn({
        what: `The Worker has no Durable Object binding '${binding}'`,
        why: 'Live readers hear of changes made on the app\'s other Worker isolates through that binding, so without it each one hears only of changes made in its own.',
        fix: 'Deploy with the wrangler.json the build writes, which declares the binding, or add it to your own Wrangler config.',
        code: 'AW-W006',
      });
    }
    return undefined;
  }
  const shards = resolveLiveShards(options?.shards);
  const hasPartitions = options?.partition !== undefined;
  return {
    publish(message, partition) {
      const namespace = namespaceOf(env, binding)!;
      const clean = resolveLivePartition(partition);
      const current = insideLiveHost.getStore();
      if (clean !== undefined) {
        if (shards === 1) {
          const name = liveHostName(clean, 0, 1);
          if (current === true || current === name) return;
          return namespace.getByName(name).publish(message);
        }
        const sends: Promise<void>[] = [];
        for (let shard = 0; shard < shards; shard++) {
          const name = liveHostName(clean, shard, shards);
          if (current === name) continue;
          sends.push(namespace.getByName(name).publish(message));
        }
        return sends.length === 0 ? undefined : Promise.all(sends).then(() => undefined);
      }

      // Global invalidation (no partition): deliver to unpartitioned shards and, when the app
      // uses `live.partition`, also fan out to every registered active partitioned host.
      const baseTargets: string[] = [];
      for (let shard = 0; shard < shards; shard++) {
        baseTargets.push(liveHostName(undefined, shard, shards));
      }
      if (!hasPartitions) {
        if (shards === 1) {
          const name = baseTargets[0]!;
          if (current === true || current === name) return;
          return namespace.getByName(name).publish(message);
        }
        const sends: Promise<void>[] = [];
        for (const name of baseTargets) {
          if (current === name) continue;
          sends.push(namespace.getByName(name).publish(message));
        }
        return sends.length === 0 ? undefined : Promise.all(sends).then(() => undefined);
      }

      return (async () => {
        const targets = new Set<string>(baseTargets);
        for (const host of knownPartitionedHosts.get(namespace) ?? []) {
          targets.add(host);
        }
        const coordinatorName = liveHostName(undefined, 0, shards);
        const coordinator = namespace.getByName(coordinatorName);
        if (typeof coordinator.activeHosts === 'function') {
          try {
            const persisted = await coordinator.activeHosts();
            if (Array.isArray(persisted)) {
              for (const host of persisted) {
                if (typeof host === 'string' && host.startsWith('p:')) {
                  targets.add(host);
                  recordPartitionedHost(namespace, host);
                }
              }
            }
          } catch {
            // Fall back to isolate-known partitioned hosts if coordinator lookup fails.
          }
        }
        const sends: Promise<void>[] = [];
        for (const name of targets) {
          if (current === name || (shards === 1 && targets.size === 1 && current === true)) continue;
          sends.push(namespace.getByName(name).publish(message));
        }
        if (sends.length > 0) await Promise.all(sends);
      })();
    },
    subscribe(receive) {
      receivers.add(receive);
      return () => receivers.delete(receive);
    },
  };
}

type DurableObjectBase = new (state: never, env: never) => object;

interface Platform {
  readonly env: unknown;
  readonly executionCtx: unknown;
}

interface WorkerSocket extends WebSocket {
  accept(): void;
}

type SocketPair = new () => { 0: WebSocket; 1: WorkerSocket };

interface HibernatableState {
  acceptWebSocket?(ws: WebSocket, tags?: readonly string[]): void;
  getWebSockets?(tag?: string): WebSocket[];
  setWebSocketAutoResponse?(pair: unknown): void;
  storage?: {
    get<T = unknown>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
  };
}

const LIVE_WS_TAG = 'auwla-live';
const HOSTS_STORAGE_KEY = '__aw_partition_hosts';
const PING_FRAME = '{"event":"ping"}';
const PONG_FRAME = '{"event":"pong"}';
const RECONNECT_FRAME = '{"event":"reconnect","data":{}}';

/**
 * The live host's class, built on Workers' `DurableObject` so that `publish` is an RPC method
 * and `/_aw/live` WebSockets can hibernate between updates. `dispatch` runs the app.
 */
export function cloudflareLiveHost(
  Base: DurableObjectBase,
  dispatch: (request: Request, platform: Platform) => Promise<Response>,
): new (state: unknown, env: unknown) => object {
  const Host = Base as unknown as new (state: unknown, env: unknown) => object;
  return class AuwlaLiveHost extends Host {
    readonly #state: HibernatableState;
    readonly #platform: Platform;
    readonly #sockets = new WeakMap<WebSocket, LiveSocketController>();
    #hostName: string | true = true;
    #activeHosts: Set<string> | undefined;

    constructor(state: unknown, env: unknown) {
      super(state, env);
      this.#state = (state ?? {}) as HibernatableState;
      // The object's state keeps it running for work after a response (`after`), as a Worker's
      // `executionCtx` does.
      this.#platform = { env, executionCtx: state };
      // Let Cloudflare answer keep-alive pings at the edge without waking a hibernated DO.
      const AutoPair = Reflect.get(globalThis, 'WebSocketRequestResponsePair') as
        | (new (request: string, response: string) => unknown)
        | undefined;
      if (typeof this.#state.setWebSocketAutoResponse === 'function' && typeof AutoPair === 'function') {
        this.#state.setWebSocketAutoResponse(new AutoPair(PING_FRAME, PONG_FRAME));
      }
    }

    async fetch(request: Request): Promise<Response> {
      const hostTag = request.headers.get('x-aw-live-host');
      if (hostTag) this.#hostName = hostTag;

      if (isLiveSocketUpgrade(request)) {
        return insideLiveHost.run(this.#hostName, async () => {
          try {
            const attach = await prepareLiveSocket(request, incoming => dispatch(incoming, this.#platform));
            const Pair = Reflect.get(globalThis, 'WebSocketPair') as SocketPair;
            const pair = new Pair();
            const server = pair[1];
            const hibernatable = typeof this.#state.acceptWebSocket === 'function';
            if (hibernatable) {
              this.#state.acceptWebSocket!(server, [LIVE_WS_TAG]);
            } else {
              server.accept();
            }
            const controller = attach({
              send: (text) => server.send(text),
              close: (code, reason) => server.close(code, reason),
              hibernatable,
            });
            this.#sockets.set(server, controller);
            if (!hibernatable) {
              server.addEventListener('message', (event) => {
                if (typeof event.data === 'string') controller.onMessage(event.data);
                else server.close(1003, 'Live messages must be JSON text');
              });
              server.addEventListener('close', () => {
                this.#sockets.delete(server);
                controller.onClose();
              });
              server.addEventListener('error', () => {
                this.#sockets.delete(server);
                controller.onClose();
                try { server.close(1011, 'Live transport failed'); } catch {}
              });
            }
            const init: ResponseInit & { webSocket: WebSocket } = { status: 101, webSocket: pair[0] };
            return new Response(null, init);
          } catch (error) {
            if (error instanceof Response) return error;
            console.error('[auwla] Live WebSocket upgrade failed', error);
            return new Response('Live WebSocket upgrade failed', { status: 500 });
          }
        });
      }

      return insideLiveHost.run(this.#hostName, () => dispatch(request, this.#platform));
    }

    webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
      insideLiveHost.run(this.#hostName, () => {
        const controller = this.#sockets.get(ws);
        if (controller === undefined) {
          // Woken from hibernation after in-memory subscriptions were evicted: tell the client to
          // reconnect immediately with zero backoff so it restores full baselines cleanly.
          try {
            ws.send(RECONNECT_FRAME);
            ws.close(1012, 'Live host woke from hibernation');
          } catch {}
          return;
        }
        if (typeof message === 'string') controller.onMessage(message);
        else {
          this.#sockets.delete(ws);
          controller.onClose();
          try { ws.close(1003, 'Live messages must be JSON text'); } catch {}
        }
      });
    }

    webSocketClose(ws: WebSocket): void {
      const controller = this.#sockets.get(ws);
      this.#sockets.delete(ws);
      controller?.onClose();
    }

    webSocketError(ws: WebSocket): void {
      const controller = this.#sockets.get(ws);
      this.#sockets.delete(ws);
      controller?.onClose();
      try { ws.close(1011, 'Live transport failed'); } catch {}
    }

    /** A message another isolate published: to the app's hub, as any bus delivers one. */
    publish(message: string): void {
      insideLiveHost.run(this.#hostName, () => {
        for (const receive of [...receivers]) receive(message);
        // Wake any sockets that survived DO hibernation so they re-subscribe and receive updates.
        if (typeof this.#state.getWebSockets === 'function') {
          for (const ws of this.#state.getWebSockets(LIVE_WS_TAG)) {
            if (!this.#sockets.has(ws)) {
              try {
                ws.send(RECONNECT_FRAME);
                ws.close(1012, 'Live host woke from hibernation');
              } catch {}
            }
          }
        }
      });
    }

    async #loadHosts(): Promise<Set<string>> {
      if (this.#activeHosts !== undefined) return this.#activeHosts;
      const stored = typeof this.#state.storage?.get === 'function'
        ? await this.#state.storage.get<string[]>(HOSTS_STORAGE_KEY).catch(() => undefined)
        : undefined;
      this.#activeHosts = new Set(Array.isArray(stored) ? stored.filter((v): v is string => typeof v === 'string') : []);
      return this.#activeHosts;
    }

    async registerHost(hostName: string): Promise<void> {
      if (!hostName.startsWith('p:')) return;
      const hosts = await this.#loadHosts();
      if (hosts.has(hostName)) return;
      hosts.add(hostName);
      if (typeof this.#state.storage?.put === 'function') {
        await this.#state.storage.put(HOSTS_STORAGE_KEY, [...hosts]).catch(() => {});
      }
    }

    async unregisterHost(hostName: string): Promise<void> {
      const hosts = await this.#loadHosts();
      if (!hosts.delete(hostName)) return;
      if (typeof this.#state.storage?.put === 'function') {
        await this.#state.storage.put(HOSTS_STORAGE_KEY, [...hosts]).catch(() => {});
      }
    }

    async activeHosts(): Promise<string[]> {
      return [...await this.#loadHosts()];
    }
  };
}
