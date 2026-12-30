/**
 * Network & streaming request execution for `FetchEntry`.
 *
 * Installed synchronously by `exposeDataRuntime` / `createDataRuntime` (for SSR and direct tests)
 * and lazy-loaded via `lazy-transport.ts` on the browser's first real network fetch so SSR-hydrated
 * pages skip downloading fetch transport, response decoding, live-stamp parsing, and error mapping
 * on initial load.
 */
import { isAbortError, rejectedTransport } from './errors';
import { updateStamps } from './live-stamps';
import { PendingBinaryBody } from './request';
import { prepareBinaryRequestBody } from './request-binary-body';
import { abortReason, Cancellation, decodeResponse } from './request-exec';
import { liveAdapter } from './resource-adapters';
import { encodeMultipart } from './server-function-multipart';
import { PendingMultipartPayload } from './server-function-request';
import type { FetchEntryTransportTarget } from './resource';

const FETCH_INIT = Symbol.for('auwla:fetch-init');

interface DirectFetchSink {
  onDirect(data: object, text: string): void;
  onResponse(response: Response): void;
  onError(error: unknown): void;
}

/**
 * Direct in-process SSR server-function hook attached by `@auwla/server`'s `createServerFetch`.
 * Returns `false` if the URL is not eligible (fall back to ordinary `fetch`), `'sync'` if it
 * settled synchronously into `sink`, or `'async'` if it will settle asynchronously into `sink`.
 */
type DirectFetchFn = (
  url: string,
  cancellation: Cancellation,
  sink: DirectFetchSink,
) => false | 'sync' | 'async';

interface FetchInitMeta {
  readonly headers: HeadersInit | undefined;
  readonly cancellation: Cancellation;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return value !== null && (typeof value === 'object' || typeof value === 'function')
    && typeof (value as { readonly then?: unknown }).then === 'function';
}

function transport(entry: FetchEntryTransportTarget, cancellation: Cancellation): Promise<Response> {
  const { url, method, headers, body } = entry.descriptor;
  let resolvedBody = body;
  if (body instanceof PendingMultipartPayload) {
    resolvedBody = encodeMultipart(body.payload);
  } else if (body instanceof PendingBinaryBody) {
    resolvedBody = prepareBinaryRequestBody(body.input)?.body;
  }
  let given = headers;
  // Keep `headers` and `signal` as own enumerable getters so `{ ...init }` in external-host
  // server fetches and custom `fetch` wrappers preserves them.
  const init: RequestInit & { readonly [FETCH_INIT]: FetchInitMeta } = {
    method,
    get headers() { return given ??= new Headers(); },
    body: resolvedBody,
    get signal() { return cancellation.signal; },
    [FETCH_INIT]: { headers, cancellation },
  };
  return entry.store.environment.fetch()(url, init);
}

function handleDirectError(
  entry: FetchEntryTransportTarget,
  generation: number,
  controller: Cancellation,
  error: unknown,
  reject?: (reason: unknown) => void,
): unknown {
  if (generation !== entry.currentGeneration()) {
    reject?.(error);
    return error;
  }
  let finalError: unknown;
  try {
    if (controller.aborted || isAbortError(error)) {
      const s = entry.snapshot;
      s.pending = s.refreshing = false;
      s.status = entry.hasData ? 'success' : 'idle';
      entry.emit();
      finalError = error;
    } else {
      finalError = entry.setFailure(error);
    }
  } finally {
    if (generation === entry.currentGeneration()) {
      entry.request = null;
      entry.controller = null;
    }
  }
  reject?.(finalError);
  return finalError;
}

function handleDirectResponse(
  entry: FetchEntryTransportTarget,
  generation: number,
  controller: Cancellation,
  response: Response,
  resolve?: (value: unknown) => void,
  reject?: (reason: unknown) => void,
): Promise<unknown> | null {
  if (generation !== entry.currentGeneration()) {
    resolve?.(entry.snapshot.data);
    return null;
  }
  entry.updates = updateStamps(response.headers.get('x-aw-updates'));
  const decoded = decodeResponse(response, undefined, entry.store.environment.readJson);
  if (!isPromiseLike(decoded)) {
    const data = entry.setSuccess(decoded);
    if (generation === entry.currentGeneration()) {
      entry.request = null;
      entry.controller = null;
    }
    resolve?.(data);
    return null;
  }
  const decodedPromise = decoded instanceof Promise ? decoded : Promise.resolve(decoded);
  const settled = decodedPromise.then(
    answer => {
      if (generation !== entry.currentGeneration()) {
        resolve?.(answer);
        return answer;
      }
      let data: unknown;
      try {
        data = entry.setSuccess(answer);
      } finally {
        if (generation === entry.currentGeneration()) {
          entry.request = null;
          entry.controller = null;
        }
      }
      resolve?.(data);
      return data;
    },
    error => {
      const finalError = handleDirectError(entry, generation, controller, error, reject);
      if (reject !== undefined) return undefined;
      throw finalError;
    },
  );
  return resolve !== undefined ? null : settled;
}

