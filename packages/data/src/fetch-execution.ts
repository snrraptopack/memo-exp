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

interface FetchInitMeta {
  readonly headers: HeadersInit | undefined;
  readonly cancellation: Cancellation;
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

export function executeFetchEntry(entry: FetchEntryTransportTarget, generation: number): Promise<unknown> {
  if (generation !== entry.currentGeneration()) {
    return Promise.reject(new DOMException('The operation was aborted', 'AbortError'));
  }
  const controller = new Cancellation();
  entry.controller = controller;
  const streaming = entry.descriptor.stream !== undefined;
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
