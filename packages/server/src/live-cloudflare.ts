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
import { runWithLiveHost } from './live';
import { resolveLivePartition, type LiveBus } from './live-bus';
import {
  isLiveSocketUpgrade,
  LIVE_CONTROL_MAX_BODY,
  LIVE_HOST_HEADER,
  LIVE_PARTITION_HEADER,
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

const LIVE_COORDINATOR_HEADER = 'x-aw-live-coordinator';
const LIVE_BINDING_HEADER = 'x-aw-live-binding';
const LIVE_MANAGED_HEADER = 'x-aw-live-managed';

/**
 * Parse the shard index and optional inferred partition stamped into a live session id
 * (`aw<shard>~<partition>~<uuid>` or `aw<shard>-<uuid>`).
 */
function routingFromSessionHeader(
  token: string | null,
  shards: number,
): { readonly shard?: number; readonly partition?: string } {
  if (token === null) return {};
  const partitioned = /^aw(\d{1,4})~([a-zA-Z0-9._:-]{1,64})~/.exec(token);
  if (partitioned !== null) {
    const shard = Number(partitioned[1]);
    return {
      ...(Number.isSafeInteger(shard) && shard >= 0 && shard < shards ? { shard } : {}),
      partition: resolveLivePartition(partitioned[2]),
    };
  }
  const match = /^aw(\d{1,4})-/.exec(token);
  if (match === null) return {};
  const shard = Number(match[1]);
  return Number.isSafeInteger(shard) && shard >= 0 && shard < shards ? { shard } : {};
}

/**
 * When `live.partition` depends on a read's URL (e.g. `?tenant=acme`) rather than the `/_aw/live`
 * session request itself, read an initial `POST /_aw/live` body once up to `LIVE_CONTROL_MAX_BODY`
 * (64 KiB) without `request.clone()` teeing. Returns the buffered body to forward (or a bounded
 * oversized placeholder if the client exceeded 64 KiB) plus the inferred common partition, if any.
 */
async function readBoundedSessionPartition(
  request: Request,
  partitionFn: (request: Request) => string | undefined,
): Promise<{ readonly partition?: string; readonly body?: Uint8Array<ArrayBuffer> }> {
  if (request.method !== 'POST' || !new URL(request.url).pathname.endsWith('/_aw/live')) {
    return {};
  }
  if (request.headers.get('x-aw-session') !== null || request.headers.get('x-aw-multiplex') !== '1') {
    return {};
  }
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    return {};
  }
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null && Number(declaredLength) > LIVE_CONTROL_MAX_BODY) {
    return {};
  }
  if (!request.body) return {};

  const reader = request.body.getReader();
  let length = 0;
  const chunks: Uint8Array[] = [];
  let exceeded = false;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > LIVE_CONTROL_MAX_BODY) {
        exceeded = true;
        break;
      }
      chunks.push(next.value);
    }
  } catch {
    return {};
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (exceeded) {
    // Stop reading immediately past the 64 KiB cap; forward a minimal >64 KiB body so the DO
    // still runs origin checks and returns the standard 400 without pulling more client bytes.
    return { body: new Uint8Array(LIVE_CONTROL_MAX_BODY + 1) };
  }

  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { body: bytes };
  }
  if (parsed === null || typeof parsed !== 'object') return { body: bytes };
  const subscribe = (parsed as { subscribe?: unknown }).subscribe;
  if (!Array.isArray(subscribe) || subscribe.length === 0) return { body: bytes };

  let common: string | undefined;
  for (const item of subscribe) {
    const url = (item as { url?: unknown } | null)?.url;
    if (typeof url !== 'string') return { body: bytes };
    let resolvedUrl: URL;
    try {
      resolvedUrl = new URL(url, request.url);
    } catch {
      return { body: bytes };
    }
    const next = resolveLivePartition(partitionFn(new Request(resolvedUrl, { headers: request.headers })));
    if (next === undefined) return { body: bytes };
    if (common === undefined) common = next;
    else if (common !== next) return { body: bytes };
  }
  return { partition: common, body: bytes };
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
  const directPartition = resolveLivePartition(options?.partition?.(request));
  const fromSession = routingFromSessionHeader(request.headers.get('x-aw-session'), shards);

  const dispatchToHost = async (partition: string | undefined, bufferedBody?: Uint8Array<ArrayBuffer>): Promise<Response> => {
    let shard = 0;
    const headers = new Headers(request.headers);
    if (shards > 1) {
      shard = fromSession.shard ?? (nextShard++ % shards);
      if (fromSession.shard === undefined) {
        headers.set(LIVE_SHARD_HEADER, String(shard));
      }
    }
    const hostName = liveHostName(partition, shard, shards);
    const coordinatorName = liveHostName(undefined, 0, shards);
    headers.set(LIVE_HOST_HEADER, hostName);
    headers.set(LIVE_COORDINATOR_HEADER, coordinatorName);
    headers.set(LIVE_BINDING_HEADER, binding);
    if (partition !== undefined) headers.set(LIVE_PARTITION_HEADER, partition);
    else headers.delete(LIVE_PARTITION_HEADER);

    const target = bufferedBody === undefined
      ? new Request(request, { headers })
      : new Request(request.url, { method: request.method, headers, body: bufferedBody, signal: request.signal });
    const response = await namespace.getByName(hostName).fetch(target);

    // Real `AuwlaLiveHost` manages its own register/unregister lifecycle (marking SSE responses with
    // `x-aw-live-managed: 1` and registering WS upgrades before returning 101). Fall back to
    // isolate-side registration only for lightweight simulated DO stubs in unit tests.
    if (partition !== undefined && response.status !== 101 && !response.headers.has(LIVE_MANAGED_HEADER)) {
      if (recordPartitionedHost(namespace, hostName)) {
        const coordinator = namespace.getByName(coordinatorName);
        if (typeof coordinator.registerHost === 'function') {
          await Promise.resolve(coordinator.registerHost(hostName)).catch(() => {});
        }
      }
    }
    if (response.headers.has(LIVE_MANAGED_HEADER)) {
      const cleanHeaders = new Headers(response.headers);
      cleanHeaders.delete(LIVE_MANAGED_HEADER);
      const body = response.status === 204 || response.status === 205 || response.status === 304 ? null : response.body;
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: cleanHeaders,
      });
    }
    return response;
  };

  const resolvedPartition = directPartition ?? fromSession.partition;
  if (resolvedPartition === undefined && options?.partition !== undefined) {
    return readBoundedSessionPartition(request, options.partition).then(({ partition, body }) => dispatchToHost(partition, body));
  }
  return dispatchToHost(resolvedPartition);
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
        const coordinatorName = liveHostName(undefined, 0, shards);
        const coordinator = namespace.getByName(coordinatorName);
        let usedAuthoritative = false;
        if (typeof coordinator.activeHosts === 'function') {
          try {
            const persisted = await coordinator.activeHosts();
            if (Array.isArray(persisted)) {
              usedAuthoritative = true;
              for (const host of persisted) {
                if (typeof host === 'string' && host.startsWith('p:')) {
                  targets.add(host);
                }
              }
            }
          } catch {
            // Fall back to isolate-known partitioned hosts if coordinator lookup fails.
          }
        }
        if (!usedAuthoritative) {
          for (const host of knownPartitionedHosts.get(namespace) ?? []) {
            targets.add(host);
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
  serializeAttachment?(attachment: unknown): void;
  deserializeAttachment?(): unknown;
}

interface HostRegistrationMeta {
  readonly hostName: string;
  readonly coordinatorName: string;
  readonly bindingName: string;
}

function asHostMeta(value: unknown): HostRegistrationMeta | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const record = value as Partial<HostRegistrationMeta>;
  if (
    typeof record.hostName === 'string' && record.hostName.startsWith('p:')
    && typeof record.coordinatorName === 'string' && record.coordinatorName !== ''
    && typeof record.bindingName === 'string' && record.bindingName !== ''
  ) {
    return {
      hostName: record.hostName,
      coordinatorName: record.coordinatorName,
      bindingName: record.bindingName,
    };
  }
  return undefined;
}

