import type { StandardSchemaIssue } from './types';
import { liveDiagnosticsEnabled } from './live-diagnostics';

export type RequestErrorKind =
  | 'promise'
  | 'network'
  | 'http'
  | 'decode'
  | 'validation';

export interface RequestErrorOptions<TData> {
  readonly kind: RequestErrorKind;
  readonly status?: number | null;
  readonly statusText?: string | null;
  readonly data?: TData;
  readonly issues?: readonly StandardSchemaIssue[];
  readonly cause?: unknown;
  readonly reference?: string | null;
}

export class RequestError<TData = unknown> extends Error {
  readonly kind: RequestErrorKind;
  readonly status: number | null;
  readonly statusText: string | null;
  readonly data: TData | undefined;
  readonly issues: readonly StandardSchemaIssue[] | undefined;
  /** For a server function that failed: the id of the failure's line in the server's log. */
  readonly reference: string | null;

  constructor(message: string, options: RequestErrorOptions<TData>) {
    super(message, { cause: options.cause });
    this.name = 'RequestError';
    Object.defineProperty(this, Symbol.for('auwla:request-error'), { value: true });
    this.kind = options.kind;
    this.status = options.status ?? null;
    this.statusText = options.statusText ?? null;
    this.data = options.data;
    this.issues = options.issues;
    this.reference = options.reference ?? null;
  }
}

/**
 * The error a stream's `error` frame stands for. When the server function returned
 * `error(data, { status })`, the frame carries its status and body, and the reader gets the
 * same error a plain GET would: the body's message, the status and the data. When it failed, the
 * frame carries the reference of the server's log line, and in development the failure's message,
 * which the console shows with the function's address (`url`).
 */
export function liveFrameError(frame: Record<string, unknown>, fallback: string, url?: string): RequestError {
  const reference = typeof frame.reference === 'string' ? frame.reference : null;
  if (
    ((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env === undefined || (import.meta as ImportMeta & { env: { DEV?: boolean } }).env.DEV !== false)
    && typeof frame.cause === 'string' && url !== undefined && liveDiagnosticsEnabled()
  ) {
    console.error(`[auwla] live read ${new URL(url, 'http://memoized.invalid').pathname} failed on the server: ${frame.cause}${reference === null ? '' : ` (reference ${reference})`}`);
  }
  return new RequestError(typeof frame.message === 'string' ? frame.message : fallback, {
    kind: 'http',
    status: typeof frame.status === 'number' ? frame.status : undefined,
    data: frame.data,
    reference,
  });
}

/**
 * Whether a live read that failed with this may work if asked again: the network failed
 * (`networkError`), or the server failed (5xx, or a function that threw, which says no status), was
 * busy (429) or timed out (408). Any other status is the function's answer, like a 401 or a 404
 * from `error()`, and asking again changes nothing.
 */
export function canHeal(error: unknown): boolean {
  if (!(error instanceof RequestError)) return false;
  if (error.kind === 'network') return true;
  if (error.kind !== 'http') return false;
  return error.status === null || error.status >= 500 || error.status === 429 || error.status === 408;
}

/**
 * A request the network could not carry: the transport rejected it, or its connection dropped.
 * Each platform words that differently ("Failed to fetch", "Load failed", "fetch failed"), so the
 * message is the framework's own, the same in every browser and on the server, and the platform's
 * error is the cause.
 */
export function networkError(cause: unknown): RequestError {
  if (cause instanceof RequestError) return cause;
  return new RequestError('Network request failed', { kind: 'network', cause });
}

/** `fetch(...).catch(rejectedTransport)`: an abort stays an abort, anything else is `networkError`. */
export function rejectedTransport(cause: unknown): never {
  throw isAbortError(cause) ? cause : networkError(cause);
}

export function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException
      ? error.name === 'AbortError'
      : error instanceof Error && error.name === 'AbortError'
  );
}

export function toRequestError(error: unknown): RequestError {
  if (error instanceof RequestError) return error;
  return new RequestError(
    error instanceof Error ? error.message : 'Network request failed',
    { kind: 'network', cause: error },
  );
}