export function executeFetchEntry(entry: FetchEntryTransportTarget, generation: number): Promise<unknown> | null {
  if (generation !== entry.currentGeneration()) {
    return Promise.reject(new DOMException('The operation was aborted', 'AbortError'));
  }
  const { descriptor } = entry;
  const streaming = descriptor.stream !== undefined;
  const controller = new Cancellation();
  entry.controller = controller;
  const direct = !streaming && descriptor.method === 'GET' && descriptor.headers === undefined && descriptor.schema === undefined
    ? entry.store.environment.directFetch as DirectFetchFn | undefined
    : undefined;
  if (direct !== undefined) {
    let syncPromise: Promise<unknown> | null = null;
    let resolveAsync: ((value: unknown) => void) | undefined;
    let rejectAsync: ((reason: unknown) => void) | undefined;
    let settled = false;
    const sink: DirectFetchSink = {
      onDirect(answer, text) {
        if (settled) return;
        settled = true;
        if (generation !== entry.currentGeneration()) {
          resolveAsync?.(entry.snapshot.data);
          return;
        }
        if (controller.aborted) {
          handleDirectError(entry, generation, controller, abortReason(controller.signal), rejectAsync);
          return;
        }
        entry.updates = [];
        const data = entry.setSuccess(answer, false, undefined, text);
        if (generation === entry.currentGeneration()) {
          entry.request = null;
          entry.controller = null;
        }
        resolveAsync?.(data);
      },
      onResponse(response) {
        if (settled) return;
        settled = true;
        if (controller.aborted) {
          handleDirectError(entry, generation, controller, abortReason(controller.signal), rejectAsync);
          return;
        }
        const pending = handleDirectResponse(entry, generation, controller, response, resolveAsync, rejectAsync);
        if (pending !== null) syncPromise = pending;
      },
      onError(error) {
        if (settled) return;
        settled = true;
        handleDirectError(entry, generation, controller, error, rejectAsync);
      },
    };
    const mode = direct(descriptor.url, controller, sink);
    if (mode === 'sync') {
      return syncPromise;
    }
    if (mode === 'async') {
      return new Promise<unknown>((resolve, reject) => {
        resolveAsync = resolve;
        rejectAsync = reject;
        controller.onAbort(reason => {
          if (settled) return;
          settled = true;
          handleDirectError(entry, generation, controller, reason, reject);
        });
      });
    }
  }
  const diagnosticId = entry.readDiagnosticId();
  const streamRequest = streaming ? entry.store.environment.stream?.(entry.descriptor, controller.signal, {
    ...(diagnosticId ? { diagnosticSourceId: diagnosticId } : {}),
    value: (data, stamp) => {
      if (generation !== entry.currentGeneration() || controller.aborted) return;
      if (stamp !== undefined && liveAdapter !== null) entry.protection.receive(data, stamp);
      else entry.setSuccess(data);
    },
    state: (open, error) => {
      if (generation !== entry.currentGeneration() || controller.aborted) return;
      entry.snapshot.streaming = open;
      if (error !== undefined) entry.setFailure(error);
      else entry.emit();
    },
    updates: stamps => { if (generation === entry.currentGeneration()) entry.updates = stamps; },
  }) : undefined;

  return (streaming
    ? streamRequest ?? Promise.reject(new Error('Streaming transport is not installed'))
    : controller.race(() => transport(entry, controller).then(response => {
      if (controller.aborted) throw abortReason(controller.signal);
      entry.updates = updateStamps(response.headers.get('x-aw-updates'));
      return decodeResponse(response, entry.descriptor.schema, entry.store.environment.readJson);
    }, rejectedTransport))
  ).then(
    answer => {
      if (generation !== entry.currentGeneration()) return answer;
      if (streaming) { entry.request = null; return answer; }
      try {
        return entry.setSuccess(answer);
      } finally {
        if (generation === entry.currentGeneration()) {
          entry.request = null;
          entry.controller = null;
        }
      }
    },
    error => {
      if (generation !== entry.currentGeneration()) throw error;
      try {
        if (controller.aborted || isAbortError(error)) {
          const s = entry.snapshot;
          s.pending = s.refreshing = false;
          s.status = entry.hasData ? 'success' : 'idle';
          entry.emit();
          throw error;
        }
        throw entry.setFailure(error);
      } finally {
        if (generation === entry.currentGeneration()) {
          entry.request = null;
          if (!streaming) entry.controller = null;
        }
      }
    },
  );
}
