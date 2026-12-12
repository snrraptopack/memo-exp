/**
 * Tracing (FINALIZE P5): `serve({ onTrace })` is told about every request, server function call,
 * page render and live read, with its request's id, when it started, how long it took and how it
 * ended. That is what a span needs, so OpenTelemetry, a log line or a metrics counter can be fed
 * from one place.
 *
 * Nothing is timed without `onTrace`: the router puts a tracer on the context (`TRACE`) only when
 * there is a hook, and each place that reports asks for it.
 *
 * The request id is `context.requestId`: the `x-request-id` a proxy or a load balancer sent, when it
 * looks like one, or a new random one. It is made the first time it is read, and an in-memory
 * dispatch (a page calling its own server functions) shares its page request's.
 */

export type TraceKind = 'request' | 'function' | 'render' | 'live';

export interface TraceEvent {
  /** A request as a whole, a server function call, a page render, or one read of a live value. */
  readonly kind: TraceKind;
  /** `GET /path` for a request, the function's id for a call or a live read, the path for a render. */
  readonly name: string;
  readonly requestId: string;
  /** When it started, in milliseconds since 1970, as `Date.now()` gives. */
  readonly startTime: number;
  readonly durationMs: number;
  /**
   * `ok`, or `error` (it threw, or answered 500 or more). A render may also end `redirect`,
   * `timeout` (its data didn't settle, or its deadline passed) or `aborted` (the browser left).
   */
  readonly outcome: 'ok' | 'error' | 'redirect' | 'timeout' | 'aborted';
  /** The answer's status, for a request or a call. */
  readonly status?: number;
  readonly error?: unknown;
}

export type TraceHook = (event: TraceEvent) => void;

export interface Tracer {
  emit(kind: TraceKind, name: string, started: number, outcome: TraceEvent['outcome'], detail?: { status?: number; error?: unknown }): void;
  /** Run `work`, and report it: `error` when it throws or answers 500 or more. */
  time<T>(kind: TraceKind, name: string, work: () => Promise<T>): Promise<T>;
}

/** Where the router puts the tracer on a context, when there is a hook. */
export const TRACE = Symbol.for('auwla:trace');

export function traceOf(context: object): Tracer | undefined {
  return Reflect.get(context, TRACE) as Tracer | undefined;
}

/** What an id from outside may look like: a UUID, a hex trace id, a proxy's own format. */
const GIVEN_ID = /^[\w.:-]{1,128}$/;

export function requestIdOf(request: Request): string {
  const given = request.headers.get('x-request-id');
  return given !== null && GIVEN_ID.test(given) ? given : crypto.randomUUID();
}

export function createTracer(hook: TraceHook, requestId: () => string): Tracer {
  const emit: Tracer['emit'] = (kind, name, started, outcome, detail = {}) => {
    const durationMs = performance.now() - started;
    const event: TraceEvent = {
      kind,
      name,
      requestId: requestId(),
      // The wall clock now, less the duration: `performance.timeOrigin + started` drifts from
      // `Date.now()` as a long process runs, as the monotonic clock does not follow the wall's.
      startTime: Date.now() - durationMs,
      durationMs,
      outcome,
      ...(detail.status === undefined ? {} : { status: detail.status }),
      ...(detail.error === undefined ? {} : { error: detail.error }),
    };
    // A hook that fails must not fail the request it observes.
    try {
      hook(event);
    } catch (error) {
      console.error('[auwla] onTrace failed', error);
    }
  };
  return {
    emit,
    async time(kind, name, work) {
      const started = performance.now();
      let result: Awaited<ReturnType<typeof work>>;
      try {
        result = await work();
      } catch (error) {
        emit(kind, name, started, 'error', { error });
        throw error;
      }
      const status = result instanceof Response ? result.status : undefined;
      emit(kind, name, started, status !== undefined && status >= 500 ? 'error' : 'ok', status === undefined ? {} : { status });
      return result;
    },
  };
}