type SocketPair = new () => { 0: WebSocket; 1: WorkerSocket };

interface HibernatableState {
  acceptWebSocket?(ws: WebSocket, tags?: readonly string[]): void;
  getWebSockets?(tag?: string): WebSocket[];
  setWebSocketAutoResponse?(pair: unknown): void;
  waitUntil?(promise: Promise<unknown>): void;
  storage?: {
    get<T = unknown>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    delete?(key: string): Promise<boolean | void>;
  };
}

const LIVE_WS_TAG = 'auwla-live';
const HOSTS_STORAGE_KEY = '__aw_partition_hosts';
const HOST_META_STORAGE_KEY = '__aw_host_meta';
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
    readonly #openSockets = new Set<WebSocket>();
    #hostName: string | true = true;
    #coordinatorName: string | undefined;
    #bindingName: string | undefined;
    #activeStreams = 0;
    #pendingConnections = 0;
    #registered = false;
    /** Serializes register/unregister RPCs so a reconnect during an in-flight unregister always re-registers. */
    #lifecycle: Promise<void> = Promise.resolve();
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

    #isIdle(closingSocket?: WebSocket): boolean {
      if (this.#activeStreams > 0 || this.#openSockets.size > 0 || this.#pendingConnections > 0) return false;
      if (typeof this.#state.getWebSockets === 'function') {
        const remaining = this.#state.getWebSockets(LIVE_WS_TAG).filter((ws) => ws !== closingSocket);
        if (remaining.length > 0) return false;
      }
      return true;
    }

    #enqueueLifecycle(step: () => Promise<void>): Promise<void> {
      const next = this.#lifecycle.then(step, step);
      this.#lifecycle = next.catch(() => {});
      return next;
    }

    async #ensureRegistered(): Promise<void> {
      if (typeof this.#hostName !== 'string' || !this.#hostName.startsWith('p:')) return;
      if (this.#coordinatorName === undefined || this.#bindingName === undefined) return;
      const meta: HostRegistrationMeta = {
        hostName: this.#hostName,
        coordinatorName: this.#coordinatorName,
        bindingName: this.#bindingName,
      };
      await this.#enqueueLifecycle(async () => {
        if (this.#registered || this.#isIdle()) return;
        const coordinator = namespaceOf(this.#platform.env, meta.bindingName)?.getByName(meta.coordinatorName);
        if (typeof coordinator?.registerHost !== 'function') return;
        const persisted = typeof this.#state.storage?.put === 'function'
          ? Promise.resolve(this.#state.storage.put(HOST_META_STORAGE_KEY, meta)).catch(() => {})
          : Promise.resolve();
        // Retry once on transient coordinator RPC failures; if registration still fails, propagate
        // so the stream/socket fails closed with 503 (triggering client retry) instead of silently
        // opening a reader that will never hear global invalidations.
        try {
          await persisted;
          try {
            await coordinator.registerHost(meta.hostName);
          } catch {
            await coordinator.registerHost(meta.hostName);
          }
          this.#registered = true;
        } catch (error) {
          this.#registered = false;
          throw error;
        }
      });
    }

    async #unregisterWithMeta(meta: HostRegistrationMeta, closingSocket?: WebSocket): Promise<void> {
      if (!this.#isIdle(closingSocket)) return;
      const coordinator = namespaceOf(this.#platform.env, meta.bindingName)?.getByName(meta.coordinatorName);
      if (typeof coordinator?.unregisterHost !== 'function') return;
      try {
        await coordinator.unregisterHost(meta.hostName);
      } catch {
        // Keep persisted metadata and `#registered` intact so the next idle `publish()` retries.
        return;
      }
      this.#registered = false;
      if (!this.#isIdle(closingSocket)) {
        // A new reader connected while `unregisterHost` was in flight: keep persisted metadata so
        // the queued `#ensureRegistered()` (or an immediate fallback) restores registration cleanly.
        return;
      }
      if (typeof this.#state.storage?.delete === 'function') {
        await Promise.resolve(this.#state.storage.delete(HOST_META_STORAGE_KEY)).catch(() => {});
      }
    }

    #maybeUnregister(closingSocket?: WebSocket, force = false): void {
      if (!this.#isIdle(closingSocket)) return;

      const inlineMeta: HostRegistrationMeta | undefined =
        typeof this.#hostName === 'string' && this.#hostName.startsWith('p:')
        && this.#coordinatorName !== undefined && this.#bindingName !== undefined
          ? { hostName: this.#hostName, coordinatorName: this.#coordinatorName, bindingName: this.#bindingName }
          : asHostMeta((closingSocket as WorkerSocket | undefined)?.deserializeAttachment?.());

      // Fast path when in-memory metadata or socket attachment is available.
      if (inlineMeta !== undefined) {
        const work = this.#enqueueLifecycle(async () => {
          if (!force && !this.#registered && typeof this.#hostName === 'string') return;
          await this.#unregisterWithMeta(inlineMeta, closingSocket);
        });
        this.#state.waitUntil?.(work);
        return;
      }

      // Woke from hibernation on a fresh DO instance with empty in-memory fields: recover
      // registration metadata from Durable Object storage before unregistering.
      if (typeof this.#state.storage?.get !== 'function') return;
      const work = this.#enqueueLifecycle(async () => {
        if (!this.#isIdle(closingSocket)) return;
        const stored = await Promise.resolve(this.#state.storage!.get<HostRegistrationMeta>(HOST_META_STORAGE_KEY)).catch(() => undefined);
        const meta = asHostMeta(stored);
        if (meta === undefined) return;
        await this.#unregisterWithMeta(meta, closingSocket);
      });
      this.#state.waitUntil?.(work);
    }

    #runInHost<T>(work: () => T): T {
      const name = typeof this.#hostName === 'string' ? this.#hostName : undefined;
      return insideLiveHost.run(this.#hostName, () => runWithLiveHost(name, work));
    }

    async fetch(request: Request): Promise<Response> {
      const hostTag = request.headers.get(LIVE_HOST_HEADER);
      if (hostTag) this.#hostName = hostTag;
      const coordinatorTag = request.headers.get(LIVE_COORDINATOR_HEADER);
      if (coordinatorTag) this.#coordinatorName = coordinatorTag;
      const bindingTag = request.headers.get(LIVE_BINDING_HEADER);
      if (bindingTag) this.#bindingName = bindingTag;

      if (isLiveSocketUpgrade(request)) {
        return this.#runInHost(async () => {
          this.#pendingConnections++;
          let attach: Awaited<ReturnType<typeof prepareLiveSocket>> | undefined;
          let attached = false;
          try {
            attach = await prepareLiveSocket(request, incoming => dispatch(incoming, this.#platform));
            try {
              await this.#ensureRegistered();
            } catch {
              attach.cancel();
              return new Response('Live host registration failed', {
                status: 503,
                headers: { [LIVE_MANAGED_HEADER]: '1' },
              });
            }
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
            attached = true;
            this.#sockets.set(server, controller);
            this.#openSockets.add(server);
            if (
              typeof server.serializeAttachment === 'function'
              && typeof this.#hostName === 'string' && this.#hostName.startsWith('p:')
              && this.#coordinatorName !== undefined && this.#bindingName !== undefined
            ) {
              try {
                server.serializeAttachment({
                  hostName: this.#hostName,
                  coordinatorName: this.#coordinatorName,
                  bindingName: this.#bindingName,
                });
              } catch {}
            }
            if (!hibernatable) {
              server.addEventListener('message', (event) => {
                if (typeof event.data === 'string') controller.onMessage(event.data);
                else server.close(1003, 'Live messages must be JSON text');
              });
              server.addEventListener('close', () => {
                this.#sockets.delete(server);
                this.#openSockets.delete(server);
                controller.onClose();
                this.#maybeUnregister(server);
              });
              server.addEventListener('error', () => {
                this.#sockets.delete(server);
                this.#openSockets.delete(server);
                controller.onClose();
                try { server.close(1011, 'Live transport failed'); } catch {}
                this.#maybeUnregister(server);
              });
            }
            const init: ResponseInit & { webSocket: WebSocket } = { status: 101, webSocket: pair[0] };
            return new Response(null, init);
          } catch (error) {
            if (!attached) attach?.cancel();
            if (error instanceof Response) return error;
            console.error('[auwla] Live WebSocket upgrade failed', error);
            return new Response('Live WebSocket upgrade failed', { status: 500 });
          } finally {
            this.#pendingConnections = Math.max(0, this.#pendingConnections - 1);
          }
        });
      }

      const response = await this.#runInHost(() => dispatch(request, this.#platform));
      const isStream = response.ok
        && response.body !== null
        && (response.headers.get('content-type')?.includes('text/event-stream') === true);
      if (!isStream || typeof this.#hostName !== 'string' || !this.#hostName.startsWith('p:')) {
        const headers = new Headers(response.headers);
        headers.set(LIVE_MANAGED_HEADER, '1');
        const body = response.status === 204 || response.status === 205 || response.status === 304 ? null : response.body;
        return new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      }

      this.#activeStreams++;
      try {
        await this.#ensureRegistered();
      } catch {
        this.#activeStreams = Math.max(0, this.#activeStreams - 1);
        await response.body.cancel().catch(() => {});
        return new Response('Live host registration failed', {
          status: 503,
          headers: { [LIVE_MANAGED_HEADER]: '1' },
        });
      }
      const sourceReader = response.body.getReader();
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        request.signal.removeEventListener('abort', onAbort);
        this.#activeStreams = Math.max(0, this.#activeStreams - 1);
        this.#maybeUnregister();
      };
      const onAbort = () => {
        release();
        void sourceReader.cancel().catch(() => {});
      };
      request.signal.addEventListener('abort', onAbort, { once: true });
      if (request.signal.aborted) onAbort();

      // Pump via `start()` rather than `pull()` so `cancel()` fires immediately on client
      // disconnect instead of blocking behind an in-flight `sourceReader.read()` heartbeat wait.
      const trackedBody = new ReadableStream<Uint8Array>({
        start(controller) {
          void (async () => {
            try {
              for (;;) {
                const next = await sourceReader.read();
                if (next.done) {
                  release();
                  try { controller.close(); } catch {}
                  return;
                }
                if (released) return;
                controller.enqueue(next.value);
              }
            } catch (error) {
              release();
              try { controller.error(error); } catch {}
            }
          })();
        },
        async cancel(reason) {
          release();
          await sourceReader.cancel(reason).catch(() => {});
        },
      });
      const headers = new Headers(response.headers);
      headers.set(LIVE_MANAGED_HEADER, '1');
      return new Response(trackedBody, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
      this.#runInHost(() => {
        const controller = this.#sockets.get(ws);
        if (controller === undefined) {
          // Woken from hibernation after in-memory subscriptions were evicted: tell the client to
          // reconnect immediately with zero backoff so it restores full baselines cleanly.
          try {
            ws.send(RECONNECT_FRAME);
            ws.close(1012, 'Live host woke from hibernation');
          } catch {}
          this.#maybeUnregister(ws, true);
          return;
        }
        if (typeof message === 'string') controller.onMessage(message);
        else {
          this.#sockets.delete(ws);
          this.#openSockets.delete(ws);
          controller.onClose();
          try { ws.close(1003, 'Live messages must be JSON text'); } catch {}
          this.#maybeUnregister(ws);
        }
      });
    }

    webSocketClose(ws: WebSocket): void {
      const controller = this.#sockets.get(ws);
      this.#sockets.delete(ws);
      this.#openSockets.delete(ws);
      controller?.onClose();
      this.#maybeUnregister(ws);
    }

    webSocketError(ws: WebSocket): void {
      const controller = this.#sockets.get(ws);
      this.#sockets.delete(ws);
      this.#openSockets.delete(ws);
      controller?.onClose();
      try { ws.close(1011, 'Live transport failed'); } catch {}
      this.#maybeUnregister(ws);
    }

    /** A message another isolate published: to the app's hub, as any bus delivers one. */
    publish(message: string): void {
      this.#runInHost(() => {
        for (const receive of [...receivers]) receive(message);
        // Wake any sockets that survived DO hibernation so they re-subscribe and receive updates.
        let wokeAny = false;
        if (typeof this.#state.getWebSockets === 'function') {
          for (const ws of this.#state.getWebSockets(LIVE_WS_TAG)) {
            if (!this.#sockets.has(ws)) {
              wokeAny = true;
              try {
                ws.send(RECONNECT_FRAME);
                ws.close(1012, 'Live host woke from hibernation');
              } catch {}
            }
          }
        }
        if (wokeAny || (this.#activeStreams === 0 && this.#openSockets.size === 0)) {
          this.#maybeUnregister(undefined, true);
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
