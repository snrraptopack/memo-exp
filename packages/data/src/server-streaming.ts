/**
 * Lightweight server-side streaming & WebSocket facades used by SSR bundles.
 *
 * Keeps browser SSE multiplexing, live JSON-patch baselines, reconnect timers,
 * diagnostics, and the WebSocket client out of server/Worker bundles.
 */
import { getActiveDataRuntime } from './active-runtime';
import { installActiveDataRestoration } from './active-restoration';
import { RequestError, rejectedTransport } from './errors';
import { installLiveProtection } from './live-protocol';
import { liveStamp, updateStamps, type LiveStamp } from './live-stamps';
import { decodeResponse } from './request-exec';
import { enableRequestEncoding } from './request-encoding';
import { responseStreamDecoder } from './response-decoder';
import { fetchStoreForRuntime, type CoreDataRuntime } from './runtime-core';
import { notifyDataRuntimeProgress } from './runtime-lifetime';
import { validateValue } from './schema';
import { registerSocketTracker, type SocketConnection } from './socket-tracker';
import type { FetchEnvironment } from './resource';
import type { FetchOptions, ResolvedValue } from './types';

function serverStreamTransport(
  environment: FetchEnvironment,
  runtime: CoreDataRuntime,
): NonNullable<FetchEnvironment['stream']> {
  return async (descriptor, signal, delivery) => {
    const headers = new Headers(descriptor.headers);
    const pageDecoder = responseStreamDecoder(descriptor.schema);
    const isPage = descriptor.stream === 'page';
    headers.set('x-aw-stream', isPage ? 'page' : 'snapshot');
    headers.delete('x-aw-live-patches');
    if (isPage && pageDecoder !== undefined) {
      headers.set('x-aw-page-stream', '1');
    }

    const response = await environment.fetch()(descriptor.url, {
      method: descriptor.method,
      headers,
      body: descriptor.body,
      signal,
    }).then(undefined, rejectedTransport);

    if (!response.ok) {
      await decodeResponse(response, descriptor.schema);
      throw new RequestError(`Streaming request failed with status ${response.status}`, {
        kind: 'http',
        status: response.status,
      });
    }

    if (descriptor.stream === 'page') {
      delivery.updates(updateStamps(response.headers.get('x-aw-updates')));
      delivery.state(true);
      let last: unknown;
      if (response.headers.get('x-aw-page') === '2' && pageDecoder) {
        for await (const input of pageDecoder(response, signal)) {
          const decoded = descriptor.schema ? await validateValue(descriptor.schema, input) : input;
          if (!signal.aborted) {
            last = decoded;
            delivery.value(decoded);
            notifyDataRuntimeProgress(runtime);
          }
        }
      } else {
        last = await decodeResponse(response, descriptor.schema);
        delivery.value(last);
        notifyDataRuntimeProgress(runtime);
      }
      signal.throwIfAborted();
      delivery.state(false);
      return last;
    }

    const data = await decodeResponse(response, descriptor.schema);
    let stamp: LiveStamp | undefined;
    try {
      stamp = liveStamp(JSON.parse(response.headers.get('x-aw-live') ?? 'null'));
    } catch {
      stamp = undefined;
    }
    delivery.value(data, stamp);
    notifyDataRuntimeProgress(runtime);
    delivery.state(false);
    return data;
  };
}

/** Server-build facade for live and generator server functions (snapshot-only during SSR). */
export function createServerStreamingSource<T>(
  target: string,
  options: FetchOptions,
  mode: 'live' | 'generator' | 'page',
): ResolvedValue<T> {
  installLiveProtection();
  installActiveDataRestoration();
  const runtime = enableRequestEncoding(getActiveDataRuntime());
  const environment = fetchStoreForRuntime(runtime).environment;
  environment.stream ??= serverStreamTransport(environment, runtime);
  return runtime.$fetch(target, { ...options, stream: mode }) as unknown as ResolvedValue<T>;
}

const CLOSED_TRACKER = { status: 'closed', error: null } as const;

/** Server-build facade for WebSocket server functions (closed stub during SSR). */
export function createServerSocketConnection(): SocketConnection<unknown, unknown, unknown> {
  const ready = Promise.reject(new Error('WebSocket closed'));
  void ready.catch(() => {});
  const connection: SocketConnection<unknown, unknown, unknown> = {
    ready,
    send() {
      return Promise.reject(new Error('WebSocket is not connected'));
    },
    onMessage() {
      return () => {};
    },
    close() {},
  };
  registerSocketTracker(connection, () => CLOSED_TRACKER);
  return connection;
}
