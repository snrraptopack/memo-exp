import { matchesSocket, type SocketDispatch } from './host';
import { createSocketRooms } from './room';
import { discardPreparedSocket, prepareSocket, probeSocketRoom } from './upgrade';
import { resolveLivePartition } from '../live-bus';

export { matchesSocket as matchesCloudflareSocket } from './host';

export interface CloudflareSocketRoutingOptions {
  /** Optional tenant/workspace partition derived from each request. */
  readonly partition?: (request: Request) => string | undefined;
  /**
   * How `AuwlaWebSocketHost` Durable Objects are addressed on Cloudflare Workers:
   * - `'per-room'`: routes each WebSocket room (as returned by the function's `live()` key) to its own DO.
   * - `(request) => string | undefined`: custom Durable Object host key per upgrade.
   * - `'single'` (default): one DO per partition (or `'application'` when unpartitioned).
   */
  readonly socketHost?: 'single' | 'per-room' | ((request: Request) => string | undefined);
}

interface DurableNamespace {
  getByName(name: string): { fetch(request: Request): Promise<Response> };
}

/** Deterministic `AuwlaWebSocketHost` Durable Object name for a WebSocket upgrade request. */
export function cloudflareSocketHostName(
  request: Request,
  options?: CloudflareSocketRoutingOptions,
  resolvedRoom?: string,
): string {
  const partition = resolveLivePartition(options?.partition?.(request));
  const mode = options?.socketHost ?? 'single';
  let roomKey: string | undefined;
  if (typeof mode === 'function') {
    const custom = mode(request);
    if (custom !== undefined && custom !== '') roomKey = custom;
  } else if (mode === 'per-room') {
    if (resolvedRoom !== undefined && resolvedRoom !== '') {
      // `resolvedRoom` is already produced by `server-function-routes.ts` from `definition.id`
      // and `scopedLiveKey(definition.live(...), partition)`, so it includes the partition.
      return `ws:${resolvedRoom}`;
    }
    const url = new URL(request.url);
    const params = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
    const query = params.length === 0 ? '' : `?${new URLSearchParams(params).toString()}`;
    roomKey = `${url.pathname}${query}`;
  }
  if (roomKey !== undefined) {
    return partition === undefined ? `ws:${roomKey}` : `ws:${partition}:${roomKey}`;
  }
  return partition === undefined ? 'application' : `p:${partition}`;
}

export async function forwardCloudflareSocket(
  request: Request,
  env: unknown,
  binding: string,
  options?: CloudflareSocketRoutingOptions,
  dispatch?: (request: Request) => Promise<Response>,
): Promise<Response> {
  const namespace = (env as Record<string, DurableNamespace> | undefined)?.[binding];
  if (namespace === undefined) {
    const pathname = new URL(request.url).pathname;
    console.error(
      `[auwla] WebSocket upgrade for '${pathname}' failed: missing Durable Object binding '${binding}' (AuwlaWebSocketHost). `
        + `Bind '${binding}' in your Cloudflare configuration (or restart dev after adding your first websocket server function).`,
    );
    return new Response(`Missing WebSocket Durable Object binding '${binding}'`, { status: 503 });
  }
  let resolvedRoom: string | undefined;
  let effectiveOptions = options;
  if (options?.socketHost === 'per-room' && dispatch !== undefined) {
    const probed = await probeSocketRoom(request, dispatch);
    if ('response' in probed) return probed.response;
    if ('fallback' in probed) {
      effectiveOptions = { partition: options.partition, socketHost: 'single' };
    } else {
      resolvedRoom = probed.room;
    }
  }
  return namespace.getByName(cloudflareSocketHostName(request, effectiveOptions, resolvedRoom)).fetch(request);
}

interface WorkerSocket extends WebSocket {
  accept(): void;
}

type SocketPair = new () => { 0: WebSocket; 1: WorkerSocket };

interface Platform {
  readonly env: unknown;
  readonly executionCtx: unknown;
}

/** A Durable Object keeps room peers together across Worker isolates. Its sockets
 * stay awake because handler sessions can close over their server context. */
export function cloudflareSocketHost(
  dispatch: SocketDispatch,
  endpoints: readonly string[],
): new (state: unknown, env: unknown) => { fetch(request: Request): Promise<Response> } {
  const paths = new Set(endpoints);
  return class AuwlaWebSocketHost {
    readonly #rooms = createSocketRooms();
    readonly #platform: Platform;

    constructor(state: unknown, env: unknown) {
      this.#platform = { env, executionCtx: state };
    }

    async fetch(request: Request): Promise<Response> {
      if (!matchesSocket(request, paths)) return new Response('Not Found', { status: 404 });

      let rollback: (() => void | Promise<void>) | undefined;
      try {
        const { prepared, headers } = await prepareSocket(request, incoming => dispatch(incoming, this.#platform));
        rollback = () => discardPreparedSocket(prepared);
        const Pair = Reflect.get(globalThis, 'WebSocketPair') as SocketPair;
        const pair = new Pair();
        const server = pair[1];
        server.accept();

        // Finish the native handshake before handing the session to the room.
        const init: ResponseInit & { webSocket: WebSocket } = { status: 101, webSocket: pair[0], headers };
        const response = new Response(null, init);
        const connection = this.#rooms.open(prepared, server);
        const close = () => this.#rooms.close(connection);
        rollback = close;
        server.addEventListener('message', event => {
          if (typeof event.data === 'string') this.#rooms.message(connection, event.data);
          else server.close(1003, 'WebSocket messages must be JSON text');
        });
        server.addEventListener('close', close);
        server.addEventListener('error', () => {
          close();
          server.close(1011, 'WebSocket transport failed');
        });

        return response;
      } catch (error) {
        await rollback?.();
        if (error instanceof Response) return error;
        console.error('[auwla] WebSocket upgrade failed', error);
        return new Response('WebSocket upgrade failed', { status: 500 });
      }
    }
  };
}
