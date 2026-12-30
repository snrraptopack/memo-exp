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
/** Direct in-process SSR server-function hook attached by `@auwla/server`'s `createServerFetch`. */
const DIRECT_FETCH = Symbol.for('auwla:direct-fetch');

type DirectFetchOutcome =
  | { readonly kind: 'direct'; readonly data: object; readonly text: string }
  | { readonly kind: 'response'; readonly response: Response };

type DirectFetchFn = (
  url: string,
  isAborted: () => boolean,
) => DirectFetchOutcome | Promise<DirectFetchOutcome> | undefined;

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

function handleDirectOutcome(
  entry: FetchEntryTransportTarget,
  generation: number,
  outcome: DirectFetchOutcome,
): Promise<unknown> | null {
  if (generation !== entry.currentGeneration()) return null;
  if (outcome.kind === 'direct') {
    entry.updates = [];
    entry.setSuccess(outcome.data, false, undefined, outcome.text);
    if (generation === entry.currentGeneration()) {
      entry.request = null;
      entry.controller = null;
    }
    return null;
  }
  const response = outcome.response;
  entry.updates = updateStamps(response.headers.get('x-aw-updates'));
  const decoded = decodeResponse(response, undefined, entry.store.environment.readJson);
  if (!isPromiseLike(decoded)) {
    entry.setSuccess(decoded);
    if (generation === entry.currentGeneration()) {
      entry.request = null;
      entry.controller = null;
    }
    return null;
  }
  return Promise.resolve(decoded).then(
    data => {
      if (generation !== entry.currentGeneration()) return data;
      try {
        entry.setSuccess(data);
      } finally {
        if (generation === entry.currentGeneration()) {
          entry.request = null;
          entry.controller = null;
        }
      }
      return data;
    },
    error => {
      if (generation !== entry.currentGeneration()) throw error;
      try {
        if (isAbortError(error)) {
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
          entry.controller = null;
        }
      }
    },
  );
}

export function executeFetchEntry(entry: FetchEntryTransportTarget, generation: number): Promise<unknown> | null {
  if (generation !== entry.currentGeneration()) {
    return Promise.reject(new DOMException('The operation was aborted', 'AbortError'));
  }
  const { descriptor } = entry;
  const streaming = descriptor.stream !== undefined;
  if (!streaming && descriptor.method === 'GET' && descriptor.headers === undefined && descriptor.schema === undefined) {
    const fetchFn = entry.store.environment.fetch() as { readonly [DIRECT_FETCH]?: DirectFetchFn };
    const direct = fetchFn[DIRECT_FETCH];
    if (direct !== undefined) {
      const isAborted = () => generation !== entry.currentGeneration();
      const outcome = direct(descriptor.url, isAborted);
      if (outcome !== undefined) {
        if (!isPromiseLike(outcome)) {
          return handleDirectOutcome(entry, generation, outcome);
        }
        return Promise.resolve(outcome).then(
          resolved => {
            if (generation !== entry.currentGeneration()) return undefined;
            const pending = handleDirectOutcome(entry, generation, resolved);
            return pending ?? entry.snapshot.data;
          },
          error => {
            if (generation !== entry.currentGeneration()) throw error;
            try {
              if (isAbortError(error)) {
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
                entry.controller = null;
              }
            }
          },
        );
      }
    }
  }
  const controller = new Cancellation();
  entry.controller = controller;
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
    data => {
      if (generation !== entry.currentGeneration()) return data;
      if (streaming) { entry.request = null; return data; }
      try {
        entry.setSuccess(data);
      } finally {
        if (generation === entry.currentGeneration()) {
          entry.request = null;
          entry.controller = null;
        }
      }
      return data;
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
