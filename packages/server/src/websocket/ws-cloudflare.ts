import { matchesSocket, type SocketDispatch } from './host';
import { createSocketRooms } from './room';
import { prepareSocket } from './upgrade';
import { resolveLivePartition } from '../live-bus';

export { matchesSocket as matchesCloudflareSocket } from './host';

export interface CloudflareSocketRoutingOptions {
  /** Optional tenant/workspace partition derived from each request. */
  readonly partition?: (request: Request) => string | undefined;
  /**
   * How `MemoizedWebSocketHost` Durable Objects are addressed on Cloudflare Workers:
   * - `'per-room'`: routes each WebSocket endpoint + normalized query arguments to its own DO.
   * - `(request) => string | undefined`: custom Durable Object host key per upgrade.
   * - `'single'` (default): one DO per partition (or `'application'` when unpartitioned).
   */
  readonly socketHost?: 'single' | 'per-room' | ((request: Request) => string | undefined);
}

interface DurableNamespace {
  getByName(name: string): { fetch(request: Request): Promise<Response> };
}

/** Deterministic `MemoizedWebSocketHost` Durable Object name for a WebSocket upgrade request. */
export function cloudflareSocketHostName(
  request: Request,
  options?: CloudflareSocketRoutingOptions,
): string {
  const partition = resolveLivePartition(options?.partition?.(request));
  const mode = options?.socketHost ?? 'single';
  let roomKey: string | undefined;
  if (typeof mode === 'function') {
    const custom = mode(request);
    if (custom !== undefined && custom !== '') roomKey = custom;
  } else if (mode === 'per-room') {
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

export function forwardCloudflareSocket(
  request: Request,
  env: unknown,
  binding: string,
  options?: CloudflareSocketRoutingOptions,
): Promise<Response> {
  const namespace = (env as Record<string, DurableNamespace> | undefined)?.[binding];
  if (namespace === undefined) {
    const pathname = new URL(request.url).pathname;
    console.error(
      `[auwla] WebSocket upgrade for '${pathname}' failed: missing Durable Object binding '${binding}' (MemoizedWebSocketHost). `
        + `Bind '${binding}' in your Cloudflare configuration (or restart dev after adding your first websocket server function).`,
    );
    return Promise.resolve(new Response(`Missing WebSocket Durable Object binding '${binding}'`, { status: 503 }));
  }
  return namespace.getByName(cloudflareSocketHostName(request, options)).fetch(request);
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
  return class MemoizedWebSocketHost {
    readonly #rooms = createSocketRooms();
    readonly #platform: Platform;

    constructor(state: unknown, env: unknown) {
      this.#platform = { env, executionCtx: state };
    }

    async fetch(request: Request): Promise<Response> {
      if (!matchesSocket(request, paths)) return new Response('Not Found', { status: 404 });

      try {
        const { prepared, headers } = await prepareSocket(request, incoming => dispatch(incoming, this.#platform));
        const Pair = Reflect.get(globalThis, 'WebSocketPair') as SocketPair;
        const pair = new Pair();
        const server = pair[1];
        server.accept();

        const connection = this.#rooms.open(prepared, server);
        server.addEventListener('message', event => {
          if (typeof event.data === 'string') this.#rooms.message(connection, event.data);
          else server.close(1003, 'WebSocket messages must be JSON text');
        });
        server.addEventListener('close', () => this.#rooms.close(connection));
        server.addEventListener('error', () => {
          this.#rooms.close(connection);
          server.close(1011, 'WebSocket transport failed');
        });

        const response: ResponseInit & { webSocket: WebSocket } = { status: 101, webSocket: pair[0], headers };
        return new Response(null, response);
      } catch (error) {
        if (error instanceof Response) return error;
        console.error('[auwla] WebSocket upgrade failed', error);
        return new Response('WebSocket upgrade failed', { status: 500 });
      }
    }
  };
}
