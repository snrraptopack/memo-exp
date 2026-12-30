/**
 * Request execution primitives (`Cancellation`, `abortable`, `abortReason`, `decodeResponse`).
 *
 * Kept separate from descriptor/identity helpers (`request.ts`) so SSR-hydrated browser pages do
 * not download network cancellation, response decoding, or deploy-skew recovery until a client
 * fetch actually runs.
 */
import { isAbortError, RequestError } from './errors';
import { decodeResponseAsync } from './response-decode';
import type { StandardSchemaV1 } from './types';

function decodeError(response: Response, cause: unknown): RequestError {
  return new RequestError('Failed to decode response', {
    kind: 'decode',
    status: response.status,
    statusText: response.statusText,
    cause,
  });
}

export function decodeResponse(
  response: Response,
  schema: StandardSchemaV1 | undefined,
  readJson?: (response: Response) => unknown,
): unknown {
  // Fast path for in-process SSR JSON responses with no schema: avoids async Promise allocation
  // when `readJson` (`readAnswer`) already holds the decoded answer synchronously.
  if (response.ok && schema === undefined && readJson !== undefined && response.status !== 204 && response.status !== 205) {
    const contentType = response.headers.get('content-type');
    if (contentType !== null && (contentType === 'application/json' || contentType.toLowerCase().includes('json'))) {
      try {
        const value = readJson(response);
        if (value === null || (typeof value !== 'object' && typeof value !== 'function') || typeof (value as PromiseLike<unknown>).then !== 'function') {
          return value;
        }
        return (value as PromiseLike<unknown>).then(undefined, (cause: unknown) => {
          throw isAbortError(cause) ? cause : decodeError(response, cause);
        });
      } catch (cause) {
        return Promise.reject(isAbortError(cause) ? cause : decodeError(response, cause));
      }
    }
  }
  return decodeResponseAsync(response, schema, readJson);
}

export function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
}

export interface CancellationLike {
  readonly signal: AbortSignal;
  readonly aborted: boolean;
  abort(reason?: unknown): void;
}

/**
 * What stops one request. Its `AbortSignal` is made when something asks for it: a server function
 * a page reads on its own server is over before anything could, and on Node a signal and its
 * listeners cost more than the call.
 */
export class Cancellation implements CancellationLike {
  #controller: AbortController | undefined;
  #stop: ((reason: unknown) => void) | undefined;

  get signal(): AbortSignal {
    return (this.#controller ??= new AbortController()).signal;
  }

  get aborted(): boolean {
    return this.#controller?.signal.aborted === true;
  }

  abort(reason?: unknown): void {
    const { signal } = this;
    this.#controller!.abort(reason);
    this.#stop?.(abortReason(signal));
  }

  /** Register a direct abort handler without allocating an extra `.race()` wrapper Promise. */
  onAbort(handler: (reason: unknown) => void): void {
    this.#stop = handler;
  }

  /** `operation`'s result, or a rejection as soon as this is aborted, whatever `operation` does. */
  race<T>(operation: () => PromiseLike<T>): Promise<T> {
    if (this.aborted) return Promise.reject(abortReason(this.signal));
    return new Promise<T>((resolve, reject) => {
      this.#stop = reject;
      operation().then(resolve, reject);
    });
  }
}

/** Reject client interest immediately even when a custom fetcher ignores signals. */
export function abortable<T>(
  operation: () => PromiseLike<T> | T,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(abortReason(signal));
    signal.addEventListener('abort', abort, { once: true });
    try {
      Promise.resolve(operation())
        .then(resolve, reject)
        .finally(() => {
          signal.removeEventListener('abort', abort);
        });
    } catch (error) {
      signal.removeEventListener('abort', abort);
      reject(error);
    }
  });
}
